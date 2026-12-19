'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { computeR, createTradeSchema, type CreateTrade } from '@/lib/dashboard/manual-trade';
import { fmtR } from '@/lib/dashboard/format';
import type { ManualTrade } from '@/lib/dashboard/types';
import { SYMBOLS } from '@/lib/smc/symbols';

const SELECT = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

export interface TradeDraft {
  signal_id?: string | null;
  symbol: string;
  dir: 1 | -1;
  entry?: number;
  stop_loss?: number;
  take_profit?: number | null;
}

type Form = { symbol: string; dir: string; entry: string; stop_loss: string; take_profit: string; risk_amount: string; notes: string };
const toForm = (d: TradeDraft): Form => ({
  symbol: d.symbol, dir: String(d.dir),
  entry: d.entry !== undefined ? String(d.entry) : '', stop_loss: d.stop_loss !== undefined ? String(d.stop_loss) : '',
  take_profit: d.take_profit != null ? String(d.take_profit) : '', risk_amount: '', notes: '',
});
const optNum = (s: string) => (s.trim() === '' ? null : Number(s));

export function TradeDialog({ open, onOpenChange, draft, onSubmit }: { open: boolean; onOpenChange: (o: boolean) => void; draft: TradeDraft; onSubmit: (t: CreateTrade) => Promise<void> }) {
  const [f, setF] = useState<Form>(toForm(draft));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setF(toForm(draft));
      setErrors({});
      setFormError(null);
    }
  }, [open, draft]);

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  async function submit() {
    const errs: Record<string, string> = {};
    if (f.entry.trim() === '') errs.entry = 'Required';
    if (f.stop_loss.trim() === '') errs.stop_loss = 'Required';
    const parsed = createTradeSchema.safeParse({
      signal_id: draft.signal_id ?? null, symbol: f.symbol, dir: Number(f.dir), entry: Number(f.entry), stop_loss: Number(f.stop_loss),
      take_profit: optNum(f.take_profit), risk_amount: optNum(f.risk_amount), notes: f.notes.trim() || null,
    });
    if (!parsed.success) parsed.error.issues.forEach((i) => { const k = String(i.path[0] ?? 'form'); if (!errs[k]) errs[k] = i.message === 'Expected number, received nan' ? 'Enter a number' : i.message; });
    setErrors(errs);
    const shown = ['entry', 'stop_loss', 'take_profit', 'risk_amount', 'notes', 'symbol', 'dir'];
    const hidden = Object.keys(errs).filter((k) => shown.indexOf(k) < 0);
    if (hidden.length) setFormError(hidden.map((k) => `${k}: ${errs[k]}`).join('; '));
    if (Object.keys(errs).length || !parsed.success) return;
    setBusy(true);
    setFormError(null);
    try {
      await onSubmit(parsed.data);
      onOpenChange(false);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const field = (k: keyof Form, label: string, props: { inputMode?: 'decimal'; placeholder?: string } = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`tf-${k}`}>{label}</Label>
      <Input id={`tf-${k}`} value={f[k]} onChange={set(k)} inputMode={props.inputMode} placeholder={props.placeholder} aria-invalid={!!errors[k]} />
      {errors[k] && <p className="text-xs text-red-500">{errors[k]}</p>}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{draft.signal_id ? 'I took this trade' : 'Log a trade'}</DialogTitle>
          <DialogDescription>Paper-trading log only. Nothing is sent to an exchange. Use your actual fill prices.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="tf-symbol">Coin</Label>
            <select id="tf-symbol" className={SELECT} value={f.symbol} onChange={set('symbol')}>
              {SYMBOLS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="tf-dir">Side</Label>
            <select id="tf-dir" className={SELECT} value={f.dir} onChange={set('dir')}>
              <option value="1">Long</option>
              <option value="-1">Short</option>
            </select>
          </div>
          {field('entry', 'Entry price', { inputMode: 'decimal' })}
          {field('stop_loss', 'Stop loss', { inputMode: 'decimal' })}
          {field('take_profit', 'Target (optional)', { inputMode: 'decimal' })}
          {field('risk_amount', 'Amount risked (optional)', { inputMode: 'decimal' })}
          <div className="col-span-2">{field('notes', 'Notes (optional)')}</div>
        </div>
        {formError && <p role="alert" className="text-sm text-red-500">{formError}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Save trade'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CloseTradeDialog({ trade, onOpenChange, onSubmit }: { trade: ManualTrade | null; onOpenChange: (o: boolean) => void; onSubmit: (id: string, exit: number) => Promise<void> }) {
  const [exit, setExit] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setExit(''); setErr(null); }, [trade?.id]);
  const price = Number(exit);
  const valid = exit.trim() !== '' && Number.isFinite(price) && price > 0;
  const preview = trade && valid ? computeR(trade.dir, trade.entry, trade.stop_loss, price) : null;

  async function submit() {
    if (!trade || !valid) return setErr('Enter a valid exit price');
    setBusy(true);
    try {
      await onSubmit(trade.id, price);
      onOpenChange(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={trade !== null} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Close trade{trade ? `: ${trade.symbol}` : ''}</DialogTitle>
          <DialogDescription>R is calculated from your entry and stop (before fees).</DialogDescription>
        </DialogHeader>
        <div className="space-y-1">
          <Label htmlFor="exit-price">Exit price</Label>
          <Input id="exit-price" value={exit} onChange={(e) => setExit(e.target.value)} inputMode="decimal" />
          {preview !== null && <p data-testid="r-preview" className="text-sm">Result: <b>{fmtR(preview)}</b></p>}
          {err && <p role="alert" className="text-xs text-red-500">{err}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={submit} disabled={busy}>{busy ? 'Saving…' : 'Close trade'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
