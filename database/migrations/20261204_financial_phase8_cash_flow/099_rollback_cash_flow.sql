-- ============================================================================
-- BluOnX Financial Automation — Phase 8
-- 099  ROLLBACK CASH FLOW — DEV ONLY
-- ============================================================================
-- Drops what 001 added: the date-change audit and the proposals are LOST.
-- Cash-flow rows already written are kept. Restores the Phase 7 long-tail cash
-- refresh by re-running Phase 7's 001 afterwards (it is idempotent).
-- ============================================================================

BEGIN;

DROP VIEW IF EXISTS public.v_cash_flow;
DROP TRIGGER IF EXISTS trg_budget_lines_audit_dates ON public.budget_lines;
DROP TRIGGER IF EXISTS trg_company_cash_items_entry ON public.company_cash_items;
DROP FUNCTION IF EXISTS public.fn_audit_line_dates();
DROP FUNCTION IF EXISTS public.fn_company_cash_item_entry();
DROP FUNCTION IF EXISTS public.fn_propose_line_end_date(uuid, uuid, date, uuid);
DROP FUNCTION IF EXISTS public.fn_decide_line_date_proposal(uuid, uuid, boolean, text);
DROP FUNCTION IF EXISTS public.fn_project_cash_inputs(uuid);
DROP FUNCTION IF EXISTS public.fn_replace_cash_forecast(uuid, jsonb);
DROP TABLE IF EXISTS public.line_date_proposals;
DROP TABLE IF EXISTS public.budget_line_date_changes;
DROP FUNCTION IF EXISTS public.fn_block_date_change_mutation();

UPDATE public.financial_settings
   SET value = '"4.8.0 (20261128_financial_phase7_long_tail)"'::jsonb
 WHERE setting_key = 'schema_version';

COMMIT;
-- Then re-run 20261128_financial_phase7_long_tail/001_long_tail.sql to bring
-- back its own long-tail cash refresh.
