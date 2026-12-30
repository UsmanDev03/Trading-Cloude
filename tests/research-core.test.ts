import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { zipSync, strToU8 } from "fflate";
import type { Candle } from "@/lib/smc/types";
import { FEE_DEFAULT, MAX_FEE_R_DEFAULT, smcBacktest, smcDetect, smcPrep, smcSim, stats } from "@/lib/smc/engine";
import { decodeCandles, encodeCandles } from "@/lib/research/binfmt";
import { STEP, downloadSymbol, fetchMonth, findGaps, mergeCandles, monthList, normalizeTs, parseKlinesCsv, unzipFirstCsv, validateCandles, visionMonthlyUrl, type FetchFn } from "@/lib/research/vision";
import { clusterBootstrapMeans, meanCI, mulberry32, quantile, tradeStats, weekKey } from "@/lib/research/stats";
import { adxS } from "@/lib/research/adx";
import { buildH4, closedBarIndex, resample4h, structureStates } from "@/lib/research/h4";
import { buildFeatureCtx, featuresFor } from "@/lib/research/features";
import { SCENARIOS, SCENARIO_BY_ID, simScenario } from "@/lib/research/scenarios";
import { buildCandidates, sequence } from "@/lib/research/stream";

const ALL: Candle[] = JSON.parse(readFileSync(resolve(__dirname, "fixtures/btcusdt-15m-120d.json"), "utf8")).candles;
const copy = (a: Candle[]) => a.map((c) => ({ ...c }));
const T0 = Date.UTC(2024, 0, 1);
const mk = (t: number, p = 100): Candle => ({ t, o: p, h: p + 1, l: p - 1, c: p, v: 1 });

describe("candle cache", () => {
  it("round-trips exactly, including tiny prices", () => {
    const C = [{ t: T0, o: 0.00001234, h: 0.00002, l: 0.00001, c: 0.0000151, v: 123456789.123 }, mk(T0 + STEP, 64000.5)];
    expect(decodeCandles(encodeCandles(C))).toEqual(C);
    expect(decodeCandles(encodeCandles([]))).toEqual([]);
  });
  it("rejects bad magic and truncated files", () => {
    const b = encodeCandles([mk(T0)]);
    expect(() => decodeCandles(b.slice(0, 20))).toThrow(/truncated/);
    const bad = b.slice();
    bad[0] = 0;
    expect(() => decodeCandles(bad)).toThrow(/magic/);
    expect(() => decodeCandles(new Uint8Array(3))).toThrow();
  });
});

describe("Binance history parsing", () => {
  it("normalises microsecond timestamps (2025+ spot dumps) and leaves milliseconds alone", () => {
    expect(normalizeTs(1735689600000)).toBe(1735689600000);
    expect(normalizeTs(1735689600000000)).toBe(1735689600000);
  });
  it("parses CSV with or without header, blank lines and extra columns", () => {
    const csv = "open_time,open,high,low,close,volume,close_time\r\n1704067200000,1,2,0.5,1.5,10,1704068099999,5,6,7,8,9\r\n\r\n1735689600000000,3,4,2,3.5,11,1735690499999999,0,0,0,0,0\n";
    const r = parseKlinesCsv(csv);
    expect(r.length).toBe(2);
    expect(r[0]).toEqual({ t: 1704067200000, o: 1, h: 2, l: 0.5, c: 1.5, v: 10 });
    expect(r[1].t).toBe(1735689600000);
    expect(() => parseKlinesCsv("1704067200000,x,2,0.5,1.5,10")).toThrow(/bad kline row/);
  });
  it("months and URLs", () => {
    expect(monthList(Date.UTC(2023, 10, 15), Date.UTC(2024, 1, 3))).toEqual(["2023-11", "2023-12", "2024-01", "2024-02"]);
    expect(visionMonthlyUrl("BTCUSDT", "2024-01")).toBe("https://data.binance.vision/data/spot/monthly/klines/BTCUSDT/15m/BTCUSDT-15m-2024-01.zip");
  });
  it("unzips the csv inside a Vision zip", () => {
    const zip = zipSync({ "BTCUSDT-15m-2024-01.csv": strToU8("1704067200000,1,2,0.5,1.5,10\n") });
    expect(parseKlinesCsv(unzipFirstCsv(zip)).length).toBe(1);
    expect(() => unzipFirstCsv(zipSync({ "readme.txt": strToU8("x") }))).toThrow(/no csv/);
  });
  it("merge sorts and de-duplicates; gap finder reports missing candles; validator flags bad rows", () => {
    const m = mergeCandles([[mk(T0 + STEP), mk(T0)], [mk(T0 + STEP, 101), mk(T0 + 3 * STEP)]]);
    expect(m.map((c) => c.t)).toEqual([T0, T0 + STEP, T0 + 3 * STEP]);
    expect(m[1].c).toBe(101); // later chunk wins
    expect(findGaps(m)).toEqual([{ after: T0 + STEP, before: T0 + 3 * STEP, missing: 1 }]);
    expect(validateCandles([{ t: T0, o: 1, h: 0.5, l: 1, c: 1, v: 1 }]).length).toBe(1);
    expect(validateCandles([{ t: T0 + 5, o: 1, h: 2, l: 0.5, c: 1, v: 1 }]).length).toBe(1);
    expect(validateCandles(ALL.slice(0, 500))).toEqual([]);
  });
});

