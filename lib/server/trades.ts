import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { computeR, createTradeSchema, updateTradeSchema } from "@/lib/dashboard/manual-trade";
import type { ManualTrade } from "@/lib/dashboard/types";
import { readJson, sameOrigin, supabaseServerEnv } from "./guard";

export interface TradeStore {
  hasOpenForSignal(signalId: string): Promise<boolean>;
  insert(row: Omit<ManualTrade, "id">): Promise<ManualTrade>;
  get(id: string): Promise<ManualTrade | null>;
  update(id: string, patch: Partial<ManualTrade>): Promise<ManualTrade>;
  remove(id: string): Promise<void>;
}

const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
const norm = (r: Record<string, unknown>): ManualTrade => ({
  ...(r as unknown as ManualTrade),
  entry: Number(r.entry), stop_loss: Number(r.stop_loss), dir: Number(r.dir),
  take_profit: num(r.take_profit), exit_price: num(r.exit_price), risk_amount: num(r.risk_amount), r_multiple: num(r.r_multiple),
});

export function supabaseTradeStore(): TradeStore | null {
  const env = supabaseServerEnv();
  if (!env) return null;
  const db = createClient(env.url, env.key, { auth: { persistSession: false, autoRefreshToken: false } });
  return {
    async hasOpenForSignal(signalId) {
      const { count, error } = await db.from("trades").select("id", { count: "exact", head: true }).eq("signal_id", signalId).eq("status", "open");
      if (error) throw new Error(error.message);
      return (count ?? 0) > 0;
    },
    async insert(row) {
      const { data, error } = await db.from("trades").insert(row).select("*").single();
      if (error) throw new Error(error.message);
      return norm(data as Record<string, unknown>);
    },
    async get(id) {
      const { data, error } = await db.from("trades").select("*").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      return data ? norm(data as Record<string, unknown>) : null;
    },
    async update(id, patch) {
      const { data, error } = await db.from("trades").update(patch).eq("id", id).select("*").single();
      if (error) throw new Error(error.message);
      return norm(data as Record<string, unknown>);
    },
    async remove(id) {
      const { error } = await db.from("trades").delete().eq("id", id);
      if (error) throw new Error(error.message);
    },
  };
}

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function makeTradesHandlers(getStore: () => TradeStore | null) {
  async function guarded(req: Request, fn: (store: TradeStore) => Promise<Response>): Promise<Response> {
    if (!sameOrigin(req)) return fail("Cross-origin requests are not allowed", 403);
    const store = getStore();
    if (!store) return fail("Supabase URL / service role key not configured", 500);
    try {
      return await fn(store);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return fail(msg, e instanceof SyntaxError || msg === "Request body too large" ? 400 : 500);
    }
  }

  return {
    POST: (req: Request) =>
      guarded(req, async (store) => {
        const parsed = createTradeSchema.safeParse(await readJson(req));
        if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "), 400);
        const v = parsed.data;
        if (v.signal_id && (await store.hasOpenForSignal(v.signal_id))) return fail("This signal already has an open logged trade", 409);
        const trade = await store.insert({
          signal_id: v.signal_id ?? null, symbol: v.symbol, dir: v.dir, entry: v.entry, stop_loss: v.stop_loss,
          take_profit: v.take_profit ?? null, exit_price: null, risk_amount: v.risk_amount ?? null, r_multiple: null,
          status: "open", opened_at: v.opened_at ?? new Date().toISOString(), closed_at: null, notes: v.notes ?? null,
        });
        return NextResponse.json({ trade }, { status: 201 });
      }),

    PATCH: (req: Request) =>
      guarded(req, async (store) => {
        const id = new URL(req.url).searchParams.get("id") ?? "";
        if (!UUID.test(id)) return fail("Invalid id", 400);
        const parsed = updateTradeSchema.safeParse(await readJson(req));
        if (!parsed.success) return fail(parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "), 400);
        const t = await store.get(id);
        if (!t) return fail("Trade not found", 404);
        const v = parsed.data;
        const patch: Partial<ManualTrade> = {};
        if (v.notes !== undefined) patch.notes = v.notes ?? null;
        if (v.exit_price !== undefined) {
          if (t.status === "closed") return fail("Trade is already closed", 409);
          patch.exit_price = v.exit_price;
          patch.r_multiple = computeR(t.dir, t.entry, t.stop_loss, v.exit_price);
          patch.status = "closed";
          patch.closed_at = v.closed_at ?? new Date().toISOString();
        }
        return NextResponse.json({ trade: await store.update(id, patch) });
      }),

    DELETE: (req: Request) =>
      guarded(req, async (store) => {
        const id = new URL(req.url).searchParams.get("id") ?? "";
        if (!UUID.test(id)) return fail("Invalid id", 400);
        if (!(await store.get(id))) return fail("Trade not found", 404);
        await store.remove(id);
        return NextResponse.json({ ok: true });
      }),
  };
}
