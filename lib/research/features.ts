/* Per-signal features, computed from data that was closed at the signal candle only. */
import type { Prep, SmcTrade } from "@/lib/smc/types";
import { FEE_DEFAULT } from "@/lib/smc/engine";
import { adxS } from "./adx";
import { buildH4, type H4Context } from "./h4";

export type Session = "London" | "New York" | "none";
export type Struct = "agree" | "neutral" | "against";

export interface Features {
  dir: number;
  type: string;
  grade: string;
  score: number;
  session: Session;
  htf384: boolean; // price vs the app's own EMA-384 (4-day) trend, same test as the score component
  h4ema: boolean | null; // closed 4H bar vs 4H EMA-50 (null = not enough history)
  h4struct: Struct | null; // confirmed 4H swing structure (null = not enough history)
  adx15: number | null; // 15m ADX(14) at the signal candle
  adx4h: number | null; // 4H ADX(14) of the last closed 4H bar
  feeR: number; // round-trip fee (0.12%) expressed in R
  year: number;
}

export interface FeatureCtx { P: Prep; adx15: number[]; h4: H4Context }

export function buildFeatureCtx(P: Prep, step = 900000): FeatureCtx {
  const C = P.C;
  return { P, adx15: adxS(C.map((x) => x.h), C.map((x) => x.l), C.map((x) => x.c), 14), h4: buildH4(C, step) };
}

const num = (x: number | undefined) => (x === undefined || !Number.isFinite(x) ? null : x);
const MIN_H4_BARS = 60; // EMA-50 / ADX warm-up

export function featuresFor(ctx: FeatureCtx, st: SmcTrade): Features {
  const { P, h4 } = ctx;
  const c = P.C[st.i];
  const b = h4.barAt[st.i];
  const warm = b >= MIN_H4_BARS;
  const state = warm ? h4.state[b] : null;
  return {
    dir: st.dir,
    type: st.type,
    grade: st.grade,
    score: st.score,
    session: st.kz === "London" ? "London" : st.kz === "New York" ? "New York" : "none",
    htf384: st.dir < 0 ? c.c < P.ema[st.i] : c.c > P.ema[st.i],
    h4ema: warm ? (st.dir > 0 ? h4.bars[b].c > h4.ema50[b] : h4.bars[b].c < h4.ema50[b]) : null,
    h4struct: state === null ? null : state === "flat" ? "neutral" : (state === "up") === st.dir > 0 ? "agree" : "against",
    adx15: num(ctx.adx15[st.i]),
    adx4h: warm ? num(h4.adx[b]) : null,
    feeR: (FEE_DEFAULT * st.en) / st.sd / 100,
    year: new Date(c.t).getUTCFullYear(),
  };
}
