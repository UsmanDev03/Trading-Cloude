import { Card, CardContent } from '@/components/ui/card';
import { fmtR, rClass } from '@/lib/dashboard/format';
import type { Summary } from '@/lib/dashboard/metrics';

function Stat({ label, value, sub, className = '', id }: { label: string; value: string; sub?: string; className?: string; id: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs text-muted-foreground">{label}</div>
        <div data-testid={id} className={'mt-1 text-2xl font-semibold tabular-nums ' + className}>
          {value}
        </div>
        {sub && <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>}
      </CardContent>
    </Card>
  );
}

export function StatsCards({ summary }: { summary: Summary }) {
  const s = summary.stats;
  const none = summary.closed === 0;
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
      <Stat id="stat-trades" label="Closed trades" value={String(summary.closed)} sub={`${summary.wins} wins · ${summary.losses} losses`} />
      <Stat id="stat-winrate" label="Win rate" value={none ? '–' : `${s.win.toFixed(1)}%`} />
      <Stat id="stat-avgr" label="Avg R" value={none ? '–' : fmtR(s.exp)} className={rClass(none ? null : s.exp)} />
      <Stat id="stat-totalr" label="Total R" value={none ? '–' : fmtR(s.tot)} className={rClass(none ? null : s.tot)} />
      <Stat id="stat-maxdd" label="Max drawdown" value={none ? '–' : `${s.dd.toFixed(2)}R`} />
      <Stat
        id="stat-missed"
        label="Missed (not filled)"
        value={String(summary.missed)}
        sub={summary.fillRate === null ? undefined : `${summary.fillRate.toFixed(0)}% of signals filled`}
      />
    </div>
  );
}
