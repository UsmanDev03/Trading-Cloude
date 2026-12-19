import type { ScanHealth } from "@/lib/scanner/types";

export type HealthLevel = "ok" | "warn" | "error" | "unknown";
export const STALE_WARN_MIN = 10; // scanner should run every 5 min
export const STALE_ERROR_MIN = 30;

export function healthStatus(h: ScanHealth | null, now: number): { level: HealthLevel; text: string; ageMin: number | null } {
  if (!h || !h.last_scan_at) return { level: "unknown", text: "No scan has run yet", ageMin: null };
  const ageMin = Math.max(0, (now - Date.parse(h.last_scan_at)) / 60000);
  const errs = Object.keys(h.errors ?? {}).length;
  const ago = ageMin < 1 ? "just now" : ageMin < 60 ? `${Math.round(ageMin)} min ago` : `${Math.round(ageMin / 60)} h ago`;
  const coins = `${h.symbols_scanned}/${h.symbols_total} coins`;
  if (ageMin > STALE_ERROR_MIN) return { level: "error", text: `Scanner stalled: last scan ${ago}`, ageMin };
  if (errs > 0 && h.symbols_scanned === 0) return { level: "error", text: `Last scan failed (${errs} errors), ${ago}`, ageMin };
  if (errs > 0) return { level: "warn", text: `${coins} OK, ${errs} failed, ${ago}`, ageMin };
  if (h.symbols_scanned < h.symbols_total) return { level: "warn", text: `Only ${coins} scanned, ${ago}`, ageMin };
  if (ageMin > STALE_WARN_MIN) return { level: "warn", text: `Last scan ${ago} (expected every 5 min)`, ageMin };
  return { level: "ok", text: `All ${coins} OK, ${ago}`, ageMin };
}
