/* Compares the live scanner's signals (dashboard "Export signals CSV") with a replay of the backtest.
   Usage: npm run research:diagnose -- --csv=path/to/signals.csv [--data=research/data --out=research/out] */
import { existsSync, readFileSync } from "node:fs";
import { decodeCandles } from "@/lib/research/binfmt";
import { diagnose, diagnoseMarkdown, parseLiveCsv } from "@/lib/research/diagnose";
import type { Candle } from "@/lib/smc/types";
import { ensureDir, parseArgs, rootPath, str, writeText } from "./common";

function main() {
  const a = parseArgs(process.argv.slice(2));
  const csv = str(a, "csv", "");
  if (!csv) throw new Error("pass the exported file: --csv=path/to/signals.csv");
  const dataDir = rootPath(str(a, "data", "research/data"));
  const outDir = rootPath(str(a, "out", "research/out"));
  ensureDir(outDir);
  const live = parseLiveCsv(readFileSync(rootPath(csv), "utf8"));
  const candles: Record<string, Candle[]> = {};
  Array.from(new Set(live.map((l) => l.symbol))).forEach((s) => {
    const f = `${dataDir}/${s}.bin`;
    if (existsSync(f)) candles[s] = decodeCandles(readFileSync(f));
    else console.warn(`No candle file for ${s}. Run: npm run research:download -- --symbols=${s}`);
  });
  const d = diagnose(live, candles);
  const md = diagnoseMarkdown(d, new Date().toISOString());
  writeText(`${outDir}/diagnose.md`, md);
  console.log(md);
  console.log(`Saved ${outDir}/diagnose.md`);
}
try { main(); } catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(1); }
