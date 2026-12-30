/* Downloads ~4 years of closed 15m candles for the 20 coins into research/data/<SYMBOL>.bin (+ manifest.json).
   Usage: npm run research:download [-- --years=4 --symbols=BTCUSDT,ETHUSDT --force --concurrency=3 --out=research/data] */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { encodeCandles, decodeCandles } from "@/lib/research/binfmt";
import { downloadSymbol, STEP, type FetchFn } from "@/lib/research/vision";
import { monthFloor } from "@/lib/research/evaluate";
import { SYMBOLS } from "@/lib/smc/symbols";
import { ensureDir, num, parseArgs, rootPath, sha256, str } from "./common";

interface ManifestEntry { symbol: string; from: string; to: string; candles: number; gaps: number; missingCandles: number; firstGaps: { after: string; missing: number }[]; issues: string[]; sha256: string; viaRestFrom: string | null; downloaded_at: string }

const fetchFn: FetchFn = (url) => fetch(url, { headers: { "user-agent": "smc-research/1.0" } }) as unknown as ReturnType<FetchFn>;

async function main() {
  const a = parseArgs(process.argv.slice(2));
  const out = rootPath(str(a, "out", "research/data"));
  ensureDir(out);
  const years = num(a, "years", 4);
  const now = Date.now();
  const startMs = monthFloor(now - years * 365.25 * 86400000);
  const symbols = str(a, "symbols", "") ? str(a, "symbols", "").split(",").map((s) => s.trim().toUpperCase()) : Array.from(SYMBOLS);
  const manifestPath = `${out}/manifest.json`;
  const manifest: Record<string, ManifestEntry> = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")) : {};
  const queue = symbols.slice();
  const failed: string[] = [];

  const worker = async () => {
    for (;;) {
      const symbol = queue.shift();
      if (!symbol) return;
      const file = `${out}/${symbol}.bin`;
      try {
        if (!a.force && existsSync(file)) {
          const c = decodeCandles(readFileSync(file));
          if (c.length && now - (c[c.length - 1].t + STEP) < 2 * 86400000) { console.log(`${symbol}: cached (${c.length} candles, up to ${new Date(c[c.length - 1].t).toISOString().slice(0, 10)})`); continue; }
        }
        const r = await downloadSymbol({ fetchFn, symbol, startMs, nowMs: now });
        if (!r.candles.length) throw new Error("no candles returned");
        const bytes = encodeCandles(r.candles);
        writeFileSync(file, bytes);
        const missing = r.gaps.reduce((s, g) => s + g.missing, 0);
        manifest[symbol] = {
          symbol, from: new Date(r.candles[0].t).toISOString(), to: new Date(r.candles[r.candles.length - 1].t).toISOString(), candles: r.candles.length,
          gaps: r.gaps.length, missingCandles: missing, firstGaps: r.gaps.slice(0, 10).map((g) => ({ after: new Date(g.after).toISOString(), missing: g.missing })),
          issues: r.issues, sha256: sha256(bytes), viaRestFrom: r.restFrom === null ? null : new Date(r.restFrom).toISOString(), downloaded_at: new Date().toISOString(),
        };
        console.log(`${symbol}: ${r.candles.length} candles ${manifest[symbol].from.slice(0, 10)} to ${manifest[symbol].to.slice(0, 10)}, ${r.gaps.length} gap(s) (${missing} missing)${r.issues.length ? `, ${r.issues.length} data issue(s)!` : ""}`);
      } catch (e) {
        failed.push(symbol);
        console.error(`${symbol}: FAILED: ${e instanceof Error ? e.message : e}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, num(a, "concurrency", 3)) }, worker));
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  if (failed.length) { console.error(`\nFailed: ${failed.join(", ")}. Re-run the command; finished coins are cached.`); process.exit(1); }
  console.log(`\nDone. ${Object.keys(manifest).length} coins in ${out}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
