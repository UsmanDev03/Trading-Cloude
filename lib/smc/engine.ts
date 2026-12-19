import type { Candle, Prep, PrepCandle, SmcTrade, StatGroup, LiquidityLevel } from "./types";
import { atrS, emaS, rsiS } from "./indicators";
export { atrS, emaS, rsiS };

export const FEE_DEFAULT = 0.12;
export const MAX_FEE_R_DEFAULT = 0.3;

export function dayOf(t: number): number {
  return Math.floor(t / 86400000);
}

export function weekOf(t: number): number {
  return Math.floor((Math.floor(t / 86400000) - 4) / 7);
}

export function mxH(
  C: { h: number }[],
  a: number,
  b: number,
): number {
  let m = -Infinity;
  for (let i = a; i <= b; i++) if (C[i].h > m) m = C[i].h;
  return m;
}

export function mnL(
  C: { l: number }[],
  a: number,
  b: number,
): number {
  let m = Infinity;
  for (let i = a; i <= b; i++) if (C[i].l < m) m = C[i].l;
  return m;
}

export function smcPrep(C: Candle[]): Prep {
  const n = C.length;
  const dm: Record<number, { o: number; h: number; l: number; ah: number; al: number; first: number }> = {};
  const wm: Record<number, { h: number; l: number; first: number }> = {};
  let i, c, d, w;
  const K = 5;
  for (i = 0; i < n; i++) {
    c = C[i] as PrepCandle;
    const dt = new Date(c.t);
    c.d = dayOf(c.t);
    c.w = weekOf(c.t);
    c.hr = dt.getUTCHours() + dt.getUTCMinutes() / 60;
    d =
      dm[c.d] ||
      (dm[c.d] = {
        o: c.o,
        h: -Infinity,
        l: Infinity,
        ah: -Infinity,
        al: Infinity,
        first: i,
      });
    d.h = Math.max(d.h, c.h);
    d.l = Math.min(d.l, c.l);
    if (c.hr < 7) {
      d.ah = Math.max(d.ah, c.h);
      d.al = Math.min(d.al, c.l);
    }
    w = wm[c.w] || (wm[c.w] = { h: -Infinity, l: Infinity, first: i });
    w.h = Math.max(w.h, c.h);
    w.l = Math.min(w.l, c.l);
  }
  const ph: number[] = [];
  const pl: number[] = [];
  let j, a, b;
  for (i = K; i < n - K; i++) {
    a = true;
    b = true;
    for (j = i - K; j <= i + K; j++) {
      if (j === i) continue;
      if (C[j].h >= C[i].h) a = false;
      if (C[j].l <= C[i].l) b = false;
    }
    if (a) ph.push(i);
    if (b) pl.push(i);
  }
  return {
    C: C as PrepCandle[],
    dm,
    wm,
    ph,
    pl,
    K,
    atr: atrS(C, 14),
    ema: emaS(
      C.map((x) => x.c),
      384,
    ),
    rsi: rsiS(
      C.map((x) => x.c),
      14,
    ),
  };
}

/* side +1 = highs, -1 = lows. Returns liquidity levels known at candle s */
export function smcLv(P: Prep, s: number, side: number): LiquidityLevel[] {
  const C = P.C,
    c = C[s],
    d = P.dm[c.d],
    pd = P.dm[c.d - 1],
    pw = P.wm[c.w - 1],
    w = P.wm[c.w],
    o: LiquidityLevel[] = [],
    hi = side > 0,
    arr = hi ? P.ph : P.pl;
  let cnt = 0,
    j,
    i;
  if (c.hr >= 7 && isFinite(hi ? d.ah : d.al))
    o.push({
      n: hi ? "Asia High" : "Asia Low",
      p: hi ? d.ah : d.al,
      w: 2,
      f: d.first,
    });
  if (pd)
    o.push({
      n: hi ? "PDH (previous day high)" : "PDL (previous day low)",
      p: hi ? pd.h : pd.l,
      w: 3,
      f: d.first,
    });
  if (pw)
    o.push({
      n: hi ? "PWH (previous week high)" : "PWL (previous week low)",
      p: hi ? pw.h : pw.l,
      w: 3,
      f: w.first,
    });
  for (j = arr.length - 1; j >= 0 && cnt < 6; j--) {
    i = arr[j];
    if (i + P.K >= s) continue;
    if (i < s - 200) break;
    o.push({
      n: "15m swing " + (hi ? "high" : "low"),
      p: hi ? C[i].h : C[i].l,
      w: 1,
      f: i + 1,
    });
    cnt++;
  }
  return o;
}

