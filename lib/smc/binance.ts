const HOSTS = ["https://api.binance.com", "https://data-api.binance.vision"];

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function getJson(path: string): Promise<unknown> {
  let err: unknown;
  for (const host of HOSTS) {
    try {
      const r = await fetch(host + path);
      if (r.ok) return await r.json();
      err = new Error(`HTTP ${r.status} from ${host}`);
    } catch (e) {
      err = e;
    }
  }
  throw err;
}

export interface RawKline {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export async function candlesDeep(
  symbol: string,
  tf: string,
  pages: number,
): Promise<RawKline[]> {
  let all: RawKline[] = [];
  let end: number | null = null;
  for (let p = 0; p < pages; p++) {
    const k = (await getJson(
      "/api/v3/klines?symbol=" +
        symbol +
        "&interval=" +
        tf +
        "&limit=1000" +
        (end ? "&endTime=" + end : ""),
    )) as unknown[][];
    if (!k.length) break;
    all = k
      .map((x) => ({
        t: Number(x[0]),
        o: Number(x[1]),
        h: Number(x[2]),
        l: Number(x[3]),
        c: Number(x[4]),
        v: Number(x[5]),
      }))
      .concat(all);
    end = Number(k[0][0]) - 1;
    if (k.length < 1000) break;
  }
  return all;
}

export async function candlesDeepRetry(
  symbol: string,
  tf: string,
  pages: number,
  retries = 3,
): Promise<RawKline[]> {
  let err: unknown;
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await candlesDeep(symbol, tf, pages);
    } catch (e) {
      err = e;
      if (attempt < retries - 1) await sleep(1000 * Math.pow(2, attempt));
    }
  }
  throw err;
}
