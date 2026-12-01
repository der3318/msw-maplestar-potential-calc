"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const calculator = require(join(__dirname, "..", "calculator.js"));

// 獨立參考模型：直接以需求公式及精確分數運算，不使用正式引擎的加總或傷害函式。
class Fraction {
  constructor(numerator, denominator = 1n) {
    assert.notEqual(denominator, 0n);
    if (denominator < 0n) {
      numerator = -numerator;
      denominator = -denominator;
    }
    let a = numerator < 0n ? -numerator : numerator;
    let b = denominator;
    while (b !== 0n) [a, b] = [b, a % b];
    this.n = numerator / a;
    this.d = denominator / a;
  }

  static of(value) {
    if (value instanceof Fraction) return value;
    const [digits, exponent = "0"] = String(value).split("e");
    const places = (digits.split(".")[1] || "").length - Number(exponent);
    const integer = BigInt(digits.replace(".", ""));
    return places >= 0
      ? new Fraction(integer, 10n ** BigInt(places))
      : new Fraction(integer * 10n ** BigInt(-places));
  }

  plus(value) {
    const other = Fraction.of(value);
    return new Fraction(this.n * other.d + other.n * this.d, this.d * other.d);
  }

  minus(value) {
    const other = Fraction.of(value);
    return new Fraction(this.n * other.d - other.n * this.d, this.d * other.d);
  }

  times(value) {
    const other = Fraction.of(value);
    return new Fraction(this.n * other.n, this.d * other.d);
  }

  over(value) {
    const other = Fraction.of(value);
    return new Fraction(this.n * other.d, this.d * other.n);
  }

  power(value) {
    return value < 0
      ? new Fraction(this.d ** BigInt(-value), this.n ** BigInt(-value))
      : new Fraction(this.n ** BigInt(value), this.d ** BigInt(value));
  }

  compare(value) {
    const other = Fraction.of(value);
    const difference = this.n * other.d - other.n * this.d;
    return difference < 0n ? -1 : difference > 0n ? 1 : 0;
  }

  number() {
    assert.ok(Number.isFinite(Number(this.n)) && Number.isFinite(Number(this.d)), "參考案例超出分數轉換範圍");
    return Number(this.n) / Number(this.d);
  }
}

const f = Fraction.of;
const FIELDS = ["baseAttack", "attackPct", "mainStatPct", "subStatPct", "allStatPct"];
const SOURCES = {
  set: ["baseAttack", "attackPct", "allStatPct"],
  pets: ["baseAttack", "attackPct", "allStatPct"],
  collection: ["baseAttack", "attackPct", "allStatPct"],
  skills: ["baseAttack", "attackPct"],
  blessing: ["baseAttack"],
  link: ["baseAttack", "attackPct", "allStatPct"],
  other: ["baseAttack", "attackPct", "allStatPct"],
};
const VALUES = {
  damagePct: [0, 1, 3, 6, 9, 12, 17.5],
  bossDamagePct: [0, 1, 2, 3, 4, 5, 10, 20, 30, 40, 42.5],
  ignoreDefensePct: [0, 15, 20, 25, 30, 35, 40, 50, 60, 100],
  attackPct: [0, 1, 3, 6, 9, 12, 17.5],
  baseAttack: [0, 0.25, 2, 4, 8, 10, 16, 24, 100],
  mainStatPct: [0, 1, 3, 6, 9, 12, 17.5],
  baseMainStat: [0, 0.25, 2, 4, 8, 10, 16, 24, 100],
  subStatPct: [0, 1, 3, 6, 9, 12, 17.5],
  baseSubStat: [0, 0.25, 2, 4, 8, 10, 16, 24, 100],
  allStatPct: [0, 1, 3, 6, 9, 12, 17.5],
  critRatePct: [0, 3, 6, 9, 12, 50, 100],
  critMinPct: [0, 0.25, 1, 3, 5, 12, 15, 30],
  critMaxPct: [0, 0.25, 1, 3, 5, 12, 15, 30],
};

