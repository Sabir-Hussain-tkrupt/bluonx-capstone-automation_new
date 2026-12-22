/** Cash flow (Phase 8). Money arrives as strings. */

export type Group = 'month' | 'quarter' | 'year';

export interface CashPeriod {
  period: string;
  label: string;
  closed: boolean;
  out: { land: string; vertical_construction: string; overhead: string };
  in: { deposits?: string; closings?: string; reimbursements?: string; land?: string };
  total_out: string;
  total_in: string;
  net: string;
}

export interface CashLine {
  key: string;
  name: string;
  line_type: string | null;
  bucket: string;
  periods: Record<string, string>;
  total: string;
}

export interface DateProposal {
  id: string;
  budget_line_id: string;
  line_name: string | null;
  current_end_date: string | null;
  proposed_end_date: string;
  reason: string | null;
  created_at: string;
}

export interface ProjectCashFlow {
  group: Group;
  periods: CashPeriod[];
  lines: CashLine[];
  unscheduled: { line_id: string; name: string; amount: string }[];
  proposals: DateProposal[];
  permissions: { decide_dates: boolean };
}

export interface PortfolioCashFlow {
  group: Group;
  periods: CashPeriod[];
  projects: { project_id: string | null; name: string; out: string; in: string; net: string }[];
}

export interface PeriodEntry {
  project_name: string;
  line_name: string | null;
  note: string | null;
  direction: 'in' | 'out';
  bucket: string;
  amount: string;
  kind: string;
  closed: boolean;
}

export interface AccountingPeriod {
  id: string;
  period_month: string;
  status: 'open' | 'closed';
  closed_at: string | null;
  notes: string | null;
}

export interface CompanyCashItem {
  id: string;
  item_type: 'overhead' | 'deposit' | 'closing' | 'vertical_construction' | 'reimbursement' | 'other';
  direction: 'in' | 'out';
  cash_bucket: 'land' | 'vertical_construction' | 'overhead' | 'deposits' | 'closings' | 'reimbursements';
  business_entity: 'bluonx' | 'capstone' | null;
  project_id: string | null;
  project_name: string | null;
  description: string;
  period_month: string;
  amount: string;
  source: 'manual' | 'csv_import';
}

export type CompanyCashItemInput = Omit<CompanyCashItem, 'id' | 'project_name' | 'source'>;
