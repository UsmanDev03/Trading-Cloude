/* (a) Where does the loss come from? net R = gross R - fee R, split by coin tier, coin and year. */
import type { RTrade } from "../job";
import { tradeStats } from "../stats";

export interface BreakRow {
  key: string; n: number; winRate: number; avgWinR: number; avgLossR: number; netR: number; feeR: number; grossR: number;
  stopPct: number; breakEvenWinRate: number; extra: Record<string, number | null>;
}

const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);

/** base-scenario trades carry r = gross - feeR (0.12%), so gross = r + feeR exactly. Other scenarios are matched by group key. */
export function breakdown(base: RTrade[], keyOf: (t: RTrade) => string, others: Record<string, RTrade[]> = {}): BreakRow[] {
  const groups = new Map<string, RTrade[]>();
  base.forEach((t) => (groups.get(keyOf(t)) ?? groups.set(keyOf(t), []).get(keyOf(t))!).push(t));
  const otherAvg: Record<string, Map<string, number[]>> = {};
  Object.keys(others).forEach((id) => {
    const m = new Map<string, number[]>();
    others[id].forEach((t) => (m.get(keyOf(t)) ?? m.set(keyOf(t), []).get(keyOf(t))!).push(t.r));
    otherAvg[id] = m;
  });
  const rows: BreakRow[] = [];
  groups.forEach((list, key) => {
    const s = tradeStats(list.map((t) => t.r));
    const wins = list.filter((t) => t.r > 0), losses = list.filter((t) => t.r <= 0);
    const feeR = avg(list.map((t) => t.f.feeR));
    const avgWin = avg(wins.map((t) => t.r)), avgLoss = avg(losses.map((t) => -t.r));
    const sds = list.map((t) => (t.f.feeR > 0 ? 0.12 / t.f.feeR : 0)).sort((a, b) => a - b); // stop distance in % of price
    const extra: Record<string, number | null> = {};
    Object.keys(otherAvg).forEach((id) => { const a = otherAvg[id].get(key); extra[id] = a && a.length ? avg(a) : null; });
    rows.push({
      key, n: s.n, winRate: s.winRate, avgWinR: avgWin, avgLossR: avgLoss, netR: s.avgR, feeR, grossR: s.avgR + feeR,
      stopPct: sds.length ? sds[Math.floor(sds.length / 2)] : 0,
      breakEvenWinRate: avgWin + avgLoss > 0 ? (100 * avgLoss) / (avgWin + avgLoss) : 0, extra,
    });
  });
  return rows.sort((a, b) => b.n - a.n);
}

export const byTier = (t: RTrade) => t.tier;
export const bySymbol = (t: RTrade) => t.symbol;
export const byYear = (t: RTrade) => String(new Date(t.exitT).getUTCFullYear());
export const byDir = (t: RTrade) => (t.f.dir > 0 ? "LONG" : "SHORT");
export const all = () => "ALL";
