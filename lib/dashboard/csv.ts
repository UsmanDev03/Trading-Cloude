import type { DashSignal, ManualTrade } from "./types";

export interface Col<T> {
  header: string;
  get: (row: T) => string | number | null | undefined;
}

/** Text cells starting with = + - @ are prefixed so spreadsheets never run them as formulas. */
function cell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  let s = v;
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv<T>(cols: Col<T>[], rows: T[]): string {
  const lines = [cols.map((c) => cell(c.header)).join(",")];
  rows.forEach((r) => lines.push(cols.map((c) => cell(c.get(r))).join(",")));
  return lines.join("\r\n") + "\r\n";
}

export const SIGNAL_COLS: Col<DashSignal>[] = [
  { header: "signal_time_utc", get: (s) => s.signal_time },
  { header: "symbol", get: (s) => s.symbol },
  { header: "side", get: (s) => (s.dir > 0 ? "LONG" : "SHORT") },
  { header: "grade", get: (s) => s.grade },
  { header: "setup", get: (s) => s.setup_type },
  { header: "score", get: (s) => s.score },
  { header: "entry", get: (s) => s.entry },
  { header: "stop_loss", get: (s) => s.stop_loss },
  { header: "take_profit", get: (s) => s.take_profit },
  { header: "planned_rr", get: (s) => s.rr },
  { header: "status", get: (s) => s.status },
  { header: "filled_at_utc", get: (s) => s.filled_at },
  { header: "exit_time_utc", get: (s) => s.exit_time },
  { header: "r_multiple", get: (s) => s.r_multiple },
  { header: "fee_r", get: (s) => s.fee_r },
];

export const TRADE_COLS: Col<ManualTrade>[] = [
  { header: "opened_at_utc", get: (t) => t.opened_at },
  { header: "symbol", get: (t) => t.symbol },
  { header: "side", get: (t) => (t.dir > 0 ? "LONG" : "SHORT") },
  { header: "entry", get: (t) => t.entry },
  { header: "stop_loss", get: (t) => t.stop_loss },
  { header: "take_profit", get: (t) => t.take_profit },
  { header: "exit_price", get: (t) => t.exit_price },
  { header: "risk_amount", get: (t) => t.risk_amount },
  { header: "r_multiple", get: (t) => t.r_multiple },
  { header: "status", get: (t) => t.status },
  { header: "closed_at_utc", get: (t) => t.closed_at },
  { header: "notes", get: (t) => t.notes },
  { header: "from_signal", get: (t) => t.signal_id },
];

/** Browser download (UTF-8 BOM so Excel reads it correctly). */
export function downloadCsv(filename: string, csv: string) {
  const blob = new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
