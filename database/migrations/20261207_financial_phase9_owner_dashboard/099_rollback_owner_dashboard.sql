-- ============================================================================
-- BluOnX Financial Automation — Phase 9
-- 099  ROLLBACK OWNER DASHBOARD — DEV ONLY
-- ============================================================================
-- Drops the view and the snapshots (they are rebuilt by the next
-- recalculation if 001 is run again). No other data is touched.
-- ============================================================================

BEGIN;

DROP VIEW IF EXISTS public.v_owner_portfolio;
DROP TABLE IF EXISTS public.project_health_snapshots;
DELETE FROM public.financial_settings WHERE setting_key = 'owner_summary_emails';
UPDATE public.financial_settings
   SET value = '"4.9.0 (20261204_financial_phase8_cash_flow)"'::jsonb
 WHERE setting_key = 'schema_version';

COMMIT;
