import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { FormField } from '@/components/ui/FormField';
import { Modal } from '@/components/ui/Modal';
import { RadioGroup } from '@/components/ui/RadioGroup';
import { Select } from '@/components/ui/Select';
import { TextInput } from '@/components/ui/TextInput';
import { useToast } from '@/components/ui/Toast';
import { API_ENDPOINTS } from '@/constants/api';
import { errorMessage } from '@/lib/api';
import { textareaClass } from '@/features/contingency/components/shared';
import { formatCents, parseMoneyInput, toCents } from '@/features/budgets/utils/money';
import { useLongTailWrite } from '../hooks/useLongTail';
import type { Escrow } from '../types';

interface Props {
  projectId: string;
  escrow?: Escrow;
  /** A new escrow opened from the HOA section: owed to the HOA. */
  hoa?: boolean;
  onClose: () => void;
}

/**
 * Tasks 7.1 / 7.2 — set up an escrow (premium + spent lines follow) or an HOA item.
 * Escrow: spent = a % of the protection amount (default 10 %); a cash escrow gets
 * the rest back on release. HOA: only the cash posted, all of it spent.
 */
export function EscrowFormModal({ projectId, escrow, hoa = false, onClose }: Props) {
  const { toast } = useToast();
  const save = useLongTailWrite();
  const [f, setF] = useState({
    name: escrow?.name ?? '',
    beneficiary: escrow?.beneficiary ?? (hoa ? 'hoa' : 'city'),
    areas: (escrow?.covered_areas ?? []).join(', '),
    form: escrow?.security_form ?? (hoa ? 'cash' : 'bond'),
    holder_type: escrow?.holder_type ?? 'insurance_company',
    holder_name: escrow?.holder_name ?? '',
    secured: escrow ? Number(escrow.secured_amount).toFixed(2) : '',
    premium: escrow ? Number(escrow.premium_amount).toFixed(2) : '',
    frequency: escrow?.premium_frequency ?? 'yearly',
    bond_number: escrow?.bond_number ?? '',
    expiry: escrow?.bond_expiry_date?.slice(0, 10) ?? '',
    spent: escrow?.spent_percent != null ? String(Number(escrow.spent_percent)) : '10',
    release: escrow?.expected_release_date?.slice(0, 10) ?? '',
    notes: escrow?.notes ?? '',
  });
  const [error, setError] = useState<string>();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));

  const isHoa = f.beneficiary === 'hoa';
  /** HOA items are always cash. */
  const form = isHoa ? 'cash' : f.form;
  const secured = parseMoneyInput(f.secured);
  /** Spent: a % of the protection amount that never comes back. An HOA spends all of it. */
  const spentPct = isHoa ? 100 : f.spent.trim() === '' ? NaN : Number(f.spent);
  const spentValid = Number.isFinite(spentPct) && spentPct >= 0 && spentPct <= 100;
  const spentCents = secured && spentValid ? Math.round((toCents(secured) * spentPct) / 100) : 0;
  const backCents = secured ? toCents(secured) - spentCents : 0;

  const submit = () => {
    const areas = f.areas.split(/[,;\n]/).map((a) => a.trim()).filter(Boolean);
    const premium = f.premium.trim() ? parseMoneyInput(f.premium) : '0';
    if (!f.name.trim() || !areas.length || !secured)
      return setError(isHoa ? 'Enter a name, the areas and the cash posted.' : 'Enter a name, the areas and the protection amount.');
    if (premium == null) return setError('Check the amounts.');
    if (form === 'bond' && !f.holder_name.trim()) return setError('A bond needs its holder.');
    if (!spentValid) return setError('The spent % must be between 0 and 100.');
    setError(undefined);
    const body = {
      name: f.name.trim(), beneficiary: f.beneficiary, covered_areas: areas, security_form: form,
      holder_type: form === 'bond' ? f.holder_type : null, holder_name: form === 'bond' ? f.holder_name.trim() || null : null,
      secured_amount: secured, premium_amount: form === 'bond' ? premium : '0', premium_frequency: f.frequency,
      bond_number: form === 'bond' ? f.bond_number.trim() || null : null, bond_expiry_date: form === 'bond' && f.expiry ? f.expiry : null,
      jurisdiction_id: null, spent_percent: String(spentPct),
      expected_release_date: isHoa ? null : f.release || null, notes: f.notes.trim() || null,
    };
    save.mutate(
      escrow
        ? { method: 'put', url: API_ENDPOINTS.ESCROW(escrow.id), body }
        : { method: 'post', url: API_ENDPOINTS.PROJECT_ESCROWS(projectId), body },
      {
        onSuccess: () => {
          toast({ variant: 'success', message: isHoa ? 'HOA saved.' : escrow ? 'Escrow saved.' : 'Escrow set up with its premium and spent lines.' });
          onClose();
        },
        onError: (e) => toast({ variant: 'danger', message: errorMessage(e, isHoa ? 'Could not save the HOA.' : 'Could not save the escrow.') }),
      },
    );
  };

  return (
    <Modal
      isOpen
      onClose={() => !save.isPending && onClose()}
      title={`${escrow ? 'Edit' : 'New'} ${isHoa ? 'HOA' : 'escrow'}`}
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={save.isPending}>Cancel</Button>
          <Button onClick={submit} isLoading={save.isPending}>Save</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Name" htmlFor="es-name" required error={error} className="md:col-span-2">
          <TextInput id="es-name" value={f.name} onChange={set('name')} placeholder={isHoa ? 'e.g. Phase 1 landscaping' : 'e.g. Phase 1 roads'} />
        </FormField>
        {!hoa && (
          <FormField label="Owed to" htmlFor="es-ben" hint={escrow ? 'Choosing HOA moves it to the HOA section, as cash.' : undefined}>
            <Select id="es-ben" value={f.beneficiary} onChange={set('beneficiary')}
              options={[
                { value: 'city', label: 'City' }, { value: 'county', label: 'County' },
                ...(escrow ? [{ value: 'hoa', label: 'HOA' }] : []), { value: 'other', label: 'Other' },
              ]} />
          </FormField>
        )}
        <FormField label="Areas covered" htmlFor="es-areas" required hint="One or several, separated by commas." className={hoa ? 'md:col-span-2' : undefined}>
          <TextInput id="es-areas" value={f.areas} onChange={set('areas')} placeholder={isHoa ? 'landscaping, trails, common areas, benches' : 'roads'} />
        </FormField>
        {!isHoa && <div className="md:col-span-2">
          <RadioGroup
            name="es-form"
            legend="Posted as"
            orientation="horizontal"
            value={f.form}
            onChange={(v) => setF((s) => ({ ...s, form: v as 'cash' | 'bond' }))}
            options={[
              { value: 'bond', label: 'Bond (insurance policy)', description: 'No cash put up: you pay the premium, and nothing comes back' },
              { value: 'cash', label: 'Cash', description: 'Goes out when posted; the protection less the spent amount comes back on release' },
            ]}
          />
        </div>}
        <FormField label={isHoa ? 'Cash posted with the HOA ($)' : form === 'cash' ? 'Value of the works (protection) ($)' : 'Value of the works ($)'} htmlFor="es-sec" required
          hint={isHoa ? 'Goes out when posted and is all spent: none of it comes back.' : undefined}>
          <TextInput id="es-sec" inputMode="decimal" value={f.secured} onChange={set('secured')} />
        </FormField>
        {!isHoa && (
          <FormField
            label={form === 'cash' ? 'Spent (% of the protection)' : 'Spent (% of the works)'}
            htmlFor="es-spent"
            hint={spentValid && secured
              ? form === 'cash'
                ? `${formatCents(spentCents)} spent. ${formatCents(backCents)} comes back on release.`
                : `${formatCents(spentCents)} spent. A bond puts up no cash, so nothing comes back.`
              : 'Default 10 %. Counted as spent; it never comes back.'}
          >
            <TextInput id="es-spent" inputMode="decimal" value={f.spent} onChange={set('spent')} />
          </FormField>
        )}
        {form === 'bond' && (
          <>
            <FormField label="Holder" htmlFor="es-ht">
              <Select id="es-ht" value={f.holder_type} onChange={set('holder_type')}
                options={[{ value: 'insurance_company', label: 'Insurance company' }, { value: 'bank', label: 'Bank' }, { value: 'other', label: 'Other entity' }]} />
            </FormField>
            <FormField label="Holder name" htmlFor="es-hn" required>
              <TextInput id="es-hn" value={f.holder_name} onChange={set('holder_name')} />
            </FormField>
            <FormField label="Premium ($)" htmlFor="es-prem" hint="Cost 1: a hard cost in the budget.">
              <TextInput id="es-prem" inputMode="decimal" value={f.premium} onChange={set('premium')} />
            </FormField>
            <FormField label="Premium paid" htmlFor="es-freq">
              <Select id="es-freq" value={f.frequency} onChange={set('frequency')}
                options={[{ value: 'yearly', label: 'Every year until completed' }, { value: 'one_time', label: 'Once' }]} />
            </FormField>
            <FormField label="Bond number" htmlFor="es-bn">
              <TextInput id="es-bn" value={f.bond_number} onChange={set('bond_number')} />
            </FormField>
            <FormField label="Bond expiry" htmlFor="es-exp" hint="Renewal reminders are sent before it.">
              <TextInput id="es-exp" type="date" value={f.expiry} onChange={set('expiry')} />
            </FormField>
          </>
        )}
        {!isHoa && (
          <FormField label={form === 'bond' ? 'Expected completion' : 'Expected release'} htmlFor="es-rel" hint="Often a year or more after the project starts.">
            <TextInput id="es-rel" type="date" value={f.release} onChange={set('release')} />
          </FormField>
        )}
        <FormField label="Notes" htmlFor="es-notes" className="md:col-span-2">
          <textarea id="es-notes" rows={2} value={f.notes} onChange={set('notes')} className={textareaClass} />
        </FormField>
      </div>
    </Modal>
  );
}
