import { NextResponse } from "next/server";
import { runDailyScan } from "@/lib/scanner/run-daily";
import { createSupabaseStore } from "@/lib/scanner/supabaseStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function handle(req: Request) {
  const secret = process.env.SCAN_SECRET;
  if (!secret) return NextResponse.json({ error: "SCAN_SECRET is not configured" }, { status: 503 });

  const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.headers.get("x-scan-secret");
  if (auth !== secret) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return NextResponse.json({ error: "Supabase not configured" }, { status: 500 });

  try {
    const summary = await runDailyScan({
      store: createSupabaseStore(url, key),
    });
    return NextResponse.json(summary, { status: 200 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
