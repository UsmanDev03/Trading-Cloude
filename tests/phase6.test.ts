import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { FRESH_MS, mergeHealth } from "@/lib/scanner/health";
import { selectSymbols } from "@/lib/scanner/select";
import { runScan } from "@/lib/scanner/run";
import { healthStatus } from "@/lib/dashboard/health";
import { SYMBOLS } from "@/lib/smc/symbols";
import type { Candle } from "@/lib/smc/types";
import type { ScanHealth } from "@/lib/scanner/types";
import { CANDLE_MS, WINDOW } from "@/lib/scanner/step";
import { GET } from "@/app/api/scan/route";
import { runTrigger as runTriggerUntyped } from "../scripts/trigger-scan.mjs";
import { MemoryStore } from "./helpers/memoryStore";

type TriggerOpts = { env: Record<string, string>; fetchFn?: unknown; sleep?: unknown; log?: unknown };
const runTrigger = runTriggerUntyped as unknown as (o: TriggerOpts) => Promise<{ ok: boolean; failed: number; results: unknown[] }>;
const T0 = Date.parse("2026-12-19T12:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const run = (o: Partial<Parameters<typeof mergeHealth>[1]> = {}) => ({ nowIso: iso(T0), scanned: [] as string[], errors: {}, newSignals: 0, updatedSignals: 0, durationMs: 1000, ...o });

describe("selectSymbols", () => {
  const sp = (q: string) => new URLSearchParams(q);
  it("defaults to all 20; ?symbols filters to known coins", () => {
    expect(selectSymbols(sp(""))).toEqual({ symbols: SYMBOLS });
    expect(selectSymbols(sp("symbols=btcusdt, ETHUSDT ,FOO"))).toEqual({ symbols: ["BTCUSDT", "ETHUSDT"] });
    expect(selectSymbols(sp("symbols=FOO"))).toEqual({ error: "no valid symbols" });
  });
  it("batch/of splits the coins into disjoint groups that cover all 20", () => {
    const groups = [1, 2, 3, 4].map((b) => (selectSymbols(sp(`batch=${b}&of=4`)) as { symbols: string[] }).symbols);
    expect(groups.map((g) => g.length)).toEqual([5, 5, 5, 5]);
    expect(groups.flat().sort()).toEqual([...SYMBOLS].sort());
    expect(new Set(groups.flat()).size).toBe(20);
    expect((selectSymbols(sp("batch=1&of=1")) as { symbols: string[] }).symbols.length).toBe(20);
    expect((selectSymbols(sp("batch=20&of=20")) as { symbols: string[] }).symbols.length).toBe(1);
  });
  it("rejects bad or conflicting parameters", () => {
    for (const q of ["batch=0&of=4", "batch=5&of=4", "batch=1&of=21", "batch=1", "of=4", "batch=a&of=4", "batch=1.5&of=4", "symbols=BTCUSDT&batch=1&of=4"]) {
      expect(selectSymbols(sp(q)), q).toHaveProperty("error");
    }
  });
});

describe("mergeHealth (batched scans produce one combined health)", () => {
  it("starts empty, accumulates across batches, and reports all-OK only when every coin is fresh", () => {
    let h: ScanHealth | null = null;
    const batches = [0, 1, 2, 3].map((b) => SYMBOLS.filter((_, k) => k % 4 === b));
    batches.forEach((syms, i) => {
      h = mergeHealth(h, run({ nowIso: iso(T0 + i * 60000), scanned: syms }), SYMBOLS);
      expect(h.symbols_scanned).toBe((i + 1) * 5);
      expect(h.symbols_total).toBe(20);
      expect(h.last_ok_at === null).toBe(i < 3);
    });
    expect(h!.last_ok_at).toBe(iso(T0 + 3 * 60000));
    expect(h!.errors).toEqual({});
    expect(healthStatus(h, T0 + 3 * 60000 + 30000).level).toBe("ok");
  });
  it("a failing coin stays reported until it succeeds; last_ok_at keeps the previous full-OK time", () => {
    let h = mergeHealth(null, run({ scanned: [...SYMBOLS] }), SYMBOLS);
    expect(h.last_ok_at).toBe(iso(T0));
    h = mergeHealth(h, run({ nowIso: iso(T0 + 300000), scanned: SYMBOLS.filter((s) => s !== "ETHUSDT"), errors: { ETHUSDT: "HTTP 451" } }), SYMBOLS);
    expect(h.symbols_scanned).toBe(19);
    expect(h.errors).toEqual({ ETHUSDT: "HTTP 451" });
    expect(h.last_error).toBe("ETHUSDT: HTTP 451");
    expect(h.last_ok_at).toBe(iso(T0));
    // a later batch that does not include ETH must not clear its error
    h = mergeHealth(h, run({ nowIso: iso(T0 + 360000), scanned: ["BTCUSDT"] }), SYMBOLS);
    expect(h.errors).toEqual({ ETHUSDT: "HTTP 451" });
    h = mergeHealth(h, run({ nowIso: iso(T0 + 420000), scanned: ["ETHUSDT"] }), SYMBOLS);
    expect(h.errors).toEqual({});
    expect(h.last_ok_at).toBe(iso(T0 + 420000));
  });
  it("coins not scanned within 15 minutes stop counting as healthy (a dropped batch is visible)", () => {
    let h = mergeHealth(null, run({ scanned: [...SYMBOLS] }), SYMBOLS);
    h = mergeHealth(h, run({ nowIso: iso(T0 + FRESH_MS + 60000), scanned: SYMBOLS.filter((_, k) => k % 4 === 0) }), SYMBOLS);
    expect(h.symbols_scanned).toBe(5);
    expect(healthStatus(h, T0 + FRESH_MS + 90000).level).toBe("warn");
  });
  it("copes with legacy health without per_symbol and with unknown coins", () => {
    const legacy: ScanHealth = { last_scan_at: iso(T0 - 1000), last_ok_at: iso(T0 - 1000), last_error: null, symbols_scanned: 20, symbols_total: 20, duration_ms: 1, new_signals: 0, updated_signals: 0, errors: {} };
    const h = mergeHealth(legacy, run({ scanned: ["BTCUSDT", "NOPE"] }), SYMBOLS);
    expect(h.symbols_scanned).toBe(1);
    expect(h.last_ok_at).toBe(iso(T0 - 1000));
    expect(Object.keys(h.per_symbol!).length).toBe(20);
  });
});

describe("runScan with batches", () => {
  const ALL: Candle[] = JSON.parse(readFileSync(resolve(__dirname, "fixtures/btcusdt-15m-120d.json"), "utf8")).candles;
  const j = ALL.length - 1;
  const feed = async () => ALL.slice(Math.max(0, j + 1 - WINDOW), j + 1);
  const now = () => ALL[j].t + CANDLE_MS;

  it("four sequential batch runs end with ONE health record for all 20 coins", async () => {
    const s = new MemoryStore();
    for (let b = 1; b <= 4; b++) {
      const sel = selectSymbols(new URLSearchParams(`batch=${b}&of=4`)) as { symbols: string[] };
      const r = await runScan({ store: s, getCandles: feed, now, symbols: sel.symbols });
      expect(r.total).toBe(5);
      expect(s.health!.symbols_total).toBe(20);
      expect(s.health!.symbols_scanned).toBe(b * 5);
    }
    expect(s.health!.last_ok_at).not.toBeNull();
    expect(Object.keys(s.cursors).length).toBe(20);
  });
  it("a coin that errors inside a batch shows up in the combined health", async () => {
    const s = new MemoryStore();
    const getCandles = async (sym: string) => { if (sym === "ETHUSDT") throw new Error("HTTP 451"); return feed(); };
    await runScan({ store: s, getCandles, now, symbols: SYMBOLS });
    expect(s.health!.errors).toEqual({ ETHUSDT: "HTTP 451" });
    expect(s.health!.symbols_scanned).toBe(19);
  });
});

describe("/api/scan batch parameters", () => {
  const saved = { ...process.env };
  beforeEach(() => { process.env.SCAN_SECRET = "s3cret"; process.env.SUPABASE_URL = "http://localhost:1"; process.env.SUPABASE_SERVICE_ROLE_KEY = "x"; });
  afterEach(() => { process.env = { ...saved }; });
  const get = (qs: string) => GET(new Request("http://localhost/api/scan" + qs, { headers: { "x-scan-secret": "s3cret" } }));
  it("400 for bad batch/of and for mixing symbols with batch", async () => {
    expect((await get("?batch=5&of=4")).status).toBe(400);
    expect((await get("?batch=1")).status).toBe(400);
    expect((await get("?symbols=BTCUSDT&batch=1&of=4")).status).toBe(400);
  });
});

describe("scripts/trigger-scan.mjs", () => {
  const SECRET = "super-secret-value";
  const env = (o: Record<string, string> = {}) => ({ APP_URL: "https://my-app.netlify.app/", SCAN_SECRET: SECRET, ...o });
  const body = (o: object = {}) => ({ ok: true, scanned: 5, total: 5, newSignals: 0, updatedSignals: 0, notScanned: [], errors: {}, durationMs: 1200, ...o });
  const resp = (status: number, json: object = body()) => ({ status, json: async () => json }) as Response;
  const mk = () => {
    const lines: string[] = [];
    const log = { log: (m: string) => lines.push(m), error: (m: string) => lines.push(m) };
    return { lines, log, sleep: vi.fn(async (_ms: number) => undefined) };
  };

  it("refuses to run without config or over plain http (except localhost)", async () => {
    const t = mk();
    expect((await runTrigger({ env: {}, fetchFn: vi.fn(), log: t.log, sleep: t.sleep })).ok).toBe(false);
    expect((await runTrigger({ env: env({ APP_URL: "http://example.com" }), fetchFn: vi.fn(), log: t.log, sleep: t.sleep })).ok).toBe(false);
    const f = vi.fn(async () => resp(200));
    expect((await runTrigger({ env: env({ APP_URL: "http://localhost:3000" }), fetchFn: f, log: t.log, sleep: t.sleep })).ok).toBe(true);
  });
  it("one call by default: POST /api/scan with the secret header", async () => {
    const t = mk();
    const f = vi.fn(async (..._a: unknown[]) => resp(200, body({ scanned: 20, total: 20, newSignals: 1 })));
    const r = await runTrigger({ env: env(), fetchFn: f, log: t.log, sleep: t.sleep });
    expect(r.ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(1);
    const [url, init] = f.mock.calls[0] as [string, { method: string; headers: Record<string, string> }];
    expect(url).toBe("https://my-app.netlify.app/api/scan");
    expect(init.method).toBe("POST");
    expect(init.headers["x-scan-secret"]).toBe(SECRET);
    expect(t.lines.join("\n")).toContain("scanned 20/20 coins, 1 new");
  });
  it("SCAN_BATCHES=4 makes four sequential calls ?batch=i&of=4; clamps absurd values", async () => {
    const t = mk();
    const f = vi.fn(async (..._a: unknown[]) => resp(200));
    await runTrigger({ env: env({ SCAN_BATCHES: "4" }), fetchFn: f, log: t.log, sleep: t.sleep });
    expect(f.mock.calls.map((c) => c[0])).toEqual([1, 2, 3, 4].map((i) => `https://my-app.netlify.app/api/scan?batch=${i}&of=4`));
    const g = vi.fn(async (..._a: unknown[]) => resp(200));
    await runTrigger({ env: env({ SCAN_BATCHES: "999" }), fetchFn: g, log: t.log, sleep: t.sleep });
    expect(g).toHaveBeenCalledTimes(20);
    const h = vi.fn(async (..._a: unknown[]) => resp(200));
    await runTrigger({ env: env({ SCAN_BATCHES: "0" }), fetchFn: h, log: t.log, sleep: t.sleep });
    expect(h).toHaveBeenCalledTimes(1);
  });
  it("retries gateway errors with backoff, then succeeds", async () => {
    const t = mk();
    const f = vi.fn().mockResolvedValueOnce(resp(502, {})).mockResolvedValueOnce(resp(504, {})).mockResolvedValueOnce(resp(200));
    const r = await runTrigger({ env: env(), fetchFn: f, log: t.log, sleep: t.sleep });
    expect(r.ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(3);
    expect(t.sleep.mock.calls.map((c) => c[0])).toEqual([5000, 10000]);
  });
  it("fails after the retries are used up, and never retries auth/config errors", async () => {
    const t = mk();
    const f = vi.fn(async () => resp(500, { error: "db down" }));
    const r = await runTrigger({ env: env({ SCAN_RETRIES: "1" }), fetchFn: f, log: t.log, sleep: t.sleep });
    expect(r.ok).toBe(false);
    expect(f).toHaveBeenCalledTimes(2);
    expect(t.lines.join("\n")).toContain("::error::scan: HTTP 500: db down");
    const u = vi.fn(async () => resp(401, { error: "unauthorized" }));
    const r2 = await runTrigger({ env: env(), fetchFn: u, log: t.log, sleep: t.sleep });
    expect(r2.ok).toBe(false);
    expect(u).toHaveBeenCalledTimes(1);
    expect(t.lines.join("\n")).toContain("not retried");
  });
  it("network errors and timeouts are retried", async () => {
    const t = mk();
    const timeout = Object.assign(new Error("x"), { name: "TimeoutError" });
    const f = vi.fn().mockRejectedValueOnce(timeout).mockRejectedValueOnce(new Error("ECONNRESET")).mockRejectedValueOnce(timeout);
    const r = await runTrigger({ env: env(), fetchFn: f, log: t.log, sleep: t.sleep });
    expect(r.ok).toBe(false);
    expect(t.lines.join("\n")).toContain("network error: timed out");
  });
  it("'scan already running' (202) waits and retries; if it never clears it is a warning, not a failure", async () => {
    const t = mk();
    const f = vi.fn().mockResolvedValueOnce(resp(202, body({ skipped: "locked" }))).mockResolvedValueOnce(resp(200));
    expect((await runTrigger({ env: env(), fetchFn: f, log: t.log, sleep: t.sleep })).ok).toBe(true);
    expect(t.sleep).toHaveBeenCalledWith(8000);
    const always = vi.fn(async () => resp(202, body({ skipped: "locked" })));
    const r = await runTrigger({ env: env(), fetchFn: always, log: t.log, sleep: t.sleep });
    expect(r.ok).toBe(true);
    expect(t.lines.join("\n")).toContain("::warning::scan: another scan was still running");
  });
  it("every coin failing is a failure; some coins failing is a warning only", async () => {
    const t = mk();
    const all = vi.fn(async () => resp(200, body({ ok: false, scanned: 0, errors: { BTCUSDT: "HTTP 451" } })));
    expect((await runTrigger({ env: env(), fetchFn: all, log: t.log, sleep: t.sleep })).ok).toBe(false);
    const some = vi.fn(async () => resp(200, body({ ok: false, scanned: 4, errors: { ETHUSDT: "stale data" } })));
    expect((await runTrigger({ env: env(), fetchFn: some, log: t.log, sleep: t.sleep })).ok).toBe(true);
    expect(t.lines.join("\n")).toContain("::warning::scan: 1 coin(s) not scanned");
  });
  it("one failed batch does not stop the others, but the run is marked failed", async () => {
    const t = mk();
    const f = vi.fn().mockResolvedValueOnce(resp(200)).mockResolvedValueOnce(resp(403, { error: "no" })).mockResolvedValue(resp(200));
    const r = await runTrigger({ env: env({ SCAN_BATCHES: "3" }), fetchFn: f, log: t.log, sleep: t.sleep });
    expect(f).toHaveBeenCalledTimes(3);
    expect(r).toMatchObject({ ok: false, failed: 1 });
  });
  it("never prints the secret", async () => {
    const t = mk();
    await runTrigger({ env: env(), fetchFn: vi.fn(async () => resp(500, { error: "boom" })), log: t.log, sleep: t.sleep });
    await runTrigger({ env: env({ APP_URL: "http://bad.example" }), fetchFn: vi.fn(), log: t.log, sleep: t.sleep });
    expect(t.lines.join("\n")).not.toContain(SECRET);
  });
});

describe("GitHub workflow file", () => {
  const wf = readFileSync(resolve(__dirname, "../.github/workflows/scan.yml"), "utf8");
  it("runs every 5 minutes, can be started by hand, and takes secrets only from GitHub secrets", () => {
    expect(wf).toMatch(/cron:\s*"\*\/5 \* \* \* \*"/);
    expect(wf).toContain("workflow_dispatch");
    expect(wf).toContain("secrets.APP_URL");
    expect(wf).toContain("secrets.SCAN_SECRET");
    expect(wf).toContain("node scripts/trigger-scan.mjs");
    expect(wf).toMatch(/cancel-in-progress:\s*false/);
    expect(wf).toMatch(/contents:\s*read/);
    expect(wf).not.toMatch(/SCAN_SECRET:\s*[^$\s]/); // no literal secret value
  });
});

describe("optional pg_cron SQL", () => {
  const sql = readFileSync(resolve(__dirname, "../supabase/optional/pg_cron_scan.sql"), "utf8");
  it("keeps secrets in the vault, locks the helper down, schedules every 5 minutes", () => {
    expect(sql).toContain("vault.create_secret");
    expect(sql).toContain("x-scan-secret");
    expect(sql).toMatch(/revoke all on function public\.trigger_scan/);
    expect(sql).toMatch(/cron\.schedule\('smc-scan', '\*\/5 \* \* \* \*'/);
    expect(sql).toContain("net.http_post");
  });
  it("is not inside supabase/migrations (it holds secrets)", () => {
    expect(() => readFileSync(resolve(__dirname, "../supabase/migrations/pg_cron_scan.sql"))).toThrow();
  });
});
