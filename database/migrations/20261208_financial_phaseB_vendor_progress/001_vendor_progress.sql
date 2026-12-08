-- ============================================================================
-- BluOnX Financial Automation — Phase B · Module B
-- 001  VENDOR PROGRESS % AND INVOICE REQUESTS (schema change script)
-- ============================================================================
-- Version:  4.11.0
-- Date:     December 8, 2026
-- Requires: Phases 1-9 (last: 20261207_financial_phase9_owner_dashboard)
-- Engine:   PostgreSQL 15+ (Supabase)
-- ============================================================================
--
-- WHAT THIS SCRIPT DOES
--   B.1 Billing terms on awards and contracts (progress billing or bill on
--       completion, retainage %, payment terms), copied from the award to the
--       contract when the contract is created. New tables: vendor_progress_links
--       (secure email links), vendor_progress_reports, vendor_progress_photos,
--       vendor_invoices. Email types, settings, the vendor-progress bucket.
--   B.2 fn_record_progress_report: a vendor (through a link) or staff records
--       the % complete. 100% completes the contract's open milestones.
--   B.3 fn_submit_vendor_invoice: the system works out every amount (gross,
--       retainage, net), never more than 100% of the contract, one open
--       invoice per contract.
--   B.4 fn_review_progress_report: agree, adjust the % or reject. Agreeing
--       creates the payment approval (progress, final or retainage release)
--       through fn_request_payment, so it follows the existing chain.
--   B.6 v_contract_progress / v_vendor_progress: what the screens read.
--
-- SAFETY: additive / CREATE OR REPLACE, idempotent, one transaction.
-- Rows written: settings (never overwritten), the bucket and the version marker.
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
BEGIN
  IF to_regclass('public.project_health_snapshots') IS NULL
     OR to_regprocedure('public.fn_request_payment(uuid, uuid, text, numeric, text)') IS NULL THEN
    RAISE EXCEPTION 'Phases 1 to 9 must be applied first.';
  END IF;
END $$;

