/* Round 2: cost breakdown, random-entry test, exit study, higher timeframes, trend benchmark.
   Usage: npm run research:round2 [-- --jobs=4 --runs=1000 --holdout-months=9 --data=research/data --out=research/out/round2]
          npm run research:round2:demo */
import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { decodeCandles } from "@/lib/research/binfmt";
import { DEFAULT_RULES, monthFloor } from "@/lib/research/evaluate";
import { toSim, type CoinSim } from "@/lib/research/round2/nulltest";
import { aggregateRound2, type Round2Job } from "@/lib/research/round2/pipeline";
import { breakCsv, round2Report } from "@/lib/research/round2/report2";
import { parseCsvLine } from "@/lib/research/diagnose";
import { SYMBOLS } from "@/lib/smc/symbols";
import { ensureDir, makeDemoData, num, parseArgs, readJson, rootPath, str, writeText } from "./common";
import { runRound2File } from "./round2-worker";

function spawnJob(symbol: string, dataDir: string, outDir: string): Promise<void> {
  return new Promise((res, rej) => {
    const p = spawn(process.execPath, ["--import", "tsx", rootPath("scripts/research/round2-worker.ts"), symbol, dataDir, outDir], { stdio: "inherit" });
    p.on("exit", (c) => (c === 0 ? res() : rej(new Error(`${symbol} job failed (exit ${c})`))));
  });
}

/** does round 2's control reproduce the round-1 control (same data, same rules)? */
function reconcile(round1Csv: string, trades: number, avgR: number): string {
  if (!existsSync(round1Csv)) return "Round-1 results not found next to this run, so the control could not be reconciled.";
  const lines = readFileSync(round1Csv, "utf8").split(/\r?\n/).filter(Boolean);
  const head = parseCsvLine(lines[0]);
  const row = lines.map(parseCsvLine).find((r) => r[0] === "C00");
  if (!row) return "Round-1 configs.csv has no C00 row.";
  const n1 = Number(row[head.indexOf("dev_trades")]), a1 = Number(row[head.indexOf("avg_R")]);
  const ok = n1 === trades && Math.abs(a1 - avgR) < 1e-6;
  return `Control reconciliation with round 1: round 1 had ${n1} trades at ${a1.toFixed(4)}R; this run has ${trades} at ${avgR.toFixed(4)}R. ${ok ? "They match." : "They DIFFER: the data or code changed since round 1; treat this report with care."}`;
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const demo = !!a.demo;
  const dataDir = rootPath(demo ? "research/demo-data" : str(a, "data", "research/data"));
  const outDir = rootPath(demo ? "research/out-demo/round2" : str(a, "out", "research/out/round2"));
  const holdoutMonths = num(a, "holdout-months", demo ? 1 : 9);
  const jobs = Math.max(1, num(a, "jobs", 1));
  const runs = num(a, "runs", demo ? 100 : 1000);
  if (demo) makeDemoData(dataDir);
  if (!existsSync(dataDir)) throw new Error(`no data in ${dataDir}. Run: npm run research:download`);
  ensureDir(outDir);
  const symbols = readdirSync(dataDir).filter((f) => f.endsWith(".bin")).map((f) => f.slice(0, -4)).filter((s) => SYMBOLS.indexOf(s) >= 0).sort();
  if (!symbols.length) throw new Error(`no .bin files in ${dataDir}`);

  console.log(`Round 2 jobs for ${symbols.length} coin(s), ${jobs} at a time (about 45 s per coin on one core)...`);
  const queue = symbols.slice();
  const work = async () => {
    for (;;) {
      const s = queue.shift();
      if (!s) return;
      if (jobs === 1) { const r = runRound2File(s, dataDir, outDir); console.log(`  ${s}: ${r.cached ? "cached" : `${r.seconds.toFixed(0)} s`}`); }
      else await spawnJob(s, dataDir, outDir);
    }
  };
  await Promise.all(Array.from({ length: jobs }, work));

  const loaded = symbols.map((s) => readJson<{ job: Round2Job }>(`${outDir}/jobs/${s}.json`).job);
  const sims: Record<string, CoinSim> = {};
  symbols.forEach((s) => (sims[s] = toSim(decodeCandles(readFileSync(`${dataDir}/${s}.bin`)))));
  const maxTo = Math.max(...loaded.map((j) => j.to));
  const holdoutStart = monthFloor(maxTo - holdoutMonths * 30.4375 * 86400000);
  console.log(`Random-entry test: ${runs} runs x 2 modes...`);
  const rules = { ...DEFAULT_RULES, bootstrapB: num(a, "bootstrap", DEFAULT_RULES.bootstrapB) };
  const res = aggregateRound2({ jobs: loaded, sims, holdoutStart, rules, runs, seed: num(a, "seed", 20261230) });

  const rec = reconcile(rootPath(demo ? "research/out-demo/configs.csv" : "research/out/configs.csv"), res.control.dev.n, res.control.dev.avgR);
  writeText(`${outDir}/report-round2.md`, round2Report(res, { nowIso: new Date().toISOString(), demo, reconcile: rec, runs }));
  writeText(`${outDir}/breakdown.csv`, breakCsv(res));
  console.log(`\n${rec}\n`);
  res.decision.lines.forEach((l) => console.log(`- ${l}`));
  console.log(`\nReport: ${outDir}/report-round2.md`);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
