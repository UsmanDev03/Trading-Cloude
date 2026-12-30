'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { defaultDeps, type DashboardDeps } from '@/lib/dashboard/api';
import { SIGNAL_COLS, TRADE_COLS, downloadCsv, toCsv } from '@/lib/dashboard/csv';
import { RANGES, equityCurve, filterSignals, historyRows, liveSignals, missedTrades, paginate, summarize, type Range } from '@/lib/dashboard/metrics';
import type { CreateTrade } from '@/lib/dashboard/manual-trade';
import type { DashSignal, DashboardData, ManualTrade } from '@/lib/dashboard/types';
import { SYMBOLS } from '@/lib/smc/symbols';
import { EquityChart } from './equity-chart';
import { HealthPanel } from './health-panel';
import { MyTrades } from './my-trades';
import { CurrentSignals, HistoryTable, MissedTable } from './signal-tables';
import { StatsCards } from './stats-cards';
import { CloseTradeDialog, TradeDialog, type TradeDraft } from './trade-dialogs';

const POLL_MS = 30000;
const PAGE_SIZE = 15;
const SELECT = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

export function Dashboard({ deps = defaultDeps, now: nowProp }: { deps?: DashboardDeps; now?: () => number }) {
  const clock = nowProp ?? Date.now;
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(clock());
  const [range, setRange] = useState<Range>('30d');
  const [symbol, setSymbol] = useState('');
  const [result, setResult] = useState<'all' | 'win' | 'loss' | 'timeout'>('all');
  const [page, setPage] = useState(1);
  const [scanning, setScanning] = useState(false);
  const [draft, setDraft] = useState<TradeDraft | null>(null);
  const [closing, setClosing] = useState<ManualTrade | null>(null);
  const inflight = useRef(false);

  const load = useCallback(async () => {
    if (inflight.current) return;
    inflight.current = true;
    try {
      setData(await deps.load());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      inflight.current = false;
      setNow(clock());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deps]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    const clockTimer = setInterval(() => setNow(clock()), 10000);
    const vis = () => { if (!document.hidden) void load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); clearInterval(clockTimer); document.removeEventListener('visibilitychange', vis); };
  }, [load, clock]);

  const filtered = useMemo(() => filterSignals(data?.signals ?? [], { range, symbol: symbol || undefined }, now), [data, range, symbol, now]);
  const summary = useMemo(() => summarize(filtered), [filtered]);
  const curve = useMemo(() => equityCurve(filtered), [filtered]);
  const live = useMemo(() => liveSignals(data?.signals ?? []).filter((s) => !symbol || s.symbol === symbol), [data, symbol]);
  const missed = useMemo(() => missedTrades(filtered), [filtered]);
  const history = useMemo(() => paginate(historyRows(filtered, result), page, PAGE_SIZE), [filtered, result, page]);
  const logged = useMemo(() => new Set((data?.trades ?? []).filter((t) => t.status === 'open' && t.signal_id).map((t) => t.signal_id as string)), [data]);
  const myTrades = useMemo(() => (data?.trades ?? []).filter((t) => !symbol || t.symbol === symbol), [data, symbol]);

  async function scanNow() {
    setScanning(true);
    try {
      const r = await deps.scanNow();
      if (r.skipped) toast.info('A scan is already running. Try again in a moment.');
      else toast.success(`Scanned ${r.scanned}/${r.total} coins · ${r.newSignals} new signal${r.newSignals === 1 ? '' : 's'}${r.ok ? '' : ` · ${Object.keys(r.errors).length + r.notScanned.length} not scanned`}`);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setScanning(false);
    }
  }

  const takeSignal = (s: DashSignal) =>
    setDraft({ signal_id: s.id, symbol: s.symbol, dir: s.dir > 0 ? 1 : -1, entry: s.entry, stop_loss: s.stop_loss, take_profit: s.take_profit });

  async function saveTrade(t: CreateTrade) {
    await deps.createTrade(t);
    toast.success('Trade logged');
    await load();
  }
  async function closeTrade(id: string, exit: number) {
    await deps.closeTrade(id, exit);
    toast.success('Trade closed');
    await load();
  }
  async function deleteTrade(t: ManualTrade) {
    try {
      await deps.deleteTrade(t.id);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  }

  const exportSignals = () => downloadCsv(`signals-${range}${symbol ? '-' + symbol : ''}-${new Date(now).toISOString().slice(0, 10)}.csv`, toCsv(SIGNAL_COLS, filtered));
  const exportTrades = () => downloadCsv(`my-trades-${new Date(now).toISOString().slice(0, 10)}.csv`, toCsv(TRADE_COLS, myTrades));

  return (
    <main className="mx-auto max-w-7xl space-y-4 p-4">
      {error && (
        <div role="alert" data-testid="load-error" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-600">
          Could not load data: {error}
        </div>
      )}

      <HealthPanel health={data?.health ?? null} now={now} scanning={scanning} onScan={scanNow} />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1" role="group" aria-label="Time range">
          {RANGES.map((r) => (
            <Button key={r.key} size="sm" variant={range === r.key ? 'default' : 'outline'} aria-pressed={range === r.key} onClick={() => { setRange(r.key); setPage(1); }}>
              {r.label}
            </Button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <select aria-label="Coin filter" className={SELECT} value={symbol} onChange={(e) => { setSymbol(e.target.value); setPage(1); }}>
            <option value="">All coins</option>
            {SYMBOLS.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <Button size="sm" variant="outline" onClick={exportSignals} disabled={filtered.length === 0}>
            <Download className="mr-2 h-4 w-4" /> Export signals CSV
          </Button>
        </div>
      </div>

      {!data && !error ? (
        <div className="py-16 text-center text-sm text-muted-foreground">Loading…</div>
      ) : (
        <>
          <StatsCards summary={summary} />
          <div className="grid gap-4 lg:grid-cols-5">
            <div className="lg:col-span-3"><EquityChart points={curve} /></div>
            <div className="lg:col-span-2">
              <Card className="h-full">
                <CardContent className="space-y-2 p-4 text-sm text-muted-foreground">
                  <div className="font-medium text-foreground">How to read this</div>
                  <p>Stats use closed trades only (target, stop or timeout), in the order they finished. Win rate counts trades with R above 0.</p>
                  <p>R is the result in units of risk, after fees. Signals never filled are listed under Missed and are not counted.</p>
                  <p>These are paper-trading signals, not financial advice.</p>
                </CardContent>
              </Card>
            </div>
          </div>

          <CurrentSignals signals={live} loggedSignalIds={logged} onTake={takeSignal} />

          <Card>
            <CardContent className="p-4">
              <Tabs defaultValue="history">
                <TabsList>
                  <TabsTrigger value="history">History ({historyRows(filtered).length})</TabsTrigger>
                  <TabsTrigger value="missed">Missed ({missed.length})</TabsTrigger>
                  <TabsTrigger value="mine">My trades ({myTrades.length})</TabsTrigger>
                </TabsList>
                <TabsContent value="history" className="pt-3">
                  <div className="flex items-center gap-2 pb-3 text-sm">
                    <label htmlFor="result-filter" className="text-muted-foreground">Result</label>
                    <select id="result-filter" className={SELECT} value={result} onChange={(e) => { setResult(e.target.value as typeof result); setPage(1); }}>
                      <option value="all">All</option><option value="win">Wins</option><option value="loss">Stopped out</option><option value="timeout">Timed out</option>
                    </select>
                  </div>
                  <HistoryTable rows={history.items} page={history.page} pages={history.pages} total={history.total} onPage={setPage} />
                </TabsContent>
                <TabsContent value="missed" className="pt-3"><MissedTable rows={missed} /></TabsContent>
                <TabsContent value="mine" className="pt-3">
                  <MyTrades trades={myTrades} onLog={() => setDraft({ symbol: symbol || SYMBOLS[0], dir: 1 })} onClose={setClosing} onDelete={deleteTrade} onExport={exportTrades} />
                </TabsContent>
              </Tabs>
            </CardContent>
          </Card>
        </>
      )}

      {draft && <TradeDialog open onOpenChange={(o) => !o && setDraft(null)} draft={draft} onSubmit={saveTrade} />}
      <CloseTradeDialog trade={closing} onOpenChange={(o) => !o && setClosing(null)} onSubmit={closeTrade} />
    </main>
  );
}
