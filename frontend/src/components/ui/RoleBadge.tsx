import { cn } from '@/utils/cn';
import { ROLE_LABELS } from '@/lib/roles';
import type { AppRole } from '@/types/auth.types';

/** One colour per role, so each is easy to tell apart at a glance. */
const ROLE_STYLES: Record<string, string> = {
  admin: 'bg-slate-100 text-slate-700',
  project_manager: 'bg-blue-100 text-blue-700',
  field_manager: 'bg-amber-100 text-amber-800',
  executive: 'bg-purple-100 text-purple-700',
  finance: 'bg-emerald-100 text-emerald-700',
  external: 'bg-orange-100 text-orange-700',
};

export function RoleBadge({ role, label }: { role: string; label?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium',
        ROLE_STYLES[role] ?? 'bg-secondary-100 text-secondary-700',
      )}
    >
      {label ?? ROLE_LABELS[role as AppRole] ?? role}
    </span>
  );
}
