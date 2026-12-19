/* Pure per-symbol scan step: no network, no database.
   Mirrors smcBacktest's loop, but resumable: it picks up from the stored cursor /
   the active signal and only ever looks at CLOSED candles. */
import type { Candle, SmcTrade } from "@/lib/smc/types";
import { smcPrep, smcDetect, smcSim } from "@/lib/smc/engine";
import type { NewSignal, SignalPatch, SignalRow, SymbolResult, SymbolState } from "./types";

export const CANDLE_MS = 15 * 60 * 1000;
export const WINDOW = 1500; // closed candles per scan (~15.6 days: covers the previous week's levels)
export const MIN_INDEX = 400; // same warm-up as smcBacktest
export const CATCHUP = 24; // max candles re-examined (> fill window of 20, so cancel-resume matches the backtest); older ones are never back-filled
const FILL_WINDOW = 20; // W in smcSim

export interface StepConfig {
  feePct: number;
  maxFeeR: number;
  nowIso: string;
}

const iso = (t: number) => new Date(t).toISOString();

export function indexOfTime(C: Candle[], t: number): number {
  let lo = 0,
    hi = C.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (C[mid].t === t) return mid;
    if (C[mid].t < t) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/** Index of the entry-fill candle, replicating smcSim's fill loop (-1 = never filled). */
export function fillIndex(C: Candle[], st: SmcTrade): number {
  const n = C.length,
    d = st.dir;
  for (let k = st.i + 1; k < n && k <= st.i + FILL_WINDOW; k++) {
    const x = C[k];
    if (d > 0 ? x.l <= st.en : x.h >= st.en) return k;
    if (d > 0 ? x.h >= st.tp || x.l <= st.sl : x.l <= st.tp || x.h >= st.sl) return -1;
  }
  return -1;
}

export function tradeToPatch(st: SmcTrade, C: Candle[]): SignalPatch {
  const res = st.res!;
  const closed = res === "win" || res === "loss" || res === "timeout";
  const f = fillIndex(C, st);
  return {
    status: res,
    filled_at: f >= 0 ? iso(C[f].t) : null,
    exit_time: closed || res === "cancel" ? iso(C[st.xi!].t) : null,
    r_multiple: closed ? st.r! : null,
    fee_r: st.fee ?? null,
  };
}

function rowToTrade(row: SignalRow, si: number): SmcTrade {
  return {
    i: si,
    s: si, // sweep index is not stored; smcSim does not use it
    t: Date.parse(row.signal_time),
    dir: row.dir,
    en: Number(row.entry),
    sl: Number(row.stop_loss),
    tp: Number(row.take_profit),
    sd: Number(row.stop_dist),
    rr: Number(row.rr),
    lv: row.level_name,
    lp: Number(row.level_price),
    type: row.setup_type,
    tg: row.target_name,
    kz: row.killzone,
    score: row.score,
    grade: row.grade,
    why: row.why,
  };
}

function toNewSignal(symbol: string, st: SmcTrade, C: Candle[], cfg: StepConfig): NewSignal {
  const p = tradeToPatch(st, C);
  const live = p.status === "pending" || p.status === "open";
  return {
    symbol,
    timeframe: "15m",
    dir: st.dir,
    signal_time: iso(st.t),
    candle_index: st.i,
    entry: st.en,
    stop_loss: st.sl,
    take_profit: st.tp,
    stop_dist: st.sd,
    rr: st.rr,
    setup_type: st.type,
    grade: st.grade,
    score: st.score,
    level_name: st.lv,
    level_price: st.lp,
    target_name: st.tg,
    killzone: st.kz,
    why: st.why,
    ...p,
    fee_pct: cfg.feePct,
    max_fee_r: cfg.maxFeeR,
    // signals already resolved when first seen (catch-up) never raise a bell alert
    alert_read_at: live ? null : cfg.nowIso,
  };
}

export function processSymbol(
  symbol: string,
  closed: Candle[],
  state: SymbolState,
  cfg: StepConfig,
): SymbolResult {
  const C = closed.slice(-WINDOW).map((c) => ({ ...c }));
  const n = C.length;
  const out: SymbolResult = { symbol, update: null, inserts: [], cursorT: state.cursorT };
  if (n < MIN_INDEX + 1) throw new Error(`not enough closed candles (${n})`);
  const P = smcPrep(C);
  const last = n - 1;
  let i: number;

  if (state.active) {
    const row = state.active;
    const si = indexOfTime(P.C, Date.parse(row.signal_time));
    if (si < 0) throw new Error(`active signal ${row.id} is outside the candle window`);
    const st = smcSim(P, rowToTrade(row, si), Number(row.fee_pct));
    const patch = tradeToPatch(st, P.C);
    if (patch.status !== row.status || patch.filled_at !== row.filled_at) {
      out.update = { id: row.id, patch };
    }
    if (st.res === "pending" || st.res === "open") return out; // still active: no new detection
    i = st.res === "cancel" ? si + 1 : st.xi! + 1; // same resume rule as smcBacktest
  } else if (state.cursorT === null) {
    i = last; // first ever run for this symbol: look at the newest candle only
  } else {
    const ci = indexOfTime(P.C, state.cursorT);
    i = ci >= 0 ? ci + 1 : state.cursorT > P.C[last].t ? last + 1 : 0;
  }
  i = Math.max(i, last - CATCHUP + 1, MIN_INDEX);

  while (i <= last) {
    const st = smcDetect(P, i, cfg.feePct, cfg.maxFeeR);
    if (!st) {
      i++;
      continue;
    }
    smcSim(P, st, cfg.feePct);
    out.inserts.push(toNewSignal(symbol, st, P.C, cfg));
    if (st.res === "pending" || st.res === "open") {
      out.cursorT = P.C[i].t;
      return out;
    }
    i = st.res === "cancel" ? i + 1 : st.xi! + 1;
  }
  out.cursorT = P.C[last].t;
  return out;
}
