-- ============================================================================
-- BluOnX Financial Automation — Phase 9
-- 002  VERIFY OWNER DASHBOARD (read-only). Every row must say PASS.
-- ============================================================================
WITH checks AS (
  SELECT 1 AS seq, 'O01 health snapshot table with RLS' AS check_id,
         COALESCE((SELECT relrowsecurity FROM pg_class WHERE oid = to_regclass('public.project_health_snapshots')), FALSE) AS ok
  UNION ALL
  SELECT 2, 'O02 view v_owner_portfolio exists', to_regclass('public.v_owner_portfolio') IS NOT NULL
  UNION ALL
  SELECT 3, 'O03 dashboard can read the view',
         has_table_privilege('authenticated', 'public.v_owner_portfolio', 'SELECT')
         AND NOT has_table_privilege('anon', 'public.v_owner_portfolio', 'SELECT')
  UNION ALL
  SELECT 4, 'O04 snapshots written only by the backend',
         NOT has_table_privilege('authenticated', 'public.project_health_snapshots', 'INSERT')
         AND has_table_privilege('service_role', 'public.project_health_snapshots', 'INSERT')
  UNION ALL
  SELECT 5, 'O05 owner summary recipients setting exists',
         EXISTS (SELECT 1 FROM public.financial_settings WHERE setting_key = 'owner_summary_emails')
  UNION ALL
  SELECT 6, 'O06 schema version is 4.10.0',
         (SELECT value #>> '{}' LIKE '4.10.0%' FROM public.financial_settings WHERE setting_key = 'schema_version')
)
SELECT seq, check_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY seq;
