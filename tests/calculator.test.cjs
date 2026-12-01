"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { runInNewContext } = require("node:vm");
const MapleCalc = require("../calculator.js");
const {
  EQUIPMENT_SLOTS, SOURCES, EFFECTS, LIMITS,
  createEmptyState, createDefaultState, validateState, parseProfile,
  calculateTotals, calculateBaseline, compareScenario,
} = MapleCalc;

const equipmentFields = [
  "baseAttack", "attackPct", "mainStatPct", "subStatPct", "allStatPct",
];

function fixture() {
  const state = createEmptyState();
  state.equipment.weapon.baseAttack = 100;
  state.character.totalMainStat = 1000;
  state.character.totalSubStat = 100;
  state.boss.defensePct = 0;
  return state;
}

function modifiers(entries) {
  return entries.map(([effect, value, lines = 1], index) => ({
    id: `測試潛能-${index}`, effect, value, lines,
  }));
}

function compare(state, entries) {
  return compareScenario(state, modifiers(entries));
}

function success(result) {
  assert.equal(result.ok, true, result.errors && result.errors.join("；"));
  return result;
}

function invalid(result, status = "invalid") {
  assert.equal(result.ok, false);
  assert.equal(result.status, status);
  assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
  assert.equal("deltaPct" in result, false);
  assert.equal("ratio" in result, false);
}

function rejected(result) {
  assert.equal(result.ok, false);
  assert.ok(Array.isArray(result.errors) && result.errors.length > 0);
  assert.equal("state" in result, false);
}

function near(actual, expected, tolerance = 1e-11) {
  assert.ok(Number.isFinite(actual), "結果必須是有限數字");
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)),
    `預期 ${expected}，實際得到 ${actual}`);
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

test("公開裝備格位、圖示與額外來源符合約定", () => {
  assert.deepEqual(EQUIPMENT_SLOTS.map(({ id, label, row, col }) => [id, label, row, col]), [
    ["badge", "胸章", 0, 0], ["hat", "帽子", 0, 1],
    ["emblem", "副武 1", 0, 2], ["heart", "心臟", 0, 4],
    ["medal", "勳章", 1, 0], ["face", "臉飾", 1, 1],
    ["title", "稱號", 1, 2],
    ["ring3", "戒指 3", 1, 3], ["ring4", "戒指 4", 1, 4],
    ["pocket", "口袋", 2, 0], ["eye", "眼飾", 2, 1],
    ["earrings", "耳環", 2, 3], ["shoulder", "肩膀", 2, 4],
    ["cape", "披風", 3, 0], ["top", "上衣", 3, 1],
    ["pendant", "項鍊", 3, 2], ["weapon", "武器", 3, 3],
    ["shield", "副武 2", 3, 4], ["gloves", "手套", 4, 0],
    ["bottom", "褲裙", 4, 1], ["belt", "腰帶", 4, 2],
    ["ring1", "戒指 1", 4, 3], ["ring2", "戒指 2", 4, 4],
    ["totem", "圖騰", 5, 0],
    ["shoes", "鞋子", 5, 2],
  ]);
  for (const slot of EQUIPMENT_SLOTS) {
    assert.equal(slot.icon, slot.id.startsWith("ring") ? "ring" : slot.id);
  }
  assert.deepEqual(SOURCES.map(({ id, label, fields }) => [id, label, fields]), [
    ["set", "套裝效果", ["baseAttack", "attackPct", "allStatPct"]],
    ["pets", "寵物與寵裝", ["baseAttack", "attackPct", "allStatPct"]],
    ["collection", "圖鑑", ["baseAttack", "attackPct", "allStatPct"]],
    ["skills", "技能與增益", ["baseAttack", "attackPct"]],
    ["blessing", "精靈／女皇祝福", ["baseAttack"]],
    ["link", "傳授", ["baseAttack", "attackPct", "allStatPct"]],
    ["other", "其他來源", ["baseAttack", "attackPct", "allStatPct"]],
  ]);
});

test("公開潛能涵蓋四組效果、單位、預設與自訂數值", () => {
  assert.deepEqual(EFFECTS.map(({ id, label, unit, values, customValue, group }) =>
    [id, label, unit, values, customValue, group]), [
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
  ]);
  assert.ok(Object.isFrozen(EFFECTS));
  assert.ok(Object.isFrozen(EFFECTS[0].values));
  assert.ok(Object.isFrozen(SOURCES[0].fields));
  assert.ok(Object.isFrozen(EQUIPMENT_SLOTS[0]));
});

test("空白設定結構完整，但不偷偷補足零基礎攻擊力", () => {
  const state = createEmptyState();
  assert.equal(state.schemaVersion, 2);
  assert.deepEqual(state.character, {
    name: "我的冒險家", totalMainStat: 1, totalSubStat: 1,
    damagePct: 0, bossDamagePct: 0, ignoreDefensePct: 0,
    critRatePct: 0, critMinPct: 100, critMaxPct: 100,
  });
  assert.deepEqual(state.extras, { damagePct: 0, bossDamagePct: 0, ignoreDefense: [] });
  assert.deepEqual(state.boss, { name: "自訂 BOSS", defensePct: 80 });
  assert.deepEqual(state.scenario, []);
  assert.equal(state.analysis.group, "boss");
  for (const { id } of EQUIPMENT_SLOTS) {
    assert.deepEqual(Object.keys(state.equipment[id]), equipmentFields);
    assert.ok(Object.values(state.equipment[id]).every((value) => value === 0));
  }
  for (const { id, fields } of SOURCES) {
    assert.deepEqual(Object.keys(state.sources[id]), fields);
    assert.ok(Object.values(state.sources[id]).every((value) => value === 0));
  }
  for (const { id, customValue } of EFFECTS) {
    assert.equal(state.analysis.customValues[id], customValue);
  }
  assert.deepEqual(validateState(state), { ok: true, errors: [] });
  success(parseProfile(JSON.stringify(state)));
  invalid(calculateBaseline(state));
  invalid(compare(state, [["baseAttack", 100]]));
  assert.equal(state.equipment.weapon.baseAttack, 0);
});

