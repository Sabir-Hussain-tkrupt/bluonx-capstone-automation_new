-- ============================================================================
-- BluOnX — Send project documents outside bidding
-- 001  SCHEMA CHANGE SCRIPT
-- ============================================================================
-- Version:  4.13.0
-- Date:     December 22, 2026
-- Requires: 20261221_financial_v1_1_feedback (v4.12.0)
-- Engine:   PostgreSQL 15+ (Supabase)
-- ============================================================================
--
-- WHAT THIS SCRIPT DOES
--   Client request (meeting of Dec 2026): send a set of plans to a vendor, or
--   to anyone by email address, without a bid package.
--   * document_shares: one row per recipient (vendor or plain email), with a
--     private download link (token hash) that expires (default 30 days).
--   * document_share_files: which project documents each send includes.
--   * Email type 'document_share'; setting 'document_share_link_days'.
--   Backend-only tables: the app reads them through the API, so the token
--   hashes are never visible to app users.
--
-- SAFETY: additive / idempotent, one transaction.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.document_shares (
  id               UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       UUID          NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  vendor_id        UUID          REFERENCES public.vendors(id) ON DELETE SET NULL,
  recipient_email  VARCHAR(255)  NOT NULL,
  recipient_name   VARCHAR(255),
  subject          VARCHAR(255)  NOT NULL,
  message          TEXT,
  token_hash       VARCHAR(255)  NOT NULL UNIQUE,
  expires_at       TIMESTAMPTZ   NOT NULL,
  sent_by          UUID          REFERENCES public.users(id) ON DELETE SET NULL,
  email_log_id     UUID          REFERENCES public.email_log(id) ON DELETE SET NULL,
  first_opened_at  TIMESTAMPTZ,
  last_opened_at   TIMESTAMPTZ,
  download_count   INTEGER       NOT NULL DEFAULT 0 CHECK (download_count >= 0),
  revoked_at       TIMESTAMPTZ,
  revoked_by       UUID          REFERENCES public.users(id) ON DELETE SET NULL,
  created_at       TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_document_shares_email CHECK (position('@' IN recipient_email) > 1)
);

CREATE INDEX IF NOT EXISTS idx_document_shares_project ON public.document_shares (project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_document_shares_vendor  ON public.document_shares (vendor_id) WHERE vendor_id IS NOT NULL;

COMMENT ON TABLE public.document_shares IS
  'Project documents sent outside bidding: one row per recipient (a vendor or any email address). The emailed link (token_hash) lets the recipient download the files without logging in until expires_at, unless revoked.';

CREATE TABLE IF NOT EXISTS public.document_share_files (
  share_id             UUID  NOT NULL REFERENCES public.document_shares(id) ON DELETE CASCADE,
  project_document_id  UUID  NOT NULL REFERENCES public.project_documents(id) ON DELETE CASCADE,
  PRIMARY KEY (share_id, project_document_id)
);

CREATE INDEX IF NOT EXISTS idx_document_share_files_document ON public.document_share_files (project_document_id);

COMMENT ON TABLE public.document_share_files IS
  'The project documents included in a document share. A deleted document simply drops out of the share.';

-- Backend only (service_role). Token hashes stay out of reach of app users.
ALTER TABLE public.document_shares      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_share_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.document_shares      FROM anon, authenticated;
REVOKE ALL ON TABLE public.document_share_files FROM anon, authenticated;
GRANT ALL ON TABLE public.document_shares      TO service_role;
GRANT ALL ON TABLE public.document_share_files TO service_role;

-- Setting: how long a link works.
INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('document_share_link_days', '30'::jsonb,
        'Sent documents: how many days the emailed download link works (1-90).')
ON CONFLICT (setting_key) DO NOTHING;

-- Email type.
DO $$
DECLARE
  v_def  TEXT;
  v_list TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def FROM pg_constraint WHERE conname = 'chk_email_log_email_type';
  IF v_def IS NOT NULL AND v_def NOT LIKE '%''document_share''%' THEN
    SELECT string_agg(quote_literal(x), ', ' ORDER BY x) INTO v_list FROM (
      SELECT DISTINCT unnest(regexp_matches(v_def, '''([a-z_]+)''', 'g')) AS x
      UNION SELECT 'document_share'
      UNION SELECT DISTINCT email_type FROM public.email_log) s;
    ALTER TABLE public.email_log DROP CONSTRAINT chk_email_log_email_type;
    EXECUTE format('ALTER TABLE public.email_log ADD CONSTRAINT chk_email_log_email_type CHECK (email_type IN (%s)) NOT VALID', v_list);
    ALTER TABLE public.email_log VALIDATE CONSTRAINT chk_email_log_email_type;
  END IF;
END $$;

-- ============================================================================
-- VERSION MARKER
-- ============================================================================
INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('schema_version', '"4.13.0 (20261222_document_shares)"'::jsonb,
        'Last financial migration applied to this database. Written by the migration itself.')
ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;

COMMIT;
