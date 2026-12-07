import type { StatusVariant } from '@/components/ui/types';
import type { HealthStatus } from './types';

export const STATUS: Record<HealthStatus, { label: string; variant: StatusVariant; bar: string; order: number; help: string }> = {
  at_risk: { label: 'At risk', variant: 'danger', bar: 'bg-danger-500', order: 0, help: 'Using contingency faster than the work is done' },
  on_hold: { label: 'On hold', variant: 'neutral', bar: 'bg-secondary-400', order: 1, help: 'Project on hold' },
  watch: { label: 'Watch', variant: 'warning', bar: 'bg-warning-500', order: 2, help: 'Short of contingency, OK to proceed given' },
  on_track: { label: 'On track', variant: 'success', bar: 'bg-success-500', order: 3, help: 'Contingency keeps pace with the work' },
  not_baselined: { label: 'No baseline', variant: 'info', bar: 'bg-secondary-300', order: 4, help: 'Budget not baselined yet' },
};

export const ENTITY_TABS = [
  { id: 'bluonx', label: 'Blu OnX' },
  { id: 'capstone', label: 'Capstone' },
  { id: 'all', label: 'All projects' },
];

export const SORTS = [
  { value: 'status', label: 'Status (at risk first)' },
  { value: 'size', label: 'Size (largest budget)' },
  { value: 'contingency', label: 'Contingency left (lowest)' },
  { value: 'name', label: 'Name' },
];
