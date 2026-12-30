/* 4-hour view built from the 15m candles. A 4H bar is only "known" once its last 15m candle has closed,
   so a 15m signal never sees a 4H bar that is still forming (the classic look-ahead leak). */
import type { Candle } from "@/lib/smc/types";
import { emaS } from "@/lib/smc/engine";
import { adxS } from "./adx";

export const H4 = 4 * 3600000;
const STEP = 900000;

export interface H4Bar { start: number; end: number; o: number; h: number; l: number; c: number }
export type H4State = "up" | "down" | "flat";

export function resample4h(C: Candle[], step = STEP): H4Bar[] {
  const bars: H4Bar[] = [];
  let cur: H4Bar | null = null;
  for (const x of C) {
    const start = Math.floor(x.t / H4) * H4;
    if (!cur || cur.start !== start) {
      if (cur) bars.push(cur);
      cur = { start, end: start + H4, o: x.o, h: x.h, l: x.l, c: x.c };
    } else {
      cur.h = Math.max(cur.h, x.h);
      cur.l = Math.min(cur.l, x.l);
      cur.c = x.c;
    }
  }
  // the last bucket only counts if the data really reaches its end
  if (cur && C.length && C[C.length - 1].t + step >= cur.end) bars.push(cur);
  return bars;
}

/** index (into bars) of the newest 4H bar fully closed at the close of each 15m candle; -1 if none yet */
export function closedBarIndex(C: Candle[], bars: H4Bar[], step = STEP): Int32Array {
  const out = new Int32Array(C.length);
  let b = -1;
  for (let i = 0; i < C.length; i++) {
    const known = C[i].t + step;
    while (b + 1 < bars.length && bars[b + 1].end <= known) b++;
    out[i] = b;
  }
  return out;
}

/** Trend state per bar from confirmed swing pivots (2 bars each side, confirmed 2 bars later). */
export function structureStates(bars: H4Bar[]): H4State[] {
  const st: H4State[] = new Array(bars.length).fill("flat");
  const ph: number[] = [], pl: number[] = [];
  for (let b = 0; b < bars.length; b++) {
    const j = b - 2;
    if (j >= 2) {
      if (bars[j].h > bars[j - 1].h && bars[j].h > bars[j - 2].h && bars[j].h > bars[j + 1].h && bars[j].h > bars[j + 2].h) ph.push(bars[j].h);
      if (bars[j].l < bars[j - 1].l && bars[j].l < bars[j - 2].l && bars[j].l < bars[j + 1].l && bars[j].l < bars[j + 2].l) pl.push(bars[j].l);
    }
    if (ph.length >= 2 && pl.length >= 2) {
      const hh = ph[ph.length - 1] > ph[ph.length - 2], hl = pl[pl.length - 1] > pl[pl.length - 2];
      const lh = ph[ph.length - 1] < ph[ph.length - 2], ll = pl[pl.length - 1] < pl[pl.length - 2];
      st[b] = hh && hl ? "up" : lh && ll ? "down" : "flat";
    }
  }
  return st;
}

export interface H4Context { bars: H4Bar[]; barAt: Int32Array; ema50: number[]; adx: number[]; state: H4State[] }

export function buildH4(C: Candle[], step = STEP): H4Context {
  const bars = resample4h(C, step);
  return {
    bars,
    barAt: closedBarIndex(C, bars, step),
    ema50: emaS(bars.map((b) => b.c), 50),
    adx: adxS(bars.map((b) => b.h), bars.map((b) => b.l), bars.map((b) => b.c), 14),
    state: structureStates(bars),
  };
}
