-- ============================================================================
-- BluOnX — Send project documents outside bidding
-- 002  VERIFY (read-only). Every row must say PASS.
-- ============================================================================
WITH checks AS (
  SELECT 1 AS seq, 'V01 two tables with RLS' AS check_id,
         (SELECT count(*) = 2 FROM pg_class
           WHERE oid IN (to_regclass('public.document_shares'), to_regclass('public.document_share_files'))
             AND relrowsecurity) AS ok
  UNION ALL
  SELECT 2, 'V02 hidden from app users (token hashes)',
         NOT has_table_privilege('authenticated', 'public.document_shares', 'SELECT')
         AND NOT has_table_privilege('anon', 'public.document_shares', 'SELECT')
  UNION ALL
  SELECT 3, 'V03 email type allowed',
         EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_email_log_email_type'
                  AND pg_get_constraintdef(oid) LIKE '%''document_share''%')
  UNION ALL
  SELECT 4, 'V04 link days setting',
         EXISTS (SELECT 1 FROM public.financial_settings WHERE setting_key = 'document_share_link_days')
  UNION ALL
  SELECT 5, 'V05 schema version is 4.13.0',
         (SELECT value #>> '{}' LIKE '4.13.0%' FROM public.financial_settings WHERE setting_key = 'schema_version')
)
SELECT seq, check_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY seq;
