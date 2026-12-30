import { describe, it, expect } from "vitest";
import { CONFIGS, HYPOTHESES } from "@/lib/research/configs";
import { DEFAULT_RULES, addMonths, binomCdf, devOf, evaluateAll, evaluateConfig, evaluateHoldout, holdoutOf, makeFolds, naiveCellRule, sliceTable, type Rules } from "@/lib/research/evaluate";
import type { RTrade, RunSet } from "@/lib/research/job";
import { SCENARIOS } from "@/lib/research/scenarios";
import { mulberry32 } from "@/lib/research/stats";
import { TIERS, blockedBy, evalClause, evalSpec, tierOf, type Clause } from "@/lib/research/spec";
import type { Features } from "@/lib/research/features";

const D = (y: number, m: number, d = 1) => Date.UTC(y, m - 1, d);
const START = D(2022, 12, 15), HOLD = D(2026, 4, 1), END = D(2026, 12, 20);
const SYMS = Object.keys(TIERS).reduce<string[]>((a, k) => a.concat(TIERS[k]), []);
const fast: Rules = { ...DEFAULT_RULES, bootstrapB: 2000 };

const feat = (rnd: () => number): Features => ({
  dir: rnd() < 0.5 ? 1 : -1, type: rnd() < 0.5 ? "FVG" : "OB", grade: ["A+", "A", "B"][Math.floor(rnd() * 3)], score: 7,
  session: (["London", "New York", "none"] as const)[Math.floor(rnd() * 3)], htf384: rnd() < 0.5, h4ema: true, h4struct: "agree", adx15: 20, adx4h: 20, feeR: 0.1, year: 2024,
});

/** random trades with win probability edgeFn(t); wins +2R, losses -1R */
function gen(seed: number, n: number, from: number, to: number, p: (t: number, f: Features, sym: string) => number): RTrade[] {
  const rnd = mulberry32(seed);
  const out: RTrade[] = [];
  for (let i = 0; i < n; i++) {
    const t = Math.floor((from + rnd() * (to - from)) / 900000) * 900000;
    const f = feat(rnd);
    const symbol = SYMS[Math.floor(rnd() * SYMS.length)];
    out.push({ symbol, tier: tierOf(symbol), t, exitT: t + 6 * 3600000, r: rnd() < p(t, f, symbol) ? 2 : -1, f });
  }
  return out.sort((a, b) => a.exitT - b.exitT);
}
const costs: Record<string, number> = { base: 0, fee20: 0.08, fee25: 0.13, through: 0.05, stress: 0.1 };
function runs(id: string, trades: RTrade[], stressExtra = 0): Record<string, RunSet> {
  const o: Record<string, RunSet> = {};
  SCENARIOS.forEach((sc) => (o[`${id}|${sc.id}`] = { trades: trades.map((x) => ({ ...x, r: x.r - costs[sc.id] - (sc.id === "stress" ? stressExtra : 0) })), cancels: 5 }));
  return o;
}
/** every config gets pure noise (win prob 1/3 => mean 0) unless overridden */
function world(over: Record<string, { p: (t: number, f: Features, s: string) => number; n?: number; stressExtra?: number }> = {}) {
  let sets: Record<string, RunSet> = {};
  CONFIGS.forEach((c, k) => {
    const o = over[c.id];
    sets = { ...sets, ...runs(c.id, gen(100 + k, o?.n ?? 1500, START, END, o?.p ?? (() => 1 / 3)), o?.stressExtra ?? 0) };
  });
  return sets;
}

