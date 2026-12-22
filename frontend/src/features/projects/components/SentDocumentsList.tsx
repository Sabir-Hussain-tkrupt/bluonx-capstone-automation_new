import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast/useToast';
import { errorMessage } from '@/lib/api';
import { formatDateOnly } from '@/lib/format';
import { formatDateTime } from '@/features/contingency/components/shared';
import { useDocumentShareActions, useDocumentShares, type DocumentShare } from '@/features/projects/hooks/useDocumentShares';

const LINK_STATUS: Record<DocumentShare['status'], { label: string; variant: 'success' | 'neutral' | 'danger' }> = {
  active: { label: 'Link active', variant: 'success' },
  expired: { label: 'Expired', variant: 'neutral' },
  revoked: { label: 'Withdrawn', variant: 'danger' },
};

function emailLabel(s: DocumentShare): string {
  if (s.email_opened_at) return `Email opened ${formatDateTime(s.email_opened_at)}`;
  if (s.email_status === 'delivered') return 'Email delivered';
  if (s.email_status === 'bounced' || s.email_status === 'failed') return 'Email not delivered';
  return s.email_status ? `Email ${s.email_status}` : 'Email status unknown';
}

/** History of documents sent outside bidding: who, which files, link state, opens and downloads. */
export function SentDocumentsList({ projectId, canSend }: { projectId: string; canSend: boolean }) {
  const { toast } = useToast();
  const { data: shares = [], isLoading } = useDocumentShares(projectId);
  const { revoke, resend } = useDocumentShareActions(projectId);

  if (isLoading || shares.length === 0) return null;

  const onRevoke = (s: DocumentShare) =>
    revoke.mutate(s.id, {
      onSuccess: () => toast({ variant: 'success', message: `Link to ${s.recipient_email} withdrawn.` }),
      onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not withdraw the link.') }),
    });
  const onResend = (s: DocumentShare) =>
    resend.mutate(s.id, {
      onSuccess: () => toast({ variant: 'success', message: `New link sent to ${s.recipient_email}.` }),
      onError: (e) => toast({ variant: 'danger', message: errorMessage(e, 'Could not send a new link.') }),
    });

  return (
    <Card padding="md">
      <h3 className="mb-3 text-sm font-semibold text-secondary-900">Sent documents</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-secondary-200">
              <th className="px-3 py-2 font-medium text-secondary-500">Sent to</th>
              <th className="px-3 py-2 font-medium text-secondary-500">Files</th>
              <th className="px-3 py-2 font-medium text-secondary-500">Sent</th>
              <th className="px-3 py-2 font-medium text-secondary-500">Link</th>
              <th className="px-3 py-2 font-medium text-secondary-500">Activity</th>
              {canSend && <th className="px-3 py-2 text-right font-medium text-secondary-500">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-secondary-100">
            {shares.map((s) => (
              <tr key={s.id} className="align-top">
                <td className="px-3 py-2">
                  <div className="font-medium text-secondary-900">{s.vendor_name ?? s.recipient_name ?? s.recipient_email}</div>
                  {(s.vendor_name || s.recipient_name) && <div className="text-xs text-secondary-500">{s.recipient_email}</div>}
                </td>
                <td className="px-3 py-2 text-secondary-700">
                  {s.files.length ? s.files.map((f) => f.file_name).join(', ') : <span className="text-secondary-400">Deleted from the project</span>}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-secondary-700">
                  {formatDateOnly(s.created_at)}
                  {s.sent_by_name && <div className="text-xs text-secondary-500">by {s.sent_by_name}</div>}
                </td>
                <td className="whitespace-nowrap px-3 py-2">
                  <StatusBadge status={LINK_STATUS[s.status].label} variant={LINK_STATUS[s.status].variant} size="sm" />
                  {s.status === 'active' && <div className="mt-1 text-xs text-secondary-500">until {formatDateOnly(s.expires_at)}</div>}
                </td>
                <td className="px-3 py-2 text-xs text-secondary-600">
                  <div>{emailLabel(s)}</div>
                  <div>{s.first_opened_at ? `Link opened ${formatDateTime(s.last_opened_at)}` : 'Link not opened yet'}</div>
                  {s.download_count > 0 && <div>{s.download_count} download{s.download_count === 1 ? '' : 's'}</div>}
                </td>
                {canSend && (
                  <td className="whitespace-nowrap px-3 py-2 text-right">
                    <div className="flex justify-end gap-2">
                      {s.files.length > 0 && (
                        <Button size="sm" variant="outline" onClick={() => onResend(s)}
                          isLoading={resend.isPending && resend.variables === s.id}>
                          {s.status === 'active' ? 'Send again' : 'Send new link'}
                        </Button>
                      )}
                      {s.status === 'active' && (
                        <Button size="sm" variant="ghost" onClick={() => onRevoke(s)}
                          isLoading={revoke.isPending && revoke.variables === s.id}>
                          Withdraw
                        </Button>
                      )}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
