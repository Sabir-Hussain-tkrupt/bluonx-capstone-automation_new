import { useMemo, useState } from 'react';
import { Download, Mail, Printer, RefreshCw } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatCard } from '@/components/ui/StatCard';
import { Tabs } from '@/components/ui/Tabs';
import { useToast } from '@/components/ui/Toast';
import { useTabParam } from '@/hooks/useTabParam';
import { errorMessage } from '@/lib/api';
import { formatMoney } from '@/features/budgets/utils/money';
import { CashFlowChart } from '@/features/cash-flow/components/CashFlowChart';
import { GROUPS } from '@/features/cash-flow/constants';
import { usePortfolioCashFlow } from '@/features/cash-flow/hooks/useCashFlow';
import type { Group } from '@/features/cash-flow/types';
import { ProjectHealthCard } from '../components/ProjectHealthCard';
import { ENTITY_TABS, SORTS, STATUS } from '../constants';
import { downloadOwnerSummary, useOwnerPortfolio, useOwnerRefresh, useSendOwnerSummary } from '../hooks/useOwner';
import type { HealthStatus, PortfolioProject } from '../types';

const TAB_IDS = ENTITY_TABS.map((t) => t.id);
const sum = (rows: PortfolioProject[], key: keyof PortfolioProject) => rows.reduce((s, r) => s + Number(r[key] ?? 0), 0);

