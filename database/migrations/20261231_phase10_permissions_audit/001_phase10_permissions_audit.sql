-- ============================================================================
-- BluOnX Financial Automation — Phase 10: permissions hardening & audit trail
-- 001  SCHEMA CHANGE SCRIPT
-- ============================================================================
-- Version:  4.17.0
-- Date:     December 31, 2026
-- Requires: 20261231_bond_completed (4.16.0) and everything before it
-- Engine:   PostgreSQL 15+ (Supabase)
-- ============================================================================
--
-- WHAT THIS SCRIPT DOES
--   Task 10.4  Read access. Financial tables were readable by any active
--              user. They are now readable only by people who hold a
--              financial role (project manager, field manager, executive,
--              finance) or admin. Finance-only tables (invoices, hand-offs,
--              company cash, cash flow entries) are unchanged
--              (finance / executive / admin). Writes stay backend-only.
--   Task 10.3  v_financial_audit_trail: one read surface over the
--              contingency ledger, top-up requests and decisions, payment
--              approval events, variance events, escrow events, alert
--              decisions, line date changes, month closes and finance
--              hand-offs. Who, what, when and amount on every entry.
--              security_invoker = true, so the caller's RLS applies.
--
--   Roles (Task 10.1) need no schema change: a person holds the roles in
--   user_roles, and an admin can now revoke "project_manager" there.
--
-- SAFETY: additive / idempotent, one transaction. Rollback: 099.
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'chk_escrows_status'
                    AND pg_get_constraintdef(oid) LIKE '%completed%') THEN
    RAISE EXCEPTION 'Apply 20261231_bond_completed (4.16.0) first.';
  END IF;
END $$;


-- ============================================================================
-- SECTION A: READ ACCESS ONLY FOR FINANCIAL ROLES (Task 10.4)
-- ============================================================================
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'budget_templates', 'budget_template_lines', 'budget_lines', 'land_closings',
    'contingency_buckets', 'contingency_ledger', 'variance_lines', 'variance_events',
    'payment_approvals', 'payment_approval_events', 'escrows', 'escrow_defects',
    'escrow_events', 'jurisdictions', 'property_taxes', 'accounting_periods',
    'financial_settings', 'financial_alerts', 'approval_delegations',
    'budget_line_date_changes', 'line_date_proposals', 'land_critical_dates',
    'vendor_progress_reports', 'vendor_progress_photos', 'vendor_invoices'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_financial', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING '
      '((SELECT private.has_any_role(ARRAY[''project_manager'',''field_manager'',''executive'',''finance''])))',
      t || '_select_financial', t);
  END LOOP;
END $$;

