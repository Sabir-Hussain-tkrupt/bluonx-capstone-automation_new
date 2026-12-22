-- ============================================================================
-- BluOnX Financial Automation — Plan v1.1 client feedback (phases 1-9)
-- 099  ROLLBACK — DEV ONLY
-- ============================================================================
-- Puts back the v4.11 behaviour: one approval per payment, payments blocked by
-- a hold, rejected variances kept out of contingency, groundbreaking recorded
-- by hand, health alert with no tolerance. Deletes every land critical date and
-- the land disbursement / acreage / closing cost data. Reimbursement cash items
-- must be deleted first (the old CHECK does not allow them).
-- ============================================================================

BEGIN;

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

-- Function edits, undone in reverse order.
SELECT pg_temp.v11_patch('public.fn_project_cash_inputs',
  $new$'terms', COALESCE(c.payment_terms_days, b.payment_terms_days), 'bucket', b.cash_bucket,
               'billing', c.billing_method, 'retainage', c.retainage_percent))$new$,
  $old$'terms', COALESCE(c.payment_terms_days, b.payment_terms_days), 'bucket', b.cash_bucket))$old$);
SELECT pg_temp.v11_patch('public.fn_payment_approval_step',
  $new$             'vendor', COALESCE(vd.company_name, inv.payee_name, v_pa.payee_name),$new$,
  $old$             'vendor', COALESCE(vd.company_name, inv.payee_name),$old$);
SELECT pg_temp.v11_patch('public.fn_payment_approval_step',
  $new$             'project', p.name,
             'business_entity', CASE p.business_entity WHEN 'bluonx' THEN 'Blu OnX' WHEN 'capstone' THEN 'Capstone' END,
             'land_disbursement_type', v_pa.land_disbursement_type,
             'line', v_line.name,$new$,
  $old$             'project', p.name,
             'line', v_line.name,$old$);
SELECT pg_temp.v11_patch('public.fn_payment_approval_step',
  $new$    -- v1.1: every payment needs a second internal approver (the work confirmation
    -- alone never approves). A land disbursement's second approver is an executive.
    IF v_pa.land_disbursement_type IS NULL AND v_pa.manager_approved_by IS NULL THEN
      RAISE EXCEPTION 'Every payment needs a second approval by a different internal employee.' USING ERRCODE = 'PT422';
    END IF;
    IF v_pa.land_disbursement_type IS NOT NULL AND p_next_status = 'approved' AND v_pa.executive_approved_by IS NULL THEN
      RAISE EXCEPTION 'A land disbursement needs an executive approval.' USING ERRCODE = 'PT422';
    END IF;$new$,
  $old$    IF (v_pa.confirmed_by_external OR (v_limit IS NOT NULL AND v_gross > v_limit)) AND v_pa.manager_approved_by IS NULL THEN
      RAISE EXCEPTION 'This payment needs a second approval by a manager.' USING ERRCODE = 'PT422';
    END IF;$old$);
SELECT pg_temp.v11_patch('public.fn_payment_approval_step',
  $new$IF v_pa.status <> 'pending' OR p_next_status NOT IN ('awaiting_manager', 'awaiting_executive') THEN$new$,
  $old$IF v_pa.status <> 'pending' OR p_next_status NOT IN ('awaiting_manager', 'awaiting_executive', 'approved') THEN$old$);
SELECT pg_temp.v11_patch('public.fn_project_health_inputs',
  $new$    'near_zero_percent',     COALESCE((SELECT (value #>> '{}')::numeric FROM public.financial_settings
                                        WHERE setting_key = 'contingency_near_zero_percent'), 5),
    'tolerance_points',      COALESCE((SELECT (value #>> '{}')::numeric FROM public.financial_settings
                                        WHERE setting_key = 'alert_tolerance_points'), 5),
    'watch_points',          COALESCE((SELECT (value #>> '{}')::numeric FROM public.financial_settings
                                        WHERE setting_key = 'status_watch_points'), 0),
    'at_risk_points',        COALESCE((SELECT (value #>> '{}')::numeric FROM public.financial_settings
                                        WHERE setting_key = 'status_at_risk_points'), 5)$new$,
  $old$    'near_zero_percent',     COALESCE((SELECT (value #>> '{}')::numeric FROM public.financial_settings
                                        WHERE setting_key = 'contingency_near_zero_percent'), 5)$old$);
SELECT pg_temp.v11_patch('public.fn_project_health_inputs',
  $new$                                'land_closed', GREATEST(COALESCE(lc.closed, 0) - COALESCE(pay.approved, 0) - COALESCE(pay.sent, 0), 0)
                                               + COALESCE(lt.paid, 0))), '[]'::jsonb)$new$,
  $old$                                'land_closed', COALESCE(lc.closed, 0) + COALESCE(lt.paid, 0))), '[]'::jsonb)$old$);
