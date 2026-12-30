/* Walk-forward evaluation and the acceptance rule. Works on pooled trade lists (all coins together). */
import { CONFIGS, HYPOTHESES, type FilterConfig } from "./configs";
import type { RunSet, RTrade } from "./job";
import { SCENARIOS } from "./scenarios";
import type { BlacklistEntry } from "./spec";
import { clusterBootstrapMeans, quantile, tradeStats, weekKey, type TradeStats } from "./stats";

export interface Rules {
  alphaFamily: number; // family-wise one-sided error for PASS, split across all hypotheses (Bonferroni)
  alphaCandidate: number; // unadjusted one-sided error for CANDIDATE
  alphaBlacklist: number; // family-wise error for blacklist slices
  minTrades: number; // pooled dev trades needed
  minYearTrades: number; // a calendar year counts only with this many trades
  maxNegativeYears: number;
  minFoldTrades: number; // a test fold counts only with this many trades
  minPositiveFoldShare: number;
  minFolds: number;
  trainMonths: number;
  testMonths: number;
  minTestMonths: number;
  gateScenario: string; // costs/fills the edge must also survive (mean R > 0)
  sliceMinTrades: number;
  hypotheses?: number; // size of the multiple-testing family (default: the 14 pre-registered configs)
  bootstrapB: number;
  seed: number;
}

export const DEFAULT_RULES: Rules = {
  alphaFamily: 0.05, alphaCandidate: 0.1, alphaBlacklist: 0.1,
  minTrades: 300, minYearTrades: 50, maxNegativeYears: 0, minFoldTrades: 30, minPositiveFoldShare: 2 / 3, minFolds: 2,
  trainMonths: 24, testMonths: 6, minTestMonths: 3, gateScenario: "stress", sliceMinTrades: 100, bootstrapB: 10000, seed: 20261229,
};

const MONTH = 30.4375 * 86400000;
export function addMonths(ms: number, k: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1);
}
export const monthFloor = (ms: number) => addMonths(ms, 0);

export interface Fold { trainStart: number; trainEnd: number; testEnd: number }
/** Expanding-window folds: train [start, trainEnd), test [trainEnd, testEnd). The last test window may be shorter. */
export function makeFolds(devStart: number, devEnd: number, r: Rules): Fold[] {
  const start = monthFloor(devStart);
  const folds: Fold[] = [];
  let trainEnd = addMonths(start, r.trainMonths);
  while (trainEnd < devEnd) {
    const testEnd = Math.min(addMonths(trainEnd, r.testMonths), devEnd);
    if (testEnd - trainEnd >= r.minTestMonths * MONTH - 1) folds.push({ trainStart: start, trainEnd, testEnd });
    trainEnd = addMonths(trainEnd, r.testMonths);
  }
  return folds;
}

/* dev trades must also FINISH before the hold-out starts (no outcome may use hold-out candles);
   hold-out trades must START after it. Trades straddling the line are dropped from both. */
export const devOf = (t: RTrade[], holdoutStart: number) => t.filter((x) => x.exitT < holdoutStart);
export const holdoutOf = (t: RTrade[], holdoutStart: number) => t.filter((x) => x.t >= holdoutStart);

export interface ScenarioRow { n: number; avgR: number; totalR: number; winRate: number; profitFactor: number | null; maxDD: number }
const row = (s: TradeStats): ScenarioRow => ({ n: s.n, avgR: s.avgR, totalR: s.totalR, winRate: s.winRate, profitFactor: s.profitFactor, maxDD: s.maxDD });
const stat = (t: RTrade[]) => tradeStats(t.map((x) => x.r));

function bootstrap(t: RTrade[], r: Rules): number[] {
  return clusterBootstrapMeans(t.map((x) => x.r), t.map((x) => weekKey(x.exitT)), { B: r.bootstrapB, seed: r.seed });
}

export interface FoldResult { trainEnd: number; testEnd: number; trainN: number; trainLB: number | null; selected: boolean; testN: number; testAvgR: number | null }
export interface YearRow { year: number; n: number; avgR: number }
export type Verdict = "PASS" | "CANDIDATE" | "FAIL";

