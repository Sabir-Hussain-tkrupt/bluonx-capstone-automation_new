-- ============================================================================
-- BluOnX Financial Automation — Phase 9 · Module 9
-- 001  OWNER FINANCIAL DASHBOARD (schema change script)
-- ============================================================================
-- Version:  4.10.0
-- Date:     December 7, 2026
-- Requires: Phases 1-8 (last: 20261204_financial_phase8_cash_flow)
-- Engine:   PostgreSQL 15+ (Supabase)
-- ============================================================================
--
-- WHAT THIS SCRIPT DOES
--   9.1 project_health_snapshots: the latest guardrail result per project,
--       written by the same calculation that raises the alerts (Phase 5), so
--       the dashboard status and the alerts always agree.
--       v_owner_portfolio: one row per active project with budget, spent,
--       remaining, contingency at start / now, % complete (dollars and
--       physical), plan vs forecast total and timeline, status. Read directly
--       by the dashboard under RLS (executive, finance, admin).
--   9.6 Setting owner_summary_emails (weekly owner summary recipients).
--
-- SAFETY: additive / CREATE OR REPLACE, idempotent, one transaction.
-- Rows written: the setting (never overwritten) and the schema_version marker.
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
BEGIN
  IF to_regclass('public.v_cash_flow') IS NULL THEN
    RAISE EXCEPTION 'Phases 1 to 8 must be applied first.';
  END IF;
END $$;

