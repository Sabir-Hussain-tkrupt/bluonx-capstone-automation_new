-- ============================================================================
-- BluOnX Financial Automation — Phase 8 · Module 8
-- 001  CASH FLOW FORECASTING (schema change script)
-- ============================================================================
-- Version:  4.9.0
-- Date:     December 4, 2026
-- Requires: Phases 1-7 (last: 20261128_financial_phase7_long_tail)
-- Engine:   PostgreSQL 15+ (Supabase)
-- ============================================================================
--
-- WHAT THIS SCRIPT DOES
--   8.1 fn_project_cash_inputs: one read of everything the Python cash engine
--       (app/services/cash_schedule.py) needs; fn_replace_cash_forecast writes
--       its result into OPEN months only (closed months are never touched).
--       The engine now owns every forecast row, so the Phase 7 long-tail cash
--       refresh becomes a no-op.
--   8.3 budget_line_date_changes: every line date change is audited (trigger).
--       line_date_proposals: a milestone reschedule proposes a new line end
--       date; the project manager confirms it (fn_decide_line_date_proposal).
--   8.5 Company cash items keep their own cash_flow_entries row (trigger), so
--       a closed month locks them too.
--   8.6 v_cash_flow: every entry with project, line, month, quarter and year.
--
-- SAFETY: additive / CREATE OR REPLACE, idempotent, one transaction.
-- Rows written: the schema_version marker; existing company cash items get
-- their cash-flow row (open months only).
-- ============================================================================

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

DO $$
BEGIN
  IF to_regprocedure('public.fn_save_escrow(uuid, uuid, uuid, jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Phases 1 to 7 must be applied first.';
  END IF;
END $$;

-- ============================================================================
-- SECTION A: TABLES
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.budget_line_date_changes (
  id              UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  change_no       BIGINT        GENERATED ALWAYS AS IDENTITY UNIQUE,
  budget_line_id  UUID          NOT NULL REFERENCES public.budget_lines(id) ON DELETE RESTRICT,
  project_id      UUID          NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  old_start_date  DATE,
  old_end_date    DATE,
  new_start_date  DATE,
  new_end_date    DATE,
  source          VARCHAR(20)   NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'milestone', 'contract', 'system')),
  reason          TEXT,
  actor_user_id   UUID          REFERENCES public.users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_budget_line_date_changes_line ON public.budget_line_date_changes (budget_line_id, change_no);
COMMENT ON TABLE public.budget_line_date_changes IS 'Audit of every change to a budget line''s start / end date (append-only).';

CREATE OR REPLACE FUNCTION public.fn_block_date_change_mutation()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'The date-change audit is append-only.' USING ERRCODE = 'PT403';
END;
$$;
DROP TRIGGER IF EXISTS trg_budget_line_date_changes_immutable ON public.budget_line_date_changes;
CREATE TRIGGER trg_budget_line_date_changes_immutable BEFORE UPDATE OR DELETE ON public.budget_line_date_changes
  FOR EACH ROW EXECUTE FUNCTION public.fn_block_date_change_mutation();

