import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Modal } from '@/components/ui/Modal';
import { TextInput } from '@/components/ui/TextInput';
import { useToast } from '@/components/ui/Toast';
import { API_ENDPOINTS } from '@/constants/api';
import { errorMessage } from '@/lib/api';
import { parsePercentInput } from '@/features/contingency/components/shared';
import type { BudgetLine } from '@/features/budgets/types';
import { useCashWrite } from '../hooks/useCashFlow';

/** Task 8.2 — numeric payment terms (and retainage) on the line's contract. */
export function ContractTermsModal({ line, onClose }: { line: BudgetLine; onClose: () => void }) {
  const { toast } = useToast();
  const write = useCashWrite();
  const [terms, setTerms] = useState(String(line.payment_terms_days ?? 30));
  const [retainage, setRetainage] = useState('');
  const [error, setError] = useState<string>();
  const save = () => {
    const t = terms.trim() === '' ? null : Number(terms);
    const r = retainage.trim() ? parsePercentInput(retainage) : null;
    if ((t != null && (!Number.isInteger(t) || t < 0 || t > 365)) || (retainage.trim() && r == null)) {
      return setError('Terms are 0 to 365 days; retainage 0 to 100%.');
    }
    write.mutate({ method: 'put', url: API_ENDPOINTS.CONTRACT_TERMS(line.contract_id!), body: { payment_terms_days: t, retainage_percent: r } }, {
      onSuccess: () => { toast({ variant: 'success', message: 'Contract terms saved; cash flow updated.' }); onClose(); },
      onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not save the terms.') }),
    });
  };
  return (
    <Modal isOpen onClose={() => !write.isPending && onClose()} title={`Contract terms: ${line.contract_number ?? line.name}`} size="sm"
      footer={<><Button variant="ghost" onClick={onClose} disabled={write.isPending}>Cancel</Button><Button onClick={save} isLoading={write.isPending}>Save</Button></>}>
      <div className="space-y-4">
        <FormField label="Payment terms (days)" htmlFor="ct-terms" error={error} hint="Overrides the line's terms in cash flow and payments. Empty = the line's terms.">
          <TextInput id="ct-terms" inputMode="numeric" value={terms} onChange={(e) => setTerms(e.target.value)} />
        </FormField>
        <FormField label="Retainage (%)" htmlFor="ct-ret" hint="Held back on each payment until released. Empty = none.">
          <TextInput id="ct-ret" inputMode="decimal" value={retainage} onChange={(e) => setRetainage(e.target.value)} />
        </FormField>
      </div>
    </Modal>
  );
}
