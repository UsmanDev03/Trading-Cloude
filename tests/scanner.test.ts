/* Scanner tests: pure step, orchestrator (lock, dedupe, errors) and a full replay of the
   live scanner, one closed candle at a time, against the backtest on the same fixture. */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { smcPrep, smcBacktest, smcSim } from "@/lib/smc/engine";
import type { Candle } from "@/lib/smc/types";
import { runScan } from "@/lib/scanner/run";
import { CANDLE_MS, WINDOW, fillIndex } from "@/lib/scanner/step";
import { MemoryStore } from "./helpers/memoryStore";

const FEE = 0.12,
  MAXFEE = 0.3;
const ALL: Candle[] = JSON.parse(
  readFileSync(resolve(__dirname, "fixtures/btcusdt-15m-120d.json"), "utf8"),
).candles;
const N = ALL.length;
const copy = (a: Candle[]) => a.map((c) => ({ ...c }));
const SYM = "BTCUSDT";

/** what Binance would have returned if "now" was just after candle j closed */
const feed = (j: number) => async () => ALL.slice(Math.max(0, j + 1 - WINDOW), j + 1);

describe("fillIndex mirrors smcSim", () => {
  it("fill exists exactly when smcSim filled the order", () => {
    const P = smcPrep(copy(ALL));
    const trades = smcBacktest(P, FEE, MAXFEE);
    expect(trades.length).toBeGreaterThan(10);
    for (const t of trades) {
      const f = fillIndex(P.C, t);
      if (t.res === "win" || t.res === "loss" || t.res === "timeout" || t.res === "open") {
        expect(f).toBeGreaterThan(t.i);
        expect(t.fee).toBeDefined();
      } else {
        expect(f).toBe(-1);
        expect(t.fee).toBeUndefined();
      }
    }
  });
});

