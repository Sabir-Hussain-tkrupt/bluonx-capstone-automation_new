import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { errorMessage } from '@/lib/api';
import { formatMoney } from '@/features/budgets/utils/money';
import { BUCKET_LABELS } from '../constants';
import { usePeriodDetail } from '../hooks/useCashFlow';

/** "What cash is going out the door in January 2027?" */
export function PeriodDetailModal({ month, label, projectId, onClose }: { month: string; label: string; projectId?: string; onClose: () => void }) {
  const query = usePeriodDetail(month, projectId);
  const rows = query.data ?? [];
  const out = rows.filter((r) => r.direction === 'out');
  const inn = rows.filter((r) => r.direction === 'in');
  const total = (list: typeof rows) => list.reduce((s, r) => s + Number(r.amount), 0);
  return (
    <Modal isOpen onClose={onClose} title={`Cash in ${label}`} size="lg" footer={<Button variant="ghost" onClick={onClose}>Close</Button>}>
      {query.isLoading ? (
        <Skeleton height="240px" />
      ) : query.isError ? (
        <Alert variant="danger" title="Could not load the month">{errorMessage(query.error, 'Please try again.')}</Alert>
      ) : (
        <div className="space-y-4">
          {[['Going out', out], ['Coming in', inn]].map(([title, list]) => (
            <div key={title as string}>
              <h4 className="mb-2 text-sm font-semibold text-secondary-900">
                {title as string}: {formatMoney(total(list as typeof rows))}
              </h4>
              {(list as typeof rows).length === 0 ? (
                <p className="text-sm text-secondary-500">Nothing.</p>
              ) : (
                <ul className="divide-y divide-secondary-100 rounded-lg border border-secondary-200 text-sm">
                  {(list as typeof rows).map((r, i) => (
                    <li key={i} className="flex items-center justify-between gap-2 px-3 py-2">
                      <div className="min-w-0">
                        <div className="text-secondary-900">{r.line_name ?? r.note}</div>
                        <div className="text-xs text-secondary-500">
                          {r.project_name} · {BUCKET_LABELS[r.bucket] ?? r.bucket}
                          {r.kind === 'expected' && ' · approved payment'}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {r.closed && <StatusBadge status="closed" variant="neutral" size="sm" />}
                        <span className="tabular-nums">{formatMoney(r.amount)}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
