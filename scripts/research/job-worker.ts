/* Runs the signal stream + every config x scenario for ONE coin and caches the result.
   Used in-process by run.ts or as a child process: node --import tsx scripts/research/job-worker.ts SYMBOL dataDir outDir */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { decodeCandles } from "@/lib/research/binfmt";
import { CONFIGS } from "@/lib/research/configs";
import { JOB_VERSION, runSymbolJob, type JobOutput } from "@/lib/research/job";
import { SCENARIOS } from "@/lib/research/scenarios";
import { ensureDir, sha256 } from "./common";

export const jobKey = (binSha: string) => sha256(`${binSha}|v${JOB_VERSION}|${JSON.stringify(CONFIGS)}|${JSON.stringify(SCENARIOS)}`);

export function runJobFile(symbol: string, dataDir: string, outDir: string): { cached: boolean; seconds: number } {
  const bin = readFileSync(`${dataDir}/${symbol}.bin`);
  const key = jobKey(sha256(bin));
  ensureDir(`${outDir}/jobs`);
  const file = `${outDir}/jobs/${symbol}.json`;
  if (existsSync(file)) {
    const prev = JSON.parse(readFileSync(file, "utf8")) as { key: string };
    if (prev.key === key) return { cached: true, seconds: 0 };
  }
  const t0 = Date.now();
  const output: JobOutput = runSymbolJob(symbol, decodeCandles(bin));
  writeFileSync(file, JSON.stringify({ key, output }));
  return { cached: false, seconds: (Date.now() - t0) / 1000 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [symbol, dataDir, outDir] = process.argv.slice(2);
  const r = runJobFile(symbol, dataDir, outDir);
  console.log(`${symbol}: ${r.cached ? "cached" : `done in ${r.seconds.toFixed(0)} s`}`);
}
