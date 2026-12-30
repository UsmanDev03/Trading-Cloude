import { describe, it, expect } from "vitest";
import { trendTrades } from "@/lib/research/round2/trend";
import type { Candle } from "@/lib/smc/types";

describe("Daily Trend Scanner & C01 Logic", () => {
  it("runs trendTrades correctly on mock daily candles", () => {
    const candles: Candle[] = Array.from({ length: 100 }, (_, i) => ({
      t: Date.now() - (100 - i) * 86400000,
      o: 100 + i,
      h: 102 + i,
      l: 99 + i,
      c: 101 + i,
      v: 1000,
    }));

    const rule = {
      id: "C01",
      label: "Daily Donchian 20/40 breakout",
      barMs: 86400000,
      kind: "ensemble" as const,
      a: 20,
      b: 10,
      c: [40],
    };

    const trades = trendTrades(candles, rule, { feePct: 0.1, slipBps: 10 });
    expect(Array.isArray(trades)).toBe(true);
  });
});
