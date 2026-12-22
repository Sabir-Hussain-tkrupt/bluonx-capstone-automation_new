import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCurrency } from '@/lib/format';
import { SERIES } from '../constants';
import type { CashPeriod } from '../types';

/** Task 8.7 — monthly bars: cash out below zero, cash in above, and the net line. */
export function CashFlowChart({ periods, onSelect }: { periods: CashPeriod[]; onSelect?: (p: CashPeriod) => void }) {
  if (!periods.length) return null;
  const data = periods.map((p) => ({
    period: p,
    label: p.label,
    out_land: -Number(p.out.land),
    out_vertical_construction: -Number(p.out.vertical_construction),
    out_overhead: -Number(p.out.overhead),
    in_deposits: Number(p.in.deposits ?? 0),
    in_closings: Number(p.in.closings ?? 0),
    in_reimbursements: Number(p.in.reimbursements ?? 0),
    in_land: Number(p.in.land ?? 0),
    net: Number(p.net),
  }));
  const used = SERIES.filter((s) => data.some((d) => d[s.key] !== 0));
  return (
    <div className="h-80 rounded-lg border border-secondary-200 bg-white p-4">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart
          data={data}
          stackOffset="sign"
          margin={{ top: 8, right: 16, left: 8, bottom: 8 }}
          onClick={(e) => {
            const payload = (e as { activePayload?: { payload: { period: CashPeriod } }[] } | null)?.activePayload;
            if (payload?.[0] && onSelect) onSelect(payload[0].payload.period);
          }}
        >
          <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
          <YAxis tickFormatter={(v) => formatCurrency(v as number)} tick={{ fontSize: 11, fill: '#64748b' }} width={90} />
          <Tooltip formatter={(value: number, name: string) => [formatCurrency(Math.abs(value)), name]} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          {used.map((s) => (
            <Bar key={s.key} dataKey={s.key} name={s.label} stackId="cash" fill={s.color} cursor={onSelect ? 'pointer' : undefined} />
          ))}
          <Line type="monotone" dataKey="net" name="Net" stroke="#0f172a" strokeWidth={2} dot={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
