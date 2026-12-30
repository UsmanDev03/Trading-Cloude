/* Simple long-only trend-following benchmark (spot: no shorting). Signals use only closed bars and fill at the
   NEXT bar's open; the initial stop is 2 x ATR(14), which also defines 1R so results compare with the SMC trades. */
import type { Candle } from "@/lib/smc/types";
import type { Scenario } from "../scenarios";

export interface TrendRule { id: string; label: string; barMs: number; kind: "donchian" | "ema" | "ensemble"; a: number; b: number; c?: number[]; rs?: boolean }
const DAY = 86400000, H4 = 4 * 3600000;
export const TREND_RULES: TrendRule[] = [
  { id: "T1D", label: "Daily Donchian 20/10 breakout, long-only", barMs: DAY, kind: "donchian", a: 20, b: 10 },
  { id: "T2D", label: "Daily EMA 20/100 cross, long-only", barMs: DAY, kind: "ema", a: 20, b: 100 },
  { id: "C01", label: "Daily Donchian 20/40 breakout", barMs: DAY, kind: "ensemble", a: 20, b: 10, c: [40] },
  { id: "C02", label: "Daily Donchian 20/40/60 breakout", barMs: DAY, kind: "ensemble", a: 20, b: 10, c: [40, 60] },
  { id: "C03", label: "Daily Donchian 20/10 + RS filter", barMs: DAY, kind: "donchian", a: 20, b: 10, rs: true },
  { id: "C04", label: "Daily Donchian 20/40/80 voting (2/3)", barMs: DAY, kind: "ensemble", a: 20, b: 10, c: [40, 80] },
];

export function atrWilder(B: Candle[], n = 14): number[] {
  const out = new Array<number>(B.length).fill(NaN);
  if (B.length <= n) return out;
  const tr = B.map((x, i) => (i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - B[i - 1].c), Math.abs(x.l - B[i - 1].c))));
  let a = 0;
  for (let i = 1; i <= n; i++) a += tr[i];
  a /= n;
  out[n] = a;
  for (let i = n + 1; i < B.length; i++) { a = (a * (n - 1) + tr[i]) / n; out[i] = a; }
  return out;
}
export function ema(v: number[], n: number): number[] {
  const k = 2 / (n + 1);
  const out = new Array<number>(v.length);
  out[0] = v[0];
  for (let i = 1; i < v.length; i++) out[i] = v[i] * k + out[i - 1] * (1 - k);
  return out;
}

export interface TrendTrade { t: number; exitT: number; r: number }
export interface TrendCosts { feePct: number; slipBps: number }
/** the 5 pre-registered cost scenarios; trend entries are market orders, so the 'through' fill rule does not apply */
export const costsOf = (sc: Scenario): TrendCosts => ({ feePct: sc.feePct, slipBps: sc.slipBps });

export function trendTrades(B: Candle[], rule: TrendRule, costs: TrendCosts): TrendTrade[] {
  const n = B.length;
  const out: TrendTrade[] = [];
  const atr = atrWilder(B);
  const closes = B.map((x) => x.c);
  const fast = rule.kind === "ema" ? ema(closes, rule.a) : [], slow = rule.kind === "ema" ? ema(closes, rule.b) : [];
  const warm = Math.max(rule.a, rule.b, 14, ...(rule.c || [])) + (rule.kind === "ema" ? rule.b : 0) + (rule.rs ? 60 : 0);
  let pos: { idx: number; entry: number; stop: number; risk: number } | null = null;

  const close = (exitIdx: number, price: number) => {
    const p = pos!;
    const eff = price * (1 - costs.slipBps / 1e4);
    const r = (eff - p.entry) / p.risk - ((costs.feePct / 100) * p.entry) / p.risk;
    out.push({ t: B[p.idx].t, exitT: B[exitIdx].t, r });
    pos = null;
  };

  const getHigh = (k: number, lookback: number) => {
    let hi = -Infinity;
    for (let j = k - lookback; j < k; j++) hi = Math.max(hi, B[j].h);
    return hi;
  };

  const entrySignal = (k: number) => {
    if (rule.kind === "donchian") {
      return B[k].c > getHigh(k, rule.a);
    }
    if (rule.kind === "ema") {
      return fast[k] > slow[k] && fast[k - 1] <= slow[k - 1];
    }
    if (rule.kind === "ensemble") {
      const lookbacks = [rule.a, ...(rule.c || [])];
      const hits = lookbacks.filter((lb) => B[k].c > getHigh(k, lb)).length;
      if (rule.id === "C04") return hits >= 2; // 2/3 voting
      return hits === lookbacks.length; // All must agree
    }
    return false;
  };

  const exitSignal = (k: number) => {
    if (rule.kind === "donchian" || rule.kind === "ensemble") {
      let lo = Infinity;
      for (let j = k - rule.b; j < k; j++) lo = Math.min(lo, B[j].l);
      return B[k].c < lo;
    }
    return fast[k] < slow[k];
  };

  const rsFilter = (k: number) => {
    if (!rule.rs) return true;
    // Simple absolute momentum as RS proxy since we are per-coin here
    // In a real cross-sectional, we would compare to other coins
    const ret60 = B[k].c / B[k - 60].c - 1;
    return ret60 > 0;
  };

  for (let k = 0; k < n; k++) {
    if (pos && k >= pos.idx) {
      if (B[k].l <= pos.stop) close(k, Math.min(pos.stop, B[k].o)); // stop first, gap-aware
      else if (exitSignal(k)) { if (k + 1 < n) close(k + 1, B[k + 1].o); else { pos = null; } }
    }
    if (!pos && k >= warm && k + 1 < n && Number.isFinite(atr[k]) && atr[k] > 0 && entrySignal(k) && rsFilter(k)) {
      const entry = B[k + 1].o, risk = 2 * atr[k];
      pos = { idx: k + 1, entry, stop: entry - risk, risk };
    }
  }
  return out;
}

export interface BuyHold { first: number; last: number; returnPct: number; maxDDPct: number }
export function buyAndHold(B: Candle[]): BuyHold | null {
  if (B.length < 2) return null;
  let pk = B[0].c, dd = 0;
  B.forEach((x) => { pk = Math.max(pk, x.c); dd = Math.max(dd, (pk - x.c) / pk); });
  return { first: B[0].t, last: B[B.length - 1].t, returnPct: (B[B.length - 1].c / B[0].c - 1) * 100, maxDDPct: dd * 100 };
}
