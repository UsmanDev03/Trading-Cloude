# Filter research (Phase 1)

Goal: find out, with out-of-sample evidence, whether any filter on top of the SMC strategy has a real edge, and produce an allowlist/blacklist the live scanner can enforce (Phase 2). The SMC core is not touched; filters are wrappers applied after detection.

## Run it (on your machine; about 20 minutes)

```bash
npm install
# 1. Diagnostic first: dashboard > "Export signals CSV" (range: All time), save as live-signals.csv
npm run research:download                      # ~4 years of 15m candles for the 20 coins -> research/data (a few minutes)
npm run research:diagnose -- --csv=live-signals.csv
# 2. Research
npm run research:run -- --jobs=4               # ~3 min on 4 cores (about 35 s per coin on one core, cached afterwards)
#    read research/out/report.md, configs.csv, slices.csv, cells.csv
# 3. Only if a filter passed: the one-time hold-out check
npm run research:run -- --final
# 4. Publish (writes config/allowlist.json, activates it in Supabase; run the scanner_config migration first)
npm run research:publish
```

`npm run research:demo` runs the same pipeline on a tiny fixture to show the report format (not evidence).

## What it does

1. **Data**: monthly zips from data.binance.vision, REST for the unpublished tail (falls back to `data-api.binance.vision`). Spot only, closed candles only, microsecond timestamps normalised, gaps and bad candles reported in `research/data/manifest.json`.
2. **Signal stream**: detection runs once at every candle with the live settings. Any filter and cost scenario is then replayed in memory with the backtest's own sequencing rule (one trade per coin at a time). With no filter it reproduces `smcBacktest` trade for trade (tested), so results are comparable to the live scanner.
3. **Features** (only data closed at the signal candle; a truncation test proves it): direction, setup, grade, session, EMA-384 trend, closed-4H EMA-50 and swing-structure agreement, 15m and 4H ADX(14), fee in R.
4. **Fifteen pre-registered configs** (`lib/research/configs.ts`): the base strategy as control plus 14 hypotheses. Adding configs later raises the multiple-testing bar, so decide them before running.
5. **Scenarios**: base (touch fill, 0.12% fee), fee 0.20%, fee 0.25%, "must trade through 5 bps", and stress (through + 0.20% + 5 bps slippage on stops).
6. **Acceptance rule** (all must hold on the development period, last 9 months held out):
   - at least 300 pooled trades;
   - weekly-clustered bootstrap lower bound of mean R > 0 at 5% / 14 (Bonferroni);
   - mean R > 0 in the stress scenario;
   - no calendar year (>= 50 trades) with mean R <= 0;
   - walk-forward (train 24 months, test 6, expanding): pooled out-of-sample mean R > 0 and at least 2/3 of test folds positive.

   "CANDIDATE" means it passes with the unadjusted 90% bound only: a lead, not an edge.
7. **Blacklist**: single coin / tier / direction / setup / session / grade slices that are confidently negative (upper bound < 0, adjusted). Often empty, and that is a valid answer.
8. **Hold-out**: evaluated once, only for a config that already passed. `--final` refuses a second look unless you pass `--rerun-holdout`.

## Reading the result

- A run that finds **no passing filter** is a real finding: it means the data cannot support any of the 14 ideas. Do not lower the gates to get an answer; collect more data or revise the strategy.
- `cells.csv` is the descriptive per (coin, direction, setup, session, grade) table you asked for. It is not used for decisions: most cells have only a handful of trades.
- Compare `report.md` > "Expected versus your live results": it states the chance of your live win rate under the backtest's win rate.

## Files

| Path | What |
|---|---|
| `lib/research/*` | data parsing, features, scenarios, signal stream, statistics, evaluation, report, config schema |
| `scripts/research/*` | CLIs: download, run, diagnose, publish |
| `config/allowlist.json` | versioned config (placeholder `unresearched` until you publish) |
| `supabase/migrations/20261230000000_scanner_config.sql` | `scanner_config` table, one active row, service-role-only writes |
| `research/data`, `research/out` | data and outputs (git-ignored) |

---

# Round 2: trying to disprove SMC 15m

Round 1 found no passing filter (control: 2,330 trades, 27.1% wins, -0.172R). Round 2 asks whether the strategy has any edge at all. The SMC core and the live scanner are frozen.

```bash
npm run research:round2 -- --jobs=4            # about 45 s per coin on one core (3-4 min with 4 jobs); needs research/data from round 1
npm run research:round2:demo                   # tiny fixture, shows the report format only
```
Output: `research/out/round2/report-round2.md` and `breakdown.csv`. The first line of the report reconciles the control against `research/out/configs.csv` (same trades and avg R, or it says it does not).

| | Question | How |
|---|---|---|
| a | Where does the loss come from? | net R = gross R - fee R, by tier, coin, direction, year; break-even win rate; median stop size |
| b | Is SMC timing informative? | same stop/target geometry, fees, fills and one-trade-at-a-time rule applied at random candles (1,000 runs; random timing, and random timing + direction). p = share of random runs at least as good |
| c | Is the target the problem? | fixed targets of 1.5R, 2R, 3R on the same signals, re-sequenced |
| d | Is 15m too noisy / fee-heavy? | the same SMC rules run on 1H and 4H bars built from the 15m data (complete bars only) |
| e | Does a trivial benchmark do better? | long-only Donchian 20/10 and EMA 20/100 on daily and 4H bars, entry at the next open, 2 x ATR stop = 1R, same cost scenarios |

All variants go through the same acceptance gates, with the multiple-testing family widened to 23 (14 from round 1 + 9 new). The hold-out stays sealed.

**Decision rule (fixed before running):** abandon SMC on 15m if the random-entry test is not significant (p >= 0.05 in both modes) AND no exit or timeframe variant passes every gate. If a trend rule passes, the next step is to design that approach properly and confirm it on the hold-out.
