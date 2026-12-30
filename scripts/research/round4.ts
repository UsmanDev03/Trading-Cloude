/* Round 4 script with proper walk-forward evaluation */
import { existsSync, readFileSync } from "node:fs";
import { decodeCandles } from "@/lib/research/binfmt";
import { TREND_CONFIGS } from "@/lib/research/trend-configs";
import { resampleCandles } from "@/lib/research/round2/resample";
import { trendTrades, costsOf } from "@/lib/research/round2/trend";
import { SCENARIOS } from "@/lib/research/scenarios";
import { DEFAULT_RULES, makeFolds, monthFloor } from "@/lib/research/evaluate";
import { clusterBootstrapMeans, quantile, tradeStats } from "@/lib/research/stats";
import { ensureDir, parseArgs, rootPath, writeText } from "./common";

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const coinsArg = typeof a.coins === "string" ? a.coins : (process.argv.includes('--all') ? "ADAUSDT,ATOMUSDT,AVAXUSDT,BCHUSDT,BNBUSDT,BTCUSDT,DOGEUSDT,DOTUSDT,ETCUSDT,ETHUSDT,LINKUSDT,LTCUSDT,NEARUSDT,PAXGUSDT,SHIBUSDT,SOLUSDT,SUIUSDT,TRXUSDT,UNIUSDT,XRPUSDT" : "BTCUSDT,ETHUSDT");
  const coins = coinsArg.split(",").map((s) => s.trim()).filter(Boolean);
  const dataDir = rootPath("research/data");
  const outDir = rootPath("research/out");
  ensureDir(outDir);

  if (!existsSync(dataDir)) {
    throw new Error(`no data in ${dataDir}`);
  }

  const DAY = 86400000;
  const rules = { ...DEFAULT_RULES };
  const baseScenario = SCENARIOS[0]; // base (0.12% fee)
  const stressScenario = SCENARIOS.find((s) => s.id === "stress") || SCENARIOS[0];

  const results: any[] = [];

  for (const cfg of TREND_CONFIGS) {
    if (cfg.id === "C00") continue;
    let allTrades: { t: number; exitT: number; r: number }[] = [];
    let stressTrades: { t: number; exitT: number; r: number }[] = [];

    for (const symbol of coins) {
      const binPath = `${dataDir}/${symbol}.bin`;
      if (!existsSync(binPath)) continue;
      const bin = readFileSync(binPath);
      const C = decodeCandles(bin);
      const bd = resampleCandles(C, DAY);

      if (cfg.trendRule) {
        const trs = trendTrades(bd, cfg.trendRule, costsOf(baseScenario));
        allTrades.push(...trs);
        const strs = trendTrades(bd, cfg.trendRule, costsOf(stressScenario));
        stressTrades.push(...strs);
      }
    }

    allTrades.sort((a, b) => a.exitT - b.exitT || a.t - b.t);
    stressTrades.sort((a, b) => a.exitT - b.exitT || a.t - b.t);

    const st = tradeStats(allTrades.map((x) => x.r));
    const stStress = tradeStats(stressTrades.map((x) => x.r));

    const keys = allTrades.map((x) => String(Math.floor((x.exitT + 3 * DAY) / (7 * DAY))));
    const boots = allTrades.length > 0 ? clusterBootstrapMeans(allTrades.map((x) => x.r), keys, { B: 2000, seed: 2026 }) : [];
    const lowerAdj = boots.length > 0 ? quantile(boots, rules.alphaFamily / 4) : 0;

    const byYear = new Map<number, number[]>();
    allTrades.forEach((x) => {
      const y = new Date(x.exitT).getUTCFullYear();
      if (!byYear.has(y)) byYear.set(y, []);
      byYear.get(y)!.push(x.r);
    });
    const posYears = Array.from(byYear.entries())
      .filter(([_, rs]) => rs.length >= 10 && rs.reduce((a, b) => a + b, 0) / rs.length > 0)
      .map(([y]) => y)
      .sort();

    // Walk-forward folds over dev trades
    const minT = allTrades.length ? Math.min(...allTrades.map((x) => x.t)) : 0;
    const maxT = allTrades.length ? Math.max(...allTrades.map((x) => x.exitT)) : 0;
    const folds = makeFolds(minT, maxT, rules);
    let positiveFolds = 0;
    let countedFolds = 0;
    folds.forEach((f) => {
      const testTrades = allTrades.filter((x) => x.t >= f.trainEnd && x.exitT < f.testEnd);
      if (testTrades.length >= rules.minFoldTrades) {
        countedFolds++;
        const avgR = testTrades.reduce((a, b) => a + b.r, 0) / testTrades.length;
        if (avgR > 0) positiveFolds++;
      }
    });

    const wfStr = `${positiveFolds}/${countedFolds}`;
    const wfPass = countedFolds >= rules.minFolds && (positiveFolds / countedFolds >= rules.minPositiveFoldShare);
    const pass = st.n >= rules.minTrades && st.avgR > 0 && stStress.avgR > 0 && lowerAdj > 0 && posYears.length > 0 && wfPass;

    results.push({
      id: cfg.id,
      label: cfg.label,
      n: st.n,
      winRate: st.winRate,
      avgR: st.avgR,
      stressAvgR: stStress.avgR,
      lowerAdj,
      posYears,
      wf: wfStr,
      verdict: pass ? "PASS" : "FAIL",
    });
  }

  const lines: string[] = [];
  lines.push(`# Round 4 Summary (Coins: ${coins.join(", ")})`);
  lines.push("");
  lines.push("| Config | Trades | Win% | Avg R | Stress Avg R | Bonferroni LB | Positive Years | Walk-Forward Folds | PASS/FAIL |");
  lines.push("|---|---|---|---|---|---|---|---|---|");

  results.forEach((c) => {
    lines.push(`| ${c.id}: ${c.label} | ${c.n} | ${c.winRate.toFixed(1)}% | ${c.avgR.toFixed(3)} | ${c.stressAvgR.toFixed(3)} | ${c.lowerAdj.toFixed(3)} | ${c.posYears.join(", ") || "none"} | ${c.wf} | ${c.verdict} |`);
  });

  const summaryContent = lines.join("\n") + "\n";
  const outPath = `${outDir}/round4-summary.md`;
  writeText(outPath, summaryContent);

  console.log(summaryContent);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