export function smcSweep(
  P: Prep,
  s: number,
  dir: number,
): LiquidityLevel | null {
  const C = P.C,
    c = C[s],
    L = smcLv(P, s, -dir);
  let best: LiquidityLevel | null = null,
    k,
    v,
    ok;
  for (k = 0; k < L.length; k++) {
    v = L[k];
    if (dir < 0)
      ok =
        c.h > v.p &&
        c.c < v.p &&
        (v.f > s - 1 || mxH(C, v.f, s - 1) <= v.p);
    else
      ok =
        c.l < v.p &&
        c.c > v.p &&
        (v.f > s - 1 || mnL(C, v.f, s - 1) >= v.p);
    if (ok && (!best || v.w > best.w)) best = v;
  }
  return best;
}

export function smcGrade(s: number): string {
  return s >= 8 ? "A+" : s >= 6 ? "A" : "B";
}

export function smcBuild(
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
    at = P.atr[i],
    d = P.dm[c.d];
  let k,
    en: number | null = null,
    type = "",
    fvg: { top: number; bot: number } | null = null,
    mb = 0;
  for (k = s; k <= i; k++)
    mb = Math.max(mb, Math.abs((C[k] as { c: number; o: number }).c - (C[k] as { c: number; o: number }).o));
  if (mb < 0.6 * at) return null;
  for (k = i; k >= s + 1 && k >= 2; k--) {
    if (
      dir < 0 &&
      C[k].h < C[k - 2].l &&
      C[k - 2].l - C[k].h >= 0.1 * at
    ) {
      fvg = { top: C[k - 2].l, bot: C[k].h };
      break;
    }
    if (
      dir > 0 &&
      C[k].l > C[k - 2].h &&
      C[k].l - C[k - 2].h >= 0.1 * at
    ) {
      fvg = { top: C[k].l, bot: C[k - 2].h };
      break;
    }
  }
  if (fvg) {
    en = (fvg.top + fvg.bot) / 2;
    type = "FVG";
  } else {
    let ob = -1,
      up;
    for (k = Math.max(0, s - 2); k < i; k++) {
      up = C[k].c > C[k].o;
      if (dir < 0 && up && (ob < 0 || C[k].h > C[ob].h)) ob = k;
      if (dir > 0 && !up && (ob < 0 || C[k].l < C[ob].l)) ob = k;
    }
    if (ob >= 0) {
      en = (C[ob].o + C[ob].c) / 2;
      type = "OB";
    }
  }
  if (en === null) return null;
  const enV: number = en;
  if (dir < 0 ? en <= c.c : en >= c.c) return null;
  if (dir < 0 ? en <= d.o : en >= d.o) return null;
  const sl = dir < 0 ? C[s].h + 0.1 * at : C[s].l - 0.1 * at,
    sd = Math.abs(sl - en);
  if (sd < 0.25 * at || sd > 4 * at) return null;
  if ((feeP * en) / sd / 100 > maxFeeR) return null;
  const T = smcLv(P, i, dir).filter(function (v) {
    if (dir < 0 ? v.p >= enV : v.p <= enV) return false;
    return dir < 0
      ? v.f > i || mnL(C, v.f, i) >= v.p
      : v.f > i || mxH(C, v.f, i) <= v.p;
  });
  T.sort(function (a, b) {
    return Math.abs(enV - a.p) - Math.abs(enV - b.p);
  });
  let tg: LiquidityLevel | null = null,
    tp = 0,
    R = 0;
  for (k = 0; k < T.length; k++) {
    const tpp = dir < 0 ? T[k].p + 0.05 * at : T[k].p - 0.05 * at,
      rr = Math.abs(en - tpp) / sd;
    if (rr >= 2) {
      tg = T[k];
      tp = tpp;
      R = rr;
      break;
    }
  }
  if (!tg) return null;
  const hr = C[s].hr,
    kz = hr >= 7 && hr < 11 ? "London" : hr >= 12 && hr < 16 ? "New York" : "",
    htf = dir < 0 ? c.c < P.ema[i] : c.c > P.ema[i];
  const rs = P.rsi;
  let wmx = dir < 0 ? -Infinity : Infinity,
    k2,
    va = 0,
    nv = 0;
  for (k2 = Math.max(0, s - 40); k2 <= s - 6; k2++)
    wmx = dir < 0 ? Math.max(wmx, rs[k2]) : Math.min(wmx, rs[k2]);
  const dv = isFinite(wmx) && (dir < 0 ? rs[s] < wmx - 3 : rs[s] > wmx + 3);
  for (k2 = Math.max(0, s - 20); k2 < s; k2++) {
    va += C[k2].v;
    nv++;
  }
  va = nv ? va / nv : 0;
  const hv = va > 0 && C[s].v >= 1.5 * va,
    wd = new Date(C[s].t).getUTCDay(),
    mt = wd === 1 || wd === 2;
  const score =
    lv.w +
    (kz ? 1 : 0) +
    (fvg ? 1 : 0) +
    (mb >= 1.2 * at ? 1 : 0) +
    (htf ? 1 : 0) +
    (dv ? 1 : 0) +
    (hv ? 1 : 0) +
    (mt ? 1 : 0),
    sw = dir < 0;
  const why = [
    "Liquidity grab: price wicked " +
      (sw ? "above " : "below ") +
      lv.n +
      " (" +
      fmt(lv.p) +
      ") and closed back " +
      (sw ? "below" : "above") +
      " it. The stops sitting there were taken, so a reversal is likely.",
    "Structure shift: a candle closed " +
      (sw ? "below " : "above ") +
      fmt(ref) +
      " (the last " +
      (sw ? "low" : "high") +
      " before the sweep) with a strong body of " +
      (mb / at).toFixed(1) +
      " ATR.",
    type === "FVG"
      ? "Entry is the middle of the fair value gap (" +
        fmt(fvg!.bot) +
        " to " +
        fmt(fvg!.top) +
        "). Price usually comes back to fill the gap before moving on."
      : "No gap formed, so entry is the middle of the last order block candle.",
    sw
      ? "Premium: entry is above the daily open (" +
        fmt(d.o) +
        "), a better area to sell."
      : "Discount: entry is below the daily open (" +
        fmt(d.o) +
        "), a better area to buy.",
    kz
      ? "The sweep happened in the " + kz + " session (high activity time)."
      : "The sweep happened outside London/New York hours, so it is weaker.",
    htf
      ? "Bigger trend agrees: price is " +
        (sw ? "below" : "above") +
        " its 4-day average."
      : "Warning: this trade is against the 4-day trend, so it is riskier.",
    "Stop goes just " +
      (sw ? "above" : "below") +
      " the sweep (" +
      fmt(sl) +
      "). Target is " +
      tg.n +
      " at " +
      fmt(tp) +
      ", which is " +
      R.toFixed(1) +
      "R away.",
  ];
  if (dv)
    why.splice(
      why.length - 1,
      0,
      "RSI divergence: price made a new " +
        (sw ? "high" : "low") +
        " but RSI did not follow (" +
        rs[s].toFixed(0) +
        " vs " +
        wmx.toFixed(0) +
        " earlier), so the push was weak.",
    );
  if (hv)
    why.splice(
      why.length - 1,
      0,
      "High volume on the sweep candle (" +
        (C[s].v / va).toFixed(1) +
        "x average): many stops were triggered at once.",
    );
  if (mt)
    why.splice(
      why.length - 1,
      0,
      "The sweep happened on " +
        ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][wd] +
        ". The book says Monday and Tuesday are the usual manipulation days of the week.",
    );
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
    type: type,
    tg: tg.n,
    kz: kz,
    score: score,
    grade: smcGrade(score),
    why: why,
  };
}

