/* Shared by the form (client) and /api/trades (server): one set of rules. */
import { z } from "zod";
import { SYMBOLS } from "@/lib/smc/symbols";

const price = z.number().finite().positive().max(1e9);

export const createTradeSchema = z
  .object({
    signal_id: z.string().uuid().nullish(),
    symbol: z.string().refine((s) => SYMBOLS.indexOf(s) >= 0, "Unknown symbol"),
    dir: z.union([z.literal(1), z.literal(-1)]),
    entry: price,
    stop_loss: price,
    take_profit: price.nullish(),
    risk_amount: z.number().finite().positive().max(1e9).nullish(),
    opened_at: z.string().datetime({ offset: true }).nullish(),
    notes: z.string().max(500).nullish(),
  })
  .superRefine((v, ctx) => {
    const long = v.dir === 1;
    if (long ? v.stop_loss >= v.entry : v.stop_loss <= v.entry)
      ctx.addIssue({ code: "custom", path: ["stop_loss"], message: long ? "Stop must be below entry for a long" : "Stop must be above entry for a short" });
    if (v.take_profit != null && (long ? v.take_profit <= v.entry : v.take_profit >= v.entry))
      ctx.addIssue({ code: "custom", path: ["take_profit"], message: long ? "Target must be above entry for a long" : "Target must be below entry for a short" });
  });
export type CreateTrade = z.infer<typeof createTradeSchema>;

export const updateTradeSchema = z
  .object({
    exit_price: price.optional(),
    closed_at: z.string().datetime({ offset: true }).optional(),
    notes: z.string().max(500).nullish(),
  })
  .refine((v) => v.exit_price !== undefined || v.notes !== undefined, "Nothing to update");
export type UpdateTrade = z.infer<typeof updateTradeSchema>;

/** R multiple of a manual trade (gross of fees): (exit - entry) / risk, sign-adjusted for shorts. */
export function computeR(dir: number, entry: number, stop: number, exit: number): number {
  const risk = Math.abs(entry - stop);
  if (!risk) return 0;
  return Math.round(((dir * (exit - entry)) / risk) * 1e4) / 1e4;
}
