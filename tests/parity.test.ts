/* THE parity test: ported TypeScript engine vs the original HTML JS engine,
   run on the identical 120-day BTCUSDT 15m candle fixture.
   Also prints the backtest report (win rate, avg R, total R, max DD, cancels,
   training 60% / test 40%). */
import { describe, it, expect } from "vitest";
import * as port from "@/lib/smc/engine";
import * as golden from "./golden/smc-original";
import type { Candle, SmcTrade } from "@/lib/smc/types";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const FEE = 0.12;
const MAX_FEE_R = 0.3;

interface Fixture {
  symbol: string;
  candles: Candle[];
}

const fix: Fixture = JSON.parse(
  readFileSync(resolve(__dirname, "fixtures/btcusdt-15m-120d.json"), "utf8"),
);

const ALL: Candle[] = fix.candles;
// 120-day window = last 120*96 candles (what smcRun analyses); also run the full fixture.
const WINDOWS: [string, Candle[]][] = [
  ["120d window (11,520 candles)", ALL.slice(-120 * 96)],
  [`full fixture (${ALL.length} candles)`, ALL],
];

function report(trades: SmcTrade[]) {
  const cl = trades.filter((t) => t.res === "win" || t.res === "loss" || t.res === "timeout") as (SmcTrade & { r: number })[];
  const nc = trades.filter((t) => t.res === "cancel").length;
  const cut = Math.floor(cl.length * 0.6);
  const s1 = port.stats(cl.slice(0, cut));
  const s2 = port.stats(cl.slice(cut));
  const sa = port.stats(cl);
  const g: Record<string, typeof cl> = { "A+": [], A: [], B: [] };
  cl.forEach((t) => g[t.grade].push(t));
  return { total: trades.length, cl: cl.length, nc, all: sa, train: s1, test: s2, grades: g };
}

function fmtStats(s: { n: number; win: number; exp: number; tot: number; dd: number }) {
  return s.n
    ? `${s.n} trades, win ${s.win.toFixed(2)}%, avg ${s.exp.toFixed(4)}R, total ${s.tot.toFixed(2)}R, maxDD ${s.dd.toFixed(2)}R`
    : "no trades";
}

for (const [label, src] of WINDOWS) {
  describe(`SMC parity: ${label}`, () => {
    const C: Candle[] = src.map((c) => ({ ...c }));
    const gTrades: SmcTrade[] = golden.smcBacktest(golden.smcPrep(JSON.parse(JSON.stringify(C))), FEE);
    const pTrades: SmcTrade[] = port.smcBacktest(port.smcPrep(JSON.parse(JSON.stringify(C))), FEE, MAX_FEE_R);

    it("produces the identical trade list", () => {
      expect(pTrades.length).toBe(gTrades.length);
      for (let k = 0; k < gTrades.length; k++) {
        const p = pTrades[k];
        const g = gTrades[k];
        expect(p.res).toBe(g.res);
        expect(p.dir).toBe(g.dir);
        expect(p.i).toBe(g.i);
        expect(p.en).toBeCloseTo(g.en, 8);
        expect(p.sl).toBeCloseTo(g.sl, 8);
        expect(p.tp).toBeCloseTo(g.tp, 8);
        expect(p.sd).toBeCloseTo(g.sd, 8);
        expect(p.rr).toBeCloseTo(g.rr, 8);
        expect(p.score).toBe(g.score);
        expect(p.grade).toBe(g.grade);
        expect(p.type).toBe(g.type);
        expect(p.lv).toBe(g.lv);
        expect(p.tg).toBe(g.tg);
        expect(p.kz).toBe(g.kz);
        expect(p.why).toEqual(g.why);
        if (g.r !== undefined) expect(p.r).toBeCloseTo(g.r, 8);
        expect(p.xi).toBe(g.xi);
      }
    });

    it("produces the identical stats report (within tolerance)", () => {
      const rp = report(pTrades);
      const rg = report(gTrades);
      expect(rp.total).toBe(rg.total);
      expect(rp.cl).toBe(rg.cl);
      expect(rp.nc).toBe(rg.nc);
      const lines: string[] = [];
      const cmp = (name: string, a: { n: number; win: number; exp: number; tot: number; dd: number }, b: typeof a) => {
        lines.push(`PORT    ${name}: ${fmtStats(a)}`);
        lines.push(`GOLDEN  ${name}: ${fmtStats(b)}`);
        expect(a.n).toBe(b.n);
        if (b.n) {
          expect(Math.abs(a.win - b.win)).toBeLessThanOrEqual(0.1);
          expect(Math.abs(a.exp - b.exp)).toBeLessThanOrEqual(0.01);
          expect(Math.abs(a.tot - b.tot)).toBeLessThanOrEqual(0.01);
          expect(Math.abs(a.dd - b.dd)).toBeLessThanOrEqual(0.01);
        }
      };
      cmp("ALL", rp.all, rg.all);
      cmp("TRAIN (first 60%)", rp.train, rg.train);
      cmp("TEST (last 40%)", rp.test, rg.test);
      const span = (C[C.length - 1].t - C[0].t) / 86400000;
      console.log(
        `\n===== PARITY: ${label} | fee ${FEE}% maxFee ${MAX_FEE_R}R | ${span.toFixed(1)}d =====\n` +
          `Total trades port ${rp.total} / golden ${rg.total} | closed ${rp.cl}/${rg.cl} | cancels ${rp.nc}/${rg.nc}\n` +
          lines.join("\n") + "\n",
      );
    });
  });
}
