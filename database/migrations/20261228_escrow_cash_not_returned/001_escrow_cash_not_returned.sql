-- ============================================================================
-- BluOnX Financial Automation — Cash escrows / HOA: part of the cash is not returned
-- 001  SCHEMA CHANGE SCRIPT
-- ============================================================================
-- Version:  4.14.0
-- Date:     December 28, 2026
-- Requires: 20261222_document_shares (4.13.0) and everything before it
-- Engine:   PostgreSQL 15+ (Supabase)
-- ============================================================================
--
-- WHAT THIS SCRIPT DOES
--   A cash escrow (and every HOA item, which is always cash) can now say what
--   percentage of the posted cash is used on the works and does NOT come back.
--
--   * escrows.kept_percent (0-100, cash only) and escrows.kept_line_id.
--   * When the percentage is above 0 the escrow gets a third long-tail budget
--     line, "Escrow cash not returned: <name>", for secured amount x %. Like
--     the premium and repair lines it is funded from contingency (baselined
--     budgets, ledger row) and counts as spent once the escrow is released.
--   * Cash flow: the full cash still goes out when posted; on release only
--     (100 - %) comes back in.
--   * Cancelling the escrow, or switching it to a bond, sets the line to 0 and
--     the money goes back to contingency.
--
-- HOW FUNCTIONS ARE CHANGED
--   fin_sync_escrow is replaced (it is short). The other functions get small
--   edits on their live definition (pg_get_functiondef + replace), checked:
--   the script stops if the expected text is missing, and skips an edit that
--   is already in place, so it is safe to run again.
--
-- SAFETY: additive / idempotent, one transaction. Existing escrows get 0 %,
-- so nothing changes for them until someone edits the percentage.
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
BEGIN
  IF to_regclass('public.document_shares') IS NULL THEN
    RAISE EXCEPTION 'Apply 20261222_document_shares (4.13.0) first.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION pg_temp.v414_patch(p_fn TEXT, p_old TEXT, p_new TEXT)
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
    RAISE EXCEPTION '4.14.0 migration: % does not contain the expected text. Was an earlier migration skipped?', p_fn;
  END IF;
END;
$$;


-- ============================================================================
-- SECTION A: COLUMNS
-- ============================================================================
ALTER TABLE public.escrows ADD COLUMN IF NOT EXISTS kept_percent DECIMAL(5,2) NOT NULL DEFAULT 0;
ALTER TABLE public.escrows ADD COLUMN IF NOT EXISTS kept_line_id UUID REFERENCES public.budget_lines(id) ON DELETE RESTRICT;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_escrows_kept_percent') THEN
    ALTER TABLE public.escrows ADD CONSTRAINT chk_escrows_kept_percent CHECK (kept_percent >= 0 AND kept_percent <= 100);
  END IF;
END $$;

COMMENT ON COLUMN public.escrows.kept_percent IS
  'Cash escrows / HOA: % of the posted cash used on the works that does not come back on release. Always 0 for a bond.';
COMMENT ON COLUMN public.escrows.kept_line_id IS
  'Cost 3 (cash only, created when kept_percent > 0): long-tail line for the cash that is not returned.';

-- New line subtype for that line.
DO $$
DECLARE r RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.budget_lines'::regclass AND contype = 'c'
              AND pg_get_constraintdef(oid) LIKE '%escrow_cash_kept%') THEN
    RETURN;
  END IF;
  FOR r IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.budget_lines'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%line_subtype%'
  LOOP
    EXECUTE format('ALTER TABLE public.budget_lines DROP CONSTRAINT %I', r.conname);
  END LOOP;
  ALTER TABLE public.budget_lines ADD CONSTRAINT chk_budget_lines_line_subtype
    CHECK (line_subtype IS NULL OR line_subtype IN (
      'land_purchase', 'earnest_money', 'due_diligence', 'engineering',
      'escrow_bond_premium', 'escrow_repairs', 'escrow_cash_kept', 'property_tax', 'other', 'unallocated'));
END $$;

COMMENT ON COLUMN public.budget_lines.line_subtype IS
  'Finer classification: land_purchase, earnest_money, due_diligence, engineering, escrow_bond_premium, escrow_repairs, escrow_cash_kept (cash escrow / HOA cash that is not returned), property_tax, other, unallocated (the balancing line that keeps a draft budget at the project''s Budget value).';


-- ============================================================================
-- SECTION B: KEEP THE THIRD LINE IN STEP WITH THE ESCROW
-- ============================================================================
CREATE OR REPLACE FUNCTION private.fin_sync_escrow(p_escrow_id UUID, p_actor UUID)
RETURNS VOID LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_e       public.escrows;
  v_defects NUMERIC;
  v_kept    NUMERIC;
  v_line    UUID;
