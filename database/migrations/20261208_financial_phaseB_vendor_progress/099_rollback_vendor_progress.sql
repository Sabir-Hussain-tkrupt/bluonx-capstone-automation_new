-- ============================================================================
-- BluOnX Financial Automation — Phase B
-- 099  ROLLBACK VENDOR PROGRESS & INVOICES — DEV ONLY
-- ============================================================================
-- Deletes every progress report, photo record and vendor invoice. Payment
-- approvals already created from agreed invoices are kept (they belong to the
-- Phase 6 chain). Files in the vendor-progress bucket are not deleted.
-- ============================================================================

BEGIN;

DROP VIEW IF EXISTS public.v_vendor_progress;
DROP VIEW IF EXISTS public.v_contract_progress;
DROP FUNCTION IF EXISTS public.fn_review_progress_report(UUID, UUID, TEXT, NUMERIC, TEXT);
DROP FUNCTION IF EXISTS public.fn_submit_vendor_invoice(UUID, TEXT, TEXT, DATE, TEXT, TEXT);
DROP FUNCTION IF EXISTS public.fn_record_progress_report(UUID, NUMERIC, TEXT, UUID, UUID, UUID, UUID, JSONB, DATE, JSONB);
DROP FUNCTION IF EXISTS private.vp_billing(UUID);
DROP TABLE IF EXISTS public.vendor_invoices;
DROP TABLE IF EXISTS public.vendor_progress_photos;
DROP TABLE IF EXISTS public.vendor_progress_reports;
DROP TABLE IF EXISTS public.vendor_progress_links;
DROP TRIGGER IF EXISTS trg_contracts_terms_from_award ON public.contracts;
DROP FUNCTION IF EXISTS private.fn_contract_terms_from_award();
ALTER TABLE public.contracts DROP CONSTRAINT IF EXISTS chk_contracts_billing_method;
ALTER TABLE public.contracts DROP COLUMN IF EXISTS billing_method;
ALTER TABLE public.awards DROP CONSTRAINT IF EXISTS chk_awards_billing_method;
ALTER TABLE public.awards DROP CONSTRAINT IF EXISTS chk_awards_retainage_percent;
ALTER TABLE public.awards DROP CONSTRAINT IF EXISTS chk_awards_payment_terms_days;
ALTER TABLE public.awards DROP COLUMN IF EXISTS billing_method;
ALTER TABLE public.awards DROP COLUMN IF EXISTS retainage_percent;
ALTER TABLE public.awards DROP COLUMN IF EXISTS payment_terms_days;
DELETE FROM public.financial_settings
 WHERE setting_key IN ('default_retainage_percent', 'vendor_progress_link_days', 'vendor_invoice_max_mb');
UPDATE public.financial_settings
   SET value = '"4.10.0 (20261207_financial_phase9_owner_dashboard)"'::jsonb
 WHERE setting_key = 'schema_version';
-- The email_type CHECK keeps the four new values (harmless; the superset rule).

COMMIT;