export interface ConfigResult {
  id: string; label: string; control: boolean;
  dev: ScenarioRow; mean: number; lowerAdj: number; lowerCand: number;
  scenarios: Record<string, ScenarioRow>;
  years: YearRow[]; negativeYears: number[];
  folds: FoldResult[]; oos: { n: number; avgR: number | null; positiveFolds: number; countedFolds: number };
  gates: { trades: boolean; lowerBound: boolean; stress: boolean; years: boolean; oos: boolean };
  verdict: Verdict; reasons: string[];
}

export function evaluateConfig(cfg: FilterConfig, sets: Record<string, RunSet>, devStart: number, holdoutStart: number, r: Rules): ConfigResult {
  const get = (sid: string) => devOf(sets[`${cfg.id}|${sid}`]?.trades ?? [], holdoutStart);
  const base = get("base");
  const boots = bootstrap(base, r);
  const lowerAdj = quantile(boots, r.alphaFamily / (r.hypotheses ?? HYPOTHESES));
  const lowerCand = quantile(boots, r.alphaCandidate);
  const st = stat(base);

  const scenarios: Record<string, ScenarioRow> = {};
  SCENARIOS.forEach((sc) => (scenarios[sc.id] = row(stat(get(sc.id)))));

  const byYear = new Map<number, number[]>();
  base.forEach((x) => { const y = new Date(x.exitT).getUTCFullYear(); (byYear.get(y) ?? byYear.set(y, []).get(y)!).push(x.r); });
  const years: YearRow[] = Array.from(byYear.keys()).sort().map((y) => ({ year: y, n: byYear.get(y)!.length, avgR: byYear.get(y)!.reduce((a, b) => a + b, 0) / byYear.get(y)!.length }));
  const negativeYears = years.filter((y) => y.n >= r.minYearTrades && y.avgR <= 0).map((y) => y.year);

  const folds: FoldResult[] = makeFolds(devStart, holdoutStart, r).map((f) => {
    const train = base.filter((x) => x.exitT < f.trainEnd);
    const test = base.filter((x) => x.t >= f.trainEnd && x.exitT < f.testEnd);
    const tb = train.length >= 100 ? quantile(bootstrap(train, { ...r, bootstrapB: 2000 }), r.alphaCandidate) : null;
    return { trainEnd: f.trainEnd, testEnd: f.testEnd, trainN: train.length, trainLB: tb, selected: tb !== null && tb > 0, testN: test.length, testAvgR: test.length ? stat(test).avgR : null };
  });
  const counted = folds.filter((f) => f.testN >= r.minFoldTrades);
  const positive = counted.filter((f) => (f.testAvgR ?? 0) > 0).length;
  const testAll = folds.reduce((a, f) => a + f.testN, 0);
  const oosSum = folds.reduce((a, f) => a + (f.testAvgR ?? 0) * f.testN, 0);
  const oos = { n: testAll, avgR: testAll ? oosSum / testAll : null, positiveFolds: positive, countedFolds: counted.length };

  const gate = (lower: number) => ({
    trades: st.n >= r.minTrades,
    lowerBound: lower > 0,
    stress: scenarios[r.gateScenario].n > 0 && scenarios[r.gateScenario].avgR > 0,
    years: negativeYears.length <= r.maxNegativeYears && years.some((y) => y.n >= r.minYearTrades),
    oos: counted.length >= r.minFolds && (oos.avgR ?? 0) > 0 && positive / counted.length >= r.minPositiveFoldShare,
  });
  const gp = gate(lowerAdj), gc = gate(lowerCand);
  const all = (g: ReturnType<typeof gate>) => g.trades && g.lowerBound && g.stress && g.years && g.oos;
  const verdict: Verdict = all(gp) ? "PASS" : all(gc) ? "CANDIDATE" : "FAIL";

  const reasons: string[] = [];
  const g = verdict === "PASS" ? gp : gc;
  if (!g.trades) reasons.push(`only ${st.n} dev trades (< ${r.minTrades})`);
  if (!g.lowerBound) reasons.push(`lower bound of mean R ${lowerCand.toFixed(3)} (90%) is not above 0`);
  if (verdict === "CANDIDATE") reasons.push(`but the multiple-testing-adjusted bound ${lowerAdj.toFixed(3)} is not above 0`);
  if (!g.stress) reasons.push(`mean R under '${r.gateScenario}' costs is ${scenarios[r.gateScenario].n ? scenarios[r.gateScenario].avgR.toFixed(3) : "n/a"} (<= 0)`);
  if (!g.years) reasons.push(negativeYears.length ? `negative in ${negativeYears.join(", ")}` : "no year has enough trades");
  if (!g.oos) reasons.push(`walk-forward: ${positive}/${counted.length} test folds positive, pooled OOS mean ${oos.avgR === null ? "n/a" : oos.avgR.toFixed(3)}R`);

  return {
    id: cfg.id, label: cfg.label, control: cfg.id === "C00", dev: row(st), mean: st.avgR, lowerAdj, lowerCand,
    scenarios, years, negativeYears, folds, oos, gates: gp, verdict, reasons: verdict === "PASS" ? [] : reasons,
  };
}

