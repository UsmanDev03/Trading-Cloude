import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { runScan, type ScanSummary } from "@/lib/scanner/run";
import { fetchClosedCandles } from "@/lib/scanner/candles";
import { createSupabaseStore } from "@/lib/scanner/supabaseStore";
import { sameOrigin, supabaseServerEnv } from "./guard";

export const MANUAL_SCAN_MIN_GAP_MS = 30_000;

export interface ManualScanDeps {
  configured(): boolean;
  lastScanAt(): Promise<number | null>;
  run(): Promise<ScanSummary>;
  now?: () => number;
}

export function supabaseManualScanDeps(): ManualScanDeps {
  return {
    configured: () => supabaseServerEnv() !== null,
    async lastScanAt() {
      const env = supabaseServerEnv()!;
      const db = createClient(env.url, env.key, { auth: { persistSession: false } });
      const { data } = await db.from("app_state").select("value").eq("key", "scan_health").maybeSingle();
      const t = (data?.value as { last_scan_at?: string | null } | undefined)?.last_scan_at;
      return t ? Date.parse(t) : null;
    },
    run() {
      const env = supabaseServerEnv()!;
      return runScan({ store: createSupabaseStore(env.url, env.key), getCandles: fetchClosedCandles });
    },
  };
}

/** "Scan now" button: same scan as the cron, but no secret in the browser. Rate-limited and lock-protected. */
export function makeManualScanHandler(deps: ManualScanDeps) {
  return async function POST(req: Request): Promise<Response> {
    if (!sameOrigin(req)) return NextResponse.json({ error: "Cross-origin requests are not allowed" }, { status: 403 });
    if (!deps.configured()) return NextResponse.json({ error: "Supabase URL / service role key not configured" }, { status: 500 });
    const now = (deps.now ?? Date.now)();
    try {
      const last = await deps.lastScanAt();
      if (last !== null && now - last < MANUAL_SCAN_MIN_GAP_MS) {
        const wait = Math.ceil((MANUAL_SCAN_MIN_GAP_MS - (now - last)) / 1000);
        return NextResponse.json({ error: `A scan just ran. Try again in ${wait} s.`, retryAfter: wait }, { status: 429, headers: { "Retry-After": String(wait) } });
      }
      const summary = await deps.run();
      return NextResponse.json(summary, { status: summary.skipped ? 202 : 200 });
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
    }
  };
}
