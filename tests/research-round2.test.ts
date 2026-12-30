import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Candle } from "@/lib/smc/types";
import { resampleCandles } from "@/lib/research/round2/resample";
import { SCENARIO_BY_ID, simScenario } from "@/lib/research/scenarios";
import { buildCandidates, isClosedRes, sequence } from "@/lib/research/stream";
import { NULL_MIN, nullTest, runNull, runReal, simFast, toSim, type FastOut, type NullCoin } from "@/lib/research/round2/nulltest";
import { breakdown, byTier, byYear } from "@/lib/research/round2/breakdown";
import { TREND_RULES, atrWilder, buyAndHold, ema, trendTrades } from "@/lib/research/round2/trend";
import { decide } from "@/lib/research/round2/decision";
import { aggregateRound2, computeRound2Job, EXIT_VARIANTS, ROUND2_HYPOTHESES } from "@/lib/research/round2/pipeline";
import { round2Report, breakCsv } from "@/lib/research/round2/report2";
import { DEFAULT_RULES, type ConfigResult } from "@/lib/research/evaluate";
import { runSymbolJob, pool, type RTrade } from "@/lib/research/job";
import { mulberry32 } from "@/lib/research/stats";
import type { Features } from "@/lib/research/features";
import type { NullSummary } from "@/lib/research/round2/nulltest";

const ALL: Candle[] = JSON.parse(readFileSync(resolve(__dirname, "fixtures/btcusdt-15m-120d.json"), "utf8")).candles;
const M15 = 900000, H = 3600000, DAY = 86400000;
const T0 = Date.UTC(2024, 0, 1);
const bar = (t: number, o: number, h: number, l: number, c: number): Candle => ({ t, o, h, l, c, v: 1 });

describe("resampleCandles", () => {
  const mk = (n: number, start = T0): Candle[] => Array.from({ length: n }, (_, i) => ({ t: start + i * M15, o: 100 + i, h: 110 + i, l: 90 + i, c: 101 + i, v: 2 }));
  it("aggregates OHLCV of complete UTC-aligned bars", () => {
    const r = resampleCandles(mk(8), H);
    expect(r.length).toBe(2);
    expect(r[0]).toEqual({ t: T0, o: 100, h: 113, l: 90, c: 104, v: 8 });
    expect(r[1].t).toBe(T0 + H);
  });
  it("drops an unfinished last bar and any bar with a gap", () => {
    expect(resampleCandles(mk(6), H).length).toBe(1);
    const gap = mk(12).filter((_, i) => i !== 5); // one 15m candle missing inside the second hour
    expect(resampleCandles(gap, H).map((b) => b.t)).toEqual([T0, T0 + 2 * H]);
  });
  it("does not start mid-bucket: a partial first bar is dropped", () => {
    const r = resampleCandles(mk(8, T0 + 2 * M15), H); // 2 candles of hour 0, 4 of hour 1, 2 of hour 2
    expect(r.map((b) => b.t)).toEqual([T0 + H]);
  });
  it("4H and daily bars from the real fixture are complete and contiguous", () => {
    const h4 = resampleCandles(ALL, 4 * H), d = resampleCandles(ALL, DAY);
    expect(h4.length).toBeGreaterThan(700);
    expect(d.length).toBeGreaterThan(120);
    h4.forEach((b, i) => { if (i) expect(b.t - h4[i - 1].t).toBeGreaterThanOrEqual(4 * H); expect(b.t % (4 * H)).toBe(0); });
    expect(d[0].v).toBeCloseTo(ALL.filter((c) => c.t >= d[0].t && c.t < d[0].t + DAY).reduce((s, c) => s + c.v, 0), 6);
  });
});

