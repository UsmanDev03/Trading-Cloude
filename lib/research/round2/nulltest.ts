/* Random-entry null test. Question: is the SMC *timing* informative, or would the same stop/target geometry,
   fees, fills and one-trade-at-a-time rule earn the same at random moments?
   Each real signal contributes its geometry (entry, stop, target as fractions of the signal candle's close);
   the null applies that geometry at random candles. mode 'time' keeps the direction; 'timeDir' also randomises it. */
import type { Candle } from "@/lib/smc/types";
import type { Candidate } from "../stream";
import { mulberry32 } from "../stats";

export const NULL_W = 20, NULL_HD = 96, NULL_MIN = 400;

export interface CoinSim { n: number; t: Float64Array; h: Float64Array; l: Float64Array; c: Float64Array }
export function toSim(C: Candle[]): CoinSim {
  const n = C.length;
  const s: CoinSim = { n, t: new Float64Array(n), h: new Float64Array(n), l: new Float64Array(n), c: new Float64Array(n) };
  C.forEach((x, i) => { s.t[i] = x.t; s.h[i] = x.h; s.l[i] = x.l; s.c[i] = x.c; });
  return s;
}

export interface Geom { dir: 1 | -1; pe: number; ps: number; pt: number }
export interface RealCand { i: number; dir: 1 | -1; en: number; sl: number; tp: number }
export const geomOf = (c: Candidate, close: number): Geom => ({ dir: c.st.dir > 0 ? 1 : -1, pe: c.st.en / close - 1, ps: c.st.sl / close - 1, pt: c.st.tp / close - 1 });
export const realOf = (c: Candidate): RealCand => ({ i: c.i, dir: c.st.dir > 0 ? 1 : -1, en: c.st.en, sl: c.st.sl, tp: c.st.tp });

export interface FastOut { kind: 0 | 1 | 2 | 3 | 4; xi: number; r: number; feeR: number } // 0 cancel, 1 win, 2 loss, 3 timeout, 4 unfinished

/** same rules as simScenario('base'): touch fill, 20-bar entry window, stop before target, no target on the fill candle, 96-bar hold */
export function simFast(a: CoinSim, i: number, dir: number, en: number, sl: number, tp: number, feePct: number, o: FastOut): void {
  const n = a.n, sd = Math.abs(en - sl), rr = Math.abs(tp - en) / sd;
  let f = -1, k: number;
  for (k = i + 1; k < n && k <= i + NULL_W; k++) {
    if (dir > 0 ? a.l[k] <= en : a.h[k] >= en) { f = k; break; }
    if (dir > 0 ? a.h[k] >= tp || a.l[k] <= sl : a.l[k] <= tp || a.h[k] >= sl) { o.kind = 0; o.xi = k; return; }
  }
  if (f < 0) { o.kind = i + NULL_W >= n ? 4 : 0; o.xi = i + NULL_W >= n ? n - 1 : i + NULL_W; return; }
  const feeR = ((feePct / 100) * en) / sd;
  o.feeR = feeR;
  for (k = f; k < n; k++) {
    if (dir > 0 ? a.l[k] <= sl : a.h[k] >= sl) { o.kind = 2; o.xi = k; o.r = -1 - feeR; return; }
    if (k > f && (dir > 0 ? a.h[k] >= tp : a.l[k] <= tp)) { o.kind = 1; o.xi = k; o.r = rr - feeR; return; }
    if (k - f >= NULL_HD) { o.kind = 3; o.xi = k; o.r = (dir * (a.c[k] - en)) / sd - feeR; return; }
  }
  o.kind = 4; o.xi = n - 1;
}

export interface RunStat { n: number; sumNet: number; sumGross: number; wins: number }
const empty = (): RunStat => ({ n: 0, sumNet: 0, sumGross: 0, wins: 0 });

