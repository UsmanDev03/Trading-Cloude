/* Pooled feature / walk-forward research over the cached candles.
   Usage: npm run research:run [-- --holdout-months=9 --jobs=4 --data=research/data --out=research/out --final]
          npm run research:demo      (tiny fixture, only shows the pipeline and report format) */
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { CONFIGS } from "@/lib/research/configs";
import { buildAllowlist } from "@/lib/research/config";
import { DEFAULT_RULES, devOf, evaluateAll, evaluateHoldout, monthFloor, type HoldoutResult } from "@/lib/research/evaluate";
import { holdoutDecision } from "@/lib/research/holdout";
import { pool, type JobOutput } from "@/lib/research/job";
import { LIVE_SO_FAR, buildReport, cellsCsv, configsCsv, slicesCsv } from "@/lib/research/report";
import { SYMBOLS } from "@/lib/smc/symbols";
import { ensureDir, makeDemoData, num, parseArgs, readJson, rootPath, sha256, str, writeText } from "./common";
import { runJobFile } from "./job-worker";

function spawnJob(symbol: string, dataDir: string, outDir: string): Promise<void> {
  return new Promise((res, rej) => {
    const p = spawn(process.execPath, ["--import", "tsx", rootPath("scripts/research/job-worker.ts"), symbol, dataDir, outDir], { stdio: "inherit" });
    p.on("exit", (c) => (c === 0 ? res() : rej(new Error(`${symbol} job failed (exit ${c})`))));
  });
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const demo = !!a.demo;
  const dataDir = rootPath(demo ? "research/demo-data" : str(a, "data", "research/data"));
  const outDir = rootPath(demo ? "research/out-demo" : str(a, "out", "research/out"));
  const holdoutMonths = num(a, "holdout-months", demo ? 1 : 9);
  const jobs = Math.max(1, num(a, "jobs", 1));
  if (demo) makeDemoData(dataDir);
  if (!existsSync(dataDir)) throw new Error(`no data in ${dataDir}. Run: npm run research:download`);
  ensureDir(outDir);

  const symbols = readdirSync(dataDir).filter((f) => f.endsWith(".bin")).map((f) => f.slice(0, -4)).filter((s) => SYMBOLS.indexOf(s) >= 0).sort();
  if (!symbols.length) throw new Error(`no .bin files in ${dataDir}`);
  if (!demo && symbols.length < SYMBOLS.length) console.warn(`WARNING: only ${symbols.length}/${SYMBOLS.length} coins have data (${SYMBOLS.filter((s) => symbols.indexOf(s) < 0).join(", ")}).`);

  // 1) per-coin signal streams (cached by data hash + code version)
  console.log(`Signal stream for ${symbols.length} coin(s), ${jobs} job(s)...`);
  const queue = symbols.slice();
  const t0 = Date.now();
  const work = async () => {
    for (;;) {
      const s = queue.shift();
      if (!s) return;
      if (jobs === 1) { const r = runJobFile(s, dataDir, outDir); console.log(`  ${s}: ${r.cached ? "cached" : `${r.seconds.toFixed(0)} s`}`); }
      else await spawnJob(s, dataDir, outDir);
    }
  };
  await Promise.all(Array.from({ length: jobs }, work));
  console.log(`  streams ready in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

  // 2) pool + evaluate
  const outputs = symbols.map((s) => readJson<{ output: JobOutput }>(`${outDir}/jobs/${s}.json`).output);
  const sets = pool(outputs);
  const maxTo = Math.max(...outputs.map((o) => o.to));
  const minFrom = Math.min(...outputs.map((o) => o.from));
  const holdoutStart = monthFloor(maxTo - holdoutMonths * 30.4375 * 86400000);
  const rules = { ...DEFAULT_RULES, bootstrapB: num(a, "bootstrap", DEFAULT_RULES.bootstrapB), gateScenario: str(a, "gate", DEFAULT_RULES.gateScenario) };
  const result = evaluateAll(sets, holdoutStart, rules);

  // 3) hold-out: one look, only for a config that passed on the development data
  const sealed = `${outDir}/holdout-result.json`;
  let holdout: HoldoutResult | null = existsSync(sealed) ? readJson<HoldoutResult>(sealed) : null;
  const action = holdoutDecision({ final: !!a.final, hasActive: !!result.active, existing: holdout, rerun: !!a["rerun-holdout"] });
  if (action === "sealed_no_active") console.log("Hold-out stays sealed: no config passed on the development data, so there is nothing to confirm.");
  else if (action === "use_existing") console.log(`Hold-out was already evaluated (${sealed}). Using that result. (--rerun-holdout would be a second look.)`);
  else if (action === "evaluate") { holdout = evaluateHoldout(result.active!.id, sets, holdoutStart, rules); writeFileSync(sealed, JSON.stringify(holdout, null, 2)); console.log("Hold-out evaluated and sealed."); }
  if (holdout && result.active && holdout.configId !== result.active.id) holdout = null; // stale result for another config

  // 4) outputs
  const nowIso = new Date().toISOString();
  const live = { ...LIVE_SO_FAR, n: num(a, "live-n", LIVE_SO_FAR.n), wins: num(a, "live-wins", LIVE_SO_FAR.wins), totalR: num(a, "live-r", LIVE_SO_FAR.totalR), missed: num(a, "live-missed", LIVE_SO_FAR.missed) };
  const candles = outputs.reduce((s, o) => s + o.candles, 0);
  writeText(`${outDir}/report.md`, buildReport(result, { nowIso, symbols: symbols.length, candles, from: minFrom, to: maxTo, demo, holdout, live }));
  writeText(`${outDir}/configs.csv`, configsCsv(result));
  writeText(`${outDir}/slices.csv`, slicesCsv(result));
  writeText(`${outDir}/cells.csv`, cellsCsv(devOf(sets["C00|base"]?.trades ?? [], holdoutStart)));
  const shas = symbols.map((s) => sha256(readFileSync(`${dataDir}/${s}.bin`)));
  const dataHash = sha256(shas.join(""));
  const version = `${nowIso.slice(0, 10).replace(/-/g, "")}-${sha256(JSON.stringify({ dataHash, rules, active: result.active?.id ?? null, black: result.blacklist })).slice(0, 8)}`;
  const specs = Object.fromEntries(CONFIGS.map((c) => [c.id, c.spec]));
  const allow = buildAllowlist(result, { nowIso, version, symbols: symbols.length, candles, from: minFrom, to: maxTo, sha256: dataHash, specs }, holdout);
  writeText(`${outDir}/allowlist.json`, JSON.stringify(allow, null, 2) + "\n");

  const c0 = result.configs[0];
  console.log(`\nControl: ${c0.dev.n} trades, win ${c0.dev.winRate.toFixed(1)}%, avg ${c0.dev.avgR.toFixed(3)}R, total ${c0.dev.totalR.toFixed(1)}R`);
  result.configs.slice(1).forEach((c) => console.log(`  ${c.id} ${c.verdict.padEnd(9)} n=${String(c.dev.n).padEnd(5)} avg ${c.dev.avgR.toFixed(3).padStart(7)}R  LB(adj) ${c.lowerAdj.toFixed(3).padStart(7)}  ${c.label}`));
  console.log(`\nActive filter: ${result.active ? `${result.active.id} ${result.active.label}` : "none"}`);
  console.log(`Report:    ${outDir}/report.md\nAllowlist: ${outDir}/allowlist.json (${allow.status}${holdout ? ", hold-out evaluated" : ", hold-out sealed"})`);
  if (demo) copyFileSync(`${outDir}/report.md`, `${outDir}/report.demo.md`);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
