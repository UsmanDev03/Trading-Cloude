import { makeTradesHandlers, supabaseTradeStore } from "@/lib/server/trades";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const h = makeTradesHandlers(supabaseTradeStore);
export const POST = h.POST;
export const PATCH = h.PATCH;
export const DELETE = h.DELETE;