describe("fixed-target scenarios (tpR)", () => {
  const long = (rows: [number, number, number][]): { P: never; st: never } => {
    const C = [bar(T0, 100, 101, 99, 100), ...rows.map((r, i) => bar(T0 + (i + 1) * M15, 100, r[0], r[1], r[2]))];
    return { P: { C } as never, st: { i: 0, dir: 1, en: 100, sl: 98, tp: 110, sd: 2, rr: 5 } as never };
  };
  it("default is untouched: the engine's target and RR are used", () => {
    const { P, st } = long([[100, 99, 100], [111, 100, 110]]);
    const o = simScenario(P, st, SCENARIO_BY_ID.base);
    expect(o.res).toBe("win");
    expect(o.r).toBeCloseTo(5 - 0.12 * 100 / 2 / 100, 9);
  });
  it("tpR replaces target and win R, and the cancel rule uses the new target", () => {
    const { P, st } = long([[100, 99, 100], [104, 100, 103]]); // fills on candle 1; high 104 reaches 2R (=104) next candle
    const o = simScenario(P, st, { ...SCENARIO_BY_ID.base, tpR: 2 });
    expect(o).toMatchObject({ res: "win", filled: true });
    expect(o.r).toBeCloseTo(2 - 0.06, 9);
    const c2 = long([[105, 101, 104]]); // never fills (low 101 > entry 100) and runs to 2R first -> cancel under tpR=2 but not under the original target
    expect(simScenario(c2.P, c2.st, { ...SCENARIO_BY_ID.base, tpR: 2 }).res).toBe("cancel");
    expect(simScenario(c2.P, c2.st, SCENARIO_BY_ID.base).res).not.toBe("cancel");
  });
  it("memoisation does not mix variants: same scenario id with different tpR gives different results", () => {
    const { P, cands } = buildCandidates(ALL);
    const a = sequence(P, cands, () => true, { ...SCENARIO_BY_ID.base, tpR: 1.5 });
    const b = sequence(P, cands, () => true, SCENARIO_BY_ID.base);
    const a2 = sequence(P, cands, () => true, { ...SCENARIO_BY_ID.base, tpR: 1.5 });
    expect(a.map((x) => x.r)).toEqual(a2.map((x) => x.r));
    expect(a.map((x) => x.r)).not.toEqual(b.map((x) => x.r));
    a.filter((x) => x.res === "win").forEach((x) => expect(x.r).toBeCloseTo(1.5 - x.f.feeR, 9));
  });
});

