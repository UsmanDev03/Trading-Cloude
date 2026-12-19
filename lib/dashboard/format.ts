export const fmtR = (r: number | null | undefined, digits = 2) =>
  r === null || r === undefined ? "–" : `${r > 0 ? "+" : ""}${r.toFixed(digits)}R`;

export const rClass = (r: number | null | undefined) =>
  r === null || r === undefined ? "" : r > 0 ? "text-emerald-500" : r < 0 ? "text-red-500" : "";

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "–";
  const d = new Date(iso);
  return d.toLocaleString(undefined, { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}

export function fmtPrice(v: number | null | undefined): string {
  if (v === null || v === undefined) return "–";
  const a = Math.abs(v);
  return a >= 100 ? v.toFixed(2) : a >= 1 ? v.toFixed(4) : v.toFixed(6);
}

export const sideText = (dir: number) => (dir > 0 ? "LONG" : "SHORT");
