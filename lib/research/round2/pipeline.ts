import type { Candle } from "@/lib/smc/types";
import { CONFIGS } from "../configs";
import { evaluateConfig, devOf, type ConfigResult, type Rules } from "../evaluate";
import { runSymbolJob, pool, type JobOutput, type RTrade, type RunSet, type Variant } from "../job";
import { SCENARIOS } from "../scenarios";
import { tierOf } from "../spec";
import type { Features } from "../features";
import { breakdown, all, byDir, bySymbol, byTier, byYear, type BreakRow } from "./breakdown";
import { decide, type Decision } from "./decision";
import { nullTest, type NullCoin, type NullSummary, type CoinSim, NULL_HD, NULL_W } from "./nulltest";
import { resampleCandles } from "./resample";
import { TREND_RULES, buyAndHold, costsOf, trendTrades, type BuyHold } from "./trend";

export const ROUND2_VERSION = 1;
/** 14 hypotheses already spent in round 1 + 9 new ones (3 exits, 2 timeframes, 4 trend rules) */
export const ROUND2_HYPOTHESES = 23;
const H1 = 3600000, H4 = 4 * 3600000;

export const EXIT_VARIANTS: Variant[] = [
  { id: "X15", spec: [], tpR: 1.5 },
  { id: "X20", spec: [], tpR: 2 },
  { id: "X30", spec: [], tpR: 3 },
];
export const EXIT_LABELS: Record<string, string> = { X15: "Fixed target 1.5R", X20: "Fixed target 2R", X30: "Fixed target 3R", H1: "Same SMC rules on 1H bars", H4: "Same SMC rules on 4H bars" };

export interface CandGeom { i: number; dir: 1 | -1; en: number; sl: number; tp: number; close: number }
export interface Round2Job {
  version: number; symbol: string; candles: number; from: number; to: number;
  smc: JobOutput; h1: JobOutput; h4: JobOutput;
  trend: Record<string, [number, number, number][]>;
  cands: CandGeom[]; dailyBH: BuyHold | null;
}

export function computeRound2Job(symbol: string, C: Candle[]): Round2Job {
  let cands: CandGeom[] = [];
  const smc = runSymbolJob(symbol, C, {
    variants: [{ id: "C00", spec: [] }, ...EXIT_VARIANTS],
    onCandidates: (P, cs) => { cands = cs.map((c) => ({ i: c.i, dir: c.st.dir > 0 ? 1 : -1, en: c.st.en, sl: c.st.sl, tp: c.st.tp, close: P.C[c.i].c })); },
  });
  const b1 = resampleCandles(C, H1), b4 = resampleCandles(C, H4), bd = resampleCandles(C, 86400000);
  const h1 = runSymbolJob(symbol, b1, { barMs: H1, variants: [{ id: "H1", spec: [] }] });
  const h4 = runSymbolJob(symbol, b4, { barMs: H4, variants: [{ id: "H4", spec: [] }] });
  const bars: Record<number, Candle[]> = { 86400000: bd, [H4]: b4 };
  const trend: Round2Job["trend"] = {};
  TREND_RULES.forEach((rule) => SCENARIOS.forEach((sc) => {
    trend[`${rule.id}|${sc.id}`] = trendTrades(bars[rule.barMs], rule, costsOf(sc)).map((t) => [t.t, t.exitT, t.r]);
  }));
  return { version: ROUND2_VERSION, symbol, candles: C.length, from: C.length ? C[0].t : 0, to: C.length ? C[C.length - 1].t : 0, smc, h1, h4, trend, cands, dailyBH: buyAndHold(bd) };
}

const dummy = (): Features => ({ dir: 1, type: "TREND", grade: "-", score: 0, session: "none", htf384: true, h4ema: null, h4struct: null, adx15: null, adx4h: null, feeR: 0, year: 0 });
function poolTrend(jobs: Round2Job[]): Record<string, RunSet> {
  const sets: Record<string, RunSet> = {};
  jobs.forEach((j) => Object.keys(j.trend).forEach((k) => {
    const set = (sets[k] ??= { trades: [], cancels: 0 });
    j.trend[k].forEach(([t, exitT, r]) => set.trades.push({ symbol: j.symbol, tier: tierOf(j.symbol), t, exitT, r, f: dummy() }));
  }));
  Object.keys(sets).forEach((k) => sets[k].trades.sort((a, b) => a.exitT - b.exitT || a.t - b.t));
  return sets;
}

