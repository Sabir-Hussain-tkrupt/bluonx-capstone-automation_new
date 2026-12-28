-- ============================================================================
-- BluOnX — Cash escrows / HOA: part of the cash is not returned
-- 002  VERIFY (read-only). Every row must say PASS.
-- ============================================================================
WITH checks AS (
  SELECT 1 AS seq, 'V01 escrows.kept_percent and kept_line_id' AS check_id,
         (SELECT count(*) = 2 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'escrows'
             AND column_name IN ('kept_percent', 'kept_line_id')) AS ok
  UNION ALL
  SELECT 2, 'V02 kept_percent limited to 0-100',
         EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_escrows_kept_percent')
  UNION ALL
  SELECT 3, 'V03 line subtype escrow_cash_kept allowed',
         EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.budget_lines'::regclass
                  AND pg_get_constraintdef(oid) LIKE '%escrow_cash_kept%')
  UNION ALL
  SELECT 4, 'V04 fin_sync_escrow keeps the third line',
         position('kept_line_id' IN pg_get_functiondef('private.fin_sync_escrow(uuid, uuid)'::regprocedure)) > 0
  UNION ALL
  SELECT 5, 'V05 fn_save_escrow saves the percentage',
         position('kept_percent' IN pg_get_functiondef('public.fn_save_escrow(uuid, uuid, uuid, jsonb)'::regprocedure)) > 0
  UNION ALL
  SELECT 6, 'V06 placeholder, remove and health functions know the third line',
         position('e.kept_line_id' IN pg_get_functiondef('private.fin_set_long_tail_amount(uuid, numeric, uuid, text)'::regprocedure)) > 0
         AND position('kept_line_id = p_line_id' IN pg_get_functiondef('public.fn_remove_budget_line(uuid, uuid)'::regprocedure)) > 0
         AND position('e.kept_line_id' IN pg_get_functiondef('public.fn_project_health_inputs(uuid)'::regprocedure)) > 0
  UNION ALL
  SELECT 7, 'V07 cash flow inputs carry the kept amount',
         position('''kept''' IN pg_get_functiondef('public.fn_project_cash_inputs(uuid)'::regprocedure)) > 0
  UNION ALL
  SELECT 8, 'V08 v_escrows shows kept_percent and kept_line_amount',
         (SELECT count(*) = 2 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'v_escrows'
             AND column_name IN ('kept_percent', 'kept_line_amount'))
  UNION ALL
  SELECT 9, 'V09 schema version is 4.14.0',
         (SELECT value #>> '{}' LIKE '4.14.0%' FROM public.financial_settings WHERE setting_key = 'schema_version')
)
SELECT seq, check_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY seq;