describe("folds and period split", () => {
  it("expanding folds: 24 months train, 6 months test, short last window kept only if >= 3 months", () => {
    const f = makeFolds(START, HOLD, DEFAULT_RULES);
    expect(f.map((x) => [new Date(x.trainEnd).toISOString().slice(0, 7), new Date(x.testEnd).toISOString().slice(0, 7)])).toEqual([["2024-12", "2025-06"], ["2025-06", "2025-12"], ["2025-12", "2026-04"]]);
    expect(f.every((x) => x.trainStart === D(2022, 12))).toBe(true);
    expect(makeFolds(START, D(2026, 1, 20), DEFAULT_RULES).length).toBe(2); // last window would be < 3 months
    expect(makeFolds(START, D(2024, 6, 1), DEFAULT_RULES)).toEqual([]);
    expect(addMonths(D(2024, 11, 20), 3)).toBe(D(2025, 2));
  });
  it("dev trades must finish before the hold-out; hold-out trades must start after it; straddlers are in neither", () => {
    const mk = (t: number, exit: number): RTrade => ({ symbol: "BTCUSDT", tier: "majors", t, exitT: exit, r: 1, f: feat(mulberry32(1)) });
    const list = [mk(HOLD - 10, HOLD - 5), mk(HOLD - 10, HOLD + 5), mk(HOLD + 1, HOLD + 9)];
    expect(devOf(list, HOLD).length).toBe(1);
    expect(holdoutOf(list, HOLD).length).toBe(1);
  });
});

describe("acceptance rule on synthetic worlds with a known truth", () => {
  it("pure noise: nothing passes, no active config", () => {
    const r = evaluateAll(world(), HOLD, fast);
    expect(r.configs.filter((c) => c.verdict === "PASS").length).toBe(0);
    expect(r.active).toBeNull();
    expect(r.configs.length).toBe(CONFIGS.length);
  });
  it("a real, steady edge that survives costs passes every gate and becomes the active config", () => {
    const r = evaluateAll(world({ C09: { p: () => 0.5, n: 1500 } }), HOLD, fast);
    const c = r.configs.find((x) => x.id === "C09")!;
    expect(c.verdict).toBe("PASS");
    expect(c.lowerAdj).toBeGreaterThan(0);
    expect(c.negativeYears).toEqual([]);
    expect(c.oos.positiveFolds).toBe(c.oos.countedFolds);
    expect(r.active?.id).toBe("C09");
  });
  it("an edge that exists in one year only fails the per-year rule", () => {
    const only24 = (t: number) => (t >= D(2024, 1) && t < D(2025, 1) ? 0.62 : 0.3);
    const c = evaluateAll(world({ C09: { p: only24, n: 2500 } }), HOLD, fast).configs.find((x) => x.id === "C09")!;
    expect(c.verdict).not.toBe("PASS");
    expect(c.negativeYears.length).toBeGreaterThan(0);
    expect(c.reasons.join(" ")).toMatch(/negative in/);
  });
  it("an in-sample edge that disappears out of sample fails walk-forward", () => {
    const early = (t: number) => (t < D(2024, 12) ? 0.56 : 0.3);
    const c = evaluateAll(world({ C09: { p: early, n: 2500 } }), HOLD, fast).configs.find((x) => x.id === "C09")!;
    expect(c.verdict).not.toBe("PASS");
    expect(c.gates.oos).toBe(false);
    expect(c.reasons.join(" ")).toMatch(/walk-forward/);
  });
  it("an edge that dies under realistic costs fails the stress gate", () => {
    const c = evaluateAll(world({ C09: { p: () => 0.38, n: 2500, stressExtra: 0.3 } }), HOLD, fast).configs.find((x) => x.id === "C09")!;
    expect(c.gates.stress).toBe(false);
    expect(c.verdict).toBe("FAIL");
    expect(c.reasons.join(" ")).toMatch(/costs/);
  });
  it("too few trades can never pass", () => {
    const c = evaluateAll(world({ C09: { p: () => 0.8, n: 120 } }), HOLD, fast).configs.find((x) => x.id === "C09")!;
    expect(c.gates.trades).toBe(false);
    expect(c.verdict).toBe("FAIL");
  });
  it("verdicts are consistent with the bounds: PASS needs the adjusted bound, CANDIDATE only the unadjusted one", () => {
    let band = 0;
    [0.34, 0.36, 0.38, 0.4, 0.42, 0.44, 0.46].forEach((p, k) => {
      const sets = world({ C09: { p: () => p, n: 3000 } });
      const c = evaluateConfig(CONFIGS[9], sets, START, HOLD, { ...fast, seed: 7 + k });
      if (c.verdict === "PASS") expect(c.lowerAdj).toBeGreaterThan(0);
      if (c.verdict === "CANDIDATE") { expect(c.lowerCand).toBeGreaterThan(0); expect(c.lowerAdj).toBeLessThanOrEqual(0); }
      if (c.lowerCand > 0 && c.lowerAdj <= 0) { band++; expect(c.verdict).not.toBe("PASS"); }
      expect(c.lowerAdj).toBeLessThanOrEqual(c.lowerCand);
    });
    expect(band).toBeGreaterThan(0); // the "looks significant alone, not after 14 tests" band exists and is rejected
  });
  it("uses a Bonferroni alpha over the pre-registered hypotheses", () => {
    expect(HYPOTHESES).toBe(14);
    expect(CONFIGS.length).toBe(15);
    expect(new Set(CONFIGS.map((c) => c.id)).size).toBe(15);
  });
  it("hold-out data never influences the dev evaluation (a huge hold-out edge changes nothing)", () => {
    const base = world();
    const rigged = world();
    CONFIGS.forEach((c) => SCENARIOS.forEach((sc) => { rigged[`${c.id}|${sc.id}`].trades.forEach((t) => { if (t.t >= HOLD) t.r = 50; }); }));
    const a = evaluateAll(base, HOLD, fast), b = evaluateAll(rigged, HOLD, fast);
    expect(b.configs.map((c) => [c.id, c.dev.avgR, c.lowerAdj, c.verdict])).toEqual(a.configs.map((c) => [c.id, c.dev.avgR, c.lowerAdj, c.verdict]));
    expect(b.slices).toEqual(a.slices);
  });
  it("the hold-out evaluation looks only at trades that start after the cut", () => {
    const s = world({ C09: { p: () => 0.5 } });
    const h = evaluateHoldout("C09", s, HOLD, fast);
    const n = holdoutOf(s["C09|base"].trades, HOLD).length;
    expect(h.scenarios.base.n).toBe(n);
    expect(n).toBeGreaterThan(50);
    expect(h.baseLower90).not.toBeNull();
    expect(h.scenarios.stress.avgR).toBeLessThan(h.scenarios.base.avgR);
  });
});

