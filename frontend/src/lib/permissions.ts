import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { API_ENDPOINTS } from '@/constants/api';
import { useAuth } from '@/contexts/AuthContext';

/** Phase 10 · Task 10.1 — what the signed-in person may do (backend/app/core/permissions.py). */
export interface MyPermissions {
  roles: string[];
  is_employee: boolean;
  can: Record<string, boolean>;
  labels: Record<string, string>;
}

export function usePermissions() {
  const { profile } = useAuth();
  return useQuery({
    queryKey: ['permissions', 'me', profile?.id],
    queryFn: async () => (await api.get<MyPermissions>(API_ENDPOINTS.MY_PERMISSIONS)).data,
    enabled: Boolean(profile),
    staleTime: 5 * 60_000,
  });
}

/** `const canAudit = useCan('audit.view')`. Hides buttons only: the backend re-checks. */
export function useCan(action: string): boolean {
  return usePermissions().data?.can[action] ?? false;
}
