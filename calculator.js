const MapleCalc = (() => {
  "use strict";

  const EQUIPMENT_FIELDS = [
    "baseAttack", "attackPct", "mainStatPct", "subStatPct", "allStatPct",
  ];
  const CHARACTER_FIELDS = [
    "totalMainStat", "totalSubStat", "damagePct", "bossDamagePct",
    "ignoreDefensePct", "critRatePct", "critMinPct", "critMaxPct",
  ];
  const GROUPS = ["boss", "attack", "stats", "critical"];
  const FIELD_LABELS = {
    baseAttack: "基礎攻擊力",
    attackPct: "攻擊百分比",
    mainStatPct: "主屬百分比",
    subStatPct: "副屬百分比",
    allStatPct: "全屬百分比",
  };
  const FORBIDDEN_KEYS = new Set(["__proto__", "prototype", "constructor"]);
  const SCHEMA_VERSION = 2;
  const TOLERANCE = 1e-10;
  const LIMITS = Object.freeze({
    profileCharacters: 500000,
    modifiers: 120,
    extraIgnoreDefense: 120,
    nameCharacters: 120,
    idCharacters: 80,
    depth: 16,
    nodes: 10000,
  });

  const EQUIPMENT_SLOTS = Object.freeze([
    ["badge", "胸章", 0, 0],
    ["hat", "帽子", 0, 1],
    ["emblem", "副武 1", 0, 2],
    ["heart", "心臟", 0, 4],
    ["medal", "勳章", 1, 0],
    ["face", "臉飾", 1, 1],
    ["title", "稱號", 1, 2],
    ["ring3", "戒指 3", 1, 3],
    ["ring4", "戒指 4", 1, 4],
    ["pocket", "口袋", 2, 0],
    ["eye", "眼飾", 2, 1],
    ["earrings", "耳環", 2, 3],
    ["shoulder", "肩膀", 2, 4],
    ["cape", "披風", 3, 0],
    ["top", "上衣", 3, 1],
    ["pendant", "項鍊", 3, 2],
    ["weapon", "武器", 3, 3],
    ["shield", "副武 2", 3, 4],
    ["gloves", "手套", 4, 0],
    ["bottom", "褲裙", 4, 1],
    ["belt", "腰帶", 4, 2],
    ["ring1", "戒指 1", 4, 3],
    ["ring2", "戒指 2", 4, 4],
    ["totem", "圖騰", 5, 0],
    ["shoes", "鞋子", 5, 2],
  ].map(([id, label, row, col]) => Object.freeze({
    id, label, row, col, icon: id.startsWith("ring") ? "ring" : id,
  })));

  const SOURCES = Object.freeze([
    ["set", "套裝效果", ["baseAttack", "attackPct", "allStatPct"]],
    ["pets", "寵物與寵裝", ["baseAttack", "attackPct", "allStatPct"]],
    ["collection", "圖鑑", ["baseAttack", "attackPct", "allStatPct"]],
    ["skills", "技能與增益", ["baseAttack", "attackPct"]],
    ["blessing", "精靈／女皇祝福", ["baseAttack"]],
    ["link", "傳授", ["baseAttack", "attackPct", "allStatPct"]],
    ["other", "其他來源", ["baseAttack", "attackPct", "allStatPct"]],
  ].map(([id, label, fields]) => Object.freeze({
    id, label, fields: Object.freeze(fields),
  })));

  const EFFECTS = Object.freeze([
    ["damagePct", "傷害", "%", [3, 6, 9, 12], 9, "boss"],
    ["bossDamagePct", "BOSS 攻擊力", "%", [10, 20, 30, 40], 30, "boss"],
    ["ignoreDefensePct", "無視防禦", "%", [15, 30, 35, 40], 30, "boss"],
    ["attackPct", "攻擊", "%", [3, 6, 9, 12], 9, "attack"],
    ["baseAttack", "基礎攻擊力", "點", [2, 4, 8, 16], 10, "attack"],
    ["mainStatPct", "主屬", "%", [3, 6, 9, 12], 9, "stats"],
    ["baseMainStat", "基礎主屬", "點", [2, 4, 8, 16], 10, "stats"],
    ["subStatPct", "副屬", "%", [3, 6, 9, 12], 9, "stats"],
    ["baseSubStat", "基礎副屬", "點", [2, 4, 8, 16], 10, "stats"],
    ["allStatPct", "全屬", "%", [3, 6, 9, 12], 9, "stats"],
    ["critRatePct", "爆擊率", "%", [3, 6, 9, 12], 9, "critical"],
    ["critMinPct", "最小爆傷", "%", [1, 3, 5, 15], 5, "critical"],
    ["critMaxPct", "最大爆傷", "%", [1, 3, 5, 15], 5, "critical"],
  ].map(([id, label, unit, values, customValue, group]) => Object.freeze({
    id, label, unit, values: Object.freeze(values), customValue, group,
  })));
  const EFFECT_BY_ID = new Map(EFFECTS.map((effect) => [effect.id, effect]));
  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const isRecord = (value) => value !== null
    && typeof value === "object" && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype
      || Object.getPrototypeOf(value) === null);

  function createEmptyState() {
    return {
      schemaVersion: SCHEMA_VERSION,
      character: {
        name: "我的冒險家",
        totalMainStat: 1,
        totalSubStat: 1,
        damagePct: 0,
        bossDamagePct: 0,
        ignoreDefensePct: 0,
        critRatePct: 0,
        critMinPct: 100,
        critMaxPct: 100,
      },
      equipment: Object.fromEntries(EQUIPMENT_SLOTS.map(({ id }) => [
        id, Object.fromEntries(EQUIPMENT_FIELDS.map((field) => [field, 0])),
      ])),
      sources: Object.fromEntries(SOURCES.map(({ id, fields }) => [
        id, Object.fromEntries(fields.map((field) => [field, 0])),
      ])),
      extras: { damagePct: 0, bossDamagePct: 0, ignoreDefense: [] },
      boss: { name: "自訂 BOSS", defensePct: 80 },
      scenario: [],
      analysis: {
        group: "boss",
        customValues: Object.fromEntries(EFFECTS.map(({ id, customValue }) => [
          id, customValue,
        ])),
      },
    };
  }

  function createDefaultState() {
    const state = createEmptyState();
    Object.assign(state.character, {
      name: "範例冒險家",
      totalMainStat: 1203,
      totalSubStat: 123,
      ignoreDefensePct: 9,
      critRatePct: 50,
      critMinPct: 123,
      critMaxPct: 153,
    });
    Object.assign(state.equipment.weapon, { baseAttack: 120, attackPct: 12 });
    Object.assign(state.equipment.gloves, { baseAttack: 10, mainStatPct: 9 });
    state.equipment.hat.mainStatPct = 12;
    state.equipment.top.mainStatPct = 9;
    state.equipment.bottom.mainStatPct = 9;
    state.equipment.shoes.mainStatPct = 6;
    state.equipment.cape.allStatPct = 6;
    state.equipment.pendant.allStatPct = 6;
    for (const id of ["ring1", "ring2", "ring3", "ring4"]) {
      Object.assign(state.equipment[id], { baseAttack: 3, allStatPct: 3 });
    }
    state.sources.set.baseAttack = 25;
    state.sources.pets.baseAttack = 20;
    state.sources.skills.baseAttack = 30;
    state.sources.blessing.baseAttack = 20;
    state.sources.link.attackPct = 3;
    state.scenario = [
      { id: "demo-attack", effect: "attackPct", value: 9, lines: -1 },
      { id: "demo-boss", effect: "bossDamagePct", value: 30, lines: 1 },
    ];
    return state;
  }

  function inspectPayload(value) {
    const errors = [];
    const ancestors = new Set();
    let nodes = 0;
    let characters = 0;
    function inspect(item, depth) {
      if (errors.length) return;
      nodes += 1;
      if (nodes > LIMITS.nodes || depth > LIMITS.depth) {
        errors.push("設定資料的大小或巢狀層數超過上限。");
        return;
      }
      if (typeof item === "string") {
        characters += item.length;
        if (characters > LIMITS.profileCharacters) {
          errors.push("設定資料的文字總長度超過上限。");
        }
        return;
      }
      if (typeof item === "number") {
        if (!Number.isFinite(item)) errors.push("設定資料不能包含非有限數字。");
        return;
      }
      if (item === null || typeof item === "boolean") return;
      if (typeof item !== "object") {
        errors.push("設定資料包含不支援的資料型別。");
        return;
      }
      if (!isRecord(item) && !(Array.isArray(item)
        && Object.getPrototypeOf(item) === Array.prototype)) {
        errors.push("設定資料只能使用一般物件與陣列。");
        return;
      }
      if (ancestors.has(item)) {
        errors.push("設定資料不能包含循環參照。");
        return;
      }
      if (Array.isArray(item)) {
        if (item.length > LIMITS.nodes) {
          errors.push("設定資料的陣列長度超過上限。");
          return;
        }
        for (let index = 0; index < item.length; index += 1) {
          if (!hasOwn(item, index)) {
            errors.push("設定資料的陣列不能包含空缺。");
            return;
          }
        }
      }
      ancestors.add(item);
      for (const key of Reflect.ownKeys(item)) {
        if (errors.length) break;
        if (typeof key !== "string" || FORBIDDEN_KEYS.has(key)) {
          errors.push("設定資料包含不允許的屬性名稱。");
          break;
        }
        characters += key.length;
        if (characters > LIMITS.profileCharacters) {
          errors.push("設定資料的文字總長度超過上限。");
          break;
        }
        const descriptor = Object.getOwnPropertyDescriptor(item, key);
        if (!descriptor || !hasOwn(descriptor, "value")) {
          errors.push("設定資料不能包含動態存取屬性。");
          break;
        }
        inspect(descriptor.value, depth + 1);
      }
      ancestors.delete(item);
    }
    try {
      inspect(value, 0);
    } catch {
      errors.push("無法安全讀取設定資料。");
    }
    return errors;
  }

  function recordField(object, key, label, errors) {
    if (!hasOwn(object, key) || !isRecord(object[key])) {
      errors.push(`${label}必須是完整的資料物件。`);
      return null;
    }
    return object[key];
  }

  function numberField(object, key, label, errors, min = 0, max = Infinity) {
    const value = object[key];
    if (!hasOwn(object, key) || typeof value !== "number" || !Number.isFinite(value)) {
      errors.push(`${label}必須是有限數字。`);
    } else if (value < min) {
      errors.push(`${label}不得小於 ${min}。`);
    } else if (value > max) {
      errors.push(`${label}不得大於 ${max}。`);
    }
  }

  function stringField(object, key, label, errors, isId = false) {
    const value = object[key];
    const limit = isId ? LIMITS.idCharacters : LIMITS.nameCharacters;
    if (!hasOwn(object, key) || typeof value !== "string"
      || value.length > limit || (isId && value.length === 0)) {
      errors.push(`${label}必須是${isId ? "非空白的" : ""}文字，且不得超過 ${limit} 個字元。`);
    }
  }

  function listField(value, label, errors, limit) {
    if (!Array.isArray(value)) {
      errors.push(`${label}必須是陣列。`);
      return false;
    }
    if (value.length > limit) {
      errors.push(`${label}最多可有 ${limit} 筆。`);
      return false;
    }
    return true;
  }

  function validateModifiers(modifiers, errors) {
    if (!listField(modifiers, "潛能組合", errors, LIMITS.modifiers)) return;
    const ids = new Set();
    for (let index = 0; index < modifiers.length; index += 1) {
      const modifier = modifiers[index];
      const label = `第 ${index + 1} 筆潛能`;
      if (!isRecord(modifier)) {
        errors.push(`${label}必須是完整的資料物件。`);
        continue;
      }
      stringField(modifier, "id", `${label}識別碼`, errors, true);
      if (ids.has(modifier.id)) errors.push("潛能識別碼不能重複。");
      ids.add(modifier.id);
      if (!hasOwn(modifier, "effect") || !EFFECT_BY_ID.has(modifier.effect)) {
        errors.push(`${label}的效果不受支援。`);
      }
      numberField(modifier, "value", `${label}數值`, errors, 0,
        modifier.effect === "ignoreDefensePct" ? 100 : Infinity);
      numberField(modifier, "lines", `${label}條數`, errors, -6, 6);
      if (!Number.isInteger(modifier.lines)) errors.push(`${label}條數必須是整數。`);
    }
  }

  function validateState(state) {
    const errors = inspectPayload(state);
    if (errors.length) return { ok: false, errors };
    if (!isRecord(state)) return { ok: false, errors: ["設定檔必須是完整的資料物件。"] };
    if (!hasOwn(state, "schemaVersion") || state.schemaVersion !== SCHEMA_VERSION) {
      errors.push(`計算資料必須使用第 ${SCHEMA_VERSION} 版格式。`);
    }
    const character = recordField(state, "character", "角色", errors);
    if (character) {
      stringField(character, "name", "角色名稱", errors);
      numberField(character, "totalMainStat", "面板主屬", errors, 1);
      numberField(character, "totalSubStat", "面板副屬", errors, 1);
      numberField(character, "damagePct", "面板傷害百分比", errors);
      numberField(character, "bossDamagePct", "面板 BOSS 攻擊力", errors);
      numberField(character, "ignoreDefensePct", "面板無視防禦", errors, 0, 100);
      numberField(character, "critRatePct", "面板爆擊率", errors, 0, 100);
      numberField(character, "critMinPct", "面板最小爆傷", errors, 100);
      numberField(character, "critMaxPct", "面板最大爆傷", errors, 100);
    }
    const equipment = recordField(state, "equipment", "裝備", errors);
    if (equipment) {
      for (const slot of EQUIPMENT_SLOTS) {
        const item = recordField(equipment, slot.id, slot.label, errors);
        if (!item) continue;
        for (const field of EQUIPMENT_FIELDS) {
          numberField(item, field, `${slot.label}的${FIELD_LABELS[field]}`, errors);
        }
      }
    }
    const sources = recordField(state, "sources", "其他能力來源", errors);
    if (sources) {
      for (const source of SOURCES) {
        const item = recordField(sources, source.id, source.label, errors);
        if (!item) continue;
        for (const field of source.fields) {
          numberField(item, field, `${source.label}的${FIELD_LABELS[field]}`, errors);
        }
      }
    }
    const extras = recordField(state, "extras", "額外能力", errors);
    if (extras) {
      numberField(extras, "damagePct", "額外傷害百分比", errors);
      numberField(extras, "bossDamagePct", "額外 BOSS 攻擊力", errors);
      if (listField(hasOwn(extras, "ignoreDefense") ? extras.ignoreDefense : undefined,
        "額外無視防禦", errors, LIMITS.extraIgnoreDefense)) {
        const ids = new Set();
        for (let index = 0; index < extras.ignoreDefense.length; index += 1) {
          const entry = extras.ignoreDefense[index];
          const label = `第 ${index + 1} 筆額外無視防禦`;
          if (!isRecord(entry)) {
            errors.push(`${label}必須是完整的資料物件。`);
            continue;
          }
          stringField(entry, "id", `${label}識別碼`, errors, true);
          stringField(entry, "name", `${label}名稱`, errors);
          numberField(entry, "value", `${label}數值`, errors, 0, 100);
          if (ids.has(entry.id)) errors.push("額外無視防禦識別碼不能重複。");
          ids.add(entry.id);
        }
      }
    }
    const boss = recordField(state, "boss", "BOSS", errors);
    if (boss) {
      stringField(boss, "name", "BOSS 名稱", errors);
      numberField(boss, "defensePct", "BOSS 防禦率", errors);
    }
    validateModifiers(hasOwn(state, "scenario") ? state.scenario : undefined, errors);
    const analysis = recordField(state, "analysis", "分析設定", errors);
    if (analysis) {
      if (!hasOwn(analysis, "group") || !GROUPS.includes(analysis.group)) {
        errors.push("分析分類必須是已支援的分類。");
      }
      const values = recordField(analysis, "customValues", "自訂潛能數值", errors);
      if (values) {
        for (const effect of EFFECTS) {
          numberField(values, effect.id, `自訂${effect.label}`, errors, 0,
            effect.id === "ignoreDefensePct" ? 100 : Infinity);
        }
      }
    }
    return { ok: errors.length === 0, errors };
  }

  function readSupportedRecords(records, definitions) {
    return Object.fromEntries(definitions.map(({ id, fields = EQUIPMENT_FIELDS }) => {
      const item = hasOwn(records, id) ? records[id] : {};
      if (!isRecord(item)) return [id, item];
      return [id, Object.fromEntries(fields.map((field) => [
        field, hasOwn(item, field) ? item[field] : 0,
      ]))];
    }));
  }

  function parseProfile(textOrObject) {
    let input = textOrObject;
    if (typeof input === "string") {
      if (input.length > LIMITS.profileCharacters) {
        return { ok: false, errors: [`設定檔不得超過 ${LIMITS.profileCharacters} 個字元。`] };
      }
      try {
        input = JSON.parse(input);
      } catch {
        return { ok: false, errors: ["設定檔不是有效的 JSON 格式。"] };
      }
    }
    const errors = inspectPayload(input);
    if (errors.length) return { ok: false, errors };
    if (isRecord(input) && hasOwn(input, "schemaVersion") && Number.isInteger(input.schemaVersion) && input.schemaVersion > 0
      && input.schemaVersion !== SCHEMA_VERSION) {
      input = {
        ...input,
        schemaVersion: SCHEMA_VERSION,
        ...(isRecord(input.equipment) ? { equipment: readSupportedRecords(input.equipment, EQUIPMENT_SLOTS) } : {}),
        ...(isRecord(input.sources) ? { sources: readSupportedRecords(input.sources, SOURCES) } : {}),
      };
    }
    const validation = validateState(input);
    if (!validation.ok) return validation;
    const state = createEmptyState();
    state.character.name = input.character.name;
    for (const field of CHARACTER_FIELDS) state.character[field] = input.character[field];
    for (const { id } of EQUIPMENT_SLOTS) {
      for (const field of EQUIPMENT_FIELDS) state.equipment[id][field] = input.equipment[id][field];
    }
    for (const { id, fields } of SOURCES) {
      for (const field of fields) state.sources[id][field] = input.sources[id][field];
    }
    state.extras = {
      damagePct: input.extras.damagePct,
      bossDamagePct: input.extras.bossDamagePct,
      ignoreDefense: input.extras.ignoreDefense.map(({ id, name, value }) => ({ id, name, value })),
    };
    state.boss = { name: input.boss.name, defensePct: input.boss.defensePct };
    state.scenario = input.scenario.map(({ id, effect, value, lines }) => ({ id, effect, value, lines }));
    state.analysis.group = input.analysis.group;
    for (const { id } of EFFECTS) state.analysis.customValues[id] = input.analysis.customValues[id];
    return { ok: true, state, errors: [] };
  }

  class CalculationError extends Error {
    constructor(message, status = "invalid") {
      super(message);
      this.status = status;
    }
  }

  function finite(value, label) {
    if (!Number.isFinite(value)) {
      throw new CalculationError(`${label}超出可計算範圍，請降低輸入數值。`);
    }
    return value;
  }

  function sum(values, label) {
    let total = 0;
    let correction = 0;
    for (const value of values) {
      finite(value, label);
      const next = finite(total + value, label);
      correction = finite(correction + (Math.abs(total) >= Math.abs(value)
        ? (total - next) + value : (value - next) + total), label);
      total = next;
    }
    return finite(total + correction, label);
  }

  function atLeast(value, minimum, label) {
    finite(value, label);
    if (value < minimum - TOLERANCE) {
      throw new CalculationError(`${label}不得小於 ${minimum}。`);
    }
    // 只修正邊界外的浮點誤差，不四捨五入有效數值。
    return value < minimum ? minimum : value;
  }

  function failure(error) {
    return {
      ok: false,
      status: error instanceof CalculationError ? error.status : "invalid",
      errors: [error instanceof CalculationError ? error.message : "無法完成計算，請檢查設定資料。"],
    };
  }

  function collectTotals(state) {
    const totals = {};
    for (const field of EQUIPMENT_FIELDS) {
      const values = EQUIPMENT_SLOTS.map(({ id }) => state.equipment[id][field]);
      for (const { id, fields } of SOURCES) {
        if (fields.includes(field)) values.push(state.sources[id][field]);
      }
      totals[field] = sum(values, FIELD_LABELS[field]);
    }
    totals.effectiveMainStatPct = sum([totals.mainStatPct, totals.allStatPct], "有效主屬百分比");
    totals.effectiveSubStatPct = sum([totals.subStatPct, totals.allStatPct], "有效副屬百分比");
    return totals;
  }

  function calculateTotals(state) {
    const validation = validateState(state);
    if (!validation.ok) return { ok: false, errors: validation.errors };
    try {
      return { ok: true, totals: collectTotals(state) };
    } catch (error) {
      return { ok: false, errors: failure(error).errors };
    }
  }

  function baselineIgnore(state) {
    const values = [state.character.ignoreDefensePct,
      ...state.extras.ignoreDefense.map(({ value }) => value)];
    if (values.includes(100)) return { remaining: 0, logarithm: null, values };
    return {
      remaining: values.reduce((remaining, value) => remaining * (1 - value / 100), 1),
      logarithm: sum(values.map((value) => Math.log1p(-value / 100)), "無視防禦"),
      values,
    };
  }

  function integerGcd(a, b) {
    while (b !== 0n) [a, b] = [b, a % b];
    return a;
  }

  function reducedRatio(numerator, denominator) {
    if (denominator === 0n) throw new CalculationError("無法計算無視防禦比例。");
    const divisor = integerGcd(numerator, denominator);
    return [numerator / divisor, denominator / divisor];
  }

  function decimalRatio(value) {
    const [significand, exponent = "0"] = String(value).split("e");
    const [whole, fraction = ""] = significand.split(".");
    const numerator = BigInt(whole + fraction);
    const scale = fraction.length - Number(exponent);
    return scale >= 0
      ? reducedRatio(numerator, 10n ** BigInt(scale))
      : [numerator * 10n ** BigInt(-scale), 1n];
  }

  function multiplyRatios([a, b], [c, d]) {
    const first = integerGcd(a, d);
    const second = integerGcd(c, b);
    return [(a / first) * (c / second), (b / second) * (d / first)];
  }

  function damageRatioToNumber(numerator, denominator) {
    if (numerator === 0n) return 0;
    let exponent = numerator.toString(2).length - denominator.toString(2).length;
    if (exponent <= 0 && (numerator << BigInt(-exponent)) < denominator) exponent -= 1;
    const shift = Math.min(1074, 52 - exponent);
    const scaled = numerator << BigInt(shift);
    let quotient = scaled / denominator;
    const remainder = scaled % denominator;
    // 先以整數做最接近值、平手取偶數的捨入，避免大分子分母各自溢位或消去微小差值。
    if (remainder * 2n > denominator
      || (remainder * 2n === denominator && quotient % 2n !== 0n)) quotient += 1n;
    const value = Number(quotient) * 2 ** -shift;
    if (value === 0) {
      throw new CalculationError("防禦後傷害比例低於可計算範圍，請調整輸入數值。");
    }
    return finite(value, "防禦後傷害比例");
  }

  function defenseMultiplier(bossDefensePct, sources, changes) {
    if (bossDefensePct === 0) return 1;
    const counts = new Map();
    for (const value of sources) counts.set(value, (counts.get(value) || 0) + 1);
    for (const [value, lines] of changes) counts.set(value, (counts.get(value) || 0) + lines);
    if ((counts.get(100) || 0) > 0) return 1;

    // 防禦臨界點須按輸入的小數精確比較；不能把 1 - 80% 的二進位殘差當成傷害。
    let remaining = [1n, 1n];
    for (const [value, lines] of counts) {
      if (value === 0 || lines === 0) continue;
      const [percentage, scale] = decimalRatio(value);
      const [numerator, denominator] = reducedRatio(100n * scale - percentage, 100n * scale);
      const power = BigInt(Math.abs(lines));
      const factor = [numerator ** power, denominator ** power];
      remaining = multiplyRatios(remaining, lines > 0 ? factor : [factor[1], factor[0]]);
    }
    // candidateIgnore 已檢查負無視；這裡同步其僅針對浮點邊界的 0% 修正。
    if (remaining[0] > remaining[1]) remaining = [1n, 1n];
    const [boss, scale] = decimalRatio(bossDefensePct);
    const [defense, denominator] = multiplyRatios(remaining, reducedRatio(boss, 100n * scale));
    return defense >= denominator ? 0 : damageRatioToNumber(denominator - defense, denominator);
  }

  function finishResult(totals, inputStats, ignoreRemaining, ignoreSources, ignoreChanges = new Map()) {
    const stats = { ...inputStats };
    stats.baseAttack = atLeast(stats.baseAttack, 1, "基礎攻擊力");
    stats.baseMainStat = atLeast(stats.baseMainStat, 1, "基礎主屬");
    stats.baseSubStat = atLeast(stats.baseSubStat, 1, "基礎副屬");
    for (const [field, label] of [
      ["attackPct", "攻擊百分比"], ["mainStatPct", "有效主屬百分比"],
      ["subStatPct", "有效副屬百分比"], ["damagePct", "傷害百分比"],
      ["bossDamagePct", "BOSS 攻擊力"],
    ]) {
      stats[field] = atLeast(stats[field], 0, label);
    }
    stats.critMinPct = atLeast(stats.critMinPct, 100, "最小爆傷");
    stats.critMaxPct = atLeast(stats.critMaxPct, 100, "最大爆傷");
    stats.critRatePct = Math.max(0, Math.min(100, finite(stats.critRatePct, "爆擊率")));
    stats.totalMainStat = atLeast(stats.totalMainStat, 1, "面板主屬");
    stats.totalSubStat = atLeast(stats.totalSubStat, 1, "面板副屬");
    stats.totalAttack = finite(stats.baseAttack * (1 + stats.attackPct / 100), "總攻擊力");
    stats.ignoreDefensePct = (1 - ignoreRemaining) * 100;
    // 先合併再縮放，避免等效加成因分配不同產生假差異；先取一半也避免大數相加溢位。
    const factors = {
      stat: finite(4 * stats.totalMainStat + stats.totalSubStat, "屬性係數"),
      attack: stats.totalAttack,
      damage: finite(1 + (stats.damagePct / 2 + stats.bossDamagePct / 2) / 50, "傷害係數"),
      defense: defenseMultiplier(stats.bossDefensePct, ignoreSources, ignoreChanges),
      critical: finite(1 + stats.critRatePct / 100
        * ((stats.critMinPct / 2 + stats.critMaxPct / 2) / 100 - 1), "爆擊係數"),
      ignoreRemaining,
    };
    const damage = factors.defense === 0 ? 0
      : [factors.stat, factors.attack, factors.damage, factors.defense, factors.critical]
        .sort((a, b) => a - b)
        .reduce((product, factor) => finite(product * factor, "期望傷害指數"), 1);
    return {
      ok: true,
      totals: {
        ...totals,
        baseAttack: stats.baseAttack,
        attackPct: stats.attackPct,
        effectiveMainStatPct: stats.mainStatPct,
        effectiveSubStatPct: stats.subStatPct,
      },
      stats,
      factors,
      damage,
    };
  }

  function buildBaseline(state) {
    const totals = collectTotals(state);
    if (totals.baseAttack === 0) {
      throw new CalculationError("資料尚未完整：請先輸入至少 1 點基礎攻擊力。");
    }
    const ignore = baselineIgnore(state);
    const character = state.character;
    const result = finishResult(totals, {
      baseAttack: totals.baseAttack,
      attackPct: totals.attackPct,
      baseMainStat: character.totalMainStat / (1 + totals.effectiveMainStatPct / 100),
      baseSubStat: character.totalSubStat / (1 + totals.effectiveSubStatPct / 100),
      mainStatPct: totals.effectiveMainStatPct,
      subStatPct: totals.effectiveSubStatPct,
      totalMainStat: character.totalMainStat,
      totalSubStat: character.totalSubStat,
      damagePct: sum([character.damagePct, state.extras.damagePct], "傷害百分比"),
      bossDamagePct: sum([character.bossDamagePct, state.extras.bossDamagePct], "BOSS 攻擊力"),
      critRatePct: character.critRatePct,
      critMinPct: character.critMinPct,
      critMaxPct: character.critMaxPct,
      bossDefensePct: state.boss.defensePct,
    }, ignore.remaining, ignore.values);
    return { result, ignore };
  }

  function calculateBaseline(state) {
    const validation = validateState(state);
    if (!validation.ok) return { ok: false, status: "invalid", errors: validation.errors };
    try {
      return buildBaseline(state).result;
    } catch (error) {
      return failure(error);
    }
  }

  function aggregateModifiers(modifiers) {
    const grouped = new Map(EFFECTS.map(({ id }) => [id, new Map()]));
    for (const { effect, value, lines } of modifiers) {
      const values = grouped.get(effect);
      values.set(value, (values.get(value) || 0) + lines);
    }
    const additive = {};
    for (const { id, label } of EFFECTS) {
      if (id === "ignoreDefensePct") continue;
      const contributions = [...grouped.get(id)]
        .filter(([, lines]) => lines !== 0)
        .map(([value, lines]) => finite(value * lines, label))
        .sort((a, b) => Math.abs(a) - Math.abs(b) || a - b);
      additive[id] = sum(contributions, label);
    }
    return { additive, ignore: grouped.get("ignoreDefensePct") };
  }

  function candidateIgnore(baseline, changes) {
    const entries = [...changes].filter(([value, lines]) => value !== 0 && lines !== 0)
      .sort(([a], [b]) => a - b);
    if (entries.some(([value, lines]) => value === 100 && lines < 0)) {
      throw new CalculationError(
        "移除 100% 無視防禦後，無法從合計數值反推其餘來源；請提供移除後的面板數值。",
        "insufficient-data",
      );
    }
    if (entries.length === 0) return baseline.remaining;
    if (baseline.logarithm === null || entries.some(([value]) => value === 100)) return 0;
    // 對數保留極小剩餘量的反推資訊，並一次檢查全部增減後的範圍。
    const logarithm = sum([
      baseline.logarithm,
      ...entries.map(([value, lines]) => lines * Math.log1p(-value / 100)),
    ], "無視防禦");
    if (logarithm > TOLERANCE) {
      throw new CalculationError("移除的無視防禦超過目前合計，結果不得小於 0%。");
    }
    const minimumNormal = 2 ** -1022;
    let remaining = baseline.remaining;
    if (remaining >= minimumNormal) {
      const ordered = [
        ...entries.filter(([, lines]) => lines > 0),
        ...entries.filter(([, lines]) => lines < 0),
      ];
      for (const [value, lines] of ordered) {
        const factor = (1 - value / 100) ** Math.abs(lines);
        if (factor < minimumNormal) return Math.min(1, Math.exp(logarithm));
        remaining = finite(lines > 0 ? remaining * factor : remaining / factor, "無視防禦");
        if (remaining < minimumNormal) return Math.min(1, Math.exp(logarithm));
      }
      return Math.min(1, remaining);
    }
    return Math.min(1, Math.exp(logarithm));
  }

  function buildCandidate(baseline, modifiers) {
    const { additive, ignore } = aggregateModifiers(modifiers);
    const ignoreRemaining = candidateIgnore(baseline.ignore, ignore);
    const current = baseline.result;
    const totals = { ...current.totals };
    for (const field of EQUIPMENT_FIELDS) {
      totals[field] = sum([totals[field], additive[field]], FIELD_LABELS[field]);
    }
    totals.effectiveMainStatPct = atLeast(
      sum([totals.mainStatPct, totals.allStatPct], "有效主屬百分比"), 0, "有效主屬百分比",
    );
    totals.effectiveSubStatPct = atLeast(
      sum([totals.subStatPct, totals.allStatPct], "有效副屬百分比"), 0, "有效副屬百分比",
    );
    const stats = { ...current.stats };
    for (const [field, label] of [
      ["baseMainStat", "基礎主屬"], ["baseSubStat", "基礎副屬"],
      ["damagePct", "傷害百分比"], ["bossDamagePct", "BOSS 攻擊力"],
      ["critRatePct", "爆擊率"], ["critMinPct", "最小爆傷"], ["critMaxPct", "最大爆傷"],
    ]) {
      stats[field] = sum([stats[field], additive[field]], label);
    }
    stats.baseMainStat = atLeast(stats.baseMainStat, 1, "基礎主屬");
    stats.baseSubStat = atLeast(stats.baseSubStat, 1, "基礎副屬");
    stats.baseAttack = totals.baseAttack;
    stats.attackPct = totals.attackPct;
    stats.mainStatPct = totals.effectiveMainStatPct;
    stats.subStatPct = totals.effectiveSubStatPct;
    stats.totalMainStat = stats.baseMainStat === current.stats.baseMainStat
      && stats.mainStatPct === current.stats.mainStatPct ? current.stats.totalMainStat
      : finite(stats.baseMainStat * (1 + stats.mainStatPct / 100), "面板主屬");
    stats.totalSubStat = stats.baseSubStat === current.stats.baseSubStat
      && stats.subStatPct === current.stats.subStatPct ? current.stats.totalSubStat
      : finite(stats.baseSubStat * (1 + stats.subStatPct / 100), "面板副屬");
    return finishResult(totals, stats, ignoreRemaining, baseline.ignore.values, ignore);
  }

  function compareScenario(state, modifiers) {
    const validation = validateState(state);
    if (!validation.ok) return { ok: false, status: "invalid", errors: validation.errors };
    const selected = modifiers === undefined ? state.scenario : modifiers;
    const errors = inspectPayload(selected);
    if (!errors.length) validateModifiers(selected, errors);
    if (errors.length) return { ok: false, status: "invalid", errors };
    try {
      const builtBaseline = buildBaseline(state);
      const baseline = builtBaseline.result;
      const candidate = buildCandidate(builtBaseline, selected);
      if (baseline.damage === 0) {
        return {
          ok: true, baseline, candidate,
          ratio: candidate.damage === 0 ? 1 : Infinity,
          deltaPct: candidate.damage === 0 ? 0 : Infinity,
        };
      }
      const ratio = finite(candidate.damage / baseline.damage, "傷害比值");
      const deltaPct = finite((candidate.damage - baseline.damage) / baseline.damage * 100, "傷害增幅");
      return { ok: true, baseline, candidate, ratio, deltaPct };
    } catch (error) {
      return failure(error);
    }
  }

  return Object.freeze({
    EQUIPMENT_SLOTS, SOURCES, EFFECTS, LIMITS,
    createEmptyState, createDefaultState, validateState, parseProfile,
    calculateTotals, calculateBaseline, compareScenario,
  });
})();

if (typeof module !== "undefined" && module.exports) {
  module.exports = MapleCalc;
} else if (typeof globalThis !== "undefined") {
  globalThis.MapleCalc = MapleCalc;
}
