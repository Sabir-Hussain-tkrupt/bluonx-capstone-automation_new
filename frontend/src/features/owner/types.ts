/** Owner dashboard (Phase 9). Numbers arrive as strings from the view. */

export type HealthStatus = 'on_track' | 'watch' | 'at_risk' | 'on_hold' | 'not_baselined';
export type Entity = 'bluonx' | 'capstone';

export interface PortfolioProject {
  project_id: string;
  name: string;
  business_entity: Entity | null;
  project_status: string;
  budget_status: string;
  start_date: string | null;
  estimated_end_date: string | null;
  total_budget: string;
  spent: string;
  remaining: string;
  contingency_start: string | null;
  contingency_at_groundbreaking: string | null;
  contingency_now: string;
  contingency_left_pct: string | null;
  complete_dollars_pct: string | null;
  complete_physical_pct: string | null;
  work_left_pct: string | null;
  planned_total: string;
  forecast_total: string;
  top_ups: string;
  planned_start: string | null;
  planned_end: string | null;
  forecast_end: string | null;
  health_status: HealthStatus;
  active_checks: string[];
  open_alerts: number;
  computed_at: string | null;
}

export interface Drilldown {
  project: PortfolioProject;
  groups: { group: string; budget: string; committed: string; paid: string }[];
  contingency_trend: { at: string; balance: string; movement: string }[];
  alerts: { id: string; alert_type: string; severity: string; status: string; message: string | null; created_at: string }[];
}