/** sequence events in time order (one trade at a time; cancel resumes at i+1, otherwise after the exit) */
function sequenceInto(a: CoinSim, ev: { i: number; dir: number; en: number; sl: number; tp: number }[], feePct: number, acc: RunStat, maxI: number) {
  ev.sort((x, y) => x.i - y.i);
  const o: FastOut = { kind: 0, xi: 0, r: 0, feeR: 0 };
  let next = NULL_MIN;
  for (const e of ev) {
    if (e.i < next || e.i > maxI) continue;
    simFast(a, e.i, e.dir, e.en, e.sl, e.tp, feePct, o);
    if (o.kind === 4) break;
    if (o.kind === 0) { next = e.i + 1; continue; }
    acc.n++;
    acc.sumNet += o.r;
    acc.sumGross += o.r + o.feeR;
    if (o.r > 0) acc.wins++;
    next = o.xi + 1;
  }
}

export interface NullCoin { sim: CoinSim; reals: RealCand[]; geoms: Geom[]; maxI: number }

export function runReal(coins: NullCoin[], feePct: number): RunStat {
  const acc = empty();
  coins.forEach((c) => sequenceInto(c.sim, c.reals.map((r) => ({ ...r })), feePct, acc, c.maxI));
  return acc;
}

export function runNull(coins: NullCoin[], rnd: () => number, mode: "time" | "timeDir", feePct: number): RunStat {
  const acc = empty();
  for (const c of coins) {
    const K = c.geoms.length;
    if (!K || c.maxI <= NULL_MIN) continue;
    const ev: { i: number; dir: number; en: number; sl: number; tp: number }[] = [];
    for (let k = 0; k < K; k++) {
      const i = NULL_MIN + Math.floor(rnd() * (c.maxI - NULL_MIN + 1));
      const g = c.geoms[Math.floor(rnd() * K)];
      const dir = mode === "time" ? g.dir : rnd() < 0.5 ? 1 : -1;
      const m = dir * g.dir; // 1 = same side, -1 = mirrored
      const close = c.sim.c[i];
      ev.push({ i, dir, en: close * (1 + m * g.pe), sl: close * (1 + m * g.ps), tp: close * (1 + m * g.pt) });
    }
    sequenceInto(c.sim, ev, feePct, acc, c.maxI);
  }
  return acc;
}

export interface NullSummary {
  real: { n: number; net: number; gross: number; winRate: number };
  modes: Record<"time" | "timeDir", { n: number; netMean: number; netSd: number; grossMean: number; grossSd: number; grossP05: number; grossP95: number; pNet: number; pGross: number; percentileGross: number }>;
  runs: number;
}

const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: number[]) => { const m = mean(a); return Math.sqrt(a.reduce((x, y) => x + (y - m) * (y - m), 0) / Math.max(1, a.length - 1)); };
const q = (s: number[], p: number) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];

export function nullTest(coins: NullCoin[], opt: { runs: number; seed: number; feePct: number }): NullSummary {
  const real = runReal(coins, opt.feePct);
  const rn = { n: real.n, net: real.n ? real.sumNet / real.n : 0, gross: real.n ? real.sumGross / real.n : 0, winRate: real.n ? (100 * real.wins) / real.n : 0 };
  const modes = {} as NullSummary["modes"];
  (["time", "timeDir"] as const).forEach((mode, mi) => {
    const rnd = mulberry32(opt.seed + 1000 * (mi + 1));
    const net: number[] = [], gross: number[] = [], ns: number[] = [];
    for (let b = 0; b < opt.runs; b++) {
      const s = runNull(coins, rnd, mode, opt.feePct);
      if (!s.n) continue;
      net.push(s.sumNet / s.n); gross.push(s.sumGross / s.n); ns.push(s.n);
    }
    const gs = gross.slice().sort((x, y) => x - y);
    const geN = net.filter((x) => x >= rn.net).length, geG = gross.filter((x) => x >= rn.gross).length;
    modes[mode] = {
      n: mean(ns), netMean: mean(net), netSd: sd(net), grossMean: mean(gross), grossSd: sd(gross), grossP05: q(gs, 0.05), grossP95: q(gs, 0.95),
      pNet: (1 + geN) / (net.length + 1), pGross: (1 + geG) / (gross.length + 1), percentileGross: 100 * (1 - geG / gross.length),
    };
  });
  return { real: rn, modes, runs: opt.runs };
}