CREATE TABLE IF NOT EXISTS public.line_date_proposals (
  id                UUID          PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_line_id    UUID          NOT NULL REFERENCES public.budget_lines(id) ON DELETE RESTRICT,
  project_id        UUID          NOT NULL REFERENCES public.projects(id) ON DELETE RESTRICT,
  milestone_id      UUID          REFERENCES public.milestones(id) ON DELETE SET NULL,
  current_end_date  DATE,
  proposed_end_date DATE          NOT NULL,
  reason            TEXT,
  status            VARCHAR(10)   NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'superseded')),
  proposed_by       UUID          REFERENCES public.users(id) ON DELETE SET NULL,
  decided_by        UUID          REFERENCES public.users(id) ON DELETE SET NULL,
  decided_at        TIMESTAMPTZ,
  decision_note     TEXT,
  created_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ   NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_line_date_proposals_project ON public.line_date_proposals (project_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS uq_line_date_proposals_one_pending ON public.line_date_proposals (budget_line_id) WHERE status = 'pending';
COMMENT ON TABLE public.line_date_proposals IS 'New line end dates proposed by milestone reschedules (e.g. weather delays). The project manager accepts or rejects; accepting moves the line and re-spreads its cash.';
DROP TRIGGER IF EXISTS trg_line_date_proposals_updated_at ON public.line_date_proposals;
CREATE TRIGGER trg_line_date_proposals_updated_at BEFORE UPDATE ON public.line_date_proposals
  FOR EACH ROW EXECUTE FUNCTION public.fn_set_updated_at();

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['budget_line_date_changes', 'line_date_proposals'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.%I FROM authenticated', t);
    EXECUTE format('GRANT SELECT ON TABLE public.%I TO authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_authenticated', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO authenticated USING ((SELECT private.is_active_user()))',
                   t || '_select_authenticated', t);
  END LOOP;
END $$;


-- ============================================================================
-- SECTION B: 8.3 DATE CHANGE AUDIT
-- ============================================================================
-- source / reason come from the procedure that changes the dates
-- (bluonx.date_source / bluonx.date_reason); a direct edit is 'manual'.
CREATE OR REPLACE FUNCTION public.fn_audit_line_dates()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.anticipated_start_date IS NOT DISTINCT FROM OLD.anticipated_start_date
     AND NEW.anticipated_end_date IS NOT DISTINCT FROM OLD.anticipated_end_date THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.budget_line_date_changes (budget_line_id, project_id, old_start_date, old_end_date,
                                               new_start_date, new_end_date, source, reason, actor_user_id)
  VALUES (NEW.id, NEW.project_id, OLD.anticipated_start_date, OLD.anticipated_end_date,
          NEW.anticipated_start_date, NEW.anticipated_end_date,
          COALESCE(NULLIF(current_setting('bluonx.date_source', TRUE), ''),
                   CASE WHEN NEW.contract_id IS DISTINCT FROM OLD.contract_id THEN 'contract' ELSE 'manual' END),
          NULLIF(current_setting('bluonx.date_reason', TRUE), ''), NEW.updated_by);
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_budget_lines_audit_dates ON public.budget_lines;
CREATE TRIGGER trg_budget_lines_audit_dates
  AFTER UPDATE OF anticipated_start_date, anticipated_end_date ON public.budget_lines
  FOR EACH ROW EXECUTE FUNCTION public.fn_audit_line_dates();


-- ============================================================================
-- SECTION C: 8.3 MILESTONE RESCHEDULE → PROPOSED LINE END DATE
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_propose_line_end_date(p_task_id UUID, p_milestone_id UUID, p_new_end DATE, p_actor UUID)
RETURNS UUID LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_line public.budget_lines;
  v_id   UUID;
BEGIN
  SELECT * INTO v_line FROM public.budget_lines
   WHERE task_id = p_task_id AND deleted_at IS NULL LIMIT 1;
  -- Only a delay past the line's end needs a new line date.
  IF NOT FOUND OR p_new_end IS NULL OR (v_line.anticipated_end_date IS NOT NULL AND p_new_end <= v_line.anticipated_end_date) THEN
    RETURN NULL;
  END IF;
  UPDATE public.line_date_proposals SET status = 'superseded'
   WHERE budget_line_id = v_line.id AND status = 'pending';
  INSERT INTO public.line_date_proposals (budget_line_id, project_id, milestone_id, current_end_date,
                                          proposed_end_date, reason, proposed_by)
  VALUES (v_line.id, v_line.project_id, p_milestone_id, v_line.anticipated_end_date, p_new_end,
          'Milestone rescheduled', p_actor)
  RETURNING id INTO v_id;
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_decide_line_date_proposal(p_id UUID, p_actor UUID, p_accept BOOLEAN, p_note TEXT)
RETURNS SETOF public.line_date_proposals LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  v_p    public.line_date_proposals;
  v_line public.budget_lines;
BEGIN
  IF NOT (private.user_has_role(p_actor, 'project_manager') OR private.user_has_role(p_actor, 'admin')) THEN
    RAISE EXCEPTION 'Only a project manager or admin can confirm a new line date.' USING ERRCODE = 'PT403';
  END IF;
  SELECT * INTO v_p FROM public.line_date_proposals WHERE id = p_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Proposal not found' USING ERRCODE = 'PT404';
  END IF;
  PERFORM private.fin_lock_project(v_p.project_id, FALSE, FALSE);
  SELECT * INTO v_p FROM public.line_date_proposals WHERE id = p_id FOR UPDATE;
  IF v_p.status <> 'pending' THEN
    RAISE EXCEPTION 'This proposal is already %.', v_p.status USING ERRCODE = 'PT409';
  END IF;

  IF p_accept THEN
    PERFORM set_config('bluonx.date_source', 'milestone', TRUE);
    PERFORM set_config('bluonx.date_reason', COALESCE(NULLIF(btrim(COALESCE(p_note, '')), ''), v_p.reason), TRUE);
    UPDATE public.budget_lines
       SET anticipated_end_date = v_p.proposed_end_date,
           anticipated_start_date = CASE WHEN anticipated_start_date > v_p.proposed_end_date
                                         THEN v_p.proposed_end_date ELSE anticipated_start_date END,
           updated_by = p_actor
     WHERE id = v_p.budget_line_id RETURNING * INTO v_line;
    PERFORM set_config('bluonx.date_source', '', TRUE);
    PERFORM set_config('bluonx.date_reason', '', TRUE);
  END IF;

  UPDATE public.line_date_proposals
     SET status = CASE WHEN p_accept THEN 'accepted' ELSE 'rejected' END,
         decided_by = p_actor, decided_at = NOW(), decision_note = NULLIF(btrim(COALESCE(p_note, '')), '')
   WHERE id = p_id RETURNING * INTO v_p;
  RETURN NEXT v_p;
END;
$$;


-- ============================================================================
-- SECTION D: 8.1 ENGINE INPUT AND OUTPUT
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_project_cash_inputs(p_project UUID)
RETURNS JSONB LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH closed AS (
    SELECT period_month FROM public.accounting_periods WHERE status = 'closed'
  )
  SELECT jsonb_build_object(
    'project_id', p.id,
    'budget_status', p.budget_status,
    'default_terms', COALESCE((SELECT (value #>> '{}')::int FROM public.financial_settings
                                WHERE setting_key = 'default_payment_terms_days'), 30),
    'closed_months', COALESCE((SELECT jsonb_agg(period_month ORDER BY period_month) FROM closed), '[]'::jsonb),
    'lines', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', b.id, 'type', b.line_type, 'subtype', b.line_subtype, 'name', b.name,
               'amount', b.budget_amount, 'start', b.anticipated_start_date, 'end', b.anticipated_end_date,
               'terms', COALESCE(c.payment_terms_days, b.payment_terms_days), 'bucket', b.cash_bucket))
        FROM public.budget_lines b
        LEFT JOIN LATERAL (SELECT * FROM private.fin_line_contract(b.id)) c ON TRUE
       WHERE b.project_id = p.id AND b.deleted_at IS NULL), '[]'::jsonb),
    'payments', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', pa.id, 'line_id', pa.budget_line_id, 'amount', pa.amount,
                                          'date', pa.expected_payment_date))
        FROM public.payment_approvals pa
       WHERE pa.project_id = p.id AND pa.status IN ('approved', 'sent_to_finance')
         AND pa.expected_payment_date IS NOT NULL), '[]'::jsonb),
    'closings', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('id', lc.id, 'line_id', lc.budget_line_id, 'amount', lc.amount,
                                          'date', COALESCE(lc.actual_closing_date, lc.planned_closing_date)))
        FROM public.land_closings lc
       WHERE lc.project_id = p.id AND lc.status <> 'cancelled'), '[]'::jsonb),
    'escrows', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'id', e.id, 'name', e.name, 'form', e.security_form, 'secured', e.secured_amount, 'status', e.status,
               'posted', e.posted_date, 'release', COALESCE(e.released_date, e.expected_release_date),
               'premium_line_id', e.premium_line_id, 'repair_line_id', e.repair_line_id,
               'premium_date', COALESCE(e.posted_date, e.created_at::date),
               'repair_date', COALESCE(e.signoff_date, e.inspection_date, e.expected_release_date, e.posted_date,
                                       e.created_at::date)))
        FROM public.escrows e
       WHERE e.project_id = p.id AND e.deleted_at IS NULL AND e.status <> 'cancelled'), '[]'::jsonb),
    'taxes', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'line_id', t.budget_line_id, 'amount',
               COALESCE(t.actual_amount, round(t.estimated_amount * (100 - COALESCE(t.sold_portion_percent, 0)) / 100, 2)),
               'date', COALESCE(t.paid_at, t.due_date, make_date(t.tax_year, 12, 31)),
               'label', format('%s %s #%s', t.jurisdiction, t.tax_year, t.installment_number)))
        FROM public.property_taxes t
       WHERE t.project_id = p.id AND t.status <> 'cancelled' AND t.budget_line_id IS NOT NULL), '[]'::jsonb),
    -- What closed months already hold: never re-scheduled.
    'closed_by_line', COALESCE((
      SELECT jsonb_object_agg(x.budget_line_id, x.total) FROM (
        SELECT c.budget_line_id, SUM(c.amount) AS total FROM public.cash_flow_entries c
         WHERE c.project_id = p.id AND c.budget_line_id IS NOT NULL AND c.direction = 'out'
           AND c.period_month IN (SELECT period_month FROM closed)
         GROUP BY c.budget_line_id) x), '{}'::jsonb),
    'closed_keys', COALESCE((
      SELECT jsonb_agg(DISTINCT concat_ws(':',
               CASE WHEN c.payment_approval_id IS NOT NULL THEN 'payment:' || c.payment_approval_id
                    WHEN c.land_closing_id IS NOT NULL THEN 'closing:' || c.land_closing_id
                    WHEN c.escrow_id IS NOT NULL AND c.budget_line_id IS NULL THEN 'escrow:' || c.escrow_id || ':' || c.direction
               END))
        FROM public.cash_flow_entries c
       WHERE c.project_id = p.id AND c.period_month IN (SELECT period_month FROM closed)
         AND (c.payment_approval_id IS NOT NULL OR c.land_closing_id IS NOT NULL
              OR (c.escrow_id IS NOT NULL AND c.budget_line_id IS NULL))), '[]'::jsonb)
  )
  FROM public.projects p WHERE p.id = p_project AND p.deleted_at IS NULL;