-- user_roles stays readable by every active user (the app reads the signed-in
-- person's own roles from it).


-- ============================================================================
-- SECTION B: FINANCIAL AUDIT TRAIL (Task 10.3)
-- ============================================================================
DROP VIEW IF EXISTS public.v_financial_audit_trail;

CREATE VIEW public.v_financial_audit_trail
WITH (security_invoker = true) AS
WITH entries AS (
  -- Contingency ledger: every movement of contingency money.
  SELECT 'ledger:' || l.id::text           AS entry_id,
         'contingency'::text               AS source,
         l.created_at                      AS occurred_at,
         l.project_id,
         l.actor_user_id,
         l.movement_type::text             AS action,
         l.amount,
         l.reason                          AS detail,
         l.id                              AS ref_id
    FROM public.contingency_ledger l

  UNION ALL
  -- Contingency top-up requests ...
  SELECT 'topup-req:' || b.id::text, 'top_up', b.requested_at, b.project_id, b.requested_by,
         'top_up_requested', b.requested_amount, b.reason, b.id
    FROM public.contingency_buckets b
   WHERE b.bucket_kind = 'top_up'

  UNION ALL
  -- ... and their decisions (executive only).
  SELECT 'topup-dec:' || b.id::text, 'top_up', b.decided_at, b.project_id, b.decided_by,
         'top_up_' || b.status, COALESCE(b.approved_amount, b.requested_amount), b.decision_note, b.id
    FROM public.contingency_buckets b
   WHERE b.bucket_kind = 'top_up' AND b.decided_at IS NOT NULL

  UNION ALL
  -- Payment approvals: request, confirmation, each approval, rejection, hand-off.
  SELECT 'payment:' || e.id::text, 'payment', e.created_at, e.project_id, e.actor_user_id,
         'payment_' || e.event_type, p.amount, e.note, e.payment_approval_id
    FROM public.payment_approval_events e
    JOIN public.payment_approvals p ON p.id = e.payment_approval_id

  UNION ALL
  -- Variances (change orders).
  SELECT 'variance:' || e.id::text, 'variance', e.created_at, e.project_id, e.actor_user_id,
         'variance_' || e.event_type, COALESCE(e.amount_after, e.amount_before), e.note, e.variance_id
    FROM public.variance_events e

  UNION ALL
  -- Escrows, bonds and HOA items.
  SELECT 'escrow:' || e.id::text, 'escrow', e.created_at, e.project_id, e.actor_user_id,
         'escrow_' || e.event_type, x.secured_amount,
         concat_ws(' · ', x.name, e.note), e.escrow_id
    FROM public.escrow_events e
    JOIN public.escrows x ON x.id = e.escrow_id

  UNION ALL
  -- Financial alert decisions (proceed / hold).
  SELECT 'alert:' || a.id::text, 'alert', a.decided_at, a.project_id, a.decided_by,
         'alert_' || a.decision, a.contingency_remaining,
         concat_ws(' · ', a.alert_type, a.decision_reason), a.id
    FROM public.financial_alerts a
   WHERE a.decided_at IS NOT NULL

  UNION ALL
  -- Date changes on budget lines.
  SELECT 'date:' || d.id::text, 'date_change', d.created_at, d.project_id, d.actor_user_id,
         'date_change_' || d.source, NULL::numeric,
         concat_ws(' · ',
           format('%s – %s → %s – %s', d.old_start_date, d.old_end_date, d.new_start_date, d.new_end_date),
           d.reason),
         d.budget_line_id
    FROM public.budget_line_date_changes d

  UNION ALL
  -- Month closes (company-wide: no project).
  SELECT 'close:' || ap.id::text, 'month_close', ap.closed_at, NULL::uuid, ap.closed_by,
         'month_closed', NULL::numeric,
         concat_ws(' · ', to_char(ap.period_month, 'Mon YYYY'), ap.notes), ap.id
    FROM public.accounting_periods ap
   WHERE ap.status = 'closed' AND ap.closed_at IS NOT NULL

  UNION ALL
  -- Finance hand-offs (PO sent to finance after the last approval).
  SELECT 'handoff:' || h.id::text, 'handoff', COALESCE(h.sent_at, h.created_at), h.project_id,
         COALESCE(p.executive_approved_by, p.manager_approved_by),
         'handoff_' || h.status, h.amount, 'PO ' || h.po_number, h.payment_approval_id
    FROM public.finance_handoffs h
    JOIN public.payment_approvals p ON p.id = h.payment_approval_id
)
SELECT e.entry_id,
       e.source,
       e.occurred_at,
       e.project_id,
       pr.name                                 AS project_name,
       e.actor_user_id,
       COALESCE(u.full_name, u.email)          AS actor_name,
       e.action,
       e.amount,
       e.detail,
       e.ref_id
  FROM entries e
  LEFT JOIN public.projects pr ON pr.id = e.project_id
  LEFT JOIN public.users u ON u.id = e.actor_user_id;

COMMENT ON VIEW public.v_financial_audit_trail IS
  'Phase 10 · Task 10.3: who, what, when and amount for every financial action (contingency ledger, top-ups, payment approvals, variances, escrows, alert decisions, date changes, month closes, finance hand-offs). security_invoker = true so caller RLS applies.';

REVOKE ALL ON public.v_financial_audit_trail FROM PUBLIC, anon;
GRANT SELECT ON public.v_financial_audit_trail TO authenticated, service_role;


-- ============================================================================
-- VERSION MARKER
-- ============================================================================
INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('schema_version', '"4.17.0 (20261231_phase10_permissions_audit)"'::jsonb,
        'Last financial migration applied to this database. Written by the migration itself.')
ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;

COMMIT;
