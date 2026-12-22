import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Download, FileText } from 'lucide-react';
import { Alert } from '@/components/ui/Alert';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatDateOnly } from '@/lib/format';
import { SharedLinkError, sharedFileUrl, useSharedDocuments } from '@/features/projects/hooks/useDocumentShares';

function size(n: number | null): string {
  if (!n) return '';
  return n >= 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}

/** Public page behind an emailed "Download the documents" link. No login. */
export function SharedDocumentsPage() {
  const { token = '' } = useParams<{ token: string }>();
  const query = useSharedDocuments(token);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (query.isLoading) return <div className="mx-auto max-w-2xl px-4 py-10"><Skeleton height="320px" /></div>;
  if (query.isError) {
    const gone = query.error instanceof SharedLinkError && query.error.status === 410;
    return (
      <div className="mx-auto max-w-xl px-4 py-12">
        <Alert variant={gone ? 'warning' : 'danger'} title={gone ? 'This link can no longer be used' : 'This link is not valid'}>
          {query.error.message}
        </Alert>
      </div>
    );
  }
  const ctx = query.data!;

  const download = async (id: string) => {
    setBusyId(id);
    setError(null);
    // Open the tab during the click (pop-up blockers allow that), then point it at the file.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    try {
      const url = await sharedFileUrl(token, id);
      if (tab) tab.location.href = url;
      else window.location.assign(url);
    } catch (e) {
      tab?.close();
      setError(e instanceof Error ? e.message : 'The file could not be downloaded.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4 px-4 py-10">
      <div>
        <h1 className="text-2xl font-bold text-secondary-900">{ctx.subject}</h1>
        <p className="mt-1 text-secondary-600">
          {ctx.project_name}{ctx.sender_name ? ` · sent by ${ctx.sender_name}` : ''}
        </p>
      </div>
      {ctx.message && (
        <Card padding="md"><p className="whitespace-pre-line text-sm text-secondary-700">{ctx.message}</p></Card>
      )}
      {error && <Alert variant="danger" title="Could not download">{error}</Alert>}
      <Card padding="md">
        {ctx.files.length === 0 ? (
          <p className="text-sm text-secondary-500">The files of this link were removed. Ask the sender for a new link.</p>
        ) : (
          <ul className="divide-y divide-secondary-100">
            {ctx.files.map((f) => (
              <li key={f.id} className="flex items-center justify-between gap-3 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <FileText className="h-5 w-5 shrink-0 text-secondary-400" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-secondary-900">{f.file_name}</p>
                    {f.file_size ? <p className="text-xs text-secondary-500">{size(f.file_size)}</p> : null}
                  </div>
                </div>
                <Button size="sm" variant="outline" leftIcon={<Download className="h-4 w-4" />}
                  isLoading={busyId === f.id} onClick={() => download(f.id)}>
                  Download
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <p className="text-center text-xs text-secondary-500">This link works until {formatDateOnly(ctx.expires_at)}.</p>
    </div>
  );
}
