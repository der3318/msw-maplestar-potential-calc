"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const calculator = require(join(__dirname, "..", "calculator.js"));

function otherVersionProfile(version = 1) {
  const state = calculator.createEmptyState();
  state.schemaVersion = version;
  delete state.equipment.title;
  delete state.equipment.totem;
  state.character.totalMainStat = 1203;
  state.character.totalSubStat = 123;
  state.character.ignoreDefensePct = 9;
  state.character.critRatePct = 50;
  state.character.critMinPct = 123;
  state.character.critMaxPct = 153;
  Object.assign(state.equipment.weapon, {
    baseAttack: 100, attackPct: 9, mainStatPct: 12, subStatPct: 6, allStatPct: 3,
  });
  state.sources.title = { baseAttack: 25, attackPct: 6, allStatPct: 4 };
  state.sources.link = { attackPct: 3 };
  state.scenario = [{ id: "original-plan", effect: "attackPct", value: 9, lines: 1 }];
  state.analysis.customValues.baseMainStat = 37.5;
  return state;
}

function success(result) {
  assert.equal(result.ok, true, result.errors?.join("；"));
  return result;
}

function rejected(result) {
  assert.equal(result.ok, false);
  assert.ok(result.errors.length > 0);
  assert.equal("state" in result, false);
}

function near(actual, expected) {
  assert.ok(Math.abs(actual - expected) <= Math.max(1, Math.abs(expected)) * 1e-11,
    `${actual} != ${expected}`);
}

test("不同版本只讀取目前同名欄位，不將舊位置的稱號搬至裝備", () => {
  for (const version of [1, 3, 77]) {
    const input = otherVersionProfile(version);
    const snapshot = JSON.stringify(input);
    const state = success(calculator.parseProfile(snapshot)).state;
    assert.equal(state.schemaVersion, 2);
    assert.equal(Object.keys(state.equipment).length, 25);
    assert.equal(Object.keys(state.sources).length, 7);
    assert.ok(Object.values(state.equipment.title).every((value) => value === 0));
    assert.ok(Object.values(state.equipment.totem).every((value) => value === 0));
    assert.deepEqual(state.sources.link, { baseAttack: 0, attackPct: 3, allStatPct: 0 });
    assert.equal("title" in state.sources, false);
    assert.deepEqual(state.character, input.character);
    assert.deepEqual(state.extras, input.extras);
    assert.deepEqual(state.boss, input.boss);
    assert.deepEqual(state.scenario, input.scenario);
    assert.deepEqual(state.analysis, input.analysis);
    for (const id of Object.keys(input.equipment)) {
      assert.deepEqual(state.equipment[id], input.equipment[id]);
    }
    assert.equal(JSON.stringify(input), snapshot);
    assert.deepEqual(success(calculator.parseProfile(input)).state, state);
    assert.deepEqual(calculator.validateState(state), { ok: true, errors: [] });
  }
});

test("略過的欄位不納入加總，只有目前可用的數值參與計算", () => {
  const state = success(calculator.parseProfile(otherVersionProfile())).state;
  const result = success(calculator.compareScenario(state));
  assert.deepEqual(result.baseline.totals, {
    baseAttack: 100, attackPct: 12, mainStatPct: 12, subStatPct: 6,
    allStatPct: 3, effectiveMainStatPct: 15, effectiveSubStatPct: 9,
  });
  near(result.baseline.stats.baseMainStat, 1203 / 1.15);
  near(result.baseline.stats.baseSubStat, 123 / 1.09);
  near(result.baseline.damage, (1203 * 4 + 123) * 100 * 1.12 * 0.272 * 1.19);
  near(result.deltaPct, 9 / 112 * 100);
});