test("摘要加總接受完整的零攻擊設定，不依賴基準傷害可否計算", () => {
  const state = createEmptyState();
  assert.deepEqual(calculateTotals(state), {
    ok: true,
    totals: {
      baseAttack: 0, attackPct: 0, mainStatPct: 0, subStatPct: 0,
      allStatPct: 0, effectiveMainStatPct: 0, effectiveSubStatPct: 0,
    },
  });
  invalid(calculateBaseline(state));
  state.equipment.weapon.attackPct = 6.25;
  state.equipment.hat.mainStatPct = 9;
  state.sources.set.allStatPct = 3;
  state.sources.link.attackPct = 1.5;
  assert.deepEqual(calculateTotals(state), {
    ok: true,
    totals: {
      baseAttack: 0, attackPct: 7.75, mainStatPct: 9, subStatPct: 0,
      allStatPct: 3, effectiveMainStatPct: 12, effectiveSubStatPct: 3,
    },
  });
  state.equipment.weapon.baseAttack = 0.5;
  assert.equal(success(calculateTotals(state)).totals.baseAttack, 0.5);
  invalid(calculateBaseline(state));
});

test("摘要加總拒絕結構錯誤與加總溢位，失敗只回傳明確錯誤", () => {
  const malformed = createEmptyState();
  delete malformed.sources.link.attackPct;
  const overflow = createEmptyState();
  overflow.equipment.weapon.baseAttack = Number.MAX_VALUE;
  overflow.equipment.gloves.baseAttack = Number.MAX_VALUE;
  const percentageOverflow = createEmptyState();
  percentageOverflow.equipment.hat.mainStatPct = Number.MAX_VALUE;
  percentageOverflow.equipment.hat.allStatPct = Number.MAX_VALUE;
  for (const state of [null, {}, malformed, overflow, percentageOverflow]) {
    const result = calculateTotals(state);
    rejected(result);
    assert.deepEqual(Object.keys(result).sort(), ["errors", "ok"]);
  }
});

test("範例設定有效且預設換潛能可直接重算", () => {
  const state = createDefaultState();
  assert.deepEqual(state.character, {
    name: "範例冒險家", totalMainStat: 1203, totalSubStat: 123,
    damagePct: 0, bossDamagePct: 0, ignoreDefensePct: 9,
    critRatePct: 50, critMinPct: 123, critMaxPct: 153,
  });
  assert.equal(state.boss.defensePct, 80);
  assert.deepEqual(state.scenario, [
    { id: "demo-attack", effect: "attackPct", value: 9, lines: -1 },
    { id: "demo-boss", effect: "bossDamagePct", value: 30, lines: 1 },
  ]);
  const result = success(compareScenario(state));
  assert.deepEqual(result.baseline.totals, {
    baseAttack: 237, attackPct: 15, mainStatPct: 45, subStatPct: 0,
    allStatPct: 24, effectiveMainStatPct: 69, effectiveSubStatPct: 24,
  });
  near(result.baseline.stats.baseMainStat, 1203 / 1.69);
  near(result.baseline.stats.baseSubStat, 123 / 1.24);
  near(result.ratio, 1.06 / 1.15 * 1.3);
  assert.ok(result.baseline.stats.baseMainStat >= 1);
  assert.ok(result.baseline.stats.baseSubStat >= 1);
});

test("v1.0.0 範例不穿副武，指定來源採用更新後的數值", () => {
  const state = createDefaultState();
  for (const id of ["emblem", "shield", "title", "totem"]) {
    assert.ok(Object.values(state.equipment[id]).every((value) => value === 0));
  }
  assert.equal(state.sources.set.allStatPct, 0);
  assert.ok(Object.values(state.sources.collection).every((value) => value === 0));
  assert.equal("title" in state.sources, false);
  assert.deepEqual(state.sources.skills, { baseAttack: 30, attackPct: 0 });
  assert.deepEqual(state.sources.blessing, { baseAttack: 20 });
});

test("副武名稱更新仍保留原設定欄位與使用者已填的副武數值", () => {
  const state = fixture();
  Object.assign(state.equipment.emblem, { baseAttack: 10, attackPct: 9 });
  Object.assign(state.equipment.shield, { baseAttack: 20, mainStatPct: 3 });
  const restored = success(parseProfile(JSON.stringify(state))).state;
  assert.deepEqual(restored, state);
  const result = success(calculateBaseline(restored));
  assert.equal(result.totals.baseAttack, 130);
  assert.equal(result.totals.attackPct, 9);
  assert.equal(result.totals.effectiveMainStatPct, 3);
});

test("每次建立設定都回傳獨立可編輯物件", () => {
  const first = createEmptyState();
  const second = createEmptyState();
  first.equipment.weapon.baseAttack = 123;
  first.sources.skills.attackPct = 45;
  first.analysis.customValues.attackPct = 67;
  first.extras.ignoreDefense.push({ id: "額外", name: "測試", value: 20 });
  assert.equal(second.equipment.weapon.baseAttack, 0);
  assert.equal(second.sources.skills.attackPct, 0);
  assert.equal(second.analysis.customValues.attackPct, 9);
  assert.deepEqual(second.extras.ignoreDefense, []);
  const demo = createDefaultState();
  demo.scenario[0].value = 1;
  assert.equal(createDefaultState().scenario[0].value, 9);
});

test("同一份無相依腳本支援瀏覽器全域與一般模組載入", () => {
  const context = {};
  runInNewContext(readFileSync(join(__dirname, "..", "calculator.js"), "utf8"), context);
  assert.equal(typeof context.MapleCalc, "object");
  assert.equal(typeof context.MapleCalc.compareScenario, "function");
  assert.equal(typeof context.MapleCalc.calculateTotals, "function");
  assert.equal(context.MapleCalc.calculateTotals(context.MapleCalc.createEmptyState()).totals.baseAttack, 0);
  assert.equal(context.MapleCalc.compareScenario(context.MapleCalc.createDefaultState()).ok, true);
  assert.equal(typeof MapleCalc.calculateBaseline, "function");
});

test("基準輸出完整且傷害指數不混入武器係數或技能倍率", () => {
  const result = success(calculateBaseline(fixture()));
  assert.deepEqual(result.factors, {
    stat: 4100, attack: 100, damage: 1, defense: 1, critical: 1, ignoreRemaining: 1,
  });
  assert.deepEqual(result.stats, {
    baseAttack: 100, attackPct: 0, baseMainStat: 1000, baseSubStat: 100,
    mainStatPct: 0, subStatPct: 0, totalMainStat: 1000, totalSubStat: 100,
    damagePct: 0, bossDamagePct: 0, critRatePct: 0, critMinPct: 100,
    critMaxPct: 100, bossDefensePct: 0, totalAttack: 100, ignoreDefensePct: 0,
  });
  assert.equal(result.damage, 410000);
  assert.equal(Object.keys(result.totals).length, 7);
});

