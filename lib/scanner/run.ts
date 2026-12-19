import type { Candle } from "@/lib/smc/types";
import { FEE_DEFAULT, MAX_FEE_R_DEFAULT } from "@/lib/smc/engine";
import { SYMBOLS } from "@/lib/smc/symbols";
import { processSymbol } from "./step";
import { mergeHealth } from "./health";
import type { ScanStore, SignalRow, SymbolResult } from "./types";
import { sendTradeEmail } from "@/lib/alerts/email";

export interface ScanDeps {
  store: ScanStore;
  getCandles: (symbol: string, now: number) => Promise<Candle[]>;
  now?: () => number;
  symbols?: readonly string[];
  /** every coin the app tracks (health is reported against this, also when only a batch is scanned) */
  universe?: readonly string[];
  concurrency?: number;
  /** stop starting new symbols after this many ms (serverless time limit) */
  budgetMs?: number;
  lockTtlSeconds?: number;
}

export interface ScanSummary {
  ok: boolean;
  skipped?: "locked";
  scanned: number;
  total: number;
  newSignals: number;
  updatedSignals: number;
  notScanned: string[];
  errors: Record<string, string>;
  durationMs: number;
}

export async function runScan(deps: ScanDeps): Promise<ScanSummary> {
  const nowFn = deps.now ?? Date.now;
  const started = nowFn();
  const symbols = deps.symbols ?? SYMBOLS;
  const universe = deps.universe ?? SYMBOLS;
  const owner = `scan-${started}-${Math.random().toString(36).slice(2, 8)}`;
  const empty: ScanSummary = {
    ok: true, scanned: 0, total: symbols.length, newSignals: 0, updatedSignals: 0,
    notScanned: [], errors: {}, durationMs: 0,
  };

  if (!(await deps.store.acquireLock(owner, deps.lockTtlSeconds ?? 240))) {
    return { ...empty, skipped: "locked", notScanned: [...symbols], durationMs: nowFn() - started };
  }

  const errors: Record<string, string> = {};
  const notScanned: string[] = [];
  const okSymbols: string[] = [];
  let scanned = 0,
    newSignals = 0,
    updatedSignals = 0;
  const budget = deps.budgetMs ?? 20000;

  try {
    const now = nowFn();
    const nowIso = new Date(now).toISOString();
    const activeRows = await deps.store.loadActive();
    const active: Record<string, SignalRow> = {};
    activeRows.forEach((r) => (active[r.symbol] = r));
    const cursors = await deps.store.loadCursors();
    const newCursors: Record<string, number> = { ...cursors };

    const queue = symbols.slice();
    const worker = async () => {
      for (;;) {
        const sym = queue.shift();
        if (!sym) return;
        if (nowFn() - started > budget) {
          notScanned.push(sym);
          continue;
        }
        try {
          const closed = await deps.getCandles(sym, now);
          const res: SymbolResult = processSymbol(
            sym,
            closed,
            { active: active[sym] ?? null, cursorT: cursors[sym] ?? null },
            { feePct: FEE_DEFAULT, maxFeeR: MAX_FEE_R_DEFAULT, nowIso },
          );
          // writes: resolve the old active signal first, then insert any new one
          if (res.update) {
            await deps.store.updateSignal(res.update.id, res.update.patch);
            updatedSignals++;
          }
          for (const s of res.inserts) {
            if (await deps.store.insertSignal(s)) {
              newSignals++;
              // Naya signal insert hote hi email bhejein (background mein, scan ko block kiye bina)
              sendTradeEmail(s).catch((err) =>
                console.error("Email alert failed for", sym, err)
              );
            }
          }
          if (res.cursorT !== null) newCursors[sym] = res.cursorT;
          scanned++;
          okSymbols.push(sym);
        } catch (e) {
          errors[sym] = e instanceof Error ? e.message : String(e);
        }
      }
    };
    const n = Math.max(1, deps.concurrency ?? 5);
    await Promise.all(Array.from({ length: n }, worker));

    await deps.store.saveCursors(newCursors);
    const health = mergeHealth(
      await deps.store.loadHealth(),
      { nowIso, scanned: okSymbols, errors, newSignals, updatedSignals, durationMs: nowFn() - started },
      universe,
    );
    await deps.store.saveHealth(health);
  } finally {
    await deps.store.releaseLock(owner);
  }

  return {
    ok: Object.keys(errors).length === 0 && notScanned.length === 0,
    scanned,
    total: symbols.length,
    newSignals,
    updatedSignals,
    notScanned,
    errors,
    durationMs: nowFn() - started,
  };
}