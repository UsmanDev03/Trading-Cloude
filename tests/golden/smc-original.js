/* Golden reference: VERBATIM copy of the SMC engine from the original HTML tool.
   Used only in tests to prove the TypeScript port behaves identically. */

var CURFEE = 0.12,
  MAXFEER = 0.3;

function fmt(v) {
  var a = Math.abs(v);
  return a >= 100 ? v.toFixed(2) : a >= 1 ? v.toFixed(4) : v.toFixed(6);
}

function emaS(a, p) {
  var k = 2 / (p + 1),
    e = a[0],
    o = [e];
  for (var i = 1; i < a.length; i++) {
    e = a[i] * k + e * (1 - k);
    o.push(e);
  }
  return o;
}

function rsiS(c, p) {
  var o = new Array(c.length).fill(50),
    g = 0,
    l = 0,
    i,
    d;
  for (i = 1; i <= p; i++) {
    d = c[i] - c[i - 1];
    if (d > 0) g += d;
    else l -= d;
  }
  g /= p;
  l /= p;
  o[p] = l ? 100 - 100 / (1 + g / l) : 100;
  for (i = p + 1; i < c.length; i++) {
    d = c[i] - c[i - 1];
    g = (g * (p - 1) + (d > 0 ? d : 0)) / p;
    l = (l * (p - 1) + (d < 0 ? -d : 0)) / p;
    o[i] = l ? 100 - 100 / (1 + g / l) : 100;
  }
  return o;
}

function atrS(C, p) {
  var o = new Array(C.length).fill(0),
    a = 0,
    i,
    t;
  for (i = 1; i < C.length; i++) {
    t = Math.max(
      C[i].h - C[i].l,
      Math.abs(C[i].h - C[i - 1].c),
      Math.abs(C[i].l - C[i - 1].c),
    );
    if (i <= p) {
      a += t;
      if (i === p) {
        a /= p;
        o[i] = a;
      }
    } else {
      a = (a * (p - 1) + t) / p;
      o[i] = a;
    }
  }
  return o;
}

function dayOf(t) {
  return Math.floor(t / 86400000);
}

function weekOf(t) {
  return Math.floor((Math.floor(t / 86400000) - 4) / 7);
}

function mxH(C, a, b) {
  var m = -Infinity;
  for (var i = a; i <= b; i++) if (C[i].h > m) m = C[i].h;
  return m;
}

function mnL(C, a, b) {
  var m = Infinity;
  for (var i = a; i <= b; i++) if (C[i].l < m) m = C[i].l;
  return m;
}

function smcPrep(C) {
  var n = C.length,
    dm = {},
    wm = {},
    i,
    c,
    d,
    w,
    K = 5;
  for (i = 0; i < n; i++) {
    c = C[i];
    var dt = new Date(c.t);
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
  var ph = [],
    pl = [],
    j,
    a,
    b;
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
    C: C,
    dm: dm,
    wm: wm,
    ph: ph,
    pl: pl,
    K: K,
    atr: atrS(C, 14),
    ema: emaS(
      C.map(function (x) {
        return x.c;
      }),
      384,
    ),
    rsi: rsiS(
      C.map(function (x) {
        return x.c;
      }),
      14,
    ),
  };
}

