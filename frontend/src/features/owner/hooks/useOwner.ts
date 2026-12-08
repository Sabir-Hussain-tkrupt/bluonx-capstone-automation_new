import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import { api, fromSupabaseError } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { API_ENDPOINTS } from '@/constants/api';
import type { Drilldown, PortfolioProject } from '../types';

/** One query, straight from the view under RLS (owners only), so it loads fast. */
export function useOwnerPortfolio() {
  return useQuery({
    queryKey: queryKeys.owner.portfolio(),
    queryFn: async () => {
      const { data, error } = await supabase.from('v_owner_portfolio').select('*');
      if (error) throw fromSupabaseError(error);
      return (data ?? []) as unknown as PortfolioProject[];
    },
    staleTime: 60_000,
  });
}

export function useOwnerDrilldown(projectId: string) {
  return useQuery({
    queryKey: queryKeys.owner.project(projectId),
    queryFn: async () => (await api.get<Drilldown>(API_ENDPOINTS.OWNER_PROJECT(projectId))).data,
    enabled: !!projectId,
  });
}

export function useOwnerRefresh() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => (await api.post<{ projects: number; failed: number }>(API_ENDPOINTS.OWNER_REFRESH)).data,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.owner.all }),
  });
}

export function useSendOwnerSummary() {
  return useMutation({
    mutationFn: async () =>
      (await api.post<{ recipients: number; sent: number }>(API_ENDPOINTS.OWNER_SEND_SUMMARY)).data,
  });
}

export async function downloadOwnerSummary(format: 'pdf' | 'xlsx', entity?: string) {
  const response = await api.get(API_ENDPOINTS.OWNER_SUMMARY, {
    params: { format, ...(entity ? { entity } : {}) },
    responseType: 'blob',
    timeout: 60_000,
  });
  const match = /filename="([^"]+)"/.exec(response.headers['content-disposition'] ?? '');
  const url = URL.createObjectURL(response.data as Blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = match?.[1] ?? `owner-summary.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
