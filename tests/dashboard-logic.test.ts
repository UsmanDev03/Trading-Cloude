import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { smcPrep, smcBacktest, stats, isClosed } from "@/lib/smc/engine";
import type { Candle } from "@/lib/smc/types";
import type { DashSignal } from "@/lib/dashboard/types";
import { cancelReason, closedByExit, equityCurve, filterSignals, historyRows, liveSignals, missedTrades, paginate, summarize } from "@/lib/dashboard/metrics";
import { SIGNAL_COLS, TRADE_COLS, toCsv } from "@/lib/dashboard/csv";
import { healthStatus } from "@/lib/dashboard/health";
import { computeR, createTradeSchema, updateTradeSchema } from "@/lib/dashboard/manual-trade";
import { fmtR, fmtPrice } from "@/lib/dashboard/format";
import type { ScanHealth } from "@/lib/scanner/types";

const NOW = Date.parse("2026-12-19T12:00:00Z");
let seq = 0;
const sig = (o: Partial<DashSignal> = {}): DashSignal => ({
  id: `s${++seq}`, symbol: "BTCUSDT", dir: 1, signal_time: "2026-12-18T08:00:00Z", created_at: "2026-12-18T08:15:00Z",
  entry: 100, stop_loss: 99, take_profit: 103, rr: 3, setup_type: "FVG", grade: "A+", score: 8, level_name: "PDH", target_name: "PWH",
  killzone: "NY", status: "win", filled_at: "2026-12-18T08:30:00Z", exit_time: "2026-12-18T10:00:00Z", r_multiple: 2, fee_r: 0.1, ...o,
});

describe("summary matches the backtest maths exactly", () => {
  it("DB-shaped rows built from the fixture backtest reproduce stats(), equity and drawdown", () => {
    const ALL: Candle[] = JSON.parse(readFileSync(resolve(__dirname, "fixtures/btcusdt-15m-120d.json"), "utf8")).candles;
    const P = smcPrep(ALL.map((c) => ({ ...c })));
    const trades = smcBacktest(P, 0.12, 0.3);
    const rows: DashSignal[] = trades.map((t) =>
      sig({
        id: `bt${t.i}`, signal_time: new Date(t.t).toISOString(), dir: t.dir, status: t.res as DashSignal["status"],
        exit_time: t.res === "pending" || t.res === "open" ? null : new Date(P.C[t.xi!].t).toISOString(),
        r_multiple: isClosed(t) ? t.r! : null,
      }),
    );
    const eng = stats(trades.filter(isClosed).map((t) => ({ r: t.r! })));
    const s = summarize(rows);
    expect(eng.n).toBeGreaterThan(10);
    expect(s.stats.n).toBe(eng.n);
    expect(s.stats.win).toBeCloseTo(eng.win, 10);
    expect(s.stats.exp).toBeCloseTo(eng.exp, 10);
    expect(s.stats.tot).toBeCloseTo(eng.tot, 10);
    expect(s.stats.dd).toBeCloseTo(eng.dd, 10);
    expect(s.missed).toBe(trades.filter((t) => t.res === "cancel").length);
    const curve = equityCurve(rows);
    expect(curve[curve.length - 1].equity).toBeCloseTo(eng.tot, 5);
    let pk = 0, dd = 0;
    curve.forEach((p) => { pk = Math.max(pk, p.equity); dd = Math.max(dd, pk - p.equity); });
    expect(dd).toBeCloseTo(eng.dd, 5);
  });
});

