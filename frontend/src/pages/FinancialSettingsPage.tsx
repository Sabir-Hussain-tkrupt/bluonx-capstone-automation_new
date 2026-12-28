import { ContingencySettingsCard } from '@/features/contingency/components/ContingencySettingsCard';

/**
 * Settings → Financial Settings. The organisation-wide financial settings that
 * used to sit under Budget Templates. Admin only, as before (route guard), and
 * the API keeps its own checks.
 */
export function FinancialSettingsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-secondary-900">Financial Settings</h1>
        <p className="mt-1 text-sm text-secondary-500">
          Contingency percentages, alert levels, approval limits, reminders and the finance email lists.
        </p>
      </div>
      <ContingencySettingsCard />
    </div>
  );
}
