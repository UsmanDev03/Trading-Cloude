/* One coin -> compact results for every config x scenario. Pure (no files, no network). */
import type { Candle, Prep } from "@/lib/smc/types";
import { CONFIGS } from "./configs";
import type { Clause } from "./spec";
import type { Features } from "./features";
import { SCENARIOS } from "./scenarios";
import { evalSpec, tierOf } from "./spec";
import { buildCandidates, isClosedRes, sequence, type Candidate } from "./stream";

/** bump when the engine, features, scenarios or sequencing change: invalidates cached per-coin results */
export const JOB_VERSION = 1;

export interface JobOutput {
  symbol: string;
  candles: number;
  from: number;
  to: number;
  cands: { t: number; f: Features }[];
  /** key "CONFIG|scenario" -> closed trades as [candidateIndex, exitTime, R] plus counts of the rest */
  runs: Record<string, { rows: [number, number, number][]; cancels: number; unfinished: number }>;
}

export interface Variant { id: string; spec: Clause[]; tpR?: number }

export function runSymbolJob(symbol: string, C: Candle[], opts: { barMs?: number; variants?: Variant[]; onCandidates?: (P: Prep, cands: Candidate[]) => void } = {}): JobOutput {
  const variants: Variant[] = opts.variants ?? CONFIGS;
  const { P, cands } = buildCandidates(C, opts.barMs ?? 900000);
  opts.onCandidates?.(P, cands);
  const index = new Map<number, number>();
  cands.forEach((c, k) => index.set(c.i, k));
  const out: JobOutput = {
    symbol, candles: C.length, from: C.length ? C[0].t : 0, to: C.length ? C[C.length - 1].t : 0,
    cands: cands.map((c) => ({ t: c.t, f: c.f })), runs: {},
  };
  for (const cfg of variants) {
    for (const base of SCENARIOS) {
      const sc = cfg.tpR ? { ...base, tpR: cfg.tpR } : base;
      const tr = sequence(P, cands, (c) => evalSpec(cfg.spec, c.f), sc, symbol);
      const rows: [number, number, number][] = [];
      let cancels = 0, unfinished = 0;
      tr.forEach((t) => {
        if (isClosedRes(t.res)) rows.push([index.get(t.i)!, t.exitT, t.r as number]);
        else if (t.res === "cancel") cancels++;
        else unfinished++;
      });
      out.runs[`${cfg.id}|${base.id}`] = { rows, cancels, unfinished };
    }
  }
  return out;
}

export interface RTrade { symbol: string; tier: string; t: number; exitT: number; r: number; f: Features }
export interface RunSet { trades: RTrade[]; cancels: number }

/** merge several coins' job outputs into pooled trade lists per "CONFIG|scenario" */
export function pool(outputs: JobOutput[]): Record<string, RunSet> {
  const res: Record<string, RunSet> = {};
  for (const o of outputs) {
    const tier = tierOf(o.symbol);
    Object.keys(o.runs).forEach((key) => {
      const set = (res[key] ??= { trades: [], cancels: 0 });
      set.cancels += o.runs[key].cancels;
      o.runs[key].rows.forEach(([ci, exitT, r]) => set.trades.push({ symbol: o.symbol, tier, t: o.cands[ci].t, exitT, r, f: o.cands[ci].f }));
    });
  }
  Object.keys(res).forEach((k) => res[k].trades.sort((a, b) => a.exitT - b.exitT || a.t - b.t));
  return res;
}