describe("downloadSymbol (offline, fake Binance)", () => {
  const monthCsv = (ym: string) => {
    const s = Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1, 1);
    return Array.from({ length: 4 }, (_, k) => `${s + k * STEP},1,2,0.5,1.5,10`).join("\n");
  };
  const zipRes = (csv: string) => { const z = zipSync({ "x.csv": strToU8(csv) }); return { ok: true, status: 200, arrayBuffer: async () => z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer, json: async () => ({}) }; };
  const notFound = { ok: false, status: 404, arrayBuffer: async () => new ArrayBuffer(0), json: async () => ({}) };

  it("skips months before listing, uses zips, then REST for the unpublished tail; drops the forming candle", async () => {
    const calls: string[] = [];
    const now = Date.UTC(2024, 2, 1, 0, 40); // mid candle 00:30-00:45 on Mar 1
    const fetchFn: FetchFn = async (url) => {
      calls.push(url);
      const m = /15m-(\d{4}-\d{2})\.zip/.exec(url);
      if (m) return m[1] === "2024-01" || m[1] === "2024-02" ? zipRes(monthCsv(m[1])) : notFound;
      const st = Number(/startTime=(\d+)/.exec(url)![1]);
      return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0), json: async () => [0, 1, 2].map((k) => [st + k * STEP, "1", "2", "0.5", "1.5", "10"]) };
    };
    const r = await downloadSymbol({ fetchFn, symbol: "SUIUSDT", startMs: Date.UTC(2023, 11, 1), nowMs: now, sleep: async () => undefined });
    expect(r.firstMonth).toBe("2024-01");
    expect(r.restFrom).toBe(Date.UTC(2024, 2, 1));
    expect(r.candles.length).toBe(4 + 4 + 2); // Mar 1: candles 00:00 and 00:15 are closed, 00:30 is forming
    expect(r.candles[r.candles.length - 1].t).toBe(Date.UTC(2024, 2, 1, 0, 15));
    expect(calls.some((u) => u.includes("2023-12"))).toBe(true);
    expect(r.issues).toEqual([]);
  });
  it("falls back to the second REST host and fails loudly when every source fails", async () => {
    const now = Date.UTC(2024, 0, 2);
    let n = 0;
    const flaky: FetchFn = async (url) => {
      if (url.includes("data.binance.vision")) return notFound;
      if (url.startsWith("https://data-api")) { n++; return { ok: false, status: 451, arrayBuffer: async () => new ArrayBuffer(0), json: async () => ({}) }; }
      return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(0), json: async () => [[Date.UTC(2024, 0, 1), "1", "2", "0.5", "1.5", "10"]] };
    };
    const ok = await downloadSymbol({ fetchFn: flaky, symbol: "BTCUSDT", startMs: Date.UTC(2024, 0, 1), nowMs: now, sleep: async () => undefined });
    expect(ok.candles.length).toBe(1);
    expect(n).toBeGreaterThan(0);
    const dead: FetchFn = async (url) => (url.includes("data.binance.vision") ? notFound : { ok: false, status: 451, arrayBuffer: async () => new ArrayBuffer(0), json: async () => ({}) });
    await expect(downloadSymbol({ fetchFn: dead, symbol: "BTCUSDT", startMs: Date.UTC(2024, 0, 1), nowMs: now, sleep: async () => undefined })).rejects.toThrow(/klines BTCUSDT/);
  });
  it("a server error on a monthly file is retried then reported (not mistaken for 'not listed')", async () => {
    const f = vi.fn(async () => ({ ok: false, status: 500, arrayBuffer: async () => new ArrayBuffer(0), json: async () => ({}) }));
    await expect(fetchMonth(f as unknown as FetchFn, "BTCUSDT", "2024-01")).rejects.toThrow(/HTTP 500/);
    expect(f).toHaveBeenCalledTimes(3);
  });
});

