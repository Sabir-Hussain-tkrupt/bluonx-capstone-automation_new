import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Mail } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { FormField } from '@/components/ui/FormField';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { TextInput } from '@/components/ui/TextInput';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { formatMoney } from '@/features/budgets/utils/money';
import { formatDateTime } from '@/features/contingency/components/shared';
import { INVOICE_KIND, REPORT_STATUS, pct } from '../constants';
import { useRequestProgress, useTaskProgress } from '../hooks/useVendorProgress';
import type { ContractProgress } from '../types';
import { PercentBar } from './ProgressFields';
import { ReviewModal } from './ReviewModal';

/** Task B.6 — the vendor's progress and billing on the task, with the timeline of reports. */
export function ContractProgressCard({ taskId }: { taskId: string }) {
  const query = useTaskProgress(taskId);
  const [asking, setAsking] = useState(false);
  // A notification links here with ?report=<id> to open the review straight away.
  const [params, setParams] = useSearchParams();
  const reviewId = params.get('report');
  const setReviewId = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('report', id);
    else next.delete('report');
    setParams(next, { replace: true });
  };

  if (query.isLoading) return <Skeleton height="180px" />;
  const c = query.data?.contract;
  if (!c) return null;
  const perms = query.data!.permissions;
  const reports = query.data!.reports.filter((r) => r.status !== 'superseded');

  return (
    <Card title="Vendor progress and billing" padding="md"
      subtitle={`${c.vendor_name} · ${c.billing_method === 'progress' ? 'progress billing' : 'paid on completion'}${Number(c.retainage_percent) > 0 ? ` · ${pct(c.retainage_percent)} retainage` : ''}`}
      actions={perms.review && (
        <Button size="sm" variant="outline" leftIcon={<Mail className="h-4 w-4" />} onClick={() => setAsking(true)}>Request progress update</Button>
      )}>
      <div className="space-y-4">
        {c.open_report_id && (
          <Alert variant="warning" title={c.open_invoice_id ? 'Payment request waiting for review' : 'Progress report waiting for review'}>
            <button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => setReviewId(c.open_report_id)}>Review it now</button>
          </Alert>
        )}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-3">
            <PercentBar label="Agreed progress" value={c.agreed_percent ?? 0}
              note={c.latest_reported_percent && c.latest_status === 'submitted' ? `Reported ${pct(c.latest_reported_percent)}, waiting for review` : c.agreed_at ? `Agreed ${formatDateTime(c.agreed_at)}` : 'No progress agreed yet'} />
            <PercentBar label="Billed" value={c.billed_percent ?? 0} tone="bg-success-500"
              note={`${formatMoney(c.billed_to_date)} of ${formatMoney(c.contract_value)}`} />
            {c.milestones_total > 0 && (
              <PercentBar label="Milestones complete" tone="bg-secondary-400"
                value={(c.milestones_completed * 100) / c.milestones_total}
                note={`${c.milestones_completed} of ${c.milestones_total}`} />
            )}
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
            <dt className="text-secondary-500">Contract value</dt><dd className="text-right tabular-nums">{formatMoney(c.contract_value)}</dd>
            <dt className="text-secondary-500">Billed to date</dt><dd className="text-right tabular-nums">{formatMoney(c.billed_to_date)}</dd>
            <dt className="text-secondary-500">Waiting for review</dt><dd className="text-right tabular-nums">{formatMoney(c.pending_invoice)}</dd>
            <dt className="text-secondary-500">Left to bill</dt><dd className="text-right font-medium tabular-nums">{formatMoney(c.left_to_bill)}</dd>
            <dt className="text-secondary-500">Retainage held</dt><dd className="text-right tabular-nums">{formatMoney(c.retainage_held)}</dd>
          </dl>
        </div>

        <div>
          <h3 className="mb-2 text-sm font-semibold text-secondary-900">Timeline</h3>
          {reports.length === 0 ? <p className="text-sm text-secondary-500">No progress reported yet.</p> : (
            <ol className="relative space-y-3 border-l border-secondary-200 pl-4">
              {reports.map((r) => (
                <li key={r.id} className="relative">
                  <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-primary-500" aria-hidden="true" />
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span className="font-medium text-secondary-900">{pct(r.reported_percent)}</span>
                    {r.agreed_percent && r.agreed_percent !== r.reported_percent && <span className="text-secondary-600">→ agreed {pct(r.agreed_percent)}</span>}
                    <StatusBadge status={REPORT_STATUS[r.status].label} variant={REPORT_STATUS[r.status].variant} size="sm" />
                    {r.invoice_id && <span className="text-secondary-600">{INVOICE_KIND[r.invoice_kind!]} {r.invoice_number} · {formatMoney(r.net_amount)}</span>}
                    <button type="button" className="text-primary-600 hover:underline" onClick={() => setReviewId(r.id)}>
                      {r.status === 'submitted' && perms.review ? 'Review' : 'Details'}
                    </button>
                  </div>
                  <p className="text-xs text-secondary-500">
                    {formatDateTime(r.created_at)} · {r.source === 'vendor' ? (r.vendor_contact_name ?? 'Vendor') : `${r.entered_by_name ?? 'Staff'} (entered)`}
                    {r.milestone_name ? ` · ${r.milestone_name}` : ''}{r.photo_count ? ` · ${r.photo_count} photo(s)` : ''}
                  </p>
                  {r.note && <p className="text-xs text-secondary-600">{r.note}</p>}
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
      {asking && <RequestModal contract={c} onClose={() => setAsking(false)} />}
      {reviewId && <ReviewModal reportId={reviewId} onClose={() => setReviewId(null)} />}
    </Card>
  );
}

/** Task B.2 — the PM's on-demand request: emails the vendor a fresh link. */
function RequestModal({ contract, onClose }: { contract: ContractProgress; onClose: () => void }) {
  const { toast } = useToast();
  const ask = useRequestProgress();
  const [note, setNote] = useState('');
  return (
    <Modal isOpen onClose={onClose} title="Request a progress update" size="md"
      footer={<>
        <Button variant="ghost" onClick={onClose} disabled={ask.isPending}>Cancel</Button>
        <Button isLoading={ask.isPending} onClick={() => ask.mutate({ contractId: contract.contract_id, note }, {
          onSuccess: (r) => {
            toast({ variant: r.sent ? 'success' : 'warning', message: r.sent ? `Link sent to ${r.to}.` : `The email to ${r.to} could not be sent.` });
            onClose();
          },
          onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not send the request.') }),
        })}>Send request</Button>
      </>}>
      <p className="mb-3 text-sm text-secondary-600">
        {contract.vendor_name} gets an email with a link to report the % complete (with photos) and, if due, request a payment.
        Any earlier unused link stops working.
      </p>
      <FormField label="Message (optional)" htmlFor="vp-ask-note">
        <TextInput id="vp-ask-note" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Please update before Friday's site meeting" />
      </FormField>
    </Modal>
  );
}
