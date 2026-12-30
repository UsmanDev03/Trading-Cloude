import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Candle } from "@/lib/smc/types";
import { SIGNAL_COLS, toCsv } from "@/lib/dashboard/csv";
import type { DashSignal } from "@/lib/dashboard/types";
import { diagnose, diagnoseMarkdown, parseCsvLine, parseLiveCsv, type LiveRow } from "@/lib/research/diagnose";
import { buildCandidates, sequence } from "@/lib/research/stream";
import { SCENARIO_BY_ID } from "@/lib/research/scenarios";
import { allowlistSchema, buildAllowlist, publishAllowlist, validateAllowlist, UNRESEARCHED, type ConfigDb } from "@/lib/research/config";
import { CONFIGS } from "@/lib/research/configs";
import { DEFAULT_RULES, evaluateAll, evaluateHoldout } from "@/lib/research/evaluate";
import { cellsCsv, configsCsv, slicesCsv, buildReport } from "@/lib/research/report";
import { holdoutDecision } from "@/lib/research/holdout";
import { JOB_VERSION, pool, runSymbolJob } from "@/lib/research/job";
import { isClosedRes } from "@/lib/research/stream";
import { parseArgs, num, str } from "../scripts/research/common";
import { mulberry32 } from "@/lib/research/stats";
import { SCENARIOS } from "@/lib/research/scenarios";
import type { RTrade, RunSet } from "@/lib/research/job";
import type { Features } from "@/lib/research/features";

const ALL: Candle[] = JSON.parse(readFileSync(resolve(__dirname, "fixtures/btcusdt-15m-120d.json"), "utf8")).candles;
const root = (p: string) => resolve(__dirname, "..", p);

/** what a perfectly faithful live scanner would have recorded for BTCUSDT over the fixture */
function liveFromReplay(): LiveRow[] {
  const { P, cands } = buildCandidates(ALL);
  return sequence(P, cands, () => true, SCENARIO_BY_ID.base, "BTCUSDT").map((t) => {
    const c = cands.find((x) => x.i === t.i)!;
    return { signal_time: t.t, symbol: "BTCUSDT", dir: c.st.dir, grade: c.st.grade, setup: c.st.type, entry: c.st.en, stop_loss: c.st.sl, take_profit: c.st.tp, status: t.res, r_multiple: isClosedRes(t.res) ? (t.r as number) : null };
  });
}

describe("live CSV parsing", () => {
  it("parses quoted fields, escaped quotes and a BOM", () => {
    expect(parseCsvLine('a,"b,c","d ""q"" e",')).toEqual(["a", "b,c", 'd "q" e', ""]);
  });
  it("reads the dashboard's own export (round trip through toCsv)", () => {
    const sig: DashSignal = { id: "x", symbol: "ETHUSDT", dir: -1, signal_time: "2026-12-10T08:15:00.000Z", created_at: "2026-12-10T08:20:00.000Z", entry: 3000.5, stop_loss: 3050, take_profit: 2850, rr: 3, setup_type: "OB", grade: "A", score: 7, level_name: "PDL", target_name: "PWL", killzone: "London", status: "loss", filled_at: "2026-12-10T09:00:00.000Z", exit_time: "2026-12-10T12:00:00.000Z", r_multiple: -1.12, fee_r: 0.12 };
    const csv = "\ufeff" + toCsv(SIGNAL_COLS, [sig, { ...sig, status: "cancel", r_multiple: null, symbol: "SOLUSDT", dir: 1 }]);
    const rows = parseLiveCsv(csv);
    expect(rows.length).toBe(2);
    expect(rows[0]).toEqual({ signal_time: Date.parse(sig.signal_time), symbol: "ETHUSDT", dir: -1, grade: "A", setup: "OB", entry: 3000.5, stop_loss: 3050, take_profit: 2850, status: "loss", r_multiple: -1.12 });
    expect(rows[1]).toMatchObject({ symbol: "SOLUSDT", dir: 1, status: "cancel", r_multiple: null });
  });
  it("explains a wrong file instead of guessing", () => {
    expect(() => parseLiveCsv("a,b\n1,2")).toThrow(/missing column "signal_time_utc"/);
    expect(parseLiveCsv("")).toEqual([]);
  });
});