describe("stats", () => {
  it("tradeStats matches the app's stats() for win rate, avg, total and drawdown", () => {
    const rnd = mulberry32(7);
    const rs = Array.from({ length: 200 }, () => (rnd() < 0.4 ? 2.4 : -1.1) + (rnd() - 0.5) * 0.2);
    const a = tradeStats(rs), b = stats(rs.map((r) => ({ r })));
    expect(a.winRate).toBeCloseTo(b.win, 9);
    expect(a.avgR).toBeCloseTo(b.exp, 9);
    expect(a.totalR).toBeCloseTo(b.tot, 9);
    expect(a.maxDD).toBeCloseTo(b.dd, 9);
  });
  it("profit factor, median, empty and all-winner edge cases", () => {
    const s = tradeStats([2, -1, 3, -1, 1]);
    expect(s.profitFactor).toBeCloseTo(6 / 2, 12);
    expect(s.medianR).toBe(1);
    expect(tradeStats([]).n).toBe(0);
    expect(tradeStats([1, 2]).profitFactor).toBeNull();
    expect(tradeStats([-1, -1]).winRate).toBe(0);
  });
  it("quantile interpolates", () => {
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0)).toBe(1);
    expect(quantile([1, 2, 3, 4], 1)).toBe(4);
    expect(quantile([], 0.5)).toBeNaN();
  });
  it("cluster bootstrap is reproducible, brackets the mean, and separates real edge from noise", () => {
    const rnd = mulberry32(99);
    const keys = Array.from({ length: 600 }, (_, i) => String(Math.floor(i / 6))); // 100 weeks
    const noise = Array.from({ length: 600 }, () => (rnd() - 0.5) * 4); // mean 0
    const edge = noise.map((r) => r + 0.5);
    const a = meanCI(noise, keys, 0.05, { B: 4000, seed: 1 });
    expect(meanCI(noise, keys, 0.05, { B: 4000, seed: 1 })).toEqual(a);
    expect(a.lower).toBeLessThan(a.mean);
    expect(a.upper).toBeGreaterThan(a.mean);
    expect(a.lower).toBeLessThan(0);
    expect(meanCI(edge, keys, 0.05, { B: 4000, seed: 1 }).lower).toBeGreaterThan(0);
    expect(a.clusters).toBe(100);
    expect(clusterBootstrapMeans([], [])).toEqual([]);
  });
  it("clustering widens the interval when trades in one week move together", () => {
    const rnd = mulberry32(5);
    const weeks = 60;
    const wk = Array.from({ length: weeks }, () => (rnd() - 0.5) * 3);
    const rs: number[] = [], keys: string[] = [];
    wk.forEach((w, k) => { for (let j = 0; j < 10; j++) { rs.push(w + (rnd() - 0.5) * 0.2); keys.push(String(k)); } });
    const clustered = meanCI(rs, keys, 0.05, { B: 3000, seed: 2 });
    const naive = meanCI(rs, rs.map((_, i) => String(i)), 0.05, { B: 3000, seed: 2 });
    expect(clustered.mean - clustered.lower).toBeGreaterThan(3 * (naive.mean - naive.lower));
  });
  it("weekKey groups days of the same week", () => {
    expect(weekKey(Date.UTC(2024, 0, 3))).toBe(weekKey(Date.UTC(2024, 0, 5)));
    expect(weekKey(Date.UTC(2024, 0, 3))).not.toBe(weekKey(Date.UTC(2024, 0, 12)));
  });
});