describe("runScan orchestration", () => {
  const j0 = N - 1;
  const now = () => ALL[j0].t + CANDLE_MS;

  it("is idempotent: scanning twice at the same time never duplicates signals", async () => {
    const s = new MemoryStore();
    const deps = { store: s, getCandles: feed(j0), now, symbols: [SYM] };
    await runScan(deps);
    const a = s.rows.length;
    await runScan(deps);
    expect(s.rows.length).toBe(a);
  });

  it("skips when another scan holds the lock", async () => {
    const s = new MemoryStore();
    s.lockedBy = "someone-else";
    const r = await runScan({ store: s, getCandles: feed(j0), now, symbols: [SYM] });
    expect(r.skipped).toBe("locked");
    expect(s.rows.length).toBe(0);
    expect(s.lockedBy).toBe("someone-else");
  });

  it("releases the lock after a run and records health", async () => {
    const s = new MemoryStore();
    const r = await runScan({ store: s, getCandles: feed(j0), now, symbols: [SYM], universe: [SYM] });
    expect(r.ok).toBe(true);
    expect(s.lockedBy).toBeNull();
    expect(s.health?.symbols_scanned).toBe(1);
    expect(s.health?.symbols_total).toBe(1);
    expect(s.health?.last_ok_at).not.toBeNull();
  });

  it("a failing symbol is reported, keeps its cursor, and does not stop the others", async () => {
    const s = new MemoryStore();
    s.cursors["ETHUSDT"] = 123;
    const getCandles = async (sym: string) => {
      if (sym === "ETHUSDT") throw new Error("HTTP 451");
      return feed(j0)();
    };
    const r = await runScan({ store: s, getCandles, now, symbols: [SYM, "ETHUSDT"] });
    expect(r.ok).toBe(false);
    expect(r.errors["ETHUSDT"]).toContain("451");
    expect(r.scanned).toBe(1);
    expect(s.cursors["ETHUSDT"]).toBe(123);
    expect(s.cursors[SYM]).toBeDefined();
    expect(s.health?.last_error).toContain("ETHUSDT");
  });

  it("fetchClosedCandles drops the forming candle and rejects stale data", async () => {
    const { fetchClosedCandles } = await import("@/lib/scanner/candles");
    const realFetch = globalThis.fetch;
    // Binance-like klines: the last candle (index j0) is still forming at midNow
    const midNow = ALL[j0].t + CANDLE_MS / 2;
    const klines = (rows: Candle[]) => rows.map((c) => [c.t, String(c.o), String(c.h), String(c.l), String(c.c), String(c.v)]);
    globalThis.fetch = (async (input: unknown) => {
      const u = new URL(String(input));
      const end = u.searchParams.get("endTime");
      const rows = ALL.slice(0, j0 + 1).filter((c) => (end ? c.t <= Number(end) : true));
      return { ok: true, json: async () => klines(rows.slice(-1000)) } as Response;
    }) as typeof fetch;
    try {
      const got = await fetchClosedCandles(SYM, midNow);
      expect(got[got.length - 1].t).toBe(ALL[j0 - 1].t); // forming candle removed
      expect(got.length).toBe(WINDOW);
      expect(got.every((c) => c.t + CANDLE_MS <= midNow)).toBe(true);
      await expect(fetchClosedCandles(SYM, ALL[j0].t + 10 * CANDLE_MS)).rejects.toThrow(/stale/);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});

describe("live scanner replay == backtest (BTCUSDT fixture)", () => {
  it("reproduces the backtest's signals, outcomes and R, candle by candle", async () => {
    const P = smcPrep(copy(ALL));
    const base = smcBacktest(P, FEE, MAXFEE);
    // start right after a resolved trade, inside the last ~3500 candles
    const STEPS = 3500;
    let k = -1,
      s0 = 0;
    for (let q = 0; q < base.length; q++) {
      const t = base[q];
      if (t.res === "pending" || t.res === "open") break;
      const resume = t.res === "cancel" ? t.i + 1 : t.xi! + 1;
      if (resume >= N - STEPS && resume >= WINDOW) {
        k = q;
        s0 = resume;
        break;
      }
    }
    expect(k).toBeGreaterThanOrEqual(0);
    const expected = base.slice(k + 1);

    const s = new MemoryStore();
    s.cursors[SYM] = ALL[s0 - 1].t;
    for (let j = s0; j < N; j++) {
      const now = () => ALL[j].t + CANDLE_MS;
      const r = await runScan({ store: s, getCandles: feed(j), now, symbols: [SYM] });
      expect(r.errors).toEqual({});
    }

    expect(s.rows.length).toBe(expected.length);
    expected.forEach((e, q) => {
      const g = s.rows[q];
      const tag = `trade #${q} @ ${new Date(e.t).toISOString()}`;
      expect(g.signal_time, tag).toBe(new Date(e.t).toISOString());
      expect(g.dir, tag).toBe(e.dir);
      expect(g.status, tag).toBe(e.res);
      expect(g.entry, tag).toBeCloseTo(e.en, 6);
      expect(g.stop_loss, tag).toBeCloseTo(e.sl, 6);
      expect(g.take_profit, tag).toBeCloseTo(e.tp, 6);
      expect(g.grade, tag).toBe(e.grade);
      expect(g.score, tag).toBe(e.score);
      expect(g.setup_type, tag).toBe(e.type);
      if (e.res === "win" || e.res === "loss" || e.res === "timeout") {
        expect(g.r_multiple!, tag).toBeCloseTo(e.r!, 6);
        expect(g.exit_time, tag).toBe(new Date(P.C[e.xi!].t).toISOString());
      }
      if (e.res === "cancel") expect(g.exit_time, tag).toBe(new Date(P.C[e.xi!].t).toISOString());
    });
    const closedN = s.rows.filter((r) => ["win", "loss", "timeout"].includes(r.status)).length;
    const cancels = s.rows.filter((r) => r.status === "cancel").length;
    console.log(
      `REPLAY: ${N - s0} scans from ${new Date(ALL[s0].t).toISOString()} -> ${s.rows.length} signals ` +
        `(${closedN} closed, ${cancels} cancels), all identical to backtest`,
    );
    // never more than one active signal, alerts only for live signals
    expect(s.rows.filter((r) => r.status === "pending" || r.status === "open").length).toBeLessThanOrEqual(1);
    void smcSim;
  }, 170000);

  it("catch-up after downtime (scan every 6th candle) finds the same signals; already-resolved ones raise no alert", async () => {
    const P = smcPrep(copy(ALL));
    const base = smcBacktest(P, FEE, MAXFEE);
    const STEPS = 3500;
    let k = -1,
      s0 = 0;
    for (let q = 0; q < base.length; q++) {
      const t = base[q];
      if (t.res === "pending" || t.res === "open") break;
      const resume = t.res === "cancel" ? t.i + 1 : t.xi! + 1;
      if (resume >= N - STEPS && resume >= WINDOW) {
        k = q;
        s0 = resume;
        break;
      }
    }
    const expected = base.slice(k + 1);
    const s = new MemoryStore();
    s.cursors[SYM] = ALL[s0 - 1].t;
    const js: number[] = [];
    for (let j = s0 + 5; j < N; j += 6) js.push(j);
    if (js[js.length - 1] !== N - 1) js.push(N - 1);
    for (const j of js) {
      await runScan({ store: s, getCandles: feed(j), now: () => ALL[j].t + CANDLE_MS, symbols: [SYM] });
    }
    expect(s.rows.map((r) => r.signal_time)).toEqual(expected.map((e) => new Date(e.t).toISOString()));
    expect(s.rows.map((r) => r.status)).toEqual(expected.map((e) => e.res));
    const insertedResolved = s.rows.filter((r) => r.alert_read_at !== null);
    insertedResolved.forEach((r) => expect(["win", "loss", "timeout", "cancel"]).toContain(r.status));
    console.log(`CATCH-UP: ${js.length} scans, ${s.rows.length} signals identical; ${insertedResolved.length} inserted already-resolved (no alert)`);
  }, 170000);
});

describe("catch-up inserts an already-resolved signal without an alert", () => {
  it("cancelled-while-offline signal is stored as cancel with alert_read_at set", async () => {
    const P = smcPrep(copy(ALL));
    const base = smcBacktest(P, FEE, MAXFEE);
    const t = base.find((x) => x.res === "cancel" && x.i >= WINDOW)!;
    expect(t).toBeDefined();
    const s = new MemoryStore();
    s.cursors[SYM] = ALL[t.i - 1].t;
    const j = t.xi! + 1; // first scan after the order was already void
    await runScan({ store: s, getCandles: feed(j), now: () => ALL[j].t + CANDLE_MS, symbols: [SYM] });
    const row = s.rows.find((r) => r.signal_time === new Date(t.t).toISOString())!;
    expect(row).toBeDefined();
    expect(row.status).toBe("cancel");
    expect(row.alert_read_at).not.toBeNull();
  });
});
