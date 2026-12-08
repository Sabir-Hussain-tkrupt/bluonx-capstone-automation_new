import { FileText, ImageIcon, X } from 'lucide-react';
import { FileUpload } from '@/components/ui/FileUpload';
import { FormField } from '@/components/ui/FormField';
import { Select } from '@/components/ui/Select';
import { TextInput } from '@/components/ui/TextInput';
import { cn } from '@/utils/cn';
import { MAX_PHOTOS, PHOTO_ACCEPT, pct } from '../constants';
import type { PaymentRequestKind, ProgressSubmission } from '../types';

interface Props {
  value: ProgressSubmission;
  onChange: (next: ProgressSubmission) => void;
  milestones: { id: string; name: string }[];
  agreedPercent: string | null;
  billingMethod: 'progress' | 'on_completion';
  canRequestPayment: boolean;
  canReleaseRetainage: boolean;
  maxMb: number;
  /** Staff entry wording ("the vendor's invoice") vs the vendor's ("your invoice"). */
  staff?: boolean;
  onFileError: (message: string) => void;
}

const textarea = cn(
  'w-full rounded-lg border border-secondary-300 bg-white px-3 py-2 text-sm transition-colors',
  'focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 focus:outline-none placeholder:text-secondary-400',
);

/** The progress form used by the vendor page and by staff entry. Amounts are never typed: the server works them out. */
export function ProgressFields({
  value, onChange, milestones, agreedPercent, billingMethod, canRequestPayment, canReleaseRetainage, maxMb, staff,
  onFileError,
}: Props) {
  const set = (patch: Partial<ProgressSubmission>) => onChange({ ...value, ...patch });
  const your = staff ? "the vendor's" : 'your';
  const atHundred = Number(value.percent) === 100;
  const paymentOptions = [
    { value: '', label: 'No, just report progress' },
    ...(canRequestPayment && (billingMethod === 'progress' || atHundred)
      ? [{ value: 'progress', label: atHundred ? 'Yes, request the final payment' : 'Yes, request a progress payment' }]
      : []),
    ...(canReleaseRetainage ? [{ value: 'retainage_release', label: 'Yes, request the retainage release' }] : []),
  ];
  const photos = value.photos ?? [];

  return (
    <div className="space-y-4">
      <FormField label="Work complete (%)" htmlFor="vp-percent" required
        hint={`The total % of the contract work done so far${agreedPercent ? ` (last agreed: ${pct(agreedPercent)})` : ''}.`}>
        <TextInput id="vp-percent" inputMode="decimal" placeholder="e.g. 40" value={value.percent}
          onChange={(e) => set({ percent: e.target.value })} />
      </FormField>

      {milestones.length > 0 && (
        <FormField label="Milestone (optional)" htmlFor="vp-milestone">
          <Select id="vp-milestone" value={value.milestone_id ?? ''}
            onChange={(e) => set({ milestone_id: e.target.value || undefined })}
            options={[{ value: '', label: 'Whole contract' }, ...milestones.map((m) => ({ value: m.id, label: m.name }))]} />
        </FormField>
      )}

      <FormField label="Note (optional)" htmlFor="vp-note">
        <textarea id="vp-note" rows={3} maxLength={2000} className={textarea} value={value.note ?? ''}
          placeholder="What was done since the last update?" onChange={(e) => set({ note: e.target.value })} />
      </FormField>

      <FormField label={`Photos (optional, up to ${MAX_PHOTOS})`} htmlFor="vp-photos">
        <FileUpload accept={PHOTO_ACCEPT} multiple maxSizeMB={maxMb} showFileList={false} onError={onFileError}
          hint={`JPG, PNG, WEBP or HEIC, ${maxMb} MB each`}
          onFilesSelected={(files) => set({ photos: [...photos, ...files].slice(0, MAX_PHOTOS) })} />
        {photos.length > 0 && (
          <ul className="mt-2 space-y-1 text-sm">
            {photos.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center justify-between rounded border border-secondary-200 px-2 py-1">
                <span className="flex min-w-0 items-center gap-2 truncate"><ImageIcon className="h-4 w-4 shrink-0 text-secondary-400" />{f.name}</span>
                <button type="button" aria-label={`Remove ${f.name}`} className="text-secondary-500 hover:text-danger-600"
                  onClick={() => set({ photos: photos.filter((_, j) => j !== i) })}><X className="h-4 w-4" /></button>
              </li>
            ))}
          </ul>
        )}
      </FormField>

      <FormField label="Request a payment?" htmlFor="vp-payment"
        hint={billingMethod === 'on_completion' && !atHundred
          ? 'This contract is paid on completion: a payment can be requested at 100%.'
          : !canRequestPayment && !canReleaseRetainage
            ? 'A payment request is already waiting for review.'
            : 'The amount is worked out by the system from the % agreed, less what is already billed and the retainage.'}>
        <Select id="vp-payment" value={value.payment ?? ''} options={paymentOptions}
          onChange={(e) => set({ payment: e.target.value as PaymentRequestKind | '' })} />
      </FormField>

      {value.payment && (
        <div className="grid grid-cols-1 gap-4 rounded-lg border border-secondary-200 bg-secondary-50/60 p-4 sm:grid-cols-2">
          <FormField label="Invoice number" htmlFor="vp-inv-no" required>
            <TextInput id="vp-inv-no" maxLength={100} value={value.invoice_number ?? ''}
              onChange={(e) => set({ invoice_number: e.target.value })} />
          </FormField>
          <FormField label="Invoice date" htmlFor="vp-inv-date">
            <TextInput id="vp-inv-date" type="date" value={value.invoice_date ?? ''}
              onChange={(e) => set({ invoice_date: e.target.value })} />
          </FormField>
          <div className="sm:col-span-2">
            <FormField label={`Upload ${your} invoice (PDF)`} htmlFor="vp-inv-file" required>
              {value.invoice ? (
                <div className="flex items-center justify-between rounded border border-secondary-200 bg-white px-3 py-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2 truncate"><FileText className="h-4 w-4 shrink-0 text-secondary-400" />{value.invoice.name}</span>
                  <button type="button" aria-label="Remove invoice" className="text-secondary-500 hover:text-danger-600"
                    onClick={() => set({ invoice: null })}><X className="h-4 w-4" /></button>
                </div>
              ) : (
                <FileUpload accept=".pdf" maxSizeMB={maxMb} showFileList={false} onError={onFileError}
                  hint={`PDF, ${maxMb} MB max`} onFilesSelected={(files) => set({ invoice: files[0] ?? null })} />
              )}
            </FormField>
          </div>
        </div>
      )}
    </div>
  );
}

export function PercentBar({ label, value, tone = 'bg-primary-500', note }: {
  label: string; value: string | number | null | undefined; tone?: string; note?: string;
}) {
  const n = value === null || value === undefined || value === '' ? null : Number(value);
  const width = n === null ? 0 : Math.max(0, Math.min(100, n));
  return (
    <div>
      <div className="flex justify-between text-xs">
        <span className="text-secondary-600">{label}</span>
        <span className="tabular-nums text-secondary-900">{pct(n)}</span>
      </div>
      <div className="mt-1 h-2 overflow-hidden rounded-full bg-secondary-100" role="progressbar" aria-label={label}
        aria-valuenow={Math.round(width)} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${width}%` }} />
      </div>
      {note && <p className="mt-0.5 text-[11px] text-secondary-500">{note}</p>}
    </div>
  );
}