$$;

COMMENT ON FUNCTION public.fn_project_cash_inputs(UUID) IS
  'Everything app/services/cash_schedule.py needs for one project, read in one statement.';

-- Replace the project's forecast / expected rows in OPEN months with the engine's.
CREATE OR REPLACE FUNCTION public.fn_replace_cash_forecast(p_project UUID, p_rows JSONB)
RETURNS INT LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE v_n INT;
BEGIN
  PERFORM private.fin_lock_project(p_project, FALSE, FALSE);
  DELETE FROM public.cash_flow_entries c
   WHERE c.project_id = p_project AND c.entry_kind IN ('forecast', 'expected') AND c.company_cash_item_id IS NULL
     AND NOT EXISTS (SELECT 1 FROM public.accounting_periods a WHERE a.period_month = c.period_month AND a.status = 'closed');

  INSERT INTO public.cash_flow_entries (project_id, budget_line_id, land_closing_id, escrow_id, payment_approval_id,
                                        period_month, direction, cash_bucket, amount, entry_kind, source_note)
  SELECT p_project, (r ->> 'line_id')::uuid, (r ->> 'closing_id')::uuid, (r ->> 'escrow_id')::uuid,
         (r ->> 'payment_id')::uuid, (r ->> 'month')::date, r ->> 'direction', r ->> 'bucket',
         (r ->> 'amount')::numeric, r ->> 'kind', r ->> 'note'
    FROM jsonb_array_elements(p_rows) r
   WHERE (r ->> 'amount')::numeric > 0
     AND NOT EXISTS (SELECT 1 FROM public.accounting_periods a
                      WHERE a.period_month = (r ->> 'month')::date AND a.status = 'closed');
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END;
$$;

