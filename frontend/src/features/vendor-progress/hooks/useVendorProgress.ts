import axios from 'axios';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/queryKeys';
import { API_ENDPOINTS } from '@/constants/api';
import { toFormData } from '../constants';
import type {
  ContractProgress,
  PortalContext,
  PortalSubmitResult,
  ProgressReport,
  ProgressSubmission,
  ReportDetail,
  ReviewInput,
  TaskProgress,
} from '../types';

// ── Staff ───────────────────────────────────────────────────────────────────

export function useTaskProgress(taskId: string, enabled = true) {
  return useQuery({
    queryKey: queryKeys.vendorProgress.task(taskId),
    queryFn: async () => (await api.get<TaskProgress>(API_ENDPOINTS.TASK_CONTRACT_PROGRESS(taskId))).data,
    enabled: !!taskId && enabled,
  });
}

export function useProjectContractProgress(projectId: string) {
  return useQuery({
    queryKey: queryKeys.vendorProgress.project(projectId),
    queryFn: async () => (await api.get<ContractProgress[]>(API_ENDPOINTS.PROJECT_CONTRACT_PROGRESS(projectId))).data,
    enabled: !!projectId,
  });
}

export function useProgressReports(status?: string) {
  return useQuery({
    queryKey: queryKeys.vendorProgress.list(status ?? 'all'),
    queryFn: async () =>
      (await api.get<ProgressReport[]>(API_ENDPOINTS.VENDOR_PROGRESS, { params: status ? { status_: status } : {} }))
        .data,
  });
}

export function useProgressReport(reportId: string | null) {
  return useQuery({
    queryKey: queryKeys.vendorProgress.report(reportId ?? ''),
    queryFn: async () => (await api.get<ReportDetail>(API_ENDPOINTS.VENDOR_PROGRESS_REPORT(reportId!))).data,
    enabled: !!reportId,
  });
}

function useRefresh() {
  const queryClient = useQueryClient();
  return () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.vendorProgress.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.payments.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.owner.all });
  };
}

export function useRequestProgress() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async ({ contractId, note }: { contractId: string; note?: string }) =>
      (await api.post<{ sent: boolean; to: string; expires_at: string }>(
        API_ENDPOINTS.CONTRACT_PROGRESS_REQUEST(contractId), { note: note?.trim() || null })).data,
    onSuccess: refresh,
  });
}

export function useEnterProgress() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async ({ contractId, input }: { contractId: string; input: ProgressSubmission }) =>
      (await api.post<ProgressReport>(API_ENDPOINTS.CONTRACT_PROGRESS_ENTRY(contractId), toFormData(input), {
        headers: { 'Content-Type': 'multipart/form-data' }, timeout: 180_000,
      })).data,
    onSuccess: refresh,
  });
}

export function useReviewProgress() {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async ({ reportId, input }: { reportId: string; input: ReviewInput }) =>
      (await api.post<{ report: ProgressReport; payment: { id: string; status: string } | null }>(
        API_ENDPOINTS.VENDOR_PROGRESS_REVIEW(reportId), input)).data,
    onSuccess: refresh,
  });
}

// ── Vendor page (public: no sign-in, the emailed link is the key) ─────────────

const portal = axios.create({
  baseURL: `${import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8000'}/api/v1`,
  timeout: 180_000,
});

export class PortalError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function portalError(err: unknown): PortalError {
  if (axios.isAxiosError(err)) {
    const detail = err.response?.data?.detail;
    const status = err.response?.status ?? 0;
    if (typeof detail === 'string') return new PortalError(detail, status);
    if (status === 429) return new PortalError('Too many attempts. Please wait a minute and try again.', status);
    return new PortalError('Something went wrong. Please try again, or contact your project manager.', status);
  }
  return new PortalError('Something went wrong. Please try again.', 0);
}

export function usePortalContext(token: string) {
  return useQuery({
    queryKey: ['vendor-progress-portal', token],
    queryFn: async () => {
      try {
        return (await portal.get<PortalContext>(`/vendor-progress-portal/${encodeURIComponent(token)}`)).data;
      } catch (err) {
        throw portalError(err);
      }
    },
    retry: false,
    refetchOnWindowFocus: false,
  });
}

export async function submitPortal(token: string, input: ProgressSubmission): Promise<PortalSubmitResult> {
  try {
    return (await portal.post<PortalSubmitResult>(`/vendor-progress-portal/${encodeURIComponent(token)}`,
      toFormData(input), { headers: { 'Content-Type': 'multipart/form-data' } })).data;
  } catch (err) {
    throw portalError(err);
  }
}

export async function requestPortalLink(email: string, contractNumber: string): Promise<string> {
  try {
    return (await portal.post<{ message: string }>('/vendor-progress-portal/request-link',
      { email: email.trim(), contract_number: contractNumber.trim() })).data.message;
  } catch (err) {
    throw portalError(err);
  }
}
