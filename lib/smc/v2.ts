/* SMC V2 Engine with market entry, fixed 1.5R target, and tight stop */
import { smcPrep, smcDetect, smcSim, smcBacktest, smcWatch, stats, fmt, isClosed, dayOf, weekOf, smcSweep, mnL, mxH } from "./engine";
import type { Prep, SmcTrade, LiquidityLevel } from "./types";
import { atrS, emaS, rsiS } from "./indicators";

export { smcPrep, smcWatch, stats, fmt, isClosed, dayOf, weekOf, smcSim };

export function smcBuildV2(
  P: Prep,
  i: number,
  s: number,
  dir: number,
  lv: LiquidityLevel,
  ref: number,
  feeP: number,
  maxFeeR: number,
): SmcTrade | null {
  const C = P.C,
    c = C[i],
    at = P.atr[i];
  if (!at) return null;

  // Market entry at close of confirmation candle i
  const en = c.c;
  // Stop: sweep candle high/low + 0.15 * ATR
  const sl = dir < 0 ? C[s].h + 0.15 * at : C[s].l - 0.15 * at;
  const sd = Math.abs(sl - en);
  if (sd < 0.1 * at || sd > 4 * at) return null;
  if ((feeP * en) / sd / 100 > maxFeeR) return null;

  // Fixed 1.5R target
  const R = 1.5;
  const tp = dir < 0 ? en - R * sd : en + R * sd;

  const hr = c.hr,
    kz = hr >= 7 && hr < 11 ? "London" : hr >= 12 && hr < 16 ? "New York" : "",
    htf = dir < 0 ? c.c < P.ema[i] : c.c > P.ema[i];
  const score = lv.w + (kz ? 1 : 0) + (htf ? 1 : 0);

  return {
    i: i,
    s: s,
    t: c.t,
    dir: dir,
    en: en,
    sl: sl,
    tp: tp,
    sd: sd,
    rr: R,
    lv: lv.n,
    lp: lv.p,
    type: "MARKET",
    tg: "Fixed 1.5R",
    kz: kz,
    score: score,
    grade: score >= 6 ? "A" : "B",
    why: ["Market entry at close", "Tight stop", "Fixed 1.5R target"],
  };
}

export function smcDetectV2(
  P: Prep,
  i: number,
  feeP: number,
  maxFeeR: number,
): SmcTrade | null {
  const C = P.C,
    c = C[i],
    at = P.atr[i];
  if (!at) return null;
  let res: SmcTrade | null = null,
    dir: number,
    s: number,
    k: number,
    lv: LiquidityLevel | null,
    ref: number,
    bad: boolean,
    st: SmcTrade | null;
  for (dir = -1; dir <= 1; dir += 2) {
    for (s = i - 1; s >= i - 12; s--) {
      if (s < 10) break;
      lv = smcSweep(P, s, dir);
      if (!lv) continue;
      ref = dir < 0 ? mnL(C, s - 10, s - 1) : mxH(C, s - 10, s - 1);

      // Market structure shift check: price close > ref
      if (dir < 0 ? !(c.c < ref) : !(c.c > ref)) continue;

      st = smcBuildV2(P, i, s, dir, lv, ref, feeP, maxFeeR);
      if (st && (!res || st.score > res.score)) res = st;
    }
  }
  return res;
}
