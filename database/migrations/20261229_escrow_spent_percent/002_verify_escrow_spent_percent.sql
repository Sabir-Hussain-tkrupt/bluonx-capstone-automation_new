-- ============================================================================
-- BluOnX — Escrows: spent %; HOA: all cash spent, complete at sign-off
-- 002  VERIFY (read-only). Every row must say PASS.
-- ============================================================================
WITH checks AS (
  SELECT 1 AS seq, 'V01 escrows.spent_percent' AS check_id,
         EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'escrows' AND column_name = 'spent_percent') AS ok
  UNION ALL
  SELECT 2, 'V02 spent_percent limited to 0-100',
         EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_escrows_spent_percent')
  UNION ALL
  SELECT 3, 'V03 fn_save_escrow uses the spent %',
         position('spent_percent' IN pg_get_functiondef('public.fn_save_escrow(uuid, uuid, uuid, jsonb)'::regprocedure)) > 0
  UNION ALL
  SELECT 4, 'V04 HOA cannot be released',
         position('nothing to release' IN pg_get_functiondef('public.fn_escrow_transition(uuid, uuid, text, date, text, text)'::regprocedure)) > 0
  UNION ALL
  SELECT 5, 'V05 HOA cost counted as spent at sign-off',
         position('e.beneficiary = ''hoa'' AND e.status = ''signed_off''' IN pg_get_functiondef('public.fn_project_health_inputs(uuid)'::regprocedure)) > 0
  UNION ALL
  SELECT 6, 'V06 every HOA is 100 % spent',
         NOT EXISTS (SELECT 1 FROM public.escrows WHERE beneficiary = 'hoa' AND deleted_at IS NULL AND spent_percent <> 100)
  UNION ALL
  SELECT 7, 'V07 no "part not returned" left',
         NOT EXISTS (SELECT 1 FROM public.escrows WHERE kept_percent <> 0)
  UNION ALL
  SELECT 8, 'V08 v_escrows shows spent_percent',
         EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'v_escrows' AND column_name = 'spent_percent')
  UNION ALL
  SELECT 9, 'V09 schema version is 4.15.0',
         (SELECT value #>> '{}' LIKE '4.15.0%' FROM public.financial_settings WHERE setting_key = 'schema_version')
)
SELECT seq, check_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY seq;