test("所有裝備與支援來源精確加總，未支援欄位不納入", () => {
  const state = fixture();
  EQUIPMENT_SLOTS.forEach(({ id }, index) => {
    state.equipment[id] = {
      baseAttack: (index + 1) / 4,
      attackPct: (index + 1) / 10,
      mainStatPct: (index + 1) / 20,
      subStatPct: (index + 1) / 30,
      allStatPct: (index + 1) / 40,
    };
  });
  SOURCES.forEach(({ id, fields }, index) => {
    for (const field of fields) {
      state.sources[id][field] = (index + 1)
        * ({ baseAttack: 1.125, attackPct: 0.25, allStatPct: 0.5 })[field];
    }
  });
  state.sources.blessing.attackPct = 999;
  state.sources.link.mainStatPct = 999;
  state.sources.skills.allStatPct = 999;
  const { totals } = success(calculateBaseline(state));
  assert.deepEqual(calculateTotals(state), { ok: true, totals });
  near(totals.baseAttack, 112.75);
  near(totals.attackPct, 38.25);
  near(totals.mainStatPct, 16.25);
  near(totals.subStatPct, 325 / 30);
  near(totals.allStatPct, 17.625);
  near(totals.effectiveMainStatPct, 33.875);
  near(totals.effectiveSubStatPct, 325 / 30 + 17.625);
  const cleaned = success(parseProfile(state)).state;
  assert.equal("attackPct" in cleaned.sources.blessing, false);
  assert.equal("mainStatPct" in cleaned.sources.link, false);
  assert.equal(cleaned.sources.link.baseAttack, 6.75);
  assert.equal(cleaned.sources.link.allStatPct, 3);
  assert.equal("allStatPct" in cleaned.sources.skills, false);
});

test("面板傷害與額外傷害只加總一次，普通傷害與王傷共用加法區", () => {
  const state = fixture();
  Object.assign(state.character, { damagePct: 20, bossDamagePct: 30 });
  Object.assign(state.extras, { damagePct: 5, bossDamagePct: 10 });
  state.equipment.weapon.damagePct = 999;
  state.equipment.weapon.bossDamagePct = 999;
  const result = success(compare(state, [["damagePct", 9], ["bossDamagePct", 30]]));
  assert.equal(result.baseline.stats.damagePct, 25);
  assert.equal(result.baseline.stats.bossDamagePct, 40);
  near(result.baseline.factors.damage, 1.65);
  near(result.candidate.factors.damage, 2.04);
  near(result.ratio, 2.04 / 1.65);
});

test("百分之八十防禦搭配三十與四十無視，防禦係數為零點六六四", () => {
  const state = fixture();
  state.boss.defensePct = 80;
  state.extras.ignoreDefense = [
    { id: "無視甲", name: "三十無視", value: 30 },
    { id: "無視乙", name: "四十無視", value: 40 },
  ];
  const baseline = success(calculateBaseline(state));
  near(baseline.factors.ignoreRemaining, 0.42);
  near(baseline.stats.ignoreDefensePct, 58);
  near(baseline.factors.defense, 0.664);
  near(baseline.damage, 410000 * 0.664);
  state.extras.ignoreDefense = [];
  const result = success(compare(state, [["ignoreDefensePct", 30], ["ignoreDefensePct", 40]]));
  near(result.candidate.factors.defense, 0.664);
});

test("面板與每筆獨立額外無視皆以剩餘防禦連乘", () => {
  const state = fixture();
  state.character.ignoreDefensePct = 20;
  state.extras.ignoreDefense = [30, 40, 15].map((value, index) => ({
    id: `獨立來源-${index}`, name: `來源 ${index + 1}`, value,
  }));
  const result = success(calculateBaseline(state));
  near(result.factors.ignoreRemaining, 0.8 * 0.7 * 0.6 * 0.85);
  near(result.stats.ignoreDefensePct, 71.44);
});

test("六十五無視移除一條三十無視可逆推為五十，不要求來源清單", () => {
  const state = fixture();
  state.character.ignoreDefensePct = 65;
  state.boss.defensePct = 80;
  const result = success(compare(state, [["ignoreDefensePct", 30, -1]]));
  near(result.candidate.stats.ignoreDefensePct, 50);
  near(result.candidate.factors.defense, 0.6);
  near(result.ratio, 0.6 / 0.72);
});

test("多條無視增減使用次方，混合正負條數與排列不改變結果", () => {
  const state = fixture();
  state.character.ignoreDefensePct = (1 - 0.7 ** 4) * 100;
  const changes = modifiers([
    ["ignoreDefensePct", 30, -3],
    ["ignoreDefensePct", 40, 2],
    ["ignoreDefensePct", 15, 6],
    ["ignoreDefensePct", 15, -6],
  ]);
  const result = success(compareScenario(state, changes));
  near(result.candidate.factors.ignoreRemaining, 0.7 * 0.6 ** 2);
  assert.deepEqual(compareScenario(state, [...changes].reverse()), result);
  state.character.ignoreDefensePct = (1 - 0.7 ** 6) * 100;
  near(success(compare(state, [["ignoreDefensePct", 30, -6]]))
    .candidate.stats.ignoreDefensePct, 0);
  state.character.ignoreDefensePct = 0;
  near(success(compare(state, [["ignoreDefensePct", 40, 6]]))
    .candidate.factors.ignoreRemaining, 0.6 ** 6);
});

test("無視先合併乘除再判斷有效範圍，真正負無視則拒絕", () => {
  const state = fixture();
  state.character.ignoreDefensePct = 20;
  const changes = modifiers([["ignoreDefensePct", 30, -1], ["ignoreDefensePct", 40]]);
  const result = success(compareScenario(state, changes));
  near(result.candidate.factors.ignoreRemaining, 0.8 / 0.7 * 0.6);
  assert.deepEqual(compareScenario(state, [...changes].reverse()), result);
  invalid(compare(state, [["ignoreDefensePct", 40, -1]]));
});

