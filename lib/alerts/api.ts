import type { SupabaseClient } from "@supabase/supabase-js";
import type { AlertSignal, AlertSnapshot } from "./types";

const COLS =
  "id,symbol,dir,signal_time,created_at,entry,stop_loss,take_profit,rr,setup_type,grade,score,status,r_multiple,alert_read_at";

function normalize(r: Record<string, unknown>): AlertSignal {
  return {
    ...(r as unknown as AlertSignal),
    dir: Number(r.dir),
    entry: Number(r.entry),
    stop_loss: Number(r.stop_loss),
    take_profit: Number(r.take_profit),
    rr: Number(r.rr),
    score: Number(r.score),
    r_multiple: r.r_multiple === null || r.r_multiple === undefined ? null : Number(r.r_multiple),
  };
}

/** Read-only: latest signals + exact unread count (anon key, allowed by RLS). */
export async function fetchAlerts(db: SupabaseClient, limit = 30): Promise<AlertSnapshot> {
  const [list, unread] = await Promise.all([
    db.from("signals").select(COLS).order("created_at", { ascending: false }).limit(limit),
    db.from("signals").select("id", { count: "exact", head: true }).is("alert_read_at", null),
  ]);
  if (list.error) throw new Error(list.error.message);
  if (unread.error) throw new Error(unread.error.message);
  return {
    items: (list.data ?? []).map((r) => normalize(r as Record<string, unknown>)),
    unreadCount: unread.count ?? 0,
  };
}

/** The only write the browser can do: mark alerts read through the RPC (null = all unread). */
export async function markAlertsRead(db: SupabaseClient, ids: string[] | null): Promise<number> {
  if (ids !== null && ids.length === 0) return 0;
  const { data, error } = await db.rpc("mark_alerts_read", { p_ids: ids });
  if (error) throw new Error(error.message);
  return Number(data ?? 0);
}
