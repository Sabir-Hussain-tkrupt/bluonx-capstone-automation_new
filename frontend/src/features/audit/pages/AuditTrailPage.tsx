import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Download } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { DatePicker } from '@/components/ui/DatePicker';
import { Select } from '@/components/ui/Select';
import { TextInput } from '@/components/ui/TextInput';
import { Table, type Column } from '@/components/ui';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { formatMoney } from '@/features/budgets/utils/money';
import { useProjects } from '@/features/projects/hooks/useProjects';
import { downloadAudit, useAuditTrail, type AuditEntry, type AuditFilters } from '../hooks/useAudit';

const PAGE_SIZE = 50;

function when(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * Phase 10 · Task 10.3 — every financial action: who, what, when and amount.
 * Project managers, executives, finance and admins (the API checks it).
 * `?project=<id>` opens it for one project.
 */
export function AuditTrailPage() {
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const filters: AuditFilters = {
    project_id: params.get('project') ?? undefined,
    source: params.get('source') ?? undefined,
    q: params.get('q') ?? undefined,
    date_from: params.get('from') ?? undefined,
    date_to: params.get('to') ?? undefined,
  };
  const [search, setSearch] = useState(filters.q ?? '');
  const query = useAuditTrail(filters, page, PAGE_SIZE);
  const projects = useProjects({ page_size: 100, sort_by: 'name', sort_dir: 'asc' });

  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
    setPage(1);
  };

  const projectOptions = useMemo(() => {
    const list = projects.data?.items ?? [];
    return [{ value: '', label: 'All projects' }, ...list.map((p) => ({ value: p.id, label: p.name }))];
  }, [projects.data]);
  const sourceOptions = [
    { value: '', label: 'Everything' },
    ...Object.entries(query.data?.sources ?? {}).map(([value, label]) => ({ value, label })),
  ];

  const columns: Column<AuditEntry>[] = [
    { id: 'when', header: 'When', accessor: (r) => when(r.occurred_at), width: '170px' },
    { id: 'project', header: 'Project', accessor: (r) => r.project_name ?? 'Company' },
    { id: 'area', header: 'Area', accessor: 'source_label' },
    { id: 'what', header: 'What', accessor: 'action_label' },
    { id: 'who', header: 'Who', accessor: (r) => r.actor_name ?? 'System' },
    { id: 'amount', header: 'Amount', align: 'right', accessor: (r) => (r.amount == null ? '' : formatMoney(r.amount)) },
    { id: 'detail', header: 'Details', accessor: (r) => <span className="text-secondary-600">{r.detail ?? ''}</span> },
  ];

  const exportAs = async (format: 'xlsx' | 'csv') => {
    setExporting(true);
    try {
      await downloadAudit(format, filters);
    } catch (error) {
      toast({ variant: 'danger', title: 'Export failed', message: errorMessage(error, 'Please try again.') });
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-secondary-900">Audit Trail</h1>
          <p className="mt-1 text-sm text-secondary-500">
            Every financial action: contingency, top-ups, payments, variances, escrows, alert decisions, date
            changes, month closes and finance hand-offs.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" leftIcon={<Download className="h-4 w-4" />} onClick={() => exportAs('xlsx')} isLoading={exporting}>
            Excel
          </Button>
          <Button variant="ghost" onClick={() => exportAs('csv')} disabled={exporting}>
            CSV
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
        <Select aria-label="Project" options={projectOptions} value={filters.project_id ?? ''} onChange={(e) => setFilter('project', e.target.value)} />
        <Select aria-label="Area" options={sourceOptions} value={filters.source ?? ''} onChange={(e) => setFilter('source', e.target.value)} />
        <form
          className="md:col-span-1"
          onSubmit={(e) => {
            e.preventDefault();
            setFilter('q', search.trim());
          }}
        >
          <TextInput aria-label="Search" placeholder="Search who, what, details…" value={search} onChange={(e) => setSearch(e.target.value)} onBlur={() => setFilter('q', search.trim())} />
        </form>
        <DatePicker aria-label="From" value={filters.date_from ?? ''} onChange={(e) => setFilter('from', e.target.value)} />
        <DatePicker aria-label="To" value={filters.date_to ?? ''} onChange={(e) => setFilter('to', e.target.value)} />
      </div>

      {query.isError ? (
        <Alert variant="danger" title="Could not load the audit trail">{errorMessage(query.error, 'Please try again.')}</Alert>
      ) : (
        <Table
          columns={columns}
          data={query.data?.items ?? []}
          keyExtractor={(r) => r.entry_id}
          isLoading={query.isLoading}
          pagination={{ page, pageSize: PAGE_SIZE, total: query.data?.total ?? 0, onPageChange: setPage }}
        />
      )}
    </div>
  );
}