export function smcDetect(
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
      bad = false;
      for (k = s + 1; k <= i; k++) {
        if (dir < 0 ? C[k].h > C[s].h : C[k].l < C[s].l) {
          bad = true;
          break;
        }
        if (k < i && (dir < 0 ? C[k].c < ref : C[k].c > ref)) {
          bad = true;
          break;
        }
      }
      if (bad) continue;
      if (dir < 0 ? !(c.c < ref) : !(c.c > ref)) continue;
      st = smcBuild(P, i, s, dir, lv, ref, feeP, maxFeeR);
      if (st && (!res || st.score > res.score)) res = st;
    }
  }
  return res;
}

export function smcSim(P: Prep, st: SmcTrade, feeP: number): SmcTrade {
  const C = P.C,
    n = C.length,
    d = st.dir,
    W = 20,
    Hd = 96;
  let f = -1,
    k,
    x,
    fee;
  for (k = st.i + 1; k < n && k <= st.i + W; k++) {
    x = C[k];
    if (d > 0 ? x.l <= st.en : x.h >= st.en) {
      f = k;
      break;
    }
    if (d > 0 ? x.h >= st.tp || x.l <= st.sl : x.l <= st.tp || x.h >= st.sl) {
      st.res = "cancel";
      st.xi = k;
      return st;
    }
  }
  if (f < 0) {
    if (st.i + W >= n) {
      st.res = "pending";
      st.xi = n - 1;
    } else {
      st.res = "cancel";
      st.xi = st.i + W;
    }
    return st;
  }
  fee = ((feeP / 100) * st.en) / st.sd;
  st.fee = fee;
  for (k = f; k < n; k++) {
    x = C[k];
    if (d > 0 ? x.l <= st.sl : x.h >= st.sl) {
      st.res = "loss";
      st.r = -1 - fee;
      st.xi = k;
      return st;
    }
    if (k > f && (d > 0 ? x.h >= st.tp : x.l <= st.tp)) {
      st.res = "win";
      st.r = st.rr - fee;
      st.xi = k;
      return st;
    }
    if (k - f >= Hd) {
      st.res = "timeout";
      st.r = ((d * (x.c - st.en)) / st.sd) - fee;
      st.xi = k;
      return st;
    }
  }
  st.res = "open";
  st.r = ((d * (C[n - 1].c - st.en)) / st.sd) - fee;
  st.xi = n - 1;
  return st;
}