-- ============================================================================
-- SECTION A: BILLING TERMS (awards → contracts)
-- ============================================================================
ALTER TABLE public.awards    ADD COLUMN IF NOT EXISTS billing_method     VARCHAR(20) NOT NULL DEFAULT 'progress';
ALTER TABLE public.awards    ADD COLUMN IF NOT EXISTS retainage_percent  DECIMAL(5,2);
ALTER TABLE public.awards    ADD COLUMN IF NOT EXISTS payment_terms_days INTEGER;
ALTER TABLE public.contracts ADD COLUMN IF NOT EXISTS billing_method     VARCHAR(20) NOT NULL DEFAULT 'progress';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_awards_billing_method') THEN
    ALTER TABLE public.awards ADD CONSTRAINT chk_awards_billing_method
      CHECK (billing_method IN ('progress', 'on_completion'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_awards_retainage_percent') THEN
    ALTER TABLE public.awards ADD CONSTRAINT chk_awards_retainage_percent
      CHECK (retainage_percent IS NULL OR retainage_percent BETWEEN 0 AND 100);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_awards_payment_terms_days') THEN
    ALTER TABLE public.awards ADD CONSTRAINT chk_awards_payment_terms_days
      CHECK (payment_terms_days IS NULL OR payment_terms_days BETWEEN 0 AND 365);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_contracts_billing_method') THEN
    ALTER TABLE public.contracts ADD CONSTRAINT chk_contracts_billing_method
      CHECK (billing_method IN ('progress', 'on_completion'));
  END IF;
END $$;

COMMENT ON COLUMN public.awards.billing_method     IS 'progress = the vendor may invoice part of the contract as work is done; on_completion = one invoice at 100%. Copied to the contract.';
COMMENT ON COLUMN public.awards.retainage_percent  IS 'Retainage % chosen on the award form. Copied to contracts.retainage_percent.';
COMMENT ON COLUMN public.awards.payment_terms_days IS 'Payment terms (days) chosen on the award form. Copied to contracts.payment_terms_days.';
COMMENT ON COLUMN public.contracts.billing_method  IS 'progress = partial invoices allowed as work is done; on_completion = one invoice at 100%.';

CREATE OR REPLACE FUNCTION private.fn_contract_terms_from_award()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_award public.awards;
BEGIN
  SELECT * INTO v_award FROM public.awards WHERE id = NEW.award_id;
  IF FOUND THEN
    IF NEW.billing_method IS NULL OR NEW.billing_method = 'progress' THEN
      NEW.billing_method := COALESCE(v_award.billing_method, 'progress');
    END IF;
    NEW.retainage_percent  := COALESCE(NEW.retainage_percent, v_award.retainage_percent);
    NEW.payment_terms_days := COALESCE(NEW.payment_terms_days, v_award.payment_terms_days);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_contracts_terms_from_award ON public.contracts;
CREATE TRIGGER trg_contracts_terms_from_award
  BEFORE INSERT ON public.contracts
  FOR EACH ROW EXECUTE FUNCTION private.fn_contract_terms_from_award();


-- ============================================================================
-- SECTION B: TABLES
-- ============================================================================

-- B.1 Secure email links (same security as milestone check-ins: the raw token
-- is only in the email, its SHA-256 hash is stored; opening the link records
-- nothing, only an explicit submit does; one submit per link).
CREATE TABLE IF NOT EXISTS public.vendor_progress_links (
  id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id        UUID          NOT NULL REFERENCES public.contracts(id) ON DELETE CASCADE,
  vendor_contact_id  UUID          NOT NULL REFERENCES public.vendor_contacts(id) ON DELETE RESTRICT,
  requested_by       UUID          REFERENCES public.users(id) ON DELETE SET NULL,
  request_note       TEXT,
  token_hash         VARCHAR(255)  NOT NULL UNIQUE,
  expires_at         TIMESTAMPTZ   NOT NULL,
  first_opened_at    TIMESTAMPTZ,
  submitted_at       TIMESTAMPTZ,
  revoked_at         TIMESTAMPTZ,
  email_log_id       UUID          REFERENCES public.email_log(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_vendor_progress_links_contract ON public.vendor_progress_links (contract_id, created_at DESC);
COMMENT ON TABLE  public.vendor_progress_links              IS 'Emailed links to the vendor progress page. Valid = not submitted, not revoked, before expires_at. requested_by NULL = the vendor asked for the link themselves.';
COMMENT ON COLUMN public.vendor_progress_links.token_hash   IS 'SHA-256 of the raw token. The raw token exists only in the email.';
COMMENT ON COLUMN public.vendor_progress_links.submitted_at IS 'Set by fn_record_progress_report. One submit per link.';

-- B.2 Progress reports (vendor or staff), reviewed by a field manager.
CREATE TABLE IF NOT EXISTS public.vendor_progress_reports (
  id                 UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id        UUID          NOT NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
  project_id         UUID          NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  task_id            UUID          NOT NULL REFERENCES public.tasks(id) ON DELETE RESTRICT,
  milestone_id       UUID          REFERENCES public.milestones(id) ON DELETE SET NULL,
  link_id            UUID          REFERENCES public.vendor_progress_links(id) ON DELETE SET NULL,
  source             VARCHAR(10)   NOT NULL CHECK (source IN ('vendor', 'staff')),
  vendor_contact_id  UUID          REFERENCES public.vendor_contacts(id) ON DELETE SET NULL,
  entered_by         UUID          REFERENCES public.users(id) ON DELETE RESTRICT,
  reported_percent   DECIMAL(5,2)  NOT NULL CHECK (reported_percent BETWEEN 0 AND 100),
  note               TEXT,
  status             VARCHAR(12)   NOT NULL DEFAULT 'submitted'
                                   CHECK (status IN ('submitted', 'agreed', 'adjusted', 'rejected', 'superseded')),
  agreed_percent     DECIMAL(5,2)  CHECK (agreed_percent IS NULL OR agreed_percent BETWEEN 0 AND 100),
  reviewed_by        UUID          REFERENCES public.users(id) ON DELETE RESTRICT,
  reviewed_at        TIMESTAMPTZ,
  review_note        TEXT,
  created_at         TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_vpr_source CHECK (
    (source = 'vendor' AND vendor_contact_id IS NOT NULL) OR (source = 'staff' AND entered_by IS NOT NULL)),
  CONSTRAINT chk_vpr_agreed CHECK (status NOT IN ('agreed', 'adjusted') OR agreed_percent IS NOT NULL),
  CONSTRAINT chk_vpr_rejected CHECK (status <> 'rejected' OR (reviewed_by IS NOT NULL AND btrim(COALESCE(review_note, '')) <> ''))
);
CREATE INDEX IF NOT EXISTS idx_vpr_contract ON public.vendor_progress_reports (contract_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vpr_project  ON public.vendor_progress_reports (project_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_vpr_one_open ON public.vendor_progress_reports (contract_id) WHERE status = 'submitted';
COMMENT ON TABLE  public.vendor_progress_reports                IS 'Vendor % complete per contract. Reported by the vendor (link) or entered by staff; a field manager agrees, adjusts or rejects. The latest agreed % is the physical progress used by the contingency check.';
COMMENT ON COLUMN public.vendor_progress_reports.reported_percent IS 'Cumulative % of the contract work complete, as reported.';
COMMENT ON COLUMN public.vendor_progress_reports.agreed_percent   IS 'The % the reviewer agreed (= reported) or adjusted to.';

CREATE TABLE IF NOT EXISTS public.vendor_progress_photos (
  id             UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id      UUID          NOT NULL REFERENCES public.vendor_progress_reports(id) ON DELETE CASCADE,
  storage_path   TEXT          NOT NULL,
  file_name      VARCHAR(255)  NOT NULL,
  content_type   VARCHAR(100),
  size_bytes     BIGINT,
  created_at     TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_vpp_report ON public.vendor_progress_photos (report_id);
COMMENT ON TABLE public.vendor_progress_photos IS 'Photos attached to a progress report (vendor-progress bucket).';

-- B.3 Vendor invoices: amounts always calculated by the system.
CREATE TABLE IF NOT EXISTS public.vendor_invoices (
  id                   UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  contract_id          UUID          NOT NULL REFERENCES public.contracts(id) ON DELETE RESTRICT,
  project_id           UUID          NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  budget_line_id       UUID          NOT NULL REFERENCES public.budget_lines(id) ON DELETE RESTRICT,
  vendor_id            UUID          NOT NULL REFERENCES public.vendors(id) ON DELETE RESTRICT,
  report_id            UUID          NOT NULL UNIQUE REFERENCES public.vendor_progress_reports(id) ON DELETE RESTRICT,
  invoice_kind         VARCHAR(20)   NOT NULL CHECK (invoice_kind IN ('progress', 'final', 'retainage_release')),
  invoice_number       VARCHAR(100)  NOT NULL CHECK (btrim(invoice_number) <> ''),
  invoice_date         DATE,
  claimed_percent      DECIMAL(5,2)  CHECK (claimed_percent IS NULL OR claimed_percent BETWEEN 0 AND 100),
  gross_amount         DECIMAL(15,2) NOT NULL CHECK (gross_amount > 0),
  retainage_amount     DECIMAL(15,2) NOT NULL DEFAULT 0 CHECK (retainage_amount >= 0),
  net_amount           DECIMAL(15,2) NOT NULL CHECK (net_amount > 0),
  file_path            TEXT          NOT NULL,
  file_name            VARCHAR(255)  NOT NULL,
  source               VARCHAR(10)   NOT NULL CHECK (source IN ('vendor', 'staff')),
  status               VARCHAR(12)   NOT NULL DEFAULT 'submitted'
                                     CHECK (status IN ('submitted', 'agreed', 'adjusted', 'rejected')),
  agreed_percent       DECIMAL(5,2),
  payment_approval_id  UUID          UNIQUE REFERENCES public.payment_approvals(id) ON DELETE RESTRICT,
  reviewed_by          UUID          REFERENCES public.users(id) ON DELETE RESTRICT,
  reviewed_at          TIMESTAMPTZ,
  review_note          TEXT,
  created_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_vi_net CHECK (net_amount = gross_amount - retainage_amount),
  CONSTRAINT chk_vi_agreed CHECK (status NOT IN ('agreed', 'adjusted') OR payment_approval_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_vi_contract ON public.vendor_invoices (contract_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uq_vi_one_open ON public.vendor_invoices (contract_id) WHERE status = 'submitted';
CREATE UNIQUE INDEX IF NOT EXISTS uq_vi_vendor_number ON public.vendor_invoices (vendor_id, lower(btrim(invoice_number)))
  WHERE status <> 'rejected';
COMMENT ON TABLE  public.vendor_invoices                  IS 'Vendor payment requests (partial, final or retainage release). Amounts are worked out by fn_submit_vendor_invoice, re-worked on review, and never exceed 100% of the contract. Agreed invoices create a payment approval.';
COMMENT ON COLUMN public.vendor_invoices.claimed_percent  IS 'Cumulative % the invoice bills up to (NULL for a retainage release).';
COMMENT ON COLUMN public.vendor_invoices.file_path        IS 'Vendor invoice PDF in the vendor-progress bucket. Attached to the finance hand-off email.';

DROP TRIGGER IF EXISTS trg_vendor_invoices_updated_at ON public.vendor_invoices;
CREATE TRIGGER trg_vendor_invoices_updated_at
  BEFORE UPDATE ON public.vendor_invoices
  FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();


-- ============================================================================
-- SECTION C: EMAIL TYPES (widen the CHECK to a superset, as in Phase 1)
-- ============================================================================
DO $$
DECLARE
  v_planned  TEXT[] := ARRAY[
    'bid_invitation', 'bid_reminder', 'award_notification', 'decline_notification',
    'milestone_alert', 'general',
    'payment_approval_request', 'payment_approved', 'payment_rejected',
    'finance_handoff', 'finance_daily_summary',
    'contingency_alert', 'contingency_escalation', 'contingency_top_up',
    'long_tail_reserve_alert', 'bidding_checkpoint',
    'property_tax_reminder', 'bond_renewal_reminder', 'owner_weekly_summary',
    -- Phase B
    'vendor_progress_request', 'vendor_progress_received', 'vendor_invoice_received', 'vendor_progress_decision'
  ];
  v_existing TEXT[];
  v_list     TEXT;
  r          RECORD;
BEGIN
  SELECT array_agg(DISTINCT email_type) INTO v_existing FROM public.email_log;
  SELECT string_agg(quote_literal(x), ', ' ORDER BY x) INTO v_list
    FROM (SELECT DISTINCT unnest(v_planned || COALESCE(v_existing, '{}'::text[])) AS x) s;
  FOR r IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.email_log'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) ILIKE '%email_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.email_log DROP CONSTRAINT %I', r.conname);
  END LOOP;
  EXECUTE format('ALTER TABLE public.email_log ADD CONSTRAINT chk_email_log_email_type CHECK (email_type IN (%s)) NOT VALID', v_list);
  EXECUTE 'ALTER TABLE public.email_log VALIDATE CONSTRAINT chk_email_log_email_type';
END $$;


-- ============================================================================
-- SECTION D: BILLING POSITION OF A CONTRACT
-- ============================================================================
-- Contract value = the awarded budget line's committed amount (what
-- fn_request_payment pays against). Billed = every live payment on that line.
CREATE OR REPLACE FUNCTION private.vp_billing(p_contract_id UUID)
RETURNS TABLE (
  budget_line_id      UUID,
  contract_value      NUMERIC,
  billed_to_date      NUMERIC,
  pending_invoice     NUMERIC,
  left_to_bill        NUMERIC,
  retainage_held      NUMERIC,
  retainage_released  NUMERIC,
  agreed_percent      NUMERIC
)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH c AS (SELECT * FROM public.contracts WHERE id = p_contract_id),
  line AS (
    SELECT b.id, b.committed_amount
      FROM public.budget_lines b, c
     WHERE b.line_type = 'bid_activity' AND b.deleted_at IS NULL
       AND (b.contract_id = c.id OR (b.contract_id IS NULL AND b.award_id = c.award_id))
     ORDER BY (b.contract_id = c.id) DESC NULLS LAST, b.created_at
     LIMIT 1
  ),
  pa AS (
    SELECT COALESCE(SUM(COALESCE(p.gross_amount, p.amount)) FILTER (WHERE p.payment_kind <> 'retainage_release'), 0) AS billed,
           COALESCE(SUM(COALESCE(p.retainage_amount, 0)) FILTER (WHERE p.payment_kind <> 'retainage_release'), 0) AS held,
           COALESCE(SUM(p.amount) FILTER (WHERE p.payment_kind = 'retainage_release'), 0) AS released
      FROM public.payment_approvals p, line
     WHERE p.budget_line_id = line.id AND p.status NOT IN ('rejected', 'cancelled')
  ),
  inv AS (
    SELECT COALESCE(SUM(v.gross_amount) FILTER (WHERE v.invoice_kind <> 'retainage_release'), 0) AS pending
      FROM public.vendor_invoices v WHERE v.contract_id = p_contract_id AND v.status = 'submitted'
  ),
  agreed AS (
    SELECT r.agreed_percent FROM public.vendor_progress_reports r
     WHERE r.contract_id = p_contract_id AND r.status IN ('agreed', 'adjusted')
     ORDER BY r.reviewed_at DESC NULLS LAST, r.created_at DESC LIMIT 1
  )
  SELECT line.id,
         COALESCE(line.committed_amount, (SELECT contract_amount FROM c)),
         pa.billed,
         inv.pending,
         GREATEST(COALESCE(line.committed_amount, (SELECT contract_amount FROM c)) - pa.billed - inv.pending, 0),
         pa.held - pa.released,
         pa.released,
         (SELECT agreed_percent FROM agreed)
    FROM (SELECT 1) one
    LEFT JOIN line ON TRUE
    CROSS JOIN pa
    CROSS JOIN inv;
$$;

COMMENT ON FUNCTION private.vp_billing(UUID) IS
  'Billing position of a contract: value (awarded line), billed to date (live payments), pending vendor invoice, left to bill, retainage held, latest agreed %.';


-- ============================================================================
-- SECTION E: B.2 RECORD A PROGRESS REPORT
-- ============================================================================
-- search_path includes public because transition_milestone() uses unqualified
-- table names and inherits the caller's search_path.
CREATE OR REPLACE FUNCTION public.fn_record_progress_report(
  p_contract_id        UUID,
  p_percent            NUMERIC,
  p_note               TEXT,
  p_milestone_id       UUID,
  p_link_id            UUID,
  p_vendor_contact_id  UUID,
  p_actor              UUID,
  p_photos             JSONB,
  p_today              DATE,
  p_invoice            JSONB DEFAULT NULL
)
RETURNS SETOF public.vendor_progress_reports
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_contract  public.contracts;
  v_link      public.vendor_progress_links;
  v_task      public.tasks;
  v_agreed    NUMERIC;
  v_source    TEXT;
  v_report    public.vendor_progress_reports;
  v_ms        RECORD;
  p           JSONB;
BEGIN
  IF p_percent IS NULL OR p_percent < 0 OR p_percent > 100 THEN
    RAISE EXCEPTION 'Enter a %% complete from 0 to 100.' USING ERRCODE = 'PT422';
  END IF;

  SELECT * INTO v_contract FROM public.contracts WHERE id = p_contract_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Contract not found' USING ERRCODE = 'PT404';
  END IF;
  IF v_contract.status NOT IN ('executed', 'active', 'completed') THEN
    RAISE EXCEPTION 'Progress can be reported once the contract is signed.' USING ERRCODE = 'PT422';
  END IF;

  IF p_link_id IS NOT NULL THEN
    v_source := 'vendor';
    SELECT * INTO v_link FROM public.vendor_progress_links WHERE id = p_link_id FOR UPDATE;
    IF NOT FOUND OR v_link.contract_id <> p_contract_id THEN
      RAISE EXCEPTION 'Link not found' USING ERRCODE = 'PT404';
    END IF;
    IF v_link.revoked_at IS NOT NULL OR v_link.expires_at <= NOW() OR v_link.submitted_at IS NOT NULL THEN
      RAISE EXCEPTION 'This link has already been used or has expired.' USING ERRCODE = 'PT410';
    END IF;
    IF p_vendor_contact_id IS DISTINCT FROM v_link.vendor_contact_id THEN
      RAISE EXCEPTION 'Link not found' USING ERRCODE = 'PT404';
    END IF;
  ELSE
    v_source := 'staff';
    IF p_actor IS NULL OR NOT (private.fin_is_approver(p_actor) OR private.user_has_role(p_actor, 'finance')) THEN
      RAISE EXCEPTION 'Only a field manager, project manager, finance, executive or admin can enter progress.' USING ERRCODE = 'PT403';
    END IF;
  END IF;

  IF p_milestone_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.milestones WHERE id = p_milestone_id AND contract_id = p_contract_id) THEN
    RAISE EXCEPTION 'That milestone is not part of this contract.' USING ERRCODE = 'PT422';
  END IF;

  SELECT b.agreed_percent INTO v_agreed FROM private.vp_billing(p_contract_id) b;
  IF v_agreed IS NOT NULL AND p_percent < v_agreed THEN
    RAISE EXCEPTION 'Progress cannot go below the % already agreed.', v_agreed || '%' USING ERRCODE = 'PT422';
  END IF;
  IF EXISTS (SELECT 1 FROM public.vendor_invoices WHERE contract_id = p_contract_id AND status = 'submitted') THEN
    RAISE EXCEPTION 'A payment request for this contract is waiting for review. It must be reviewed first.' USING ERRCODE = 'PT409';
  END IF;

  -- A newer report replaces one still waiting (without an invoice).
  UPDATE public.vendor_progress_reports SET status = 'superseded'
   WHERE contract_id = p_contract_id AND status = 'submitted';

  SELECT * INTO v_task FROM public.tasks WHERE id = v_contract.task_id;
  INSERT INTO public.vendor_progress_reports (
    contract_id, project_id, task_id, milestone_id, link_id, source, vendor_contact_id, entered_by,
    reported_percent, note
  ) VALUES (
    p_contract_id, v_task.project_id, v_task.id, p_milestone_id, p_link_id, v_source,
    CASE WHEN v_source = 'vendor' THEN p_vendor_contact_id END,
    CASE WHEN v_source = 'staff' THEN p_actor END,
    round(p_percent, 2), NULLIF(btrim(COALESCE(p_note, '')), '')
  ) RETURNING * INTO v_report;

  FOR p IN SELECT * FROM jsonb_array_elements(COALESCE(p_photos, '[]'::jsonb)) LOOP
    INSERT INTO public.vendor_progress_photos (report_id, storage_path, file_name, content_type, size_bytes)
    VALUES (v_report.id, p->>'path', COALESCE(p->>'name', 'photo'), p->>'type', NULLIF(p->>'size', '')::BIGINT);
  END LOOP;

  IF v_source = 'vendor' THEN
    UPDATE public.vendor_progress_links SET submitted_at = NOW() WHERE id = p_link_id;
  END IF;

  -- Payment request in the same transaction: if it is refused, nothing is
  -- recorded and the vendor's link stays usable.
  IF p_invoice IS NOT NULL THEN
    PERFORM public.fn_submit_vendor_invoice(
      v_report.id, p_invoice->>'kind', p_invoice->>'number', NULLIF(p_invoice->>'date', '')::DATE,
      p_invoice->>'path', p_invoice->>'name');
  END IF;

  -- 100%: the work is complete, so the contract's open milestones complete.
  IF p_percent = 100 THEN
    FOR v_ms IN
      SELECT id, status FROM public.milestones
       WHERE contract_id = p_contract_id
         AND status IN ('scheduled', 'in_progress', 'delayed', 'unresponsive')
       ORDER BY sort_order, start_date
    LOOP
      IF v_source = 'vendor' AND v_ms.status IN ('in_progress', 'unresponsive') THEN
        PERFORM public.transition_milestone(
          p_milestone_id => v_ms.id, p_action => 'vendor_completion_yes',
          p_actor_vendor_contact_id => p_vendor_contact_id, p_actual_end_date => p_today,
          p_note => 'Vendor reported 100% complete');
      ELSIF v_source = 'staff' THEN
        PERFORM public.transition_milestone(
          p_milestone_id => v_ms.id, p_action => 'pm_mark_completed',
          p_actor_user_id => p_actor, p_actual_end_date => p_today,
          p_note => 'Progress entered at 100% complete');
      END IF;
    END LOOP;
  END IF;

  RETURN NEXT v_report;
END;
$$;

COMMENT ON FUNCTION public.fn_record_progress_report(UUID, NUMERIC, TEXT, UUID, UUID, UUID, UUID, JSONB, DATE, JSONB) IS
  'Records a % complete for a contract: from a vendor link (p_link_id + contact, one submit per link) or staff (p_actor). Never below the agreed %. Optional p_invoice {kind, number, date, path, name} raises the payment request in the same transaction. 100% completes the contract''s open milestones.';


-- ============================================================================
-- SECTION F: B.3 VENDOR INVOICE (server-side amounts)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_submit_vendor_invoice(
  p_report_id       UUID,
  p_kind            TEXT,
  p_invoice_number  TEXT,
  p_invoice_date    DATE,
  p_file_path       TEXT,
  p_file_name       TEXT
)
RETURNS SETOF public.vendor_invoices
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_report    public.vendor_progress_reports;
  v_contract  public.contracts;
  v_bill      RECORD;
  v_gross     NUMERIC;
  v_ret       NUMERIC := 0;
  v_kind      TEXT;
  v_inv       public.vendor_invoices;
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('progress', 'retainage_release') THEN
    RAISE EXCEPTION 'Choose a progress payment or a retainage release.' USING ERRCODE = 'PT422';
  END IF;
  IF btrim(COALESCE(p_invoice_number, '')) = '' THEN
    RAISE EXCEPTION 'Enter the invoice number.' USING ERRCODE = 'PT422';
  END IF;
  IF btrim(COALESCE(p_file_path, '')) = '' THEN
    RAISE EXCEPTION 'Attach the invoice PDF.' USING ERRCODE = 'PT422';
  END IF;

  SELECT * INTO v_report FROM public.vendor_progress_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Progress report not found' USING ERRCODE = 'PT404';
  END IF;
  IF v_report.status <> 'submitted' THEN
    RAISE EXCEPTION 'This progress report has already been reviewed.' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO v_contract FROM public.contracts WHERE id = v_report.contract_id FOR UPDATE;
  IF EXISTS (SELECT 1 FROM public.vendor_invoices WHERE contract_id = v_contract.id AND status = 'submitted') THEN
    RAISE EXCEPTION 'A payment request for this contract is already waiting for review.' USING ERRCODE = 'PT409';
  END IF;

  SELECT * INTO v_bill FROM private.vp_billing(v_contract.id);
  IF v_bill.budget_line_id IS NULL OR COALESCE(v_bill.contract_value, 0) <= 0 THEN
    RAISE EXCEPTION 'This contract has no awarded budget line to bill against. Please contact the project manager.' USING ERRCODE = 'PT422';
  END IF;

  IF p_kind = 'retainage_release' THEN
    IF v_bill.billed_to_date < v_bill.contract_value THEN
      RAISE EXCEPTION 'Retainage is released once the whole contract has been billed.' USING ERRCODE = 'PT422';
    END IF;
    IF v_bill.retainage_held <= 0 THEN
      RAISE EXCEPTION 'No retainage is held on this contract.' USING ERRCODE = 'PT422';
    END IF;
    v_kind  := 'retainage_release';
    v_gross := v_bill.retainage_held;
  ELSE
    IF v_contract.billing_method = 'on_completion' AND v_report.reported_percent < 100 THEN
      RAISE EXCEPTION 'This contract is billed on completion: a payment can be requested at 100%%.' USING ERRCODE = 'PT422';
    END IF;
    v_kind  := CASE WHEN v_report.reported_percent = 100 THEN 'final' ELSE 'progress' END;
    v_gross := round(v_bill.contract_value * v_report.reported_percent / 100, 2) - v_bill.billed_to_date;
    IF v_kind = 'final' THEN
      v_gross := v_bill.contract_value - v_bill.billed_to_date;
    END IF;
    IF v_gross <= 0 THEN
      RAISE EXCEPTION 'Nothing new to bill: % of % is already billed.', v_bill.billed_to_date, v_bill.contract_value
        USING ERRCODE = 'PT422';
    END IF;
    v_ret := round(v_gross * COALESCE(v_contract.retainage_percent, 0) / 100, 2);
  END IF;

  INSERT INTO public.vendor_invoices (
    contract_id, project_id, budget_line_id, vendor_id, report_id, invoice_kind, invoice_number, invoice_date,
    claimed_percent, gross_amount, retainage_amount, net_amount, file_path, file_name, source
  ) VALUES (
    v_contract.id, v_report.project_id, v_bill.budget_line_id, v_contract.vendor_id, v_report.id, v_kind,
    btrim(p_invoice_number), p_invoice_date,
    CASE WHEN v_kind <> 'retainage_release' THEN v_report.reported_percent END,
    v_gross, v_ret, v_gross - v_ret, p_file_path, COALESCE(NULLIF(btrim(p_file_name), ''), 'invoice.pdf'), v_report.source
  ) RETURNING * INTO v_inv;
  RETURN NEXT v_inv;
EXCEPTION WHEN unique_violation THEN
  RAISE EXCEPTION 'Invoice number % has already been used.', btrim(p_invoice_number) USING ERRCODE = 'PT409';
END;
$$;

COMMENT ON FUNCTION public.fn_submit_vendor_invoice(UUID, TEXT, TEXT, DATE, TEXT, TEXT) IS
  'Payment request on a progress report. Gross = contract value × reported % − billed to date (final = what is left), retainage per contract, net = gross − retainage. Never above 100%; one open request per contract.';


-- ============================================================================
-- SECTION G: B.4 FIELD MANAGER REVIEW → PAYMENT APPROVAL
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_review_progress_report(
  p_report_id  UUID,
  p_actor      UUID,
  p_decision   TEXT,
  p_percent    NUMERIC,
  p_note       TEXT
)
RETURNS SETOF public.vendor_progress_reports
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_report   public.vendor_progress_reports;
  v_inv      public.vendor_invoices;
  v_bill     RECORD;
  v_pct      NUMERIC;
  v_gross    NUMERIC;
  v_kind     TEXT;
  v_pa       public.payment_approvals;
  v_status   TEXT;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('agree', 'adjust', 'reject') THEN
    RAISE EXCEPTION 'Choose agree, adjust or reject.' USING ERRCODE = 'PT422';
  END IF;
  IF NOT private.fin_is_approver(p_actor) THEN
    RAISE EXCEPTION 'Only a field manager, project manager, executive or admin can review progress.' USING ERRCODE = 'PT403';
  END IF;

  SELECT * INTO v_report FROM public.vendor_progress_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Progress report not found' USING ERRCODE = 'PT404';
  END IF;
  IF v_report.status <> 'submitted' THEN
    RAISE EXCEPTION 'This progress report has already been reviewed.' USING ERRCODE = 'PT409';
  END IF;
  SELECT * INTO v_inv FROM public.vendor_invoices WHERE report_id = p_report_id AND status = 'submitted' FOR UPDATE;

  IF p_decision = 'reject' THEN
    IF btrim(COALESCE(p_note, '')) = '' THEN
      RAISE EXCEPTION 'Say why it is rejected: the vendor is told.' USING ERRCODE = 'PT422';
    END IF;
    UPDATE public.vendor_progress_reports
       SET status = 'rejected', reviewed_by = p_actor, reviewed_at = NOW(), review_note = btrim(p_note)
     WHERE id = p_report_id RETURNING * INTO v_report;
    IF v_inv.id IS NOT NULL THEN
      UPDATE public.vendor_invoices
         SET status = 'rejected', reviewed_by = p_actor, reviewed_at = NOW(), review_note = btrim(p_note)
       WHERE id = v_inv.id;
    END IF;
    RETURN NEXT v_report;
    RETURN;
  END IF;

  SELECT * INTO v_bill FROM private.vp_billing(v_report.contract_id);
  v_pct := v_report.reported_percent;
  IF p_decision = 'adjust' THEN
    IF p_percent IS NULL OR p_percent < 0 OR p_percent > 100 THEN
      RAISE EXCEPTION 'Enter the agreed %% from 0 to 100.' USING ERRCODE = 'PT422';
    END IF;
    IF round(p_percent, 2) = v_report.reported_percent THEN
      RAISE EXCEPTION 'That is the reported %%: choose Agree instead.' USING ERRCODE = 'PT422';
    END IF;
    IF btrim(COALESCE(p_note, '')) = '' THEN
      RAISE EXCEPTION 'Say why the %% is adjusted: the vendor is told.' USING ERRCODE = 'PT422';
    END IF;
    IF v_bill.agreed_percent IS NOT NULL AND p_percent < v_bill.agreed_percent THEN
      RAISE EXCEPTION 'Progress cannot go below the % already agreed.', v_bill.agreed_percent || '%' USING ERRCODE = 'PT422';
    END IF;
    v_pct := round(p_percent, 2);
  END IF;
  v_status := CASE WHEN p_decision = 'agree' THEN 'agreed' ELSE 'adjusted' END;

  UPDATE public.vendor_progress_reports
     SET status = v_status, agreed_percent = v_pct, reviewed_by = p_actor, reviewed_at = NOW(),
         review_note = NULLIF(btrim(COALESCE(p_note, '')), '')
   WHERE id = p_report_id RETURNING * INTO v_report;

  IF v_inv.id IS NOT NULL THEN
    -- Re-work the amount at the agreed %; the payment approval re-checks it.
    IF v_inv.invoice_kind = 'retainage_release' THEN
      SELECT * INTO v_pa FROM public.fn_request_payment(v_inv.budget_line_id, p_actor, 'retainage_release', NULL,
        'Vendor invoice ' || v_inv.invoice_number || ' (retainage release)');
    ELSE
      IF v_pct = 100 THEN
        v_kind := 'full';
        v_gross := v_bill.contract_value - v_bill.billed_to_date;
      ELSE
        v_kind := 'progress';
        v_gross := round(v_bill.contract_value * v_pct / 100, 2) - v_bill.billed_to_date;
      END IF;
      IF v_gross <= 0 THEN
        RAISE EXCEPTION 'At % there is nothing new to pay (% is already billed). Reject the payment request instead.',
          v_pct || '%', v_bill.billed_to_date USING ERRCODE = 'PT422';
      END IF;
      SELECT * INTO v_pa FROM public.fn_request_payment(
        v_inv.budget_line_id, p_actor, v_kind,
        CASE WHEN v_kind = 'progress' THEN v_gross * 100 / v_bill.contract_value END,
        'Vendor invoice ' || v_inv.invoice_number || ' (' || v_pct || '% complete)');
    END IF;

    UPDATE public.vendor_invoices
       SET status = v_status, agreed_percent = CASE WHEN invoice_kind <> 'retainage_release' THEN v_pct END,
           invoice_kind = CASE WHEN invoice_kind = 'retainage_release' THEN invoice_kind
                               WHEN v_pct = 100 THEN 'final' ELSE 'progress' END,
           gross_amount = COALESCE(v_pa.gross_amount, v_pa.amount),
           retainage_amount = COALESCE(v_pa.retainage_amount, 0),
           net_amount = v_pa.amount,
           payment_approval_id = v_pa.id,
           reviewed_by = p_actor, reviewed_at = NOW(), review_note = NULLIF(btrim(COALESCE(p_note, '')), '')
     WHERE id = v_inv.id;
  END IF;

  RETURN NEXT v_report;
END;
$$;

COMMENT ON FUNCTION public.fn_review_progress_report(UUID, UUID, TEXT, NUMERIC, TEXT) IS
  'Field manager review: agree, adjust the % (reason required) or reject (reason required). With a payment request, agreeing creates the payment approval (progress, full = final, or retainage release) via fn_request_payment.';


-- ============================================================================
-- SECTION H: READ SURFACE
-- ============================================================================
CREATE OR REPLACE VIEW public.v_contract_progress
WITH (security_invoker = true) AS
SELECT c.id AS contract_id, c.contract_number, c.status AS contract_status, c.billing_method,
       c.retainage_percent, c.payment_terms_days,
       t.project_id, p.name AS project_name, c.task_id, t.name AS task_name,
       c.vendor_id, v.company_name AS vendor_name,
       b.budget_line_id, b.contract_value, b.billed_to_date, b.pending_invoice, b.left_to_bill,
       b.retainage_held, b.retainage_released, b.agreed_percent,
       CASE WHEN b.contract_value > 0 THEN round(b.billed_to_date * 100 / b.contract_value, 2) END AS billed_percent,
       lr.reported_percent AS latest_reported_percent, lr.created_at AS latest_reported_at, lr.status AS latest_status,
       ag.reviewed_at AS agreed_at,
       op.id AS open_report_id, oi.id AS open_invoice_id,
       ms.total AS milestones_total, ms.completed AS milestones_completed
  FROM public.contracts c
  JOIN public.tasks t ON t.id = c.task_id AND t.deleted_at IS NULL
  JOIN public.projects p ON p.id = t.project_id AND p.deleted_at IS NULL
  JOIN public.vendors v ON v.id = c.vendor_id
  CROSS JOIN LATERAL private.vp_billing(c.id) b
  LEFT JOIN LATERAL (SELECT r.reported_percent, r.created_at, r.status FROM public.vendor_progress_reports r
                      WHERE r.contract_id = c.id AND r.status <> 'superseded'
                      ORDER BY r.created_at DESC LIMIT 1) lr ON TRUE
  LEFT JOIN LATERAL (SELECT r.reviewed_at FROM public.vendor_progress_reports r
                      WHERE r.contract_id = c.id AND r.status IN ('agreed', 'adjusted')
                      ORDER BY r.reviewed_at DESC LIMIT 1) ag ON TRUE
  LEFT JOIN public.vendor_progress_reports op ON op.contract_id = c.id AND op.status = 'submitted'
  LEFT JOIN public.vendor_invoices oi ON oi.contract_id = c.id AND oi.status = 'submitted'
  LEFT JOIN LATERAL (SELECT count(*) FILTER (WHERE m.status <> 'cancelled')::INT AS total,
                            count(*) FILTER (WHERE m.status = 'completed')::INT AS completed
                       FROM public.milestones m WHERE m.contract_id = c.id) ms ON TRUE
 WHERE c.status IN ('executed', 'active', 'completed');

COMMENT ON VIEW public.v_contract_progress IS
  'Per signed contract: value, billed to date, pending, left to bill, retainage, latest reported and agreed %, open review. Read by the task screens, the review queue and the contingency check.';

CREATE OR REPLACE VIEW public.v_vendor_progress
WITH (security_invoker = true) AS
SELECT r.id, r.contract_id, c.contract_number, r.project_id, p.name AS project_name, r.task_id, t.name AS task_name,
       c.vendor_id, v.company_name AS vendor_name, r.milestone_id, m.name AS milestone_name,
       r.source, vc.full_name AS vendor_contact_name, r.entered_by, eu.full_name AS entered_by_name,
       r.reported_percent, r.note, r.status, r.agreed_percent,
       r.reviewed_by, ru.full_name AS reviewed_by_name, r.reviewed_at, r.review_note, r.created_at,
       (SELECT count(*)::INT FROM public.vendor_progress_photos ph WHERE ph.report_id = r.id) AS photo_count,
       i.id AS invoice_id, i.invoice_kind, i.invoice_number, i.invoice_date, i.claimed_percent,
       i.gross_amount, i.retainage_amount, i.net_amount, i.status AS invoice_status, i.file_name AS invoice_file_name,
       i.payment_approval_id, pa.status AS payment_status
  FROM public.vendor_progress_reports r
  JOIN public.contracts c ON c.id = r.contract_id
  JOIN public.projects p ON p.id = r.project_id AND p.deleted_at IS NULL
  JOIN public.tasks t ON t.id = r.task_id
  JOIN public.vendors v ON v.id = c.vendor_id
  LEFT JOIN public.milestones m ON m.id = r.milestone_id
  LEFT JOIN public.vendor_contacts vc ON vc.id = r.vendor_contact_id
  LEFT JOIN public.users eu ON eu.id = r.entered_by
  LEFT JOIN public.users ru ON ru.id = r.reviewed_by
  LEFT JOIN public.vendor_invoices i ON i.report_id = r.id
  LEFT JOIN public.payment_approvals pa ON pa.id = i.payment_approval_id;

COMMENT ON VIEW public.v_vendor_progress IS 'Progress reports with their payment request and payment status (review queue and task timeline).';


-- ============================================================================
-- SECTION I: SECURITY
-- ============================================================================
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['vendor_progress_links', 'vendor_progress_reports', 'vendor_progress_photos', 'vendor_invoices'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
  -- Links hold token hashes: backend only (no authenticated read at all).
  REVOKE ALL ON TABLE public.vendor_progress_links FROM authenticated;
  FOREACH t IN ARRAY ARRAY['vendor_progress_reports', 'vendor_progress_photos', 'vendor_invoices'] LOOP
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_authenticated', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT private.is_active_user()))',
      t || '_select_authenticated', t);
  END LOOP;
END $$;

GRANT SELECT ON public.v_contract_progress, public.v_vendor_progress TO authenticated, service_role;

REVOKE ALL ON FUNCTION private.vp_billing(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.vp_billing(UUID) TO authenticated, service_role;
REVOKE ALL ON FUNCTION private.fn_contract_terms_from_award() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_record_progress_report(UUID, NUMERIC, TEXT, UUID, UUID, UUID, UUID, JSONB, DATE, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_submit_vendor_invoice(UUID, TEXT, TEXT, DATE, TEXT, TEXT)                     FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_review_progress_report(UUID, UUID, TEXT, NUMERIC, TEXT)                       FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_record_progress_report(UUID, NUMERIC, TEXT, UUID, UUID, UUID, UUID, JSONB, DATE, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_submit_vendor_invoice(UUID, TEXT, TEXT, DATE, TEXT, TEXT)                     TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_review_progress_report(UUID, UUID, TEXT, NUMERIC, TEXT)                       TO service_role;

-- Storage: private bucket, no client policies (backend + signed URLs only,
-- the same as finance-documents). 25 MB per file: photos and invoice PDFs.
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('vendor-progress', 'vendor-progress', FALSE, 26214400,
            ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'])
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;


-- ============================================================================
-- SECTION J: SETTINGS AND VERSION MARKER
-- ============================================================================
INSERT INTO public.financial_settings (setting_key, value, description) VALUES
  ('default_retainage_percent', '10'::jsonb, 'Retainage % pre-filled on the award form (the PM can change it per award).'),
  ('vendor_progress_link_days', '14'::jsonb, 'How many days a vendor progress link stays valid.'),
  ('vendor_invoice_max_mb',     '25'::jsonb, 'Largest vendor invoice PDF or progress photo, in MB (25 at most).')
ON CONFLICT (setting_key) DO NOTHING;

INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('schema_version', '"4.11.0 (20261208_financial_phaseB_vendor_progress)"'::jsonb,
        'Last financial migration applied to this database. Written by the migration itself.')
ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;

COMMIT;
