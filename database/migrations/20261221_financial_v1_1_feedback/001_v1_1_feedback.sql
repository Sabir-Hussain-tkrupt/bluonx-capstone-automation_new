-- ============================================================================
-- BluOnX Financial Automation — Plan v1.1 client feedback (Phases 1-9)
-- 001  SCHEMA CHANGE SCRIPT
-- ============================================================================
-- Version:  4.12.0
-- Date:     December 21, 2026
-- Requires: Phases 1-9 and Phase B (last: 20261208_financial_phaseB_vendor_progress)
-- Engine:   PostgreSQL 15+ (Supabase)
-- ============================================================================
--
-- WHAT THIS SCRIPT DOES (feedback item → change)
--   3.1  Every payment needs a second internal approver: work confirmation never
--        approves a payment on its own (fn_payment_approval_step).
--   3.2  Land disbursements (earnest money, extensions, closing funds, closing
--        costs) go through payment approvals: two internal approvals, the
--        second always an executive (fn_request_land_disbursement). Land
--        closings record the actual closing cost and the settlement statement.
--   3.3  On hold blocks only new bid packages, awards and variances. Payments,
--        approvals already in progress and finance hand-offs carry on.
--   3.4  Marking bidding complete records contingency at groundbreaking; an
--        executive top-up approved after groundbreaking raises that base.
--        Alert tolerance and dashboard thresholds are settings.
--   3.5  A rejected variance returns its full amount to contingency (ledger
--        row) and is final, like a cancel.
--   3.6  A variance from an over-allowance invoice is created by the person who
--        uploaded the invoice, so that person can never approve it.
--   3.7  Cash flow follows the contract's billing method and retainage.
--   3.10 Bidding-checkpoint escalation recipients in financial settings; the
--        owner summary setting no longer names people.
--   4.5  Land critical dates (due diligence end, earnest money non-refundable,
--        extension deadlines, closings) with reminders.
--   4.7  Property tax sold portion can be entered in acres.
--   4.8  Reimbursements / credits (impact fee credits, TIF / CID / NID) as a
--        company cash-in item.
--
-- HOW FUNCTIONS ARE CHANGED
--   Small edits to existing functions are made on their live definition
--   (pg_get_functiondef + replace), so nothing else in them changes. Each edit
--   is checked: it stops with an error if the expected text is not there, and
--   does nothing if the edit is already in place (safe to run again).
--
-- SAFETY: additive / idempotent, one transaction. No existing rows are changed
-- except the owner-summary setting description and the version marker.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- Helper: edit one function's live definition (removed at the end).
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pg_temp.v11_patch(p_fn TEXT, p_old TEXT, p_new TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
  r   RECORD;
  d   TEXT;
  hit BOOLEAN := FALSE;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname || '.' || p.proname = p_fn
  LOOP
    d := pg_get_functiondef(r.oid);
    IF position(p_old IN d) > 0 THEN
      EXECUTE replace(d, p_old, p_new);
      hit := TRUE;
    ELSIF position(p_new IN d) > 0 THEN
      hit := TRUE;  -- already applied
    END IF;
  END LOOP;
  IF NOT hit THEN
    RAISE EXCEPTION 'v1.1 migration: % does not contain the expected text. Was an earlier migration skipped?', p_fn;
  END IF;
END;
$$;


-- ============================================================================
-- SECTION A: SETTINGS (3.4, 3.10, 4.5)
-- ============================================================================
INSERT INTO public.financial_settings (setting_key, value, description) VALUES
  ('alert_tolerance_points', '5'::jsonb,
   'Contingency health alert (Task 5.2): raised only when contingency left % is below work left % by MORE than this many points.'),
  ('status_watch_points', '0'::jsonb,
   'Owner dashboard (Task 9.2): Watch when contingency left % is below work left % by more than this many points.'),
  ('status_at_risk_points', '5'::jsonb,
   'Owner dashboard (Task 9.2): At risk when contingency left % is below work left % by more than this many points (or below the long-tail reserve, near zero, negative).'),
  ('checkpoint_escalation_emails', '[]'::jsonb,
   'Bidding checkpoint far below target (Task 3.4): who is emailed. Empty = every executive, plus the finance emails.'),
  ('land_reminder_days', '[30, 7, 1]'::jsonb,
   'Land critical dates (Task 2.3): days before each date that the project manager and the land team are reminded.')
ON CONFLICT (setting_key) DO NOTHING;

UPDATE public.financial_settings
   SET description = 'Who gets the weekly owner summary email (Task 9.6). Edited by admins on the settings screen.'
 WHERE setting_key = 'owner_summary_emails';


-- ============================================================================
-- SECTION B: LAND (3.2, 4.5)
-- ============================================================================
ALTER TABLE public.land_closings ADD COLUMN IF NOT EXISTS actual_closing_cost       DECIMAL(15,2);
ALTER TABLE public.land_closings ADD COLUMN IF NOT EXISTS settlement_reference      VARCHAR(255);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_land_closings_actual_cost') THEN
    ALTER TABLE public.land_closings ADD CONSTRAINT chk_land_closings_actual_cost
      CHECK (actual_closing_cost IS NULL OR actual_closing_cost >= 0);
  END IF;
END $$;
COMMENT ON COLUMN public.land_closings.actual_closing_cost  IS 'Actual closing costs from the settlement statement (Task 1.2 / 2.3).';
COMMENT ON COLUMN public.land_closings.settlement_reference IS 'Settlement statement reference (file / escrow number).';

CREATE TABLE IF NOT EXISTS public.land_critical_dates (
  id               UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       UUID          NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  budget_line_id   UUID          NOT NULL REFERENCES public.budget_lines(id) ON DELETE RESTRICT,
  kind             VARCHAR(30)   NOT NULL CHECK (kind IN ('due_diligence_end', 'earnest_money_nonrefundable',
                                                           'extension_deadline', 'closing', 'other')),
  label            VARCHAR(255),
  due_date         DATE          NOT NULL,
  amount           DECIMAL(15,2) CHECK (amount IS NULL OR amount >= 0),
  notes            TEXT,
  completed_at     TIMESTAMPTZ,
  completed_by     UUID          REFERENCES public.users(id) ON DELETE SET NULL,
  last_reminder_days INTEGER,
  last_reminded_at TIMESTAMPTZ,
  created_by       UUID          REFERENCES public.users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  deleted_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_land_critical_dates_due
  ON public.land_critical_dates (due_date) WHERE deleted_at IS NULL AND completed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_land_critical_dates_line ON public.land_critical_dates (budget_line_id);
COMMENT ON TABLE public.land_critical_dates IS
  'Land contract critical dates (Task 2.3 / feedback 4.5): due diligence end, earnest money non-refundable, extension deadlines, closings. Reminders go to the project manager and the land team before each date.';

DROP TRIGGER IF EXISTS trg_land_critical_dates_updated_at ON public.land_critical_dates;
CREATE TRIGGER trg_land_critical_dates_updated_at BEFORE UPDATE ON public.land_critical_dates
  FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();

ALTER TABLE public.land_critical_dates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.land_critical_dates FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.land_critical_dates FROM authenticated;
GRANT SELECT ON TABLE public.land_critical_dates TO authenticated;
GRANT ALL ON TABLE public.land_critical_dates TO service_role;
DROP POLICY IF EXISTS land_critical_dates_select_authenticated ON public.land_critical_dates;
CREATE POLICY land_critical_dates_select_authenticated ON public.land_critical_dates
  FOR SELECT TO authenticated USING ((SELECT private.is_active_user()));

-- Land disbursements on payment approvals.
ALTER TABLE public.payment_approvals ADD COLUMN IF NOT EXISTS land_disbursement_type VARCHAR(30);
ALTER TABLE public.payment_approvals ADD COLUMN IF NOT EXISTS payee_name             VARCHAR(255);
ALTER TABLE public.payment_approvals ADD COLUMN IF NOT EXISTS land_closing_id        UUID REFERENCES public.land_closings(id) ON DELETE RESTRICT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_payment_approvals_land_type') THEN
    ALTER TABLE public.payment_approvals ADD CONSTRAINT chk_payment_approvals_land_type
      CHECK (land_disbursement_type IS NULL OR land_disbursement_type IN
             ('earnest_money', 'extension_payment', 'closing_funds', 'closing_costs'));
  END IF;
END $$;
COMMENT ON COLUMN public.payment_approvals.land_disbursement_type IS
  'Set for a land disbursement (Task 2.3 / 6.1): two internal approvals, the second always an executive.';


-- ============================================================================
-- SECTION C: PROPERTY TAX SOLD PORTION IN ACRES (4.7)
-- ============================================================================
ALTER TABLE public.property_taxes ADD COLUMN IF NOT EXISTS parcel_acres DECIMAL(12,4);
ALTER TABLE public.property_taxes ADD COLUMN IF NOT EXISTS sold_acres   DECIMAL(12,4);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_property_taxes_acres') THEN
    ALTER TABLE public.property_taxes ADD CONSTRAINT chk_property_taxes_acres
      CHECK ((parcel_acres IS NULL OR parcel_acres > 0) AND (sold_acres IS NULL OR sold_acres >= 0)
             AND (parcel_acres IS NULL OR sold_acres IS NULL OR sold_acres <= parcel_acres));
  END IF;
END $$;
COMMENT ON COLUMN public.property_taxes.sold_acres IS 'Acres already sold of parcel_acres. When both are set, sold_portion_percent is worked out from them.';


-- ============================================================================
-- SECTION D: REIMBURSEMENTS AS CASH IN (4.8)
-- ============================================================================
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conrelid::regclass::text AS tbl, conname FROM pg_constraint
     WHERE conrelid IN ('public.company_cash_items'::regclass, 'public.cash_flow_entries'::regclass)
       AND contype = 'c'
       AND (pg_get_constraintdef(oid) ILIKE '%cash_bucket%' OR pg_get_constraintdef(oid) ILIKE '%item_type%')
       AND conname NOT IN ('chk_cci_item_type_v11', 'chk_cci_bucket_v11', 'chk_cfe_bucket_v11')
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', r.tbl, r.conname);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cci_item_type_v11') THEN
    ALTER TABLE public.company_cash_items ADD CONSTRAINT chk_cci_item_type_v11
      CHECK (item_type IN ('overhead', 'deposit', 'closing', 'vertical_construction', 'reimbursement', 'other'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cci_bucket_v11') THEN
    ALTER TABLE public.company_cash_items ADD CONSTRAINT chk_cci_bucket_v11
      CHECK (cash_bucket IN ('land', 'vertical_construction', 'overhead', 'deposits', 'closings', 'reimbursements'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cfe_bucket_v11') THEN
    ALTER TABLE public.cash_flow_entries ADD CONSTRAINT chk_cfe_bucket_v11
      CHECK (cash_bucket IN ('land', 'vertical_construction', 'overhead', 'deposits', 'closings', 'reimbursements'));
  END IF;
END $$;


-- ============================================================================
-- SECTION E: EMAIL TYPE (4.5)
-- ============================================================================
DO $$
DECLARE
  v_def  TEXT;
  v_list TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint WHERE conname = 'chk_email_log_email_type';
  IF v_def IS NOT NULL AND v_def NOT LIKE '%land_critical_date_reminder%' THEN
    SELECT string_agg(quote_literal(x), ', ' ORDER BY x) INTO v_list FROM (
      SELECT DISTINCT unnest(regexp_matches(v_def, '''([a-z_]+)''', 'g')) AS x
      UNION SELECT 'land_critical_date_reminder'
      UNION SELECT DISTINCT email_type FROM public.email_log) s;
    ALTER TABLE public.email_log DROP CONSTRAINT chk_email_log_email_type;
    EXECUTE format('ALTER TABLE public.email_log ADD CONSTRAINT chk_email_log_email_type CHECK (email_type IN (%s)) NOT VALID', v_list);
    ALTER TABLE public.email_log VALIDATE CONSTRAINT chk_email_log_email_type;
  END IF;
END $$;


-- ============================================================================
-- SECTION F: ON HOLD (3.3)
-- ============================================================================
-- Payments, approvals in progress and finance hand-offs carry on while on hold.
DROP TRIGGER IF EXISTS trg_payment_approvals_block_on_hold_ins ON public.payment_approvals;
DROP TRIGGER IF EXISTS trg_payment_approvals_block_on_hold_upd ON public.payment_approvals;
DROP TRIGGER IF EXISTS trg_finance_handoffs_block_on_hold      ON public.finance_handoffs;

SELECT pg_temp.v11_patch('public.fn_block_on_hold_task',
  'New bid packages, awards, approvals and payments are blocked until the hold is lifted.',
  'New bid packages, awards and variances are blocked until the hold is lifted. Payments for completed work continue.');
SELECT pg_temp.v11_patch('private.fin_lock_project',
  'is on hold; financial changes are blocked until the hold is lifted.',
  'is on hold; new bid packages, awards and variances are blocked until the hold is lifted.');
SELECT pg_temp.v11_patch('public.fn_request_payment',
  'PERFORM private.fin_lock_project(v_line.project_id, FALSE, TRUE);',
  'PERFORM private.fin_lock_project(v_line.project_id, FALSE, FALSE);');
SELECT pg_temp.v11_patch('public.fn_resubmit_payment',
  'PERFORM private.fin_lock_project(v_old.project_id, FALSE, TRUE);',
  'PERFORM private.fin_lock_project(v_old.project_id, FALSE, FALSE);');
SELECT pg_temp.v11_patch('public.fn_approve_variance',
  'PERFORM private.fin_lock_project(v_variance.project_id, TRUE, TRUE);',
  'PERFORM private.fin_lock_project(v_variance.project_id, TRUE, FALSE);');


-- ============================================================================
-- SECTION G: VARIANCES (3.5, 3.6)
-- ============================================================================
SELECT pg_temp.v11_patch('public.fn_reject_variance',
$old$  UPDATE public.budget_lines SET approval_state = 'rejected', updated_by = p_actor WHERE id = v_line.id;
  UPDATE public.variance_lines
     SET status = 'rejected', rejected_by = p_actor, rejected_at = NOW(), rejection_reason = btrim(p_reason)
   WHERE id = p_variance_id RETURNING * INTO v_variance;
  INSERT INTO public.variance_events (variance_id, project_id, event_type, amount_after, actor_user_id, note)
  VALUES (p_variance_id, v_variance.project_id, 'rejected', v_line.budget_amount, p_actor, btrim(p_reason));$old$,
$new$  -- v1.1: a rejected variance is final. Its full amount goes back to contingency
  -- (ledger row) and its line is retired, the same as a cancel.
  UPDATE public.budget_lines
     SET approval_state = 'rejected', budget_amount = 0, deleted_at = NOW(), updated_by = p_actor
   WHERE id = v_line.id;
  UPDATE public.variance_lines
     SET status = 'rejected', rejected_by = p_actor, rejected_at = NOW(), rejection_reason = btrim(p_reason)
   WHERE id = p_variance_id RETURNING * INTO v_variance;
  IF v_line.budget_amount <> 0 THEN
    PERFORM private.fin_move_contingency(
      v_variance.project_id, v_line.budget_amount, 'variance_cancelled', p_actor,
      'Variance rejected: ' || btrim(p_reason), v_line.id, p_variance_id, NULL, NULL);
  END IF;
  INSERT INTO public.variance_events (variance_id, project_id, event_type, amount_before, amount_after, actor_user_id, note)
  VALUES (p_variance_id, v_variance.project_id, 'rejected', v_line.budget_amount, 0, p_actor, btrim(p_reason));$new$);

-- A rejected variance can no longer be edited and resubmitted: raise a new one.
SELECT pg_temp.v11_patch('public.fn_adjust_variance',
  $old$IF v_variance.status NOT IN ('draft', 'pending_approval', 'rejected') THEN$old$,
  $new$IF v_variance.status NOT IN ('draft', 'pending_approval') THEN$new$);

SELECT pg_temp.v11_patch('public.fn_categorise_internal_invoice',
  $old$format('Invoice overage — %s', v_label), v_overage, 'pending_approval', p_actor$old$,
  $new$format('Invoice overage — %s', v_label), v_overage, 'pending_approval', v_inv.uploaded_by$new$);


-- ============================================================================
-- SECTION H: GROUNDBREAKING (3.4)
-- ============================================================================
SELECT pg_temp.v11_patch('public.fn_complete_bidding',
$old$         bidding_completion_note      = NULLIF(btrim(COALESCE(p_note, '')), '')
   WHERE id = p_project_id;$old$,
$new$         bidding_completion_note      = NULLIF(btrim(COALESCE(p_note, '')), ''),
         -- v1.1: the checkpoint records contingency at groundbreaking.
         contingency_at_groundbreaking = CASE WHEN groundbreaking_at IS NULL AND COALESCE(v_gb, 0) > 0
                                              THEN v_gb ELSE contingency_at_groundbreaking END,
         groundbreaking_by            = CASE WHEN groundbreaking_at IS NULL AND COALESCE(v_gb, 0) > 0
                                              THEN p_actor ELSE groundbreaking_by END,
         groundbreaking_at            = CASE WHEN groundbreaking_at IS NULL AND COALESCE(v_gb, 0) > 0
                                              THEN NOW() ELSE groundbreaking_at END
   WHERE id = p_project_id;$new$);
SELECT pg_temp.v11_patch('public.fn_complete_bidding',
$old$  v_alert    UUID;
BEGIN$old$,
$new$  v_alert    UUID;
  v_gb       NUMERIC;
BEGIN$new$);
SELECT pg_temp.v11_patch('public.fn_complete_bidding',
$old$  -- Above target: recorded only. Contingency is never released early.$old$,
$new$  SELECT budget_amount INTO v_gb FROM public.budget_lines
   WHERE project_id = p_project_id AND line_type = 'contingency' AND deleted_at IS NULL;

  -- Above target: recorded only. Contingency is never released early.$new$);

-- Health inputs: top-ups after groundbreaking raise the base; tolerance and
-- dashboard thresholds; a land line paid by disbursements is not counted twice.
SELECT pg_temp.v11_patch('public.fn_project_health_inputs',
$old$    'contingency_base',      COALESCE(p.contingency_at_groundbreaking,$old$,
$new$    'contingency_base',      COALESCE(p.contingency_at_groundbreaking
                               + COALESCE((SELECT SUM(cb.approved_amount) FROM public.contingency_buckets cb
                                            WHERE cb.project_id = p.id AND cb.bucket_kind = 'top_up'
                                              AND cb.status = 'approved' AND cb.decided_at > p.groundbreaking_at), 0),$new$);
SELECT pg_temp.v11_patch('public.fn_project_health_inputs',
$old$                                'land_closed', COALESCE(lc.closed, 0) + COALESCE(lt.paid, 0))), '[]'::jsonb)$old$,
$new$                                'land_closed', GREATEST(COALESCE(lc.closed, 0) - COALESCE(pay.approved, 0) - COALESCE(pay.sent, 0), 0)
                                               + COALESCE(lt.paid, 0))), '[]'::jsonb)$new$);
SELECT pg_temp.v11_patch('public.fn_project_health_inputs',
$old$    'near_zero_percent',     COALESCE((SELECT (value #>> '{}')::numeric FROM public.financial_settings
                                        WHERE setting_key = 'contingency_near_zero_percent'), 5)$old$,
$new$    'near_zero_percent',     COALESCE((SELECT (value #>> '{}')::numeric FROM public.financial_settings
                                        WHERE setting_key = 'contingency_near_zero_percent'), 5),
    'tolerance_points',      COALESCE((SELECT (value #>> '{}')::numeric FROM public.financial_settings
                                        WHERE setting_key = 'alert_tolerance_points'), 5),
    'watch_points',          COALESCE((SELECT (value #>> '{}')::numeric FROM public.financial_settings
                                        WHERE setting_key = 'status_watch_points'), 0),
    'at_risk_points',        COALESCE((SELECT (value #>> '{}')::numeric FROM public.financial_settings
                                        WHERE setting_key = 'status_at_risk_points'), 5)$new$);


-- ============================================================================
-- SECTION I: PAYMENT APPROVALS (3.1, 3.2)
-- ============================================================================
SELECT pg_temp.v11_patch('public.fn_payment_approval_step',
  $old$IF v_pa.status <> 'pending' OR p_next_status NOT IN ('awaiting_manager', 'awaiting_executive', 'approved') THEN$old$,
  $new$IF v_pa.status <> 'pending' OR p_next_status NOT IN ('awaiting_manager', 'awaiting_executive') THEN$new$);
SELECT pg_temp.v11_patch('public.fn_payment_approval_step',
$old$    IF (v_pa.confirmed_by_external OR (v_limit IS NOT NULL AND v_gross > v_limit)) AND v_pa.manager_approved_by IS NULL THEN
      RAISE EXCEPTION 'This payment needs a second approval by a manager.' USING ERRCODE = 'PT422';
    END IF;$old$,
$new$    -- v1.1: every payment needs a second internal approver (the work confirmation
    -- alone never approves). A land disbursement's second approver is an executive.
    IF v_pa.land_disbursement_type IS NULL AND v_pa.manager_approved_by IS NULL THEN
      RAISE EXCEPTION 'Every payment needs a second approval by a different internal employee.' USING ERRCODE = 'PT422';
    END IF;
    IF v_pa.land_disbursement_type IS NOT NULL AND p_next_status = 'approved' AND v_pa.executive_approved_by IS NULL THEN
      RAISE EXCEPTION 'A land disbursement needs an executive approval.' USING ERRCODE = 'PT422';
    END IF;$new$);

-- The PO / hand-off carries the business entity (Task 6.4 / 6.6) and the land payee.
SELECT pg_temp.v11_patch('public.fn_payment_approval_step',
$old$             'project', p.name,
             'line', v_line.name,$old$,
$new$             'project', p.name,
             'business_entity', CASE p.business_entity WHEN 'bluonx' THEN 'Blu OnX' WHEN 'capstone' THEN 'Capstone' END,
             'land_disbursement_type', v_pa.land_disbursement_type,
             'line', v_line.name,$new$);
SELECT pg_temp.v11_patch('public.fn_payment_approval_step',
$old$             'vendor', COALESCE(vd.company_name, inv.payee_name),$old$,
$new$             'vendor', COALESCE(vd.company_name, inv.payee_name, v_pa.payee_name),$new$);


CREATE OR REPLACE FUNCTION public.fn_request_land_disbursement(
  p_line_id    UUID,
  p_actor      UUID,
  p_type       TEXT,
  p_amount     NUMERIC,
  p_payee      TEXT,
  p_closing_id UUID DEFAULT NULL,
  p_note       TEXT DEFAULT NULL
)
RETURNS SETOF public.payment_approvals
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_line    public.budget_lines;
  v_closing public.land_closings;
  v_used    NUMERIC;
  v_pa      public.payment_approvals;
BEGIN
  IF p_type IS NULL OR p_type NOT IN ('earnest_money', 'extension_payment', 'closing_funds', 'closing_costs') THEN
    RAISE EXCEPTION 'Choose earnest money, an extension payment, closing funds or closing costs.' USING ERRCODE = 'PT422';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Enter an amount above $0.' USING ERRCODE = 'PT422';
  END IF;
  IF btrim(COALESCE(p_payee, '')) = '' THEN
    RAISE EXCEPTION 'Enter who is paid (e.g. the title company).' USING ERRCODE = 'PT422';
  END IF;
  IF NOT private.fin_is_approver(p_actor) THEN
    RAISE EXCEPTION 'Only a field manager, project manager, executive or admin can request a payment.' USING ERRCODE = 'PT403';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_actor AND is_employee) THEN
    RAISE EXCEPTION 'Only internal employees can request a land disbursement.' USING ERRCODE = 'PT403';
  END IF;

  SELECT * INTO v_line FROM public.budget_lines WHERE id = p_line_id;
  IF NOT FOUND OR v_line.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Budget line % not found', p_line_id USING ERRCODE = 'PT404';
  END IF;
  PERFORM private.fin_lock_project(v_line.project_id, FALSE, FALSE);
  SELECT * INTO v_line FROM public.budget_lines WHERE id = p_line_id FOR UPDATE;
  IF v_line.line_type <> 'land' THEN
    RAISE EXCEPTION 'Land disbursements are made on land lines only.' USING ERRCODE = 'PT422';
  END IF;
  IF p_closing_id IS NOT NULL THEN
    SELECT * INTO v_closing FROM public.land_closings WHERE id = p_closing_id;
    IF NOT FOUND OR v_closing.budget_line_id <> p_line_id THEN
      RAISE EXCEPTION 'That closing does not belong to this land line.' USING ERRCODE = 'PT422';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM public.payment_approvals WHERE budget_line_id = p_line_id
              AND status IN ('pending', 'field_approved', 'awaiting_manager', 'awaiting_executive')) THEN
    RAISE EXCEPTION 'This land line already has a disbursement waiting for approval.' USING ERRCODE = 'PT409';
  END IF;

  -- Closing costs can go above the purchase price; everything else stays within the line.
  IF p_type <> 'closing_costs' THEN
    SELECT COALESCE(SUM(COALESCE(gross_amount, amount)), 0) INTO v_used FROM public.payment_approvals
     WHERE budget_line_id = p_line_id AND status NOT IN ('rejected', 'cancelled')
       AND COALESCE(land_disbursement_type, '') <> 'closing_costs';
    IF p_amount > v_line.budget_amount - v_used THEN
      RAISE EXCEPTION 'That is more than is left on this land line (%).', v_line.budget_amount - v_used USING ERRCODE = 'PT422';
    END IF;
  END IF;

  PERFORM set_config('bluonx.financial_write', 'on', TRUE);
  INSERT INTO public.payment_approvals (
    project_id, budget_line_id, vendor_id, amount, gross_amount, payment_kind, status, requested_by, comments,
    land_disbursement_type, payee_name, land_closing_id, executive_required
  ) VALUES (
    v_line.project_id, p_line_id, NULL, p_amount, p_amount, 'full', 'pending', p_actor,
    NULLIF(btrim(COALESCE(p_note, '')), ''), p_type, btrim(p_payee), p_closing_id, TRUE
  ) RETURNING * INTO v_pa;
  PERFORM private.fin_payment_event(v_pa, 'requested', p_actor, p_note);
  PERFORM set_config('bluonx.financial_write', 'off', TRUE);
  RETURN NEXT v_pa;
END;
$$;

COMMENT ON FUNCTION public.fn_request_land_disbursement(UUID, UUID, TEXT, NUMERIC, TEXT, UUID, TEXT) IS
  'v1.1 (Task 2.3 / 6.1): earnest money, extension payment, closing funds or closing costs on a land line. Two internal approvals: the first internal approver, then always an executive.';

REVOKE ALL ON FUNCTION public.fn_request_land_disbursement(UUID, UUID, TEXT, NUMERIC, TEXT, UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_request_land_disbursement(UUID, UUID, TEXT, NUMERIC, TEXT, UUID, TEXT) TO service_role;


-- Payments list: land disbursement, payee and business entity (Task 6.4).
CREATE OR REPLACE VIEW public.v_payment_approvals
WITH (security_invoker = true) AS
SELECT pa.id, pa.project_id, p.name AS project_name, p.status AS project_status,
       pa.budget_line_id, bl.name AS line_name, bl.line_type, bl.committed_amount AS line_committed,
       bl.budget_amount AS line_budget, bl.payment_terms_days,
       COALESCE(tr.name, vt.name) AS trade_name,
       pa.vendor_id, COALESCE(vd.company_name, inv.payee_name, pa.payee_name) AS vendor_name,
       pa.internal_invoice_id, inv.invoice_number,
       vl.id AS variance_id, vl.created_by AS variance_created_by,
       c.contract_number, c.retainage_percent,
       pa.amount, COALESCE(pa.gross_amount, pa.amount) AS gross_amount, COALESCE(pa.retainage_amount, 0) AS retainage_amount,
       pa.payment_kind, pa.progress_percent, pa.status, pa.comments,
       pa.requested_by, ru.full_name AS requested_by_name, pa.created_at,
       pa.work_confirmed_by, wu.full_name AS work_confirmed_by_name, pa.work_confirmed_at, pa.confirmed_by_external,
       pa.field_approved_by, fu.full_name AS field_approved_by_name, pa.field_approved_at,
       pa.routed_to_user_id, tu.full_name AS routed_to_name,
       pa.manager_approved_by, mu.full_name AS manager_approved_by_name, pa.manager_approved_at,
       pa.executive_required, pa.executive_approved_by, eu.full_name AS executive_approved_by_name, pa.executive_approved_at,
       pa.rejected_by, xu.full_name AS rejected_by_name, pa.rejected_at, pa.rejection_reason,
       pa.approved_at, pa.expected_payment_date, pa.resubmitted_from,
       fh.id AS handoff_id, fh.po_number, fh.status AS handoff_status, fh.sent_at AS handoff_sent_at,
       el.status AS handoff_delivery_status, pa.updated_at,
       pa.land_disbursement_type, pa.payee_name, pa.land_closing_id, p.business_entity
  FROM public.payment_approvals pa
  JOIN public.projects p ON p.id = pa.project_id AND p.deleted_at IS NULL
  JOIN public.budget_lines bl ON bl.id = pa.budget_line_id
  LEFT JOIN public.variance_lines vl ON vl.budget_line_id = bl.id
  LEFT JOIN public.tasks t ON t.id = COALESCE(bl.task_id, (SELECT b2.task_id FROM public.budget_lines b2 WHERE b2.id = bl.parent_line_id))
  LEFT JOIN public.trades tr ON tr.id = t.trade_id
  LEFT JOIN public.trades vt ON vt.id = vl.trade_id
  LEFT JOIN public.vendors vd ON vd.id = pa.vendor_id
  LEFT JOIN public.internal_invoices inv ON inv.id = pa.internal_invoice_id
  LEFT JOIN LATERAL (SELECT * FROM private.fin_line_contract(bl.id)) c ON TRUE
  LEFT JOIN public.users ru ON ru.id = pa.requested_by
  LEFT JOIN public.users wu ON wu.id = pa.work_confirmed_by
  LEFT JOIN public.users fu ON fu.id = pa.field_approved_by
  LEFT JOIN public.users tu ON tu.id = pa.routed_to_user_id
  LEFT JOIN public.users mu ON mu.id = pa.manager_approved_by
  LEFT JOIN public.users eu ON eu.id = pa.executive_approved_by
  LEFT JOIN public.users xu ON xu.id = pa.rejected_by
  LEFT JOIN public.finance_handoffs fh ON fh.payment_approval_id = pa.id
  LEFT JOIN public.email_log el ON el.id = fh.email_log_id;

GRANT SELECT ON public.v_payment_approvals TO authenticated, service_role;


-- ============================================================================
-- SECTION J: CASH FLOW FOLLOWS BILLING METHOD AND RETAINAGE (3.7)
-- ============================================================================
SELECT pg_temp.v11_patch('public.fn_project_cash_inputs',
  $old$'terms', COALESCE(c.payment_terms_days, b.payment_terms_days), 'bucket', b.cash_bucket))$old$,
  $new$'terms', COALESCE(c.payment_terms_days, b.payment_terms_days), 'bucket', b.cash_bucket,
               'billing', c.billing_method, 'retainage', c.retainage_percent))$new$);


-- ============================================================================
-- SECTION K: SPEED (budget tab) - indexes for the v_budget_lines lookups
-- ============================================================================
-- (variance_lines.budget_line_id is UNIQUE, so it has its index already.)
CREATE INDEX IF NOT EXISTS idx_land_closings_line ON public.land_closings (budget_line_id);


-- ============================================================================
-- VERSION MARKER
-- ============================================================================
INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('schema_version', '"4.12.0 (20261221_financial_v1_1_feedback)"'::jsonb,
        'Last financial migration applied to this database. Written by the migration itself.')
ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;

DROP FUNCTION pg_temp.v11_patch(TEXT, TEXT, TEXT);

COMMIT;
