import { Card } from '@/components/ui/Card';

export interface StatCardProps {
  /** Small uppercase label rendered above the value. */
  label: string;
  /** Primary statistic. ReactNode so callers can pass numbers, strings, or skeleton elements. */
  value: React.ReactNode;
  /** Accent color for the left border. Maps to one of the project's semantic tokens. */
  accent?: 'primary' | 'success' | 'warning' | 'info';
  /** Optional small hint line rendered under the value (e.g. delta vs last week). */
  meta?: React.ReactNode;
}

const accentClass: Record<NonNullable<StatCardProps['accent']>, string> = {
  primary: 'border-l-4 border-l-primary-500',
  success: 'border-l-4 border-l-success-500',
  warning: 'border-l-4 border-l-warning-500',
  info: 'border-l-4 border-l-info-500',
};

/** Long values (e.g. "$345,678,234.00") step down a size so they stay inside the card. */
function valueSize(value: React.ReactNode): string {
  const length = typeof value === 'string' || typeof value === 'number' ? String(value).length : 0;
  if (length > 16) return 'text-lg';
  if (length > 13) return 'text-xl';
  if (length > 10) return 'text-2xl';
  return 'text-3xl';
}

export function StatCard({ label, value, accent = 'primary', meta }: StatCardProps) {
  return (
    <Card padding="md" className={`min-w-0 ${accentClass[accent]}`}>
      <p className="text-xs uppercase tracking-wider text-secondary-500">{label}</p>
      <p className={`mt-3 break-words font-semibold text-secondary-900 tabular-nums ${valueSize(value)}`}>{value}</p>
      {meta && <p className="mt-2 text-xs text-secondary-500">{meta}</p>}
    </Card>
  );
}
