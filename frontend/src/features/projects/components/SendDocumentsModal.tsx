import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { TextInput } from '@/components/ui/TextInput';
import { Select } from '@/components/ui/Select';
import { FormField } from '@/components/ui/FormField';
import { Alert } from '@/components/ui/Alert';
import { Checkbox } from '@/components/ui/Checkbox';
import { FileUpload } from '@/components/ui/FileUpload';
import type { DocumentItem } from '@/components/ui/DocumentList';
import { useToast } from '@/components/ui/Toast/useToast';
import { errorMessage } from '@/lib/api';
import { useUploadProjectDocument } from '@/features/projects/hooks/useProjectDocuments';
import { useDocumentShareActions } from '@/features/projects/hooks/useDocumentShares';
import { VendorPicker } from './VendorPicker';
import { PROJECT_DOCUMENT_ACCEPT, PROJECT_DOCUMENT_HINT, PROJECT_DOCUMENT_MAX_MB } from '@/constants/uploads';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EXPIRY_OPTIONS = [
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: '30', label: '30 days' },
  { value: '60', label: '60 days' },
  { value: '90', label: '90 days' },
];

interface SendDocumentsModalProps {
  projectId: string;
  projectName: string;
  documents: DocumentItem[];
  onClose: () => void;
}

/**
 * Send project documents (plans, drawings, specs) to vendors in the system or
 * to any email address, without a bid package. Each recipient gets their own
 * private download link that needs no login and expires (default 30 days).
 */
export function SendDocumentsModal({ projectId, projectName, documents, onClose }: SendDocumentsModalProps) {
  const { toast } = useToast();
  const { send } = useDocumentShareActions(projectId);
  const upload = useUploadProjectDocument();

  const [docIds, setDocIds] = useState<string[]>([]);
  const [vendorIds, setVendorIds] = useState<string[]>([]);
  const [emailText, setEmailText] = useState('');
  const [subject, setSubject] = useState(`Documents for ${projectName}`);
  const [message, setMessage] = useState('');
  const [days, setDays] = useState('30');
  const [fileError, setFileError] = useState('');
  const [error, setError] = useState<string | null>(null);

  const emails = emailText.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean);
  const badEmails = emails.filter((e) => !EMAIL_RE.test(e));

  const toggleDoc = (id: string) =>
    setDocIds((ids) => (ids.includes(id) ? ids.filter((d) => d !== id) : [...ids, id]));

  const uploadNew = (files: File[]) => {
    const file = files[0];
    if (!file) return;
    const formData = new FormData();
    formData.append('file', file);
    upload.mutate(
      { projectId, formData },
      {
        onSuccess: (doc: { id?: string }) => {
          if (doc?.id) setDocIds((ids) => [...ids, doc.id!]);
          toast({ variant: 'success', message: `${file.name} added to the project and selected.` });
        },
        onError: (e) => setFileError(errorMessage(e, 'Could not upload the file.')),
      },
    );
  };

  const submit = () => {
    if (docIds.length === 0) return setError('Choose at least one document.');
    if (vendorIds.length === 0 && emails.length === 0) return setError('Tick a vendor or enter an email address.');
    if (badEmails.length) return setError(`Check these email addresses: ${badEmails.join(', ')}`);
    setError(null);
    send.mutate(
      {
        document_ids: docIds, vendor_ids: vendorIds, emails,
        subject: subject.trim() || null, message: message.trim() || null, expires_in_days: Number(days),
      },
      {
        onSuccess: (res) => {
          if (res.failed.length) {
            toast({ variant: 'warning', message: `Sent to ${res.sent.length}. Could not email: ${res.failed.join(', ')}.` });
          } else {
            toast({ variant: 'success', message: `Documents sent to ${res.sent.length} recipient${res.sent.length === 1 ? '' : 's'}.` });
          }
          onClose();
        },
        onError: (e) => setError(errorMessage(e, 'Could not send the documents.')),
      },
    );
  };

  const busy = send.isPending || upload.isPending;

  return (
    <Modal isOpen onClose={() => !busy && onClose()} title="Send documents" size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button onClick={submit} isLoading={send.isPending} disabled={upload.isPending}>Send</Button>
        </>
      }>
      <div className="space-y-5">
        <p className="text-sm text-secondary-600">
          Each recipient gets an email with a private download link. No login and no bid package are needed.
        </p>
        {error && <Alert variant="danger" title="Could not send">{error}</Alert>}

        <section>
          <h4 className="mb-2 text-sm font-semibold text-secondary-900">Documents ({docIds.length} selected)</h4>
          <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-secondary-200 p-3">
            {documents.length === 0 && <p className="text-sm text-secondary-500">No documents on this project yet. Upload one below.</p>}
            {documents.map((d) => (
              <Checkbox key={d.id} label={d.file_name} checked={docIds.includes(d.id)} onChange={() => toggleDoc(d.id)} />
            ))}
          </div>
          <div className="mt-3">
            <FileUpload
              accept={PROJECT_DOCUMENT_ACCEPT}
              maxSizeMB={PROJECT_DOCUMENT_MAX_MB}
              onFilesSelected={uploadNew}
              onError={setFileError}
              error={fileError}
              uploading={upload.isPending}
              hint={`Add a new file: it is saved to the project's documents and selected. ${PROJECT_DOCUMENT_HINT}`}
            />
          </div>
        </section>

        <section className="space-y-3">
          <h4 className="text-sm font-semibold text-secondary-900">Recipients</h4>
          <FormField label="Vendors in the system" hint="Sent to each vendor's primary contact.">
            <VendorPicker selected={vendorIds} onChange={setVendorIds} />
          </FormField>
          <FormField label="Other email addresses" htmlFor="sd-emails"
            hint="Anyone not set up as a vendor. Separate several with commas."
            error={badEmails.length ? `Not a valid email: ${badEmails.join(', ')}` : undefined}>
            <TextInput id="sd-emails" value={emailText} placeholder="name@company.com"
              onChange={(e) => setEmailText(e.target.value)} />
          </FormField>
        </section>

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <FormField label="Subject" htmlFor="sd-subject" className="sm:col-span-2">
            <TextInput id="sd-subject" value={subject} maxLength={255} onChange={(e) => setSubject(e.target.value)} />
          </FormField>
          <FormField label="Link works for" htmlFor="sd-days">
            <Select id="sd-days" value={days} onChange={(e) => setDays(e.target.value)} options={EXPIRY_OPTIONS} />
          </FormField>
          <FormField label="Message" htmlFor="sd-message" className="sm:col-span-3">
            <textarea id="sd-message" rows={3} maxLength={4000} value={message} onChange={(e) => setMessage(e.target.value)}
              placeholder="e.g. Plans for the SWPPP maintenance program."
              className="w-full rounded-lg border border-secondary-300 bg-white px-3 py-2 text-sm placeholder:text-secondary-400 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-500/20" />
          </FormField>
        </section>
      </div>
    </Modal>
  );
}
