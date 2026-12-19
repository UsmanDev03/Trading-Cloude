import type { SupabaseClient } from "@supabase/supabase-js";
import { getBrowserClient } from "@/lib/supabase/client";
import type { ScanHealth } from "@/lib/scanner/types";
import type { ScanSummary } from "@/lib/scanner/run";
import type { CreateTrade } from "./manual-trade";
import type { DashSignal, DashboardData, ManualTrade } from "./types";

const SIGNAL_COLS =
  "id,symbol,dir,signal_time,created_at,entry,stop_loss,take_profit,rr,setup_type,grade,score,level_name,target_name,killzone,status,filled_at,exit_time,r_multiple,fee_r";
const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));

const normSignal = (r: Record<string, unknown>): DashSignal => ({
  ...(r as unknown as DashSignal),
  dir: Number(r.dir), entry: Number(r.entry), stop_loss: Number(r.stop_loss), take_profit: Number(r.take_profit),
  rr: Number(r.rr), score: Number(r.score), r_multiple: n(r.r_multiple), fee_r: n(r.fee_r),
});
const normTrade = (r: Record<string, unknown>): ManualTrade => ({
  ...(r as unknown as ManualTrade),
  dir: Number(r.dir), entry: Number(r.entry), stop_loss: Number(r.stop_loss),
  take_profit: n(r.take_profit), exit_price: n(r.exit_price), risk_amount: n(r.risk_amount), r_multiple: n(r.r_multiple),
});

/** Read-only (anon key, allowed by RLS). Latest 5000 signals is far more than the scanner will produce for a long time. */
export async function fetchDashboardData(db: SupabaseClient): Promise<DashboardData> {
  const [sig, tr, health] = await Promise.all([
    db.from("signals").select(SIGNAL_COLS).order("signal_time", { ascending: false }).limit(5000),
    db.from("trades").select("*").order("opened_at", { ascending: false }).limit(1000),
    db.from("app_state").select("value").eq("key", "scan_health").maybeSingle(),
  ]);
  if (sig.error) throw new Error(sig.error.message);
  if (tr.error) throw new Error(tr.error.message);
  if (health.error) throw new Error(health.error.message);
  return {
    signals: (sig.data ?? []).map((r) => normSignal(r as Record<string, unknown>)),
    trades: (tr.data ?? []).map((r) => normTrade(r as Record<string, unknown>)),
    health: (health.data?.value as ScanHealth | undefined)?.last_scan_at ? (health.data!.value as ScanHealth) : null,
  };
}

export interface DashboardDeps {
  load(): Promise<DashboardData>;
  createTrade(p: CreateTrade): Promise<void>;
  closeTrade(id: string, exitPrice: number): Promise<void>;
  deleteTrade(id: string): Promise<void>;
  scanNow(): Promise<ScanSummary>;
}

async function call<T>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
  return json as T;
}

export const defaultDeps: DashboardDeps = {
  async load() {
    const db = getBrowserClient();
    if (!db) throw new Error("Supabase is not configured (NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY).");
    return fetchDashboardData(db);
  },
  async createTrade(p) {
    await call("/api/trades", "POST", p);
  },
  async closeTrade(id, exitPrice) {
    await call(`/api/trades?id=${encodeURIComponent(id)}`, "PATCH", { exit_price: exitPrice });
  },
  async deleteTrade(id) {
    await call(`/api/trades?id=${encodeURIComponent(id)}`, "DELETE");
  },
  scanNow: () => call<ScanSummary>("/api/scan/manual", "POST", {}),
};
