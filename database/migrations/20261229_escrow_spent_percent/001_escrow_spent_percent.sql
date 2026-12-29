-- ============================================================================
-- BluOnX Financial Automation — Escrows: spent %; HOA: all cash spent, complete at sign-off
-- 001  SCHEMA CHANGE SCRIPT
-- ============================================================================
-- Version:  4.15.0
-- Date:     December 29, 2026
-- Requires: 20261228_escrow_cash_not_returned (4.14.0) and everything before it
-- Engine:   PostgreSQL 15+ (Supabase)
-- ============================================================================
--
-- WHAT THIS SCRIPT DOES
--   Escrows (city / county / other, cash or bond):
--     * escrows.spent_percent (0-100, default 10). Spent = protection amount
--       (secured_amount) x %. It is the Cost 2 line ("Escrow spent: <name>"),
--       funded from contingency and counted as spent on release.
--     * The city / county standard no longer sets the amount.
--     * Cash escrows: the spent part is paid out of the posted cash, so on
--       release only (protection - spent) comes back (worked out by the cash
--       flow engine, backend/app/services/cash_schedule.py).
--   HOA:
--     * Spent is always 100 %: none of the cash comes back.
--     * No release step: sign-off is the end ("Complete"); its cost counts as
--       spent from then on, and the item can no longer be edited.
--   The 4.14 "part not returned %" is retired: set to 0 everywhere.
--
-- SAFETY: additive / idempotent (checked function edits), one transaction.
-- Existing escrows keep their spent amount (the % is worked out from it);
-- existing HOA items become 100 % spent.
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'escrows' AND column_name = 'kept_percent') THEN
    RAISE EXCEPTION 'Apply 20261228_escrow_cash_not_returned (4.14.0) first.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.v415_patch(p_fn TEXT, p_old TEXT, p_new TEXT)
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
    RAISE EXCEPTION '4.15.0 migration: % does not contain the expected text. Was an earlier migration skipped?', p_fn;
  END IF;
END;
$$;


-- ============================================================================
-- SECTION A: SPENT PERCENTAGE
-- ============================================================================
ALTER TABLE public.escrows ADD COLUMN IF NOT EXISTS spent_percent DECIMAL(5,2) NOT NULL DEFAULT 10;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_escrows_spent_percent') THEN
    ALTER TABLE public.escrows ADD CONSTRAINT chk_escrows_spent_percent CHECK (spent_percent >= 0 AND spent_percent <= 100);
  END IF;
END $$;

COMMENT ON COLUMN public.escrows.spent_percent IS
  'Share of the protection amount (secured_amount) that is spent and never comes back (Cost 2, the repair line). Default 10 %. Always 100 for an HOA.';


-- ============================================================================
-- SECTION B: SAVE (fn_save_escrow)
-- ============================================================================
-- Spent = spent % of the protection amount. The city / county standard no
-- longer sets it. An HOA keeps all of its cash: 100 %.
SELECT pg_temp.v415_patch('public.fn_save_escrow',
$old$  v_repair := (p_data ->> 'repair_estimate')::numeric;
  IF v_repair IS NULL THEN
    SELECT repair_estimate_percent INTO v_pct FROM public.jurisdictions WHERE id = (p_data ->> 'jurisdiction_id')::uuid;
    v_repair := round(v_secured * COALESCE(v_pct, 0) / 100, 2);
  END IF;$old$,
$new$  -- 4.15: spent = the spent % of the protection amount (default 10 %). An HOA keeps all of its cash.
  v_pct := CASE WHEN p_data ->> 'beneficiary' = 'hoa' THEN 100
                ELSE COALESCE((p_data ->> 'spent_percent')::numeric,
                              (SELECT x.spent_percent FROM public.escrows x WHERE x.id = p_escrow_id), 10) END;
  IF v_pct < 0 OR v_pct > 100 THEN
    RAISE EXCEPTION 'The spent percentage must be between 0 and 100%%.' USING ERRCODE = 'PT422';
  END IF;
  v_repair := round(v_secured * v_pct / 100, 2);$new$);

-- Store the %; the 4.14 "part not returned" is retired (always 0).
SELECT pg_temp.v415_patch('public.fn_save_escrow',
$old$     SET kept_percent = CASE WHEN security_form = 'cash'
                             THEN round(COALESCE((p_data ->> 'kept_percent')::numeric, kept_percent), 2) ELSE 0 END$old$,
$new$     SET kept_percent = 0, spent_percent = round(v_pct, 2)$new$);

-- Budget line names: "Escrow spent: <name>".
SELECT pg_temp.v415_patch('public.fn_save_escrow',
$old$'escrow_repairs', 'Escrow repairs: ' || btrim(p_data ->> 'name')$old$,
$new$'escrow_repairs', 'Escrow spent: ' || btrim(p_data ->> 'name')$new$);

SELECT pg_temp.v415_patch('public.fn_save_escrow',
$old$left('Escrow repairs: ' || v_e.name, 255)$old$,
$new$left('Escrow spent: ' || v_e.name, 255)$new$);

