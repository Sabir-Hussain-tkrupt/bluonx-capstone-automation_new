import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { TextInput } from '@/components/ui/TextInput';
import { Select } from '@/components/ui/Select';
import { FormField } from '@/components/ui/FormField';
import { Alert } from '@/components/ui/Alert';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { formatDateOnly } from '@/lib/format';
import { useLandClosings } from '../hooks/useBudget';
import { useRequestLandPayment, type LandPaymentKind } from '../hooks/useLand';
import type { BudgetLine } from '../types';
import { formatMoney, parseMoneyInput } from '../utils/money';

const LAND_PAYMENT_LABELS: Record<LandPaymentKind, string> = {
  earnest_money: 'Earnest money',
  extension_payment: 'Extension payment',
  closing_funds: 'Closing funds',
  closing_costs: 'Closing costs',
};

/**
 * v1.1 (Task 2.3 / 6.1) — money out on the land line: earnest money,
 * extension payments, closing funds and closing costs. It needs two internal
 * approvals, the second by an executive, then goes to finance like any payment.
 */
export function LandPaymentModal({ projectId, line, onClose }: { projectId: string; line: BudgetLine; onClose: () => void }) {
  const { toast } = useToast();
  const request = useRequestLandPayment(line.id);
  const { data: allClosings = [] } = useLandClosings(projectId);
  const closings = allClosings.filter((c) => c.budget_line_id === line.id && c.status !== 'cancelled');
  const [kind, setKind] = useState<LandPaymentKind>('earnest_money');
  const [amount, setAmount] = useState('');
  const [payee, setPayee] = useState('');
  const [closingId, setClosingId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    const parsed = parseMoneyInput(amount);
    if (!parsed || Number(parsed) <= 0) return setError('Enter the amount, e.g. 50000.');
    if (!payee.trim()) return setError('Enter who is paid (title company, seller, ...).');
    setError(null);
    request.mutate(
      { kind, amount: parsed, payee: payee.trim(), land_closing_id: closingId || null, note: note.trim() || null },
      {
        onSuccess: () => {
          toast({ variant: 'success', message: 'Land payment sent for approval.' });
          onClose();
        },
        onError: (e) => setError(errorMessage(e, 'Could not request the land payment.')),
      },
    );
  };

  return (
    <Modal isOpen onClose={() => !request.isPending && onClose()} title={`Land payment — ${line.name}`} size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={request.isPending}>Cancel</Button>
          <Button onClick={submit} isLoading={request.isPending}>Send for approval</Button>
        </>
      }>
      <div className="space-y-4">
        <p className="text-sm text-secondary-600">
          Land line: <strong className="text-secondary-900">{formatMoney(line.budget_amount)}</strong>. A land payment
          needs a first approval by an internal employee and then an executive approval.
        </p>
        {error && <Alert variant="danger" title="Could not send">{error}</Alert>}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <FormField label="Payment type" htmlFor="lp-kind" required>
            <Select id="lp-kind" value={kind} onChange={(e) => setKind(e.target.value as LandPaymentKind)}
              options={Object.entries(LAND_PAYMENT_LABELS).map(([value, label]) => ({ value, label }))} />
          </FormField>
          <FormField label="Amount" htmlFor="lp-amount" required>
            <TextInput id="lp-amount" leftAddon="$" inputMode="decimal" value={amount}
              onChange={(e) => setAmount(e.target.value)} className="tabular-nums" />
          </FormField>
          <FormField label="Paid to" htmlFor="lp-payee" required hint="Title company, seller, ...">
            <TextInput id="lp-payee" value={payee} onChange={(e) => setPayee(e.target.value)} />
          </FormField>
          <FormField label="For closing" htmlFor="lp-closing" hint="Optional: which phased closing.">
            <Select id="lp-closing" value={closingId} onChange={(e) => setClosingId(e.target.value)}
              options={[{ value: '', label: '—' }, ...closings.map((c) => ({
                value: c.id, label: `#${c.closing_sequence} · ${formatMoney(c.amount)} · ${formatDateOnly(c.planned_closing_date)}`,
              }))]} />
          </FormField>
        </div>
        <FormField label="Note" htmlFor="lp-note">
          <TextInput id="lp-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </FormField>
      </div>
    </Modal>
  );
}
