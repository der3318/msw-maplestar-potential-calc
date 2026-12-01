"use strict";

(() => {
  const calc = MapleCalc;
  const STORAGE_KEY = "maplestar-potential-lab:v1";
  const MAX_IMPORT_BYTES = 1024 * 1024;
  const CRIT_MECHANICS_WARNING = "請注意，部分職業的爆擊率會間接影響輸出模式甚至手法，如幻影的死神卡牌。該情境下若潛能方案包含了爆擊率的變動，計算結果將產生比預期大的誤差。";
  const $ = (id) => document.getElementById(id);
  const effectById = new Map(calc.EFFECTS.map((effect) => [effect.id, effect]));
  const slotById = new Map(calc.EQUIPMENT_SLOTS.map((slot) => [slot.id, slot]));
  const groupLabels = { boss: "特殊", attack: "攻擊力", stats: "主副屬性", critical: "爆擊" };
  const equipmentFields = [
    { id: "baseAttack", label: "基礎攻擊力", unit: "" },
    { id: "attackPct", label: "攻擊", unit: "%" },
    { id: "mainStatPct", label: "主屬", unit: "%" },
    { id: "subStatPct", label: "副屬", unit: "%" },
    { id: "allStatPct", label: "全屬", unit: "%" },
  ];
  const equipmentViews = ["icon", "baseAttack", "attackPct", "mainStatPct", "subStatPct"];
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  let state = calc.createDefaultState();
  let currentResult = null;
  let saveTimer = null;
  let toastTimer = null;
  let lastSaved = null;
  let storageMode = "ready";
  let startupNotice = "";
  let matrixResults = new Map();
  let equipmentFadeTimer = null;
  let equipmentCycleTimer = null;
  const ui = {
    slot: "weapon",
    equipmentTab: "equipment",
    equipmentView: "icon",
    equipmentPlaying: !reducedMotion.matches,
    characterTab: "panel",
    analysisTab: "combined",
    builderEffect: "attackPct",
    builderValue: 9,
    builderLines: 1,
    individualEffect: "bossDamagePct",
    individualCustomValue: 30,
    range: "positive",
  };

  function element(tag, className = "", text = null) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (text !== null) item.textContent = text;
    return item;
  }

  function icon(name) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    svg.setAttribute("aria-hidden", "true");
    use.setAttribute("href", `#i-${name}`);
    svg.append(use);
    return svg;
  }

  function uniqueId(prefix) {
    return `${prefix}-${crypto.randomUUID()}`;
  }

  function number(value, digits = 2) {
    if (!Number.isFinite(value)) return "—";
    return new Intl.NumberFormat("zh-TW", { maximumFractionDigits: digits }).format(value);
  }

  function percent(value, digits = 2) {
    return Number.isFinite(value) ? `${number(value, digits)}%` : "—";
  }

  function deltaText(value, digits = 2, withUnit = true, compact = false) {
    if (value === Infinity) return "+∞";
    if (!Number.isFinite(value)) return "—";
    if (value === 0) return withUnit ? "0.00%" : "0.00";
    const sign = value > 0 ? "+" : "−";
    const magnitude = Math.abs(value);
    let text;
    if (magnitude < 10 ** -digits / 2) text = `<${(10 ** -digits).toFixed(digits)}`;
    else if (compact && magnitude >= 10000) text = magnitude.toExponential(1);
    else text = new Intl.NumberFormat("zh-TW", {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(magnitude);
    return `${sign}${text}${withUnit ? "%" : ""}`;
  }

  function getPath(path) {
    return path.split(".").reduce((value, key) => value[key], state);
  }

  function setPath(path, value) {
    const parts = path.split(".");
    const key = parts.pop();
    const target = parts.reduce((object, part) => object[part], state);
    target[key] = value;
  }

  function markInput(input) {
    const valid = input.type !== "number"
      || (input.value !== "" && Number.isFinite(input.valueAsNumber) && input.validity.valid);
    input.setAttribute("aria-invalid", String(!valid));
    return valid;
  }

  function fillBoundInputs(scope = document) {
    for (const input of scope.querySelectorAll("input[data-bind]")) {
      const value = getPath(input.dataset.bind);
      input.value = typeof value === "number" && !Number.isFinite(value) ? "" : String(value);
      markInput(input);
    }
  }

  function numericField(label, path, unit = "", id = "") {
    const field = element("label", "field");
    const caption = element("span", "", label);
    const wrapper = element("span", "number-input");
    const input = element("input");
    input.type = "number";
    input.min = "0";
    input.step = "any";
    input.inputMode = "decimal";
    input.dataset.bind = path;
    input.setAttribute("aria-label", `${label}${unit ? "百分比" : ""}`);
    if (id) input.id = id;
    wrapper.append(input);
    if (unit) wrapper.append(element("span", "", unit));
    field.append(caption, wrapper);
    return field;
  }

  function notify(message, error = false) {
    clearTimeout(toastTimer);
    $("toast").textContent = message;
    $("toast").dataset.state = error ? "error" : "success";
    $("toast").hidden = false;
    toastTimer = setTimeout(() => { $("toast").hidden = true; }, error ? 10000 : 3800);
  }

  function saveStatus(text, error = false) {
    $("save-status").textContent = text;
    $("save-status").dataset.state = error ? "error" : "saved";
  }

  function restore() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (!saved) return;
      const parsed = calc.parseProfile(saved);
      if (!parsed.ok) {
        storageMode = "corrupt";
        startupNotice = `本機存檔未通過檢查，暫時顯示範例，但未覆寫原存檔。\n${parsed.errors.slice(0, 2).join("\n")}\n請匯入有效檔案或使用「重設」。`;
        console.error("本機角色資料驗證失敗：", parsed.errors);
        return;
      }
      state = parsed.state;
      lastSaved = JSON.stringify(state);
    } catch (error) {
      storageMode = "unavailable";
      startupNotice = "此瀏覽器無法讀取本機儲存空間。仍可計算，請使用「匯出角色」保存資料。";
      console.error("讀取本機儲存空間失敗：", error);
    }
  }

  function persist() {
    clearTimeout(saveTimer);
    if (storageMode === "corrupt") {
      saveStatus("原存檔異常；未覆寫，請先匯出或重設", true);
      return;
    }
    if (storageMode === "unavailable") {
      saveStatus("無法自動儲存，請匯出角色", true);
      return;
    }
    const validation = calc.validateState(state);
    if (!validation.ok) {
      saveStatus("尚未儲存：請修正無效欄位", true);
      return;
    }
    const serialized = JSON.stringify(state);
    if (serialized === lastSaved) {
      saveStatus("已儲存於此瀏覽器");
      return;
    }
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
      lastSaved = serialized;
      saveStatus("已自動儲存 · 僅限本機");
    } catch (error) {
      storageMode = "unavailable";
      saveStatus("自動儲存失敗，請匯出角色", true);
      notify("瀏覽器無法儲存資料，可能是權限或空間限制。請使用「匯出角色」保留輸入。", true);
      console.error("儲存角色資料失敗：", error);
    }
  }

  function scheduleSave() {
    clearTimeout(saveTimer);
    if (storageMode !== "ready") {
      persist();
      return;
    }
    if (!calc.validateState(state).ok) {
      saveStatus("尚未儲存：請修正無效欄位", true);
      return;
    }
    saveStatus("正在儲存…");
    saveTimer = setTimeout(persist, 250);
  }

  function renderEquipment() {
    const grid = $("equipment-grid");
    clearTimeout(equipmentFadeTimer);
    grid.dataset.transitioning = "false";
    grid.replaceChildren();
    for (let row = 0; row < 6; row += 1) {
      for (let col = 0; col < 5; col += 1) {
        const slot = calc.EQUIPMENT_SLOTS.find((item) => item.row === row && item.col === col);
        if (!slot) {
          const empty = element("div", "empty-slot");
          empty.setAttribute("aria-hidden", "true");
          if ((row + col) % 2 === 0) empty.append(icon("leaf"));
          grid.append(empty);
          continue;
        }
        const button = element("button", "equipment-slot");
        button.type = "button";
        button.id = `slot-${slot.id}`;
        button.dataset.slot = slot.id;
        const content = element("span", "equipment-slot-content");
        const visual = element("span", "equipment-slot-visual");
        visual.append(icon(slot.icon));
        const value = element("strong", "equipment-slot-value");
        value.setAttribute("aria-hidden", "true");
        content.append(visual, value);
        button.append(content, element("span", "equipment-slot-label", slot.label));
        grid.append(button);
      }
    }
    updateEquipment();
    renderSlotEditor();
  }

  function updateEquipment() {
    let equipped = 0;
    for (const slot of calc.EQUIPMENT_SLOTS) {
      const button = $(`slot-${slot.id}`);
      const values = state.equipment[slot.id];
      const hasStats = Object.values(values).some((value) => Number.isFinite(value) && value !== 0);
      if (hasStats) equipped += 1;
      button.classList.toggle("has-stats", hasStats);
      button.setAttribute("aria-pressed", String(slot.id === ui.slot));
      const description = equipmentFields.map((field) => `${field.label} ${number(values[field.id])}${field.unit}`).join("，");
      button.setAttribute("aria-label", `${slot.label}，${description}`);
      button.tabIndex = slot.id === ui.slot ? 0 : -1;
      button.title = `${slot.label}\n${equipmentFields.map((field) => `${field.label}：${number(values[field.id])}${field.unit}`).join("\n")}`;
    }
    $("equipment-count").textContent = `${equipped} / ${calc.EQUIPMENT_SLOTS.length}`;
    updateEquipmentValues();
  }

  function updateEquipmentValues() {
    $("equipment-grid").dataset.view = ui.equipmentView;
    $("equipment-view").value = ui.equipmentView;
    const field = equipmentFields.find((item) => item.id === ui.equipmentView);
    if (!field) return;
    for (const slot of calc.EQUIPMENT_SLOTS) {
      const values = state.equipment[slot.id];
      const value = values[field.id]
        + (field.id === "mainStatPct" || field.id === "subStatPct" ? values.allStatPct : 0);
      const display = $(`slot-${slot.id}`).querySelector(".equipment-slot-value");
      display.textContent = `${number(value)}${field.unit}`;
      display.classList.toggle("is-zero", value === 0);
    }
  }

  function syncEquipmentPlayback() {
    clearInterval(equipmentCycleTimer);
    const button = $("equipment-playback");
    button.textContent = ui.equipmentPlaying ? "暫停" : "輪播";
    button.setAttribute("aria-pressed", String(ui.equipmentPlaying));
    button.setAttribute("aria-label", ui.equipmentPlaying ? "暫停裝備圖示與數值輪播" : "開始裝備圖示與數值輪播");
    if (!ui.equipmentPlaying || document.hidden || ui.equipmentTab !== "equipment") return;
    equipmentCycleTimer = setInterval(() => {
      if (document.querySelector("dialog[open]")) return;
      const next = (equipmentViews.indexOf(ui.equipmentView) + 1) % equipmentViews.length;
      setEquipmentView(equipmentViews[next]);
    }, 3000);
  }

  function setEquipmentView(view, manual = false) {
    if (!equipmentViews.includes(view)) {
      notify("無法切換裝備顯示項目，請重新選擇。", true);
      return;
    }
    if (manual) {
      ui.equipmentPlaying = false;
      syncEquipmentPlayback();
    }
    clearTimeout(equipmentFadeTimer);
    const grid = $("equipment-grid");
    const update = () => {
      ui.equipmentView = view;
      updateEquipmentValues();
      grid.dataset.transitioning = "false";
    };
    if (reducedMotion.matches || ui.equipmentView === view) update();
    else {
      grid.dataset.transitioning = "true";
      equipmentFadeTimer = setTimeout(update, 160);
    }
  }

  function renderSlotEditor() {
    const slot = slotById.get(ui.slot);
    $("slot-editor-title").textContent = slot.label;
    $("slot-fields").replaceChildren(...equipmentFields.map((field) =>
      numericField(field.label, `equipment.${slot.id}.${field.id}`, field.unit, `slot-input-${field.id}`)));
    fillBoundInputs($("slot-fields"));
    for (const input of $("slot-fields").querySelectorAll("input")) {
      input.setAttribute("aria-label", `${slot.label} ${input.getAttribute("aria-label")}`);
    }
  }

  function selectSlot(id, focus = false) {
    ui.slot = id;
    updateEquipment();
    renderSlotEditor();
    if (focus) $(`slot-${id}`).focus();
  }

  function renderSources() {
    const rows = [];
    const fields = ["baseAttack", "attackPct", "allStatPct"];
    const labels = ["基礎攻擊力", "攻擊百分比", "全屬百分比"];
    for (const source of calc.SOURCES) {
      const row = element("tr");
      row.append(element("td", "", source.label));
      fields.forEach((field, index) => {
        const cell = element("td");
        if (source.fields.includes(field)) {
          const input = element("input");
          input.type = "number";
          input.min = "0";
          input.step = "any";
          input.inputMode = "decimal";
          input.dataset.bind = `sources.${source.id}.${field}`;
          input.setAttribute("aria-label", `${source.label} ${labels[index]}`);
          cell.append(input);
        } else {
          cell.textContent = "—";
          cell.setAttribute("aria-label", "不適用");
        }
        row.append(cell);
      });
      rows.push(row);
    }
    $("source-rows").replaceChildren(...rows);
  }

  function renderExtras() {
    const rows = state.extras.ignoreDefense.map((source, index) => {
      const row = element("div", "extra-ignore-row");
      const name = element("input");
      name.type = "text";
      name.maxLength = calc.LIMITS.nameCharacters;
      name.value = source.name;
      name.dataset.extraId = source.id;
      name.dataset.extraField = "name";
      name.placeholder = "例如：降魔咒";
      name.setAttribute("aria-label", `第 ${index + 1} 項額外無視來源名稱`);
      const wrapper = element("span", "number-input");
      const value = element("input");
      value.type = "number";
      value.min = "0";
      value.max = "100";
      value.step = "any";
      value.inputMode = "decimal";
      value.value = Number.isFinite(source.value) ? String(source.value) : "";
      value.dataset.extraId = source.id;
      value.dataset.extraField = "value";
      value.setAttribute("aria-label", `第 ${index + 1} 項額外無視百分比`);
      wrapper.append(value, element("span", "", "%"));
      const remove = element("button", "icon-button");
      remove.type = "button";
      remove.dataset.removeExtra = source.id;
      remove.setAttribute("aria-label", `移除額外無視來源 ${source.name || index + 1}`);
      remove.append(icon("close"));
      row.append(name, wrapper, remove);
      markInput(value);
      return row;
    });
    if (!rows.length) rows.push(element("div", "empty-extra", "尚未加入面板以外的無視來源"));
    $("extra-ignore-list").replaceChildren(...rows);
    $("add-ignore-button").disabled = state.extras.ignoreDefense.length >= calc.LIMITS.extraIgnoreDefense;
    $("add-ignore-button").title = `最多 ${calc.LIMITS.extraIgnoreDefense} 項獨立無視來源`;
  }

  function lineStepper(modifier) {
    const group = element("div", "line-stepper");
    const minus = element("button", "", "−");
    const plus = element("button", "", "＋");
    minus.type = plus.type = "button";
    minus.dataset.scenarioStep = "-1";
    plus.dataset.scenarioStep = "1";
    minus.dataset.scenarioId = plus.dataset.scenarioId = modifier.id;
    const label = effectById.get(modifier.effect).label;
    minus.setAttribute("aria-label", `${label}排數減少，略過 0`);
    plus.setAttribute("aria-label", `${label}排數增加，略過 0`);
    const input = element("input");
    input.type = "number";
    input.min = "-6";
    input.max = "6";
    input.step = "1";
    input.inputMode = "numeric";
    input.dataset.scenarioLines = modifier.id;
    input.setAttribute("aria-label", `${label} ${number(modifier.value)} 每排的增減排數`);
    group.append(minus, input, plus, element("span", "", "排"));
    return group;
  }

  function renderScenario() {
    const rows = state.scenario.map((modifier) => {
      const effect = effectById.get(modifier.effect);
      const row = element("div", "scenario-row");
      row.dataset.modifierId = modifier.id;
      const label = element("span", "scenario-label", `${effect.label} ${number(modifier.value, 4)}${effect.unit}`);
      label.append(element("small", "", "每排"));
      const remove = element("button", "icon-button");
      remove.type = "button";
      remove.dataset.removeModifier = modifier.id;
      remove.setAttribute("aria-label", `刪除 ${effect.label} ${modifier.value}${effect.unit} 變動`);
      remove.append(icon("close"));
      row.append(element("span", "direction-sign"), label, lineStepper(modifier), remove);
      return row;
    });
    if (!rows.length) {
      const empty = element("div", "empty-scenario");
      empty.append(icon("leaf"), element("p", "", "這裡是你的潛能實驗區\n從下方加入變動，看看換潛能值不值得。"));
      rows.push(empty);
    }
    $("scenario-list").replaceChildren(...rows);
    updateScenarioRows();
  }

  function updateScenarioRows() {
    for (const row of $("scenario-list").querySelectorAll("[data-modifier-id]")) {
      const modifier = state.scenario.find((item) => item.id === row.dataset.modifierId);
      row.dataset.direction = modifier.lines < 0 ? "negative" : "positive";
      row.querySelector(".direction-sign").textContent = modifier.lines < 0 ? "−" : modifier.lines === 0 ? "·" : "+";
      const input = row.querySelector("input");
      if (input !== document.activeElement) input.value = Number.isFinite(modifier.lines) ? String(modifier.lines) : "";
      markInput(input);
      row.querySelector('[data-scenario-step="-1"]').disabled = modifier.lines <= -6;
      row.querySelector('[data-scenario-step="1"]').disabled = modifier.lines >= 6;
    }
    $("scenario-count").textContent = state.scenario.length;
    $("clear-scenario").disabled = state.scenario.length === 0;
  }

  function effectOptions(select, effects, selected, grouped = false) {
    const children = [];
    if (grouped) {
      for (const [group, label] of Object.entries(groupLabels)) {
        const optionGroup = element("optgroup");
        optionGroup.label = label;
        for (const effect of effects.filter((item) => item.group === group)) {
          const option = element("option", "", effect.label + (effect.unit === "%" ? " %" : ""));
          option.value = effect.id;
          optionGroup.append(option);
        }
        children.push(optionGroup);
      }
    } else {
      for (const effect of effects) {
        const option = element("option", "", effect.label + (effect.unit === "%" ? " %" : ""));
        option.value = effect.id;
        children.push(option);
      }
    }
    select.replaceChildren(...children);
    select.value = selected;
  }

  function builderError(message = "") {
    $("builder-error").textContent = message;
    $("builder-error").hidden = !message;
  }

  function validPotentialValue(effect, value) {
    return Number.isFinite(value) && value >= 0 && (effect.id !== "ignoreDefensePct" || value <= 100);
  }

  function configureValueInput(input, effect) {
    if (effect.id === "ignoreDefensePct") input.max = "100";
    else input.removeAttribute("max");
  }

  function renderBuilder() {
    const effect = effectById.get(ui.builderEffect);
    effectOptions($("builder-effect"), calc.EFFECTS, effect.id, true);
    $("builder-unit").textContent = effect.unit;
    configureValueInput($("builder-value"), effect);
    $("builder-value").value = Number.isFinite(ui.builderValue) ? String(ui.builderValue) : "";
    $("builder-lines").value = Number.isFinite(ui.builderLines) ? String(ui.builderLines) : "";
    $("builder-presets").replaceChildren(...effect.values.map((value) => {
      const button = element("button", "", `${value}${effect.unit}`);
      button.type = "button";
      button.dataset.preset = String(value);
      button.setAttribute("aria-pressed", String(value === ui.builderValue));
      return button;
    }));
    updateBuilder();
  }

  function updateBuilder() {
    const effect = effectById.get(ui.builderEffect);
    for (const button of $("builder-presets").children) {
      button.setAttribute("aria-pressed", String(Number(button.dataset.preset) === ui.builderValue));
    }
    const validValue = validPotentialValue(effect, ui.builderValue);
    const validLines = Number.isInteger(ui.builderLines) && ui.builderLines >= -6 && ui.builderLines <= 6;
    $("builder-minus").disabled = ui.builderLines <= -6;
    $("builder-plus").disabled = ui.builderLines >= 6;
    $("add-potential").disabled = !validValue || !validLines || ui.builderLines === 0;
    markInput($("builder-value"));
    markInput($("builder-lines"));
    if (!validValue) builderError(effect.id === "ignoreDefensePct" ? "無視防禦每排數值必須介於 0～100%。" : "請輸入大於或等於 0 的有效數值。");
    else if (!validLines) builderError("排數必須是 −6～＋6 之間的整數。");
    else if (ui.builderLines === 0) builderError("0 排代表不變，請選擇要增加或移除的排數。");
    else builderError();
  }

  function addModifier(effectId, value, lines) {
    const effect = effectById.get(effectId);
    if (!effect || !validPotentialValue(effect, value) || !Number.isInteger(lines) || lines < -6 || lines > 6) {
      notify("無法加入：請確認潛能數值及 −6～＋6 的整數排數。", true);
      return false;
    }
    if (lines === 0) {
      notify("0 排不會改變潛能，未加入方案。");
      return false;
    }
    const existing = state.scenario.find((item) => item.effect === effectId && item.value === value);
    if (existing) {
      const net = existing.lines + lines;
      if (!Number.isInteger(net) || net < -6 || net > 6) {
        notify("相同潛能合併後超出 −6～＋6 排；請先調整既有變動。", true);
        return false;
      }
      if (net === 0) state.scenario = state.scenario.filter((item) => item.id !== existing.id);
      else existing.lines = net;
    } else {
      if (state.scenario.length >= calc.LIMITS.modifiers) {
        notify(`方案最多容納 ${calc.LIMITS.modifiers} 項變動，請先移除不需要的項目。`, true);
        return false;
      }
      state.scenario.push({ id: uniqueId("potential"), effect: effectId, value, lines });
    }
    renderScenario();
    changed();
    return true;
  }

  function renderSummary(baseline) {
    const aggregate = calc.calculateTotals(state);
    if (aggregate.ok) {
      const totals = aggregate.totals;
      $("sum-base-attack").textContent = number(totals.baseAttack);
      $("sum-attack-pct").textContent = percent(totals.attackPct);
      $("sum-main-pct").textContent = percent(totals.effectiveMainStatPct);
      $("sum-sub-pct").textContent = percent(totals.effectiveSubStatPct);
      $("sum-main-pct").title = `主屬 ${number(totals.mainStatPct)}% ＋全屬 ${number(totals.allStatPct)}%`;
      $("sum-sub-pct").title = `副屬 ${number(totals.subStatPct)}% ＋全屬 ${number(totals.allStatPct)}%`;
    } else {
      for (const id of ["sum-base-attack", "sum-attack-pct", "sum-main-pct", "sum-sub-pct"]) $(id).textContent = "—";
    }
    $("sum-total-attack").textContent = baseline.ok ? `總攻擊力 ${number(baseline.stats.totalAttack)}` : "請完成有效的角色輸入";
    $("sum-base-main").textContent = baseline.ok ? `回推基礎主屬 ${number(baseline.stats.baseMainStat, 0)}` : "回推基礎主屬 —";
    $("sum-base-sub").textContent = baseline.ok ? `回推基礎副屬 ${number(baseline.stats.baseSubStat, 0)}` : "回推基礎副屬 —";
    $("effective-ignore").textContent = baseline.ok ? percent(baseline.stats.ignoreDefensePct) : "—";
    $("defense-factor").textContent = baseline.ok ? (baseline.factors.defense === 0 ? "無法破防" : percent(baseline.factors.defense * 100)) : "—";
    $("profile-badge").textContent = state.character.name === "範例冒險家" ? "範例角色" : "我的角色";
  }

  function renderResult(result, baseline) {
    const card = $("result-card");
    const value = $("result-value");
    const description = $("result-description");
    $("breakdown-button").disabled = !result.ok;
    value.replaceChildren();
    if (!result.ok) {
      card.dataset.state = "invalid";
      value.textContent = result.status === "insufficient-data" ? "資料不足" : baseline.ok ? "不可行方案" : "請修正資料";
      delete value.dataset.deltaPct;
      value.dataset.status = result.status;
      description.textContent = result.errors.slice(0, 2).join("；");
      description.title = result.errors.join("\n");
      return;
    }
    const delta = result.deltaPct;
    card.dataset.state = delta > 0 ? "positive" : delta < 0 ? "negative" : "neutral";
    value.dataset.status = "ok";
    value.dataset.deltaPct = String(delta);
    value.append(document.createTextNode(deltaText(delta, 2, false)));
    if (Number.isFinite(delta)) value.append(element("span", "result-percent", "%"));
    value.title = deltaText(delta, 6);
    description.removeAttribute("title");
    if (result.baseline.damage === 0 && result.candidate.damage === 0) {
      description.textContent = "前後皆無法破防，期望傷害都是 0。";
    } else if (delta === Infinity) {
      description.textContent = "從無法破防變為可造成傷害；相對增幅為無限大。";
    } else if (result.candidate.damage === 0) {
      description.textContent = "這個方案將無法破防，期望傷害降為 0。";
    } else if (!state.scenario.some((item) => item.lines !== 0)) {
      description.textContent = "尚未增減潛能，與目前角色相同。";
    } else {
      const removed = state.scenario.reduce((sum, item) => sum + Math.max(0, -item.lines), 0);
      const added = state.scenario.reduce((sum, item) => sum + Math.max(0, item.lines), 0);
      description.textContent = `移除 ${removed} 排 · 增加 ${added} 排；其他戰鬥條件不變。`;
    }
  }

  function renderDerived() {
    const baseline = calc.calculateBaseline(state);
    renderSummary(baseline);
    currentResult = calc.compareScenario(state);
    renderResult(currentResult, baseline);
    if (ui.analysisTab === "individual") renderIndividualTable();
  }

  function changed() {
    updateEquipment();
    updateScenarioRows();
    renderDerived();
    scheduleSave();
  }

  function renderIndividualControls() {
    const group = state.analysis.group;
    const effects = calc.EFFECTS.filter((effect) => effect.group === group);
    if (!effects.some((effect) => effect.id === ui.individualEffect)) ui.individualEffect = effects[0].id;
    const effect = effectById.get(ui.individualEffect);
    effectOptions($("individual-effect"), effects, effect.id);
    for (const button of document.querySelectorAll("[data-effect-group]")) {
      button.setAttribute("aria-pressed", String(button.dataset.effectGroup === group));
    }
    ui.individualCustomValue = state.analysis.customValues[effect.id];
    $("individual-custom-value").value = String(ui.individualCustomValue);
    $("individual-unit").textContent = effect.unit;
    $("individual-custom-label").textContent = effect.unit === "%" ? "自訂潛能 %" : "自訂潛能值";
    configureValueInput($("individual-custom-value"), effect);
    markInput($("individual-custom-value"));
    for (const button of document.querySelectorAll("[data-range]")) {
      button.setAttribute("aria-pressed", String(button.dataset.range === ui.range));
      button.textContent = (button.dataset.range === "positive" ? "增加" : "移除")
        + (effect.id === "ignoreDefensePct" ? "" : "一排");
    }
    $("individual-mode-label").textContent = effect.id === "ignoreDefensePct" ? "無視防禦多排比較" : "單排比較";
  }

  function comparisonButton(effect, value, lines, key, variant = "matrix", custom = false) {
    const result = calc.compareScenario(state, [{ id: "individual", effect: effect.id, value, lines }]);
    matrixResults.set(key, { effect: effect.id, value, lines, result });
    const button = element("button", variant === "matrix" ? "" : variant);
    button.type = "button";
    button.dataset.matrixKey = key;
    button.dataset.effect = effect.id;
    button.dataset.value = String(value);
    button.dataset.lines = String(lines);
    button.dataset.custom = String(custom);
    const labelText = `${effect.label}每排 ${number(value)}${effect.unit}，${lines < 0 ? "移除" : "增加"} ${Math.abs(lines)} 排`;
    let output = "—";
    if (result.ok) {
      output = deltaText(result.deltaPct, 2, true, true);
      button.classList.add(result.deltaPct > 0 ? "gain" : result.deltaPct < 0 ? "loss" : "neutral");
      button.title = `${labelText}\n期望 DPS ${deltaText(result.deltaPct, 6)}\n點選以加入合併方案`;
      button.setAttribute("aria-label", `${labelText}，期望 DPS ${deltaText(result.deltaPct)}，加入方案`);
      button.dataset.deltaPct = String(result.deltaPct);
    } else {
      button.classList.add("invalid-cell");
      button.title = result.errors.join("\n");
      button.setAttribute("aria-label", `${labelText}，${result.status === "insufficient-data" ? "資料不足" : "不可行"}。${result.errors.join("；")}`);
    }
    if (variant === "matrix") button.textContent = output;
    else {
      const outcome = element("span", "single-effect-outcome");
      outcome.append(
        element("span", "single-effect-caption", "DPS 變化"),
        element("strong", "single-effect-delta", output),
      );
      button.append(
        element("span", "single-effect-label", `${custom ? "自訂潛能" : "潛能"} ${number(value, 3)}${effect.unit}`),
        outcome,
      );
    }
    return button;
  }

  function individualValues(effect) {
    if (effect.unit === "點") return Array.from({ length: 12 }, (_, index) => (index + 1) * 2);
    if (effect.id === "bossDamagePct") return [1, 2, 3, 4, 5, 10, 15, 20, 25, 30, 35, 40];
    if (effect.id === "critMinPct" || effect.id === "critMaxPct") return [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15];
    return Array.from({ length: 12 }, (_, index) => index + 1);
  }

  function renderIndividualTable() {
    const effect = effectById.get(ui.individualEffect);
    const container = $("individual-table");
    matrixResults = new Map();
    if (effect.id !== "ignoreDefensePct") {
      container.dataset.mode = "single";
      const lines = ui.range === "positive" ? 1 : -1;
      const grid = element("div", "single-effect-grid");
      grid.setAttribute("role", "group");
      grid.setAttribute("aria-label", `${effect.label}，${lines === 1 ? "增加" : "移除"}一排的個別效益`);
      for (const value of individualValues(effect)) {
        grid.append(comparisonButton(effect, value, lines, `preset:${value}`, "single-effect-card"));
      }
      const custom = comparisonButton(effect, ui.individualCustomValue, lines, "custom", "single-custom-result", true);
      container.replaceChildren(grid, custom);
      return;
    }
    container.dataset.mode = "matrix";
    const values = effect.values.map((value) => ({ value, custom: false }));
    values.push({ value: ui.individualCustomValue, custom: true });
    const counts = Array.from({ length: 6 }, (_, index) => (index + 1) * (ui.range === "positive" ? 1 : -1));
    const table = element("table", "effect-table");
    const caption = element("caption", "effect-table-caption", "DPS 變化（相較目前角色）");
    const thead = element("thead");
    const header = element("tr");
    const first = element("th", "", "潛能 %");
    first.scope = "col";
    header.append(first);
    for (const lines of counts) {
      const th = element("th", "", lines > 0 ? `+${lines} 排` : `${lines} 排`);
      th.scope = "col";
      header.append(th);
    }
    thead.append(header);
    const tbody = element("tbody");
    values.forEach((entry, rowIndex) => {
      const row = element("tr");
      const label = element("th", "", `${number(entry.value, 3)}${effect.unit}`);
      label.scope = "row";
      if (entry.custom) label.append(element("small", "", "自訂"));
      row.append(label);
      for (const lines of counts) {
        const key = `${rowIndex}:${lines}`;
        const cell = element("td");
        cell.append(comparisonButton(effect, entry.value, lines, key, "matrix", entry.custom));
        row.append(cell);
      }
      tbody.append(row);
    });
    table.append(caption, thead, tbody);
    container.replaceChildren(table);
  }

  function activateTab(group, name, focus = false) {
    for (const button of document.querySelectorAll(`[data-tab-group="${group}"]`)) {
      const active = button.dataset.tab === name;
      button.setAttribute("aria-selected", String(active));
      button.tabIndex = active ? 0 : -1;
      $(button.getAttribute("aria-controls")).hidden = !active;
      if (active && focus) button.focus();
    }
    if (group === "equipment") {
      ui.equipmentTab = name;
      syncEquipmentPlayback();
    } else if (group === "character") ui.characterTab = name;
    else if (group === "analysis") {
      ui.analysisTab = name;
      if (name === "individual") {
        renderIndividualControls();
        renderIndividualTable();
      }
    }
  }

  function showHelp(section = "start") {
    const dialog = $(`help-${section}-dialog`);
    for (const open of document.querySelectorAll("dialog[open]")) open.close();
    dialog.showModal();
    dialog.scrollTop = 0;
  }

  function showBreakdown() {
    if (!currentResult?.ok) return;
    const { baseline, candidate, deltaPct } = currentResult;
    const container = $("breakdown-content");
    const headline = element("p", "breakdown-headline", "合併方案期望 DPS");
    headline.classList.add(deltaPct > 0 ? "gain" : deltaPct < 0 ? "loss" : "neutral");
    headline.append(element("strong", "", deltaText(deltaPct, 4)));
    const table = element("table", "breakdown-table");
    const thead = element("thead");
    const headrow = element("tr");
    for (const title of ["項目", "目前", "替換後", "變化"]) {
      const th = element("th", "", title);
      th.scope = "col";
      headrow.append(th);
    }
    thead.append(headrow);
    const body = element("tbody");
    const sections = [
      ["attack", "攻擊力", [
        ["基礎攻擊力", "baseAttack", ""], ["攻擊加成", "attackPct", "%"], ["總攻擊力", "totalAttack", ""],
      ]],
      ["main", "主屬性", [
        ["回推基礎主屬", "baseMainStat", "", 0], ["主屬加成", "mainStatPct", "%"], ["總主屬值", "totalMainStat", ""],
      ]],
      ["sub", "副屬性", [
        ["回推基礎副屬", "baseSubStat", "", 0], ["副屬加成", "subStatPct", "%"], ["總副屬值", "totalSubStat", ""],
      ]],
      ["special", "特殊增傷", [
        ["傷害", "damagePct", "%"], ["BOSS 攻擊力", "bossDamagePct", "%"], ["有效無視防禦", "ignoreDefensePct", "%"],
      ]],
      ["critical", "爆擊", [
        ["爆擊率", "critRatePct", "%"], ["最小爆傷", "critMinPct", "%"], ["最大爆傷", "critMaxPct", "%"],
      ]],
    ];
    function addRow(label, before, after, unit = "", digits = 4, id = "") {
      const row = element("tr");
      if (id) row.dataset.stat = id;
      const labelCell = element("th", "", label);
      labelCell.scope = "row";
      const difference = after - before;
      const isChanged = Math.abs(difference) > Number.EPSILON * Math.max(1, Math.abs(before), Math.abs(after)) * 16;
      const direction = !isChanged ? "neutral" : difference > 0 ? "gain" : "loss";
      row.append(labelCell, element("td", "", `${number(before, digits)}${unit}`));
      row.append(element("td", isChanged ? `changed ${direction}` : "", `${number(after, digits)}${unit}`));
      const diffCell = element("td", "diff-cell");
      let change = "—";
      if (isChanged) {
        const magnitude = Math.abs(difference);
        const amount = magnitude < 10 ** -digits / 2 ? `<${10 ** -digits}` : number(magnitude, digits);
        const suffix = unit === "%" ? " 百分點" : unit === "×" ? " 倍" : "";
        change = `${difference > 0 ? "↑ +" : "↓ −"}${amount}${suffix}`;
      }
      diffCell.append(element("span", `change-badge ${direction}`, change));
      row.append(diffCell);
      body.append(row);
    }
    function addSection(id, title) {
      const section = element("tr", "table-section");
      section.dataset.section = id;
      const cell = element("th", "", title);
      cell.colSpan = 4;
      cell.scope = "colgroup";
      section.append(cell);
      body.append(section);
    }
    for (const [id, title, rows] of sections) {
      addSection(id, title);
      for (const [label, key, unit, digits] of rows) addRow(label, baseline.stats[key], candidate.stats[key], unit, digits, key);
    }
    addSection("multipliers", "整體傷害倍率");
    addRow("主副屬乘區（4 主＋副）", baseline.factors.stat, candidate.factors.stat);
    addRow("傷害／BOSS 倍率", baseline.factors.damage, candidate.factors.damage, "×");
    addRow("防禦後可造成傷害", baseline.factors.defense * 100, candidate.factors.defense * 100, "%");
    addRow("期望爆擊倍率", baseline.factors.critical, candidate.factors.critical, "×");
    table.append(thead, body);
    container.replaceChildren(headline, table, element("p", "inset-note", "綠色表示增加，橘紅表示減少。基礎主副屬顯示四捨五入整數，其餘數值最多顯示四位小數；實際計算皆保留精度。"));
    $("breakdown-dialog").showModal();
  }

  function renderAll() {
    renderEquipment();
    renderSources();
    renderExtras();
    renderScenario();
    fillBoundInputs();
    renderBuilder();
    renderIndividualControls();
    renderDerived();
  }

  function replaceState(nextState) {
    clearTimeout(saveTimer);
    state = nextState;
    ui.builderEffect = "attackPct";
    ui.builderLines = 1;
    ui.builderValue = state.analysis.customValues[ui.builderEffect];
    if (storageMode === "corrupt") storageMode = "ready";
    renderAll();
    persist();
  }

  async function importFile(file) {
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) {
      notify("匯入檔案超過 1 MB，請選擇由本工具匯出的角色 JSON。", true);
      $("import-file").value = "";
      return;
    }
    $("import-button").disabled = true;
    try {
      const parsed = calc.parseProfile(await file.text());
      if (!parsed.ok) {
        notify(`匯入失敗，原資料未變更。\n${parsed.errors.slice(0, 4).join("\n")}`, true);
        return;
      }
      replaceState(parsed.state);
      notify("可用欄位已完整匯入。");
    } catch (error) {
      notify("無法讀取匯入檔案，請確認檔案可存取且是有效的角色 JSON。", true);
      console.error("匯入檔案失敗：", error);
    } finally {
      $("import-button").disabled = false;
      $("import-file").value = "";
    }
  }

  function exportFile() {
    const parsed = calc.parseProfile(state);
    if (!parsed.ok) {
      notify(`請先修正欄位再匯出。\n${parsed.errors.slice(0, 3).join("\n")}`, true);
      return;
    }
    const blob = new Blob([`${JSON.stringify(parsed.state, null, 2)}\n`], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = element("a");
    anchor.href = url;
    const date = new Date();
    const stamp = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    anchor.download = `maplestar-character-${stamp}.json`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify("已產生角色 JSON，包含全部輸入及試算方案。");
  }

  document.addEventListener("input", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    if (input.dataset.bind) {
      setPath(input.dataset.bind, input.type === "number" ? input.valueAsNumber : input.value);
      markInput(input);
      changed();
    } else if (input.dataset.extraId) {
      const source = state.extras.ignoreDefense.find((item) => item.id === input.dataset.extraId);
      source[input.dataset.extraField] = input.type === "number" ? input.valueAsNumber : input.value;
      markInput(input);
      changed();
    } else if (input.dataset.scenarioLines) {
      const modifier = state.scenario.find((item) => item.id === input.dataset.scenarioLines);
      modifier.lines = input.valueAsNumber;
      markInput(input);
      changed();
    }
  });

  $("equipment-grid").addEventListener("click", (event) => {
    const button = event.target.closest("[data-slot]");
    if (button) selectSlot(button.dataset.slot);
  });
  $("equipment-view").addEventListener("change", () => setEquipmentView($("equipment-view").value, true));
  $("equipment-playback").addEventListener("click", () => {
    ui.equipmentPlaying = !ui.equipmentPlaying;
    syncEquipmentPlayback();
  });
  reducedMotion.addEventListener("change", (event) => {
    if (event.matches) {
      ui.equipmentPlaying = false;
      syncEquipmentPlayback();
      clearTimeout(equipmentFadeTimer);
      $("equipment-grid").dataset.transitioning = "false";
    }
  });
  $("equipment-grid").addEventListener("keydown", (event) => {
    const button = event.target.closest("[data-slot]");
    if (!button) return;
    const current = slotById.get(button.dataset.slot);
    const vectors = { ArrowLeft: [0, -1], ArrowRight: [0, 1], ArrowUp: [-1, 0], ArrowDown: [1, 0] };
    let target;
    if (event.key === "Home") target = calc.EQUIPMENT_SLOTS[0];
    else if (event.key === "End") target = calc.EQUIPMENT_SLOTS.at(-1);
    else if (vectors[event.key]) {
      const [dr, dc] = vectors[event.key];
      let row = current.row + dr;
      let col = current.col + dc;
      while (row >= 0 && row < 6 && col >= 0 && col < 5) {
        target = calc.EQUIPMENT_SLOTS.find((item) => item.row === row && item.col === col);
        if (target) break;
        row += dr;
        col += dc;
      }
    } else return;
    event.preventDefault();
    if (target) selectSlot(target.id, true);
  });

  for (const button of document.querySelectorAll("[data-tab-group]")) {
    button.addEventListener("click", () => activateTab(button.dataset.tabGroup, button.dataset.tab));
    button.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const siblings = [...document.querySelectorAll(`[data-tab-group="${button.dataset.tabGroup}"]`)];
      let index = siblings.indexOf(button);
      if (event.key === "Home") index = 0;
      else if (event.key === "End") index = siblings.length - 1;
      else index = (index + (event.key === "ArrowRight" ? 1 : -1) + siblings.length) % siblings.length;
      activateTab(button.dataset.tabGroup, siblings[index].dataset.tab, true);
    });
  }

  $("add-ignore-button").addEventListener("click", () => {
    if (state.extras.ignoreDefense.length >= calc.LIMITS.extraIgnoreDefense) {
      notify(`最多可填入 ${calc.LIMITS.extraIgnoreDefense} 項獨立無視來源。`, true);
      return;
    }
    const entry = { id: uniqueId("ignore"), name: "額外無視", value: 0 };
    state.extras.ignoreDefense.push(entry);
    renderExtras();
    changed();
    const lastName = $("extra-ignore-list").lastElementChild.querySelector('input[type="text"]');
    lastName.focus();
    lastName.select();
  });
  $("extra-ignore-list").addEventListener("click", (event) => {
    const button = event.target.closest("[data-remove-extra]");
    if (!button) return;
    state.extras.ignoreDefense = state.extras.ignoreDefense.filter((item) => item.id !== button.dataset.removeExtra);
    renderExtras();
    changed();
  });

  $("scenario-list").addEventListener("click", (event) => {
    const remove = event.target.closest("[data-remove-modifier]");
    if (remove) {
      state.scenario = state.scenario.filter((item) => item.id !== remove.dataset.removeModifier);
      renderScenario();
      changed();
      return;
    }
    const step = event.target.closest("[data-scenario-step]");
    if (!step) return;
    stepScenarioLines(step.dataset.scenarioId, Number(step.dataset.scenarioStep));
  });
  $("scenario-list").addEventListener("keydown", (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.dataset.scenarioLines
      || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    stepScenarioLines(input.dataset.scenarioLines, event.key === "ArrowUp" ? 1 : -1);
  });

  function nextLineCount(lines, direction) {
    const next = lines + direction;
    return next === 0 ? direction : next;
  }

  function stepScenarioLines(id, direction) {
    const modifier = state.scenario.find((item) => item.id === id);
    if (!modifier) {
      notify("找不到要調整的潛能變動，請重新選擇。", true);
      return;
    }
    if (!Number.isInteger(modifier.lines)) {
      notify("請先把排數填成 −6～＋6 之間的整數。", true);
      return;
    }
    const next = nextLineCount(modifier.lines, direction);
    if (next < -6 || next > 6) {
      notify("每項潛能的排數範圍是 −6～＋6。", true);
      return;
    }
    modifier.lines = next;
    const input = [...$("scenario-list").querySelectorAll("[data-scenario-lines]")]
      .find((item) => item.dataset.scenarioLines === id);
    if (input) input.value = String(next);
    changed();
  }
  $("clear-scenario").addEventListener("click", () => {
    state.scenario = [];
    renderScenario();
    changed();
  });
  $("builder-effect").addEventListener("change", () => {
    ui.builderEffect = $("builder-effect").value;
    ui.builderValue = state.analysis.customValues[ui.builderEffect];
    renderBuilder();
  });
  function setBuilderValue(value) {
    ui.builderValue = value;
    const effect = effectById.get(ui.builderEffect);
    if (validPotentialValue(effect, value)) {
      state.analysis.customValues[effect.id] = value;
      if (ui.individualEffect === effect.id) ui.individualCustomValue = value;
      scheduleSave();
    }
    updateBuilder();
  }
  $("builder-presets").addEventListener("click", (event) => {
    const button = event.target.closest("[data-preset]");
    if (!button) return;
    $("builder-value").value = button.dataset.preset;
    setBuilderValue(Number(button.dataset.preset));
  });
  $("builder-value").addEventListener("input", () => setBuilderValue($("builder-value").valueAsNumber));
  $("builder-lines").addEventListener("input", () => {
    ui.builderLines = $("builder-lines").valueAsNumber;
    updateBuilder();
  });
  $("builder-lines").addEventListener("keydown", (event) => {
    if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    stepBuilder(event.key === "ArrowUp" ? 1 : -1);
  });
  function stepBuilder(amount) {
    if (!Number.isInteger(ui.builderLines)) {
      builderError("請先填入 −6～＋6 之間的整數排數。");
      return;
    }
    const next = nextLineCount(ui.builderLines, amount);
    if (next < -6 || next > 6) {
      builderError("每項潛能的排數範圍是 −6～＋6。");
      return;
    }
    ui.builderLines = next;
    $("builder-lines").value = String(next);
    updateBuilder();
  }
  $("builder-minus").addEventListener("click", () => stepBuilder(-1));
  $("builder-plus").addEventListener("click", () => stepBuilder(1));
  $("add-potential").addEventListener("click", () => {
    if (addModifier(ui.builderEffect, ui.builderValue, ui.builderLines)) {
      const effect = effectById.get(ui.builderEffect);
      notify(`已套用 ${effect.label} ${number(ui.builderValue)}${effect.unit}，${ui.builderLines > 0 ? "+" : ""}${ui.builderLines} 排。`);
    }
  });

  for (const button of document.querySelectorAll("[data-effect-group]")) {
    button.addEventListener("click", () => {
      state.analysis.group = button.dataset.effectGroup;
      renderIndividualControls();
      renderIndividualTable();
      scheduleSave();
    });
  }
  $("individual-effect").addEventListener("change", () => {
    ui.individualEffect = $("individual-effect").value;
    renderIndividualControls();
    renderIndividualTable();
  });
  for (const button of document.querySelectorAll("[data-range]")) {
    button.addEventListener("click", () => {
      ui.range = button.dataset.range;
      for (const item of document.querySelectorAll("[data-range]")) item.setAttribute("aria-pressed", String(item === button));
      renderIndividualTable();
    });
  }
  $("individual-custom-value").addEventListener("input", () => {
    const input = $("individual-custom-value");
    const effect = effectById.get(ui.individualEffect);
    ui.individualCustomValue = input.valueAsNumber;
    markInput(input);
    if (validPotentialValue(effect, ui.individualCustomValue)) {
      state.analysis.customValues[effect.id] = ui.individualCustomValue;
      scheduleSave();
    }
    renderIndividualTable();
  });
  $("individual-table").addEventListener("click", (event) => {
    const button = event.target.closest("[data-matrix-key]");
    if (!button) return;
    const entry = matrixResults.get(button.dataset.matrixKey);
    if (!entry.result.ok) {
      notify(entry.result.errors.join("\n"), true);
      return;
    }
    if (addModifier(entry.effect, entry.value, entry.lines)) {
      activateTab("analysis", "combined");
      notify("已加入合併方案；整體結果已連同其他變動重新計算。");
    }
  });

  for (const button of document.querySelectorAll("[data-help]")) {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      showHelp(button.dataset.help);
    });
  }
  $("help-button").addEventListener("click", () => showHelp());
  $("formula-button").addEventListener("click", () => showHelp("formula"));
  $("breakdown-button").addEventListener("click", showBreakdown);
  $("reset-button").addEventListener("click", () => $("reset-dialog").showModal());
  for (const button of document.querySelectorAll("[data-close-dialog]")) {
    button.addEventListener("click", () => button.closest("dialog").close());
  }
  for (const dialog of document.querySelectorAll("dialog")) {
    dialog.addEventListener("click", (event) => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    });
  }
  $("load-example").addEventListener("click", () => {
    $("reset-dialog").close();
    replaceState(calc.createDefaultState());
    notify("已載入操作用示範數值，可直接改成自己的角色。");
  });
  $("start-empty").addEventListener("click", () => {
    $("reset-dialog").close();
    replaceState(calc.createEmptyState());
    activateTab("equipment", "equipment");
    activateTab("character", "panel");
    activateTab("analysis", "combined");
    selectSlot("weapon");
    notify("已建立空白角色，請先填裝備攻擊力與角色面板。");
  });
  $("import-button").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", () => importFile($("import-file").files[0]));
  $("export-button").addEventListener("click", exportFile);
  window.addEventListener("pagehide", () => {
    clearInterval(equipmentCycleTimer);
    clearTimeout(equipmentFadeTimer);
    $("equipment-grid").dataset.transitioning = "false";
    updateEquipmentValues();
    persist();
  });
  window.addEventListener("pageshow", syncEquipmentPlayback);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") persist();
    syncEquipmentPlayback();
  });

  for (const note of document.querySelectorAll("[data-crit-mechanics-note]")) {
    note.textContent = CRIT_MECHANICS_WARNING;
  }
  restore();
  ui.builderValue = state.analysis.customValues[ui.builderEffect];
  renderAll();
  syncEquipmentPlayback();
  persist();
  if (startupNotice) notify(startupNotice, true);
})();