test("新增百分之百無視有效，淨移除則明確標示資料不足", () => {
  const state = fixture();
  state.boss.defensePct = 300;
  const added = success(compare(state, [["ignoreDefensePct", 100]]));
  assert.equal(added.candidate.stats.ignoreDefensePct, 100);
  assert.equal(added.candidate.factors.defense, 1);
  assert.equal(added.deltaPct, Infinity);
  state.character.ignoreDefensePct = 100;
  invalid(compare(state, [["ignoreDefensePct", 100, -1]]), "insufficient-data");
  assert.equal(success(compare(state, [["ignoreDefensePct", 40, -6]]))
    .candidate.stats.ignoreDefensePct, 100);
  state.character.ignoreDefensePct = 0;
  state.extras.ignoreDefense = [{ id: "完整無視", name: "完整無視", value: 100 }];
  invalid(compare(state, [["ignoreDefensePct", 100, -1]]), "insufficient-data");
  state.extras.ignoreDefense = [];
  invalid(compare(state, [["ignoreDefensePct", 100, -1]]), "insufficient-data");
});

test("相同百分之百無視先合併淨條數，抵銷不會錯誤除以零", () => {
  const state = fixture();
  state.character.ignoreDefensePct = 65;
  const changes = modifiers([["ignoreDefensePct", 100, -2], ["ignoreDefensePct", 100, 2]]);
  const result = success(compareScenario(state, changes));
  assert.equal(result.deltaPct, 0);
  assert.deepEqual(result.candidate, result.baseline);
  assert.deepEqual(compareScenario(state, [...changes].reverse()), result);
  invalid(compare(state, [["ignoreDefensePct", 100, -2], ["ignoreDefensePct", 100, 1]]),
    "insufficient-data");
  assert.equal(success(compare(state, [
    ["ignoreDefensePct", 100, -1], ["ignoreDefensePct", 100, 2],
  ])).candidate.stats.ignoreDefensePct, 100);
  assert.equal(success(compare(state, [["ignoreDefensePct", 100, 0]])).deltaPct, 0);
});

test("極小剩餘無視仍保留反推資訊，不將浮點下溢誤認為完整無視來源", () => {
  const state = fixture();
  const value = 99.999999;
  state.extras.ignoreDefense = Array.from({ length: 120 }, (_, index) => ({
    id: `小剩餘-${index}`, name: "小剩餘無視", value,
  }));
  assert.equal(success(calculateBaseline(state)).factors.ignoreRemaining, 0);
  const changes = Array.from({ length: 20 }, (_, index) => ({
    id: `移除小剩餘-${index}`, effect: "ignoreDefensePct", value, lines: -6,
  }));
  const result = success(compareScenario(state, changes));
  near(result.candidate.stats.ignoreDefensePct, 0, 1e-8);
  near(result.candidate.factors.ignoreRemaining, 1, 1e-10);
});

test("基礎主副屬只從原面板反推一次，固定值先加再套用新百分比", () => {
  const state = fixture();
  Object.assign(state.character, { totalMainStat: 1500, totalSubStat: 280 });
  Object.assign(state.equipment.weapon, { attackPct: 20, mainStatPct: 20, subStatPct: 10 });
  state.equipment.cape.allStatPct = 20;
  state.sources.set.allStatPct = 10;
  const result = success(compare(state, [
    ["baseMainStat", 50], ["mainStatPct", 10],
    ["baseSubStat", 20], ["subStatPct", 5],
    ["allStatPct", 5], ["baseAttack", 10], ["attackPct", 10],
  ]));
  near(result.baseline.stats.baseMainStat, 1000);
  near(result.baseline.stats.baseSubStat, 200);
  assert.equal(result.baseline.stats.totalAttack, 120);
  near(result.candidate.stats.baseMainStat, 1050);
  near(result.candidate.stats.baseSubStat, 220);
  near(result.candidate.stats.totalMainStat, 1732.5);
  near(result.candidate.stats.totalSubStat, 330);
  near(result.candidate.stats.totalAttack, 143);
  assert.deepEqual(result.candidate.totals, {
    baseAttack: 110, attackPct: 30, mainStatPct: 30, subStatPct: 15,
    allStatPct: 35, effectiveMainStatPct: 65, effectiveSubStatPct: 50,
  });
  near(result.baseline.damage, 753600);
  near(result.candidate.damage, 1038180);
});

test("主副屬各自變動，全屬同時影響兩者且只檢查有效百分比下限", () => {
  const state = fixture();
  Object.assign(state.character, { totalMainStat: 1200, totalSubStat: 240 });
  Object.assign(state.equipment.weapon, { mainStatPct: 20, subStatPct: 20 });
  const main = success(compare(state, [["mainStatPct", 5]])).candidate.stats;
  near(main.totalMainStat, 1250);
  near(main.totalSubStat, 240);
  const sub = success(compare(state, [["subStatPct", 5]])).candidate.stats;
  near(sub.totalMainStat, 1200);
  near(sub.totalSubStat, 250);
  const all = success(compare(state, [["allStatPct", 5]])).candidate.stats;
  near(all.totalMainStat, 1250);
  near(all.totalSubStat, 250);
  const offset = success(compare(state, [
    ["allStatPct", 9, -1], ["mainStatPct", 9], ["subStatPct", 9],
  ]));
  assert.equal(offset.candidate.totals.allStatPct, -9);
  assert.equal(offset.candidate.stats.mainStatPct, 20);
  assert.equal(offset.candidate.stats.subStatPct, 20);
  assert.equal(offset.deltaPct, 0);
});

test("個別矩陣與組合都從同一原始基準重算，組合增幅不是相加", () => {
  const state = fixture();
  state.scenario = modifiers([["attackPct", 9], ["bossDamagePct", 30]]);
  const attack = success(compare(state, [["attackPct", 9]]));
  const boss = success(compare(state, [["bossDamagePct", 30]]));
  const combined = success(compareScenario(state));
  near(attack.deltaPct, 9);
  near(boss.deltaPct, 30);
  near(combined.deltaPct, 41.7);
  assert.notEqual(combined.deltaPct, attack.deltaPct + boss.deltaPct);
  assert.deepEqual(attack.baseline, combined.baseline);
  assert.deepEqual(boss.baseline, combined.baseline);
  assert.deepEqual(compareScenario(state, state.scenario), combined);
  assert.equal(success(compareScenario(state, [])).deltaPct, 0);
  state.equipment.weapon.mainStatPct = 50;
  state.character.totalMainStat = 1500;
  near(success(compare(state, [["mainStatPct", 10]])).candidate.stats.totalMainStat, 1600);
  near(success(compare(state, [["baseMainStat", 100]])).candidate.stats.totalMainStat, 1650);
  near(success(compare(state, [["baseMainStat", 100], ["mainStatPct", 10]]))
    .candidate.stats.totalMainStat, 1760);
});

