import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { selectSymbols } from "@/lib/scanner/select";
import { runScan } from "@/lib/scanner/run";
import { fetchClosedCandles } from "@/lib/scanner/candles";
import { createSupabaseStore } from "@/lib/scanner/supabaseStore";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

function authorized(req: Request, secret: string): boolean {
  const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const given = req.headers.get("x-scan-secret") ?? bearer ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function handle(req: Request) {
  const secret = process.env.SCAN_SECRET;
  if (!secret) return NextResponse.json({ error: "SCAN_SECRET is not configured" }, { status: 503 });
  if (!authorized(req, secret)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    return NextResponse.json({ error: "Supabase URL / service role key not configured" }, { status: 500 });
  }

  // ?symbols=A,B or ?batch=i&of=n splits a scan across several calls (serverless time limits)
  const sel = selectSymbols(new URL(req.url).searchParams);
  if ("error" in sel) return NextResponse.json({ error: sel.error }, { status: 400 });

  try {
    const summary = await runScan({
      store: createSupabaseStore(url, key),
      getCandles: fetchClosedCandles,
      symbols: sel.symbols,
      budgetMs: Number(process.env.SCAN_BUDGET_MS) || undefined,
    });
    return NextResponse.json(summary, { status: summary.skipped ? 202 : 200 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
