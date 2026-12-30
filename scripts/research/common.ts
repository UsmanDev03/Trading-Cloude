import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { encodeCandles } from "@/lib/research/binfmt";

export function parseArgs(argv: string[]): Record<string, string | true> {
  const o: Record<string, string | true> = {};
  argv.forEach((a) => {
    if (!a.startsWith("--")) return;
    const k = a.indexOf("=");
    if (k < 0) o[a.slice(2)] = true;
    else o[a.slice(2, k)] = a.slice(k + 1);
  });
  return o;
}
export const str = (a: Record<string, string | true>, k: string, d: string) => (typeof a[k] === "string" ? (a[k] as string) : d);
export const num = (a: Record<string, string | true>, k: string, d: number) => (typeof a[k] === "string" && Number.isFinite(Number(a[k])) ? Number(a[k]) : d);
export const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
export const ensureDir = (p: string) => { if (!existsSync(p)) mkdirSync(p, { recursive: true }); };
export const rootPath = (...p: string[]) => resolve(process.cwd(), ...p);
export const readJson = <T,>(p: string): T => JSON.parse(readFileSync(p, "utf8")) as T;
export const writeText = (p: string, s: string) => writeFileSync(p, s);

/** three scaled copies of the 135-day BTC fixture: only for demos of the pipeline, never evidence */
export function makeDemoData(dir: string) {
  ensureDir(dir);
  const fx = readJson<{ candles: { t: number; o: number; h: number; l: number; c: number; v: number }[] }>(rootPath("tests/fixtures/btcusdt-15m-120d.json")).candles;
  const mk = (k: number) => fx.map((c) => ({ ...c, o: c.o * k, h: c.h * k, l: c.l * k, c: c.c * k }));
  [["BTCUSDT", 1], ["ETHUSDT", 0.05], ["PAXGUSDT", 0.03]].forEach(([s, k]) => writeFileSync(`${dir}/${s}.bin`, encodeCandles(mk(k as number))));
}
