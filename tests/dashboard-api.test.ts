import { describe, it, expect, vi, beforeEach } from "vitest";
import { makeTradesHandlers, supabaseTradeStore, type TradeStore } from "@/lib/server/trades";
import { makeManualScanHandler, MANUAL_SCAN_MIN_GAP_MS, type ManualScanDeps } from "@/lib/server/manual-scan";
import { sameOrigin } from "@/lib/server/guard";
import type { ManualTrade } from "@/lib/dashboard/types";
import type { ScanSummary } from "@/lib/scanner/run";

const UUID_SIGNAL = "11111111-1111-4111-8111-111111111111";
const hdr = (extra: Record<string, string> = {}) => ({ origin: "http://localhost:3000", host: "localhost:3000", "content-type": "application/json", ...extra });
const req = (method: string, body?: unknown, headers = hdr(), qs = "") =>
  new Request("http://localhost:3000/api/trades" + qs, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });

class MemStore implements TradeStore {
  rows: ManualTrade[] = [];
  n = 0;
  async hasOpenForSignal(id: string) { return this.rows.some((r) => r.signal_id === id && r.status === "open"); }
  async insert(row: Omit<ManualTrade, "id">) { const t = { ...row, id: `00000000-0000-4000-8000-${String(++this.n).padStart(12, "0")}` }; this.rows.push(t); return t; }
  async get(id: string) { return this.rows.find((r) => r.id === id) ?? null; }
  async update(id: string, patch: Partial<ManualTrade>) { const r = this.rows.find((x) => x.id === id)!; Object.assign(r, patch); return r; }
  async remove(id: string) { this.rows = this.rows.filter((r) => r.id !== id); }
}

describe("same-origin guard", () => {
  it("accepts only matching Origin and Host", () => {
    expect(sameOrigin(req("POST"))).toBe(true);
    expect(sameOrigin(req("POST", undefined, hdr({ origin: "https://evil.example" })))).toBe(false);
    expect(sameOrigin(new Request("http://localhost:3000/x", { method: "POST", headers: { host: "localhost:3000" } }))).toBe(false);
    expect(sameOrigin(req("POST", undefined, hdr({ "x-forwarded-host": "app.example.com", origin: "https://app.example.com" })))).toBe(true);
    expect(sameOrigin(req("POST", undefined, hdr({ origin: "not a url" })))).toBe(false);
  });
});