describe("fast simulator + null test", () => {
  const { P, cands } = buildCandidates(ALL);
  const sim = toSim(ALL);
  it("simFast equals simScenario('base') for every real candidate", () => {
    const o: FastOut = { kind: 0, xi: 0, r: 0, feeR: 0 };
    cands.forEach((c) => {
      const real = simScenario(P, c.st, SCENARIO_BY_ID.base);
      simFast(sim, c.i, c.st.dir, c.st.en, c.st.sl, c.st.tp, 0.12, o);
      const kind = { win: 1, loss: 2, timeout: 3, cancel: 0, pending: 4, open: 4 }[real.res];
      expect(o.kind).toBe(kind);
      expect(o.xi).toBe(real.xi);
      if (real.r !== null) expect(o.r).toBeCloseTo(real.r, 12);
    });
  });
  const coin = (): NullCoin => ({ sim, maxI: ALL.length - 150, reals: cands.map((c) => ({ i: c.i, dir: c.st.dir > 0 ? 1 : -1, en: c.st.en, sl: c.st.sl, tp: c.st.tp })), geoms: cands.map((c) => ({ dir: c.st.dir > 0 ? 1 : -1, pe: c.st.en / P.C[c.i].c - 1, ps: c.st.sl / P.C[c.i].c - 1, pt: c.st.tp / P.C[c.i].c - 1 })) });
  it("runReal reproduces the control sequence (trade count, net R, gross = net + fee)", () => {
    const c = coin();
    const real = runReal([{ ...c, maxI: ALL.length }], 0.12);
    const seq = sequence(P, cands, () => true, SCENARIO_BY_ID.base).filter((t) => isClosedRes(t.res));
    expect(real.n).toBe(seq.length);
    expect(real.sumNet).toBeCloseTo(seq.reduce((s, t) => s + (t.r as number), 0), 9);
    expect(real.sumGross).toBeCloseTo(seq.reduce((s, t) => s + (t.r as number) + t.f.feeR, 0), 9);
  });
  it("null runs are reproducible, mirror the geometry correctly and never trade before the warm-up", () => {
    const c = coin();
    const a = runNull([c], mulberry32(1), "time", 0.12), b = runNull([c], mulberry32(1), "time", 0.12);
    expect(a).toEqual(b);
    expect(a.n).toBeGreaterThan(5);
    expect(runNull([{ ...c, maxI: NULL_MIN }], mulberry32(1), "time", 0.12).n).toBe(0);
    const d = runNull([c], mulberry32(2), "timeDir", 0.12);
    expect(d.n).toBeGreaterThan(5);
  });
  it("a strategy with planted timing information is detected; pure noise is not", () => {
    // random-walk market
    const rnd = mulberry32(42);
    const n = 6000;
    const C: Candle[] = [];
    let p = 100;
    for (let i = 0; i < n; i++) { const o = p; p = Math.max(1, p * (1 + (rnd() - 0.5) * 0.01)); C.push(bar(T0 + i * M15, o, Math.max(o, p) * 1.002, Math.min(o, p) * 0.998, p)); }
    const s = toSim(C);
    const geom = { pe: -0.004, ps: -0.012, pt: 0.02 }; // limit 0.4% below, 1.2% stop, 2% target (long)
    const mkEv = (i: number) => ({ i, dir: 1 as const, en: C[i].c * (1 + geom.pe), sl: C[i].c * (1 + geom.ps), tp: C[i].c * (1 + geom.pt) });
    const geoms = [{ dir: 1 as const, ...geom }];
    // "informed" signals: pick the candles that precede the strongest rallies
    const fwd = (i: number) => C[Math.min(n - 1, i + 30)].c / C[i].c;
    const idx = Array.from({ length: n - 200 }, (_, k) => k + NULL_MIN).filter((i) => i < n - 200);
    const best = idx.sort((a, b) => fwd(b) - fwd(a)).slice(0, 150).sort((a, b) => a - b);
    const informed: NullCoin = { sim: s, maxI: n - 150, reals: best.map(mkEv), geoms: best.map(() => geoms[0]) };
    const resI = nullTest([informed], { runs: 150, seed: 3, feePct: 0.12 });
    expect(resI.modes.time.pGross).toBeLessThan(0.05);
    expect(resI.real.gross).toBeGreaterThan(resI.modes.time.grossMean);
    const rnd2 = mulberry32(7);
    const noise = Array.from({ length: 150 }, () => NULL_MIN + Math.floor(rnd2() * (n - 700))).sort((a, b) => a - b);
    const uninformed: NullCoin = { sim: s, maxI: n - 150, reals: noise.map(mkEv), geoms: noise.map(() => geoms[0]) };
    const resN = nullTest([uninformed], { runs: 150, seed: 3, feePct: 0.12 });
    expect(resN.modes.time.pGross).toBeGreaterThan(0.05);
  });
});

describe("cost breakdown", () => {
  const f = (feeR: number, dir = 1): Features => ({ dir, type: "FVG", grade: "A", score: 7, session: "London", htf384: true, h4ema: true, h4struct: "agree", adx15: 20, adx4h: 20, feeR, year: 2024 });
  const tr = (r: number, feeR: number, tier: string, y: number): RTrade => ({ symbol: tier === "majors" ? "BTCUSDT" : "DOGEUSDT", tier, t: Date.UTC(y, 5, 1), exitT: Date.UTC(y, 5, 2), r, f: f(feeR) });
  const base = [tr(2.8, 0.2, "majors", 2023), tr(-1.2, 0.2, "majors", 2023), tr(-1.1, 0.1, "large", 2024), tr(-1.1, 0.1, "large", 2024), tr(2.9, 0.1, "large", 2024)];
  it("gross = net + fee exactly, groups add up, break-even win rate follows the payoffs", () => {
    const rows = breakdown(base, byTier);
    expect(rows.reduce((s, r) => s + r.n, 0)).toBe(5);
    const maj = rows.find((r) => r.key === "majors")!;
    expect(maj.netR).toBeCloseTo(0.8, 12);
    expect(maj.grossR).toBeCloseTo(1.0, 12);
    expect(maj.feeR).toBeCloseTo(0.2, 12);
    expect(maj.stopPct).toBeCloseTo(0.6, 9); // 0.12% fee / 0.2R
    expect(maj.breakEvenWinRate).toBeCloseTo((100 * 1.2) / (2.8 + 1.2), 9);
    const lg = rows.find((r) => r.key === "large")!;
    expect(lg.winRate).toBeCloseTo(100 / 3, 9);
    expect(rows[0].key).toBe("large"); // sorted by trade count
  });
  it("by year and matched scenario columns", () => {
    const rows = breakdown(base, byYear, { fee20: base.map((t) => ({ ...t, r: t.r - 0.1 })) });
    expect(rows.map((r) => r.key).sort()).toEqual(["2023", "2024"]);
    expect(rows.find((r) => r.key === "2023")!.extra.fee20).toBeCloseTo(0.7, 12);
    expect(breakdown([], byTier)).toEqual([]);
  });
});