function smcLv(P, s, side) {
  var C = P.C,
    c = C[s],
    d = P.dm[c.d],
    pd = P.dm[c.d - 1],
    pw = P.wm[c.w - 1],
    w = P.wm[c.w],
    o = [],
    hi = side > 0,
    arr = hi ? P.ph : P.pl,
    cnt = 0,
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

function smcSweep(P, s, dir) {
  var C = P.C,
    c = C[s],
    L = smcLv(P, s, -dir),
    best = null,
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

function smcGrade(s) {
  return s >= 8 ? "A+" : s >= 6 ? "A" : "B";
}

function smcBuild(P, i, s, dir, lv, ref) {
  var C = P.C,
    c = C[i],
    at = P.atr[i],
    d = P.dm[c.d],
    k,
    en = null,
    type = "",
    fvg = null,
    mb = 0;
  for (k = s; k <= i; k++) mb = Math.max(mb, Math.abs(C[k].c - C[k].o));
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
    var ob = -1,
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
  if (dir < 0 ? en <= c.c : en >= c.c) return null;
  if (dir < 0 ? en <= d.o : en >= d.o) return null;
  var sl = dir < 0 ? C[s].h + 0.1 * at : C[s].l - 0.1 * at,
    sd = Math.abs(sl - en);
  if (sd < 0.25 * at || sd > 4 * at) return null;
  if ((CURFEE * en) / sd / 100 > MAXFEER) return null;
  var T = smcLv(P, i, dir).filter(function (v) {
    if (dir < 0 ? v.p >= en : v.p <= en) return false;
    return dir < 0
      ? v.f > i || mnL(C, v.f, i) >= v.p
      : v.f > i || mxH(C, v.f, i) <= v.p;
  });
  T.sort(function (a, b) {
    return Math.abs(en - a.p) - Math.abs(en - b.p);
  });
  var tg = null,
    tp = 0,
    R = 0;
  for (k = 0; k < T.length; k++) {
    var tpp = dir < 0 ? T[k].p + 0.05 * at : T[k].p - 0.05 * at,
      rr = Math.abs(en - tpp) / sd;
    if (rr >= 2) {
      tg = T[k];
      tp = tpp;
      R = rr;
      break;
    }
  }
  if (!tg) return null;
  var hr = C[s].hr,
    kz =
      hr >= 7 && hr < 11
        ? "London"
        : hr >= 12 && hr < 16
          ? "New York"
          : "",
    htf = dir < 0 ? c.c < P.ema[i] : c.c > P.ema[i];
  var rs = P.rsi,
    wmx = dir < 0 ? -Infinity : Infinity,
    k2,
    va = 0,
    nv = 0;
  for (k2 = Math.max(0, s - 40); k2 <= s - 6; k2++)
    wmx = dir < 0 ? Math.max(wmx, rs[k2]) : Math.min(wmx, rs[k2]);
  var dv = isFinite(wmx) && (dir < 0 ? rs[s] < wmx - 3 : rs[s] > wmx + 3);
  for (k2 = Math.max(0, s - 20); k2 < s; k2++) {
    va += C[k2].v;
    nv++;
  }
  va = nv ? va / nv : 0;
  var hv = va > 0 && C[s].v >= 1.5 * va,
    wd = new Date(C[s].t).getUTCDay(),
    mt = wd === 1 || wd === 2;
  var score =
      lv.w +
      (kz ? 1 : 0) +
      (fvg ? 1 : 0) +
      (mb >= 1.2 * at ? 1 : 0) +
      (htf ? 1 : 0) +
      (dv ? 1 : 0) +
      (hv ? 1 : 0) +
      (mt ? 1 : 0),
    sw = dir < 0;
  var why = [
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
        fmt(fvg.bot) +
        " to " +
        fmt(fvg.top) +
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
      ? "The sweep happened in the " +
        kz +
        " session (high activity time)."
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

function smcDetect(P, i) {
  var C = P.C,
    c = C[i],
    at = P.atr[i];
  if (!at) return null;
  var res = null,
    dir,
    s,
    k,
    lv,
    ref,
    bad,
    st;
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
      st = smcBuild(P, i, s, dir, lv, ref);
      if (st && (!res || st.score > res.score)) res = st;
    }
  }
  return res;
}

function smcSim(P, st, feeP) {
  var C = P.C,
    n = C.length,
    d = st.dir,
    W = 20,
    Hd = 96,
    k,
    f = -1,
    x,
    fee;
  for (k = st.i + 1; k < n && k <= st.i + W; k++) {
    x = C[k];
    if (d > 0 ? x.l <= st.en : x.h >= st.en) {
      f = k;
      break;
    }
    if (
      d > 0 ? x.h >= st.tp || x.l <= st.sl : x.l <= st.tp || x.h >= st.sl
    ) {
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
      st.r = (d * (x.c - st.en)) / st.sd - fee;
      st.xi = k;
      return st;
    }
  }
  st.res = "open";
  st.r = (d * (C[n - 1].c - st.en)) / st.sd - fee;
  st.xi = n - 1;
  return st;
}

function smcBacktest(P, feeP) {
  CURFEE = feeP;
  var T = [],
    i = 400,
    n = P.C.length,
    st;
  while (i < n) {
    st = smcDetect(P, i);
    if (!st) {
      i++;
      continue;
    }
    smcSim(P, st, feeP);
    T.push(st);
    if (st.res === "pending" || st.res === "open") break;
    i = st.res === "cancel" ? i + 1 : st.xi + 1;
  }
  return T;
}

function smcWatch(P) {
  var C = P.C,
    i = C.length - 1,
    px = C[i].c,
    o = [];
  [1, -1].forEach(function (sd) {
    smcLv(P, i, sd).forEach(function (v) {
      var un =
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

function stats(a) {
  var n = a.length;
  if (!n) return { n: 0, win: 0, exp: 0, tot: 0, dd: 0 };
  var w = 0,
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

function isCl(x) {
  return x.res === "win" || x.res === "loss" || x.res === "timeout";
}

module.exports = {
  fmt: fmt,
  emaS: emaS,
  rsiS: rsiS,
  atrS: atrS,
  dayOf: dayOf,
  weekOf: weekOf,
  mxH: mxH,
  mnL: mnL,
  smcPrep: smcPrep,
  smcLv: smcLv,
  smcSweep: smcSweep,
  smcGrade: smcGrade,
  smcBuild: smcBuild,
  smcDetect: smcDetect,
  smcSim: smcSim,
  smcBacktest: smcBacktest,
  smcWatch: smcWatch,
  stats: stats,
  isCl: isCl,
};