/* ---------- slices (descriptive + blacklist) ---------- */
export interface SliceRow { dimension: string; value: string | number; n: number; avgR: number; totalR: number; winRate: number; upper: number | null }
const DIMS: [BlacklistEntry["dimension"], (t: RTrade) => string | number][] = [
  ["symbol", (t) => t.symbol], ["tier", (t) => t.tier], ["dir", (t) => t.f.dir], ["type", (t) => t.f.type], ["session", (t) => t.f.session], ["grade", (t) => t.f.grade],
];

export function sliceTable(trades: RTrade[], r: Rules): { rows: SliceRow[]; blacklist: (BlacklistEntry & { n: number; avgR: number; upper: number })[] } {
  const rows: SliceRow[] = [];
  DIMS.forEach(([dim, key]) => {
    const g = new Map<string | number, RTrade[]>();
    trades.forEach((t) => (g.get(key(t)) ?? g.set(key(t), []).get(key(t))!).push(t));
    g.forEach((list, value) => {
      const s = stat(list);
      rows.push({ dimension: dim, value, n: s.n, avgR: s.avgR, totalR: s.totalR, winRate: s.winRate, upper: null });
    });
  });
  const eligible = rows.filter((x) => x.n >= r.sliceMinTrades);
  const alpha = r.alphaBlacklist / Math.max(1, eligible.length);
  const blacklist: (BlacklistEntry & { n: number; avgR: number; upper: number })[] = [];
  eligible.forEach((x) => {
    const list = trades.filter((t) => DIMS.find((d) => d[0] === x.dimension)![1](t) === x.value);
    const up = quantile(bootstrap(list, r), 1 - alpha);
    x.upper = up;
    if (up < 0) blacklist.push({ dimension: x.dimension as BlacklistEntry["dimension"], value: x.value, n: x.n, avgR: x.avgR, upper: up });
  });
  return { rows, blacklist };
}

/* ---------- the naive rule (n >= 30, total R > 0 per 5-way cell), measured honestly ---------- */
export interface NaiveResult { cellsOnTrain: number[]; foldTestN: number[]; foldTestAvgR: (number | null)[]; pooledTestN: number; pooledTestAvgR: number | null; baselineTestAvgR: number | null }
const cellKey = (t: RTrade) => `${t.symbol}|${t.f.dir}|${t.f.type}|${t.f.session}|${t.f.grade}`;

