-- ============================================================================
-- BluOnX — Send project documents outside bidding
-- 099  ROLLBACK — DEV ONLY
-- ============================================================================
-- Deletes the history of sent documents; links already emailed stop working.
-- The project documents themselves are not touched. The 'document_share'
-- email type stays allowed (harmless).
-- ============================================================================

BEGIN;

DROP TABLE IF EXISTS public.document_share_files;
DROP TABLE IF EXISTS public.document_shares;
DELETE FROM public.financial_settings WHERE setting_key = 'document_share_link_days';
UPDATE public.financial_settings SET value = '"4.12.0 (rolled back from 4.13.0)"'::jsonb
 WHERE setting_key = 'schema_version';

COMMIT;
