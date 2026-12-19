/* Unit tests for the ported SMC engine, using golden values produced by the
   original HTML implementation (tests/golden/smc-original.js) on synthetic data. */
import { describe, it, expect } from "vitest";
import * as port from "@/lib/smc/engine";
import * as golden from "./golden/smc-original";
import type { Candle } from "@/lib/smc/types";

function mkCandles(values: [number, number, number, number, number][]): Candle[] {
  // [o, h, l, c, v]; timestamps start 2024-01-01 00:00 UTC, spaced 15m
  const t0 = Date.UTC(2024, 0, 1);
  return values.map((x, i) => ({
    t: t0 + i * 900000,
    o: x[0],
    h: x[1],
    l: x[2],
    c: x[3],
    v: x[4],
  }));
}

/* 30 flat candles with mild noise: enough for atr/ema/rsi/levels smoke tests */
const BASE: [number, number, number, number, number][] = Array.from(
  { length: 40 },
  (_, i) => {
    const o = 100 + Math.sin(i / 3);
    return [o, o + 1, o - 1, o + Math.cos(i / 2) * 0.4, 10 + i];
  },
);

describe("indicators", () => {
  it("emaS matches golden", () => {
    const a = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(port.emaS(a, 4)).toEqual(golden.emaS(a, 4));
  });

  it("rsiS matches golden", () => {
    const a = Array.from({ length: 60 }, (_, i) => 100 + Math.sin(i) * 5 + i * 0.1);
    const gp = golden.rsiS(a, 14);
    const pp = port.rsiS(a, 14);
    expect(pp.length).toBe(gp.length);
    gp.forEach((v: number, i: number) => expect(pp[i]).toBeCloseTo(v, 12));
  });

  it("atrS matches golden", () => {
    const C = mkCandles(BASE);
    const gp = golden.atrS(C, 14);
    const pp = port.atrS(C, 14);
    gp.forEach((v: number, i: number) => expect(pp[i]).toBeCloseTo(v, 12));
  });
});

describe("helpers", () => {
  it("dayOf / weekOf match golden", () => {
    for (const t of [0, Date.UTC(2024, 0, 1), Date.UTC(2024, 5, 15, 13, 45)]) {
      expect(port.dayOf(t)).toBe(golden.dayOf(t));
      expect(port.weekOf(t)).toBe(golden.weekOf(t));
    }
  });

  it("mxH / mnL match golden", () => {
    const C = mkCandles(BASE);
    expect(port.mxH(C, 5, 20)).toBe(golden.mxH(C, 5, 20));
    expect(port.mnL(C, 5, 20)).toBe(golden.mnL(C, 5, 20));
  });

  it("smcGrade boundaries", () => {
    expect(port.smcGrade(10)).toBe("A+");
    expect(port.smcGrade(8)).toBe("A+");
    expect(port.smcGrade(7.9)).toBe("A");
    expect(port.smcGrade(6)).toBe("A");
    expect(port.smcGrade(5.9)).toBe("B");
    expect(port.smcGrade(0)).toBe("B");
  });

  it("stats matches golden", () => {
    const trades = [{ r: 2 }, { r: -1 }, { r: 0.5 }, { r: -1 }, { r: 3 }];
    expect(port.stats(trades)).toEqual(golden.stats(trades));
    expect(port.stats([])).toEqual({ n: 0, win: 0, exp: 0, tot: 0, dd: 0 });
  });
});

describe("smcPrep", () => {
  it("produces identical day/week maps and pivots to golden", () => {
    const C = mkCandles(BASE);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gp: any = golden.smcPrep(JSON.parse(JSON.stringify(C)));
    const pp = port.smcPrep(JSON.parse(JSON.stringify(C)));
    expect(pp.ph).toEqual(gp.ph);
    expect(pp.pl).toEqual(gp.pl);
    expect(Object.keys(pp.dm)).toEqual(Object.keys(gp.dm));
    expect(Object.keys(pp.wm)).toEqual(Object.keys(gp.wm));
    const dayKeys = Object.keys(gp.dm);
    for (const k of dayKeys) {
      expect(pp.dm[Number(k)]).toEqual(gp.dm[Number(k)]);
    }
  });

  it("Asia range only aggregates candles before 07:00 UTC", () => {
    // candle at 06:45 with big high, candle at 08:00 with even bigger high
    const t0 = Date.UTC(2024, 0, 1, 6, 45);
    const C: Candle[] = [
      { t: t0, o: 100, h: 105, l: 99, c: 101, v: 1 },
      { t: Date.UTC(2024, 0, 1, 8, 0), o: 101, h: 110, l: 100, c: 105, v: 1 },
    ];
    const pp = port.smcPrep(C);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const gp: any = golden.smcPrep(JSON.parse(JSON.stringify(C)));
    const day = Object.keys(gp.dm)[0];
    expect(pp.dm[Number(day)].ah).toBe(105);
    expect(gp.dm[Number(day)].ah).toBe(105);
    expect(pp.dm[Number(day)].h).toBe(110);
  });
});