describe("metrics", () => {
  const rows = [
    sig({ id: "w", status: "win", r_multiple: 2, exit_time: "2026-12-18T10:00:00Z" }),
    sig({ id: "l", symbol: "ETHUSDT", dir: -1, status: "loss", r_multiple: -1.1, exit_time: "2026-12-17T10:00:00Z" }),
    sig({ id: "t", symbol: "SOLUSDT", status: "timeout", r_multiple: 0.5, exit_time: "2026-12-10T10:00:00Z" }),
    sig({ id: "c1", status: "cancel", r_multiple: null, filled_at: null, signal_time: "2026-12-18T09:00:00Z", exit_time: "2026-12-18T10:30:00Z" }),
    sig({ id: "c2", symbol: "ETHUSDT", status: "cancel", r_multiple: null, filled_at: null, signal_time: "2026-12-15T08:00:00Z", exit_time: "2026-12-15T13:00:00Z" }),
    sig({ id: "p", status: "pending", r_multiple: null, filled_at: null, exit_time: null, signal_time: "2026-12-19T11:45:00Z" }),
    sig({ id: "o", symbol: "ETHUSDT", status: "open", r_multiple: null, exit_time: null, signal_time: "2026-12-19T09:00:00Z" }),
  ];
  it("range and coin filters use the day a trade ended (live ones: when they appeared)", () => {
    expect(filterSignals(rows, { range: "all" }, NOW).length).toBe(7);
    expect(filterSignals(rows, { range: "7d" }, NOW).map((s) => s.id).sort()).toEqual(["c1", "c2", "l", "o", "p", "w"]);
    expect(filterSignals(rows, { range: "30d", symbol: "ETHUSDT" }, NOW).map((s) => s.id).sort()).toEqual(["c2", "l", "o"]);
  });
  it("summary: closed, wins (R>0), missed, live, fill rate", () => {
    const s = summarize(filterSignals(rows, { range: "30d" }, NOW));
    expect(s.closed).toBe(3);
    expect(s.wins).toBe(2);
    expect(s.losses).toBe(1);
    expect(s.missed).toBe(2);
    expect(s.live).toBe(2);
    expect(s.fillRate).toBeCloseTo(60, 6);
    expect(s.stats.win).toBeCloseTo(66.6667, 3);
    expect(s.stats.tot).toBeCloseTo(1.4, 9);
    expect(s.stats.dd).toBeCloseTo(1.1, 9); // order of finish: +0.5, -1.1, +2.0
  });
  it("empty input: zeros, no fill rate, flat curve", () => {
    const s = summarize([]);
    expect(s.stats).toEqual({ n: 0, win: 0, exp: 0, tot: 0, dd: 0 });
    expect(s.fillRate).toBeNull();
    expect(equityCurve([]).length).toBe(1);
  });
  it("closed trades are ordered by exit time across coins; cancels and live are excluded", () => {
    expect(closedByExit(rows).map((s) => s.id)).toEqual(["t", "l", "w"]);
    expect(equityCurve(rows).map((p) => p.equity)).toEqual([0, 0.5, -0.6, 1.4]);
  });
  it("closed row with no R yet is ignored", () => {
    expect(closedByExit([sig({ status: "win", r_multiple: null })]).length).toBe(0);
  });
  it("cancel reasons", () => {
    expect(cancelReason(rows.find((r) => r.id === "c1")!)).toMatch(/moved away/);
    expect(cancelReason(rows.find((r) => r.id === "c2")!)).toMatch(/window expired/);
    expect(cancelReason(sig({ status: "cancel", exit_time: null }))).toBe("Not filled");
  });
  it("lists: live newest first, missed newest first, history filters", () => {
    expect(liveSignals(rows).map((s) => s.id)).toEqual(["p", "o"]);
    expect(missedTrades(rows).map((s) => s.id)).toEqual(["c1", "c2"]);
    expect(historyRows(rows).map((s) => s.id)).toEqual(["w", "l", "t"]);
    expect(historyRows(rows, "win").map((s) => s.id)).toEqual(["w", "t"]);
    expect(historyRows(rows, "loss").map((s) => s.id)).toEqual(["l"]);
    expect(historyRows(rows, "timeout").map((s) => s.id)).toEqual(["t"]);
  });
  it("paginate clamps pages", () => {
    const r = Array.from({ length: 31 }, (_, i) => i);
    expect(paginate(r, 1, 15).items.length).toBe(15);
    expect(paginate(r, 3, 15)).toMatchObject({ page: 3, pages: 3, total: 31 });
    expect(paginate(r, 3, 15).items.length).toBe(1);
    expect(paginate(r, 99, 15).page).toBe(3);
    expect(paginate(r, -4, 15).page).toBe(1);
    expect(paginate([], 1, 15)).toMatchObject({ page: 1, pages: 1, total: 0, items: [] });
  });
  it("formatting helpers", () => {
    expect(fmtR(1.234)).toBe("+1.23R");
    expect(fmtR(-0.5)).toBe("-0.50R");
    expect(fmtR(null)).toBe("–");
    expect(fmtPrice(64000)).toBe("64000.00");
    expect(fmtPrice(0.5)).toBe("0.500000");
  });
});