function evaluate(stats, remaining) {
  for (const key of ["baseAttack", "baseMainStat", "baseSubStat"]) {
    if (stats[key].compare(1) < 0) return null;
  }
  for (const key of ["attackPct", "mainStatPct", "subStatPct", "damagePct", "bossDamagePct"]) {
    if (stats[key].compare(0) < 0) return null;
  }
  if (stats.critMinPct.compare(100) < 0 || stats.critMaxPct.compare(100) < 0
    || remaining.compare(0) < 0 || remaining.compare(1) > 0) return null;
  stats.critRatePct = stats.critRatePct.compare(0) < 0 ? f(0)
    : stats.critRatePct.compare(100) > 0 ? f(100) : stats.critRatePct;
  stats.totalMainStat = stats.baseMainStat.times(f(1).plus(stats.mainStatPct.over(100)));
  stats.totalSubStat = stats.baseSubStat.times(f(1).plus(stats.subStatPct.over(100)));
  stats.totalAttack = stats.baseAttack.times(f(1).plus(stats.attackPct.over(100)));
  stats.ignoreDefensePct = f(1).minus(remaining).times(100);
  const defense = f(1).minus(stats.bossDefensePct.over(100).times(remaining));
  const factors = {
    stat: stats.totalMainStat.times(4).plus(stats.totalSubStat),
    attack: stats.totalAttack,
    damage: f(1).plus(stats.damagePct.plus(stats.bossDamagePct).over(100)),
    defense: defense.compare(0) < 0 ? f(0) : defense,
    critical: f(1).plus(stats.critRatePct.over(100)
      .times(stats.critMinPct.plus(stats.critMaxPct).over(200).minus(1))),
    ignoreRemaining: remaining,
  };
  const damage = ["stat", "attack", "damage", "defense", "critical"]
    .reduce((product, key) => product.times(factors[key]), f(1));
  return { stats, factors, damage };
}

function reference(state, modifiers) {
  const totals = Object.fromEntries(FIELDS.map((field) => [field, f(0)]));
  for (const equipment of Object.values(state.equipment)) {
    for (const field of FIELDS) totals[field] = totals[field].plus(equipment[field]);
  }
  for (const [source, fields] of Object.entries(SOURCES)) {
    for (const field of fields) totals[field] = totals[field].plus(state.sources[source][field]);
  }
  const mainPct = totals.mainStatPct.plus(totals.allStatPct);
  const subPct = totals.subStatPct.plus(totals.allStatPct);
  const stats = {
    baseAttack: totals.baseAttack,
    attackPct: totals.attackPct,
    baseMainStat: f(state.character.totalMainStat).over(f(1).plus(mainPct.over(100))),
    baseSubStat: f(state.character.totalSubStat).over(f(1).plus(subPct.over(100))),
    mainStatPct: mainPct,
    subStatPct: subPct,
    damagePct: f(state.character.damagePct).plus(state.extras.damagePct),
    bossDamagePct: f(state.character.bossDamagePct).plus(state.extras.bossDamagePct),
    critRatePct: f(state.character.critRatePct),
    critMinPct: f(state.character.critMinPct),
    critMaxPct: f(state.character.critMaxPct),
    bossDefensePct: f(state.boss.defensePct),
  };
  let remaining = f(1).minus(f(state.character.ignoreDefensePct).over(100));
  for (const source of state.extras.ignoreDefense) remaining = remaining.times(f(1).minus(f(source.value).over(100)));
  const baseline = evaluate({ ...stats }, remaining);
  if (!baseline) return { ok: false, status: "invalid" };

  const additions = Object.fromEntries(Object.keys(VALUES).map((effect) => [effect, f(0)]));
  const ignores = new Map();
  for (const modifier of modifiers) {
    if (modifier.effect === "ignoreDefensePct") {
      ignores.set(modifier.value, (ignores.get(modifier.value) || 0) + modifier.lines);
    } else additions[modifier.effect] = additions[modifier.effect].plus(f(modifier.value).times(modifier.lines));
  }
  if ((ignores.get(100) || 0) < 0) return { ok: false, status: "insufficient-data" };
  for (const [value, lines] of ignores) {
    if (lines !== 0) remaining = remaining.times(f(1).minus(f(value).over(100)).power(lines));
  }
  const candidateStats = { ...stats };
  for (const field of ["baseAttack", "attackPct", "baseMainStat", "baseSubStat",
    "damagePct", "bossDamagePct", "critRatePct", "critMinPct", "critMaxPct"]) {
    candidateStats[field] = candidateStats[field].plus(additions[field]);
  }
  candidateStats.mainStatPct = mainPct.plus(additions.mainStatPct).plus(additions.allStatPct);
  candidateStats.subStatPct = subPct.plus(additions.subStatPct).plus(additions.allStatPct);
  const candidate = evaluate(candidateStats, remaining);
  if (!candidate) return { ok: false, status: "invalid" };
  const ratio = baseline.damage.compare(0) === 0
    ? candidate.damage.compare(0) === 0 ? f(1) : null
    : candidate.damage.over(baseline.damage);
  return {
    ok: true, baseline, candidate,
    ratio: ratio === null ? Infinity : ratio.number(),
    deltaPct: ratio === null ? Infinity : ratio.minus(1).times(100).number(),
  };
}