describe("the naive 'n >= 30 and total R > 0 per cell' rule", () => {
  it("with realistic trade counts (~6k trades over 720 cells) almost no cell even reaches 30 trades", () => {
    const base = gen(4, 6000, START, HOLD - 1, () => 1 / 3);
    const r = naiveCellRule(base, START, HOLD, DEFAULT_RULES);
    expect(r.cellsOnTrain.reduce((a, b) => a + b, 0)).toBeLessThan(10);
  });
  it("with enough trades to fill the cells, picking 'profitable' cells gives no out-of-sample edge on pure noise", () => {
    const base = gen(5, 70000, START, HOLD - 1, () => 1 / 3);
    const r = naiveCellRule(base, START, HOLD, DEFAULT_RULES);
    expect(r.cellsOnTrain.every((n) => n > 0)).toBe(true);
    expect(r.pooledTestN).toBeGreaterThan(1000);
    expect(Math.abs(r.pooledTestAvgR ?? 0)).toBeLessThan(0.15); // true edge is 0: selection did not create one
  });
  it("does pick up a genuinely good cell", () => {
    const base = gen(6, 70000, START, HOLD - 1, (_t, f, s) => (s === "BTCUSDT" && f.dir === 1 && f.type === "FVG" && f.grade === "A+" && f.session === "London" ? 0.85 : 1 / 3));
    const r = naiveCellRule(base, START, HOLD, DEFAULT_RULES);
    expect(r.foldTestAvgR.some((x) => x !== null)).toBe(true);
    expect(r.pooledTestN).toBeGreaterThan(0);
  });
});

