import type { ScanHealth } from "./types";

/** A coin counts as healthy if it was scanned OK within this window (covers 2+ missed 5-min cycles). */
export const FRESH_MS = 15 * 60 * 1000;

export interface RunInfo {
  nowIso: string;
  scanned: string[]; // coins scanned OK in this run
  errors: Record<string, string>; // coins that failed in this run
  newSignals: number;
  updatedSignals: number;
  durationMs: number;
}

/** Combine this run with what earlier runs recorded, so batched scans (e.g. 4 calls of 5 coins)
    still produce ONE health record for all coins instead of each batch overwriting the last. */
export function mergeHealth(prev: ScanHealth | null, run: RunInfo, universe: readonly string[]): ScanHealth {
  const per: Record<string, { ok_at: string | null; error: string | null }> = {};
  universe.forEach((s) => (per[s] = { ok_at: prev?.per_symbol?.[s]?.ok_at ?? null, error: prev?.per_symbol?.[s]?.error ?? null }));
  run.scanned.forEach((s) => {
    if (per[s]) per[s] = { ok_at: run.nowIso, error: null };
  });
  Object.keys(run.errors).forEach((s) => {
    if (per[s]) per[s] = { ok_at: per[s].ok_at, error: run.errors[s] };
  });

  const now = Date.parse(run.nowIso);
  const fresh = universe.filter((s) => per[s].error === null && per[s].ok_at !== null && now - Date.parse(per[s].ok_at as string) <= FRESH_MS);
  const errors: Record<string, string> = {};
  universe.forEach((s) => {
    if (per[s].error !== null) errors[s] = per[s].error as string;
  });
  const errKeys = Object.keys(errors);

  return {
    last_scan_at: run.nowIso,
    last_ok_at: fresh.length === universe.length ? run.nowIso : prev?.last_ok_at ?? null,
    last_error: errKeys.length ? `${errKeys[0]}: ${errors[errKeys[0]]}` : null,
    symbols_scanned: fresh.length,
    symbols_total: universe.length,
    duration_ms: run.durationMs,
    new_signals: run.newSignals,
    updated_signals: run.updatedSignals,
    errors,
    per_symbol: per,
  };
}
