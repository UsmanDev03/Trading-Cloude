import { describe, it, expect, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AlertCenter, LAST_SEEN_KEY, POLL_MS, type CenterDeps } from "@/lib/alerts/center";
import { alertBody, alertTitle, batchSummary, statusText, timeAgo, ALERT_WARNING } from "@/lib/alerts/format";
import { fetchAlerts, markAlertsRead } from "@/lib/alerts/api";
import { BeepPlayer } from "@/lib/alerts/sound";
import { loadPrefs, savePrefs, createStorage } from "@/lib/alerts/prefs";
import type { AlertSignal, KeyValueStorage } from "@/lib/alerts/types";

let seq = 0;
const sig = (over: Partial<AlertSignal> = {}): AlertSignal => ({
  id: `s${++seq}`, symbol: "BTCUSDT", dir: 1, signal_time: "2026-12-19T10:00:00Z", created_at: "2026-12-19T10:05:00Z",
  entry: 64000, stop_loss: 63500, take_profit: 65500, rr: 3, setup_type: "FVG", grade: "A+", score: 8,
  status: "pending", r_multiple: null, alert_read_at: null, ...over,
});
const mem = (init: Record<string, string> = {}): KeyValueStorage & { data: Record<string, string> } => {
  const data = { ...init };
  return { data, get: (k) => (k in data ? data[k] : null), set: (k, v) => void (data[k] = v) };
};
const unread = (items: AlertSignal[]) => items.filter((a) => a.alert_read_at === null).length;

describe("format", () => {
  it("titles, bodies and status text", () => {
    expect(alertTitle(sig())).toBe("▲ LONG BTCUSDT · A+ FVG");
    expect(alertTitle(sig({ dir: -1, symbol: "ETHUSDT", grade: "B", setup_type: "OB" }))).toBe("▼ SHORT ETHUSDT · B OB");
    expect(alertBody(sig())).toBe("Entry 64000.00 · SL 63500.00 · TP 65500.00 · 3.0R target");
    expect(statusText(sig())).toBe("Waiting for entry");
    expect(statusText(sig({ status: "win", r_multiple: 2.87 }))).toBe("Target hit +2.9R");
    expect(statusText(sig({ status: "loss", r_multiple: -1.17 }))).toBe("Stop hit -1.2R");
    expect(statusText(sig({ status: "cancel" }))).toBe("Not filled");
    expect(statusText(sig({ status: "open" }))).toBe("Open: entry filled");
  });
  it("batch summary and time ago", () => {
    expect(batchSummary([sig()]).title).toContain("LONG BTCUSDT");
    const many = ["A", "B", "C", "D", "E", "F", "G"].map((s) => sig({ symbol: s + "USDT" }));
    const b = batchSummary(many);
    expect(b.title).toBe("7 new signals");
    expect(b.body.endsWith("…")).toBe(true);
    const now = Date.parse("2026-12-19T12:00:00Z");
    expect(timeAgo("2026-12-19T11:59:40Z", now)).toBe("just now");
    expect(timeAgo("2026-12-19T11:30:00Z", now)).toBe("30 min ago");
    expect(timeAgo("2026-12-19T09:00:00Z", now)).toBe("3 h ago");
    expect(timeAgo("2026-12-17T12:00:00Z", now)).toBe("2 d ago");
  });
  it("has the not-financial-advice / tab-open warning", () => {
    expect(ALERT_WARNING).toMatch(/not financial advice/i);
    expect(ALERT_WARNING).toMatch(/open in a browser tab/i);
  });
});

