-- 4.17.0 verification: every row must say PASS.
SELECT 1 AS check_no, 'audit view exists' AS check_name,
       CASE WHEN to_regclass('public.v_financial_audit_trail') IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS result
UNION ALL
SELECT 2, 'audit view is security_invoker',
       CASE WHEN EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.v_financial_audit_trail'::regclass
                          AND 'security_invoker=true' = ANY (reloptions)) THEN 'PASS' ELSE 'FAIL' END
UNION ALL
SELECT 3, 'audit view reads',
       CASE WHEN (SELECT count(*) >= 0 FROM public.v_financial_audit_trail) THEN 'PASS' ELSE 'FAIL' END
UNION ALL
SELECT 4, 'no financial table left open to every active user',
       CASE WHEN NOT EXISTS (
         SELECT 1 FROM pg_policies
          WHERE schemaname = 'public'
            AND tablename IN ('budget_lines','contingency_ledger','contingency_buckets','payment_approvals',
                              'payment_approval_events','variance_lines','variance_events','escrows',
                              'escrow_events','financial_alerts','financial_settings','accounting_periods')
            AND policyname LIKE '%\_select\_authenticated') THEN 'PASS' ELSE 'FAIL' END
UNION ALL
SELECT 5, 'financial-role read policies in place',
       CASE WHEN (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND policyname LIKE '%\_select\_financial') >= 12
            THEN 'PASS' ELSE 'FAIL' END
UNION ALL
SELECT 6, 'version marker 4.17.0',
       CASE WHEN (SELECT value #>> '{}' FROM public.financial_settings WHERE setting_key = 'schema_version') LIKE '4.17.0%'
            THEN 'PASS' ELSE 'FAIL' END
ORDER BY 1;
