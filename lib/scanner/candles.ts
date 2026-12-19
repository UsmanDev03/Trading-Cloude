import type { Candle } from "@/lib/smc/types";
import { candlesDeepRetry } from "@/lib/smc/binance";
import { CANDLE_MS, WINDOW } from "./step";

/** Latest closed 15m candles for a symbol (the still-forming candle is dropped). */
export async function fetchClosedCandles(symbol: string, now: number): Promise<Candle[]> {
  const pages = Math.ceil(WINDOW / 1000) + 0; // 2 pages of 1000
  const raw = await candlesDeepRetry(symbol, "15m", pages, 2);
  const closed = raw.filter((c) => c.t + CANDLE_MS <= now).slice(-WINDOW);
  if (!closed.length) throw new Error("no candles returned");
  const age = now - (closed[closed.length - 1].t + CANDLE_MS);
  if (age > 2 * CANDLE_MS) throw new Error(`stale data: last closed candle is ${Math.round(age / 60000)} min old`);
  return closed;
}
