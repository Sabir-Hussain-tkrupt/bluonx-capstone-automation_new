-- ============================================================================
-- BluOnX — Bonds end with "Completed"
-- 002  VERIFY (read-only). Every row must say PASS.
-- ============================================================================
WITH checks AS (
  SELECT 1 AS seq, 'V01 status completed allowed' AS check_id,
         EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_escrows_status'
                  AND pg_get_constraintdef(oid) LIKE '%completed%') AS ok
  UNION ALL
  SELECT 2, 'V02 transition knows completed',
         position('WHEN ''completed''' IN pg_get_functiondef('public.fn_escrow_transition(uuid, uuid, text, date, text, text)'::regprocedure)) > 0
  UNION ALL
  SELECT 3, 'V03 a bond cannot be released',
         position('mark it completed instead' IN pg_get_functiondef('public.fn_escrow_transition(uuid, uuid, text, date, text, text)'::regprocedure)) > 0
  UNION ALL
  SELECT 4, 'V04 health counts completed as spent',
         position('''released'', ''completed''' IN pg_get_functiondef('public.fn_project_health_inputs(uuid)'::regprocedure)) > 0
  UNION ALL
  SELECT 5, 'V05 no bond left as released',
         NOT EXISTS (SELECT 1 FROM public.escrows WHERE security_form = 'bond' AND status = 'released' AND deleted_at IS NULL)
  UNION ALL
  SELECT 6, 'V06 schema version is 4.16.0',
         (SELECT value #>> '{}' LIKE '4.16.0%' FROM public.financial_settings WHERE setting_key = 'schema_version')
)
SELECT seq, check_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY seq;
