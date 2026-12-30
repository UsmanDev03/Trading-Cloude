import type { Candle } from "@/lib/smc/types";

/** Aggregate 15m candles into bars of barMs (UTC-aligned). Only COMPLETE bars are kept: a bucket missing any
    15m candle is dropped, so a bar never mixes in a data gap and never contains a still-forming candle. */
export function resampleCandles(C: Candle[], barMs: number, baseMs = 900000): Candle[] {
  const need = barMs / baseMs;
  const out: Candle[] = [];
  let cur: Candle | null = null;
  let count = 0, lastT = 0;
  const flush = () => {
    if (cur && count === need && lastT === cur.t + barMs - baseMs) out.push(cur);
  };
  for (const x of C) {
    const start = Math.floor(x.t / barMs) * barMs;
    if (!cur || cur.t !== start) {
      flush();
      cur = { t: start, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v };
      count = 1;
    } else {
      cur.h = Math.max(cur.h, x.h);
      cur.l = Math.min(cur.l, x.l);
      cur.c = x.c;
      cur.v += x.v;
      count++;
    }
    lastT = x.t;
  }
  flush();
  return out;
}
