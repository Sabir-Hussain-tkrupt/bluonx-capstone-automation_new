import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { API_ENDPOINTS } from '@/constants/api';
import type {
  AccountingPeriod,
  CompanyCashItem,
  CompanyCashItemInput,
  Group,
  PeriodEntry,
  PortfolioCashFlow,
  ProjectCashFlow,
} from '../types';

export function useProjectCashFlow(projectId: string, group: Group) {
  return useQuery({
    queryKey: queryKeys.cashFlow.project(projectId, group),
    queryFn: async () =>
      (await api.get<ProjectCashFlow>(API_ENDPOINTS.PROJECT_CASH_FLOW(projectId), { params: { group } })).data,
    enabled: !!projectId,
  });
}

export function usePortfolioCashFlow(group: Group, start?: string, end?: string, entity?: string) {
  const params = { group, ...(start ? { start } : {}), ...(end ? { end } : {}), ...(entity ? { entity } : {}) };
  return useQuery({
    queryKey: queryKeys.cashFlow.portfolio(params),
    queryFn: async () => (await api.get<PortfolioCashFlow>(API_ENDPOINTS.CASH_FLOW, { params })).data,
  });
}

export function usePeriodDetail(month: string | null, projectId?: string) {
  return useQuery({
    queryKey: queryKeys.cashFlow.period(month ?? '', projectId),
    queryFn: async () =>
      (await api.get<PeriodEntry[]>(API_ENDPOINTS.CASH_FLOW_PERIOD, {
        params: { month, ...(projectId ? { project_id: projectId } : {}) },
      })).data,
    enabled: !!month,
  });
}

export function useAccountingPeriods() {
  return useQuery({
    queryKey: queryKeys.cashFlow.months(),
    queryFn: async () =>
      (await api.get<{ periods: AccountingPeriod[]; can_close: boolean }>(API_ENDPOINTS.ACCOUNTING_PERIODS)).data,
  });
}

export function useCompanyItems() {
  return useQuery({
    queryKey: queryKeys.cashFlow.items(),
    queryFn: async () => (await api.get<CompanyCashItem[]>(API_ENDPOINTS.COMPANY_CASH_ITEMS)).data,
  });
}

/** Any cash-flow write: refresh cash flow (and budgets, for line dates). */
export function useCashWrite() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ method, url, body }: { method: 'post' | 'put' | 'delete'; url: string; body?: unknown }) =>
      (method === 'delete' ? await api.delete(url) : await api[method](url, body)).data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.cashFlow.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.budgets.all });
    },
  });
}

export type { CompanyCashItemInput };

export async function downloadCashFlow(params: { format: 'csv' | 'xlsx'; group: Group; project_id?: string }) {
  const response = await api.get(API_ENDPOINTS.CASH_FLOW_EXPORT, { params, responseType: 'blob', timeout: 60_000 });
  const match = /filename="([^"]+)"/.exec(response.headers['content-disposition'] ?? '');
  const url = URL.createObjectURL(response.data as Blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = match?.[1] ?? `cash-flow.${params.format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
