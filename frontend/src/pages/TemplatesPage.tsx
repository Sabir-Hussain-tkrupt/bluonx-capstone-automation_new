import { LayoutTemplate, ListChecks, ListOrdered } from 'lucide-react';
import { SettingsCard } from '@/components/ui/SettingsCard';
import { ROUTES } from '@/constants/routes';
import { useAuth } from '@/contexts/AuthContext';

/**
 * Templates hub: one place for bid, task and budget templates. Who can open
 * each page is unchanged (budget templates stay admin only, here and on its route).
 */
export function TemplatesPage() {
  const { profile } = useAuth();
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-secondary-900">Templates</h1>
        <p className="mt-1 text-sm text-secondary-500">
          Standard bid packages, task lists and budget layouts that new work starts from.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <SettingsCard
          to={ROUTES.BID_TEMPLATES}
          title="Bid Templates"
          description="Reusable scopes of work and bid forms for sending bid packages to vendors."
          icon={<LayoutTemplate className="h-5 w-5" aria-hidden="true" />}
        />
        <SettingsCard
          to={ROUTES.TASK_TEMPLATES}
          title="Task Templates"
          description="Standard task lists, with trades and activity codes, added to new projects."
          icon={<ListChecks className="h-5 w-5" aria-hidden="true" />}
        />
        {profile?.role === 'admin' && (
          <SettingsCard
            to={ROUTES.BUDGET_TEMPLATES}
            title="Budget Templates"
            description="The standard budget layout every new project budget starts from."
            icon={<ListOrdered className="h-5 w-5" aria-hidden="true" />}
          />
        )}
      </div>
    </div>
  );
}