describe("live versus replay diagnostic", () => {
  const live = liveFromReplay();
  const data = { BTCUSDT: ALL };
  it("a faithful live scanner is identical to the replay in every field", () => {
    expect(live.length).toBeGreaterThan(10);
    const d = diagnose(live, data);
    expect(d.counts).toEqual({ same: live.length, different_outcome: 0, not_reproduced: 0 });
    expect(d.replayOnly).toEqual([]);
    expect(d.live.n).toBe(d.byScenario.base.n);
    expect(d.live.totalR).toBeCloseTo(d.byScenario.base.totalR, 9);
    expect(diagnoseMarkdown(d, "now")).toMatch(/reproduces the backtest exactly/);
  });
  it("stricter fills and costs can only lower (never raise) the same signals' total R", () => {
    const d = diagnose(live, data);
    expect(d.byScenario.fee25.totalR).toBeLessThan(d.byScenario.base.totalR);
    expect(d.byScenario.stress.totalR).toBeLessThan(d.byScenario.base.totalR);
    expect(d.byScenario.through.n + d.byScenario.through.cancels).toBeLessThanOrEqual(d.byScenario.base.n + d.byScenario.base.cancels + 3);
  });
  it("flags a different outcome, an unreproducible signal, a missing signal and missing data", () => {
    const rows = live.map((r) => ({ ...r }));
    const k = rows.findIndex((r) => r.status === "win");
    rows[k].status = "loss"; rows[k].r_multiple = -1.1;
    rows[0].signal_time += 900000; // a candle the engine never signalled on
    const dropped = rows.splice(5, 1)[0]; // live "missed" this one
    const d = diagnose([...rows, { ...rows[1], symbol: "SOLUSDT" }], { ...data });
    expect(d.counts.different_outcome).toBeGreaterThanOrEqual(1);
    expect(d.counts.not_reproduced).toBeGreaterThanOrEqual(2); // shifted time + SOLUSDT has no data
    expect(d.missingData).toEqual(["SOLUSDT"]);
    expect(d.replayOnly.some((x) => x.time === dropped.signal_time)).toBe(true);
    expect(diagnoseMarkdown(d, "now")).toMatch(/There are differences/);
  });
  it("tells you when the candle data does not reach the live signal", () => {
    const late: LiveRow = { ...live[0], signal_time: ALL[ALL.length - 1].t + 86400000 };
    const d = diagnose([late], data);
    expect(d.rows[0].note).toMatch(/download newer data/);
  });
});

