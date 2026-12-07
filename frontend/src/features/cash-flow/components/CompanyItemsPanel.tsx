import { useRef, useState } from 'react';
import Papa from 'papaparse';
import { Pencil, Plus, Trash2, Upload } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import { FormField } from '@/components/ui/FormField';
import { IconButton } from '@/components/ui/IconButton';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { TextInput } from '@/components/ui/TextInput';
import { useToast } from '@/components/ui/Toast';
import { API_ENDPOINTS } from '@/constants/api';
import { errorMessage } from '@/lib/api';
import { parseMoneyInput } from '@/features/budgets/utils/money';
import { formatMoney } from '@/features/budgets/utils/money';
import { BUCKET_LABELS, ITEM_TYPES } from '../constants';
import { useCashWrite, useCompanyItems } from '../hooks/useCashFlow';
import type { CompanyCashItem } from '../types';

const TH = 'px-3 py-2 font-medium text-secondary-500';
const monthLabel = (m: string) => new Date(`${m.slice(0, 10)}T00:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

/** Task 8.5 — overhead, deposits, closings and vertical construction by month. */
export function CompanyItemsPanel({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast();
  const query = useCompanyItems();
  const write = useCashWrite();
  const fileRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<CompanyCashItem | 'new' | null>(null);

  const importCsv = (file: File) =>
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
      complete: (res) => {
        const errors: string[] = [];
        const items = res.data.map((r, i) => {
          const type = ITEM_TYPES.find((t) => t.value === (r.type || r.item_type || '').trim().toLowerCase());
          const month = (r.month || r.period_month || '').trim();
          const amount = parseMoneyInput(r.amount || '');
          if (!type || !/^\d{4}-\d{2}/.test(month) || !amount || !(r.description || '').trim()) {
            errors.push(`Row ${i + 2}`);
            return null;
          }
          return {
            item_type: type.value, direction: type.direction, cash_bucket: type.bucket, business_entity: null,
            project_id: null, description: r.description.trim(), period_month: `${month.slice(0, 7)}-01`, amount,
          };
        });
        if (errors.length) {
          toast({ variant: 'danger', message: `Fix ${errors.slice(0, 5).join(', ')}: needs type, month (YYYY-MM), description and amount.` });
          return;
        }
        write.mutate({ method: 'post', url: API_ENDPOINTS.COMPANY_CASH_ITEMS_IMPORT, body: { items } }, {
          onSuccess: (r: { imported: number }) => toast({ variant: 'success', message: `${r.imported} item(s) imported.` }),
          onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not import.') }),
        });
      },
    });

  if (query.isLoading) return <Skeleton height="200px" />;
  if (query.isError) return <Alert variant="danger" title="Could not load the cash items">{errorMessage(query.error, 'Please try again.')}</Alert>;
  const items = query.data ?? [];
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-secondary-600">
          Company cash not tied to a budget line. CSV columns: <code>type</code> (overhead, vertical_construction, deposit, closing, other),
          <code> month</code> (YYYY-MM), <code>description</code>, <code>amount</code>.
        </p>
        {canEdit && (
          <div className="flex gap-2">
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) importCsv(f); e.target.value = ''; }} />
            <Button variant="outline" leftIcon={<Upload className="h-4 w-4" />} isLoading={write.isPending} onClick={() => fileRef.current?.click()}>Import CSV</Button>
            <Button leftIcon={<Plus className="h-4 w-4" />} onClick={() => setEditing('new')}>Add item</Button>
          </div>
        )}
      </div>
      {items.length === 0 ? (
        <EmptyState title="No company cash items" description="Salaries, insurance, customer deposits, closings, home-building costs." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-secondary-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-secondary-200 bg-secondary-50">
                <th className={TH}>Month</th><th className={TH}>Description</th><th className={TH}>Bucket</th>
                <th className={`${TH} text-right`}>Out</th><th className={`${TH} text-right`}>In</th><th className={TH} />
              </tr>
            </thead>
            <tbody className="divide-y divide-secondary-100">
              {items.map((i) => (
                <tr key={i.id}>
                  <td className="whitespace-nowrap px-3 py-2">{monthLabel(i.period_month)}</td>
                  <td className="px-3 py-2 text-secondary-900">{i.description}{i.source === 'csv_import' && <span className="ml-1 text-xs text-secondary-400">CSV</span>}</td>
                  <td className="px-3 py-2 text-secondary-700">{BUCKET_LABELS[i.cash_bucket]}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{i.direction === 'out' ? formatMoney(i.amount) : ''}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{i.direction === 'in' ? formatMoney(i.amount) : ''}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    {canEdit && (
                      <>
                        <IconButton variant="ghost" size="sm" icon={<Pencil className="h-4 w-4" />} aria-label="Edit" onClick={() => setEditing(i)} />
                        <IconButton variant="ghost" size="sm" icon={<Trash2 className="h-4 w-4" />} aria-label="Delete"
                          onClick={() => write.mutate({ method: 'delete', url: API_ENDPOINTS.COMPANY_CASH_ITEM(i.id) }, {
                            onSuccess: () => toast({ variant: 'success', message: 'Item deleted.' }),
                            onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not delete (closed month?).') }),
                          })} />
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <ItemModal item={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function ItemModal({ item, onClose }: { item?: CompanyCashItem; onClose: () => void }) {
  const { toast } = useToast();
  const write = useCashWrite();
  const [type, setType] = useState<string>(item?.item_type ?? 'overhead');
  const [month, setMonth] = useState(item?.period_month.slice(0, 7) ?? new Date().toISOString().slice(0, 7));
  const [description, setDescription] = useState(item?.description ?? '');
  const [amount, setAmount] = useState(item ? Number(item.amount).toFixed(2) : '');
  const [error, setError] = useState<string>();
  const save = () => {
    const t = ITEM_TYPES.find((x) => x.value === type)!;
    const a = parseMoneyInput(amount);
    if (!description.trim() || !a || !/^\d{4}-\d{2}$/.test(month)) return setError('Enter the month, a description and the amount.');
    const body = { item_type: t.value, direction: t.direction, cash_bucket: t.bucket, business_entity: null, project_id: null,
                   description: description.trim(), period_month: `${month}-01`, amount: a };
    write.mutate(item ? { method: 'put', url: API_ENDPOINTS.COMPANY_CASH_ITEM(item.id), body } : { method: 'post', url: API_ENDPOINTS.COMPANY_CASH_ITEMS, body }, {
      onSuccess: () => { toast({ variant: 'success', message: 'Cash item saved.' }); onClose(); },
      onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not save (closed month?).') }),
    });
  };
  return (
    <Modal isOpen onClose={() => !write.isPending && onClose()} title={item ? 'Edit cash item' : 'New cash item'} size="md"
      footer={<><Button variant="ghost" onClick={onClose} disabled={write.isPending}>Cancel</Button><Button onClick={save} isLoading={write.isPending}>Save</Button></>}>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FormField label="Type" htmlFor="ci-type" className="md:col-span-2">
          <Select id="ci-type" value={type} onChange={(e) => setType(e.target.value)} options={ITEM_TYPES.map((t) => ({ value: t.value, label: t.label }))} />
        </FormField>
        <FormField label="Month" htmlFor="ci-month" required error={error}>
          <TextInput id="ci-month" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
        </FormField>
        <FormField label="Amount ($)" htmlFor="ci-amt" required>
          <TextInput id="ci-amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </FormField>
        <FormField label="Description" htmlFor="ci-desc" required className="md:col-span-2">
          <TextInput id="ci-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Salaries January" />
        </FormField>
      </div>
    </Modal>
  );
}
