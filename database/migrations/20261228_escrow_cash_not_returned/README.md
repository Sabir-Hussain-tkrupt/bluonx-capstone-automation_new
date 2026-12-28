# Cash escrows and HOA: part of the cash is not returned (v4.14.0)

Run in the Supabase SQL editor, in order, after `20261222_document_shares`:

1. `001_escrow_cash_not_returned.sql`: the schema change. It runs in one transaction and is safe to run again.
2. `002_verify_escrow_cash_not_returned.sql`: every row must say **PASS** (9 checks).

`099_rollback_escrow_cash_not_returned.sql` is for dev only (see the notes in the file).

After running it, restart the backend.

## What it changes

| Change | Detail |
|---|---|
| `escrows.kept_percent` | 0-100. The % of a cash escrow's posted cash (or an HOA item's cash) that is used on the works and does not come back. Always 0 for a bond. Existing escrows get 0. |
| `escrows.kept_line_id` | A third long-tail budget line, "Escrow cash not returned: name", created when the % is above 0 |
| Budget | The line holds secured amount x %. Like the premium and repair lines it is funded from contingency (ledger row on a baselined budget) and counts as spent once the escrow is released. Cancelling the escrow or switching it to a bond puts the money back. |
| Cash flow | The full cash still goes out when posted; on release only (100 - %) comes back in |
| `v_escrows` | New columns at the end: `kept_percent`, `kept_line_id`, `kept_line_amount` |
| Line subtype | `escrow_cash_kept` |

Functions changed: `private.fin_sync_escrow` (replaced), and small checked edits to
`fn_save_escrow`, `fin_set_long_tail_amount`, `fn_remove_budget_line`,
`fn_project_health_inputs` and `fn_project_cash_inputs`.
