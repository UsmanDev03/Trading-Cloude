import { CONFIGS } from "./configs";
import { binomCdf, type ConfigResult, type HoldoutResult, type ResearchResult, type ScenarioRow } from "./evaluate";
import type { RTrade } from "./job";
import { SCENARIOS } from "./scenarios";
import { tradeStats } from "./stats";

const f = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : x.toFixed(d));
const sgn = (x: number | null | undefined, d = 2) => (x === null || x === undefined ? "n/a" : (x > 0 ? "+" : "") + x.toFixed(d));
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const csvCell = (v: string | number | null) => (v === null ? "" : typeof v === "number" ? String(v) : /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const csv = (head: string[], rows: (string | number | null)[][]) => [head.join(","), ...rows.map((r) => r.map(csvCell).join(","))].join("\r\n") + "\r\n";

export interface Live { n: number; wins: number; totalR: number; missed: number }
export const LIVE_SO_FAR: Live = { n: 12, wins: 2, totalR: -1.78, missed: 15 };

export function configsCsv(r: ResearchResult): string {
  return csv(["id", "label", "verdict", "dev_trades", "win_rate_pct", "avg_R", "total_R", "max_DD_R", "profit_factor", "lower_bound_adj", "lower_bound_90", ...SCENARIOS.map((s) => `avg_R_${s.id}`), "negative_years", "oos_pooled_avg_R", "oos_positive_folds", "fill_rate", "reasons"],
    r.configs.map((c) => [c.id, c.label, c.verdict, c.dev.n, c.dev.winRate, c.dev.avgR, c.dev.totalR, c.dev.maxDD, c.dev.profitFactor, c.lowerAdj, c.lowerCand,
      ...SCENARIOS.map((s) => c.scenarios[s.id].avgR), c.negativeYears.join(" "), c.oos.avgR, `${c.oos.positiveFolds}/${c.oos.countedFolds}`, r.fillRate[c.id], c.reasons.join("; ")]));
}

export function slicesCsv(r: ResearchResult): string {
  return csv(["dimension", "value", "trades", "win_rate_pct", "avg_R", "total_R", "upper_bound_90_adj"], r.slices.map((s) => [s.dimension, s.value, s.n, s.winRate, s.avgR, s.totalR, s.upper]));
}

/** The full descriptive table asked for in the brief: per (symbol, direction, setup, session, grade). Descriptive only; never used to decide. */
export function cellsCsv(trades: RTrade[]): string {
  const g = new Map<string, RTrade[]>();
  trades.forEach((t) => {
    const k = [t.symbol, t.f.dir > 0 ? "LONG" : "SHORT", t.f.type, t.f.session, t.f.grade].join("|");
    (g.get(k) ?? g.set(k, []).get(k)!).push(t);
  });
  const rows: (string | number | null)[][] = [];
  g.forEach((list, k) => {
    const s = tradeStats(list.map((x) => x.r));
    rows.push([...k.split("|"), s.n, s.winRate, s.avgR, s.totalR, s.maxDD, s.profitFactor, s.avgR, s.n >= 30 && s.totalR > 0 ? "yes" : "no"]);
  });
  rows.sort((a, b) => (b[5] as number) - (a[5] as number));
  return csv(["symbol", "direction", "setup", "session", "grade", "trade_count", "win_rate_pct", "avg_R", "total_R", "max_DD_R", "profit_factor", "expectancy_R", "naive_rule_would_allow"], rows);
}

const scenRow = (label: string, s: ScenarioRow) => `| ${label} | ${s.n} | ${f(s.winRate, 1)}% | ${sgn(s.avgR, 3)} | ${sgn(s.totalR, 1)} | ${f(s.maxDD, 1)} | ${s.profitFactor === null ? "n/a" : f(s.profitFactor)} |`;
const SCEN_HEAD = "| Scenario | Trades | Win rate | Avg R | Total R | Max DD (R) | Profit factor |\n|---|---|---|---|---|---|---|";

export function buildReport(r: ResearchResult, o: { nowIso: string; symbols: number; candles: number; from: number | null; to: number | null; demo: boolean; holdout: HoldoutResult | null; live?: Live; baseDevWinRate?: number }): string {
  const L: string[] = [];
  const live = o.live ?? LIVE_SO_FAR;
  const control = r.configs.find((c) => c.control)!;
  L.push(`# SMC filter research${o.demo ? " (DEMO RUN, NOT EVIDENCE)" : ""}`);
  if (o.demo) L.push(`> Demo data (a short fixture), so the gates cannot be met by design. This only shows the report format.`);
  L.push(`Generated ${o.nowIso}. ${o.symbols} coins, ${o.candles.toLocaleString()} candles, ${o.from ? day(o.from) : "?"} to ${o.to ? day(o.to) : "?"}.`);
  L.push(`Development period ${day(r.devStart)} to ${day(r.devEnd)}. **Hold-out (untouched until --final): from ${day(r.holdoutStart)}.**\n`);

  L.push(`## Verdict`);
  if (r.active) L.push(`**${r.active.id}: ${r.active.label}** passed every gate and is the active filter (${r.alternatives.length} other config(s) also passed).`);
  else {
    const cands = r.configs.filter((c) => c.verdict === "CANDIDATE");
    L.push(`**No filter passed every gate.** ${cands.length ? `${cands.length} looked promising before the multiple-testing correction (${cands.map((c) => c.id).join(", ")}): treat as leads for more data, not as edges.` : "None came close."} The scanner should not enforce an allowlist from this run.`);
  }
  L.push(`\nControl (no filter): ${control.dev.n} trades, win ${f(control.dev.winRate, 1)}%, avg ${sgn(control.dev.avgR, 3)}R, total ${sgn(control.dev.totalR, 1)}R, max DD ${f(control.dev.maxDD, 1)}R.`);

  L.push(`\n## Acceptance rule (fixed in advance)`);
  const ru = r.rules;
  L.push(`A pre-registered filter passes only if ALL hold on the development period:\n1. at least ${ru.minTrades} pooled trades;\n2. the weekly-clustered bootstrap lower bound of mean R is above 0 at one-sided ${(ru.alphaFamily * 100).toFixed(0)}% / 14 tests (Bonferroni);\n3. mean R is above 0 under the '${ru.gateScenario}' scenario (${SCENARIOS.find((s) => s.id === ru.gateScenario)?.label});\n4. no calendar year with >= ${ru.minYearTrades} trades has mean R <= 0;\n5. walk-forward (train ${ru.trainMonths}m, test ${ru.testMonths}m, expanding): pooled out-of-sample mean R > 0 and >= ${(ru.minPositiveFoldShare * 100).toFixed(0)}% of test folds (with >= ${ru.minFoldTrades} trades) positive.\n"CANDIDATE" = same gates but with the unadjusted ${(ru.alphaCandidate * 100).toFixed(0)}% bound.`);

  L.push(`\n## All pre-registered configs (development period, base scenario)`);
  L.push(`| Config | Verdict | Trades | Win % | Avg R | Total R | Max DD | LB adj | LB 90% | Avg R stress | Why not |\n|---|---|---|---|---|---|---|---|---|---|---|`);
  r.configs.forEach((c) => L.push(`| ${c.id} ${c.label} | ${c.control ? "control" : c.verdict} | ${c.dev.n} | ${f(c.dev.winRate, 1)} | ${sgn(c.dev.avgR, 3)} | ${sgn(c.dev.totalR, 1)} | ${f(c.dev.maxDD, 1)} | ${sgn(c.lowerAdj, 3)} | ${sgn(c.lowerCand, 3)} | ${sgn(c.scenarios[ru.gateScenario].avgR, 3)} | ${c.reasons.join("; ")} |`));

  const show: ConfigResult | null = r.active ?? r.configs.filter((c) => !c.control && c.dev.n >= ru.minTrades).sort((a, b) => b.lowerCand - a.lowerCand)[0] ?? null;
  if (show) {
    L.push(`\n## ${r.active ? "Active filter" : "Best-looking filter (NOT approved)"}: ${show.id} ${show.label}`);
    L.push(SCEN_HEAD);
    SCENARIOS.forEach((s) => L.push(scenRow(s.label, show.scenarios[s.id])));
    L.push(`\nPer year (development): ${show.years.map((y) => `${y.year}: ${y.n} trades, ${sgn(y.avgR, 3)}R`).join(" · ")}`);
    L.push(`\nWalk-forward folds:\n| Train ends | Test window | Train trades | Train LB 90% | Test trades | Test avg R |\n|---|---|---|---|---|---|`);
    show.folds.forEach((fd) => L.push(`| ${day(fd.trainEnd)} | ${day(fd.trainEnd)} to ${day(fd.testEnd)} | ${fd.trainN} | ${sgn(fd.trainLB, 3)} | ${fd.testN} | ${sgn(fd.testAvgR, 3)} |`));
  }

  L.push(`\n## Why the "n >= 30 and total R > 0 per cell" rule was not used`);
  const nv = r.naive;
  L.push(`Cells are (coin, direction, setup, session, grade): 720 possible cells for ~${control.dev.n} trades. Applying the rule on each training window and trading the chosen cells out of sample gave ${nv.pooledTestN} test trades with avg ${sgn(nv.pooledTestAvgR, 3)}R, against ${sgn(nv.baselineTestAvgR, 3)}R for taking every signal. Cells selected per fold: ${nv.cellsOnTrain.join(", ") || "none"}. The full per-cell table is in cells.csv (descriptive only).`);

  L.push(`\n## Blacklist (slices that are confidently losing, basis ${r.blacklistBasis}, multiple-testing adjusted)`);
  if (!r.blacklist.length) L.push(`None. No single coin, tier, direction, setup, session or grade slice is provably negative with the data available.`);
  else { L.push(`| Dimension | Value | Trades | Avg R | Upper bound |\n|---|---|---|---|---|`); r.blacklist.forEach((b) => L.push(`| ${b.dimension} | ${b.value} | ${b.n} | ${sgn(b.avgR, 3)} | ${sgn(b.upper, 3)} |`)); }

  L.push(`\n## Expected versus your live results`);
  const ref = r.active ?? control; // only an approved filter (or the unfiltered strategy) is a fair expectation
  const p = ref.dev.winRate / 100;
  if (control.dev.n > 0) {
    L.push(`Live so far: ${live.n} closed trades, ${live.wins} wins (${f((live.wins / live.n) * 100, 1)}%), ${sgn(live.totalR, 2)}R, ${live.missed} missed.`);
    L.push(`Backtest (${r.active ? r.active.id : "unfiltered control"}, development): ${ref.dev.n} trades, win rate ${f(p * 100, 1)}%, avg ${sgn(ref.dev.avgR, 3)}R. If that win rate were the true one, the chance of ${live.wins} or fewer wins in ${live.n} trades is ${f(binomCdf(live.wins, live.n, p) * 100, 1)}%. Fill rate in the backtest: ${f((r.fillRate[ref.id] ?? NaN) * 100, 0)}%; live: ${f((live.n / (live.n + live.missed)) * 100, 0)}%.`);
  }

  if (o.holdout) {
    const h = o.holdout;
    L.push(`\n## Hold-out result (${h.configId}, evaluated once)`);
    L.push(SCEN_HEAD);
    SCENARIOS.forEach((s) => L.push(scenRow(s.label, h.scenarios[s.id])));
    L.push(scenRow("Control (no filter), base", h.controlBase));
    L.push(`\nBase scenario 90% interval for mean R: ${sgn(h.baseLower90, 3)} to ${sgn(h.baseUpper90, 3)}.`);
  } else {
    L.push(`\n## Hold-out\nNot evaluated. Run with --final once you have reviewed this report; it can only be run once.`);
  }

  L.push(`\n## Caveats\n- Spot data, limit orders assumed filled at the level; the 'through' scenarios test that assumption. Slippage applies to stop and timeout exits only.\n- 20 coins move together: weekly clustering reduces, but does not remove, the overstatement of independent evidence.\n- The coin list is today's survivors; coins listed later contribute fewer years.\n- Filters are applied after detection, exactly as the live wrapper will.\n- This is paper-trading research, not financial advice.`);
  return L.join("\n") + "\n";
}
