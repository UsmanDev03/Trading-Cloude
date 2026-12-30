/* Serializable filter rules. The research scripts and (in Phase 2) the live scanner evaluate the SAME specs. */
import type { Features } from "./features";

export type Field = "dir" | "type" | "grade" | "score" | "session" | "htf384" | "h4ema" | "h4struct" | "adx15" | "adx4h" | "feeR";
export type Clause =
  | { field: Field; op: "eq"; value: string | number | boolean }
  | { field: Field; op: "in"; value: (string | number)[] }
  | { field: Field; op: "gte" | "gt" | "lte" | "lt"; value: number };

/** A clause on a missing (null) feature fails: unknown history never lets a signal through a filter. */
export function evalClause(c: Clause, f: Features): boolean {
  const v = f[c.field] as string | number | boolean | null;
  if (v === null || v === undefined) return false;
  switch (c.op) {
    case "eq": return v === c.value;
    case "in": return (c.value as (string | number)[]).indexOf(v as string | number) >= 0;
    case "gte": return (v as number) >= c.value;
    case "gt": return (v as number) > c.value;
    case "lte": return (v as number) <= c.value;
    case "lt": return (v as number) < c.value;
  }
}
export const evalSpec = (spec: Clause[], f: Features) => spec.every((c) => evalClause(c, f));

/* ---- coin tiers (fixed in advance by market size / liquidity, not by results) ---- */
export const TIERS: Record<string, string[]> = {
  majors: ["BTCUSDT", "ETHUSDT"],
  large: ["BNBUSDT", "SOLUSDT", "XRPUSDT", "ADAUSDT", "DOGEUSDT", "TRXUSDT", "LINKUSDT", "LTCUSDT", "BCHUSDT", "DOTUSDT", "AVAXUSDT"],
  mid: ["NEARUSDT", "ATOMUSDT", "UNIUSDT", "ETCUSDT", "SHIBUSDT", "SUIUSDT"],
  gold: ["PAXGUSDT"],
};
export const tierOf = (symbol: string): string => Object.keys(TIERS).find((t) => TIERS[t].indexOf(symbol) >= 0) ?? "other";

export type BlacklistDim = "symbol" | "tier" | "dir" | "type" | "session" | "grade";
export interface BlacklistEntry { dimension: BlacklistDim; value: string | number }

export function blockedBy(black: BlacklistEntry[], symbol: string, f: Features): BlacklistEntry | null {
  for (const b of black) {
    const v = b.dimension === "symbol" ? symbol : b.dimension === "tier" ? tierOf(symbol) : b.dimension === "dir" ? f.dir : b.dimension === "type" ? f.type : b.dimension === "session" ? f.session : f.grade;
    if (v === b.value) return b;
  }
  return null;
}
