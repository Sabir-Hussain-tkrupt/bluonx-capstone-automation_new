-- ============================================================================
-- BluOnX Financial Automation — Phase B
-- 002  VERIFY VENDOR PROGRESS & INVOICES (read-only). Every row must say PASS.
-- ============================================================================
WITH checks AS (
  SELECT 1 AS seq, 'V01 billing terms on awards and contracts' AS check_id,
         EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'awards' AND column_name = 'billing_method')
         AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'contracts' AND column_name = 'billing_method')
         AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_contracts_terms_from_award') AS ok
  UNION ALL
  SELECT 2, 'V02 four new tables with RLS',
         (SELECT count(*) = 4 FROM pg_class
           WHERE oid IN (to_regclass('public.vendor_progress_links'), to_regclass('public.vendor_progress_reports'),
                         to_regclass('public.vendor_progress_photos'), to_regclass('public.vendor_invoices'))
             AND relrowsecurity)
  UNION ALL
  SELECT 3, 'V03 links (token hashes) hidden from app users',
         NOT has_table_privilege('authenticated', 'public.vendor_progress_links', 'SELECT')
         AND NOT has_table_privilege('anon', 'public.vendor_progress_links', 'SELECT')
  UNION ALL
  SELECT 4, 'V04 procedures exist, backend only',
         to_regprocedure('public.fn_record_progress_report(uuid, numeric, text, uuid, uuid, uuid, uuid, jsonb, date, jsonb)') IS NOT NULL
         AND to_regprocedure('public.fn_submit_vendor_invoice(uuid, text, text, date, text, text)') IS NOT NULL
         AND to_regprocedure('public.fn_review_progress_report(uuid, uuid, text, numeric, text)') IS NOT NULL
         AND NOT has_function_privilege('authenticated', 'public.fn_review_progress_report(uuid, uuid, text, numeric, text)', 'EXECUTE')
  UNION ALL
  SELECT 5, 'V05 one open invoice per contract',
         to_regclass('public.uq_vi_one_open') IS NOT NULL AND to_regclass('public.uq_vpr_one_open') IS NOT NULL
  UNION ALL
  SELECT 6, 'V06 views readable by the app',
         has_table_privilege('authenticated', 'public.v_contract_progress', 'SELECT')
         AND has_table_privilege('authenticated', 'public.v_vendor_progress', 'SELECT')
  UNION ALL
  SELECT 7, 'V07 new email types allowed',
         EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_email_log_email_type'
                  AND pg_get_constraintdef(oid) LIKE '%vendor_progress_decision%')
  UNION ALL
  SELECT 8, 'V08 settings exist',
         (SELECT count(*) = 3 FROM public.financial_settings
           WHERE setting_key IN ('default_retainage_percent', 'vendor_progress_link_days', 'vendor_invoice_max_mb'))
  UNION ALL
  SELECT 9, 'V09 vendor-progress bucket exists (private)',
         to_regclass('storage.buckets') IS NULL
         OR EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'vendor-progress' AND NOT public)
  UNION ALL
  SELECT 10, 'V10 schema version is 4.11.0',
         (SELECT value #>> '{}' LIKE '4.11.0%' FROM public.financial_settings WHERE setting_key = 'schema_version')
)
SELECT seq, check_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY seq;