test("小數資料維持精度，零變動不因反推浮點誤差產生假增幅", () => {
  const state = fixture();
  Object.assign(state.character, { totalMainStat: 1234.567, totalSubStat: 123.456 });
  Object.assign(state.equipment.weapon, {
    baseAttack: 100.125, attackPct: 18.375,
    mainStatPct: 12.345, subStatPct: 2.345, allStatPct: 4.567,
  });
  const unchanged = success(compareScenario(state, []));
  assert.deepEqual(unchanged.candidate, unchanged.baseline);
  assert.equal(unchanged.deltaPct, 0);
  const result = success(compare(state, [
    ["baseMainStat", 0.12345], ["allStatPct", 0.23456], ["baseAttack", 0.125, 2],
  ]));
  const baseMain = 1234.567 / (1 + (12.345 + 4.567) / 100);
  near(result.candidate.stats.totalMainStat,
    (baseMain + 0.12345) * (1 + (12.345 + 4.567 + 0.23456) / 100));
  near(result.candidate.stats.totalAttack, 100.375 * 1.18375);
  assert.notEqual(result.candidate.stats.totalMainStat, Math.round(result.candidate.stats.totalMainStat));
});

test("爆擊率最後才限制上下界，負值為零、超過上限為百分之百", () => {
  const state = fixture();
  Object.assign(state.character, { critRatePct: 95, critMinPct: 150, critMaxPct: 200 });
  const upper = success(compare(state, [["critRatePct", 9, 2]]));
  assert.equal(upper.candidate.stats.critRatePct, 100);
  near(upper.baseline.factors.critical, 1.7125);
  near(upper.candidate.factors.critical, 1.75);
  state.character.critRatePct = 5;
  const lower = success(compare(state, [["critRatePct", 9, -2]]));
  assert.equal(lower.candidate.stats.critRatePct, 0);
  assert.equal(lower.candidate.factors.critical, 1);
  state.character.critRatePct = 95;
  const changes = modifiers([["critRatePct", 20], ["critRatePct", 30, -1]]);
  const result = success(compareScenario(state, changes));
  assert.equal(result.candidate.stats.critRatePct, 85);
  assert.deepEqual(compareScenario(state, [...changes].reverse()), result);
  state.character.critRatePct = 5;
  assert.equal(success(compare(state, [["critRatePct", 20, -1], ["critRatePct", 30]]))
    .candidate.stats.critRatePct, 15);
});

test("最小爆傷大於最大爆傷仍合法，交換兩者不影響平均", () => {
  const state = fixture();
  Object.assign(state.character, { critRatePct: 50, critMinPct: 170, critMaxPct: 130 });
  const first = success(calculateBaseline(state));
  near(first.factors.critical, 1.25);
  [state.character.critMinPct, state.character.critMaxPct] = [130, 170];
  const swapped = success(calculateBaseline(state));
  assert.equal(first.damage, swapped.damage);
  const candidate = success(compare(state, [["critMinPct", 60], ["critMaxPct", 20, -1]]));
  assert.equal(candidate.candidate.stats.critMinPct, 190);
  assert.equal(candidate.candidate.stats.critMaxPct, 150);
  near(candidate.candidate.factors.critical, 1.35);
});

test("所有效果及預設級距皆能用於獨立矩陣計算", () => {
  const state = fixture();
  for (const effect of EFFECTS) {
    for (const value of [...effect.values, effect.customValue]) {
      const result = success(compare(state, [[effect.id, value]]));
      assert.ok(Number.isFinite(result.candidate.damage));
      assert.ok(Number.isFinite(result.deltaPct));
    }
  }
});

test("所有非爆擊率下限違反皆拒絕，不裁切成假傷害增幅", () => {
  const cases = [
    ["attackPct", 1], ["damagePct", 1], ["bossDamagePct", 1],
    ["mainStatPct", 1], ["subStatPct", 1], ["allStatPct", 1],
    ["baseAttack", 100], ["baseMainStat", 1000], ["baseSubStat", 100],
    ["critMinPct", 1], ["critMaxPct", 1],
  ];
  for (const [effect, value] of cases) {
    invalid(compare(fixture(), [[effect, value, -1]]));
  }
  const state = fixture();
  state.character.totalMainStat = 1;
  state.equipment.hat.mainStatPct = 100;
  assert.equal(validateState(state).ok, true);
  invalid(calculateBaseline(state));
  state.equipment.hat.mainStatPct = 0;
  state.equipment.weapon.baseAttack = 0.5;
  invalid(calculateBaseline(state));
});

test("先彙總所有帶號加法再驗下限，互相抵銷的組合與排列順序無關", () => {
  const state = fixture();
  const changes = modifiers([
    ["attackPct", 12, -1], ["attackPct", 12],
    ["baseAttack", 150, -1], ["baseAttack", 100],
    ["baseMainStat", 2000, -1], ["baseMainStat", 1500],
    ["baseSubStat", 200, -1], ["baseSubStat", 150],
    ["damagePct", 9, -1], ["damagePct", 9],
    ["bossDamagePct", 40, -1], ["bossDamagePct", 40],
    ["critMinPct", 15, -1], ["critMinPct", 20],
    ["critMaxPct", 15, -1], ["critMaxPct", 20],
    ["mainStatPct", 6, -1], ["mainStatPct", 6],
    ["subStatPct", 6, -1], ["subStatPct", 6],
  ]);
  const result = success(compareScenario(state, changes));
  assert.equal(result.candidate.stats.baseAttack, 50);
  assert.equal(result.candidate.stats.baseMainStat, 500);
  assert.equal(result.candidate.stats.baseSubStat, 50);
  assert.equal(result.candidate.stats.critMinPct, 105);
  assert.equal(result.candidate.stats.critMaxPct, 105);
  assert.deepEqual(compareScenario(state, [...changes].reverse()), result);
});

