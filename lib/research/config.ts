/* config/allowlist.json: what the live scanner will enforce (Phase 2). One schema for the file and the DB row. */
import { z } from "zod";
import type { HoldoutResult, ResearchResult, ConfigResult, ScenarioRow } from "./evaluate";

const field = z.enum(["dir", "type", "grade", "score", "session", "htf384", "h4ema", "h4struct", "adx15", "adx4h", "feeR"]);
const prim = z.union([z.string(), z.number(), z.boolean()]);
export const clauseSchema = z.union([
  z.object({ field, op: z.literal("eq"), value: prim }),
  z.object({ field, op: z.literal("in"), value: z.array(z.union([z.string(), z.number()])).min(1) }),
  z.object({ field, op: z.enum(["gte", "gt", "lte", "lt"]), value: z.number() }),
]);
const specShape = z.object({ id: z.string(), label: z.string(), spec: z.array(clauseSchema) });
const rowShape = z.object({ n: z.number(), avgR: z.number(), totalR: z.number(), winRate: z.number(), profitFactor: z.number().nullable(), maxDD: z.number() });

export const allowlistSchema = z.object({
  schema: z.literal(1),
  version: z.string().min(3),
  created_at: z.string().datetime(),
  status: z.enum(["passed", "no_pass", "unresearched"]),
  note: z.string().optional(),
  data: z.object({ symbols: z.number(), from: z.string().nullable(), to: z.string().nullable(), candles: z.number(), sha256: z.string() }),
  holdout_start: z.string().datetime().nullable(),
  rules: z.record(z.union([z.number(), z.string()])),
  active: specShape.nullable(),
  alternatives: z.array(specShape),
  blacklist: z.array(z.object({ dimension: z.enum(["symbol", "tier", "dir", "type", "session", "grade"]), value: z.union([z.string(), z.number()]), n: z.number(), avgR: z.number(), upper: z.number() })),
  expectation: z.object({ dev: rowShape, stress: rowShape, lowerAdj: z.number(), lowerCand: z.number() }).nullable(),
  holdout: z.object({ configId: z.string(), scenarios: z.record(rowShape), baseLower90: z.number().nullable(), baseUpper90: z.number().nullable(), controlBase: rowShape }).nullable(),
});
export type AllowlistConfig = z.infer<typeof allowlistSchema>;

export function validateAllowlist(x: unknown): { ok: true; config: AllowlistConfig } | { ok: false; error: string } {
  const r = allowlistSchema.safeParse(x);
  return r.success ? { ok: true, config: r.data } : { ok: false, error: r.error.issues.map((i) => `${i.path.join(".") || "root"}: ${i.message}`).join("; ") };
}

export const UNRESEARCHED: AllowlistConfig = {
  schema: 1, version: "unresearched", created_at: "2026-12-29T00:00:00.000Z", status: "unresearched",
  note: "Placeholder. Run npm run research:run, review the report, then publish. Until then the scanner should not filter.",
  data: { symbols: 0, from: null, to: null, candles: 0, sha256: "" }, holdout_start: null, rules: {}, active: null, alternatives: [], blacklist: [], expectation: null, holdout: null,
};

const spec = (c: ConfigResult, specOf: Record<string, AllowlistConfig["alternatives"][number]["spec"]>) => ({ id: c.id, label: c.label, spec: specOf[c.id] });

export function buildAllowlist(
  r: ResearchResult,
  meta: { nowIso: string; version: string; symbols: number; candles: number; from: number | null; to: number | null; sha256: string; specs: Record<string, AllowlistConfig["alternatives"][number]["spec"]> },
  holdout: HoldoutResult | null,
): AllowlistConfig {
  const a = r.active;
  const rules: Record<string, number | string> = {};
  Object.keys(r.rules).forEach((k) => (rules[k] = (r.rules as unknown as Record<string, number | string>)[k]));
  const stressId = r.rules.gateScenario;
  const rowOf = (s: ScenarioRow): ScenarioRow => s;
  return {
    schema: 1, version: meta.version, created_at: meta.nowIso, status: a ? "passed" : "no_pass",
    note: a ? (holdout ? undefined : "Draft: hold-out not evaluated yet (run with --final).") : "No pre-registered filter passed every gate. Do not enforce an allowlist; review the report.",
    data: { symbols: meta.symbols, from: meta.from === null ? null : new Date(meta.from).toISOString(), to: meta.to === null ? null : new Date(meta.to).toISOString(), candles: meta.candles, sha256: meta.sha256 },
    holdout_start: new Date(r.holdoutStart).toISOString(), rules,
    active: a ? spec(a, meta.specs) : null,
    alternatives: r.alternatives.map((c) => spec(c, meta.specs)),
    blacklist: r.blacklist.map((b) => ({ dimension: b.dimension, value: b.value, n: b.n, avgR: b.avgR, upper: b.upper })),
    expectation: a ? { dev: rowOf(a.dev), stress: rowOf(a.scenarios[stressId]), lowerAdj: a.lowerAdj, lowerCand: a.lowerCand } : null,
    holdout,
  };
}

/* ---- publishing to the database (scanner_config table) ---- */
export interface ConfigDb {
  insert(row: { version: string; config: AllowlistConfig }): Promise<{ error?: string; duplicate?: boolean }>;
  activate(version: string): Promise<{ error?: string }>;
}
export async function publishAllowlist(db: ConfigDb, raw: unknown): Promise<{ ok: boolean; message: string }> {
  const v = validateAllowlist(raw);
  if (!v.ok) return { ok: false, message: `invalid config: ${v.error}` };
  if (v.config.status === "unresearched") return { ok: false, message: "refusing to publish the unresearched placeholder" };
  const ins = await db.insert({ version: v.config.version, config: v.config });
  if (ins.error) return { ok: false, message: `insert failed: ${ins.error}` };
  const act = await db.activate(v.config.version);
  if (act.error) return { ok: false, message: `activate failed: ${act.error}` };
  return { ok: true, message: `${ins.duplicate ? "already stored, " : ""}activated ${v.config.version} (${v.config.status})` };
}
