import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatCard } from '@/components/ui/StatCard';
import { Tabs } from '@/components/ui/Tabs';
import { TextInput } from '@/components/ui/TextInput';
import { useTabParam } from '@/hooks/useTabParam';
import { errorMessage } from '@/lib/api';
import { useHasRole } from '@/lib/roles';
import { formatMoney } from '@/features/budgets/utils/money';
import { CashFlowChart } from '../components/CashFlowChart';
import { CompanyItemsPanel } from '../components/CompanyItemsPanel';
import { MonthsPanel } from '../components/MonthsPanel';
import { PeriodDetailModal } from '../components/PeriodDetailModal';
import { PeriodTable } from '../components/PeriodTable';
import { GROUPS } from '../constants';
import { downloadCashFlow, usePortfolioCashFlow } from '../hooks/useCashFlow';
import type { CashPeriod, Group } from '../types';

const TABS = [
  { id: 'portfolio', label: 'All projects' },
  { id: 'company', label: 'Company cash items' },
  { id: 'months', label: 'Months' },
];
const TAB_IDS = TABS.map((t) => t.id);

/** Task 8.7 — portfolio cash flow: what goes out the door, month by month. */
export function CashFlowPage() {
  const [tab, setTab] = useTabParam(TAB_IDS);
  const canEditCompany = useHasRole('finance', 'executive');
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-secondary-900">Cash Flow</h1>
        <p className="mt-1 text-sm text-secondary-500">Every project plus company items, by month, quarter or year. Cash out and cash in shown separately.</p>
      </div>
      <Tabs tabs={TABS} activeTab={tab} onChange={setTab}>
        {tab === 'portfolio' && <Portfolio />}
        {tab === 'company' && <CompanyItemsPanel canEdit={canEditCompany} />}
        {tab === 'months' && <MonthsPanel />}
      </Tabs>
    </div>
  );
}

function Portfolio() {
  const [group, setGroup] = useState<Group>('month');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [selected, setSelected] = useState<CashPeriod | null>(null);
  const query = usePortfolioCashFlow(group, start ? `${start}-01` : undefined, end ? `${end}-01` : undefined);
  const d = query.data;
  const sum = (key: 'total_out' | 'total_in' | 'net') => (d?.periods ?? []).reduce((s, p) => s + Number(p[key]), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="flex flex-wrap gap-2">
          <Select aria-label="Group by" options={GROUPS} value={group} onChange={(e) => setGroup(e.target.value as Group)} />
          <TextInput aria-label="From month" type="month" value={start} onChange={(e) => setStart(e.target.value)} />
          <TextInput aria-label="To month" type="month" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
        <div className="flex gap-2">
          <Button variant="outline" leftIcon={<Download className="h-4 w-4" />} onClick={() => downloadCashFlow({ format: 'xlsx', group })}>Excel</Button>
          <Button variant="outline" leftIcon={<Download className="h-4 w-4" />} onClick={() => downloadCashFlow({ format: 'csv', group })}>CSV</Button>
        </div>
      </div>
      {query.isLoading ? (
        <Skeleton height="420px" />
      ) : query.isError || !d ? (
        <Alert variant="danger" title="Could not load the cash flow">{errorMessage(query.error, 'Please try again.')}</Alert>
      ) : d.periods.length === 0 ? (
        <EmptyState title="No cash flow yet" description="Budget lines need dates, or add company cash items." />
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <StatCard label="Cash out" value={formatMoney(sum('total_out'))} accent="warning" />
            <StatCard label="Cash in" value={formatMoney(sum('total_in'))} accent="success" />
            <StatCard label="Net" value={formatMoney(sum('net'))} accent={sum('net') < 0 ? 'warning' : 'primary'} />
          </div>
          <CashFlowChart periods={d.periods} onSelect={group === 'month' ? setSelected : undefined} />
          <p className="text-xs text-secondary-500">{group === 'month' ? 'Click a month to see what goes out that month.' : 'Switch to Month to open a month.'}</p>
          <PeriodTable periods={d.periods} onSelect={group === 'month' ? setSelected : undefined} />
          <div className="overflow-x-auto rounded-lg border border-secondary-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-secondary-200 bg-secondary-50">
                  <th className="px-3 py-2 font-medium text-secondary-500">Project</th>
                  <th className="px-3 py-2 text-right font-medium text-secondary-500">Cash out</th>
                  <th className="px-3 py-2 text-right font-medium text-secondary-500">Cash in</th>
                  <th className="px-3 py-2 text-right font-medium text-secondary-500">Net</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-secondary-100">
                {d.projects.map((p) => (
                  <tr key={p.project_id ?? 'company'}>
                    <td className="px-3 py-2">
                      {p.project_id ? <Link to={`/projects/${p.project_id}?tab=cash-flow`} className="text-secondary-900 hover:text-primary-600 hover:underline">{p.name}</Link> : p.name}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatMoney(p.out)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatMoney(p.in)}</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">{formatMoney(p.net)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {selected && <PeriodDetailModal month={selected.period} label={selected.label} onClose={() => setSelected(null)} />}
    </div>
  );
}
