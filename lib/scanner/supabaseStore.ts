import { createClient } from "@supabase/supabase-js";
import type { NewSignal, ScanHealth, ScanStore, SignalPatch, SignalRow } from "./types";

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

function normalize(r: Record<string, unknown>): SignalRow {
  const row = r as unknown as SignalRow;
  return {
    ...row,
    entry: Number(r.entry),
    stop_loss: Number(r.stop_loss),
    take_profit: Number(r.take_profit),
    stop_dist: Number(r.stop_dist),
    rr: Number(r.rr),
    level_price: Number(r.level_price),
    fee_pct: Number(r.fee_pct),
    max_fee_r: Number(r.max_fee_r),
    r_multiple: num(r.r_multiple),
    fee_r: num(r.fee_r),
    why: Array.isArray(r.why) ? (r.why as string[]) : [],
  };
}

/** Server-only store: uses the service-role key (bypasses RLS). Never import in client code. */
export function createSupabaseStore(url: string, serviceKey: string): ScanStore {
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  return {
    async acquireLock(owner, ttlSeconds) {
      const { data, error } = await db.rpc("acquire_scan_lock", { p_owner: owner, p_ttl_seconds: ttlSeconds });
      if (error) throw new Error(`lock: ${error.message}`);
      return data === true;
    },
    async releaseLock(owner) {
      const { error } = await db.rpc("release_scan_lock", { p_owner: owner });
      if (error) console.error("release lock failed:", error.message);
    },
    async loadActive() {
      const { data, error } = await db.from("signals").select("*").in("status", ["pending", "open"]);
      if (error) throw new Error(`loadActive: ${error.message}`);
      return (data ?? []).map((r) => normalize(r as Record<string, unknown>));
    },
    async loadCursors() {
      const { data, error } = await db.from("app_state").select("value").eq("key", "scan_cursors").maybeSingle();
      if (error) throw new Error(`loadCursors: ${error.message}`);
      return ((data?.value as Record<string, number> | undefined) ?? {}) as Record<string, number>;
    },
    async saveCursors(cursors) {
      const { error } = await db.from("app_state").upsert({ key: "scan_cursors", value: cursors }, { onConflict: "key" });
      if (error) throw new Error(`saveCursors: ${error.message}`);
    },
    async insertSignal(s: NewSignal) {
      const { error } = await db.from("signals").insert(s);
      if (!error) return true;
      if (error.code === "23505" && !error.message.includes("signals_one_active_per_symbol")) return false; // same (symbol, time, dir) already stored
      throw new Error(`insert ${s.symbol}: ${error.message}`);
    },
    async updateSignal(id: string, patch: SignalPatch) {
      const { error } = await db.from("signals").update(patch).eq("id", id);
      if (error) throw new Error(`update ${id}: ${error.message}`);
    },
    async loadHealth() {
      const { data, error } = await db.from("app_state").select("value").eq("key", "scan_health").maybeSingle();
      if (error) throw new Error(`loadHealth: ${error.message}`);
      const v = data?.value as ScanHealth | undefined;
      return v && v.last_scan_at ? v : null;
    },
    async saveHealth(h: ScanHealth) {
      const { error } = await db.from("app_state").upsert({ key: "scan_health", value: h }, { onConflict: "key" });
      if (error) throw new Error(`saveHealth: ${error.message}`);
    },
  };
}