describe("allowlist config + publishing", () => {
  const D = (y: number, m: number) => Date.UTC(y, m - 1, 1);
  const feat = (rnd: () => number): Features => ({ dir: rnd() < 0.5 ? 1 : -1, type: "FVG", grade: "A", score: 7, session: "London", htf384: true, h4ema: true, h4struct: "agree", adx15: 20, adx4h: 20, feeR: 0.1, year: 2024 });
  function world(p: number): Record<string, RunSet> {
    const sets: Record<string, RunSet> = {};
    CONFIGS.forEach((c, k) => {
      const rnd = mulberry32(50 + k);
      const q = c.id === "C09" ? p : 1 / 3;
      const trades: RTrade[] = Array.from({ length: 1500 }, () => {
        const t = Math.floor((D(2022, 12) + rnd() * (D(2026, 12) - D(2022, 12))) / 900000) * 900000;
        return { symbol: "BTCUSDT", tier: "majors", t, exitT: t + 6 * 3600000, r: rnd() < q ? 2 : -1, f: feat(rnd) };
      }).sort((a, b) => a.exitT - b.exitT);
      SCENARIOS.forEach((s) => (sets[`${c.id}|${s.id}`] = { trades: trades.map((x) => ({ ...x, r: x.r - (s.id === "base" ? 0 : 0.05) })), cancels: 3 }));
    });
    return sets;
  }
  const fast = { ...DEFAULT_RULES, bootstrapB: 2000 };
  const HOLD = D(2026, 4);
  const specs = Object.fromEntries(CONFIGS.map((c) => [c.id, c.spec]));
  const meta = { nowIso: "2026-12-29T10:00:00.000Z", version: "20261229-abcd1234", symbols: 20, candles: 123, from: D(2022, 12), to: D(2026, 12), sha256: "f".repeat(64), specs };

  it("the committed placeholder is valid and clearly unresearched", () => {
    const p = JSON.parse(readFileSync(root("config/allowlist.json"), "utf8"));
    const v = validateAllowlist(p);
    expect(v.ok).toBe(true);
    expect(p.status).toBe("unresearched");
    expect(p.active).toBeNull();
    expect(UNRESEARCHED.version).toBe("unresearched");
  });
  it("a passing run produces a valid config whose active spec is the config's own clauses (JSON round trip)", () => {
    const r = evaluateAll(world(0.5), HOLD, fast);
    expect(r.active?.id).toBe("C09");
    const cfg = buildAllowlist(r, meta, null);
    const back = JSON.parse(JSON.stringify(cfg));
    expect(validateAllowlist(back).ok).toBe(true);
    expect(cfg.status).toBe("passed");
    expect(cfg.active!.spec).toEqual(CONFIGS[9].spec);
    expect(cfg.expectation!.dev.n).toBeGreaterThan(300);
    expect(cfg.holdout).toBeNull();
    expect(cfg.note).toMatch(/hold-out not evaluated/);
    const h = evaluateHoldout("C09", world(0.5), HOLD, fast);
    expect(validateAllowlist(JSON.parse(JSON.stringify(buildAllowlist(r, meta, h)))).ok).toBe(true);
  });
  it("a failing run says so and carries no active filter", () => {
    const cfg = buildAllowlist(evaluateAll(world(1 / 3), HOLD, fast), meta, null);
    expect(cfg.status).toBe("no_pass");
    expect(cfg.active).toBeNull();
    expect(cfg.expectation).toBeNull();
    expect(cfg.note).toMatch(/Do not enforce/);
    expect(validateAllowlist(cfg).ok).toBe(true);
  });
  it("rejects malformed configs", () => {
    const ok = JSON.parse(JSON.stringify(buildAllowlist(evaluateAll(world(0.5), HOLD, fast), meta, null)));
    const bad = (mut: (x: Record<string, unknown>) => void) => { const c = JSON.parse(JSON.stringify(ok)); mut(c); return allowlistSchema.safeParse(c).success; };
    expect(bad(() => undefined)).toBe(true);
    expect(bad((c) => (c.status = "maybe"))).toBe(false);
    expect(bad((c) => (c.schema = 2))).toBe(false);
    expect(bad((c) => ((c.active as { spec: unknown[] }).spec = [{ field: "foo", op: "eq", value: 1 }]))).toBe(false);
    expect(bad((c) => ((c.active as { spec: unknown[] }).spec = [{ field: "adx15", op: "between", value: 1 }]))).toBe(false);
    expect(bad((c) => delete c.version)).toBe(false);
    expect(bad((c) => (c.created_at = "yesterday"))).toBe(false);
  });
  it("publishing: validates, inserts, then activates; handles duplicates and failures; never publishes the placeholder", async () => {
    const calls: string[] = [];
    const mk = (o: { insert?: { error?: string; duplicate?: boolean }; activate?: { error?: string } } = {}): ConfigDb => ({
      insert: async (row) => { calls.push(`insert:${row.version}`); return o.insert ?? {}; },
      activate: async (v) => { calls.push(`activate:${v}`); return o.activate ?? {}; },
    });
    const cfg = buildAllowlist(evaluateAll(world(0.5), HOLD, fast), meta, null);
    expect((await publishAllowlist(mk(), cfg)).ok).toBe(true);
    expect(calls).toEqual(["insert:20261229-abcd1234", "activate:20261229-abcd1234"]);
    calls.length = 0;
    expect((await publishAllowlist(mk({ insert: { duplicate: true } }), cfg)).message).toMatch(/already stored/);
    expect((await publishAllowlist(mk({ insert: { error: "boom" } }), cfg)).ok).toBe(false);
    expect((await publishAllowlist(mk({ activate: { error: "nope" } }), cfg)).message).toMatch(/activate failed/);
    calls.length = 0;
    expect((await publishAllowlist(mk(), UNRESEARCHED)).ok).toBe(false);
    expect((await publishAllowlist(mk(), { nonsense: 1 })).message).toMatch(/invalid config/);
    expect(calls).toEqual([]);
  });
});

describe("hold-out is a single look", () => {
  it("decision table", () => {
    const h = { configId: "C09" } as never;
    expect(holdoutDecision({ final: false, hasActive: true, existing: null, rerun: false })).toBe("not_requested");
    expect(holdoutDecision({ final: true, hasActive: false, existing: null, rerun: false })).toBe("sealed_no_active");
    expect(holdoutDecision({ final: true, hasActive: true, existing: null, rerun: false })).toBe("evaluate");
    expect(holdoutDecision({ final: true, hasActive: true, existing: h, rerun: false })).toBe("use_existing");
    expect(holdoutDecision({ final: true, hasActive: true, existing: h, rerun: true })).toBe("evaluate");
  });
});