describe("csv", () => {
  it("writes headers, CRLF rows, escapes quotes/commas/newlines, keeps numbers and blanks", () => {
    const csv = toCsv([{ header: "a", get: (r: { a: string | null; n: number | null }) => r.a }, { header: "n", get: (r) => r.n }], [
      { a: 'he said "hi", ok', n: -1.5 }, { a: "line1\nline2", n: null }, { a: null, n: 0 },
    ]);
    expect(csv).toBe('a,n\r\n"he said ""hi"", ok",-1.5\r\n"line1\nline2",\r\n,0\r\n');
  });
  it("neutralises spreadsheet formulas in text cells only", () => {
    const csv = toCsv([{ header: "t", get: (r: { t: string }) => r.t }], [{ t: "=HYPERLINK(\"x\")" }, { t: "+1" }, { t: "-2" }, { t: "@cmd" }, { t: "plain" }]);
    const lines = csv.trim().split("\r\n").slice(1);
    expect(lines[0]).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(lines.slice(1)).toEqual(["'+1", "'-2", "'@cmd", "plain"]);
  });
  it("signal and trade exports have the expected columns", () => {
    const csv = toCsv(SIGNAL_COLS, [sig({ dir: -1, status: "loss", r_multiple: -1.1 })]);
    const [head, row] = csv.trim().split("\r\n");
    expect(head).toBe("signal_time_utc,symbol,side,grade,setup,score,entry,stop_loss,take_profit,planned_rr,status,filled_at_utc,exit_time_utc,r_multiple,fee_r");
    expect(row).toContain(",SHORT,");
    expect(row).toContain(",-1.1,");
    expect(TRADE_COLS.map((c) => c.header)).toContain("notes");
  });
});

describe("scanner health status", () => {
  const h = (o: Partial<ScanHealth> = {}): ScanHealth => ({
    last_scan_at: new Date(NOW - 2 * 60000).toISOString(), last_ok_at: null, last_error: null, symbols_scanned: 20, symbols_total: 20,
    duration_ms: 4000, new_signals: 0, updated_signals: 0, errors: {}, ...o,
  });
  it("covers unknown / ok / warn / error", () => {
    expect(healthStatus(null, NOW).level).toBe("unknown");
    expect(healthStatus(h(), NOW)).toMatchObject({ level: "ok", text: "All 20/20 coins OK, 2 min ago" });
    expect(healthStatus(h({ symbols_scanned: 18, errors: { ETHUSDT: "x", SOLUSDT: "y" } }), NOW).level).toBe("warn");
    expect(healthStatus(h({ symbols_scanned: 15 }), NOW).level).toBe("warn");
    expect(healthStatus(h({ last_scan_at: new Date(NOW - 15 * 60000).toISOString() }), NOW).level).toBe("warn");
    expect(healthStatus(h({ last_scan_at: new Date(NOW - 45 * 60000).toISOString() }), NOW)).toMatchObject({ level: "error" });
    expect(healthStatus(h({ symbols_scanned: 0, errors: { BTCUSDT: "451" } }), NOW).level).toBe("error");
  });
});

describe("manual trade rules", () => {
  const base = { symbol: "BTCUSDT", dir: 1 as const, entry: 100, stop_loss: 95 };
  it("accepts valid long and short", () => {
    expect(createTradeSchema.safeParse({ ...base, take_profit: 110, risk_amount: 25, notes: "x" }).success).toBe(true);
    expect(createTradeSchema.safeParse({ ...base, dir: -1, stop_loss: 105, take_profit: 90 }).success).toBe(true);
  });
  it("rejects wrong-side stop/target, bad numbers, unknown coin, long notes, bad ids", () => {
    const bad = (o: object) => createTradeSchema.safeParse({ ...base, ...o }).success;
    expect(bad({ stop_loss: 105 })).toBe(false);
    expect(bad({ take_profit: 90 })).toBe(false);
    expect(bad({ dir: -1 })).toBe(false);
    expect(bad({ entry: -1 })).toBe(false);
    expect(bad({ entry: NaN })).toBe(false);
    expect(bad({ symbol: "FOOUSDT" })).toBe(false);
    expect(bad({ notes: "x".repeat(501) })).toBe(false);
    expect(bad({ signal_id: "not-a-uuid" })).toBe(false);
    expect(bad({ dir: 0 })).toBe(false);
  });
  it("R maths", () => {
    expect(computeR(1, 100, 95, 110)).toBe(2);
    expect(computeR(1, 100, 95, 95)).toBe(-1);
    expect(computeR(-1, 100, 105, 90)).toBe(2);
    expect(computeR(-1, 100, 105, 110)).toBe(-2);
    expect(computeR(1, 100, 100, 110)).toBe(0);
    expect(computeR(1, 100, 97, 101)).toBe(0.3333);
  });
  it("update needs an exit price or notes", () => {
    expect(updateTradeSchema.safeParse({}).success).toBe(false);
    expect(updateTradeSchema.safeParse({ exit_price: 101 }).success).toBe(true);
    expect(updateTradeSchema.safeParse({ notes: "hi" }).success).toBe(true);
    expect(updateTradeSchema.safeParse({ exit_price: 0 }).success).toBe(false);
  });
});