-- An HOA is complete at sign-off: it can no longer be changed.
SELECT pg_temp.v415_patch('public.fn_save_escrow',
$old$    IF v_old.status IN ('released', 'cancelled') THEN$old$,
$new$    IF v_old.status IN ('released', 'cancelled') OR (v_old.beneficiary = 'hoa' AND v_old.status = 'signed_off') THEN$new$);


-- ============================================================================
-- SECTION C: HOA HAS NO RELEASE (fn_escrow_transition)
-- ============================================================================
SELECT pg_temp.v415_patch('public.fn_escrow_transition',
$old$  IF NOT v_ok THEN$old$,
$new$  IF p_to = 'released' AND v_e.beneficiary = 'hoa' THEN
    RAISE EXCEPTION 'An HOA is complete at sign-off: its cash does not come back, so there is nothing to release.'
      USING ERRCODE = 'PT409';
  END IF;
  IF NOT v_ok THEN$new$);


-- ============================================================================
-- SECTION D: HEALTH: AN HOA'S COST IS SPENT AT SIGN-OFF
-- ============================================================================
SELECT pg_temp.v415_patch('public.fn_project_health_inputs',
$old$AND e.status = 'released' LIMIT 1), 0) AS paid$old$,
$new$AND (e.status = 'released' OR (e.beneficiary = 'hoa' AND e.status = 'signed_off')) LIMIT 1), 0) AS paid$new$);


-- ============================================================================
-- SECTION E: EXISTING ESCROWS
-- ============================================================================
-- Spent % worked out from today's repair amount; HOA = 100 % of its cash;
-- the retired "part not returned" goes back to 0. Open items are re-synced so
-- their budget lines match (money moves through contingency as usual).
DO $$
DECLARE r RECORD;
BEGIN
  PERFORM set_config('bluonx.financial_write', 'on', TRUE);
  UPDATE public.escrows SET
    spent_percent = CASE WHEN beneficiary = 'hoa' THEN 100
                         WHEN secured_amount > 0 THEN LEAST(100, round(COALESCE(repair_estimate, 0) / secured_amount * 100, 2))
                         ELSE 10 END,
    repair_estimate = CASE WHEN beneficiary = 'hoa' THEN secured_amount ELSE repair_estimate END,
    kept_percent = 0
   WHERE deleted_at IS NULL;
  UPDATE public.budget_lines b SET name = left('Escrow spent: ' || e.name, 255)
    FROM public.escrows e
   WHERE b.id = e.repair_line_id AND b.name LIKE 'Escrow repairs:%';
  FOR r IN
    SELECT id, created_by FROM public.escrows
     WHERE deleted_at IS NULL AND status NOT IN ('released', 'cancelled')
  LOOP
    PERFORM private.fin_sync_escrow(r.id, r.created_by);
  END LOOP;
  PERFORM set_config('bluonx.financial_write', 'off', TRUE);
END $$;


-- ============================================================================
-- SECTION F: READ SURFACE (spent_percent at the end of v_escrows)
-- ============================================================================
CREATE OR REPLACE VIEW public.v_escrows
WITH (security_invoker = true) AS
SELECT e.id, e.project_id, p.name AS project_name, e.name, e.beneficiary, e.covered_areas, e.security_form,
       e.holder_type, e.holder_name, e.secured_amount, e.premium_amount, e.premium_total, e.premium_frequency,
       e.bond_number, e.bond_expiry_date, e.status, e.posted_date, e.works_built_date, e.inspection_date,
       e.inspection_notes, e.signoff_date, e.signoff_by, e.expected_release_date, e.released_date,
       e.jurisdiction_id, j.name AS jurisdiction_name, e.repair_estimate,
       e.premium_line_id, pl.budget_amount AS premium_line_amount,
       e.repair_line_id, rl.budget_amount AS repair_line_amount,
       COALESCE(d.open_count, 0) AS open_defects, COALESCE(d.total, 0) AS defects_total,
       e.document_path, e.document_name, e.notes, e.created_at, e.updated_at,
       e.kept_percent, e.kept_line_id, COALESCE(kl.budget_amount, 0) AS kept_line_amount,
       e.spent_percent
  FROM public.escrows e
  JOIN public.projects p ON p.id = e.project_id AND p.deleted_at IS NULL
  LEFT JOIN public.jurisdictions j ON j.id = e.jurisdiction_id
  LEFT JOIN public.budget_lines pl ON pl.id = e.premium_line_id
  LEFT JOIN public.budget_lines rl ON rl.id = e.repair_line_id
  LEFT JOIN public.budget_lines kl ON kl.id = e.kept_line_id
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE status = 'open') AS open_count,
           SUM(repair_cost) FILTER (WHERE status <> 'waived') AS total
      FROM public.escrow_defects WHERE escrow_id = e.id
  ) d ON TRUE
 WHERE e.deleted_at IS NULL;


DROP FUNCTION pg_temp.v415_patch(TEXT, TEXT, TEXT);


-- ============================================================================
-- VERSION MARKER
-- ============================================================================
INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('schema_version', '"4.15.0 (20261229_escrow_spent_percent)"'::jsonb,
        'Last financial migration applied to this database. Written by the migration itself.')
ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;


COMMIT;
