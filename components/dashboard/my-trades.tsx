'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { stats } from '@/lib/smc/engine';
import { fmtPrice, fmtR, fmtTime, rClass, sideText } from '@/lib/dashboard/format';
import type { ManualTrade } from '@/lib/dashboard/types';

export function MyTrades({ trades, onLog, onClose, onDelete, onExport }: { trades: ManualTrade[]; onLog: () => void; onClose: (t: ManualTrade) => void; onDelete: (t: ManualTrade) => Promise<void>; onExport: () => void }) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const closed = trades.filter((t) => t.status === 'closed' && t.r_multiple !== null);
  const st = stats(closed.map((t) => ({ r: t.r_multiple as number })));
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div className="text-sm text-muted-foreground" data-testid="mine-summary">
          {closed.length} closed · {trades.length - closed.length} open
          {closed.length > 0 && <> · win rate {st.win.toFixed(0)}% · total <span className={rClass(st.tot)}>{fmtR(st.tot)}</span></>}
        </div>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={onExport} disabled={trades.length === 0}>Export CSV</Button>
          <Button size="sm" onClick={onLog}>Log a trade</Button>
        </div>
      </div>
      {trades.length === 0 ? (
        <div data-testid="no-mine" className="py-8 text-center text-sm text-muted-foreground">No logged trades yet. Use “I took this trade” on a current signal, or log one by hand.</div>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Opened</TableHead><TableHead>Coin</TableHead><TableHead>Side</TableHead>
              <TableHead className="text-right">Entry</TableHead><TableHead className="text-right">Stop</TableHead><TableHead className="text-right">Exit</TableHead>
              <TableHead className="text-right">R</TableHead><TableHead>Notes</TableHead><TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {trades.map((t) => (
              <TableRow key={t.id} data-testid="mine-row">
                <TableCell className="whitespace-nowrap text-muted-foreground">{fmtTime(t.opened_at)}</TableCell>
                <TableCell className="font-medium">{t.symbol}</TableCell>
                <TableCell>{sideText(t.dir)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtPrice(t.entry)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtPrice(t.stop_loss)}</TableCell>
                <TableCell className="text-right tabular-nums">{fmtPrice(t.exit_price)}</TableCell>
                <TableCell className={'text-right font-medium tabular-nums ' + rClass(t.r_multiple)}>{t.status === 'open' ? 'open' : fmtR(t.r_multiple)}</TableCell>
                <TableCell className="max-w-[12rem] truncate text-muted-foreground">{t.notes}</TableCell>
                <TableCell className="whitespace-nowrap text-right">
                  {t.status === 'open' && <Button size="sm" variant="outline" className="mr-2" onClick={() => onClose(t)}>Close</Button>}
                  {confirmId === t.id ? (
                    <Button size="sm" variant="destructive" onClick={async () => { await onDelete(t); setConfirmId(null); }}>Confirm delete</Button>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => setConfirmId(t.id)}>Delete</Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