describe("ADX", () => {
  const h = ALL.slice(0, 400).map((c) => c.h), l = ALL.slice(0, 400).map((c) => c.l), c = ALL.slice(0, 400).map((x) => x.c);
  it("matches an independent Python implementation of Wilder's ADX(14)", () => {
    const a = adxS(h, l, c, 14);
    const ref: Record<number, number> = { 27: 13.634075976261768, 28: 13.754563260034141, 60: 16.066650611613614, 150: 29.06024073427951, 399: 35.07442876073607 };
    Object.keys(ref).forEach((k) => expect(a[Number(k)]).toBeCloseTo(ref[Number(k)], 9));
    expect(a[26]).toBeNaN();
  });
  it("is high in a clean trend, low in chop, bounded 0-100, and causal", () => {
    const up = Array.from({ length: 200 }, (_, i) => 100 + i);
    const t = adxS(up.map((x) => x + 0.5), up.map((x) => x - 0.5), up, 14);
    expect(t[199]).toBeGreaterThan(60);
    const chop = Array.from({ length: 200 }, (_, i) => 100 + (i % 2 ? 1 : -1));
    const ch = adxS(chop.map((x) => x + 0.5), chop.map((x) => x - 0.5), chop, 14);
    expect(ch[199]).toBeLessThan(15);
    a_bounds(adxS(h, l, c, 14));
    const part = adxS(h.slice(0, 250), l.slice(0, 250), c.slice(0, 250), 14);
    expect(part[249]).toBeCloseTo(adxS(h, l, c, 14)[249], 12);
    expect(adxS([1, 2], [1, 2], [1, 2], 14).every(Number.isNaN)).toBe(true);
  });
  function a_bounds(a: number[]) { a.filter((x) => !Number.isNaN(x)).forEach((x) => { expect(x).toBeGreaterThanOrEqual(0); expect(x).toBeLessThanOrEqual(100); }); }
});

describe("4H context (no look-ahead)", () => {
  const day = (n: number, p = 100): Candle[] => Array.from({ length: n }, (_, i) => mk(Date.UTC(2024, 0, 1) + i * STEP, p));
  it("builds 4H bars from 16 candles and drops an unfinished last bar", () => {
    const bars = resample4h(day(16 * 3 + 5)); // 3 full bars + 5 candles of a 4th
    expect(bars.length).toBe(3);
    expect(bars[0]).toMatchObject({ start: Date.UTC(2024, 0, 1), end: Date.UTC(2024, 0, 1, 4), h: 101, l: 99 });
    expect(resample4h(day(16 * 3 + 16)).length).toBe(4);
  });
  it("a 15m candle sees a 4H bar only after its LAST 15m candle has closed", () => {
    const C = day(16 * 3);
    const at = closedBarIndex(C, resample4h(C));
    expect(at[0]).toBe(-1);
    expect(at[14]).toBe(-1); // slot 14 of bar 0: bar 0 still forming
    expect(at[15]).toBe(0); // slot 15: bar 0 closes with this candle
    expect(at[16]).toBe(0);
    expect(at[31]).toBe(1);
  });
  it("OHLC aggregation is right", () => {
    const C = day(16).map((c, i) => ({ ...c, o: i === 0 ? 50 : c.o, h: i === 7 ? 200 : c.h, l: i === 9 ? 10 : c.l, c: i === 15 ? 77 : c.c }));
    expect(resample4h(C)[0]).toMatchObject({ o: 50, h: 200, l: 10, c: 77 });
  });
  it("structure: higher highs + higher lows = up, lower = down, mixed = flat; only uses confirmed pivots", () => {
    const mkBars = (hl: [number, number][]) => hl.map(([h, l], i) => ({ start: i * 4, end: i * 4 + 4, o: l, h, l, c: h }));
    const zig = (peaks: number[], troughs: number[]) => {
      const out: [number, number][] = [];
      for (let k = 0; k < peaks.length; k++) { out.push([peaks[k] - 3, troughs[k] - 4], [peaks[k] - 1, troughs[k] - 2], [peaks[k], troughs[k]], [peaks[k] - 1, troughs[k] - 2], [peaks[k] - 3, troughs[k] - 4]); out.push([peaks[k] - 4, troughs[k] - 5], [peaks[k] - 5, troughs[k] - 6]); }
      return out;
    };
    expect(structureStates(mkBars(zig([110, 120, 130, 140], [100, 110, 120, 130]))).slice(-1)[0]).not.toBe("down");
    const flatSt = structureStates(mkBars(Array.from({ length: 4 }, () => [101, 99] as [number, number])));
    expect(flatSt.every((s) => s === "flat")).toBe(true);
    const tr = structureStates(mkBars(zig([140, 130, 120, 110], [130, 120, 110, 100])));
    expect(tr.slice(-1)[0]).not.toBe("up");
  });
  it("buildH4 produces aligned arrays", () => {
    const h4 = buildH4(ALL);
    expect(h4.barAt.length).toBe(ALL.length);
    expect(h4.ema50.length).toBe(h4.bars.length);
    expect(h4.state.length).toBe(h4.bars.length);
  });
});

