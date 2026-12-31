import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { API_ENDPOINTS } from '@/constants/api';

export interface AuditEntry {
  entry_id: string;
  source: string;
  source_label: string;
  occurred_at: string;
  project_id: string | null;
  project_name: string | null;
  actor_user_id: string | null;
  actor_name: string | null;
  action: string;
  action_label: string;
  amount: string | null;
  detail: string | null;
}

export interface AuditFilters {
  project_id?: string;
  source?: string;
  q?: string;
  date_from?: string;
  date_to?: string;
}

function clean(filters: AuditFilters) {
  return Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
}

export function useAuditTrail(filters: AuditFilters, page: number, pageSize: number) {
  return useQuery({
    queryKey: ['financial-audit', clean(filters), page, pageSize],
    queryFn: async () =>
      (
        await api.get<{ items: AuditEntry[]; total: number; sources: Record<string, string> }>(
          API_ENDPOINTS.FINANCIAL_AUDIT,
          { params: { ...clean(filters), limit: pageSize, offset: (page - 1) * pageSize } },
        )
      ).data,
    placeholderData: keepPreviousData,
  });
}

export async function downloadAudit(format: 'xlsx' | 'csv', filters: AuditFilters) {
  const response = await api.get(API_ENDPOINTS.FINANCIAL_AUDIT_EXPORT, {
    params: { ...clean(filters), format },
    responseType: 'blob',
    timeout: 60_000,
  });
  const match = /filename="([^"]+)"/.exec(response.headers['content-disposition'] ?? '');
  const url = URL.createObjectURL(response.data as Blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = match?.[1] ?? `financial-audit.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