test("浮點邊界容許反推誤差，卻不放行真正低於下限的數值", () => {
  const state = fixture();
  state.equipment.weapon.attackPct = 0.3;
  const result = success(compare(state, [["attackPct", 0.1, -1], ["attackPct", 0.2, -1]]));
  assert.equal(result.candidate.stats.attackPct, 0);
  invalid(compare(state, [["attackPct", 0.300001, -1]]));
  state.equipment.weapon.baseAttack = 1.3;
  assert.equal(success(compare(state, [["baseAttack", 0.3, -1]])).candidate.stats.baseAttack, 1);
  state.character.critMinPct = 100.3;
  assert.equal(success(compare(state, [["critMinPct", 0.3, -1]])).candidate.stats.critMinPct, 100);
  state.character.ignoreDefensePct = 30;
  near(success(compare(state, [["ignoreDefensePct", 30, -1]])).candidate.stats.ignoreDefensePct, 0);
});

test("原本有傷害而新結果為零時，增幅為負百分之百", () => {
  const state = fixture();
  state.boss.defensePct = 200;
  state.character.ignoreDefensePct = 60;
  const result = success(compare(state, [["ignoreDefensePct", 60, -1]]));
  assert.ok(result.baseline.damage > 0);
  assert.equal(result.candidate.damage, 0);
  assert.equal(result.ratio, 0);
  assert.equal(result.deltaPct, -100);
  state.character.ignoreDefensePct = 65;
  const boundary = success(compare(state, [["ignoreDefensePct", 30, -1]]));
  assert.equal(boundary.candidate.factors.ignoreRemaining, 0.5);
  assert.equal(boundary.candidate.damage, 0);
  assert.equal(boundary.ratio, 0);
  assert.equal(boundary.deltaPct, -100);
});

test("原本零傷害而新結果大於零時，明確回傳無限比值", () => {
  const state = fixture();
  state.boss.defensePct = 200;
  const result = success(compare(state, [["ignoreDefensePct", 60]]));
  assert.equal(result.baseline.damage, 0);
  assert.ok(Number.isFinite(result.candidate.damage) && result.candidate.damage > 0);
  assert.equal(result.ratio, Infinity);
  assert.equal(result.deltaPct, Infinity);
});

test("新舊傷害皆零時增幅為零且比值為一", () => {
  const state = fixture();
  state.boss.defensePct = 300;
  const result = success(compare(state, [["ignoreDefensePct", 10]]));
  assert.equal(result.baseline.damage, 0);
  assert.equal(result.candidate.damage, 0);
  assert.equal(result.ratio, 1);
  assert.equal(result.deltaPct, 0);
});

test("防禦率容許超過百分之百，等於有效百分之百也會零傷害", () => {
  const state = fixture();
  state.boss.defensePct = 100;
  assert.equal(success(calculateBaseline(state)).damage, 0);
  assert.ok(success(compare(state, [["ignoreDefensePct", 0.01]])).candidate.damage > 0);
  state.boss.defensePct = 250;
  state.character.ignoreDefensePct = 70;
  near(success(calculateBaseline(state)).factors.defense, 0.25);
  state.boss.defensePct = Number.MAX_VALUE;
  state.character.ignoreDefensePct = 0;
  const result = success(compare(state, [["ignoreDefensePct", 100]]));
  assert.equal(result.baseline.factors.defense, 0);
  assert.equal(result.candidate.factors.defense, 1);
});

test("剛好剩下百分之百防禦時，不讓浮點殘差產生假傷害與假增幅", () => {
  for (const [defensePct, ignoreDefensePct] of [
    [100, 0], [125, 20], [200, 50], [250, 60], [500, 80],
    [800, 87.5], [1000, 90], [10000000000, 99.999999],
  ]) {
    const state = fixture();
    state.boss.defensePct = defensePct;
    state.character.ignoreDefensePct = ignoreDefensePct;
    assert.equal(success(calculateBaseline(state)).factors.defense, 0);
    for (const effect of ["attackPct", "damagePct", "critRatePct", "mainStatPct"]) {
      const result = success(compare(state, [[effect, 9]]));
      assert.equal(result.baseline.damage, 0);
      assert.equal(result.candidate.damage, 0);
      assert.equal(result.deltaPct, 0);
    }
  }
});

test("防禦邊界兩側仍可分辨真正微小的傷害，不以固定容差全部歸零", () => {
  const state = fixture();
  state.boss.defensePct = 500;
  state.character.ignoreDefensePct = 80.00000000000001;
  const positive = success(calculateBaseline(state));
  assert.ok(positive.damage > 0);
  assert.ok(Math.abs(positive.factors.defense / 5e-16 - 1) < 1e-12);
  state.character.ignoreDefensePct = 79.99999999999999;
  assert.equal(success(calculateBaseline(state)).damage, 0);
  state.character.ignoreDefensePct = 80;
  state.boss.defensePct = 499.99999999999994;
  assert.ok(success(calculateBaseline(state)).damage > 0);
  state.boss.defensePct = 500.00000000000006;
  assert.equal(success(calculateBaseline(state)).damage, 0);
});

test("跨越精確破防邊界時保留零、負百分之百、無限大的正確語意", () => {
  const state = fixture();
  state.boss.defensePct = 500;
  state.character.ignoreDefensePct = 80;
  assert.equal(success(compare(state, [["ignoreDefensePct", 15]])).deltaPct, Infinity);
  state.character.ignoreDefensePct = 90;
  const removed = success(compare(state, [["ignoreDefensePct", 50, -1]]));
  assert.equal(removed.candidate.damage, 0);
  assert.equal(removed.deltaPct, -100);
  state.character.ignoreDefensePct = 0;
  state.extras.ignoreDefense = [{ id: "a", name: "a", value: 50 }, { id: "b", name: "b", value: 60 }];
  assert.equal(success(calculateBaseline(state)).damage, 0);
});

test("數值溢位回傳無效，不誤顯示為合法無限傷害", () => {
  let state = fixture();
  state.equipment.weapon.baseAttack = Number.MAX_VALUE;
  state.equipment.gloves.baseAttack = Number.MAX_VALUE;
  invalid(calculateBaseline(state));
  state = fixture();
  state.character.totalMainStat = Number.MAX_VALUE;
  invalid(calculateBaseline(state));
  state = fixture();
  state.character.totalMainStat = 1e200;
  state.equipment.weapon.baseAttack = 1e200;
  invalid(calculateBaseline(state));
  state = fixture();
  invalid(compare(state, [["baseAttack", Number.MAX_VALUE, 6]]));
  invalid(compare(state, [["critRatePct", Number.MAX_VALUE, 2]]));
  state.character.damagePct = Number.MAX_VALUE;
  state.extras.damagePct = Number.MAX_VALUE;
  invalid(calculateBaseline(state));
});

