import { SYMBOLS } from "@/lib/smc/symbols";

export type Selection = { symbols: readonly string[] } | { error: string };

/** ?symbols=A,B  or  ?batch=2&of=4 (every 4th coin, starting at the 2nd)  or nothing = all 20. */
export function selectSymbols(params: URLSearchParams): Selection {
  const only = params.get("symbols");
  const batch = params.get("batch");
  const of = params.get("of");
  if (only !== null && (batch !== null || of !== null)) return { error: "use either symbols or batch/of, not both" };
  if (only !== null) {
    const list = only.split(",").map((s) => s.trim().toUpperCase()).filter((s) => SYMBOLS.indexOf(s) >= 0);
    return list.length ? { symbols: list } : { error: "no valid symbols" };
  }
  if (batch !== null || of !== null) {
    const b = Number(batch), n = Number(of);
    if (!Number.isInteger(b) || !Number.isInteger(n) || n < 1 || n > SYMBOLS.length || b < 1 || b > n) {
      return { error: `batch must be 1..of and of must be 1..${SYMBOLS.length}` };
    }
    return { symbols: SYMBOLS.filter((_, k) => k % n === b - 1) };
  }
  return { symbols: SYMBOLS };
}
