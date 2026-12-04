import { useState } from 'react';
import { Download } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { API_ENDPOINTS } from '@/constants/api';
import { errorMessage } from '@/lib/api';
import { formatDateOnly } from '@/lib/format';
import { formatMoney } from '@/features/budgets/utils/money';
import { GROUPS } from '../constants';
import { downloadCashFlow, useCashWrite, useProjectCashFlow } from '../hooks/useCashFlow';
import type { CashPeriod, Group } from '../types';
import { CashFlowChart } from './CashFlowChart';
import { PeriodDetailModal } from './PeriodDetailModal';
import { PeriodTable } from './PeriodTable';

/** Task 8.7 — one project: chart, periods, cash per line, date proposals. */
export function ProjectCashFlowTab({ projectId, readOnly = false }: { projectId: string; readOnly?: boolean }) {
  const { toast } = useToast();
  const [group, setGroup] = useState<Group>('month');
  const [selected, setSelected] = useState<CashPeriod | null>(null);
  const query = useProjectCashFlow(projectId, group);
  const write = useCashWrite();

  if (query.isLoading) return <Skeleton height="420px" />;
  if (query.isError || !query.data) {
    return <Alert variant="danger" title="Could not load the cash flow">{errorMessage(query.error, 'Please try again.')}</Alert>;
  }
  const d = query.data;
  const periods = d.periods.map((p) => p.period);

  const decide = (id: string, accept: boolean) =>
    write.mutate(
      { method: 'post', url: API_ENDPOINTS.LINE_DATE_PROPOSAL_DECISION(id), body: { accept } },
      {
        onSuccess: () => toast({ variant: 'success', message: accept ? 'Line end date moved; its cash was re-spread.' : 'Proposal rejected.' }),
        onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not save.') }),
      },
    );

  return (
    <div className="space-y-4">
      {d.proposals.length > 0 && (
        <Alert variant="warning" title="New end dates from milestone reschedules">
          <ul className="mt-1 space-y-2">
            {d.proposals.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <span>
                  <strong>{p.line_name}</strong>: {formatDateOnly(p.current_end_date)} → <strong>{formatDateOnly(p.proposed_end_date)}</strong>
                </span>
                {d.permissions.decide_dates && !readOnly && (
                  <span className="flex gap-2">
                    <Button size="sm" variant="ghost" disabled={write.isPending} onClick={() => decide(p.id, false)}>Reject</Button>
                    <Button size="sm" isLoading={write.isPending} onClick={() => decide(p.id, true)}>Accept and re-spread</Button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </Alert>
      )}
      {d.unscheduled.length > 0 && (
        <Alert variant="info" title={`${d.unscheduled.length} line(s) not in cash flow`}>
          These have money left but no start and end date: {d.unscheduled.map((u) => `${u.name} (${formatMoney(u.amount)})`).join(', ')}.
          Add dates on the Budget tab.
        </Alert>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-secondary-600">
          Cash leaves when work is done plus the payment terms; approved payments on their expected date. Click a period for its detail.
        </p>
        <div className="flex gap-2">
          <Select aria-label="Group by" options={GROUPS} value={group} onChange={(e) => setGroup(e.target.value as Group)} />
          <Button variant="outline" leftIcon={<Download className="h-4 w-4" />} onClick={() => downloadCashFlow({ format: 'xlsx', group, project_id: projectId })}>Excel</Button>
          <Button variant="outline" leftIcon={<Download className="h-4 w-4" />} onClick={() => downloadCashFlow({ format: 'csv', group, project_id: projectId })}>CSV</Button>
        </div>
      </div>

      {d.periods.length === 0 ? (
        <EmptyState title="No cash flow yet" description="Lines need dates (or approved payments) to appear here." />
      ) : (
        <>
          <CashFlowChart periods={d.periods} onSelect={group === 'month' ? setSelected : undefined} />
          <PeriodTable periods={d.periods} onSelect={group === 'month' ? setSelected : undefined} />
          <Card title="By line" subtitle="Cash out is negative, cash in positive." padding="md">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-secondary-200 bg-secondary-50">
                    <th className="sticky left-0 bg-secondary-50 px-3 py-2 font-medium text-secondary-500">Line</th>
                    {d.periods.map((p) => <th key={p.period} className="whitespace-nowrap px-3 py-2 text-right font-medium text-secondary-500">{p.label}</th>)}
                    <th className="px-3 py-2 text-right font-medium text-secondary-500">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-secondary-100">
                  {d.lines.map((l) => (
                    <tr key={l.key}>
                      <td className="sticky left-0 bg-white px-3 py-2 text-secondary-900">{l.name}</td>
                      {periods.map((p) => (
                        <td key={p} className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-secondary-700">
                          {l.periods[p] ? formatMoney(l.periods[p]) : ''}
                        </td>
                      ))}
                      <td className="whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums">{formatMoney(l.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
      {selected && <PeriodDetailModal month={selected.period} label={selected.label} projectId={projectId} onClose={() => setSelected(null)} />}
    </div>
  );
}