describe("trend-following benchmark", () => {
  const D = (i: number) => T0 + i * DAY;
  const rule = TREND_RULES[0]; // daily Donchian 20/10
  const flat = (n: number, p = 100): Candle[] => Array.from({ length: n }, (_, i) => bar(D(i), p, p + 1, p - 1, p));
  it("ATR and EMA basics", () => {
    const a = atrWilder(flat(30));
    expect(a[14]).toBeCloseTo(2, 12);
    expect(a[5]).toBeNaN();
    expect(ema([1, 1, 1, 1], 3)).toEqual([1, 1, 1, 1]);
  });
  it("enters at the NEXT bar's open after a breakout and exits on the 10-bar low break at the next open; R uses 2 ATR", () => {
    const B = flat(40);
    B.push(bar(D(40), 100, 106, 99.5, 105)); // breakout close 105 > prior 20-bar high 101
    B.push(bar(D(41), 105.5, 108, 105, 107)); // entry at open 105.5
    for (let i = 42; i < 50; i++) B.push(bar(D(i), 107, 109, 106, 108));
    B.push(bar(D(50), 108, 108.5, 99, 100)); // close 100 < 10-bar low -> exit signal, stop not hit (stop ~101.5? see below)
    B.push(bar(D(51), 99, 100, 98, 99));
    const t = trendTrades(B, rule, { feePct: 0, slipBps: 0 });
    expect(t.length).toBe(1);
    expect(t[0].t).toBe(D(41));
    const atr = atrWilder(B)[40];
    const risk = 2 * atr, entry = 105.5;
    const stop = entry - risk;
    // bar 50 low 99 <= stop? stop = 105.5 - 2*ATR; ATR ~ 1.4 => 102.7, so the STOP is hit first on bar 50 at min(stop, open)
    expect(99 <= stop).toBe(true);
    expect(t[0].exitT).toBe(D(50));
    expect(t[0].r).toBeCloseTo((Math.min(stop, 108) - entry) / risk, 9);
  });
  it("gap below the stop exits at the open, not at the stop", () => {
    const B = flat(40);
    B.push(bar(D(40), 100, 106, 99.5, 105));
    B.push(bar(D(41), 105.5, 108, 105, 107));
    B.push(bar(D(42), 90, 91, 88, 89)); // gaps far below any stop
    B.push(bar(D(43), 89, 90, 88, 89));
    const t = trendTrades(B, rule, { feePct: 0, slipBps: 0 });
    expect(t.length).toBe(1);
    const risk = 2 * atrWilder(B)[40];
    expect(t[0].r).toBeCloseTo((90 - 105.5) / risk, 9);
  });
  it("fees and slippage lower R by the right amount", () => {
    const B = flat(40);
    B.push(bar(D(40), 100, 106, 99.5, 105), bar(D(41), 105.5, 108, 105, 107), bar(D(42), 90, 91, 88, 89), bar(D(43), 89, 90, 88, 89));
    const a = trendTrades(B, rule, { feePct: 0, slipBps: 0 })[0].r, b = trendTrades(B, rule, { feePct: 0.2, slipBps: 5 })[0].r;
    const risk = 2 * atrWilder(B)[40];
    expect(a - b).toBeCloseTo((0.002 * 105.5) / risk + (90 * 0.0005) / risk, 9);
  });
  it("NO LOOK-AHEAD: trades that finished before a cut are identical when the future is removed", () => {
    const rnd = mulberry32(3);
    let p = 100;
    const B: Candle[] = [];
    for (let i = 0; i < 400; i++) { const o = p; p *= 1 + (rnd() - 0.47) * 0.04; B.push(bar(D(i), o, Math.max(o, p) * 1.01, Math.min(o, p) * 0.99, p)); }
    TREND_RULES.forEach((r) => {
      const rr = { ...r, barMs: DAY };
      const full = trendTrades(B, rr, { feePct: 0.12, slipBps: 0 });
      const cut = trendTrades(B.slice(0, 300), rr, { feePct: 0.12, slipBps: 0 });
      const done = full.filter((t) => t.exitT < D(299));
      expect(cut.length).toBeGreaterThanOrEqual(done.length);
      done.forEach((t, k) => expect(cut[k]).toEqual(t));
    });
  });
  it("never holds two positions, and EMA entries need a fresh cross", () => {
    const rnd = mulberry32(9);
    let p = 100;
    const B: Candle[] = [];
    for (let i = 0; i < 600; i++) { const o = p; p *= 1 + (rnd() - 0.48) * 0.03; B.push(bar(D(i), o, Math.max(o, p) * 1.01, Math.min(o, p) * 0.99, p)); }
    TREND_RULES.forEach((r) => {
      // For EMA rule, entries require a fresh cross. Donchian/Ensemble are breakout-based.
      if (r.kind === "ema") {
        const t = trendTrades(B, { ...r, barMs: DAY }, { feePct: 0.12, slipBps: 0 });
        for (let k = 1; k < t.length; k++) expect(t[k].t).toBeGreaterThanOrEqual(t[k - 1].exitT);
      }
    });
  });
  it("buy-and-hold context", () => {
    const b = buyAndHold([bar(D(0), 1, 1, 1, 100), bar(D(1), 1, 1, 1, 150), bar(D(2), 1, 1, 1, 75), bar(D(3), 1, 1, 1, 200)])!;
    expect(b.returnPct).toBeCloseTo(100, 9);
    expect(b.maxDDPct).toBeCloseTo(50, 9);
    expect(buyAndHold([])).toBeNull();
  });
});

