import { Loader2, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { healthStatus } from '@/lib/dashboard/health';
import type { ScanHealth } from '@/lib/scanner/types';

const DOT = { ok: 'bg-emerald-500', warn: 'bg-amber-500', error: 'bg-red-600', unknown: 'bg-muted-foreground' } as const;

export function HealthPanel({ health, now, scanning, onScan }: { health: ScanHealth | null; now: number; scanning: boolean; onScan: () => void }) {
  const st = healthStatus(health, now);
  const errors = Object.entries(health?.errors ?? {});
  return (
    <Card>
      <CardContent className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium">
            <span aria-hidden className={'h-2.5 w-2.5 rounded-full ' + DOT[st.level]} />
            <span data-testid="health-text" data-level={st.level}>
              Scanner: {st.text}
            </span>
          </div>
          {health && (
            <div className="mt-1 text-xs text-muted-foreground">
              Last scan took {(health.duration_ms / 1000).toFixed(1)} s · {health.new_signals} new / {health.updated_signals} updated
              {health.last_ok_at && ` · last fully OK ${new Date(health.last_ok_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}`}
            </div>
          )}
          {errors.length > 0 && (
            <ul className="mt-1 text-xs text-amber-600" data-testid="health-errors">
              {errors.slice(0, 5).map(([sym, msg]) => (
                <li key={sym}>
                  {sym}: {msg}
                </li>
              ))}
              {errors.length > 5 && <li>+{errors.length - 5} more</li>}
            </ul>
          )}
        </div>
        <Button variant="outline" size="sm" onClick={onScan} disabled={scanning} data-testid="scan-now">
          {scanning ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          {scanning ? 'Scanning…' : 'Scan now'}
        </Button>
      </CardContent>
    </Card>
  );
}
