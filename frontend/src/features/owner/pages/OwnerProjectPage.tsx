import { Link, useParams } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatCard } from '@/components/ui/StatCard';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { errorMessage } from '@/lib/api';
import { formatCurrency, formatDateOnly } from '@/lib/format';
import { useHasRole } from '@/lib/roles';
import { formatMoney } from '@/features/budgets/utils/money';
import { formatDateTime, formatPercent } from '@/features/contingency/components/shared';
import { ALERT_TYPE_LABELS } from '@/features/financial-health/constants';
import type { AlertType } from '@/features/financial-health/types';
import { STATUS } from '../constants';
import { useOwnerDrilldown } from '../hooks/useOwner';

/** Task 9.5 — one project for owners: by line group, contingency trend, alerts. */
export function OwnerProjectPage() {
  const { id = '' } = useParams<{ id: string }>();
  const query = useOwnerDrilldown(id);
  const isManager = useHasRole('project_manager', 'executive');

  if (query.isLoading) return <Skeleton height="480px" />;
  if (query.isError || !query.data) {
    return <Alert variant="danger" title="Could not load the project">{errorMessage(query.error, 'Please try again.')}</Alert>;
  }
  const { project: p, groups, contingency_trend: trend, alerts } = query.data;
  const s = STATUS[p.health_status] ?? STATUS.not_baselined;
  const groupData = groups.map((g) => ({ group: g.group, Budget: Number(g.budget), Committed: Number(g.committed), Paid: Number(g.paid) }));
  const trendData = trend.map((t) => ({ at: formatDateTime(t.at), Contingency: Number(t.balance) }));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-secondary-900">{p.name}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-sm text-secondary-600">
            <StatusBadge status={s.label} variant={s.variant} size="sm" />
            <span>{s.help}</span>
          </div>
        </div>
        {isManager && (
          <Link to={`/projects/${p.project_id}?tab=budget`} className="print:hidden">
            <Button variant="outline">Open full budget</Button>
          </Link>
        )}
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Budget" value={formatMoney(p.total_budget)} meta={`Plan ${formatMoney(p.planned_total)} → forecast ${formatMoney(p.forecast_total)}`} />
        <StatCard label="Spent" value={formatMoney(p.spent)} accent="info"
          meta={`${formatPercent(p.complete_dollars_pct)} of the work (dollars) · ${formatPercent(p.complete_physical_pct)} physical`} />
        <StatCard label="Contingency left" value={formatPercent(p.contingency_left_pct)} accent={p.health_status === 'at_risk' ? 'warning' : 'success'}
          meta={`${formatMoney(p.contingency_now)} of ${formatMoney(p.contingency_start ?? 0)} at start`} />
        <StatCard label="Finish" value={p.forecast_end ? formatDateOnly(p.forecast_end) : '—'}
          meta={`Plan ${p.planned_end ? formatDateOnly(p.planned_end) : '—'} · from project and line dates`} />
      </div>

      <Card title="Budget vs spent by line group" padding="md">
        {groupData.length === 0 ? <p className="text-sm text-secondary-500">No budget lines.</p> : (
          <div className="h-80">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={groupData} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="group" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tickFormatter={(v) => formatCurrency(v as number)} tick={{ fontSize: 11, fill: '#64748b' }} width={90} />
                <Tooltip formatter={(v: number) => formatCurrency(v)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="Budget" fill="#cbd5e1" />
                <Bar dataKey="Committed" fill="#3b82f6" />
                <Bar dataKey="Paid" fill="#16a34a" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <Card title="Contingency trend" subtitle="Balance after each movement (bids, variances, top-ups, escrows, taxes)." padding="md">
        {trendData.length === 0 ? <p className="text-sm text-secondary-500">No contingency movements yet.</p> : (
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={trendData} margin={{ top: 8, right: 16, left: 8, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="at" hide />
                <YAxis tickFormatter={(v) => formatCurrency(v as number)} tick={{ fontSize: 11, fill: '#64748b' }} width={90} />
                <Tooltip formatter={(v: number) => formatCurrency(v)} />
                <Line type="stepAfter" dataKey="Contingency" stroke="#2563eb" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </Card>

      <Card title={`Open alerts (${alerts.length})`} padding="md">
        {alerts.length === 0 ? <p className="text-sm text-secondary-500">No open alerts.</p> : (
          <ul className="divide-y divide-secondary-100 text-sm">
            {alerts.map((a) => (
              <li key={a.id} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <div className="font-medium text-secondary-900">{ALERT_TYPE_LABELS[a.alert_type as AlertType] ?? a.alert_type}</div>
                  <div className="text-secondary-600">{a.message}</div>
                </div>
                <Link to={`/financial-alerts/${a.id}`} className="shrink-0 text-primary-600 hover:underline print:hidden">Open</Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
