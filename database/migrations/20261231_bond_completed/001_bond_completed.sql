-- ============================================================================
-- BluOnX Financial Automation — Bonds end with "Completed", not "Released"
-- 001  SCHEMA CHANGE SCRIPT
-- ============================================================================
-- Version:  4.16.0
-- Date:     December 31, 2026
-- Requires: 20261229_escrow_spent_percent (4.15.0) and everything before it
-- Engine:   PostgreSQL 15+ (Supabase)
-- ============================================================================
--
-- WHAT THIS SCRIPT DOES
--   A bond is an insurance policy: no cash is put up, so none comes back.
--   Its costs are the premium and the spent % of the works (both cash out).
--   * New escrow status 'completed'.
--   * Bond lifecycle: ... -> government sign-off -> completed (a project
--     manager marks it, like "Mark released" for cash). A bond can no longer
--     be released.
--   * Cash escrows are unchanged (signed off -> released). HOA unchanged
--     (complete at sign-off).
--   * A completed bond is closed: no edits, no renewals; its premium and spent
--     lines count as spent.
--   * Bonds already marked released become completed.
--
-- SAFETY: additive / idempotent (checked function edits), one transaction.
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'escrows' AND column_name = 'spent_percent') THEN
    RAISE EXCEPTION 'Apply 20261229_escrow_spent_percent (4.15.0) first.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.v416_patch(p_fn TEXT, p_old TEXT, p_new TEXT)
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
    IF position(p_new IN d) > 0 THEN
      hit := TRUE;  -- already applied
    ELSIF position(p_old IN d) > 0 THEN
      EXECUTE replace(d, p_old, p_new);
      hit := TRUE;
    END IF;
  END LOOP;
  IF NOT hit THEN
    RAISE EXCEPTION '4.16.0 migration: % does not contain the expected text. Was an earlier migration skipped?', p_fn;
  END IF;
END;
$$;


-- ============================================================================
-- SECTION A: NEW STATUS 'completed' (bonds)
-- ============================================================================
DO $$
DECLARE r RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.escrows'::regclass AND contype = 'c'
              AND conname = 'chk_escrows_status') THEN
    RETURN;
  END IF;
  FOR r IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.escrows'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%signed_off%'
  LOOP
    EXECUTE format('ALTER TABLE public.escrows DROP CONSTRAINT %I', r.conname);
  END LOOP;
  ALTER TABLE public.escrows ADD CONSTRAINT chk_escrows_status
    CHECK (status IN ('planned', 'posted', 'works_built', 'inspection', 'corrections',
                      'signed_off', 'released', 'completed', 'cancelled'));
END $$;

COMMENT ON COLUMN public.escrows.released_date IS
  'Cash: the date the cash came back (released). Bond: the date it was marked completed (a bond returns no cash).';


-- ============================================================================
-- SECTION B: LIFECYCLE (fn_escrow_transition)
-- ============================================================================
-- Cash: signed off -> released. Bond: signed off -> completed (no cash comes
-- back). HOA: complete at sign-off (4.15).
SELECT pg_temp.v416_patch('public.fn_escrow_transition',
$old$  IF p_to IN ('posted', 'released', 'cancelled') THEN$old$,
$new$  IF p_to IN ('posted', 'released', 'completed', 'cancelled') THEN$new$);

SELECT pg_temp.v416_patch('public.fn_escrow_transition',
$old$    WHEN 'released'    THEN v_e.status = 'signed_off'$old$,
$new$    WHEN 'released'    THEN v_e.status = 'signed_off' AND v_e.security_form = 'cash'
    WHEN 'completed'   THEN v_e.status = 'signed_off' AND v_e.security_form = 'bond' AND v_e.beneficiary <> 'hoa'$new$);

SELECT pg_temp.v416_patch('public.fn_escrow_transition',
$old$  IF p_to = 'released' AND v_e.beneficiary = 'hoa' THEN$old$,
$new$  IF p_to = 'released' AND v_e.security_form = 'bond' THEN
    RAISE EXCEPTION 'A bond puts up no cash, so nothing comes back: mark it completed instead.' USING ERRCODE = 'PT409';
  END IF;
  IF p_to = 'released' AND v_e.beneficiary = 'hoa' THEN$new$);

SELECT pg_temp.v416_patch('public.fn_escrow_transition',
$old$    released_date    = CASE WHEN p_to = 'released' THEN$old$,
$new$    released_date    = CASE WHEN p_to IN ('released', 'completed') THEN$new$);


-- ============================================================================
-- SECTION C: A COMPLETED BOND IS CLOSED
-- ============================================================================
SELECT pg_temp.v416_patch('public.fn_save_escrow',
$old$    IF v_old.status IN ('released', 'cancelled') OR (v_old.beneficiary$old$,
$new$    IF v_old.status IN ('released', 'completed', 'cancelled') OR (v_old.beneficiary$new$);

SELECT pg_temp.v416_patch('public.fn_renew_escrow_bond',
$old$IF v_e.security_form <> 'bond' OR v_e.status IN ('released', 'cancelled') THEN$old$,
$new$IF v_e.security_form <> 'bond' OR v_e.status IN ('released', 'completed', 'cancelled') THEN$new$);

-- Health / owner dashboard: a completed bond's premium and spent lines are spent.
SELECT pg_temp.v416_patch('public.fn_project_health_inputs',
$old$AND (e.status = 'released' OR (e.beneficiary = 'hoa' AND e.status = 'signed_off')) LIMIT 1), 0) AS paid$old$,
$new$AND (e.status IN ('released', 'completed') OR (e.beneficiary = 'hoa' AND e.status = 'signed_off')) LIMIT 1), 0) AS paid$new$);


-- ============================================================================
-- SECTION D: EXISTING BONDS MARKED RELEASED BECOME COMPLETED
-- ============================================================================
DO $$
BEGIN
  PERFORM set_config('bluonx.financial_write', 'on', TRUE);
  UPDATE public.escrows SET status = 'completed'
   WHERE security_form = 'bond' AND status = 'released' AND deleted_at IS NULL;
  -- escrow_events is append-only: their old 'released' rows read as completed in the app.
  PERFORM set_config('bluonx.financial_write', 'off', TRUE);
END $$;


DROP FUNCTION pg_temp.v416_patch(TEXT, TEXT, TEXT);


-- ============================================================================
-- VERSION MARKER
-- ============================================================================
INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('schema_version', '"4.16.0 (20261231_bond_completed)"'::jsonb,
        'Last financial migration applied to this database. Written by the migration itself.')
ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;

COMMIT;
