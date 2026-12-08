import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatMoney } from '@/features/budgets/utils/money';
import { PercentBar, ProgressFields } from '../components/ProgressFields';
import { INVOICE_KIND, REPORT_STATUS, pct, validateSubmission } from '../constants';
import { PortalError, submitPortal, usePortalContext } from '../hooks/useVendorProgress';
import type { PortalSubmitResult, ProgressSubmission } from '../types';

function Money({ label, value, strong }: { label: string; value: string | null | undefined; strong?: boolean }) {
  return (
    <div className="flex justify-between py-1 text-sm">
      <span className="text-secondary-600">{label}</span>
      <span className={`tabular-nums ${strong ? 'font-semibold text-secondary-900' : 'text-secondary-900'}`}>{formatMoney(value ?? 0)}</span>
    </div>
  );
}

/** Task B.2 / B.3 — the vendor's progress page, reached from the emailed link. Nothing is recorded until Submit. */
export function VendorProgressPortalPage() {
  const { token = '' } = useParams<{ token: string }>();
  const query = usePortalContext(token);
  const [value, setValue] = useState<ProgressSubmission>({ percent: '', payment: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<PortalSubmitResult | null>(null);

  if (query.isLoading) return <div className="mx-auto max-w-2xl px-4 py-10"><Skeleton height="420px" /></div>;
  if (query.isError) {
    const gone = query.error instanceof PortalError && query.error.status === 410;
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <Alert variant={gone ? 'warning' : 'danger'} title={gone ? 'This link can no longer be used' : 'This link is not valid'}>
          {query.error.message} <Link to="/progress" className="font-medium text-primary-700 hover:underline">Get a new link</Link>
        </Alert>
      </div>
    );
  }
  const ctx = query.data!;
  const c = ctx.contract;

  if (done) {
    return (
      <div className="mx-auto max-w-xl px-4 py-12 text-center">
        <CheckCircle2 className="mx-auto h-12 w-12 text-success-500" aria-hidden="true" />
        <h1 className="mt-4 text-2xl font-bold text-secondary-900">Thank you</h1>
        <p className="mt-2 text-secondary-600">
          We recorded {pct(done.reported_percent)} complete for {c.task_name}. The field manager will review it and you will get an email with the outcome.
        </p>
        {done.invoice_number && (
          <Card padding="md" className="mt-6 text-left">
            <div className="mb-2 font-semibold text-secondary-900">{INVOICE_KIND[done.invoice_kind!]} — invoice {done.invoice_number}</div>
            <Money label="Work value" value={done.gross_amount} />
            {Number(done.retainage_amount) > 0 && <Money label="Retainage held" value={done.retainage_amount} />}
            <Money label="Amount requested" value={done.net_amount} strong />
            <p className="mt-2 text-xs text-secondary-500">Worked out by the system from the % complete. It may change if the % is adjusted at review.</p>
          </Card>
        )}
        <p className="mt-6 text-sm text-secondary-500">This link has now been used. Your project manager can send a new one at any time.</p>
      </div>
    );
  }

  const submit = async () => {
    const problem = validateSubmission(value, ctx.max_file_mb, c.agreed_percent);
    if (problem) return setError(problem);
    setError(null);
    setBusy(true);
    try {
      setDone(await submitPortal(token, value));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-8 sm:px-6">
      <div className="text-center">
        <p className="text-sm text-secondary-600">{c.project_name} · Contract {c.contract_number}</p>
        <h1 className="mt-1 text-2xl font-bold text-secondary-900 sm:text-3xl">{c.task_name}</h1>
        <p className="mt-1 text-sm text-secondary-500">{c.vendor_name}{ctx.contact_name ? ` · ${ctx.contact_name}` : ''}</p>
      </div>

      {ctx.request_note && <Alert variant="info" title="Message from the project team">{ctx.request_note}</Alert>}

      <Card padding="md" title="Your contract">
        <div className="space-y-3">
          <PercentBar label="Progress agreed so far" value={c.agreed_percent ?? 0} />
          <PercentBar label="Billed so far" value={c.billed_percent ?? 0} tone="bg-success-500" />
          <div className="border-t border-secondary-100 pt-2">
            <Money label="Contract value" value={c.contract_value} />
            <Money label="Billed to date" value={c.billed_to_date} />
            {Number(c.pending_invoice) > 0 && <Money label="Waiting for review" value={c.pending_invoice} />}
            <Money label="Left to bill" value={c.left_to_bill} strong />
            {Number(c.retainage_held) > 0 && <Money label={`Retainage held (${pct(c.retainage_percent)})`} value={c.retainage_held} />}
          </div>
        </div>
      </Card>

      <Card padding="md" title="Report your progress">
        {ctx.waiting_review && (
          <div className="mb-4"><Alert variant="warning" title="A payment request is waiting for review">You can send a new report once it has been reviewed.</Alert></div>
        )}
        <ProgressFields value={value} onChange={setValue} milestones={ctx.milestones.filter((m) => m.status !== 'completed')}
          agreedPercent={c.agreed_percent} billingMethod={c.billing_method} canRequestPayment={ctx.can_request_payment}
          canReleaseRetainage={ctx.can_release_retainage} maxMb={ctx.max_file_mb} onFileError={setError} />
        {error && <div className="mt-4"><Alert variant="danger" title="Not sent">{error}</Alert></div>}
        <div className="mt-6 flex flex-col items-center gap-2">
          <Button size="lg" onClick={submit} isLoading={busy} disabled={ctx.waiting_review}>Submit</Button>
          <p className="text-xs text-secondary-500">Nothing is recorded until you press Submit. The link works for one submission, until {new Date(ctx.expires_at).toLocaleDateString()}.</p>
        </div>
      </Card>

      {ctx.history.length > 0 && (
        <Card padding="md" title="Earlier reports">
          <ul className="divide-y divide-secondary-100 text-sm">
            {ctx.history.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span>{new Date(h.created_at).toLocaleDateString()} · {pct(h.reported_percent)}
                  {h.agreed_percent && h.agreed_percent !== h.reported_percent ? ` (agreed ${pct(h.agreed_percent)})` : ''}
                  {h.invoice_number ? ` · invoice ${h.invoice_number} ${formatMoney(h.net_amount)}` : ''}</span>
                <span className="text-secondary-600">{REPORT_STATUS[h.status]?.label ?? h.status}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