BEGIN
  SELECT * INTO v_e FROM public.escrows WHERE id = p_escrow_id;
  SELECT COALESCE(SUM(repair_cost), 0) INTO v_defects FROM public.escrow_defects
   WHERE escrow_id = p_escrow_id AND status <> 'waived';
  IF v_e.status = 'cancelled' THEN
    PERFORM private.fin_set_long_tail_amount(v_e.premium_line_id, 0, p_actor, 'Escrow cancelled: ' || v_e.name);
    PERFORM private.fin_set_long_tail_amount(v_e.repair_line_id, 0, p_actor, 'Escrow cancelled: ' || v_e.name);
  ELSE
    PERFORM private.fin_set_long_tail_amount(v_e.premium_line_id, v_e.premium_total, p_actor, 'Escrow premium: ' || v_e.name);
    PERFORM private.fin_set_long_tail_amount(v_e.repair_line_id, GREATEST(v_e.repair_estimate, v_defects), p_actor,
                                             'Escrow repairs: ' || v_e.name);
  END IF;

  -- Cost 3: cash that is used on the works and not returned.
  v_kept := CASE WHEN v_e.status = 'cancelled' OR v_e.security_form <> 'cash' THEN 0
                 ELSE round(v_e.secured_amount * v_e.kept_percent / 100, 2) END;
  IF v_kept > 0 OR v_e.kept_line_id IS NOT NULL THEN
    PERFORM set_config('bluonx.financial_write', 'on', TRUE);
  END IF;
  IF v_e.kept_line_id IS NULL AND v_kept > 0 THEN
    v_line := private.fin_new_long_tail_line(v_e.project_id, 'escrow_cash_kept',
                                             'Escrow cash not returned: ' || v_e.name, p_actor);
    UPDATE public.escrows SET kept_line_id = v_line WHERE id = v_e.id;
    v_e.kept_line_id := v_line;
  END IF;
  IF v_e.kept_line_id IS NOT NULL THEN
    UPDATE public.budget_lines SET name = left('Escrow cash not returned: ' || v_e.name, 255)
     WHERE id = v_e.kept_line_id AND name IS DISTINCT FROM left('Escrow cash not returned: ' || v_e.name, 255);
    PERFORM private.fin_set_long_tail_amount(v_e.kept_line_id, v_kept, p_actor, 'Escrow cash not returned: ' || v_e.name);
  END IF;

  PERFORM private.fin_refresh_long_tail_cash(v_e.project_id);
END;
$$;

REVOKE ALL ON FUNCTION private.fin_sync_escrow(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.fin_sync_escrow(uuid, uuid) TO service_role;


-- ============================================================================
-- SECTION C: SAVE THE PERCENTAGE (fn_save_escrow)
-- ============================================================================
SELECT pg_temp.v414_patch('public.fn_save_escrow',
$old$  IF v_premium < 0 THEN$old$,
$new$  IF COALESCE((p_data ->> 'kept_percent')::numeric, 0) NOT BETWEEN 0 AND 100 THEN
    RAISE EXCEPTION 'The part of the cash not returned must be between 0 and 100%%.' USING ERRCODE = 'PT422';
  END IF;
  IF p_data ->> 'security_form' = 'bond' AND COALESCE((p_data ->> 'kept_percent')::numeric, 0) > 0 THEN
    RAISE EXCEPTION 'Only cash escrows can keep part of the cash. A bond keeps none.' USING ERRCODE = 'PT422';
  END IF;
  IF v_premium < 0 THEN$new$);

SELECT pg_temp.v414_patch('public.fn_save_escrow',
$old$  PERFORM private.fin_sync_escrow(v_e.id, p_actor);$old$,
$new$  -- 4.14: part of the cash not returned (cash only; kept as is when not sent).
  UPDATE public.escrows
     SET kept_percent = CASE WHEN security_form = 'cash'
                             THEN round(COALESCE((p_data ->> 'kept_percent')::numeric, kept_percent), 2) ELSE 0 END
   WHERE id = v_e.id;
  PERFORM private.fin_sync_escrow(v_e.id, p_actor);$new$);


-- ============================================================================
-- SECTION D: TREAT THE THIRD LINE LIKE THE OTHER TWO
-- ============================================================================
-- Not a template placeholder to borrow from.
SELECT pg_temp.v414_patch('private.fin_set_long_tail_amount',
$old$WHERE b.id IN (e.premium_line_id, e.repair_line_id))$old$,
$new$WHERE b.id IN (e.premium_line_id, e.repair_line_id, e.kept_line_id))$new$);

-- Cannot be removed while the escrow is open.
SELECT pg_temp.v414_patch('public.fn_remove_budget_line',
$old$WHERE (premium_line_id = p_line_id OR repair_line_id = p_line_id)$old$,
$new$WHERE (premium_line_id = p_line_id OR repair_line_id = p_line_id OR kept_line_id = p_line_id)$new$);

-- Counted as spent once the escrow is released (health / owner dashboard).
SELECT pg_temp.v414_patch('public.fn_project_health_inputs',
$old$WHERE b.id IN (e.premium_line_id, e.repair_line_id)$old$,
$new$WHERE b.id IN (e.premium_line_id, e.repair_line_id, e.kept_line_id)$new$);

-- Cash flow inputs: the cash schedule returns only (100 - %) on release.
SELECT pg_temp.v414_patch('public.fn_project_cash_inputs',
$old$'premium_line_id', e.premium_line_id, 'repair_line_id', e.repair_line_id,$old$,
$new$'premium_line_id', e.premium_line_id, 'repair_line_id', e.repair_line_id,
               'kept_line_id', e.kept_line_id,
               'kept', CASE WHEN e.security_form = 'cash' THEN round(e.secured_amount * e.kept_percent / 100, 2) ELSE 0 END,$new$);


-- ============================================================================
-- SECTION E: READ SURFACE (new columns at the end of v_escrows)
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
       e.kept_percent, e.kept_line_id, COALESCE(kl.budget_amount, 0) AS kept_line_amount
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


-- ============================================================================
-- VERSION MARKER
-- ============================================================================
INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('schema_version', '"4.14.0 (20261228_escrow_cash_not_returned)"'::jsonb,
        'Last financial migration applied to this database. Written by the migration itself.')
ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;

DROP FUNCTION pg_temp.v414_patch(TEXT, TEXT, TEXT);

COMMIT;
