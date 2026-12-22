import axios from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

/** Send project documents outside bidding (client request, Dec 2026). */

export interface DocumentShare {
  id: string;
  project_id: string;
  vendor_id: string | null;
  vendor_name: string | null;
  recipient_email: string;
  recipient_name: string | null;
  subject: string;
  message: string | null;
  expires_at: string;
  sent_by_name: string | null;
  created_at: string;
  first_opened_at: string | null;
  last_opened_at: string | null;
  download_count: number;
  revoked_at: string | null;
  status: 'active' | 'expired' | 'revoked';
  email_status: string | null;
  email_opened_at: string | null;
  files: { id: string; file_name: string }[];
}

export interface ShareInput {
  document_ids: string[];
  vendor_ids: string[];
  emails: string[];
  subject: string | null;
  message: string | null;
  expires_in_days: number;
}

export interface ShareResult {
  sent: string[];
  failed: string[];
  expires_at: string | null;
}

const key = (projectId: string) => ['document_shares', projectId] as const;

export interface RecipientContact {
  id: string;
  full_name: string | null;
  email: string;
  title: string | null;
  is_primary: boolean;
}

export interface RecipientVendor {
  id: string;
  company_name: string;
  city: string | null;
  state: string | null;
  trades: string[];
  contacts: RecipientContact[];
}

/** Every active vendor with contacts and trades; loaded once, filtered in the window. */
export function useShareRecipients() {
  return useQuery({
    queryKey: ['document_shares', 'recipients'],
    queryFn: async () => (await api.get<RecipientVendor[]>('/document-shares/recipients')).data,
    staleTime: 5 * 60 * 1000,
  });
}

export function useDocumentShares(projectId: string) {
  return useQuery({
    queryKey: key(projectId),
    queryFn: async () => (await api.get<DocumentShare[]>(`/projects/${projectId}/document-shares`)).data,
    enabled: !!projectId,
  });
}

export function useDocumentShareActions(projectId: string) {
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: key(projectId) });
  const send = useMutation({
    mutationFn: async (body: ShareInput) =>
      (await api.post<ShareResult>(`/projects/${projectId}/document-shares`, body)).data,
    onSuccess,
  });
  const revoke = useMutation({
    mutationFn: async (shareId: string) => { await api.post(`/document-shares/${shareId}/revoke`); },
    onSuccess,
  });
  const resend = useMutation({
    mutationFn: async (shareId: string) => (await api.post<ShareResult>(`/document-shares/${shareId}/resend`)).data,
    onSuccess,
  });
  return { send, revoke, resend };
}

// ─── Public link page (no login) ─────────────────────────────────────────

const publicApi = axios.create({
  baseURL: `${import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'}/api/v1`,
  timeout: 60_000,
});

export interface SharedDocuments {
  project_name: string | null;
  subject: string;
  message: string | null;
  sender_name: string | null;
  recipient_name: string | null;
  expires_at: string;
  files: { id: string; file_name: string; file_size: number | null; file_type: string | null }[];
}

export class SharedLinkError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function linkError(err: unknown): SharedLinkError {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    const status = err.response?.status ?? 0;
    if (typeof detail === 'string') return new SharedLinkError(detail, status);
    if (status === 429) return new SharedLinkError('Too many attempts. Please wait a minute and try again.', status);
  }
  return new SharedLinkError('Something went wrong. Please try again.', 0);
}

export function useSharedDocuments(token: string) {
  return useQuery({
    queryKey: ['shared_documents', token],
    queryFn: async () => {
      try {
        return (await publicApi.get<SharedDocuments>(`/shared-documents/${encodeURIComponent(token)}`)).data;
      } catch (err) {
        throw linkError(err);
      }
    },
    retry: false,
    refetchOnWindowFocus: false,
    enabled: !!token,
  });
}

export async function sharedFileUrl(token: string, documentId: string): Promise<string> {
  try {
    const { data } = await publicApi.get<{ url: string }>(
      `/shared-documents/${encodeURIComponent(token)}/files/${documentId}`,
    );
    return data.url;
  } catch (err) {
    throw linkError(err);
  }
}
