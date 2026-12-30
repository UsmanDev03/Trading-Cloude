import type { Candle } from "@/lib/smc/types";
import { FEE_DEFAULT } from "@/lib/smc/engine";
import { SYMBOLS } from "@/lib/smc/symbols";
import { processDailySymbol } from "./daily";
import { fetchClosedDailyCandles } from "./daily-candles";
import type { ScanStore, SymbolResult } from "./types";
import { mergeHealth } from "./health";
import { C01_RULE } from "@/lib/research/trend-configs";

export interface DailyScanDeps {
  store: ScanStore;
  now?: () => number;
  symbols?: readonly string[];
  concurrency?: number;
  budgetMs?: number;
}

export async function runDailyScan(deps: DailyScanDeps): Promise<any> {
  const nowFn = deps.now ?? Date.now;
  const started = nowFn();
  const symbols = deps.symbols ?? SYMBOLS;
  const now = nowFn();
  const nowIso = new Date(now).toISOString();

  const cursors = await deps.store.loadCursors();
  const newCursors: Record<string, number> = { ...cursors };

  const results = await Promise.all(symbols.map(async (sym) => {
    try {
      const closed = await fetchClosedDailyCandles(sym, now);
      const res: SymbolResult = processDailySymbol(
        sym,
        closed,
        { active: null, cursorT: cursors[`daily-${sym}`] ?? null },
        { feePct: FEE_DEFAULT, nowIso, rule: C01_RULE as any },
      );

      for (const s of res.inserts) {
        await deps.store.insertSignal(s);
      }
      if (res.cursorT !== null) newCursors[`daily-${sym}`] = res.cursorT;
      return { sym, ok: true };
    } catch (e) {
      return { sym, ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }));

  await deps.store.saveCursors(newCursors);

  const health = mergeHealth(
    await deps.store.loadHealth(),
    {
      nowIso,
      scanned: results.filter(r => r.ok).map(r => r.sym),
      errors: results.filter(r => !r.ok).reduce((acc, r) => ({ ...acc, [r.sym]: r.error }), {}),
      newSignals: 0,
      updatedSignals: 0,
      durationMs: nowFn() - started
    },
    symbols
  );
  await deps.store.saveHealth(health);

  return { scanned: results.length, durationMs: nowFn() - started };
}
