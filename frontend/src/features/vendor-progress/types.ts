/** Vendor progress % and invoice requests (Phase B). Money and % arrive as strings. */

export type ReportStatus = 'submitted' | 'agreed' | 'adjusted' | 'rejected' | 'superseded';
export type InvoiceKind = 'progress' | 'final' | 'retainage_release';
export type PaymentRequestKind = 'progress' | 'retainage_release';

export interface ContractProgress {
  contract_id: string;
  contract_number: string;
  contract_status: string;
  billing_method: 'progress' | 'on_completion';
  retainage_percent: string | null;
  payment_terms_days: number | null;
  project_id: string;
  project_name: string;
  task_id: string;
  task_name: string;
  vendor_id: string;
  vendor_name: string;
  budget_line_id: string | null;
  contract_value: string;
  billed_to_date: string;
  pending_invoice: string;
  left_to_bill: string;
  retainage_held: string;
  retainage_released: string;
  agreed_percent: string | null;
  billed_percent: string | null;
  latest_reported_percent: string | null;
  latest_reported_at: string | null;
  latest_status: ReportStatus | null;
  agreed_at: string | null;
  open_report_id: string | null;
  open_invoice_id: string | null;
  milestones_total: number;
  milestones_completed: number;
}

export interface ProgressReport {
  id: string;
  contract_id: string;
  contract_number: string;
  project_id: string;
  project_name: string;
  task_id: string;
  task_name: string;
  vendor_id: string;
  vendor_name: string;
  milestone_id: string | null;
  milestone_name: string | null;
  source: 'vendor' | 'staff';
  vendor_contact_name: string | null;
  entered_by_name: string | null;
  reported_percent: string;
  note: string | null;
  status: ReportStatus;
  agreed_percent: string | null;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  created_at: string;
  photo_count: number;
  invoice_id: string | null;
  invoice_kind: InvoiceKind | null;
  invoice_number: string | null;
  invoice_date: string | null;
  claimed_percent: string | null;
  gross_amount: string | null;
  retainage_amount: string | null;
  net_amount: string | null;
  invoice_status: string | null;
  invoice_file_name: string | null;
  payment_approval_id: string | null;
  payment_status: string | null;
}

export interface TaskProgress {
  contract: ContractProgress | null;
  reports: ProgressReport[];
  permissions: { review: boolean; enter: boolean };
}

export interface ReportDetail {
  report: ProgressReport;
  contract: ContractProgress;
  photos: { id: string; file_name: string; content_type: string | null; url: string }[];
  invoice: { file_name: string; url: string } | null;
  permissions: { review: boolean };
}

export interface ReviewInput {
  decision: 'agree' | 'adjust' | 'reject';
  percent?: string;
  note?: string;
}

export interface ProgressSubmission {
  percent: string;
  note?: string;
  milestone_id?: string;
  payment?: PaymentRequestKind | '';
  invoice_number?: string;
  invoice_date?: string;
  invoice?: File | null;
  photos?: File[];
}

/** What the vendor page receives. */
export interface PortalContext {
  contract: Pick<
    ContractProgress,
    | 'contract_number' | 'project_name' | 'task_name' | 'vendor_name' | 'billing_method' | 'retainage_percent'
    | 'contract_value' | 'billed_to_date' | 'billed_percent' | 'left_to_bill' | 'pending_invoice'
    | 'retainage_held' | 'agreed_percent' | 'latest_reported_percent'
  >;
  contact_name: string | null;
  request_note: string | null;
  expires_at: string;
  milestones: { id: string; name: string; status: string; start_date: string; end_date: string }[];
  history: Pick<
    ProgressReport,
    | 'id' | 'created_at' | 'reported_percent' | 'status' | 'agreed_percent' | 'review_note' | 'invoice_number'
    | 'invoice_kind' | 'net_amount' | 'invoice_status' | 'payment_status'
  >[];
  can_request_payment: boolean;
  can_release_retainage: boolean;
  waiting_review: boolean;
  max_file_mb: number;
}

export interface PortalSubmitResult {
  reported_percent: string;
  invoice_number: string | null;
  invoice_kind: InvoiceKind | null;
  gross_amount: string | null;
  retainage_amount: string | null;
  net_amount: string | null;
}