export interface Round2Result {
  rules: Rules; holdoutStart: number; devStart: number;
  control: ConfigResult; exits: ConfigResult[]; htf: ConfigResult[]; trend: ConfigResult[];
  tiers: BreakRow[]; symbols: BreakRow[]; years: BreakRow[]; dirs: BreakRow[]; total: BreakRow | null;
  nullRes: NullSummary; decision: Decision;
  buyHold: { symbol: string; ret: number; dd: number }[];
}

export function aggregateRound2(o: { jobs: Round2Job[]; sims: Record<string, CoinSim>; holdoutStart: number; rules: Rules; runs: number; seed: number }): Round2Result {
  const rules: Rules = { ...o.rules, hypotheses: ROUND2_HYPOTHESES };
  const smc = pool(o.jobs.map((j) => j.smc)), h1 = pool(o.jobs.map((j) => j.h1)), h4 = pool(o.jobs.map((j) => j.h4)), tr = poolTrend(o.jobs);
  const sets = { ...smc, ...h1, ...h4, ...tr };
  const controlBase = devOf(smc["C00|base"]?.trades ?? [], o.holdoutStart);
  const devStart = controlBase.length ? Math.min(...controlBase.map((t) => t.t)) : o.holdoutStart;
  const ev = (id: string, label: string) => evaluateConfig({ id, label, spec: [] }, sets, devStart, o.holdoutStart, rules);

  const control = evaluateConfig(CONFIGS[0], sets, devStart, o.holdoutStart, rules);
  const exits = EXIT_VARIANTS.map((v) => ev(v.id, EXIT_LABELS[v.id]));
  const htf = [ev("H1", EXIT_LABELS.H1), ev("H4", EXIT_LABELS.H4)];
  const trend = TREND_RULES.map((r) => ev(r.id, r.label));

  const dev = (k: string) => devOf(sets[k]?.trades ?? [], o.holdoutStart);
  const others = { through: dev("C00|through"), fee20: dev("C00|fee20"), stress: dev("C00|stress") };
  const rows = (fn: (t: RTrade) => string) => breakdown(controlBase, fn, others);

  const margin = (NULL_W + NULL_HD + 2) * 900000;
  const coins: NullCoin[] = o.jobs.filter((j) => o.sims[j.symbol]).map((j) => {
    const sim = o.sims[j.symbol];
    let maxI = -1;
    for (let i = 0; i < sim.n && sim.t[i] < o.holdoutStart - margin; i++) maxI = i; // keep every null trade inside the development period
    const use = j.cands.filter((c) => c.i <= maxI);
    return { sim, maxI, reals: use.map((c) => ({ i: c.i, dir: c.dir, en: c.en, sl: c.sl, tp: c.tp })), geoms: use.map((c) => ({ dir: c.dir, pe: c.en / c.close - 1, ps: c.sl / c.close - 1, pt: c.tp / c.close - 1 })) };
  });
  const nullRes = nullTest(coins, { runs: o.runs, seed: o.seed, feePct: 0.12 });

  return {
    rules, holdoutStart: o.holdoutStart, devStart, control, exits, htf, trend,
    tiers: rows(byTier), symbols: rows(bySymbol), years: rows(byYear).sort((a, b) => a.key.localeCompare(b.key)), dirs: rows(byDir), total: rows(all)[0] ?? null,
    nullRes, decision: decide(nullRes, exits, htf, trend),
    buyHold: o.jobs.filter((j) => j.dailyBH).map((j) => ({ symbol: j.symbol, ret: j.dailyBH!.returnPct, dd: j.dailyBH!.maxDDPct })),
  };
}
