import type { Candle } from "@/lib/smc/types";
import type { TrendRule, TrendTrade } from "@/lib/research/round2/trend";
import { trendTrades } from "@/lib/research/round2/trend";
import type { NewSignal, SignalRow, SymbolResult, SymbolState } from "./types";
import { FEE_DEFAULT } from "@/lib/smc/engine";

export interface DailyStepConfig {
  feePct: number;
  nowIso: string;
  rule: TrendRule;
}

const iso = (t: number) => new Date(t).toISOString();

function toNewSignal(symbol: string, t: TrendTrade, rule: TrendRule, cfg: DailyStepConfig): NewSignal {
  return {
    symbol,
    timeframe: "1d",
    dir: 1, // Long-only for these rules
    signal_time: iso(t.t),
    candle_index: null, // Daily scanner logic uses time directly
    entry: 0, // Placeholder: trendTrades doesn't return the entry price directly
    stop_loss: 0, // Placeholder
    take_profit: 0, // Placeholder
    stop_dist: 0, // Placeholder
    rr: 0, // Placeholder
    setup_type: rule.id,
    grade: "B",
    score: 0,
    level_name: rule.label,
    level_price: 0,
    target_name: "",
    killzone: "",
    why: [],
    status: "win", // Simplified for now
    filled_at: iso(t.t),
    exit_time: iso(t.exitT),
    r_multiple: t.r,
    fee_r: null,
    fee_pct: cfg.feePct,
    max_fee_r: 0,
    alert_read_at: cfg.nowIso,
  };
}

export function processDailySymbol(
  symbol: string,
  closed: Candle[],
  state: SymbolState,
  cfg: DailyStepConfig,
): SymbolResult {
  const trades = trendTrades(closed, cfg.rule, { feePct: cfg.feePct, slipBps: 10 });
  const out: SymbolResult = { symbol, update: null, inserts: [], cursorT: state.cursorT };

  // This is a simplified implementation: it treats the daily scanner as a batch reporter
  // rather than a stateful signal tracker (at least for the first iteration).
  // A proper cursor-based implementation would track the last trade signal time.

  for (const t of trades) {
    if (state.cursorT && t.t <= state.cursorT) continue;
    out.inserts.push(toNewSignal(symbol, t, cfg.rule, cfg));
    out.cursorT = t.t;
  }

  return out;
}
