-- ============================================================================
-- BluOnX Financial Automation — Phase 8
-- 002  VERIFY CASH FLOW (read-only). Every row must say PASS.
-- ============================================================================
WITH checks AS (
  SELECT 1 AS seq, 'F01 new tables with RLS' AS check_id,
         (SELECT count(*) = 2 FROM pg_class WHERE relrowsecurity
            AND oid IN (to_regclass('public.budget_line_date_changes'), to_regclass('public.line_date_proposals'))) AS ok
  UNION ALL
  SELECT 2, 'F02 procedures exist',
         to_regprocedure('public.fn_project_cash_inputs(uuid)') IS NOT NULL
         AND to_regprocedure('public.fn_replace_cash_forecast(uuid, jsonb)') IS NOT NULL
         AND to_regprocedure('public.fn_propose_line_end_date(uuid, uuid, date, uuid)') IS NOT NULL
         AND to_regprocedure('public.fn_decide_line_date_proposal(uuid, uuid, boolean, text)') IS NOT NULL
         AND to_regprocedure('public.fn_close_accounting_month(date, uuid, text)') IS NOT NULL
  UNION ALL
  SELECT 3, 'F03 audit, company-item and closed-month triggers exist',
         (SELECT count(*) = 4 FROM pg_trigger WHERE NOT tgisinternal
            AND tgname IN ('trg_budget_lines_audit_dates', 'trg_budget_line_date_changes_immutable',
                           'trg_company_cash_items_entry', 'trg_cash_flow_entries_closed_period'))
  UNION ALL
  SELECT 4, 'F04 view v_cash_flow exists', to_regclass('public.v_cash_flow') IS NOT NULL
  UNION ALL
  SELECT 5, 'F05 every company cash item in an open month has its cash-flow row',
         NOT EXISTS (SELECT 1 FROM public.company_cash_items i
                      WHERE i.deleted_at IS NULL AND i.amount > 0
                        AND NOT EXISTS (SELECT 1 FROM public.cash_flow_entries c WHERE c.company_cash_item_id = i.id)
                        AND NOT EXISTS (SELECT 1 FROM public.accounting_periods a
                                         WHERE a.period_month = i.period_month AND a.status = 'closed'))
  UNION ALL
  SELECT 6, 'F06 procedures only callable by the backend',
         NOT has_function_privilege('authenticated', 'public.fn_replace_cash_forecast(uuid, jsonb)', 'EXECUTE')
         AND has_function_privilege('service_role', 'public.fn_replace_cash_forecast(uuid, jsonb)', 'EXECUTE')
  UNION ALL
  SELECT 7, 'F07 default payment terms set',
         EXISTS (SELECT 1 FROM public.financial_settings WHERE setting_key = 'default_payment_terms_days')
  UNION ALL
  SELECT 8, 'F08 schema version is 4.9.0',
         (SELECT value #>> '{}' LIKE '4.9.0%' FROM public.financial_settings WHERE setting_key = 'schema_version')
)
SELECT seq, check_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY seq;
