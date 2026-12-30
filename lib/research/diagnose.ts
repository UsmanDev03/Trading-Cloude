/* Diagnostic: replay the backtest over the live period and compare with what the live scanner recorded. */
import type { Candle } from "@/lib/smc/types";
import { SCENARIOS, SCENARIO_BY_ID, simScenario, type SimOutcome } from "./scenarios";
import { buildCandidates, sequence } from "./stream";
import { tradeStats } from "./stats";

export interface LiveRow {
  signal_time: number; symbol: string; dir: number; grade: string; setup: string; entry: number; stop_loss: number; take_profit: number;
  status: string; r_multiple: number | null;
}

export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
    else if (ch === '"') q = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/** Reads the dashboard's "Export signals CSV" file. */
export function parseLiveCsv(text: string): LiveRow[] {
  const lines = text.replace(/^\ufeff/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return [];
  const head = parseCsvLine(lines[0]);
  const col = (n: string) => {
    const k = head.indexOf(n);
    if (k < 0) throw new Error(`CSV is missing column "${n}" (use the dashboard's "Export signals CSV")`);
    return k;
  };
  const c = { t: col("signal_time_utc"), sym: col("symbol"), side: col("side"), grade: col("grade"), setup: col("setup"), en: col("entry"), sl: col("stop_loss"), tp: col("take_profit"), st: col("status"), r: col("r_multiple") };
  return lines.slice(1).map((l) => {
    const f = parseCsvLine(l);
    const t = Date.parse(f[c.t]);
    if (!Number.isFinite(t)) throw new Error(`bad signal_time_utc: ${f[c.t]}`);
    return {
      signal_time: t, symbol: f[c.sym], dir: f[c.side] === "LONG" ? 1 : -1, grade: f[c.grade], setup: f[c.setup],
      entry: Number(f[c.en]), stop_loss: Number(f[c.sl]), take_profit: Number(f[c.tp]), status: f[c.st], r_multiple: f[c.r] === "" ? null : Number(f[c.r]),
    };
  });
}

export type Category = "same" | "different_outcome" | "not_reproduced";
export interface SignalDiag {
  symbol: string; time: number; category: Category; live: string; liveR: number | null; replay: string | null; replayR: number | null;
  perScenario: Record<string, { res: SimOutcome["res"]; r: number | null }>; note: string;
}
export interface Group { n: number; wins: number; winRate: number; avgR: number; totalR: number }
export interface DiagnoseResult {
  rows: SignalDiag[]; replayOnly: { symbol: string; time: number; res: string }[]; missingData: string[];
  live: Group; byScenario: Record<string, Group & { cancels: number }>; counts: Record<Category, number>;
}

const closed = (s: string) => s === "win" || s === "loss" || s === "timeout";
const grp = (rs: number[]): Group => { const s = tradeStats(rs); return { n: s.n, wins: s.wins, winRate: s.winRate, avgR: s.avgR, totalR: s.totalR }; };

export function diagnose(live: LiveRow[], candles: Record<string, Candle[]>): DiagnoseResult {
  const rows: SignalDiag[] = [], replayOnly: DiagnoseResult["replayOnly"] = [], missingData: string[] = [];
  const syms = Array.from(new Set(live.map((l) => l.symbol)));
  const scenR: Record<string, number[]> = {}, scenCancels: Record<string, number> = {};
  SCENARIOS.forEach((s) => { scenR[s.id] = []; scenCancels[s.id] = 0; });

  for (const sym of syms) {
    const C = candles[sym];
    const mine = live.filter((l) => l.symbol === sym);
    if (!C || !C.length) { missingData.push(sym); mine.forEach((l) => rows.push({ symbol: sym, time: l.signal_time, category: "not_reproduced", live: l.status, liveR: l.r_multiple, replay: null, replayR: null, perScenario: {}, note: "no candle data for this coin" })); continue; }
    const { P, cands } = buildCandidates(C);
    const matched = new Set<number>();
    for (const l of mine) {
      const cand = cands.find((c) => c.t === l.signal_time && c.st.dir === l.dir);
      if (!cand) { rows.push({ symbol: sym, time: l.signal_time, category: "not_reproduced", live: l.status, liveR: l.r_multiple, replay: null, replayR: null, perScenario: {}, note: C[C.length - 1].t < l.signal_time ? "candles end before this signal (download newer data)" : "the engine does not produce this signal on this data" }); continue; }
      matched.add(cand.i);
      const per: SignalDiag["perScenario"] = {};
      SCENARIOS.forEach((s) => {
        const o = simScenario(P, cand.st, s);
        per[s.id] = { res: o.res, r: o.r };
        if (closed(o.res)) scenR[s.id].push(o.r as number);
        else if (o.res === "cancel") scenCancels[s.id]++;
      });
      const b = per.base;
      const entryOk = Math.abs(cand.st.en - l.entry) <= Math.abs(l.entry) * 1e-6;
      const same = entryOk && b.res === l.status && (b.r === null ? l.r_multiple === null : l.r_multiple !== null && Math.abs(b.r - l.r_multiple) < 0.02);
      rows.push({ symbol: sym, time: l.signal_time, category: same ? "same" : "different_outcome", live: l.status, liveR: l.r_multiple, replay: b.res, replayR: b.r, perScenario: per, note: same ? "" : entryOk ? "same signal, different outcome" : "same candle, different entry price" });
    }
    const first = Math.min(...mine.map((l) => l.signal_time));
    sequence(P, cands, () => true, SCENARIO_BY_ID.base, sym).filter((t) => t.t >= first && !matched.has(t.i)).forEach((t) => replayOnly.push({ symbol: sym, time: t.t, res: t.res }));
  }

  const liveClosed = live.filter((l) => closed(l.status) && l.r_multiple !== null).map((l) => l.r_multiple as number);
  const byScenario: DiagnoseResult["byScenario"] = {};
  SCENARIOS.forEach((s) => (byScenario[s.id] = { ...grp(scenR[s.id]), cancels: scenCancels[s.id] }));
  const counts: Record<Category, number> = { same: 0, different_outcome: 0, not_reproduced: 0 };
  rows.forEach((r) => counts[r.category]++);
  return { rows, replayOnly, missingData, live: grp(liveClosed), byScenario, counts };
}

export function diagnoseMarkdown(d: DiagnoseResult, nowIso: string): string {
  const g = (x: Group) => `${x.n} closed, ${x.wins} wins (${x.winRate.toFixed(1)}%), avg ${x.avgR >= 0 ? "+" : ""}${x.avgR.toFixed(3)}R, total ${x.totalR >= 0 ? "+" : ""}${x.totalR.toFixed(2)}R`;
  const L = [`# Live versus replay diagnostic`, `Generated ${nowIso}.\n`, `## Is the live scanner doing what the backtest does?`];
  L.push(`- Live signals compared: ${d.rows.length}. Identical to the replay (same signal, entry and outcome): **${d.counts.same}**. Same signal but different outcome: **${d.counts.different_outcome}**. Not reproduced by the engine: **${d.counts.not_reproduced}**. Signals the replay has that live does not: **${d.replayOnly.length}**.`);
  if (d.missingData.length) L.push(`- No candle data for: ${d.missingData.join(", ")}.`);
  const verdict = d.counts.not_reproduced + d.counts.different_outcome + d.replayOnly.length === 0
    ? "The live scanner reproduces the backtest exactly on this period. The weak live result is therefore a property of the strategy and fills, not an implementation bug."
    : "There are differences. Investigate the rows below before drawing conclusions about the strategy: they point to data, timing or implementation, not to the edge.";
  L.push(`\n**${verdict}**`);
  L.push(`\n## The same signals under different cost and fill assumptions`);
  L.push(`| Basis | Closed trades, results |\n|---|---|\n| Live, as recorded | ${g(d.live)} |`);
  SCENARIOS.forEach((s) => L.push(`| Replay, ${s.label} | ${g(d.byScenario[s.id])}; ${d.byScenario[s.id].cancels} not filled |`));
  L.push(`\nIf the 'through' or 'stress' rows are close to the live result and 'base' is not, optimistic fill and cost assumptions explain the gap.`);
  const bad = d.rows.filter((r) => r.category !== "same");
  if (bad.length) { L.push(`\n## Differences\n| Time (UTC) | Coin | Live | Replay | Note |\n|---|---|---|---|---|`); bad.forEach((r) => L.push(`| ${new Date(r.time).toISOString().slice(0, 16)} | ${r.symbol} | ${r.live} ${r.liveR ?? ""} | ${r.replay ?? "-"} ${r.replayR === null ? "" : r.replayR.toFixed(2)} | ${r.note} |`)); }
  if (d.replayOnly.length) { L.push(`\n## Signals only the replay has`); d.replayOnly.forEach((r) => L.push(`- ${new Date(r.time).toISOString().slice(0, 16)} ${r.symbol}: ${r.res}`)); }
  return L.join("\n") + "\n";
}
