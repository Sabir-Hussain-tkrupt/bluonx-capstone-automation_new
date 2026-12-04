import { useState } from 'react';
import { Lock } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { API_ENDPOINTS } from '@/constants/api';
import { errorMessage } from '@/lib/api';
import { formatDateTime } from '@/features/contingency/components/shared';
import { useAccountingPeriods, useCashWrite } from '../hooks/useCashFlow';

const label = (m: string) => new Date(`${m.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

/** Task 8.4 — finance / executive close a month; its cash flow is then frozen. */
export function MonthsPanel() {
  const { toast } = useToast();
  const query = useAccountingPeriods();
  const write = useCashWrite();
  const [confirm, setConfirm] = useState<string | null>(null);

  if (query.isLoading) return <Skeleton height="200px" />;
  if (query.isError || !query.data) return <Alert variant="danger" title="Could not load the months">{errorMessage(query.error, 'Please try again.')}</Alert>;
  const closed = new Map(query.data.periods.map((p) => [p.period_month.slice(0, 10), p]));
  // The last 12 months up to this one.
  const now = new Date();
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  });

  return (
    <div className="space-y-3">
      <p className="text-sm text-secondary-600">
        A closed month is locked for every cash-flow entry and can never be reopened. Later date changes only re-spread open months.
      </p>
      <ul className="divide-y divide-secondary-100 rounded-lg border border-secondary-200 bg-white text-sm">
        {months.map((m) => {
          const p = closed.get(m);
          const isClosed = p?.status === 'closed';
          return (
            <li key={m} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="font-medium text-secondary-900">{label(m)}</span>
              <span className="flex items-center gap-3">
                {isClosed ? (
                  <>
                    <StatusBadge status="closed" variant="neutral" size="sm" />
                    <span className="hidden text-xs text-secondary-500 sm:inline">{formatDateTime(p?.closed_at)}</span>
                  </>
                ) : query.data.can_close ? (
                  <Button size="sm" variant="outline" leftIcon={<Lock className="h-4 w-4" />} onClick={() => setConfirm(m)}>Close month</Button>
                ) : (
                  <StatusBadge status="open" variant="info" size="sm" />
                )}
              </span>
            </li>
          );
        })}
      </ul>
      <ConfirmDialog
        isOpen={!!confirm}
        title="Close month"
        message={<>Close <strong>{confirm ? label(confirm) : ''}</strong>? Its cash-flow entries are frozen for good and the month can never be reopened.</>}
        confirmText="Close month"
        confirmVariant="primary"
        isLoading={write.isPending}
        onConfirm={() => confirm && write.mutate({ method: 'post', url: API_ENDPOINTS.ACCOUNTING_PERIODS_CLOSE, body: { month: confirm } }, {
          onSuccess: () => { toast({ variant: 'success', message: 'Month closed.' }); setConfirm(null); },
          onError: (e) => { toast({ variant: 'danger', message: errorMessage(e, 'Could not close the month.') }); setConfirm(null); },
        })}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