function near(actual, expected, context) {
  if (expected === Infinity) assert.equal(actual, Infinity, context);
  else {
    assert.ok(Number.isFinite(actual), `${context}: non-finite ${actual}`);
    assert.ok(Math.abs(actual - expected) <= 2e-10 * Math.max(1, Math.abs(expected)),
      `${context}: ${actual} != ${expected}`);
  }
}

function verify(actual, expected, context) {
  assert.equal(actual.ok, expected.ok, `${context}: ${JSON.stringify(actual.errors)}`);
  if (!expected.ok) {
    assert.equal(actual.status, expected.status, context);
    assert.equal("deltaPct" in actual, false, context);
    return;
  }
  near(actual.ratio, expected.ratio, `${context} ratio`);
  near(actual.deltaPct, expected.deltaPct, `${context} delta`);
  for (const side of ["baseline", "candidate"]) {
    if (expected[side].damage.compare(0) === 0) assert.equal(actual[side].damage, 0, `${context} ${side} must be zero`);
    near(actual[side].damage, expected[side].damage.number(), `${context} ${side} damage`);
    for (const [field, value] of Object.entries(expected[side].stats)) {
      near(actual[side].stats[field], value.number(), `${context} ${side}.${field}`);
    }
    for (const [field, value] of Object.entries(expected[side].factors)) {
      near(actual[side].factors[field], value.number(), `${context} ${side}.${field}`);
    }
  }
}

function randomGenerator(seed) {
  return (maximum) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 4294967296 * maximum);
  };
}

function randomState(random) {
  const state = calculator.createEmptyState();
  const choose = (values) => values[random(values.length)];
  for (const equipment of Object.values(state.equipment)) {
    for (const field of FIELDS) equipment[field] = random(field === "baseAttack" ? 81 : 17) / 4;
  }
  for (const [source, fields] of Object.entries(SOURCES)) {
    for (const field of fields) state.sources[source][field] = random(41) / 4;
  }
  Object.assign(state.character, {
    totalMainStat: 1000 + random(16001) / 4,
    totalSubStat: 100 + random(2401) / 4,
    damagePct: choose([0, 0, 10, 25, 50, 100, 200]),
    bossDamagePct: choose([0, 10, 50, 100, 200, 300]),
    ignoreDefensePct: choose([0, 20, 35, 50, 60, 65, 70, 75, 80, 85, 90, 95, 100]),
    critRatePct: choose([0, 5, 25, 50, 95, 100]),
    critMinPct: choose([100, 103, 123, 150, 200]),
    critMaxPct: choose([100, 120, 153, 180, 250]),
  });
  state.extras.damagePct = random(41) / 4;
  state.extras.bossDamagePct = random(81) / 4;
  state.extras.ignoreDefense = Array.from({ length: random(4) }, (_, index) => ({
    id: `source-${index}`, name: "測試來源", value: choose([0, 15, 20, 25, 30, 35, 40, 50, 60, 80, 100]),
  }));
  state.boss.defensePct = choose([0, 80, 100, 120, 125, 160, 200, 250, 300, 400, 500, 800, 1000]);
  return state;
}

