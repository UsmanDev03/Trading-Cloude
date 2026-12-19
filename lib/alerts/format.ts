import { fmt } from "@/lib/smc/engine";
import type { AlertSignal } from "./types";

export const ALERT_WARNING =
  "Paper-trading signals for learning, not financial advice. Alerts and sound only work while this page is open in a browser tab. " +
  "They are checked every 20 seconds, and browsers may slow background tabs to about once a minute.";

export const sideLabel = (dir: number) => (dir > 0 ? "LONG" : "SHORT");

export function alertTitle(a: AlertSignal): string {
  return `${dir(a)} ${a.symbol} · ${a.grade} ${a.setup_type}`;
}
const dir = (a: AlertSignal) => (a.dir > 0 ? "▲ LONG" : "▼ SHORT");

export function alertBody(a: AlertSignal): string {
  return `Entry ${fmt(a.entry)} · SL ${fmt(a.stop_loss)} · TP ${fmt(a.take_profit)} · ${a.rr.toFixed(1)}R target`;
}

export function statusText(a: AlertSignal): string {
  const r = a.r_multiple;
  switch (a.status) {
    case "win":
      return "Target hit" + (r !== null ? ` +${r.toFixed(1)}R` : "");
    case "loss":
      return "Stop hit" + (r !== null ? ` ${r.toFixed(1)}R` : "");
    case "timeout":
      return "Timed out" + (r !== null ? ` ${r.toFixed(1)}R` : "");
    case "cancel":
      return "Not filled";
    case "pending":
      return "Waiting for entry";
    default:
      return "Open: entry filled";
  }
}

export function batchSummary(items: AlertSignal[]): { title: string; body: string } {
  if (items.length === 1) return { title: alertTitle(items[0]), body: alertBody(items[0]) };
  const names = items.map((a) => a.symbol);
  return { title: `${items.length} new signals`, body: names.slice(0, 6).join(", ") + (names.length > 6 ? "…" : "") };
}

export function timeAgo(iso: string, now: number): string {
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
