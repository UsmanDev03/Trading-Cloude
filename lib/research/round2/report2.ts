import type { ConfigResult, ScenarioRow } from "../evaluate";
import { SCENARIOS } from "../scenarios";
import type { BreakRow } from "./breakdown";
import type { Round2Result } from "./pipeline";

const f = (x: number | null | undefined, d = 2) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : x.toFixed(d));
const sg = (x: number | null | undefined, d = 3) => (x === null || x === undefined || !Number.isFinite(x) ? "n/a" : (x > 0 ? "+" : "") + x.toFixed(d));
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const csvc = (v: string | number | null) => (v === null ? "" : typeof v === "number" ? String(v) : /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

function breakTable(title: string, rows: BreakRow[], keyHead: string): string[] {
  const L = [`**${title}**`, `| ${keyHead} | Trades | Win % | Avg win | Avg loss | Break-even win % | Median stop % | Net R | Fee R | Gross R | Net R, fee 0.20% | Net R, stress |`, `|---|---|---|---|---|---|---|---|---|---|---|---|`];
  rows.forEach((r) => L.push(`| ${r.key} | ${r.n} | ${f(r.winRate, 1)} | ${f(r.avgWinR)}R | ${f(r.avgLossR)}R | ${f(r.breakEvenWinRate, 1)} | ${f(r.stopPct)} | ${sg(r.netR)} | ${f(r.feeR)} | ${sg(r.grossR)} | ${sg(r.extra.fee20)} | ${sg(r.extra.stress)} |`));
  return L;
}
const row = (label: string, s: ScenarioRow) => `| ${label} | ${s.n} | ${f(s.winRate, 1)}% | ${sg(s.avgR)} | ${sg(s.totalR, 1)} | ${f(s.maxDD, 1)} | ${s.profitFactor === null ? "n/a" : f(s.profitFactor)} |`;
const SH = "| Scenario | Trades | Win rate | Avg R | Total R | Max DD (R) | Profit factor |\n|---|---|---|---|---|---|---|";
function evalTable(list: ConfigResult[]): string[] {
  const L = [`| Variant | Verdict | Trades | Win % | Avg R | Avg R stress | LB adj | LB 90% | Why not |`, `|---|---|---|---|---|---|---|---|---|`];
  list.forEach((c) => L.push(`| ${c.id} ${c.label} | ${c.verdict} | ${c.dev.n} | ${f(c.dev.winRate, 1)} | ${sg(c.dev.avgR)} | ${sg(c.scenarios.stress.avgR)} | ${sg(c.lowerAdj)} | ${sg(c.lowerCand)} | ${c.reasons.join("; ")} |`));
  return L;
}

export function round2Report(r: Round2Result, o: { nowIso: string; demo: boolean; reconcile: string; runs: number }): string {
  const L: string[] = [];
  const d = r.decision, c = r.control;
  L.push(`# Round 2: trying to disprove the SMC 15m strategy${o.demo ? " (DEMO RUN, NOT EVIDENCE)" : ""}`);
  L.push(`Generated ${o.nowIso}. Development ${day(r.devStart)} to ${day(r.holdoutStart)}; the hold-out from ${day(r.holdoutStart)} is still sealed and not used anywhere below.`);
  L.push(`Multiple-testing family: 14 round-1 hypotheses + 9 new ones = ${r.rules.hypotheses}; a variant passes only with a lower bound above 0 at 5% / ${r.rules.hypotheses}.\n`);
  L.push(`## Decision`);
  d.lines.forEach((l) => L.push(`- ${l}`));
  L.push(`\n${o.reconcile}`);

  L.push(`\n## (a) Cost breakdown (control, development period)`);
  L.push(SH);
  SCENARIOS.forEach((s) => L.push(row(s.label, c.scenarios[s.id])));
  if (r.total) {
    const t = r.total;
    L.push(`\nOf the ${sg(t.netR)}R average per trade, fees take ${f(t.feeR)}R and the gross edge before fees is ${sg(t.grossR)}R. Break-even needs a ${f(t.breakEvenWinRate, 1)}% win rate; the strategy wins ${f(t.winRate, 1)}%. Even at zero fees the average would be ${sg(t.grossR)}R.`);
  }
  L.push("");
  L.push(...breakTable("By coin tier", r.tiers, "Tier"), "");
  L.push(...breakTable("By direction", r.dirs, "Direction"), "");
  L.push(...breakTable("By year (year the trade closed)", r.years, "Year"), "");
  L.push(...breakTable("By coin", r.symbols, "Coin"));

  const nr = r.nullRes;
  L.push(`\n## (b) Random-entry test (${o.runs} runs)`);
  L.push(`Same stop and target geometry, same fees, fills and one-trade-at-a-time rule, applied at random candles. If SMC timing carried information, its results would sit clearly above these.`);
  L.push(`| | Trades | Net R | Gross R | Gross R, null 5%-95% | p (gross) | p (net) |\n|---|---|---|---|---|---|---|`);
  L.push(`| **SMC (real)** | ${nr.real.n} | ${sg(nr.real.net)} | ${sg(nr.real.gross)} | | | |`);
  (["time", "timeDir"] as const).forEach((m) => {
    const x = nr.modes[m];
    L.push(`| Random timing${m === "timeDir" ? " and direction" : ", same direction"} | ${f(x.n, 0)} | ${sg(x.netMean)} | ${sg(x.grossMean)} | ${sg(x.grossP05)} to ${sg(x.grossP95)} | ${f(x.pGross, 3)} | ${f(x.pNet, 3)} |`);
  });
  L.push(`\np is the share of random runs that did at least as well as SMC (one-sided). Random times are drawn independently per coin, which understates how much real results co-move, so a small p here should be re-checked with clustering before being trusted.`);

  L.push(`\n## (c) Exit study: fixed targets`);
  L.push(...evalTable(r.exits));
  L.push(`\n## (d) Same SMC rules on higher timeframes`);
  L.push(`The engine's settings (20-bar entry window, 96-bar hold, pivot sizes) are in bars, so on 1H and 4H they scale in time. Exploratory, not tuned.`);
  L.push(...evalTable(r.htf));
  L.push(`\n## (e) Trend-following benchmark (long-only, 2 x ATR initial stop = 1R)`);
  L.push(...evalTable(r.trend));
  const rets = r.buyHold.map((b) => b.ret).sort((a, b) => a - b);
  if (rets.length) L.push(`\nContext: buy-and-hold over each coin's whole data, median ${f(rets[Math.floor(rets.length / 2)], 0)}% (min ${f(rets[0], 0)}%, max ${f(rets[rets.length - 1], 0)}%); coin list is today's survivors, so this flatters buy-and-hold.`);

  L.push(`\n## Caveats\n- Same development data as round 1, so the family is widened rather than reset; any pass must still survive the sealed hold-out.\n- Trend rules trade rarely: few trades per coin, so the gates (300 trades, walk-forward folds) can fail on sample size alone; read the trade counts.\n- Spot, long-only for the trend rules. 20 coins co-move; weekly clustering helps but does not remove this.\n- Paper-trading research, not financial advice.`);
  return L.join("\n") + "\n";
}

export function breakCsv(r: Round2Result): string {
  const head = ["group", "key", "trades", "win_rate_pct", "avg_win_R", "avg_loss_R", "break_even_win_pct", "median_stop_pct", "net_R", "fee_R", "gross_R", "net_R_fee20", "net_R_stress"];
  const rows: (string | number | null)[][] = [];
  ([["tier", r.tiers], ["direction", r.dirs], ["year", r.years], ["coin", r.symbols]] as [string, BreakRow[]][]).forEach(([g, list]) =>
    list.forEach((x) => rows.push([g, x.key, x.n, x.winRate, x.avgWinR, x.avgLossR, x.breakEvenWinRate, x.stopPct, x.netR, x.feeR, x.grossR, x.extra.fee20 ?? null, x.extra.stress ?? null])));
  return [head.join(","), ...rows.map((x) => x.map(csvc).join(","))].join("\r\n") + "\r\n";
}
