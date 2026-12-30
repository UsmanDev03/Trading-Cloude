export interface TradeStats {
  n: number; wins: number; winRate: number; avgR: number; medianR: number; totalR: number;
  maxDD: number; profitFactor: number | null;
}

/** rs must be in the order trades finished (drawdown is path dependent). Same drawdown rule as the app's stats(). */
export function tradeStats(rs: number[]): TradeStats {
  const n = rs.length;
  if (!n) return { n: 0, wins: 0, winRate: 0, avgR: 0, medianR: 0, totalR: 0, maxDD: 0, profitFactor: null };
  let tot = 0, pk = 0, dd = 0, sw = 0, sl = 0, wins = 0;
  for (const r of rs) {
    tot += r;
    pk = Math.max(pk, tot);
    dd = Math.max(dd, pk - tot);
    if (r > 0) { wins++; sw += r; } else sl += -r;
  }
  const s = rs.slice().sort((a, b) => a - b);
  const med = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  return { n, wins, winRate: (wins / n) * 100, avgR: tot / n, medianR: med, totalR: tot, maxDD: dd, profitFactor: sl > 0 ? sw / sl : null };
}

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 7-day bucket key: trades in the same week (and across coins) move together, so they are resampled together. */
export const weekKey = (ms: number) => String(Math.floor((ms + 3 * 86400000) / (7 * 86400000)));

export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return NaN;
  const p = Math.min(1, Math.max(0, q)) * (sorted.length - 1);
  const lo = Math.floor(p), hi = Math.ceil(p);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (p - lo);
}

/** Cluster bootstrap of mean R: resample whole weeks with replacement. Returns the sorted bootstrap means. */
export function clusterBootstrapMeans(rs: number[], keys: string[], o: { B?: number; seed?: number } = {}): number[] {
  const B = o.B ?? 10000;
  const idx = new Map<string, number>();
  const sum: number[] = [], cnt: number[] = [];
  rs.forEach((r, i) => {
    let k = idx.get(keys[i]);
    if (k === undefined) { k = sum.length; idx.set(keys[i], k); sum.push(0); cnt.push(0); }
    sum[k] += r;
    cnt[k]++;
  });
  const K = sum.length;
  if (!K) return [];
  const rnd = mulberry32(o.seed ?? 12345);
  const out = new Array<number>(B);
  for (let b = 0; b < B; b++) {
    let s = 0, c = 0;
    for (let j = 0; j < K; j++) {
      const k = Math.floor(rnd() * K);
      s += sum[k];
      c += cnt[k];
    }
    out[b] = c ? s / c : 0;
  }
  return out.sort((a, b) => a - b);
}

export interface MeanCI { mean: number; lower: number; upper: number; n: number; clusters: number }
/** One-sided bounds at level alpha (e.g. alpha 0.05 = 95% lower bound and 95% upper bound). */
export function meanCI(rs: number[], keys: string[], alpha: number, o: { B?: number; seed?: number } = {}): MeanCI {
  const means = clusterBootstrapMeans(rs, keys, o);
  const mean = rs.length ? rs.reduce((a, b) => a + b, 0) / rs.length : 0;
  return { mean, lower: quantile(means, alpha), upper: quantile(means, 1 - alpha), n: rs.length, clusters: new Set(keys).size };
}
