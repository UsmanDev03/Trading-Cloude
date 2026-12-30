import { NextResponse } from "next/server";
import { sendTradeEmail } from "@/lib/alerts/email";
import type { NewSignal } from "@/lib/scanner/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

async function handle(req: Request) {
  const secret = process.env.SCAN_SECRET;
  if (!secret) return NextResponse.json({ error: "SCAN_SECRET is not configured" }, { status: 503 });

  const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? req.headers.get("x-scan-secret");
  if (auth !== secret) return NextResponse.json({ error: "unauthorized" }, { status: 401 });

  try {
    const dummySignal: NewSignal = {
      symbol: "BTCUSDT",
      timeframe: "1d",
      dir: 1,
      signal_time: new Date().toISOString(),
      candle_index: 100,
      entry: 50000,
      stop_loss: 49000,
      take_profit: 52000,
      stop_dist: 1000,
      rr: 2,
      setup_type: "FVG",
      grade: "A",
      score: 8,
      level_name: "PDH",
      level_price: 49500,
      target_name: "PDH Target",
      killzone: "London",
      why: ["Test 1", "Test 2"],
      status: "pending",
      filled_at: null,
      exit_time: null,
      r_multiple: null,
      fee_r: null,
      fee_pct: 0.04,
      max_fee_r: 0.02,
      alert_read_at: null,
    };

    await sendTradeEmail(dummySignal);
    return NextResponse.json({ sent: true }, { status: 200 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
