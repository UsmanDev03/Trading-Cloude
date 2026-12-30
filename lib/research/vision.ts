/* Binance spot 15m history: monthly zips from data.binance.vision, REST for the recent tail.
   Everything network-related takes an injected fetch so it can be tested offline. */
import { unzipSync, strFromU8 } from "fflate";
import type { Candle } from "@/lib/smc/types";

export const STEP = 15 * 60 * 1000;
export type FetchFn = (url: string) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer>; json(): Promise<unknown> }>;

/** Spot dumps from 2025 on use microsecond timestamps; milliseconds are ~1.7e12, microseconds ~1.7e15. */
export const normalizeTs = (x: number) => (x > 1e14 ? Math.floor(x / 1000) : x);

export function parseKlinesCsv(text: string): Candle[] {
  const out: Candle[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line || !/^\d/.test(line)) continue; // header or blank
    const f = line.split(",");
    if (f.length < 6) continue;
    const c = { t: normalizeTs(Number(f[0])), o: Number(f[1]), h: Number(f[2]), l: Number(f[3]), c: Number(f[4]), v: Number(f[5]) };
    if (![c.t, c.o, c.h, c.l, c.c, c.v].every(Number.isFinite)) throw new Error(`bad kline row: ${line.slice(0, 80)}`);
    out.push(c);
  }
  return out;
}

export function unzipFirstCsv(zip: Uint8Array): string {
  const files = unzipSync(zip);
  const name = Object.keys(files).find((n) => n.toLowerCase().endsWith(".csv"));
  if (!name) throw new Error("zip has no csv file");
  return strFromU8(files[name]);
}

export const visionMonthlyUrl = (sym: string, ym: string) =>
  `https://data.binance.vision/data/spot/monthly/klines/${sym}/15m/${sym}-15m-${ym}.zip`;

export function monthList(startMs: number, endMs: number): string[] {
  const out: string[] = [];
  const s = new Date(startMs), e = new Date(endMs);
  let y = s.getUTCFullYear(), m = s.getUTCMonth();
  while (y < e.getUTCFullYear() || (y === e.getUTCFullYear() && m <= e.getUTCMonth())) {
    out.push(`${y}-${String(m + 1).padStart(2, "0")}`);
    if (++m > 11) { m = 0; y++; }
  }
  return out;
}
export const monthStartMs = (ym: string) => Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1);

export function mergeCandles(chunks: Candle[][]): Candle[] {
  const byT = new Map<number, Candle>();
  chunks.forEach((ch) => ch.forEach((c) => byT.set(c.t, c)));
  return Array.from(byT.values()).sort((a, b) => a.t - b.t);
}

export interface Gap { after: number; before: number; missing: number }
export function findGaps(C: Candle[]): Gap[] {
  const g: Gap[] = [];
  for (let i = 1; i < C.length; i++) {
    const d = C[i].t - C[i - 1].t;
    if (d !== STEP) g.push({ after: C[i - 1].t, before: C[i].t, missing: Math.round(d / STEP) - 1 });
  }
  return g;
}

/** Sanity checks on parsed candles (bad rows poison a backtest silently). */
export function validateCandles(C: Candle[]): string[] {
  const issues: string[] = [];
  for (let i = 0; i < C.length; i++) {
    const c = C[i];
    if (!(c.h >= c.l && c.h >= c.o && c.h >= c.c && c.l <= c.o && c.l <= c.c && c.l > 0)) issues.push(`bad OHLC at ${new Date(c.t).toISOString()}`);
    if (c.t % STEP !== 0) issues.push(`unaligned timestamp ${c.t}`);
    if (issues.length >= 20) break;
  }
  return issues;
}

async function getBuf(fetchFn: FetchFn, url: string, retries = 2): Promise<ArrayBuffer | null> {
  for (let a = 0; ; a++) {
    try {
      const r = await fetchFn(url);
      if (r.status === 404) return null;
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.arrayBuffer();
    } catch (e) {
      if (a >= retries) throw new Error(`${url}: ${e instanceof Error ? e.message : e}`);
    }
  }
}

export async function fetchMonth(fetchFn: FetchFn, sym: string, ym: string): Promise<Candle[] | null> {
  const buf = await getBuf(fetchFn, visionMonthlyUrl(sym, ym));
  return buf ? parseKlinesCsv(unzipFirstCsv(new Uint8Array(buf))) : null;
}

const REST_HOSTS = ["https://data-api.binance.vision", "https://api.binance.com"];
/** Paginated REST klines from fromMs up to (not including) the still-forming candle. */
export async function fetchRest(fetchFn: FetchFn, sym: string, fromMs: number, nowMs: number, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<Candle[]> {
  const out: Candle[] = [];
  let start = fromMs;
  for (let guard = 0; guard < 400 && start < nowMs; guard++) {
    let rows: unknown[] | null = null;
    let lastErr = "";
    for (const host of REST_HOSTS) {
      try {
        const r = await fetchFn(`${host}/api/v3/klines?symbol=${sym}&interval=15m&startTime=${start}&limit=1000`);
        if (r.ok) { rows = (await r.json()) as unknown[]; break; }
        lastErr = `HTTP ${r.status}`;
      } catch (e) { lastErr = e instanceof Error ? e.message : String(e); }
    }
    if (!rows) throw new Error(`klines ${sym}: ${lastErr}`);
    if (!rows.length) break;
    for (const k of rows as (string | number)[][]) {
      const c = { t: normalizeTs(Number(k[0])), o: Number(k[1]), h: Number(k[2]), l: Number(k[3]), c: Number(k[4]), v: Number(k[5]) };
      if (c.t + STEP <= nowMs) out.push(c);
    }
    const last = normalizeTs(Number((rows[rows.length - 1] as (string | number)[])[0]));
    if (rows.length < 1000) break;
    start = last + STEP;
    await sleep(150);
  }
  return out;
}

export interface DownloadResult { candles: Candle[]; gaps: Gap[]; issues: string[]; months: number; restFrom: number | null; firstMonth: string | null }

export async function downloadSymbol(o: { fetchFn: FetchFn; symbol: string; startMs: number; nowMs: number; sleep?: (ms: number) => Promise<void> }): Promise<DownloadResult> {
  const months = monthList(o.startMs, o.nowMs);
  const chunks: Candle[][] = [];
  let firstMonth: string | null = null;
  let restFrom: number | null = null;
  for (const ym of months) {
    const c = await fetchMonth(o.fetchFn, o.symbol, ym);
    if (c) { chunks.push(c); firstMonth = firstMonth ?? ym; }
    else if (firstMonth !== null) { restFrom = monthStartMs(ym); break; } // tail not published yet
    // 404 before the first success = coin not listed yet: skip
  }
  if (firstMonth === null) restFrom = o.startMs; // nothing on Vision at all
  if (restFrom !== null) chunks.push(await fetchRest(o.fetchFn, o.symbol, restFrom, o.nowMs, o.sleep));
  const merged = mergeCandles(chunks).filter((c) => c.t >= o.startMs && c.t + STEP <= o.nowMs);
  return { candles: merged, gaps: findGaps(merged), issues: validateCandles(merged), months: chunks.length, restFrom, firstMonth };
}
