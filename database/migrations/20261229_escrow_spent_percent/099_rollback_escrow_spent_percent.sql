-- ============================================================================
-- BluOnX — Escrows: spent %; HOA complete at sign-off
-- 099  ROLLBACK
-- ============================================================================
-- Puts the 4.14.0 function bodies back by re-running
-- 20261228_escrow_cash_not_returned/001 is NOT enough (its edits look for the
-- old text). Restore instead:
--   1. Re-create fn_save_escrow, fn_escrow_transition and
--      fn_project_health_inputs from database/bluonx_complete_schema.sql as it
--      was at 4.14.0 (git history), then re-run 4.14.0's 001.
--   2. Run this file. It removes the column and sets the version back.
-- Spent amounts already on the budget lines stay as they are.
-- ============================================================================
BEGIN;

ALTER TABLE public.escrows DROP CONSTRAINT IF EXISTS chk_escrows_spent_percent;
-- v_escrows depends on the column: re-run 4.14.0's SECTION E (v_escrows) first, then:
ALTER TABLE public.escrows DROP COLUMN IF EXISTS spent_percent;

INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('schema_version', '"4.14.0 (20261228_escrow_cash_not_returned)"'::jsonb,
        'Last financial migration applied to this database. Written by the migration itself.')
ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;

COMMIT;