test("傷害有限但比值或百分比溢位也必須回傳無效", () => {
  const state = fixture();
  state.boss.defensePct = 100;
  state.character.ignoreDefensePct = 1e-14;
  assert.ok(success(calculateBaseline(state)).damage > 0);
  invalid(compare(state, [["baseAttack", 1e300], ["ignoreDefensePct", 100]]));
  state.boss.defensePct = 0;
  state.character.totalMainStat = 1;
  state.character.totalSubStat = 1;
  state.equipment.weapon.baseAttack = 1;
  invalid(compare(state, [["baseAttack", 1e307]]));
});

test("匯出再匯入保留完整資料，空白設定也可保存", () => {
  const state = createDefaultState();
  state.extras.ignoreDefense = [{ id: "額外來源", name: "測試來源", value: 12.345 }];
  state.analysis.customValues.baseAttack = 1.2345;
  const fromText = success(parseProfile(JSON.stringify(state)));
  assert.deepEqual(fromText.state, state);
  assert.deepEqual(fromText.errors, []);
  const fromObject = success(parseProfile(state));
  assert.deepEqual(fromObject.state, state);
  assert.notEqual(fromObject.state, state);
  assert.notEqual(fromObject.state.equipment.weapon, state.equipment.weapon);
  assert.notEqual(fromObject.state.extras.ignoreDefense[0], state.extras.ignoreDefense[0]);
  assert.notEqual(fromObject.state.scenario[0], state.scenario[0]);
  assert.notEqual(fromObject.state.analysis.customValues, state.analysis.customValues);
  assert.deepEqual(success(parseProfile(JSON.stringify(createEmptyState()))).state, createEmptyState());
});

test("匯入只回傳白名單欄位，無害未知資料不會流入設定", () => {
  const expected = createDefaultState();
  const state = createDefaultState();
  state.unknown = { note: "無害資料" };
  state.character.unknown = "未知角色欄位";
  state.equipment.weapon.unknown = 123;
  state.equipment.unknown = { baseAttack: 999 };
  state.sources.link.mainStatPct = 999;
  state.sources.unknown = { baseAttack: 999 };
  state.extras.unknown = true;
  state.boss.unknown = 999;
  state.scenario[0].unknown = "未知潛能欄位";
  state.analysis.unknown = {};
  state.analysis.customValues.unknown = 20;
  assert.deepEqual(success(parseProfile(state)).state, expected);
  assert.ok("unknown" in state);
});

test("缺少任何必要角色、裝備、來源或設定欄位都拒絕整份匯入", () => {
  const paths = [
    ...Object.keys(createEmptyState()).map((field) => [field]),
    ...Object.keys(createEmptyState().character).map((field) => ["character", field]),
    ...EQUIPMENT_SLOTS.map(({ id }) => ["equipment", id]),
    ...equipmentFields.map((field) => ["equipment", "weapon", field]),
    ...SOURCES.flatMap(({ id, fields }) =>
      [["sources", id], ...fields.map((field) => ["sources", id, field])]),
    ["extras", "damagePct"], ["extras", "bossDamagePct"], ["extras", "ignoreDefense"],
    ["boss", "name"], ["boss", "defensePct"],
    ["analysis", "group"], ["analysis", "customValues"],
    ...EFFECTS.map(({ id }) => ["analysis", "customValues", id]),
  ];
  for (const path of paths) {
    const state = fixture();
    const parent = path.slice(0, -1).reduce((value, key) => value[key], state);
    delete parent[path.at(-1)];
    rejected(parseProfile(state));
  }
  for (const field of ["id", "effect", "value", "lines"]) {
    const state = fixture();
    state.scenario = modifiers([["attackPct", 9]]);
    delete state.scenario[0][field];
    rejected(parseProfile(state));
  }
  for (const field of ["id", "name", "value"]) {
    const state = fixture();
    state.extras.ignoreDefense = [{ id: "額外", name: "額外", value: 30 }];
    delete state.extras.ignoreDefense[0][field];
    rejected(parseProfile(state));
  }
});

test("無效格式、版本號、字串數字與非有限值不會套用部分預設", () => {
  for (const input of [undefined, null, 42, [], {}, "", "{", "null", "[]", "{}", "true"]) {
    rejected(parseProfile(input));
  }
  for (const schemaVersion of [0, -1, 1.5, "1", "2", null]) {
    const state = fixture();
    state.schemaVersion = schemaVersion;
    rejected(parseProfile(state));
    invalid(calculateBaseline(state));
  }
  for (const value of ["100", NaN, Infinity, -Infinity, null, true, -1]) {
    const state = fixture();
    state.equipment.weapon.baseAttack = value;
    rejected(parseProfile(state));
    invalid(calculateBaseline(state));
  }
  rejected(parseProfile('{"schemaVersion":1,"character":{"totalMainStat":1e999}}'));
});

test("各面板上下限、負來源、負額外能力與自訂無視超限會拒絕", () => {
  const invalidFields = [
    ["character", "totalMainStat", 0], ["character", "totalSubStat", 0],
    ["character", "damagePct", -1], ["character", "bossDamagePct", -1],
    ["character", "ignoreDefensePct", -1], ["character", "ignoreDefensePct", 101],
    ["character", "critRatePct", -1], ["character", "critRatePct", 101],
    ["character", "critMinPct", 99.99], ["character", "critMaxPct", 99.99],
    ["extras", "damagePct", -1], ["extras", "bossDamagePct", -1],
    ["boss", "defensePct", -1],
  ];
  for (const [record, field, value] of invalidFields) {
    const state = fixture();
    state[record][field] = value;
    rejected(parseProfile(state));
  }
  for (const { id, fields } of SOURCES) {
    for (const field of fields) {
      const state = fixture();
      state.sources[id][field] = -0.01;
      rejected(parseProfile(state));
    }
  }
  for (const { id } of EFFECTS) {
    const state = fixture();
    state.analysis.customValues[id] = -1;
    rejected(parseProfile(state));
  }
  const state = fixture();
  state.analysis.customValues.ignoreDefensePct = 100;
  success(parseProfile(state));
  state.analysis.customValues.ignoreDefensePct = 100.01;
  rejected(parseProfile(state));
  for (const value of [-1, 101, "30", NaN]) {
    state.analysis.customValues.ignoreDefensePct = 30;
    state.extras.ignoreDefense = [{ id: "額外", name: "額外", value }];
    rejected(parseProfile(state));
  }
});

