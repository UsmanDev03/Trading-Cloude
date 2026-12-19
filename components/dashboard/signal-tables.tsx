import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { statusText } from '@/lib/alerts/format';
import { cancelReason } from '@/lib/dashboard/metrics';
import { fmtPrice, fmtR, fmtTime, rClass, sideText } from '@/lib/dashboard/format';
import type { DashSignal } from '@/lib/dashboard/types';

const side = (dir: number) => <span className={dir > 0 ? 'font-medium text-emerald-500' : 'font-medium text-red-500'}>{sideText(dir)}</span>;
const asAlert = (s: DashSignal) => ({ ...s, created_at: s.created_at, alert_read_at: null }) as Parameters<typeof statusText>[0];

export function CurrentSignals({ signals, loggedSignalIds, onTake }: { signals: DashSignal[]; loggedSignalIds: Set<string>; onTake: (s: DashSignal) => void }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Current signals {signals.length > 0 && <Badge variant="secondary">{signals.length}</Badge>}</CardTitle>
      </CardHeader>
      <CardContent>
        {signals.length === 0 ? (
          <div data-testid="no-live" className="py-6 text-center text-sm text-muted-foreground">
            No active signals. The scanner checks 20 coins every 5 minutes.
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Signal</TableHead><TableHead>Coin</TableHead><TableHead>Side</TableHead><TableHead>Setup</TableHead>
                <TableHead className="text-right">Entry</TableHead><TableHead className="text-right">Stop</TableHead><TableHead className="text-right">Target</TableHead>
                <TableHead className="text-right">RR</TableHead><TableHead>Status</TableHead><TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {signals.map((s) => (
                <TableRow key={s.id} data-testid="live-row">
                  <TableCell className="whitespace-nowrap text-muted-foreground">{fmtTime(s.signal_time)}</TableCell>
                  <TableCell className="font-medium">{s.symbol}</TableCell>
                  <TableCell>{side(s.dir)}</TableCell>
                  <TableCell>{s.grade} {s.setup_type}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPrice(s.entry)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPrice(s.stop_loss)}</TableCell>
                  <TableCell className="text-right tabular-nums">{fmtPrice(s.take_profit)}</TableCell>
                  <TableCell className="text-right tabular-nums">{s.rr.toFixed(1)}</TableCell>
                  <TableCell><Badge variant={s.status === 'open' ? 'default' : 'outline'}>{statusText(asAlert(s))}</Badge></TableCell>
                  <TableCell className="text-right">
                    {loggedSignalIds.has(s.id) ? (
                      <Badge variant="secondary">Logged</Badge>
                    ) : (
                      <Button size="sm" variant="outline" onClick={() => onTake(s)}>I took this trade</Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export function HistoryTable({ rows, page, pages, total, onPage }: { rows: DashSignal[]; page: number; pages: number; total: number; onPage: (p: number) => void }) {
  if (total === 0) return <div data-testid="no-history" className="py-8 text-center text-sm text-muted-foreground">No closed trades match these filters.</div>;
  return (
    <div>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Closed</TableHead><TableHead>Coin</TableHead><TableHead>Side</TableHead><TableHead>Setup</TableHead>
            <TableHead className="text-right">Entry</TableHead><TableHead className="text-right">Stop</TableHead><TableHead className="text-right">Target</TableHead>
            <TableHead>Result</TableHead><TableHead className="text-right">R</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((s) => (
            <TableRow key={s.id} data-testid="history-row">
              <TableCell className="whitespace-nowrap text-muted-foreground">{fmtTime(s.exit_time)}</TableCell>
              <TableCell className="font-medium">{s.symbol}</TableCell>
              <TableCell>{side(s.dir)}</TableCell>
              <TableCell>{s.grade} {s.setup_type}</TableCell>
              <TableCell className="text-right tabular-nums">{fmtPrice(s.entry)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmtPrice(s.stop_loss)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmtPrice(s.take_profit)}</TableCell>
              <TableCell>{s.status === 'win' ? 'Target' : s.status === 'loss' ? 'Stop' : 'Timed out'}</TableCell>
              <TableCell className={'text-right font-medium tabular-nums ' + rClass(s.r_multiple)}>{fmtR(s.r_multiple)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <div className="flex items-center justify-between pt-3 text-xs text-muted-foreground">
        <span>{total} trades</span>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>Prev</Button>
          <span data-testid="page-info">Page {page} / {pages}</span>
          <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button>
        </div>
      </div>
    </div>
  );
}

export function MissedTable({ rows }: { rows: DashSignal[] }) {
  if (rows.length === 0) return <div data-testid="no-missed" className="py-8 text-center text-sm text-muted-foreground">No missed signals in this range.</div>;
  return (
    <div>
      <p className="pb-2 text-xs text-muted-foreground">Signals whose entry was never filled (the order expired, or price ran to the target first). They are not counted in win rate or R.</p>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Signal</TableHead><TableHead>Coin</TableHead><TableHead>Side</TableHead><TableHead>Setup</TableHead>
            <TableHead className="text-right">Entry</TableHead><TableHead className="text-right">Target</TableHead><TableHead>Why missed</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((s) => (
            <TableRow key={s.id} data-testid="missed-row">
              <TableCell className="whitespace-nowrap text-muted-foreground">{fmtTime(s.signal_time)}</TableCell>
              <TableCell className="font-medium">{s.symbol}</TableCell>
              <TableCell>{side(s.dir)}</TableCell>
              <TableCell>{s.grade} {s.setup_type}</TableCell>
              <TableCell className="text-right tabular-nums">{fmtPrice(s.entry)}</TableCell>
              <TableCell className="text-right tabular-nums">{fmtPrice(s.take_profit)}</TableCell>
              <TableCell>{cancelReason(s)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
