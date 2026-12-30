import type { Candle } from "@/lib/smc/types";
import { candlesDeepRetry } from "@/lib/smc/binance";

export const DAILY_CANDLE_MS = 24 * 60 * 60 * 1000;
export const DAILY_WINDOW = 200; // closed daily candles per scan (covers 40/80 days and indicators)

/** Latest closed daily candles for a symbol (the still-forming daily candle is dropped). */
export async function fetchClosedDailyCandles(symbol: string, now: number): Promise<Candle[]> {
  const pages = Math.ceil(DAILY_WINDOW / 1000) + 1;
  const raw = await candlesDeepRetry(symbol, "1d", pages, 2);
  const closed = raw.filter((c) => c.t + DAILY_CANDLE_MS <= now).slice(-DAILY_WINDOW);
  if (!closed.length) throw new Error("no daily candles returned");
  const age = now - (closed[closed.length - 1].t + DAILY_CANDLE_MS);
  if (age > 3 * DAILY_CANDLE_MS) throw new Error(`stale daily data: last closed candle is ${Math.round(age / 86400000)} days old`);
  return closed;
}