-- The engine owns every forecast row now (escrows and taxes included).
CREATE OR REPLACE FUNCTION private.fin_refresh_long_tail_cash(p_project UUID)
RETURNS VOID LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  -- Phase 8: cash_schedule.py writes the escrow and tax rows (fn_replace_cash_forecast).
  RETURN;
END;
$$;


-- ============================================================================
-- SECTION E: 8.5 COMPANY CASH ITEMS → CASH FLOW
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_company_cash_item_entry()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.period_month IS NOT DISTINCT FROM OLD.period_month
     AND NEW.amount IS NOT DISTINCT FROM OLD.amount AND NEW.direction IS NOT DISTINCT FROM OLD.direction
     AND NEW.cash_bucket IS NOT DISTINCT FROM OLD.cash_bucket AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at
     AND NEW.project_id IS NOT DISTINCT FROM OLD.project_id AND NEW.description IS NOT DISTINCT FROM OLD.description THEN
    RETURN NULL;
  END IF;
  -- The closed-month guard on cash_flow_entries blocks changes to a closed month.
  DELETE FROM public.cash_flow_entries WHERE company_cash_item_id = NEW.id;
  IF NEW.deleted_at IS NULL AND NEW.amount > 0 THEN
    INSERT INTO public.cash_flow_entries (project_id, company_cash_item_id, period_month, direction, cash_bucket,
                                          amount, entry_kind, source_note)
    VALUES (NEW.project_id, NEW.id, NEW.period_month, NEW.direction, NEW.cash_bucket, NEW.amount,
            'forecast', NEW.description);
  END IF;
  RETURN NULL;
