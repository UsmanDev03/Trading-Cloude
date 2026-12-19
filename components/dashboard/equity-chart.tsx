'use client';

import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { EquityPoint } from '@/lib/dashboard/metrics';
import { fmtR, fmtTime } from '@/lib/dashboard/format';

export function EquityChart({ points }: { points: EquityPoint[] }) {
  const empty = points.length <= 1;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Equity curve (cumulative R)</CardTitle>
      </CardHeader>
      <CardContent>
        {empty ? (
          <div data-testid="equity-empty" className="flex h-56 items-center justify-center text-sm text-muted-foreground">
            No closed trades in this range yet.
          </div>
        ) : (
          <div className="h-56 w-full" data-testid="equity-chart">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={points} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="n" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" label={{ value: 'trade #', position: 'insideBottomRight', offset: -2, fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" width={44} />
                <ReferenceLine y={0} stroke="hsl(var(--muted-foreground))" />
                <Tooltip
                  contentStyle={{ background: 'hsl(var(--background))', border: '1px solid hsl(var(--border))', fontSize: 12 }}
                  formatter={(v: number) => [fmtR(v), 'Equity']}
                  labelFormatter={(n, p) => {
                    const pt = p?.[0]?.payload as EquityPoint | undefined;
                    return pt?.t ? `#${n} · ${pt.symbol} · ${fmtTime(new Date(pt.t).toISOString())}` : 'Start';
                  }}
                />
                <Line type="monotone" dataKey="equity" stroke="hsl(var(--chart-2))" strokeWidth={2} dot={points.length < 60} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