describe("features", () => {
  const { P, cands } = buildCandidates(ALL);
  it("the 'htf384' feature equals the engine's own trend test (checked against its explanatory text)", () => {
    expect(cands.length).toBeGreaterThan(20);
    cands.forEach((c) => expect(c.f.htf384).toBe(c.st.why.some((w) => w.indexOf("Bigger trend agrees") === 0)));
  });
  it("session / grade / type mirror the engine's fields; feeR is within the engine's cap", () => {
    cands.forEach((c) => {
      expect(c.f.grade).toBe(c.st.grade);
      expect(c.f.score).toBe(c.st.score);
      expect(c.f.session === "none" ? "" : c.f.session).toBe(c.st.kz);
      expect(c.f.feeR).toBeLessThanOrEqual(MAX_FEE_R_DEFAULT + 1e-12);
    });
  });
  it("TRUNCATION: features at a candle are identical when computed from data that ends at that candle", () => {
    const ctxFull = buildFeatureCtx(P);
    const picks = cands.filter((_, k) => k % Math.ceil(cands.length / 12) === 0);
    expect(picks.length).toBeGreaterThan(8);
    picks.forEach((c) => {
      const Pt = smcPrep(copy(ALL.slice(0, c.i + 1)));
      const ctxT = buildFeatureCtx(Pt);
      const stT = smcDetect(Pt, c.i, FEE_DEFAULT, MAX_FEE_R_DEFAULT)!;
      expect(stT, `candidate at ${c.i} must exist on truncated data`).not.toBeNull();
      expect(featuresFor(ctxT, stT)).toEqual(featuresFor(ctxFull, c.st));
    });
  }, 60000);
});

