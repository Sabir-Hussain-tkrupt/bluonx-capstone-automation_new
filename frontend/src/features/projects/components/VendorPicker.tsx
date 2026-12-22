import { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { TextInput } from '@/components/ui/TextInput';
import { Skeleton } from '@/components/ui/Skeleton';
import { useShareRecipients, type RecipientVendor } from '@/features/projects/hooks/useDocumentShares';

interface VendorPickerProps {
  selected: string[];
  onChange: (vendorIds: string[]) => void;
}

function matches(v: RecipientVendor, q: string): boolean {
  if (!q) return true;
  const hay = [v.company_name, v.city, v.state, ...v.trades].filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).every((word) => hay.includes(word));
}

/**
 * Pick the vendors who get the documents. All active vendors are listed (no
 * typing needed, no cap); the search filters by company, city or trade. One
 * line per company: name, location and trades, so same-named companies can be
 * told apart. The email goes to the company's primary contact.
 */
export function VendorPicker({ selected, onChange }: VendorPickerProps) {
  const { data: vendors = [], isLoading, isError } = useShareRecipients();
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const shown = useMemo(() => vendors.filter((v) => matches(v, q)), [vendors, q]);
  const names = useMemo(() => new Map(vendors.map((v) => [v.id, v.company_name])), [vendors]);

  const toggle = (id: string) => onChange(selected.includes(id) ? selected.filter((s) => s !== id) : [...selected, id]);

  return (
    <div className="space-y-2">
      <TextInput value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search vendors"
        placeholder="Search by company, city or trade" />

      {selected.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {selected.map((id) => (
            <span key={id} className="inline-flex items-center gap-1 rounded-full bg-primary-50 px-3 py-1 text-sm text-primary-700">
              {names.get(id) ?? 'Vendor'}
              <button type="button" aria-label={`Remove ${names.get(id) ?? 'vendor'}`} onClick={() => toggle(id)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="max-h-72 overflow-y-auto rounded-lg border border-secondary-200">
        {isLoading && <div className="p-3"><Skeleton height="120px" /></div>}
        {isError && <p className="p-3 text-sm text-danger-600">The vendor list could not be loaded.</p>}
        {!isLoading && !isError && shown.length === 0 && (
          <p className="p-3 text-sm text-secondary-500">{vendors.length ? 'No vendor matches the search.' : 'No active vendors yet.'}</p>
        )}
        <ul className="divide-y divide-secondary-100">
          {shown.map((v) => {
            const noEmail = v.contacts.length === 0;
            return (
              <li key={v.id}>
                <label
                  className={`flex items-baseline gap-2 px-3 py-2 ${noEmail ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-secondary-50'}`}
                  title={noEmail ? 'This vendor has no contact with an email. Add one on the vendor page.' : undefined}
                >
                  <input type="checkbox" className="h-4 w-4 shrink-0 self-center rounded border-secondary-300 text-primary-600"
                    checked={selected.includes(v.id)} disabled={noEmail} onChange={() => toggle(v.id)} />
                  <span className="text-sm font-medium text-secondary-900">{v.company_name}</span>
                  {(v.city || v.state) && (
                    <span className="text-xs text-secondary-500">{[v.city, v.state].filter(Boolean).join(', ')}</span>
                  )}
                  {v.trades.length > 0 && <span className="text-xs text-secondary-500">· {v.trades.join(', ')}</span>}
                </label>
              </li>
            );
          })}
        </ul>
      </div>
      {!isLoading && vendors.length > 0 && (
        <p className="text-xs text-secondary-500">Showing {shown.length} of {vendors.length} active vendors.</p>
      )}
    </div>
  );
}