test("只接受已知分類與效果，以及負六至六的整數條數", () => {
  const state = fixture();
  for (const group of ["boss", "attack", "stats", "critical"]) {
    state.analysis.group = group;
    success(parseProfile(state));
  }
  state.analysis.group = "未知分類";
  rejected(parseProfile(state));
  state.analysis.group = "boss";
  for (const lines of [-6, 0, 6]) {
    state.scenario = modifiers([["critRatePct", 9, lines]]);
    success(compareScenario(state));
  }
  for (const lines of [-7, 7, 0.5, "1", NaN, Infinity]) {
    state.scenario = modifiers([["attackPct", 9, lines]]);
    rejected(parseProfile(state));
    invalid(compareScenario(state));
  }
  state.scenario = [];
  for (const changes of [
    [{ id: "未知", effect: "未知效果", value: 9, lines: 1 }],
    modifiers([["ignoreDefensePct", 101]]),
    modifiers([["attackPct", -9]]),
    modifiers([["attackPct", "9"]]),
    null, {}, [null], [42],
  ]) {
    invalid(compareScenario(state, changes));
  }
  const repeated = modifiers([["attackPct", 9], ["bossDamagePct", 30]]);
  repeated[1].id = repeated[0].id;
  invalid(compareScenario(state, repeated));
  state.extras.ignoreDefense = [
    { id: "重複", name: "甲", value: 30 },
    { id: "重複", name: "乙", value: 40 },
  ];
  rejected(parseProfile(state));
});

test("所有原型污染鍵與非一般物件均拒絕，且不執行存取器", () => {
  for (const key of ["__proto__", "constructor", "prototype"]) {
    const state = fixture();
    Object.defineProperty(state, key, { value: { polluted: true }, enumerable: true });
    rejected(parseProfile(state));
    rejected(parseProfile(JSON.stringify(state)));
    const nested = fixture();
    nested.unknown = JSON.parse(`{"${key}":{"polluted":true}}`);
    rejected(parseProfile(nested));
  }
  assert.equal(Object.prototype.polluted, undefined);
  const inherited = fixture();
  Object.setPrototypeOf(inherited.character, { name: "繼承的角色" });
  rejected(parseProfile(inherited));
  const cyclic = fixture();
  cyclic.unknown = cyclic;
  rejected(parseProfile(cyclic));
  const accessor = fixture();
  let reads = 0;
  Object.defineProperty(accessor.character, "damagePct", {
    enumerable: true,
    get() { reads += 1; return 0; },
  });
  rejected(parseProfile(accessor));
  assert.equal(reads, 0);
  const sparse = fixture();
  sparse.scenario = new Array(2);
  rejected(parseProfile(sparse));
  for (const extra of [() => 0, Symbol("測試"), 1n, new Date()]) {
    const state = fixture();
    state.unknown = extra;
    rejected(parseProfile(state));
  }
  const symbolKey = fixture();
  symbolKey[Symbol("未知")] = 1;
  rejected(parseProfile(symbolKey));
});

test("明確限制設定大小、名稱長度、陣列筆數與巢狀深度", () => {
  const state = fixture();
  state.scenario = Array.from({ length: LIMITS.modifiers }, (_, index) => ({
    id: `潛能-${index}`, effect: "attackPct", value: 0, lines: 0,
  }));
  success(compareScenario(state));
  state.scenario.push({ id: "額外一筆", effect: "attackPct", value: 0, lines: 0 });
  rejected(parseProfile(state));
  state.scenario = [];
  state.extras.ignoreDefense = Array.from({ length: LIMITS.extraIgnoreDefense }, (_, index) => ({
    id: `額外-${index}`, name: "額外無視", value: 0,
  }));
  success(parseProfile(state));
  state.extras.ignoreDefense.push({ id: "超出一筆", name: "超出", value: 0 });
  rejected(parseProfile(state));
  state.extras.ignoreDefense = [];
  state.character.name = "字".repeat(LIMITS.nameCharacters);
  success(parseProfile(state));
  state.character.name += "字";
  rejected(parseProfile(state));
  state.character.name = "測試";
  state.scenario = [{ id: "字".repeat(LIMITS.idCharacters + 1), effect: "attackPct", value: 9, lines: 1 }];
  rejected(parseProfile(state));
  state.scenario[0].id = "";
  rejected(parseProfile(state));
  rejected(parseProfile(" ".repeat(LIMITS.profileCharacters + 1)));
  state.scenario = [];
  state.unknown = "字".repeat(LIMITS.profileCharacters + 1);
  rejected(parseProfile(state));
  delete state.unknown;
  let nested = state;
  for (let index = 0; index <= LIMITS.depth; index += 1) {
    nested.unknown = {};
    nested = nested.unknown;
  }
  rejected(parseProfile(state));
});

test("驗證、匯入與所有計算不修改原設定或外部潛能陣列", () => {
  const state = fixture();
  state.character.ignoreDefensePct = 30;
  state.extras.ignoreDefense = [{ id: "額外", name: "獨立", value: 40 }];
  state.scenario = modifiers([["attackPct", 9]]);
  deepFreeze(state);
  const before = JSON.stringify(state);
  const changes = deepFreeze(modifiers([["baseAttack", 10], ["allStatPct", 9]]));
  const changesBefore = JSON.stringify(changes);
  success(validateState(state));
  const parsed = success(parseProfile(state));
  const summary = success(calculateTotals(state));
  const baseline = success(calculateBaseline(state));
  success(compareScenario(state));
  const result = success(compareScenario(state, changes));
  assert.equal(JSON.stringify(state), before);
  assert.equal(JSON.stringify(changes), changesBefore);
  parsed.state.equipment.weapon.baseAttack = 999;
  parsed.state.extras.ignoreDefense[0].value = 1;
  parsed.state.scenario[0].value = 1;
  parsed.state.analysis.customValues.attackPct = 1;
  summary.totals.baseAttack = 999;
  baseline.stats.baseAttack = 999;
  result.candidate.stats.baseMainStat = 999;
  assert.equal(result.baseline.stats.baseMainStat, 1000);
  assert.equal(JSON.stringify(state), before);
});
