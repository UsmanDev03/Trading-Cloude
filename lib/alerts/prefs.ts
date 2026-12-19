import type { AlertPrefs, KeyValueStorage } from "./types";

export const PREFS_KEY = "smc.alerts.prefs";
export const DEFAULT_PREFS: AlertPrefs = { sound: true, browser: true };

/** localStorage with try/catch and an in-memory fallback (private mode, blocked storage, SSR). */
export function createStorage(): KeyValueStorage {
  const mem: Record<string, string> = {};
  return {
    get(k) {
      try {
        const v = globalThis.localStorage?.getItem(k);
        if (v !== undefined && v !== null) return v;
      } catch {
        /* fall through */
      }
      return k in mem ? mem[k] : null;
    },
    set(k, v) {
      mem[k] = v;
      try {
        globalThis.localStorage?.setItem(k, v);
      } catch {
        /* memory only */
      }
    },
  };
}

export function loadPrefs(s: KeyValueStorage): AlertPrefs {
  try {
    const p = JSON.parse(s.get(PREFS_KEY) ?? "null");
    return { sound: p?.sound !== false, browser: p?.browser !== false };
  } catch {
    return DEFAULT_PREFS;
  }
}
export const savePrefs = (s: KeyValueStorage, p: AlertPrefs) => s.set(PREFS_KEY, JSON.stringify(p));