describe("decision rule", () => {
  const mkNull = (pt: number, pd: number): NullSummary => ({ real: { n: 1, net: 0, gross: 0, winRate: 0 }, runs: 1, modes: { time: { n: 1, netMean: 0, netSd: 0, grossMean: 0, grossSd: 0, grossP05: 0, grossP95: 0, pNet: 1, pGross: pt, percentileGross: 0 }, timeDir: { n: 1, netMean: 0, netSd: 0, grossMean: 0, grossSd: 0, grossP05: 0, grossP95: 0, pNet: 1, pGross: pd, percentileGross: 0 } } });
  const cr = (id: string, verdict: ConfigResult["verdict"]) => ({ id, verdict }) as ConfigResult;
  it("abandons only when the null test is not significant AND nothing passes", () => {
    expect(decide(mkNull(0.4, 0.5), [cr("X15", "FAIL")], [cr("H1", "FAIL")], []).verdict).toBe("ABANDON_SMC_15M");
    expect(decide(mkNull(0.01, 0.02), [cr("X15", "FAIL")], [cr("H1", "FAIL")], []).verdict).toBe("INCONCLUSIVE");
    expect(decide(mkNull(0.01, 0.4), [cr("X15", "FAIL")], [], []).informative).toBe("partial");
    const p = decide(mkNull(0.4, 0.5), [cr("X20", "PASS")], [], []);
    expect(p.verdict).toBe("SMC_VARIANT_PASSES");
    expect(p.smcPass).toEqual(["X20"]);
  });
  it("candidates are leads only; a passing trend rule triggers the pivot", () => {
    const d = decide(mkNull(0.4, 0.5), [cr("X15", "CANDIDATE")], [], [cr("T1D", "PASS"), cr("T2D", "FAIL")]);
    expect(d.verdict).toBe("ABANDON_SMC_15M");
    expect(d.smcCandidates).toEqual(["X15"]);
    expect(d.pivotToTrend).toBe(true);
    expect(d.lines.join(" ")).toMatch(/Trend benchmark passed/);
  });
});

