/* Downloads the 120-day BTCUSDT 15m fixture used by parity tests.
   Run: node scripts/download-fixture.mjs */
import { writeFileSync, mkdirSync } from "node:fs";

const HOSTS = ["https://api.binance.com", "https://data-api.binance.vision"];

async function getJson(path) {
  let err;
  for (const host of HOSTS) {
    try {
      const r = await fetch(host + path);
      if (r.ok) return await r.json();
      err = new Error("HTTP " + r.status + " from " + host);
    } catch (e) {
      err = e;
    }
  }
  throw err;
}

const symbol = "BTCUSDT";
const pages = Math.ceil((120 * 96 + 500) / 1000);
let all = [];
let end = null;
for (let p = 0; p < pages; p++) {
  const k = await getJson(
    "/api/v3/klines?symbol=" +
      symbol +
      "&interval=15m&limit=1000" +
      (end ? "&endTime=" + end : ""),
  );
  if (!k.length) break;
  all = k
    .map((x) => ({ t: +x[0], o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[5] }))
    .concat(all);
  end = k[0][0] - 1;
  if (k.length < 1000) break;
}
// Mirror smcRun in the HTML tool: drop the still-forming candle.
all = all.slice(0, -1);
const days = (all[all.length - 1].t - all[0].t) / 86400000;
mkdirSync("tests/fixtures", { recursive: true });
writeFileSync(
  "tests/fixtures/btcusdt-15m-120d.json",
  JSON.stringify({ symbol, fetchedAt: new Date().toISOString(), candles: all }),
);
console.log(
  "saved",
  all.length,
  "candles spanning",
  days.toFixed(1),
  "days,",
  new Date(all[0].t).toISOString(),
  "->",
  new Date(all[all.length - 1].t).toISOString(),
);