END;
$$;
DROP TRIGGER IF EXISTS trg_company_cash_items_entry ON public.company_cash_items;
CREATE TRIGGER trg_company_cash_items_entry
  AFTER INSERT OR UPDATE ON public.company_cash_items
  FOR EACH ROW EXECUTE FUNCTION public.fn_company_cash_item_entry();

INSERT INTO public.cash_flow_entries (project_id, company_cash_item_id, period_month, direction, cash_bucket,
                                      amount, entry_kind, source_note)
SELECT i.project_id, i.id, i.period_month, i.direction, i.cash_bucket, i.amount, 'forecast', i.description
  FROM public.company_cash_items i
 WHERE i.deleted_at IS NULL AND i.amount > 0
   AND NOT EXISTS (SELECT 1 FROM public.cash_flow_entries c WHERE c.company_cash_item_id = i.id)
   AND NOT EXISTS (SELECT 1 FROM public.accounting_periods a WHERE a.period_month = i.period_month AND a.status = 'closed');


-- ============================================================================
-- SECTION F: 8.6 ROLL-UP READ SURFACE
-- ============================================================================
CREATE OR REPLACE VIEW public.v_cash_flow
WITH (security_invoker = true) AS
SELECT c.id, c.project_id, p.name AS project_name, p.business_entity,
       c.budget_line_id, b.name AS line_name, b.line_type,
       c.escrow_id, c.land_closing_id, c.payment_approval_id, c.company_cash_item_id,
       ci.item_type AS company_item_type,
       c.period_month,
       date_trunc('quarter', c.period_month)::date AS period_quarter,
       date_trunc('year', c.period_month)::date AS period_year,
       c.direction, c.cash_bucket, c.amount,
       CASE WHEN c.direction = 'in' THEN c.amount ELSE -c.amount END AS signed_amount,
       c.entry_kind, c.source_note,
       COALESCE(a.status = 'closed', FALSE) AS month_closed
  FROM public.cash_flow_entries c
  LEFT JOIN public.projects p ON p.id = c.project_id
  LEFT JOIN public.budget_lines b ON b.id = c.budget_line_id
  LEFT JOIN public.company_cash_items ci ON ci.id = c.company_cash_item_id
  LEFT JOIN public.accounting_periods a ON a.period_month = c.period_month
 WHERE p.id IS NULL OR p.deleted_at IS NULL;

COMMENT ON VIEW public.v_cash_flow IS
  'Every cash-flow entry with its project, line, month / quarter / year, bucket and direction. Roll up line → project → all projects. security_invoker = true.';


-- ============================================================================
-- SECTION G: PRIVILEGES
-- ============================================================================
REVOKE ALL ON public.v_cash_flow FROM PUBLIC, anon;
GRANT SELECT ON public.v_cash_flow TO service_role;

REVOKE ALL ON FUNCTION public.fn_block_date_change_mutation()                        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_audit_line_dates()                                  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_company_cash_item_entry()                           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_propose_line_end_date(uuid, uuid, date, uuid)        FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_decide_line_date_proposal(uuid, uuid, boolean, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_project_cash_inputs(uuid)                           FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_replace_cash_forecast(uuid, jsonb)                   FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_propose_line_end_date(uuid, uuid, date, uuid)     TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_decide_line_date_proposal(uuid, uuid, boolean, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_project_cash_inputs(uuid)                        TO service_role;
GRANT EXECUTE ON FUNCTION public.fn_replace_cash_forecast(uuid, jsonb)                TO service_role;


-- ============================================================================
-- SECTION H: VERSION MARKER
-- ============================================================================
INSERT INTO public.financial_settings (setting_key, value, description)
VALUES ('schema_version', '"4.9.0 (20261204_financial_phase8_cash_flow)"'::jsonb,
        'Last financial migration applied to this database. Written by the migration itself.')
ON CONFLICT (setting_key) DO UPDATE SET value = EXCLUDED.value;

COMMIT;