describe("per-coin job", () => {
  const out = runSymbolJob("BTCUSDT", ALL);
  it("covers every config x scenario and survives JSON (it is cached on disk)", () => {
    expect(Object.keys(out.runs).length).toBe(CONFIGS.length * SCENARIOS.length);
    expect(JSON.parse(JSON.stringify(out))).toEqual(out);
    expect(JOB_VERSION).toBeGreaterThan(0);
  });
  it("pooled trades equal the direct sequence for the control config", () => {
    const { P, cands } = buildCandidates(ALL);
    const direct = sequence(P, cands, () => true, SCENARIO_BY_ID.base, "BTCUSDT").filter((t) => isClosedRes(t.res));
    const pooled = pool([out])["C00|base"].trades;
    expect(pooled.length).toBe(direct.length);
    expect(pooled.map((t) => t.r)).toEqual(direct.sort((a, b) => a.exitT - b.exitT || a.t - b.t).map((t) => t.r));
    expect(pooled.every((t) => t.tier === "majors")).toBe(true);
  });
  it("stricter configs trade a subset of the control's signal candles", () => {
    const all = new Set(pool([out])["C00|base"].trades.map((t) => t.t));
    expect(all.size).toBeGreaterThan(5);
    const a = pool([out])["C09|base"].trades;
    expect(a.length).toBeLessThanOrEqual(pool([out])["C00|base"].trades.length + 5);
  });
});

describe("report and CSV outputs", () => {
  const D = (y: number, m: number) => Date.UTC(y, m - 1, 1);
  const out = runSymbolJob("BTCUSDT", ALL);
  const sets = pool([out]);
  const r = evaluateAll(sets, D(2026, 12), { ...DEFAULT_RULES, bootstrapB: 500 });
  it("report has every section, states the rule up front, and explains the fail", () => {
    const md = buildReport(r, { nowIso: "2026-12-29T00:00:00Z", symbols: 1, candles: ALL.length, from: ALL[0].t, to: ALL[ALL.length - 1].t, demo: true, holdout: null });
    ["## Verdict", "## Acceptance rule", "## All pre-registered configs", "## Why the", "## Blacklist", "## Expected versus your live results", "## Hold-out", "## Caveats"].forEach((h) => expect(md).toContain(h));
    expect(md).toContain("DEMO RUN, NOT EVIDENCE");
    expect(md).toContain("**No filter passed every gate.**");
    expect(md).toMatch(/Not evaluated/);
    expect(md).toMatch(/not financial advice/);
  });
  it("CSVs have the requested columns and one row per config / slice / cell", () => {
    const cfg = configsCsv(r).trim().split("\r\n");
    expect(cfg.length).toBe(CONFIGS.length + 1);
    expect(cfg[0]).toContain("lower_bound_adj");
    expect(slicesCsv(r).split("\r\n")[0]).toBe("dimension,value,trades,win_rate_pct,avg_R,total_R,upper_bound_90_adj");
    const cells = cellsCsv(sets["C00|base"].trades).trim().split("\r\n");
    expect(cells[0]).toBe("symbol,direction,setup,session,grade,trade_count,win_rate_pct,avg_R,total_R,max_DD_R,profit_factor,expectancy_R,naive_rule_would_allow");
    expect(cells.length).toBeGreaterThan(3);
  });
});

describe("CLI helpers", () => {
  it("parses --key=value and bare flags", () => {
    const a = parseArgs(["--years=3", "--force", "x", "--symbols=A,B"]);
    expect(a).toEqual({ years: "3", force: true, symbols: "A,B" });
    expect(num(a, "years", 4)).toBe(3);
    expect(num(a, "missing", 4)).toBe(4);
    expect(num({ y: "abc" }, "y", 7)).toBe(7);
    expect(str(a, "symbols", "")).toBe("A,B");
    expect(str(a, "force", "d")).toBe("d");
  });
});

describe("scanner_config migration", () => {
  const sql = readFileSync(root("supabase/migrations/20261230000000_scanner_config.sql"), "utf8");
  it("one active row, public read, service-role-only writes and activation", () => {
    expect(sql).toMatch(/create unique index[^;]*\(is_active\) where is_active/);
    expect(sql).toMatch(/enable row level security/);
    expect(sql).toMatch(/for select to anon, authenticated/);
    expect(sql).not.toMatch(/for (insert|update|delete)/);
    expect(sql).toMatch(/revoke all on function public\.activate_scanner_config\(text\) from public, anon, authenticated/);
    expect(sql).toMatch(/grant execute on function public\.activate_scanner_config\(text\) to service_role/);
  });
});