describe("AlertCenter", () => {
  function make(snaps: { items: AlertSignal[]; unreadCount?: number }[], extra: Partial<CenterDeps> = {}) {
    let n = 0;
    const onNew = vi.fn();
    const markRead = vi.fn(async () => 1);
    const storage = mem();
    const load = vi.fn(async () => {
      const s = snaps[Math.min(n++, snaps.length - 1)];
      return { items: s.items, unreadCount: s.unreadCount ?? unread(s.items) };
    });
    const c = new AlertCenter({ load, markRead, onNew, storage, now: () => Date.parse("2026-12-19T12:00:00Z"), ...extra });
    return { c, onNew, markRead, storage, load };
  }

  it("first load is a baseline: existing unread signals are shown but never toasted", async () => {
    const { c, onNew, storage } = make([{ items: [sig(), sig({ created_at: "2026-12-19T09:00:00Z" })] }]);
    await c.refresh();
    expect(onNew).not.toHaveBeenCalled();
    expect(c.state.unreadCount).toBe(2);
    expect(Number(storage.data[LAST_SEEN_KEY])).toBe(Date.parse("2026-12-19T10:05:00Z"));
  });

  it("a signal created after the baseline fires exactly once", async () => {
    const old = sig();
    const fresh = sig({ created_at: "2026-12-19T10:10:00Z", symbol: "SOLUSDT" });
    const { c, onNew } = make([{ items: [old] }, { items: [fresh, old] }, { items: [fresh, old] }]);
    await c.refresh();
    await c.refresh();
    await c.refresh();
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(onNew.mock.calls[0][0].map((a: AlertSignal) => a.symbol)).toEqual(["SOLUSDT"]);
  });

  it("very first signal ever (empty baseline) still alerts", async () => {
    const { c, onNew } = make([{ items: [] }, { items: [sig()] }]);
    await c.refresh();
    await c.refresh();
    expect(onNew).toHaveBeenCalledTimes(1);
  });

  it("signals already read elsewhere never fire; several new ones arrive oldest-first in one batch", async () => {
    const base = sig();
    const readElsewhere = sig({ created_at: "2026-12-19T10:06:00Z", alert_read_at: "2026-12-19T10:07:00Z" });
    const b = sig({ created_at: "2026-12-19T10:09:00Z", symbol: "BBB" });
    const a = sig({ created_at: "2026-12-19T10:08:00Z", symbol: "AAA" });
    const { c, onNew } = make([{ items: [base] }, { items: [b, a, readElsewhere, base] }]);
    await c.refresh();
    await c.refresh();
    expect(onNew).toHaveBeenCalledTimes(1);
    expect(onNew.mock.calls[0][0].map((x: AlertSignal) => x.symbol)).toEqual(["AAA", "BBB"]);
  });

  it("polls every 20 s and stops on stop()", async () => {
    vi.useFakeTimers();
    try {
      const { c, load } = make([{ items: [] }]);
      c.start();
      await vi.advanceTimersByTimeAsync(0);
      expect(load).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(POLL_MS * 3);
      expect(load).toHaveBeenCalledTimes(4);
      c.stop();
      await vi.advanceTimersByTimeAsync(POLL_MS * 3);
      expect(load).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps polling after an error, shows it, and clears it on recovery", async () => {
    let fail = true;
    const items = [sig()];
    const c = new AlertCenter({
      load: async () => {
        if (fail) throw new Error("network down");
        return { items, unreadCount: 1 };
      },
      markRead: async () => 1, onNew: () => undefined, storage: mem(),
    });
    await c.refresh();
    expect(c.state.error).toBe("network down");
    expect(c.state.loading).toBe(false);
    fail = false;
    await c.refresh();
    expect(c.state.error).toBeNull();
    expect(c.state.unreadCount).toBe(1);
  });

  it("does not overlap refreshes", async () => {
    let release: () => void = () => undefined;
    const load = vi.fn(() => new Promise<{ items: AlertSignal[]; unreadCount: number }>((r) => (release = () => r({ items: [], unreadCount: 0 }))));
    const c = new AlertCenter({ load, markRead: async () => 0, onNew: () => undefined, storage: mem() });
    const p1 = c.refresh();
    void c.refresh();
    expect(load).toHaveBeenCalledTimes(1);
    release();
    await p1;
  });

  it("markRead is optimistic, calls the RPC with the id, then re-syncs", async () => {
    const a = sig(), b = sig();
    const after = [{ ...a, alert_read_at: "x" }, b];
    const { c, markRead } = make([{ items: [a, b] }, { items: after, unreadCount: 1 }]);
    await c.refresh();
    const p = c.markRead([a.id]);
    expect(c.state.unreadCount).toBe(1); // optimistic, before the RPC resolves
    expect(c.state.items.find((i) => i.id === a.id)!.alert_read_at).not.toBeNull();
    await p;
    expect(markRead).toHaveBeenCalledWith([a.id]);
    expect(c.state.unreadCount).toBe(1);
  });

  it("markRead on an already-read alert does nothing", async () => {
    const a = sig({ alert_read_at: "2026-12-19T10:06:00Z" });
    const { c, markRead } = make([{ items: [a] }]);
    await c.refresh();
    await c.markRead([a.id]);
    expect(markRead).not.toHaveBeenCalled();
  });

  it("markAllRead sends null (all unread, including ones beyond the list) and zeroes the badge", async () => {
    const items = [sig(), sig()];
    const { c, markRead } = make([{ items, unreadCount: 57 }, { items: items.map((i) => ({ ...i, alert_read_at: "x" })), unreadCount: 0 }]);
    await c.refresh();
    expect(c.state.unreadCount).toBe(57);
    await c.markAllRead();
    expect(markRead).toHaveBeenCalledWith(null);
    expect(c.state.unreadCount).toBe(0);
  });

  it("rolls back and reports when marking read fails", async () => {
    const items = [sig(), sig()];
    const { c } = make([{ items }], { markRead: async () => { throw new Error("rpc denied"); } });
    await c.refresh();
    await c.markAllRead();
    expect(c.state.unreadCount).toBe(2);
    expect(unread(c.state.items)).toBe(2);
    expect(c.state.error).toContain("rpc denied");
  });

  it("a poll that finishes during an optimistic update cannot overwrite it", async () => {
    const a = sig();
    let release: () => void = () => undefined;
    const { c } = make([{ items: [a] }], {
      markRead: () => new Promise<number>((r) => (release = () => r(1))),
    });
    await c.refresh();
    const p = c.markRead([a.id]);
    await c.refresh(); // skipped while the write is in flight
    expect(c.state.unreadCount).toBe(0);
    release();
    await p;
  });
});

describe("alerts api (read-only select + RPC)", () => {
  function fakeDb(rows: unknown[], count: number, rpcResult: { data: unknown; error: { message: string } | null } = { data: 3, error: null }) {
    const calls: Record<string, unknown[]> = { is: [], order: [], limit: [], rpc: [], select: [] };
    const builder = (res: unknown) => {
      const b: Record<string, unknown> = {};
      b.select = (...a: unknown[]) => (calls.select.push(a), b);
      b.order = (...a: unknown[]) => (calls.order.push(a), b);
      b.limit = (...a: unknown[]) => (calls.limit.push(a), b);
      b.is = (...a: unknown[]) => (calls.is.push(a), b);
      b.then = (ok: (v: unknown) => unknown) => Promise.resolve(res).then(ok);
      return b;
    };
    let n = 0;
    const db = {
      from: (t: string) => {
        expect(t).toBe("signals");
        return n++ === 0 ? builder({ data: rows, error: null }) : builder({ count, error: null });
      },
      rpc: async (...a: unknown[]) => (calls.rpc.push(a), rpcResult),
    };
    return { db: db as unknown as SupabaseClient, calls };
  }

  it("fetches latest 30 newest-first + exact unread count, and coerces numeric strings", async () => {
    const { db, calls } = fakeDb([{ ...sig(), entry: "64000.5", stop_loss: "63500", take_profit: "65500", rr: "3.1", r_multiple: "1.25", dir: 1, score: "8" }], 5);
    const snap = await fetchAlerts(db);
    expect(snap.unreadCount).toBe(5);
    expect(snap.items[0].entry).toBe(64000.5);
    expect(snap.items[0].r_multiple).toBe(1.25);
    expect(calls.order[0]).toEqual(["created_at", { ascending: false }]);
    expect(calls.limit[0]).toEqual([30]);
    expect(calls.is[0]).toEqual(["alert_read_at", null]);
  });
  it("marks read through the RPC only (ids or null)", async () => {
    const { db, calls } = fakeDb([], 0);
    expect(await markAlertsRead(db, ["a", "b"])).toBe(3);
    expect(await markAlertsRead(db, null)).toBe(3);
    expect(calls.rpc).toEqual([["mark_alerts_read", { p_ids: ["a", "b"] }], ["mark_alerts_read", { p_ids: null }]]);
    expect(await markAlertsRead(db, [])).toBe(0);
    expect(calls.rpc.length).toBe(2);
  });
  it("surfaces database errors", async () => {
    const { db } = fakeDb([], 0, { data: null, error: { message: "boom" } });
    await expect(markAlertsRead(db, null)).rejects.toThrow("boom");
  });
});

describe("BeepPlayer (Web Audio)", () => {
  function fakeCtx(state: string) {
    const log: { f: number; t: number }[] = [];
    const ctx = {
      state, currentTime: 1, destination: {},
      resume: vi.fn(async () => { ctx.state = "running"; }),
      createOscillator: () => {
        const o = { type: "", frequency: { setValueAtTime: (f: number, t: number) => log.push({ f, t }) }, connect: vi.fn(), start: vi.fn(), stop: vi.fn() };
        return o;
      },
      createGain: () => ({ gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() }),
    };
    return { ctx, log };
  }
  it("is silent until unlocked by a gesture, then plays rising/falling two-tone beeps", async () => {
    const { ctx, log } = fakeCtx("suspended");
    const p = new BeepPlayer(() => ctx);
    expect(p.play("long")).toBe(false);
    p.unlock();
    await Promise.resolve();
    expect(ctx.resume).toHaveBeenCalled();
    expect(p.ready).toBe(true);
    expect(p.play("long")).toBe(true);
    expect(log.map((x) => x.f)).toEqual([660, 880]);
    log.length = 0;
    p.play("short");
    expect(log.map((x) => x.f)).toEqual([880, 660]);
  });
  it("does not throw when Web Audio is unavailable", () => {
    const p = new BeepPlayer(() => null);
    expect(p.unlock()).toBe(false);
    expect(p.play("test")).toBe(false);
  });
});

describe("prefs", () => {
  it("defaults to everything on, persists changes, survives corrupt data", () => {
    const s = mem();
    expect(loadPrefs(s)).toEqual({ sound: true, browser: true });
    savePrefs(s, { sound: false, browser: true });
    expect(loadPrefs(s)).toEqual({ sound: false, browser: true });
    expect(loadPrefs(mem({ "smc.alerts.prefs": "{not json" }))).toEqual({ sound: true, browser: true });
  });
  it("createStorage falls back to memory when localStorage throws", () => {
    const orig = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("blocked"); } });
    try {
      const s = createStorage();
      s.set("k", "v");
      expect(s.get("k")).toBe("v");
    } finally {
      if (orig) Object.defineProperty(globalThis, "localStorage", orig);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
