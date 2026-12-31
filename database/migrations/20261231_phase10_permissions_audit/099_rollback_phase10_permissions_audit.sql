-- Rollback 4.17.0: back to "any active user may read" and no audit view.
BEGIN;
DROP VIEW IF EXISTS public.v_financial_audit_trail;
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'budget_templates', 'budget_template_lines', 'budget_lines', 'land_closings',
    'contingency_buckets', 'contingency_ledger', 'variance_lines', 'variance_events',
    'payment_approvals', 'payment_approval_events', 'escrows', 'escrow_defects',
    'escrow_events', 'jurisdictions', 'property_taxes', 'accounting_periods',
    'financial_settings', 'financial_alerts', 'approval_delegations',
    'budget_line_date_changes', 'line_date_proposals', 'land_critical_dates',
    'vendor_progress_reports', 'vendor_progress_photos', 'vendor_invoices'
  ] LOOP
    IF to_regclass('public.' || t) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_financial', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_authenticated', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT private.is_active_user()))',
                   t || '_select_authenticated', t);
  END LOOP;
END $$;
UPDATE public.financial_settings SET value = '"4.16.0 (20261231_bond_completed)"'::jsonb WHERE setting_key = 'schema_version';
COMMIT;