test("第 2 版的圖騰、稱號與傳授三種加成完整納入計算並可往返匯出", () => {
  const state = calculator.createEmptyState();
  state.equipment.weapon.baseAttack = 100;
  state.character.totalMainStat = 1000;
  state.character.totalSubStat = 100;
  Object.assign(state.equipment.totem, {
    baseAttack: 10, attackPct: 2, mainStatPct: 5, subStatPct: 3, allStatPct: 4,
  });
  Object.assign(state.equipment.title, {
    baseAttack: 20, attackPct: 6, mainStatPct: 7, subStatPct: 8, allStatPct: 9,
  });
  Object.assign(state.sources.link, { baseAttack: 30, attackPct: 4, allStatPct: 5 });
  const roundTrip = success(calculator.parseProfile(JSON.stringify(state))).state;
  assert.deepEqual(roundTrip, state);
  assert.deepEqual(success(calculator.calculateTotals(roundTrip)).totals, {
    baseAttack: 160, attackPct: 12, mainStatPct: 12, subStatPct: 11,
    allStatPct: 18, effectiveMainStatPct: 30, effectiveSubStatPct: 29,
  });
  const result = success(calculator.compareScenario(roundTrip, [
    { id: "base-attack", effect: "baseAttack", value: 8, lines: 2 },
  ]));
  near(result.baseline.stats.totalAttack, 179.2);
  near(result.deltaPct, 10);
});

test("目前格式往返匯入不會清空裝備或其他來源數值", () => {
  const state = calculator.createDefaultState();
  state.equipment.title.mainStatPct = 9;
  state.equipment.totem.baseAttack = 17;
  state.sources.link.baseAttack = 12;
  state.sources.link.allStatPct = 5;
  const second = success(calculator.parseProfile(JSON.stringify(state))).state;
  const third = success(calculator.parseProfile(second)).state;
  assert.deepEqual(second, state);
  assert.deepEqual(third, state);
  assert.equal("title" in third.sources, false);
});

test("版本不同仍可讀取目前支援的欄位，不套用歷史版本規則", () => {
  const input = otherVersionProfile();
  input.sources.link.baseAttack = 8;
  input.sources.link.allStatPct = 2;
  const state = success(calculator.parseProfile(input)).state;
  assert.deepEqual(state.sources.link, { baseAttack: 8, attackPct: 3, allStatPct: 2 });
  assert.equal(success(calculator.calculateTotals(state)).totals.baseAttack, 108);
});

test("版本不同可略過缺少的裝備欄位，但已知欄位的錯誤值仍須提示", () => {
  const partial = otherVersionProfile();
  delete partial.equipment.weapon.attackPct;
  delete partial.sources.link.attackPct;
  partial.sources.title = "不支援的欄位";
  const state = success(calculator.parseProfile(partial)).state;
  assert.equal(state.equipment.weapon.attackPct, 0);
  assert.equal(state.sources.link.attackPct, 0);
  assert.equal("title" in state.sources, false);
  for (const value of [-1, "25", null, NaN, Infinity]) {
    const input = otherVersionProfile();
    input.equipment.weapon.baseAttack = value;
    rejected(calculator.parseProfile(input));
  }
  for (const field of ["character", "equipment", "sources", "boss"]) {
    const input = otherVersionProfile();
    delete input[field];
    rejected(calculator.parseProfile(input));
  }
});

test("版本相同時仍要求完整欄位，不把錯誤檔案當成版本差異", () => {
  for (const path of [
    ["equipment", "title"], ["equipment", "totem"],
    ["equipment", "title", "mainStatPct"], ["equipment", "totem", "baseAttack"],
    ["sources", "link", "baseAttack"], ["sources", "link", "allStatPct"],
  ]) {
    const state = calculator.createDefaultState();
    const target = path.slice(0, -1).reduce((object, key) => object[key], state);
    delete target[path.at(-1)];
    rejected(calculator.parseProfile(state));
  }
});

test("欄位篩選不會提前執行 schemaVersion 的存取器", () => {
  const state = otherVersionProfile();
  let invoked = false;
  Object.defineProperty(state, "schemaVersion", {
    enumerable: true,
    get() { invoked = true; return 1; },
  });
  rejected(calculator.parseProfile(state));
  assert.equal(invoked, false);
});
