/* Cost / fill scenarios. Detection always runs at the live settings (0.12% fee cap); scenarios only change
   how an order fills and what a trade costs, i.e. "what would the signals the live scanner emits earn". */
import type { Prep, SmcTrade } from "@/lib/smc/types";

export interface Scenario {
  id: string;
  label: string;
  fill: "touch" | "through";
  throughBps: number; // 'through': price must trade this many bps beyond the limit before we count a fill
  feePct: number; // round-trip fee in % of entry price
  slipBps: number; // adverse slippage on market exits (stop, timeout), in bps of entry
  tpR?: number; // exit study: replace the engine's target by a fixed multiple of the stop distance
}

export const SCENARIOS: Scenario[] = [
  { id: "base", label: "touch fill, fee 0.12%", fill: "touch", throughBps: 0, feePct: 0.12, slipBps: 0 },
  { id: "fee20", label: "touch fill, fee 0.20%", fill: "touch", throughBps: 0, feePct: 0.2, slipBps: 0 },
  { id: "fee25", label: "touch fill, fee 0.25%", fill: "touch", throughBps: 0, feePct: 0.25, slipBps: 0 },
  { id: "through", label: "must trade through 5 bps, fee 0.12%", fill: "through", throughBps: 5, feePct: 0.12, slipBps: 0 },
  { id: "stress", label: "through 5 bps, fee 0.20%, 5 bps stop slippage", fill: "through", throughBps: 5, feePct: 0.2, slipBps: 5 },
];
export const SCENARIO_BY_ID: Record<string, Scenario> = Object.fromEntries(SCENARIOS.map((s) => [s.id, s]));

export interface SimOutcome {
  res: "win" | "loss" | "timeout" | "open" | "pending" | "cancel";
  xi: number;
  r: number | null;
  filled: boolean;
}

/** Same rules as smcSim (stop checked before target, no target on the fill candle, 20-bar entry window, 96-bar hold),
    plus the scenario's fill rule, fee and slippage. With the 'base' scenario it must equal smcSim exactly. */
export function simScenario(P: Prep, st: SmcTrade, sc: Scenario): SimOutcome {
  const C = P.C, n = C.length, d = st.dir, W = 20, Hd = 96;
  const pen = sc.fill === "through" ? st.en * (sc.throughBps / 1e4) : 0;
  const trigger = d > 0 ? st.en - pen : st.en + pen;
  const tp = sc.tpR ? st.en + d * sc.tpR * st.sd : st.tp;
  const rr = sc.tpR ?? st.rr;
  let f = -1, k: number;
  for (k = st.i + 1; k < n && k <= st.i + W; k++) {
    const x = C[k];
    if (d > 0 ? x.l <= trigger : x.h >= trigger) { f = k; break; }
    if (d > 0 ? x.h >= tp || x.l <= st.sl : x.l <= tp || x.h >= st.sl) return { res: "cancel", xi: k, r: null, filled: false };
  }
  if (f < 0) return st.i + W >= n ? { res: "pending", xi: n - 1, r: null, filled: false } : { res: "cancel", xi: st.i + W, r: null, filled: false };
  const fee = ((sc.feePct / 100) * st.en) / st.sd;
  const slip = ((sc.slipBps / 1e4) * st.en) / st.sd;
  for (k = f; k < n; k++) {
    const x = C[k];
    if (d > 0 ? x.l <= st.sl : x.h >= st.sl) return { res: "loss", xi: k, r: -1 - fee - slip, filled: true };
    if (k > f && (d > 0 ? x.h >= tp : x.l <= tp)) return { res: "win", xi: k, r: rr - fee, filled: true };
    if (k - f >= Hd) return { res: "timeout", xi: k, r: (d * (x.c - st.en)) / st.sd - fee - slip, filled: true };
  }
  return { res: "open", xi: n - 1, r: (d * (C[n - 1].c - st.en)) / st.sd - fee - slip, filled: true };
}
