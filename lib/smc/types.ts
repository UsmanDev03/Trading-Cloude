export interface Candle {
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
  d?: number;
  w?: number;
  hr?: number;
}

export type PrepCandle = Candle & { d: number; w: number; hr: number };

export interface DayAgg {
  o: number;
  h: number;
  l: number;
  ah: number;
  al: number;
  first: number;
}

export interface WeekAgg {
  h: number;
  l: number;
  first: number;
}

export interface LiquidityLevel {
  n: string;
  p: number;
  w: number;
  f: number;
}

export interface Prep {
  C: PrepCandle[];
  dm: Record<number, DayAgg>;
  wm: Record<number, WeekAgg>;
  ph: number[];
  pl: number[];
  K: number;
  atr: number[];
  ema: number[];
  rsi: number[];
}

export type TradeResult =
  | "win"
  | "loss"
  | "timeout"
  | "cancel"
  | "pending"
  | "open";

export interface SmcTrade {
  i: number;
  s: number;
  t: number;
  dir: number;
  en: number;
  sl: number;
  tp: number;
  sd: number;
  rr: number;
  lv: string;
  lp: number;
  type: string;
  tg: string;
  kz: string;
  score: number;
  grade: string;
  why: string[];
  res?: TradeResult;
  r?: number;
  xi?: number;
  fee?: number;
}

export interface StatGroup {
  n: number;
  win: number;
  exp: number;
  tot: number;
  dd: number;
}
