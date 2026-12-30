/* The pre-registered daily trend-following configurations. */
import type { Clause } from "./spec";
import type { TrendRule } from "./round2/trend";

export interface FilterConfig { id: string; label: string; spec: Clause[]; trendRule?: TrendRule }

/* Trend rules we will use for the ensemble */
const DAY = 86400000;
const T_DONCHIAN: TrendRule = { id: "T1D", label: "Daily Donchian 20/10 breakout, long-only", barMs: DAY, kind: "donchian", a: 20, b: 10 };
const T_EMA: TrendRule = { id: "T2D", label: "Daily EMA 20/100 cross, long-only", barMs: DAY, kind: "ema", a: 20, b: 100 };
export const C01_RULE: TrendRule = {
  id: "C01",
  label: "Daily Donchian 20/40 breakout",
  barMs: DAY,
  kind: "ensemble",
  a: 20,
  b: 10,
  c: [40],
  allowShort: true
};
const C02_RULE: TrendRule = { id: "C02", label: "Daily Donchian 20/40/60 breakout", barMs: DAY, kind: "ensemble", a: 20, b: 10, c: [40, 60] };
const C03_RULE: TrendRule = { id: "C03", label: "Daily Donchian 20/10 + RS filter", barMs: DAY, kind: "donchian", a: 20, b: 10, rs: true };
const C04_RULE: TrendRule = { id: "C04", label: "Daily Donchian 20/40/80 voting (2/3)", barMs: DAY, kind: "ensemble", a: 20, b: 10, c: [40, 80] };

/* 4 Pre-registered Daily Trend Configurations (C01-C04) for Round 4
   C00 is the control (base). */
export const TREND_CONFIGS: FilterConfig[] = [
  { id: "C00", label: "Trend Base (Control)", spec: [] },
  { id: "C01", label: "Daily Donchian 20/40", spec: [], trendRule: C01_RULE },
  { id: "C02", label: "Daily Donchian 20/40/60", spec: [], trendRule: C02_RULE },
  { id: "C03", label: "Daily Donchian 20/10 + RS", spec: [], trendRule: C03_RULE },
  { id: "C04", label: "Daily Donchian 20/40/80 Voting", spec: [], trendRule: C04_RULE },
];

export const CONFIGS = TREND_CONFIGS;
export const HYPOTHESES = TREND_CONFIGS.length - 1;
