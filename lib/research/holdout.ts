import type { HoldoutResult } from "./evaluate";

export type HoldoutAction = "not_requested" | "sealed_no_active" | "use_existing" | "evaluate";

/** The hold-out is a single look: only for a config that passed on development data, and only once unless explicitly repeated. */
export function holdoutDecision(o: { final: boolean; hasActive: boolean; existing: HoldoutResult | null; rerun: boolean }): HoldoutAction {
  if (!o.final) return "not_requested";
  if (!o.hasActive) return "sealed_no_active";
  if (o.existing && !o.rerun) return "use_existing";
  return "evaluate";
}