export function naiveCellRule(base: RTrade[], devStart: number, holdoutStart: number, r: Rules): NaiveResult {
  const folds = makeFolds(devStart, holdoutStart, r);
  const out: NaiveResult = { cellsOnTrain: [], foldTestN: [], foldTestAvgR: [], pooledTestN: 0, pooledTestAvgR: null, baselineTestAvgR: null };
  let sum = 0, n = 0, bsum = 0, bn = 0;
  folds.forEach((f) => {
    const cells = new Map<string, number[]>();
    base.filter((x) => x.exitT < f.trainEnd).forEach((x) => (cells.get(cellKey(x)) ?? cells.set(cellKey(x), []).get(cellKey(x))!).push(x.r));
    const allowed = new Set<string>();
    cells.forEach((rs, k) => { if (rs.length >= 30 && rs.reduce((a, b) => a + b, 0) > 0) allowed.add(k); });
    const test = base.filter((x) => x.t >= f.trainEnd && x.exitT < f.testEnd);
    const sel = test.filter((x) => allowed.has(cellKey(x)));
    out.cellsOnTrain.push(allowed.size);
    out.foldTestN.push(sel.length);
    out.foldTestAvgR.push(sel.length ? sel.reduce((a, x) => a + x.r, 0) / sel.length : null);
    sel.forEach((x) => { sum += x.r; n++; });
    test.forEach((x) => { bsum += x.r; bn++; });
  });
  out.pooledTestN = n;
  out.pooledTestAvgR = n ? sum / n : null;
  out.baselineTestAvgR = bn ? bsum / bn : null;
  return out;
}

/* ---------- everything together ---------- */
export interface ResearchResult {
  rules: Rules; devStart: number; devEnd: number; holdoutStart: number;
  configs: ConfigResult[]; active: ConfigResult | null; alternatives: ConfigResult[];
  slices: SliceRow[]; blacklist: (BlacklistEntry & { n: number; avgR: number; upper: number })[]; blacklistBasis: string;
  naive: NaiveResult; fillRate: Record<string, number | null>;
}

export function evaluateAll(sets: Record<string, RunSet>, holdoutStart: number, rules: Rules = DEFAULT_RULES): ResearchResult {
  const baseAll = devOf(sets["C00|base"]?.trades ?? [], holdoutStart);
  const devStart = baseAll.length ? Math.min(...baseAll.map((t) => t.t)) : holdoutStart;
  const configs = CONFIGS.map((c) => evaluateConfig(c, sets, devStart, holdoutStart, rules));
  const passers = configs.filter((c) => !c.control && c.verdict === "PASS").sort((a, b) => b.lowerAdj - a.lowerAdj);
  const active = passers[0] ?? null;
  const basis = active ? active.id : "C00";
  const basisTrades = devOf(sets[`${basis}|base`]?.trades ?? [], holdoutStart);
  const { rows, blacklist } = sliceTable(basisTrades, rules);
  const fillRate: Record<string, number | null> = {};
  CONFIGS.forEach((c) => {
    const s = sets[`${c.id}|base`];
    fillRate[c.id] = s && s.trades.length + s.cancels ? s.trades.length / (s.trades.length + s.cancels) : null;
  });
  return {
    rules, devStart, devEnd: holdoutStart, holdoutStart, configs, active, alternatives: passers.slice(1),
    slices: rows, blacklist, blacklistBasis: basis, naive: naiveCellRule(baseAll, devStart, holdoutStart, rules), fillRate,
  };
}

/* ---------- hold-out: evaluated once, for the chosen config only ---------- */
export interface HoldoutResult { configId: string; scenarios: Record<string, ScenarioRow>; baseLower90: number | null; baseUpper90: number | null; controlBase: ScenarioRow }
export function evaluateHoldout(configId: string, sets: Record<string, RunSet>, holdoutStart: number, r: Rules): HoldoutResult {
  const mine = (sid: string) => holdoutOf(sets[`${configId}|${sid}`]?.trades ?? [], holdoutStart);
  const scenarios: Record<string, ScenarioRow> = {};
  SCENARIOS.forEach((sc) => (scenarios[sc.id] = row(stat(mine(sc.id)))));
  const b = mine("base");
  const boots = b.length ? bootstrap(b, r) : [];
  return {
    configId, scenarios, baseLower90: boots.length ? quantile(boots, r.alphaCandidate) : null, baseUpper90: boots.length ? quantile(boots, 1 - r.alphaCandidate) : null,
    controlBase: row(stat(holdoutOf(sets["C00|base"]?.trades ?? [], holdoutStart))),
  };
}

/** P(at most `wins` winners in `n` trades) if the true win rate is p (binomial) */
export function binomCdf(wins: number, n: number, p: number): number {
  let s = 0;
  for (let k = 0; k <= wins; k++) {
    let c = 1;
    for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i;
    s += c * Math.pow(p, k) * Math.pow(1 - p, n - k);
  }
  return s;
}
