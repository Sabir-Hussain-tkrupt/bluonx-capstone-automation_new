import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Modal } from '@/components/ui/Modal';
import { RadioGroup } from '@/components/ui/RadioGroup';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { TextInput } from '@/components/ui/TextInput';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { formatMoney } from '@/features/budgets/utils/money';
import { formatDateTime } from '@/features/contingency/components/shared';
import { INVOICE_KIND, REPORT_STATUS, pct } from '../constants';
import { useProgressReport, useReviewProgress } from '../hooks/useVendorProgress';
import type { ReviewInput } from '../types';

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 border-b border-secondary-100 py-1.5 text-sm last:border-0">
      <span className="text-secondary-500">{label}</span>
      <span className="text-right font-medium text-secondary-900">{value}</span>
    </div>
  );
}

/** Task B.4 — agree, adjust the % or reject. Agreeing a payment request starts the payment approval. */
export function ReviewModal({ reportId, onClose }: { reportId: string; onClose: () => void }) {
  const { toast } = useToast();
  const query = useProgressReport(reportId);
  const review = useReviewProgress();
  const [decision, setDecision] = useState<ReviewInput['decision']>('agree');
  const [percent, setPercent] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();

  const d = query.data;
  const r = d?.report;
  const open = r?.status === 'submitted';
  const canReview = open && d?.permissions.review;

  const save = () => {
    if (decision === 'adjust') {
      const n = Number(percent);
      if (percent.trim() === '' || !Number.isFinite(n) || n < 0 || n > 100) return setError('Enter the agreed % (0 to 100).');
    }
    if (decision !== 'agree' && !note.trim()) return setError('Give the reason: the vendor is told.');
    setError(undefined);
    review.mutate(
      { reportId, input: { decision, percent: decision === 'adjust' ? percent.trim() : undefined, note: note.trim() || undefined } },
      {
        onSuccess: (out) => {
          toast({
            variant: 'success',
            message: out.payment
              ? 'Agreed. The payment approval was created and the vendor was told.'
              : decision === 'reject' ? 'Rejected. The vendor was told.' : 'Saved. The vendor was told.',
          });
          onClose();
        },
        onError: (e) => setError(errorMessage(e, 'Could not save the review.')),
      },
    );
  };

  return (
    <Modal isOpen onClose={() => !review.isPending && onClose()} title="Vendor progress" size="lg"
      footer={canReview ? (
        <>
          <Button variant="ghost" onClick={onClose} disabled={review.isPending}>Cancel</Button>
          <Button variant={decision === 'reject' ? 'danger' : 'primary'} onClick={save} isLoading={review.isPending}>
            {decision === 'agree' ? 'Agree' : decision === 'adjust' ? 'Save adjusted %' : 'Reject'}
          </Button>
        </>
      ) : <Button variant="ghost" onClick={onClose}>Close</Button>}>
      {query.isLoading || !d || !r ? <Skeleton height="320px" /> : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="font-semibold text-secondary-900">{r.vendor_name}</div>
              <div className="text-sm text-secondary-500">{r.project_name} · {r.task_name} · {r.contract_number}</div>
            </div>
            <StatusBadge status={REPORT_STATUS[r.status].label} variant={REPORT_STATUS[r.status].variant} size="sm" />
          </div>

          <div className="rounded-lg border border-secondary-200 p-3">
            <Row label="Reported complete" value={pct(r.reported_percent)} />
            {r.agreed_percent && <Row label="Agreed" value={pct(r.agreed_percent)} />}
            <Row label="Last agreed before" value={pct(d.contract.agreed_percent)} />
            {r.milestone_name && <Row label="Milestone" value={r.milestone_name} />}
            <Row label="From" value={`${r.source === 'vendor' ? (r.vendor_contact_name ?? 'Vendor') : `${r.entered_by_name ?? 'Staff'} (entered)`} · ${formatDateTime(r.created_at)}`} />
            {r.note && <Row label="Note" value={r.note} />}
          </div>

          {d.photos.length > 0 && (
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {d.photos.map((p) => (
                <a key={p.id} href={p.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded border border-secondary-200">
                  <img src={p.url} alt={p.file_name} className="h-20 w-full object-cover" loading="lazy" />
                </a>
              ))}
            </div>
          )}

          {r.invoice_id && (
            <div className="rounded-lg border border-secondary-200 p-3">
              <div className="mb-1 text-sm font-semibold text-secondary-900">
                {INVOICE_KIND[r.invoice_kind!]} — invoice {r.invoice_number}
              </div>
              <Row label="Work value" value={formatMoney(r.gross_amount)} />
              {Number(r.retainage_amount) > 0 && <Row label="Retainage held" value={formatMoney(r.retainage_amount)} />}
              <Row label="Amount to pay" value={formatMoney(r.net_amount)} />
              <Row label="Contract value" value={formatMoney(d.contract.contract_value)} />
              <Row label="Billed to date" value={`${formatMoney(d.contract.billed_to_date)} (${pct(d.contract.billed_percent)})`} />
              <Row label="Left to bill" value={formatMoney(d.contract.left_to_bill)} />
              {d.invoice && <Row label="Vendor invoice" value={<a className="text-primary-600 hover:underline" href={d.invoice.url} target="_blank" rel="noreferrer">{d.invoice.file_name}</a>} />}
              {r.payment_approval_id && (
                <Row label="Payment" value={<Link className="text-primary-600 hover:underline" to={`/payments/${r.payment_approval_id}`}>Open payment approval</Link>} />
              )}
              {open && (
                <p className="mt-2 text-xs text-secondary-500">
                  If you adjust the %, the amount is worked out again at the agreed %. Agreeing starts the payment approval
                  (your agreement counts as the work confirmation).
                </p>
              )}
            </div>
          )}

          {r.review_note && !open && <Alert variant="info" title={`Review by ${r.reviewed_by_name ?? '—'}`}>{r.review_note}</Alert>}

          {canReview && (
            <div className="space-y-3">
              <RadioGroup name="vp-decision" value={decision} onChange={(v) => setDecision(v as ReviewInput['decision'])}
                options={[
                  { value: 'agree', label: `Agree ${pct(r.reported_percent)}` },
                  { value: 'adjust', label: 'Adjust the %' },
                  { value: 'reject', label: 'Reject' },
                ]} />
              {decision === 'adjust' && (
                <FormField label="Agreed % complete" htmlFor="vp-agreed" required>
                  <TextInput id="vp-agreed" inputMode="decimal" value={percent} onChange={(e) => setPercent(e.target.value)} />
                </FormField>
              )}
              <FormField label={decision === 'agree' ? 'Note (optional)' : 'Reason (sent to the vendor)'} htmlFor="vp-review-note"
                required={decision !== 'agree'}>
                <TextInput id="vp-review-note" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} />
              </FormField>
            </div>
          )}
          {error && <Alert variant="danger" title="Could not save">{error}</Alert>}
        </div>
      )}
    </Modal>
  );
}