-- ============================================================================
-- SECTION A: HEALTH SNAPSHOTS
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.project_health_snapshots (
  project_id              UUID          PRIMARY KEY REFERENCES public.projects(id) ON DELETE CASCADE,
  status                  VARCHAR(15)   NOT NULL CHECK (status IN ('on_track', 'watch', 'at_risk', 'on_hold', 'not_baselined')),
  active_checks           TEXT[]        NOT NULL DEFAULT '{}',
  contingency_left_pct    DECIMAL(9,2),
  work_left_pct           DECIMAL(9,2),
  work_left_dollars_pct   DECIMAL(9,2),
  work_left_physical_pct  DECIMAL(9,2),
  spent                   DECIMAL(15,2) NOT NULL DEFAULT 0,
  work_budget             DECIMAL(15,2) NOT NULL DEFAULT 0,
  work_spent              DECIMAL(15,2) NOT NULL DEFAULT 0,
  computed_at             TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE public.project_health_snapshots IS
  'Latest contingency-guardrail result per project, written by app/services/financial_health_service.py every time it recalculates (after each change and in the daily sweep). on_hold = project on hold; at_risk = a guardrail check fires without an OK-to-proceed; watch = it fires but a manager gave OK to proceed; on_track = nothing fires.';

ALTER TABLE public.project_health_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.project_health_snapshots FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.project_health_snapshots FROM authenticated;
GRANT SELECT ON TABLE public.project_health_snapshots TO authenticated;
GRANT ALL ON TABLE public.project_health_snapshots TO service_role;
DROP POLICY IF EXISTS project_health_snapshots_select_owner ON public.project_health_snapshots;
CREATE POLICY project_health_snapshots_select_owner
  ON public.project_health_snapshots FOR SELECT TO authenticated
  USING ((SELECT private.has_any_role(ARRAY['executive', 'finance'])));


-- ============================================================================
-- SECTION B: 9.1 PORTFOLIO VIEW (read directly by the dashboard)
-- ============================================================================
CREATE OR REPLACE VIEW public.v_owner_portfolio
WITH (security_invoker = true) AS
SELECT
  p.id                                         AS project_id,
  p.name,
  p.business_entity,
  p.status                                     AS project_status,
  p.budget_status,
  p.start_date,
  p.estimated_end_date,
  l.total_budget,
  COALESCE(s.spent, 0)                         AS spent,
  l.total_budget - COALESCE(s.spent, 0)        AS remaining,
  cb.initial_contingency                       AS contingency_start,
  p.contingency_at_groundbreaking,
  l.contingency_now,
  s.contingency_left_pct,
  CASE WHEN s.work_left_dollars_pct IS NOT NULL THEN 100 - s.work_left_dollars_pct END  AS complete_dollars_pct,
  CASE WHEN s.work_left_physical_pct IS NOT NULL THEN 100 - s.work_left_physical_pct END AS complete_physical_pct,
  s.work_left_pct,
  -- Plan = the total when the budget was baselined; forecast = today's total
  -- plus any overrun beyond contingency (negative contingency).
  COALESCE(p.approved_budget_total, l.total_budget) - COALESCE(cb.top_ups, 0)          AS planned_total,
  COALESCE(p.approved_budget_total, l.total_budget) + GREATEST(-l.contingency_now, 0)  AS forecast_total,
  COALESCE(cb.top_ups, 0)                      AS top_ups,
  -- Timeline from the project dates and the budget line dates.
  LEAST(p.start_date, l.first_line_start)      AS planned_start,
  p.estimated_end_date                         AS planned_end,
  GREATEST(p.estimated_end_date, l.last_line_end) AS forecast_end,
  l.last_line_end,
  COALESCE(s.status, CASE WHEN p.status = 'on_hold' THEN 'on_hold' ELSE 'not_baselined' END) AS health_status,
  COALESCE(s.active_checks, '{}')              AS active_checks,
  COALESCE(a.open_alerts, 0)                   AS open_alerts,
  s.computed_at
FROM public.projects p
CROSS JOIN LATERAL (
  SELECT COALESCE(SUM(b.budget_amount), 0)                                               AS total_budget,
         COALESCE(SUM(b.budget_amount) FILTER (WHERE b.line_type = 'contingency'), 0)    AS contingency_now,
         MIN(b.anticipated_start_date)                                                   AS first_line_start,
         MAX(b.anticipated_end_date)                                                     AS last_line_end
    FROM public.budget_lines b WHERE b.project_id = p.id AND b.deleted_at IS NULL
) l
LEFT JOIN LATERAL (
  SELECT MAX(approved_amount) FILTER (WHERE bucket_kind = 'initial')                    AS initial_contingency,
         SUM(approved_amount) FILTER (WHERE bucket_kind = 'top_up' AND status = 'approved') AS top_ups
    FROM public.contingency_buckets WHERE project_id = p.id
) cb ON TRUE
LEFT JOIN public.project_health_snapshots s ON s.project_id = p.id
LEFT JOIN LATERAL (
  SELECT count(*) AS open_alerts FROM public.financial_alerts f
   WHERE f.project_id = p.id AND f.status IN ('open', 'acknowledged', 'on_hold')
     AND f.alert_type <> 'bidding_checkpoint'
) a ON TRUE
WHERE p.deleted_at IS NULL AND p.archived_at IS NULL
  AND p.status IN ('planning', 'active', 'on_hold')
  -- Owners only: executives, finance and admins (and the backend, for the
  -- weekly summary and the exports).
  AND (current_user = 'service_role' OR (SELECT private.has_any_role(ARRAY['executive', 'finance'])));

COMMENT ON VIEW public.v_owner_portfolio IS
  'Owner dashboard: one row per active project (planning / active / on hold, not archived) with totals, contingency, % complete, plan vs forecast, timeline and the guardrail status. Rows only for executive, finance and admin. security_invoker = true.';

REVOKE ALL ON public.v_owner_portfolio FROM PUBLIC, anon;
GRANT SELECT ON public.v_owner_portfolio TO authenticated, service_role;


-- ============================================================================
-- SECTION B2: 9.4 CASH FLOW BY ENTITY
-- ============================================================================
-- Phase 8 view plus one column at the end: entity.
CREATE OR REPLACE VIEW public.v_cash_flow
WITH (security_invoker = true) AS
SELECT c.id, c.project_id, p.name AS project_name, p.business_entity,
       c.budget_line_id, b.name AS line_name, b.line_type,
       c.escrow_id, c.land_closing_id, c.payment_approval_id, c.company_cash_item_id,
       ci.item_type AS company_item_type,
       c.period_month,
       date_trunc('quarter', c.period_month)::date AS period_quarter,
       date_trunc('year', c.period_month)::date AS period_year,
       c.direction, c.cash_bucket, c.amount,
       CASE WHEN c.direction = 'in' THEN c.amount ELSE -c.amount END AS signed_amount,
       c.entry_kind, c.source_note,
       COALESCE(a.status = 'closed', FALSE) AS month_closed,
       -- Phase 9: Blu OnX / Capstone (the project's, else the company item's).
       COALESCE(p.business_entity, ci.business_entity) AS entity
  FROM public.cash_flow_entries c
  LEFT JOIN public.projects p ON p.id = c.project_id
  LEFT JOIN public.budget_lines b ON b.id = c.budget_line_id
  LEFT JOIN public.company_cash_items ci ON ci.id = c.company_cash_item_id
  LEFT JOIN public.accounting_periods a ON a.period_month = c.period_month
 WHERE p.id IS NULL OR p.deleted_at IS NULL;

-- ============================================================================
-- SECTION C: SETTINGS AND VERSION MARKER
-- ============================================================================
INSERT INTO public.financial_settings (setting_key, value, description) VALUES
  ('owner_summary_emails', '[]'::jsonb, 'Weekly owner summary recipients (e.g. Steve, Tom, Ashleigh and David).')
ON CONFLICT (setting_key) DO NOTHING;

INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('schema_version', '"4.10.0 (20261207_financial_phase9_owner_dashboard)"'::jsonb,
        'Last financial migration applied to this database. Written by the migration itself.')
ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;

COMMIT;
