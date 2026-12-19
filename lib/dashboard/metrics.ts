import { stats } from "@/lib/smc/engine";
import type { StatGroup } from "@/lib/smc/types";
import type { DashSignal } from "./types";

export type Range = "7d" | "30d" | "90d" | "all";
export const RANGES: { key: Range; label: string }[] = [
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "90d", label: "90 days" },
  { key: "all", label: "All time" },
];
const DAY = 86400000;
const WINDOW_BARS = 20; // entry window used by the engine (smcSim)
const CANDLE_MS = 900000;

export const isLive = (s: DashSignal) => s.status === "pending" || s.status === "open";
export const isClosed = (s: DashSignal) => s.status === "win" || s.status === "loss" || s.status === "timeout";

/** Closed/cancelled signals count on the day they ended, live ones on the day they appeared. */
const eventMs = (s: DashSignal) => Date.parse(s.exit_time ?? s.signal_time);

export function filterSignals(signals: DashSignal[], f: { range: Range; symbol?: string }, now: number): DashSignal[] {
  const days = f.range === "all" ? null : Number(f.range.replace("d", ""));
  const cutoff = days === null ? -Infinity : now - days * DAY;
  return signals.filter((s) => (!f.symbol || s.symbol === f.symbol) && eventMs(s) >= cutoff);
}

export type ClosedSignal = DashSignal & { r_multiple: number };

/** Closed trades in the order they finished: the order the equity curve and drawdown are built in. */
export function closedByExit(signals: DashSignal[]): ClosedSignal[] {
  return signals
    .filter((s): s is ClosedSignal => isClosed(s) && s.r_multiple !== null)
    .sort((a, b) => Date.parse(a.exit_time ?? a.signal_time) - Date.parse(b.exit_time ?? b.signal_time) || Date.parse(a.signal_time) - Date.parse(b.signal_time));
}

export interface Summary {
  stats: StatGroup; // same maths as the backtest report (win % = R > 0)
  closed: number;
  wins: number;
  losses: number;
  missed: number;
  live: number;
  fillRate: number | null; // closed / (closed + missed), in %
}

export function summarize(signals: DashSignal[]): Summary {
  const closed = closedByExit(signals);
  const st = stats(closed.map((s) => ({ r: s.r_multiple })));
  const wins = closed.filter((s) => s.r_multiple > 0).length;
  const missed = signals.filter((s) => s.status === "cancel").length;
  return {
    stats: st,
    closed: closed.length,
    wins,
    losses: closed.length - wins,
    missed,
    live: signals.filter(isLive).length,
    fillRate: closed.length + missed ? (closed.length / (closed.length + missed)) * 100 : null,
  };
}

export interface EquityPoint {
  n: number;
  t: number | null;
  equity: number;
  r: number | null;
  symbol: string | null;
}

export function equityCurve(signals: DashSignal[]): EquityPoint[] {
  const pts: EquityPoint[] = [{ n: 0, t: null, equity: 0, r: null, symbol: null }];
  let eq = 0;
  closedByExit(signals).forEach((s, i) => {
    eq += s.r_multiple;
    pts.push({ n: i + 1, t: Date.parse(s.exit_time ?? s.signal_time), equity: Math.round(eq * 1e6) / 1e6, r: s.r_multiple, symbol: s.symbol });
  });
  return pts;
}

export function cancelReason(s: DashSignal): string {
  if (!s.exit_time) return "Not filled";
  const bars = Math.round((Date.parse(s.exit_time) - Date.parse(s.signal_time)) / CANDLE_MS);
  return bars >= WINDOW_BARS ? "Entry never reached (window expired)" : "Price moved away before entry";
}

export const liveSignals = (signals: DashSignal[]) =>
  signals.filter(isLive).sort((a, b) => Date.parse(b.signal_time) - Date.parse(a.signal_time));

export const missedTrades = (signals: DashSignal[]) =>
  signals.filter((s) => s.status === "cancel").sort((a, b) => eventMs(b) - eventMs(a));

export function historyRows(signals: DashSignal[], result: "all" | "win" | "loss" | "timeout" = "all"): DashSignal[] {
  return signals
    .filter(isClosed)
    .filter((s) => result === "all" || (result === "win" ? (s.r_multiple ?? 0) > 0 : result === "loss" ? s.status === "loss" : s.status === "timeout"))
    .sort((a, b) => eventMs(b) - eventMs(a));
}

export function paginate<T>(rows: T[], page: number, size: number) {
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const p = Math.min(Math.max(1, page), pages);
  return { page: p, pages, total: rows.length, items: rows.slice((p - 1) * size, p * size) };
}
