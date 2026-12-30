import { readFileSync, readdirSync } from "node:fs";
import { decodeCandles } from "./lib/research/binfmt";
import { resampleCandles } from "./lib/research/round2/resample";
import { TREND_RULES, trendTrades, costsOf } from "./lib/research/round2/trend";
import { SCENARIOS } from "./lib/research/scenarios";

async function main() {
  const symbol = "BTCUSDT";
  const dataDir = "research/data";
  const bin = readFileSync(`${dataDir}/${symbol}.bin`);
  const C = decodeCandles(bin);
  const bd = resampleCandles(C, 86400000);

  console.log(`Symbol: ${symbol}, Daily candles: ${bd.length}`);

  TREND_RULES.forEach((rule) => {
    const sc = SCENARIOS[0]; // base
    const trades = trendTrades(bd, rule, costsOf(sc));
    console.log(`${rule.id} (${rule.label}): ${trades.length} trades`);
  });
}

main().catch(console.error);