SELECT pg_temp.v11_patch('public.fn_project_health_inputs',
  $new$    'contingency_base',      COALESCE(p.contingency_at_groundbreaking
                               + COALESCE((SELECT SUM(cb.approved_amount) FROM public.contingency_buckets cb
                                            WHERE cb.project_id = p.id AND cb.bucket_kind = 'top_up'
                                              AND cb.status = 'approved' AND cb.decided_at > p.groundbreaking_at), 0),$new$,
  $old$    'contingency_base',      COALESCE(p.contingency_at_groundbreaking,$old$);
SELECT pg_temp.v11_patch('public.fn_complete_bidding',
  $new$  SELECT budget_amount INTO v_gb FROM public.budget_lines
   WHERE project_id = p_project_id AND line_type = 'contingency' AND deleted_at IS NULL;

  -- Above target: recorded only. Contingency is never released early.$new$,
  $old$  -- Above target: recorded only. Contingency is never released early.$old$);
SELECT pg_temp.v11_patch('public.fn_complete_bidding',
  $new$  v_alert    UUID;
  v_gb       NUMERIC;
BEGIN$new$,
  $old$  v_alert    UUID;
BEGIN$old$);
SELECT pg_temp.v11_patch('public.fn_complete_bidding',
  $new$         bidding_completion_note      = NULLIF(btrim(COALESCE(p_note, '')), ''),
         -- v1.1: the checkpoint records contingency at groundbreaking.
         contingency_at_groundbreaking = CASE WHEN groundbreaking_at IS NULL AND COALESCE(v_gb, 0) > 0
                                              THEN v_gb ELSE contingency_at_groundbreaking END,
         groundbreaking_by            = CASE WHEN groundbreaking_at IS NULL AND COALESCE(v_gb, 0) > 0
                                              THEN p_actor ELSE groundbreaking_by END,
         groundbreaking_at            = CASE WHEN groundbreaking_at IS NULL AND COALESCE(v_gb, 0) > 0
                                              THEN NOW() ELSE groundbreaking_at END
   WHERE id = p_project_id;$new$,
  $old$         bidding_completion_note      = NULLIF(btrim(COALESCE(p_note, '')), '')
   WHERE id = p_project_id;$old$);
SELECT pg_temp.v11_patch('public.fn_categorise_internal_invoice',
  $new$format('Invoice overage — %s', v_label), v_overage, 'pending_approval', v_inv.uploaded_by$new$,
  $old$format('Invoice overage — %s', v_label), v_overage, 'pending_approval', p_actor$old$);
SELECT pg_temp.v11_patch('public.fn_adjust_variance',
  $new$IF v_variance.status NOT IN ('draft', 'pending_approval') THEN$new$,
  $old$IF v_variance.status NOT IN ('draft', 'pending_approval', 'rejected') THEN$old$);
SELECT pg_temp.v11_patch('public.fn_reject_variance',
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
  VALUES (p_variance_id, v_variance.project_id, 'rejected', v_line.budget_amount, 0, p_actor, btrim(p_reason));$new$,
  $old$  UPDATE public.budget_lines SET approval_state = 'rejected', updated_by = p_actor WHERE id = v_line.id;
  UPDATE public.variance_lines
     SET status = 'rejected', rejected_by = p_actor, rejected_at = NOW(), rejection_reason = btrim(p_reason)
   WHERE id = p_variance_id RETURNING * INTO v_variance;
  INSERT INTO public.variance_events (variance_id, project_id, event_type, amount_after, actor_user_id, note)
  VALUES (p_variance_id, v_variance.project_id, 'rejected', v_line.budget_amount, p_actor, btrim(p_reason));$old$);
SELECT pg_temp.v11_patch('public.fn_approve_variance',
  'PERFORM private.fin_lock_project(v_variance.project_id, TRUE, FALSE);',
  'PERFORM private.fin_lock_project(v_variance.project_id, TRUE, TRUE);');
SELECT pg_temp.v11_patch('public.fn_resubmit_payment',
  'PERFORM private.fin_lock_project(v_old.project_id, FALSE, FALSE);',
  'PERFORM private.fin_lock_project(v_old.project_id, FALSE, TRUE);');
SELECT pg_temp.v11_patch('public.fn_request_payment',
  'PERFORM private.fin_lock_project(v_line.project_id, FALSE, FALSE);',
  'PERFORM private.fin_lock_project(v_line.project_id, FALSE, TRUE);');
SELECT pg_temp.v11_patch('private.fin_lock_project',
  'is on hold; new bid packages, awards and variances are blocked until the hold is lifted.',
  'is on hold; financial changes are blocked until the hold is lifted.');
SELECT pg_temp.v11_patch('public.fn_block_on_hold_task',
  'New bid packages, awards and variances are blocked until the hold is lifted. Payments for completed work continue.',
  'New bid packages, awards, approvals and payments are blocked until the hold is lifted.');

DROP FUNCTION IF EXISTS public.fn_request_land_disbursement(UUID, UUID, TEXT, NUMERIC, TEXT, UUID, TEXT);

-- Payments view as it was in v4.11.
DROP VIEW IF EXISTS public.v_payment_approvals;
CREATE OR REPLACE VIEW public.v_payment_approvals
WITH (security_invoker = true) AS
SELECT pa.id, pa.project_id, p.name AS project_name, p.status AS project_status,
       pa.budget_line_id, bl.name AS line_name, bl.line_type, bl.committed_amount AS line_committed,
       bl.budget_amount AS line_budget, bl.payment_terms_days,
       COALESCE(tr.name, vt.name) AS trade_name,
       pa.vendor_id, COALESCE(vd.company_name, inv.payee_name) AS vendor_name,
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
       el.status AS handoff_delivery_status, pa.updated_at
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

-- On-hold triggers back.
DROP TRIGGER IF EXISTS trg_payment_approvals_block_on_hold_ins ON public.payment_approvals;
CREATE TRIGGER trg_payment_approvals_block_on_hold_ins BEFORE INSERT ON public.payment_approvals
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_on_hold_payment();
-- Rejecting and cancelling stay possible on a held project.
DROP TRIGGER IF EXISTS trg_payment_approvals_block_on_hold_upd ON public.payment_approvals;
CREATE TRIGGER trg_payment_approvals_block_on_hold_upd BEFORE UPDATE OF status ON public.payment_approvals
  FOR EACH ROW
  WHEN (NEW.status IS DISTINCT FROM OLD.status AND NEW.status NOT IN ('pending', 'rejected', 'cancelled'))
  EXECUTE FUNCTION public.fn_block_on_hold_payment();
DROP TRIGGER IF EXISTS trg_finance_handoffs_block_on_hold ON public.finance_handoffs;
CREATE TRIGGER trg_finance_handoffs_block_on_hold BEFORE INSERT ON public.finance_handoffs
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_on_hold_payment();



DROP INDEX IF EXISTS public.idx_land_closings_line;
DROP TABLE IF EXISTS public.land_critical_dates;
ALTER TABLE public.payment_approvals DROP CONSTRAINT IF EXISTS chk_payment_approvals_land_type;
ALTER TABLE public.payment_approvals DROP COLUMN IF EXISTS land_closing_id;
ALTER TABLE public.payment_approvals DROP COLUMN IF EXISTS payee_name;
ALTER TABLE public.payment_approvals DROP COLUMN IF EXISTS land_disbursement_type;
ALTER TABLE public.land_closings DROP CONSTRAINT IF EXISTS chk_land_closings_actual_cost;
ALTER TABLE public.land_closings DROP COLUMN IF EXISTS settlement_reference;
ALTER TABLE public.land_closings DROP COLUMN IF EXISTS actual_closing_cost;
ALTER TABLE public.property_taxes DROP CONSTRAINT IF EXISTS chk_property_taxes_acres;
ALTER TABLE public.property_taxes DROP COLUMN IF EXISTS sold_acres;
ALTER TABLE public.property_taxes DROP COLUMN IF EXISTS parcel_acres;

-- Cash buckets without reimbursements.
ALTER TABLE public.company_cash_items DROP CONSTRAINT IF EXISTS chk_cci_item_type_v11;
ALTER TABLE public.company_cash_items DROP CONSTRAINT IF EXISTS chk_cci_bucket_v11;
ALTER TABLE public.cash_flow_entries  DROP CONSTRAINT IF EXISTS chk_cfe_bucket_v11;
ALTER TABLE public.company_cash_items ADD CONSTRAINT chk_cci_item_type
  CHECK (item_type IN ('overhead', 'deposit', 'closing', 'vertical_construction', 'other'));
ALTER TABLE public.company_cash_items ADD CONSTRAINT chk_cci_bucket
  CHECK (cash_bucket IN ('land', 'vertical_construction', 'overhead', 'deposits', 'closings'));
ALTER TABLE public.cash_flow_entries ADD CONSTRAINT chk_cfe_bucket
  CHECK (cash_bucket IN ('land', 'vertical_construction', 'overhead', 'deposits', 'closings'));

DELETE FROM public.financial_settings
 WHERE setting_key IN ('alert_tolerance_points', 'status_watch_points', 'status_at_risk_points',
                       'checkpoint_escalation_emails', 'land_reminder_days');
-- The land_critical_date_reminder email type stays allowed (harmless).

UPDATE public.financial_settings SET value = '"4.11.0 (rolled back from 4.12.0)"'::jsonb
 WHERE setting_key = 'schema_version';

DROP FUNCTION pg_temp.v11_patch(TEXT, TEXT, TEXT);

COMMIT;