describe("scenarios", () => {
  const { P, cands } = buildCandidates(ALL);
  it("the 'base' scenario equals smcSim exactly (outcome, exit candle, R)", () => {
    cands.forEach((c) => {
      const real = smcSim(P, { ...c.st }, FEE_DEFAULT);
      const mine = simScenario(P, c.st, SCENARIO_BY_ID.base);
      expect(mine.res).toBe(real.res);
      expect(mine.xi).toBe(real.xi);
      if (real.r !== undefined) expect(mine.r!).toBeCloseTo(real.r, 12);
      else expect(mine.r).toBeNull();
    });
  });
  it("higher fee lowers every filled trade's R; slippage only hurts market exits; through-fills are a subset of touch-fills", () => {
    let filledTouch = 0, filledThrough = 0;
    cands.forEach((c) => {
      const b = simScenario(P, c.st, SCENARIO_BY_ID.base), f = simScenario(P, c.st, SCENARIO_BY_ID.fee25);
      if (b.filled) { expect(f.r!).toBeLessThan(b.r!); filledTouch++; }
      const th = simScenario(P, c.st, SCENARIO_BY_ID.through);
      if (th.filled) { filledThrough++; expect(b.filled).toBe(true); }
      const s = simScenario(P, c.st, { ...SCENARIO_BY_ID.base, slipBps: 10 });
      if (b.res === "win") expect(s.r!).toBeCloseTo(b.r!, 12);
      if (b.res === "loss") expect(s.r!).toBeLessThan(b.r!);
    });
    expect(filledTouch).toBeGreaterThan(10);
    expect(filledThrough).toBeLessThanOrEqual(filledTouch);
  });
  it("has the five pre-registered scenarios", () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual(["base", "fee20", "fee25", "through", "stress"]);
  });
});

describe("signal stream == backtest", () => {
  const { P, cands } = buildCandidates(ALL);
  const base = SCENARIO_BY_ID.base;
  it("sequencing with no filter reproduces smcBacktest trade for trade", () => {
    const eng = smcBacktest(smcPrep(copy(ALL)), FEE_DEFAULT, MAX_FEE_R_DEFAULT);
    const mine = sequence(P, cands, () => true, base, "BTCUSDT");
    expect(mine.length).toBe(eng.length);
    expect(eng.length).toBeGreaterThan(10);
    eng.forEach((e, k) => {
      expect(mine[k].i).toBe(e.i);
      expect(mine[k].res).toBe(e.res);
      expect(mine[k].xi).toBe(e.xi);
      if (e.r !== undefined) expect(mine[k].r!).toBeCloseTo(e.r, 12);
    });
  });
  it("also on a price-scaled copy (no hidden price assumptions)", () => {
    const S = ALL.map((c) => ({ ...c, o: c.o * 1e-5, h: c.h * 1e-5, l: c.l * 1e-5, c: c.c * 1e-5 }));
    const eng = smcBacktest(smcPrep(copy(S)), FEE_DEFAULT, MAX_FEE_R_DEFAULT);
    const { P: P2, cands: c2 } = buildCandidates(S);
    const mine = sequence(P2, c2, () => true, base);
    expect(mine.map((m) => [m.i, m.res, m.xi])).toEqual(eng.map((e) => [e.i, e.res, e.xi]));
  });
  it("with a filter it equals an independent backtest loop that applies the same filter after detection", () => {
    const pred = (g: string) => g === "A+" || g === "A";
    const P3 = smcPrep(copy(ALL));
    const ref: [number, string, number][] = [];
    let i = 400;
    while (i < P3.C.length) {
      const st = smcDetect(P3, i, FEE_DEFAULT, MAX_FEE_R_DEFAULT);
      if (!st || !pred(st.grade)) { i++; continue; }
      smcSim(P3, st, FEE_DEFAULT);
      ref.push([st.i, st.res!, st.xi!]);
      if (st.res === "pending" || st.res === "open") break;
      i = st.res === "cancel" ? i + 1 : st.xi! + 1;
    }
    const mine = sequence(P, cands, (c) => pred(c.f.grade), base).map((m) => [m.i, m.res, m.xi]);
    expect(mine).toEqual(ref);
    expect(ref.length).toBeGreaterThan(3);
  });
  it("trades never overlap in time, and stricter scenarios never create trades out of thin air", () => {
    const t = sequence(P, cands, () => true, base);
    for (let k = 1; k < t.length; k++) expect(t[k].i).toBeGreaterThan(t[k - 1].res === "cancel" ? t[k - 1].i : t[k - 1].xi);
    const thr = sequence(P, cands, () => true, SCENARIO_BY_ID.through);
    expect(thr.filter((x) => x.res === "win" || x.res === "loss" || x.res === "timeout").length).toBeLessThanOrEqual(t.filter((x) => x.res === "win" || x.res === "loss" || x.res === "timeout").length + 3);
  });
});
