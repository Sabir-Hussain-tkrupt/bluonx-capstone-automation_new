import type { StatusVariant } from '@/components/ui/types';
import type { InvoiceKind, ProgressSubmission, ReportStatus } from './types';

export const REPORT_STATUS: Record<ReportStatus, { label: string; variant: StatusVariant }> = {
  submitted: { label: 'Waiting for review', variant: 'warning' },
  agreed: { label: 'Agreed', variant: 'success' },
  adjusted: { label: 'Adjusted', variant: 'info' },
  rejected: { label: 'Rejected', variant: 'danger' },
  superseded: { label: 'Replaced', variant: 'neutral' },
};

export const INVOICE_KIND: Record<InvoiceKind, string> = {
  progress: 'Progress payment',
  final: 'Final payment',
  retainage_release: 'Retainage release',
};

export const PHOTO_ACCEPT = '.jpg,.jpeg,.png,.webp,.heic,.heif';
export const MAX_PHOTOS = 10;

export function pct(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? `${Number(n.toFixed(2))}%` : '—';
}

/** The same multipart body for the vendor page and staff entry. */
export function toFormData(input: ProgressSubmission): FormData {
  const form = new FormData();
  form.append('percent', input.percent.trim());
  if (input.note?.trim()) form.append('note', input.note.trim());
  if (input.milestone_id) form.append('milestone_id', input.milestone_id);
  if (input.payment) {
    form.append('payment', input.payment);
    if (input.invoice_number?.trim()) form.append('invoice_number', input.invoice_number.trim());
    if (input.invoice_date) form.append('invoice_date', input.invoice_date);
    if (input.invoice) form.append('invoice', input.invoice);
  }
  for (const photo of input.photos ?? []) form.append('photos', photo);
  return form;
}

/** Client-side checks; the server re-checks everything and works out the amounts. */
export function validateSubmission(input: ProgressSubmission, maxMb: number, minPercent?: string | null): string | null {
  const n = Number(input.percent.trim().replace('%', ''));
  if (input.percent.trim() === '' || !Number.isFinite(n) || n < 0 || n > 100) {
    return 'Enter the % complete, from 0 to 100.';
  }
  if (minPercent != null && n < Number(minPercent)) return `Progress cannot go below the ${pct(minPercent)} already agreed.`;
  if ((input.photos?.length ?? 0) > MAX_PHOTOS) return `Attach at most ${MAX_PHOTOS} photos.`;
  const files = [...(input.photos ?? []), ...(input.payment && input.invoice ? [input.invoice] : [])];
  if (files.some((f) => f.size > maxMb * 1024 * 1024)) return `Each file must be ${maxMb} MB or smaller.`;
  if (input.payment) {
    if (!input.invoice_number?.trim()) return 'Enter your invoice number.';
    if (!input.invoice) return 'Attach your invoice as a PDF.';
    if (!input.invoice.name.toLowerCase().endsWith('.pdf')) return 'The invoice must be a PDF.';
  }
  return null;
}
