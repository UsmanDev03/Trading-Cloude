import { makeManualScanHandler, supabaseManualScanDeps } from "@/lib/server/manual-scan";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export const POST = makeManualScanHandler(supabaseManualScanDeps());