/** Task 9.3 — every active project's health on one screen. */
export function OwnerDashboardPage() {
  const { toast } = useToast();
  const [tab, setTab] = useTabParam(TAB_IDS);
  const [status, setStatus] = useState<'' | HealthStatus>('');
  const [sort, setSort] = useState('status');
  const [busy, setBusy] = useState<string | null>(null);
  const query = useOwnerPortfolio();
  const refresh = useOwnerRefresh();
  const sendNow = useSendOwnerSummary();
  const entity = tab === 'all' ? undefined : tab;

  const all = useMemo(() => query.data ?? [], [query.data]);
  const inEntity = useMemo(() => all.filter((p) => !entity || p.business_entity === entity), [all, entity]);
  const rows = useMemo(() => {
    const list = inEntity.filter((p) => !status || p.health_status === status);
    const by: Record<string, (a: PortfolioProject, b: PortfolioProject) => number> = {
      status: (a, b) => STATUS[a.health_status].order - STATUS[b.health_status].order || Number(b.total_budget) - Number(a.total_budget),
      size: (a, b) => Number(b.total_budget) - Number(a.total_budget),
      contingency: (a, b) => Number(a.contingency_left_pct ?? 999) - Number(b.contingency_left_pct ?? 999),
      name: (a, b) => a.name.localeCompare(b.name),
    };
    return [...list].sort(by[sort]);
  }, [inEntity, status, sort]);
  const unclassified = all.filter((p) => !p.business_entity).length;
  const counts = inEntity.reduce<Record<string, number>>((m, p) => ({ ...m, [p.health_status]: (m[p.health_status] ?? 0) + 1 }), {});

  const download = async (format: 'pdf' | 'xlsx') => {
    setBusy(format);
    try {
      await downloadOwnerSummary(format, entity);
    } catch (e) {
      toast({ variant: 'danger', message: errorMessage(e, 'Could not build the summary.') });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-secondary-900">Owner Dashboard</h1>
          <p className="mt-1 text-sm text-secondary-500">Budget, contingency and cash for every active project. Click a project for its summary.</p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button variant="outline" size="sm" leftIcon={<RefreshCw className="h-4 w-4" />} isLoading={refresh.isPending}
            onClick={() => refresh.mutate(undefined, {
              onSuccess: (r) => toast({ variant: 'success', message: `${r.projects} project(s) recalculated.` }),
              onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not refresh.') }),
            })}>Refresh</Button>
          <Button variant="outline" size="sm" leftIcon={<Download className="h-4 w-4" />} isLoading={busy === 'pdf'} onClick={() => download('pdf')}>PDF</Button>
          <Button variant="outline" size="sm" leftIcon={<Download className="h-4 w-4" />} isLoading={busy === 'xlsx'} onClick={() => download('xlsx')}>Excel</Button>
          <Button variant="outline" size="sm" leftIcon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>Print</Button>
          <Button variant="outline" size="sm" leftIcon={<Mail className="h-4 w-4" />} isLoading={sendNow.isPending}
            onClick={() => sendNow.mutate(undefined, {
              onSuccess: (r) => toast({ variant: 'success', message: `Weekly summary sent to ${r.sent} of ${r.recipients} recipient(s).` }),
              onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not send the summary.') }),
            })}>Send weekly summary now</Button>
        </div>
      </div>

      <Tabs tabs={ENTITY_TABS} activeTab={tab} onChange={setTab}>
        {query.isLoading ? (
          <Skeleton height="420px" />
        ) : query.isError ? (
          <Alert variant="danger" title="Could not load the dashboard">{errorMessage(query.error, 'Please try again.')}</Alert>
        ) : (
          <div className="space-y-6">
            {tab !== 'all' && unclassified > 0 && (
              <Alert variant="info" title={`${unclassified} project(s) not yet marked Blu OnX or Capstone`}>
                They show under All projects. Set it on each project's Budget tab → Contingency health → Setup.
              </Alert>
            )}
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
              <StatCard label="Projects" value={String(inEntity.length)}
                meta={(Object.keys(STATUS) as HealthStatus[]).filter((k) => counts[k]).map((k) => `${counts[k]} ${STATUS[k].label.toLowerCase()}`).join(' · ') || '—'} />
              <StatCard label="Total budget" value={formatMoney(sum(inEntity, 'total_budget'))}
                meta={`Plan ${formatMoney(sum(inEntity, 'planned_total'))} → forecast ${formatMoney(sum(inEntity, 'forecast_total'))}`} />
              <StatCard label="Spent" value={formatMoney(sum(inEntity, 'spent'))} accent="info" />
              <StatCard label="Remaining" value={formatMoney(sum(inEntity, 'remaining'))} accent="success" />
              <StatCard label="Contingency" value={formatMoney(sum(inEntity, 'contingency_now'))}
                accent={counts.at_risk ? 'warning' : 'success'} meta={`of ${formatMoney(sum(inEntity, 'contingency_start'))} at start`} />
            </div>

            <div className="flex flex-wrap gap-2 print:hidden">
              <Select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as '' | HealthStatus)}
                options={[{ value: '', label: 'All statuses' }, ...(Object.keys(STATUS) as HealthStatus[]).map((k) => ({ value: k, label: STATUS[k].label }))]} />
              <Select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)} options={SORTS} />
            </div>

            {rows.length === 0 ? (
              <EmptyState title="No projects" description="Active projects (planning, active or on hold) appear here." />
            ) : (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 print:grid-cols-2">
                {rows.map((p) => <ProjectHealthCard key={p.project_id} p={p} />)}
              </div>
            )}

            <CashWidget entity={entity} />
          </div>
        )}
      </Tabs>
    </div>
  );
}

/** Task 9.4 — monthly cash out and in across the projects shown. */
function CashWidget({ entity }: { entity?: string }) {
  const [group, setGroup] = useState<Group>('month');
  const query = usePortfolioCashFlow(group, undefined, undefined, entity);
  return (
    <div className="space-y-3 break-inside-avoid">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-secondary-900">Portfolio cash flow</h2>
        <div className="print:hidden">
          <Select aria-label="Group cash flow by" options={GROUPS} value={group} onChange={(e) => setGroup(e.target.value as Group)} />
        </div>
      </div>
      {query.isLoading ? (
        <Skeleton height="320px" />
      ) : query.data && query.data.periods.length ? (
        <CashFlowChart periods={query.data.periods} />
      ) : (
        <EmptyState title="No cash flow yet" description="Budget lines need dates to appear here." />
      )}
    </div>
  );
}