describe("slices and blacklist", () => {
  it("flags a confidently losing slice, ignores noise and thin slices", () => {
    const rules = { ...fast, sliceMinTrades: 100 };
    const t = gen(11, 8000, START, HOLD - 1, (_t, _f, s) => (s === "PAXGUSDT" ? 0.15 : 1 / 3));
    const { rows, blacklist } = sliceTable(t, rules);
    expect(blacklist.some((b) => b.dimension === "symbol" && b.value === "PAXGUSDT")).toBe(true);
    expect(blacklist.some((b) => b.dimension === "tier" && b.value === "gold")).toBe(true);
    expect(blacklist.some((b) => b.dimension === "dir")).toBe(false);
    expect(rows.find((r) => r.dimension === "dir" && r.value === 1)!.n).toBeGreaterThan(1000);
    const thin = sliceTable(t.filter((x) => x.symbol !== "PAXGUSDT").slice(0, 300), { ...rules, sliceMinTrades: 1000 });
    expect(thin.blacklist).toEqual([]);
  });
});

describe("filter specs", () => {
  const f = feat(mulberry32(3));
  it("clauses compare correctly and a missing feature always fails", () => {
    const g = { ...f, grade: "A", adx15: 30, h4ema: null, session: "London" as const };
    const c = (x: Clause) => evalClause(x, g);
    expect(c({ field: "grade", op: "in", value: ["A+", "A"] })).toBe(true);
    expect(c({ field: "adx15", op: "gte", value: 30 })).toBe(true);
    expect(c({ field: "adx15", op: "gt", value: 30 })).toBe(false);
    expect(c({ field: "adx15", op: "lt", value: 30 })).toBe(false);
    expect(c({ field: "adx15", op: "lte", value: 30 })).toBe(true);
    expect(c({ field: "h4ema", op: "eq", value: true })).toBe(false);
    expect(c({ field: "h4ema", op: "eq", value: false })).toBe(false); // unknown is not "false"
    expect(evalSpec([], g)).toBe(true);
    expect(evalSpec([{ field: "session", op: "eq", value: "London" }, { field: "grade", op: "eq", value: "B" }], g)).toBe(false);
  });
  it("tiers cover all 20 coins exactly once; blacklist matching works on every dimension", () => {
    expect(SYMS.length).toBe(20);
    expect(new Set(SYMS).size).toBe(20);
    expect(tierOf("PAXGUSDT")).toBe("gold");
    expect(tierOf("FOOUSDT")).toBe("other");
    const g = { ...f, dir: -1, type: "OB", session: "none" as const, grade: "B" };
    expect(blockedBy([{ dimension: "tier", value: "gold" }], "PAXGUSDT", g)).not.toBeNull();
    expect(blockedBy([{ dimension: "symbol", value: "BTCUSDT" }], "ETHUSDT", g)).toBeNull();
    expect(blockedBy([{ dimension: "dir", value: -1 }], "ETHUSDT", g)).not.toBeNull();
    expect(blockedBy([{ dimension: "type", value: "OB" }], "ETHUSDT", g)).not.toBeNull();
    expect(blockedBy([{ dimension: "session", value: "none" }], "ETHUSDT", g)).not.toBeNull();
    expect(blockedBy([{ dimension: "grade", value: "A+" }], "ETHUSDT", g)).toBeNull();
  });
});

describe("binomial helper", () => {
  it("reproduces the small-sample odds quoted in the plan", () => {
    expect(binomCdf(2, 12, 0.44)).toBeCloseTo(0.049, 3);
    expect(binomCdf(2, 12, 0.4)).toBeCloseTo(0.083, 3);
    expect(binomCdf(12, 12, 0.3)).toBeCloseTo(1, 12);
  });
});