test("獨立分數模型逐項核對 13 類潛能及全部正負排數", (t) => {
  const profiles = [calculator.createDefaultState(), randomState(randomGenerator(12345)), calculator.createEmptyState()];
  profiles[2].equipment.weapon.baseAttack = 100;
  profiles[2].character.totalMainStat = 1000;
  profiles[2].character.totalSubStat = 100;
  profiles[2].character.ignoreDefensePct = 80;
  profiles[2].boss.defensePct = 500;
  let checked = 0;
  for (const [profile, state] of profiles.entries()) {
    for (const [effect, values] of Object.entries(VALUES)) {
      for (const value of values) {
        for (let lines = -6; lines <= 6; lines += 1) {
          const modifiers = [{ id: "single", effect, value, lines }];
          verify(calculator.compareScenario(state, modifiers), reference(state, modifiers),
            `profile ${profile}: ${effect} ${value} x ${lines}`);
          checked += 1;
        }
      }
    }
  }
  t.diagnostic(`獨立逐項交叉比對：${checked} 組。`);
});

test("5000 組固定種子混合方案以精確分數模型及反序重算交叉比對", (t) => {
  const random = randomGenerator(0x33182026);
  const effects = Object.keys(VALUES);
  const coverage = new Set();
  let valid = 0;
  let invalid = 0;
  for (let index = 0; index < 5000; index += 1) {
    const state = randomState(random);
    const modifiers = Array.from({ length: random(10) }, (_, modifierIndex) => {
      const effect = effects[random(effects.length)];
      coverage.add(effect);
      return { id: `change-${modifierIndex}`, effect, value: VALUES[effect][random(VALUES[effect].length)], lines: random(13) - 6 };
    });
    const expected = reference(state, modifiers);
    const before = JSON.stringify([state, modifiers]);
    const forward = calculator.compareScenario(state, modifiers);
    const reverse = calculator.compareScenario(state, [...modifiers].reverse());
    verify(forward, expected, `random ${index}`);
    verify(reverse, expected, `reversed ${index}`);
    assert.deepEqual(reverse, forward, `random ${index}: order dependence`);
    assert.equal(JSON.stringify([state, modifiers]), before, `random ${index}: input mutation`);
    if (expected.ok) valid += 1;
    else invalid += 1;
  }
  assert.equal(coverage.size, 13);
  assert.ok(valid > 1000 && invalid > 1000);
  t.diagnostic(`混合方案：${valid} 組有效、${invalid} 組不可行或資料不足；正反序共 10000 次核對。`);
});

test("傷害與王傷重分配、大小爆傷重分配不應產生虛假的輸出變化", () => {
  const state = calculator.createEmptyState();
  state.equipment.weapon.baseAttack = 100;
  state.character.totalMainStat = 1000;
  state.character.totalSubStat = 100;
  state.boss.defensePct = 0;
  state.character.critRatePct = 50;
  for (const attack of [1, 7, 100, 123.25]) {
    state.equipment.weapon.baseAttack = attack;
    for (const total of [37, 90, 100, 137]) {
      for (let damage = 0; damage < total; damage += 1) {
        state.character.damagePct = damage;
        state.character.bossDamagePct = total - damage;
        const modifiers = [
          { id: "damage", effect: "damagePct", value: 1, lines: 1 },
          { id: "boss", effect: "bossDamagePct", value: 1, lines: -1 },
        ];
        assert.equal(calculator.compareScenario(state, modifiers).deltaPct, 0,
          `damage redistribution ${attack}/${total}/${damage}`);
      }
    }
    for (const total of [251, 267, 276, 287, 299, 301, 319, 333]) {
      for (let min = 100; min <= Math.min(180, total - 101); min += 1) {
        state.character.critMinPct = min;
        state.character.critMaxPct = total - min;
        assert.equal(calculator.compareScenario(state, [
          { id: "min", effect: "critMinPct", value: 1, lines: 1 },
          { id: "max", effect: "critMaxPct", value: 1, lines: -1 },
        ]).deltaPct, 0, `critical redistribution ${attack}/${total}/${min}`);
      }
    }
  }
});
