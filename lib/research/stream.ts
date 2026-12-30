/* "Signal stream": run detection at EVERY candle once, then replay the backtest's sequencing rule
   (one trade at a time per coin; after a cancel resume at i+1, otherwise at the exit + 1) for any filter and
   scenario in memory. Filters are applied after detection, exactly like the live wrapper will. */
import type { Candle, Prep, SmcTrade } from "@/lib/smc/types";
import { FEE_DEFAULT, MAX_FEE_R_DEFAULT, smcDetect, smcPrep } from "@/lib/smc/engine";
import { buildFeatureCtx, featuresFor, type Features } from "./features";
import { simScenario, type Scenario, type SimOutcome } from "./scenarios";

export const MIN_INDEX = 400; // same warm-up as smcBacktest

export interface Candidate {
  i: number;
  t: number;
  st: SmcTrade;
  f: Features;
  sims: Record<string, SimOutcome>; // memo per scenario id
}

export function buildCandidates(C: Candle[], barMs = 900000): { P: Prep; cands: Candidate[] } {
  const P = smcPrep(C.map((c) => ({ ...c })));
  const ctx = buildFeatureCtx(P, barMs);
  const cands: Candidate[] = [];
  for (let i = MIN_INDEX; i < P.C.length; i++) {
    const st = smcDetect(P, i, FEE_DEFAULT, MAX_FEE_R_DEFAULT);
    if (st) cands.push({ i, t: P.C[i].t, st, f: featuresFor(ctx, st), sims: {} });
  }
  return { P, cands };
}

export interface SimTrade {
  symbol: string;
  t: number; // signal candle time
  exitT: number;
  i: number;
  xi: number;
  res: SimOutcome["res"];
  r: number | null;
  f: Features;
}

const memoKey = (sc: Scenario) => (sc.tpR ? `${sc.id}@${sc.tpR}` : sc.id);
const outcome = (P: Prep, c: Candidate, sc: Scenario): SimOutcome => (c.sims[memoKey(sc)] ??= simScenario(P, c.st, sc));

export function sequence(P: Prep, cands: Candidate[], pred: (c: Candidate) => boolean, sc: Scenario, symbol = ""): SimTrade[] {
  const out: SimTrade[] = [];
  let next = MIN_INDEX;
  for (const c of cands) {
    if (c.i < next || !pred(c)) continue;
    const o = outcome(P, c, sc);
    out.push({ symbol, t: c.t, exitT: P.C[o.xi].t, i: c.i, xi: o.xi, res: o.res, r: o.r, f: c.f });
    if (o.res === "pending" || o.res === "open") break;
    next = o.res === "cancel" ? c.i + 1 : o.xi + 1;
  }
  return out;
}

export const isClosedRes = (r: SimOutcome["res"]) => r === "win" || r === "loss" || r === "timeout";