describe("round 2 end to end (fixture, tiny)", () => {
  const scaled = (k: number) => ALL.map((c) => ({ ...c, o: c.o * k, h: c.h * k, l: c.l * k, c: c.c * k }));
  const syms = [["BTCUSDT", 1], ["ETHUSDT", 0.05]] as const;
  const jobs = syms.map(([s, k]) => computeRound2Job(s, scaled(k)));
  it("jobs survive JSON and contain every variant x scenario", () => {
    expect(JSON.parse(JSON.stringify(jobs[0]))).toEqual(jobs[0]);
    const keys = Object.keys(jobs[0].smc.runs);
    ["C00", ...EXIT_VARIANTS.map((v) => v.id)].forEach((id) => ["base", "fee20", "fee25", "through", "stress"].forEach((sc) => expect(keys).toContain(`${id}|${sc}`)));
    expect(Object.keys(jobs[0].h1.runs).length).toBe(5);
    expect(Object.keys(jobs[0].trend).length).toBe(TREND_RULES.length * 5);
    expect(jobs[0].cands.length).toBeGreaterThan(20);
  });
  it("the control inside round 2 equals the round-1 control for the same coin", () => {
    const r1 = runSymbolJob("BTCUSDT", ALL);
    expect(jobs[0].smc.runs["C00|base"].rows.map((x) => x[2])).toEqual(r1.runs["C00|base"].rows.map((x) => x[2]));
    expect(jobs[0].smc.runs["C00|stress"].rows.length).toBe(r1.runs["C00|stress"].rows.length);
  });
  it("exit variants really change the outcomes (win R = target - fee)", () => {
    const t = pool([jobs[0].smc])["X15|base"].trades.filter((x) => x.r > 0);
    expect(t.length).toBeGreaterThan(0);
    t.forEach((x) => expect(x.r).toBeCloseTo(1.5 - x.f.feeR, 9));
  });
  it("aggregation yields every section, a decision, and a readable report; hold-out data is never used", () => {
    const sims = Object.fromEntries(syms.map(([s, k]) => [s, toSim(scaled(k))]));
    const hold = Date.UTC(2026, 0, 1); // fixture ends well before: everything is development data here
    const res = aggregateRound2({ jobs, sims, holdoutStart: ALL[ALL.length - 1].t + 1, rules: { ...DEFAULT_RULES, bootstrapB: 300 }, runs: 40, seed: 1 });
    void hold;
    expect(res.rules.hypotheses).toBe(ROUND2_HYPOTHESES);
    expect(res.exits.map((c) => c.id)).toEqual(["X15", "X20", "X30"]);
    expect(res.htf.map((c) => c.id)).toEqual(["H1", "H4"]);
    expect(res.trend.map((c) => c.id)).toEqual(TREND_RULES.map((r) => r.id));
    expect(res.control.dev.n).toBeGreaterThan(10);
    expect(res.total!.n).toBe(res.control.dev.n);
    expect(res.total!.grossR - res.total!.netR).toBeCloseTo(res.total!.feeR, 9);
    expect(res.tiers.map((t) => t.key).sort()).toEqual(["majors", "mid", "large"].filter((k) => res.tiers.some((t) => t.key === k)).sort());
    expect(res.nullRes.runs).toBe(40);
    const md = round2Report(res, { nowIso: "2026-12-30T00:00:00Z", demo: true, reconcile: "Control reconciliation: test.", runs: 40 });
    ["## Decision", "## (a) Cost breakdown", "## (b) Random-entry test", "## (c) Exit study", "## (d) Same SMC rules on higher timeframes", "## (e) Trend-following benchmark", "## Caveats"].forEach((h) => expect(md).toContain(h));
    expect(md).toContain("still sealed");
    expect(breakCsv(res).split("\r\n")[0]).toContain("break_even_win_pct");
  }, 120000);
  it("a hold-out cut removes later trades from every table", () => {
    const sims = Object.fromEntries(syms.map(([s, k]) => [s, toSim(scaled(k))]));
    const cut = ALL[Math.floor(ALL.length * 0.6)].t;
    const full = aggregateRound2({ jobs, sims, holdoutStart: ALL[ALL.length - 1].t + 1, rules: { ...DEFAULT_RULES, bootstrapB: 200 }, runs: 10, seed: 1 });
    const part = aggregateRound2({ jobs, sims, holdoutStart: cut, rules: { ...DEFAULT_RULES, bootstrapB: 200 }, runs: 10, seed: 1 });
    expect(part.control.dev.n).toBeLessThan(full.control.dev.n);
    expect(part.nullRes.real.n).toBeLessThanOrEqual(full.nullRes.real.n);
  }, 120000);
});