describe("smcLv / smcSweep / smcDetect on synthetic setup", () => {
  it("port level list matches golden on real fixture slice", () => {
    const fix = require("./fixtures/btcusdt-15m-120d.json");
    const C: Candle[] = fix.candles.slice(1000, 1500);
    const gp = golden.smcPrep(JSON.parse(JSON.stringify(C)));
    const pp = port.smcPrep(JSON.parse(JSON.stringify(C)));
    for (const s of [400, 410, 430]) {
      expect(port.smcLv(pp, s, 1)).toEqual(golden.smcLv(gp, s, 1));
      expect(port.smcLv(pp, s, -1)).toEqual(golden.smcLv(gp, s, -1));
      expect(port.smcSweep(pp, s, 1)).toEqual(golden.smcSweep(gp, s, 1));
      expect(port.smcSweep(pp, s, -1)).toEqual(golden.smcSweep(gp, s, -1));
    }
  });
});

describe("smcSim outcome branches", () => {
  function runSimSetup(outcome: "win" | "loss" | "cancel" | "timeout") {
    // Build a minimal prep with a hand-made trade, then drive smcSim with crafted candles.
    const t0 = Date.UTC(2024, 0, 1);
    const mk = (h: number, l: number, c: number): Candle => ({
      t: t0,
      o: 100,
      h,
      l,
      c,
      v: 1,
    });
    let seq: Candle[];
    const trade = {
      i: 0,
      s: 0,
      t: t0,
      dir: 1,
      en: 100,
      sl: 95,
      tp: 110,
      sd: 5,
      rr: 2,
      lv: "PDH (previous day high)",
      lp: 101,
      type: "FVG",
      tg: "PDH",
      kz: "",
      score: 6,
      grade: "A",
      why: [],
    };
    if (outcome === "win") seq = [mk(102, 99, 100), mk(102, 100, 101), mk(111, 100, 110)];
    else if (outcome === "loss") seq = [mk(102, 99, 100), mk(101, 94, 95)];
    else if (outcome === "timeout")
      seq = Array.from({ length: 98 }, (_, k) => mk(101, 99, 100));
    else seq = [mk(102, 99, 100), mk(112, 101, 110)]; // target hit before fill
    const gp = golden.smcPrep(JSON.parse(JSON.stringify(seq)));
    const pp = port.smcPrep(JSON.parse(JSON.stringify(seq)));
    const gRes = golden.smcSim(gp, { ...trade }, 0.12);
    const pRes = port.smcSim(pp, { ...trade }, 0.12);
    return { gRes, pRes };
  }

  it("win branch identical", () => {
    const { gRes, pRes } = runSimSetup("win");
    expect(pRes.res).toBe("win");
    expect(gRes.res).toBe("win");
    expect(pRes.r).toBeCloseTo(gRes.r!, 12);
    expect(pRes.xi).toBe(gRes.xi);
  });

  it("loss branch identical", () => {
    const { gRes, pRes } = runSimSetup("loss");
    expect(pRes.res).toBe("loss");
    expect(gRes.res).toBe("loss");
    expect(pRes.r).toBeCloseTo(gRes.r!, 12);
  });

  it("timeout branch identical", () => {
    const { gRes, pRes } = runSimSetup("timeout");
    expect(pRes.res).toBe("timeout");
    expect(gRes.res).toBe("timeout");
    expect(pRes.r).toBeCloseTo(gRes.r!, 12);
  });

  it("cancel branch identical (target hit without fill)", () => {
    const { gRes, pRes } = runSimSetup("cancel");
    expect(pRes.res).toBe("cancel");
    expect(gRes.res).toBe("cancel");
    expect(pRes.xi).toBe(gRes.xi);
  });
});
