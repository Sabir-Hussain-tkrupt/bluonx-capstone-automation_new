import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { TextInput } from '@/components/ui/TextInput';
import { Select } from '@/components/ui/Select';
import { DatePicker } from '@/components/ui/DatePicker';
import { FormField } from '@/components/ui/FormField';
import { Alert } from '@/components/ui/Alert';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { formatDateOnly } from '@/lib/format';
import { useLandDateWrite, useLandDates } from '../hooks/useLand';
import type { BudgetLine, LandCriticalDate, LandDateKind } from '../types';
import { formatMoney, parseMoneyInput } from '../utils/money';

const KIND_OPTIONS: { value: LandDateKind; label: string }[] = [
  { value: 'due_diligence_end', label: 'Due diligence ends' },
  { value: 'earnest_money_nonrefundable', label: 'Earnest money goes non-refundable' },
  { value: 'extension_deadline', label: 'Extension deadline' },
  { value: 'closing', label: 'Closing' },
  { value: 'other', label: 'Other' },
];

function daysLeft(d: LandCriticalDate): number {
  const due = new Date(`${d.due_date}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((due.getTime() - today.getTime()) / 86_400_000);
}

/**
 * v1.1 (Task 2.3) — the land contract's critical dates. The project manager and
 * the land team are reminded before each open date (Settings → Financial Settings →
 * land reminder days). "Done" stops the reminders.
 */
export function LandDatesSection({ projectId, line, canEdit }: { projectId: string; line: BudgetLine; canEdit: boolean }) {
  const { toast } = useToast();
  const { data: all = [], isLoading } = useLandDates(projectId);
  const { add, update, remove } = useLandDateWrite(projectId);
  const dates = all.filter((d) => d.budget_line_id === line.id);
  const [kind, setKind] = useState<LandDateKind>('due_diligence_end');
  const [label, setLabel] = useState('');
  const [due, setDue] = useState('');
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);

  const handleAdd = () => {
    if (!due) return setError('Pick the date.');
    const parsed = amount.trim() ? parseMoneyInput(amount) : null;
    if (amount.trim() && !parsed) return setError('The amount must be a number, e.g. 50000.');
    setError(null);
    add.mutate(
      { lineId: line.id, body: { kind, label: label.trim() || null, due_date: due, amount: parsed } },
      {
        onSuccess: () => {
          toast({ variant: 'success', message: 'Land date added.' });
          setLabel('');
          setDue('');
          setAmount('');
        },
        onError: (e) => setError(errorMessage(e, 'Could not add the land date.')),
      },
    );
  };

  const toggle = (d: LandCriticalDate) =>
    update.mutate(
      { id: d.id, body: { completed: !d.completed_at } },
      { onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not update the land date.') }) },
    );

  const drop = (d: LandCriticalDate) =>
    remove.mutate(d.id, {
      onSuccess: () => toast({ variant: 'success', message: 'Land date removed.' }),
      onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not remove the land date.') }),
    });

  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold text-secondary-900">Critical dates</h4>
      <div className="overflow-x-auto rounded-lg border border-secondary-200">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-secondary-200">
              <th className="px-4 py-3 font-medium text-secondary-500">Date</th>
              <th className="px-4 py-3 font-medium text-secondary-500">Due</th>
              <th className="px-4 py-3 text-right font-medium text-secondary-500">Amount</th>
              <th className="px-4 py-3 font-medium text-secondary-500">Status</th>
              {canEdit && <th className="px-4 py-3 text-right font-medium text-secondary-500">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-secondary-100">
            {isLoading && <tr><td colSpan={5} className="px-4 py-6 text-center text-secondary-500">Loading…</td></tr>}
            {!isLoading && dates.length === 0 && (
              <tr><td colSpan={5} className="px-4 py-6 text-center text-secondary-500">No critical dates yet.</td></tr>
            )}
            {dates.map((d) => {
              const left = daysLeft(d);
              const status = d.completed_at ? 'done' : left < 0 ? 'past_due' : 'open';
              const variant = d.completed_at ? 'success' : left < 0 ? 'danger' : left <= 7 ? 'warning' : 'info';
              return (
                <tr key={d.id}>
                  <td className="px-4 py-3 text-secondary-900">{d.display_label}</td>
                  <td className="px-4 py-3">
                    {formatDateOnly(d.due_date)}
                    {!d.completed_at && left >= 0 && <span className="ml-1 text-xs text-secondary-500">({left} day{left === 1 ? '' : 's'})</span>}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">{d.amount ? formatMoney(d.amount) : '—'}</td>
                  <td className="px-4 py-3">
                    <StatusBadge status={status} variant={variant} size="sm" />
                  </td>
                  {canEdit && (
                    <td className="px-4 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="outline" onClick={() => toggle(d)}>{d.completed_at ? 'Reopen' : 'Done'}</Button>
                        <Button size="sm" variant="ghost" onClick={() => drop(d)}>Remove</Button>
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {canEdit && (
        <div className="rounded-lg border border-secondary-200 p-4">
          <h4 className="mb-3 text-sm font-semibold text-secondary-900">Add a date</h4>
          {error && <Alert variant="danger" title="Could not add the date">{error}</Alert>}
          <div className="mt-2 grid grid-cols-1 gap-4 sm:grid-cols-5">
            <FormField label="Type" htmlFor="ld-kind" required>
              <Select id="ld-kind" value={kind} onChange={(e) => setKind(e.target.value as LandDateKind)} options={KIND_OPTIONS} />
            </FormField>
            <FormField label="Label" htmlFor="ld-label">
              <TextInput id="ld-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Optional" />
            </FormField>
            <FormField label="Date" htmlFor="ld-due" required>
              <DatePicker id="ld-due" value={due} onChange={(e) => setDue(e.target.value)} />
            </FormField>
            <FormField label="Amount" htmlFor="ld-amount">
              <TextInput id="ld-amount" leftAddon="$" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </FormField>
            <div className="flex items-end">
              <Button className="w-full" onClick={handleAdd} isLoading={add.isPending}>Add date</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
