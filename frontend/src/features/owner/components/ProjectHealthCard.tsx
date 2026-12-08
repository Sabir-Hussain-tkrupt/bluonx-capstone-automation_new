import { Link } from 'react-router-dom';
import { AlertTriangle } from 'lucide-react';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/features/budgets/utils/money';
import { STATUS } from '../constants';
import type { PortfolioProject } from '../types';

function Bar({ label, value, tone, note }: { label: string; value: number | null; tone: string; note: string }) {
  const width = value == null ? 0 : Math.max(0, Math.min(100, value));
  return (
    <div>
      <div className="flex justify-between text-xs">
        <span className="text-secondary-600">{label}</span>
        <span className="tabular-nums text-secondary-900">{value == null ? '—' : `${Math.round(value)}%`}</span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary-100" role="progressbar" aria-label={label} aria-valuenow={Math.round(width)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${width}%` }} />
      </div>
      <p className="mt-0.5 text-[11px] text-secondary-500">{note}</p>
    </div>
  );
}

const num = (v: string | null) => (v == null ? null : Number(v));

/** Task 9.3 — one project: status, how much is spent, how much contingency is left. */
export function ProjectHealthCard({ p }: { p: PortfolioProject }) {
  const s = STATUS[p.health_status] ?? STATUS.not_baselined;
  const complete = Math.max(num(p.complete_dollars_pct) ?? 0, num(p.complete_physical_pct) ?? 0);
  const left = num(p.contingency_left_pct);
  const overrun = Number(p.forecast_total) > Number(p.planned_total);
  const late = p.forecast_end && p.planned_end && p.forecast_end > p.planned_end;
  return (
    <Link
      to={`/owner/projects/${p.project_id}`}
      className={`block break-inside-avoid rounded-lg border bg-white p-4 transition-shadow hover:shadow-md ${
        p.health_status === 'at_risk' ? 'border-danger-300 ring-1 ring-danger-200' : 'border-secondary-200'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate font-semibold text-secondary-900">{p.name}</h3>
          <p className="text-xs text-secondary-500">{formatMoney(p.total_budget)} budget</p>
        </div>
        <StatusBadge status={s.label} variant={s.variant} size="sm" />
      </div>
      {p.health_status === 'at_risk' && (
        <p className="mt-2 flex items-center gap-1 text-xs font-medium text-danger-700">
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" /> {s.help}
        </p>
      )}
      <div className="mt-3 space-y-3">
        <Bar label="Work done" value={complete} tone="bg-primary-500"
          note={`${formatMoney(p.spent)} spent · ${formatMoney(p.remaining)} left`} />
        <Bar label="Contingency left" value={left} tone={s.bar}
          note={`${formatMoney(p.contingency_now)} of ${formatMoney(p.contingency_start ?? 0)} at start`} />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-secondary-100 pt-2 text-xs">
        <div>
          <span className="text-secondary-500">Plan → forecast</span>
          <div className={`tabular-nums ${overrun ? 'font-medium text-danger-700' : 'text-secondary-900'}`}>
            {formatMoney(p.planned_total)} → {formatMoney(p.forecast_total)}
          </div>
        </div>
        <div>
          <span className="text-secondary-500">Finish</span>
          <div className={late ? 'font-medium text-warning-700' : 'text-secondary-900'}>
            {p.forecast_end ? formatDateOnly(p.forecast_end) : '—'}
            {late && ` (plan ${formatDateOnly(p.planned_end)})`}
          </div>
        </div>
      </div>
      {p.open_alerts > 0 && <p className="mt-2 text-xs text-secondary-600">{p.open_alerts} open alert(s)</p>}
    </Link>
  );
}