export function smcBacktest(P: Prep, feeP: number, maxFeeR: number): SmcTrade[] {
  const T: SmcTrade[] = [];
  let i = 400;
  const n = P.C.length;
  let st: SmcTrade | null;
  while (i < n) {
    st = smcDetect(P, i, feeP, maxFeeR);
    if (!st) {
      i++;
      continue;
    }
    smcSim(P, st, feeP);
    T.push(st);
    if (st.res === "pending" || st.res === "open") break;
    i = st.res === "cancel" ? i + 1 : st.xi! + 1;
  }
  return T;
}

export function smcWatch(
  P: Prep,
): { n: string; p: number; w: number; d: number }[] {
  const C = P.C,
    i = C.length - 1,
    px = C[i].c,
    o: { n: string; p: number; w: number; d: number }[] = [];
  [1, -1].forEach(function (sd) {
    smcLv(P, i, sd).forEach(function (v) {
      const un =
        sd > 0
          ? v.f > i || mxH(C, v.f, i) <= v.p
          : v.f > i || mnL(C, v.f, i) >= v.p;
      if (un && (sd > 0 ? v.p > px : v.p < px))
        o.push({ n: v.n, p: v.p, w: v.w, d: ((v.p - px) / px) * 100 });
    });
  });
  o.sort(function (a, b) {
    return Math.abs(a.d) - Math.abs(b.d);
  });
  return o.slice(0, 8);
}

export function stats(a: { r: number }[]): StatGroup {
  const n = a.length;
  if (!n) return { n: 0, win: 0, exp: 0, tot: 0, dd: 0 };
  let w = 0,
    sum = 0,
    eq = 0,
    pk = 0,
    dd = 0;
  a.forEach(function (x) {
    if (x.r > 0) w++;
    sum += x.r;
    eq += x.r;
    pk = Math.max(pk, eq);
    dd = Math.max(dd, pk - eq);
  });
  return { n: n, win: (w / n) * 100, exp: sum / n, tot: sum, dd: dd };
}

export function fmt(v: number): string {
  const a = Math.abs(v);
  return a >= 100 ? v.toFixed(2) : a >= 1 ? v.toFixed(4) : v.toFixed(6);
}

export function isClosed(t: SmcTrade): boolean {
  return t.res === "win" || t.res === "loss" || t.res === "timeout";
}