describe("/api/trades", () => {
  let store: MemStore;
  let h: ReturnType<typeof makeTradesHandlers>;
  beforeEach(() => { store = new MemStore(); h = makeTradesHandlers(() => store); });
  const good = { symbol: "BTCUSDT", dir: 1, entry: 100, stop_loss: 95, take_profit: 110 };

  it("blocks cross-origin and requests without Origin (403) before touching the database", async () => {
    expect((await h.POST(req("POST", good, hdr({ origin: "https://evil.example" })))).status).toBe(403);
    expect((await h.POST(new Request("http://localhost:3000/api/trades", { method: "POST", body: "{}", headers: { host: "localhost:3000" } }))).status).toBe(403);
    expect((await h.DELETE(req("DELETE", undefined, hdr({ origin: "https://evil.example" }), "?id=x"))).status).toBe(403);
    expect(store.rows.length).toBe(0);
  });
  it("500 when Supabase is not configured", async () => {
    const r = await makeTradesHandlers(() => null).POST(req("POST", good));
    expect(r.status).toBe(500);
  });
  it("supabaseTradeStore is null without env", () => {
    const saved = { ...process.env };
    delete process.env.SUPABASE_URL; delete process.env.NEXT_PUBLIC_SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    try { expect(supabaseTradeStore()).toBeNull(); } finally { process.env = saved; }
  });
  it("POST validates (400 with field messages), bad JSON (400) and oversize body (400)", async () => {
    const r = await h.POST(req("POST", { ...good, stop_loss: 105 }));
    expect(r.status).toBe(400);
    expect((await r.json()).error).toContain("stop_loss");
    expect((await h.POST(req("POST", "{nope"))).status).toBe(400);
    expect((await h.POST(req("POST", { ...good, notes: "x".repeat(20000) }))).status).toBe(400);
    expect(store.rows.length).toBe(0);
  });
  it("POST creates an open trade (201) and refuses a second open trade for the same signal (409)", async () => {
    const r = await h.POST(req("POST", { ...good, signal_id: UUID_SIGNAL, risk_amount: 25, notes: "n" }));
    expect(r.status).toBe(201);
    const { trade } = await r.json();
    expect(trade).toMatchObject({ symbol: "BTCUSDT", status: "open", r_multiple: null, exit_price: null, signal_id: UUID_SIGNAL, risk_amount: 25 });
    expect(Date.parse(trade.opened_at)).not.toBeNaN();
    expect((await h.POST(req("POST", { ...good, signal_id: UUID_SIGNAL }))).status).toBe(409);
    expect(store.rows.length).toBe(1);
  });
  it("PATCH closes a long and a short with correct R, sets closed_at, and refuses a second close (409)", async () => {
    const a = (await (await h.POST(req("POST", good))).json()).trade;
    const s = (await (await h.POST(req("POST", { symbol: "ETHUSDT", dir: -1, entry: 100, stop_loss: 105 }))).json()).trade;
    const ra = await h.PATCH(req("PATCH", { exit_price: 110 }, hdr(), `?id=${a.id}`));
    expect(ra.status).toBe(200);
    expect((await ra.json()).trade).toMatchObject({ status: "closed", r_multiple: 2, exit_price: 110 });
    expect(store.rows[0].closed_at).not.toBeNull();
    const rs = await h.PATCH(req("PATCH", { exit_price: 105 }, hdr(), `?id=${s.id}`));
    expect((await rs.json()).trade.r_multiple).toBe(-1);
    expect((await h.PATCH(req("PATCH", { exit_price: 120 }, hdr(), `?id=${a.id}`))).status).toBe(409);
  });
  it("PATCH: notes can be edited on a closed trade; invalid id 400; unknown 404; empty body 400", async () => {
    const a = (await (await h.POST(req("POST", good))).json()).trade;
    await h.PATCH(req("PATCH", { exit_price: 110 }, hdr(), `?id=${a.id}`));
    const r = await h.PATCH(req("PATCH", { notes: "lesson" }, hdr(), `?id=${a.id}`));
    expect(r.status).toBe(200);
    expect(store.rows[0]).toMatchObject({ notes: "lesson", status: "closed", exit_price: 110 });
    expect((await h.PATCH(req("PATCH", { exit_price: 1 }, hdr(), "?id=abc"))).status).toBe(400);
    expect((await h.PATCH(req("PATCH", { exit_price: 1 }, hdr(), "?id=00000000-0000-4000-8000-999999999999"))).status).toBe(404);
    expect((await h.PATCH(req("PATCH", {}, hdr(), `?id=${a.id}`))).status).toBe(400);
  });
  it("DELETE removes a trade; unknown 404; invalid id 400", async () => {
    const a = (await (await h.POST(req("POST", good))).json()).trade;
    expect((await h.DELETE(req("DELETE", undefined, hdr(), `?id=${a.id}`))).status).toBe(200);
    expect(store.rows.length).toBe(0);
    expect((await h.DELETE(req("DELETE", undefined, hdr(), `?id=${a.id}`))).status).toBe(404);
    expect((await h.DELETE(req("DELETE", undefined, hdr(), "?id=1"))).status).toBe(400);
  });
  it("database failures become a 500 with the message", async () => {
    const broken = { ...store, hasOpenForSignal: async () => false, insert: async () => { throw new Error("db down"); } } as unknown as TradeStore;
    const r = await makeTradesHandlers(() => broken).POST(req("POST", good));
    expect(r.status).toBe(500);
    expect((await r.json()).error).toBe("db down");
  });
});

describe("/api/scan/manual", () => {
  const summary = (o: Partial<ScanSummary> = {}): ScanSummary => ({ ok: true, scanned: 20, total: 20, newSignals: 1, updatedSignals: 0, notScanned: [], errors: {}, durationMs: 5000, ...o });
  const post = (headers = hdr()) => new Request("http://localhost:3000/api/scan/manual", { method: "POST", headers, body: "{}" });
  const deps = (o: Partial<ManualScanDeps> = {}): ManualScanDeps => ({ configured: () => true, lastScanAt: async () => null, run: vi.fn(async () => summary()), now: () => 1_000_000, ...o });

  it("403 cross-origin, 500 when not configured; neither runs a scan", async () => {
    const d = deps();
    expect((await makeManualScanHandler(d)(post(hdr({ origin: "https://evil.example" })))).status).toBe(403);
    expect((await makeManualScanHandler(deps({ configured: () => false, run: d.run }))(post())).status).toBe(500);
    expect(d.run).not.toHaveBeenCalled();
  });
  it("runs a scan and returns the summary", async () => {
    const d = deps();
    const r = await makeManualScanHandler(d)(post());
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({ scanned: 20, newSignals: 1 });
    expect(d.run).toHaveBeenCalledTimes(1);
  });
  it("429 with Retry-After when a scan ran less than 30 s ago; allowed after", async () => {
    const recent = deps({ lastScanAt: async () => 1_000_000 - 10_000 });
    const r = await makeManualScanHandler(recent)(post());
    expect(r.status).toBe(429);
    expect(r.headers.get("retry-after")).toBe("20");
    expect(recent.run).not.toHaveBeenCalled();
    const ok = deps({ lastScanAt: async () => 1_000_000 - MANUAL_SCAN_MIN_GAP_MS - 1 });
    expect((await makeManualScanHandler(ok)(post())).status).toBe(200);
  });
  it("202 when another scan holds the lock; 500 on failure", async () => {
    expect((await makeManualScanHandler(deps({ run: async () => summary({ skipped: "locked", scanned: 0 }) }))(post())).status).toBe(202);
    const r = await makeManualScanHandler(deps({ run: async () => { throw new Error("boom"); } }))(post());
    expect(r.status).toBe(500);
    expect((await r.json()).error).toBe("boom");
  });
});
