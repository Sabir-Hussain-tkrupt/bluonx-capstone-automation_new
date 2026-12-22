import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { API_ENDPOINTS } from '@/constants/api';
import type { LandCriticalDate, LandDateKind } from '../types';

/** v1.1 (Task 2.3): land contract critical dates. */
export function useLandDates(projectId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.budgets.landDates(projectId),
    queryFn: async () => (await api.get<LandCriticalDate[]>(API_ENDPOINTS.PROJECT_LAND_DATES(projectId))).data,
    enabled: !!projectId && enabled,
  });
}

export interface LandDateInput {
  kind?: LandDateKind;
  label?: string | null;
  due_date?: string;
  amount?: string | null;
  notes?: string | null;
  completed?: boolean;
}

export function useLandDateWrite(projectId: string) {
  const queryClient = useQueryClient();
  const onSuccess = () => queryClient.invalidateQueries({ queryKey: queryKeys.budgets.landDates(projectId) });
  const add = useMutation({
    mutationFn: async ({ lineId, body }: { lineId: string; body: LandDateInput }) =>
      (await api.post<LandCriticalDate>(API_ENDPOINTS.BUDGET_LINE_LAND_DATES(lineId), body)).data,
    onSuccess,
  });
  const update = useMutation({
    mutationFn: async ({ id, body }: { id: string; body: LandDateInput }) =>
      (await api.patch<LandCriticalDate>(API_ENDPOINTS.LAND_DATE(id), body)).data,
    onSuccess,
  });
  const remove = useMutation({
    mutationFn: async (id: string) => { await api.delete(API_ENDPOINTS.LAND_DATE(id)); },
    onSuccess,
  });
  return { add, update, remove };
}

export type LandPaymentKind = 'earnest_money' | 'extension_payment' | 'closing_funds' | 'closing_costs';

export interface LandPaymentInput {
  kind: LandPaymentKind;
  amount: string;
  payee: string | null;
  land_closing_id: string | null;
  note: string | null;
}

/** v1.1: a land payment goes to an internal first approver, then an executive. */
export function useRequestLandPayment(lineId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: LandPaymentInput) =>
      (await api.post(API_ENDPOINTS.BUDGET_LINE_LAND_DISBURSEMENTS(lineId), body)).data,
    onSuccess: () => {
      for (const key of [queryKeys.payments.all, queryKeys.budgets.all]) queryClient.invalidateQueries({ queryKey: key });
    },
  });
}
