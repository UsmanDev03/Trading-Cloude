/* One coin -> round-2 results (SMC + exit variants + 1H/4H + trend benchmark), cached by data hash. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { decodeCandles } from "@/lib/research/binfmt";
import { JOB_VERSION } from "@/lib/research/job";
import { ROUND2_VERSION, computeRound2Job } from "@/lib/research/round2/pipeline";
import { ensureDir, sha256 } from "./common";

export const round2Key = (binSha: string) => sha256(`${binSha}|r2v${ROUND2_VERSION}|jv${JOB_VERSION}`);

export function runRound2File(symbol: string, dataDir: string, outDir: string): { cached: boolean; seconds: number } {
  const bin = readFileSync(`${dataDir}/${symbol}.bin`);
  const key = round2Key(sha256(bin));
  ensureDir(`${outDir}/jobs`);
  const file = `${outDir}/jobs/${symbol}.json`;
  if (existsSync(file) && (JSON.parse(readFileSync(file, "utf8")) as { key: string }).key === key) return { cached: true, seconds: 0 };
  const t0 = Date.now();
  writeFileSync(file, JSON.stringify({ key, job: computeRound2Job(symbol, decodeCandles(bin)) }));
  return { cached: false, seconds: (Date.now() - t0) / 1000 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [symbol, dataDir, outDir] = process.argv.slice(2);
  const r = runRound2File(symbol, dataDir, outDir);
  console.log(`${symbol}: ${r.cached ? "cached" : `done in ${r.seconds.toFixed(0)} s`}`);
}
