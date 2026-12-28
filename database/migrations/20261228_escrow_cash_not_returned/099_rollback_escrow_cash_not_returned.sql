-- ============================================================================
-- BluOnX — Cash escrows / HOA: part of the cash is not returned
-- 099  ROLLBACK — DEV ONLY
-- ============================================================================
-- Sets every escrow back to "all cash returned": the "cash not returned" lines
-- go to $0 (money back to contingency) and the percentage is cleared. The
-- columns, the line subtype and the function edits stay; with 0 % everywhere
-- they change nothing, and the backend keeps working. To remove the columns
-- completely you would also have to restore the earlier function definitions.
-- ============================================================================

BEGIN;

SELECT set_config('bluonx.financial_write', 'on', TRUE);
UPDATE public.escrows SET kept_percent = 0 WHERE kept_percent <> 0;
SELECT private.fin_set_long_tail_amount(e.kept_line_id, 0, e.created_by, 'Rollback: escrow cash returned in full')
  FROM public.escrows e WHERE e.kept_line_id IS NOT NULL;

UPDATE public.financial_settings SET value = '"4.13.0 (rolled back from 4.14.0)"'::jsonb
 WHERE setting_key = 'schema_version';

COMMIT;
