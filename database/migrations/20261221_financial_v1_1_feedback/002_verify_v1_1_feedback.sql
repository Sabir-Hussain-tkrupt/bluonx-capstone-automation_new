-- ============================================================================
-- BluOnX Financial Automation — Plan v1.1 client feedback (phases 1-9)
-- 002  VERIFY (read-only). Every row must say PASS.
-- ============================================================================
WITH checks AS (
  SELECT 1 AS seq, 'V01 new settings exist' AS check_id,
         (SELECT count(*) = 5 FROM public.financial_settings
           WHERE setting_key IN ('alert_tolerance_points', 'status_watch_points', 'status_at_risk_points',
                                 'checkpoint_escalation_emails', 'land_reminder_days')) AS ok
  UNION ALL
  SELECT 2, 'V02 land closing cost and settlement reference',
         (SELECT count(*) = 2 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'land_closings'
             AND column_name IN ('actual_closing_cost', 'settlement_reference'))
  UNION ALL
  SELECT 3, 'V03 land critical dates table with RLS, read-only for the app',
         EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass('public.land_critical_dates') AND relrowsecurity)
         AND has_table_privilege('authenticated', 'public.land_critical_dates', 'SELECT')
         AND NOT has_table_privilege('authenticated', 'public.land_critical_dates', 'INSERT')
  UNION ALL
  SELECT 4, 'V04 land disbursement columns on payments',
         (SELECT count(*) = 3 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'payment_approvals'
             AND column_name IN ('land_disbursement_type', 'payee_name', 'land_closing_id'))
  UNION ALL
  SELECT 5, 'V05 land disbursement procedure, backend only',
         to_regprocedure('public.fn_request_land_disbursement(uuid, uuid, text, numeric, text, uuid, text)') IS NOT NULL
         AND NOT has_function_privilege('authenticated',
               'public.fn_request_land_disbursement(uuid, uuid, text, numeric, text, uuid, text)', 'EXECUTE')
  UNION ALL
  SELECT 6, 'V06 property tax acres',
         (SELECT count(*) = 2 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'property_taxes' AND column_name IN ('parcel_acres', 'sold_acres'))
  UNION ALL
  SELECT 7, 'V07 reimbursements allowed in cash flow',
         EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cci_item_type_v11'
                  AND pg_get_constraintdef(oid) LIKE '%reimbursement%')
         AND EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_cfe_bucket_v11'
                  AND pg_get_constraintdef(oid) LIKE '%reimbursements%')
  UNION ALL
  SELECT 8, 'V08 land reminder email type allowed',
         EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_email_log_email_type'
                  AND pg_get_constraintdef(oid) LIKE '%land_critical_date_reminder%')
  UNION ALL
  SELECT 9, 'V09 payments no longer blocked by a hold',
         NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname IN ('trg_payment_approvals_block_on_hold_ins', 'trg_payment_approvals_block_on_hold_upd',
                                       'trg_finance_handoffs_block_on_hold'))
         AND pg_get_functiondef('public.fn_request_payment'::regproc) LIKE '%fin_lock_project(v_line.project_id, FALSE, FALSE)%'
  UNION ALL
  SELECT 10, 'V10 rejected variance returns to contingency',
         pg_get_functiondef('public.fn_reject_variance'::regproc) LIKE '%variance_cancelled%'
  UNION ALL
  SELECT 11, 'V11 groundbreaking set at bidding complete',
         pg_get_functiondef('public.fn_complete_bidding'::regproc) LIKE '%contingency_at_groundbreaking%'
  UNION ALL
  SELECT 12, 'V12 two internal approvals on every payment',
         pg_get_functiondef('public.fn_payment_approval_step'::regproc) LIKE '%second approval by a different internal employee%'
  UNION ALL
  SELECT 13, 'V13 health inputs carry the thresholds',
         pg_get_functiondef('public.fn_project_health_inputs'::regproc) LIKE '%at_risk_points%'
  UNION ALL
  SELECT 14, 'V14 cash inputs carry billing method and retainage',
         pg_get_functiondef('public.fn_project_cash_inputs'::regproc) LIKE '%''billing''%'
  UNION ALL
  SELECT 15, 'V15 payments view shows land type and business entity',
         (SELECT count(*) = 2 FROM information_schema.columns
           WHERE table_schema = 'public' AND table_name = 'v_payment_approvals'
             AND column_name IN ('land_disbursement_type', 'business_entity'))
  UNION ALL
  SELECT 16, 'V16 budget tab index on land closings',
         to_regclass('public.idx_land_closings_line') IS NOT NULL
  UNION ALL
  SELECT 17, 'V17 schema version is 4.12.0',
         (SELECT value #>> '{}' LIKE '4.12.0%' FROM public.financial_settings WHERE setting_key = 'schema_version')
)
SELECT seq, check_id, CASE WHEN ok THEN 'PASS' ELSE 'FAIL' END AS result FROM checks ORDER BY seq;
