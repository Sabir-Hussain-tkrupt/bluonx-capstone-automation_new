# Plan v1.1 — client feedback for phases 1-9 (v4.12.0)

Run in the Supabase SQL editor, in order:

1. `001_v1_1_feedback.sql`: the schema change. It runs in one transaction and is safe to run again.
2. `002_verify_v1_1_feedback.sql`: every row must say **PASS** (17 checks).

`099_rollback_v1_1_feedback.sql` is for dev only. It puts the v4.11 rules back and deletes the land dates,
land payment details, acreage and closing costs.

Needs every earlier financial migration, Phase B (vendor progress) included. If one was skipped, 001 stops
with "does not contain the expected text".

After running it, restart the backend. The daily long-tail job then also sends the land date reminders.

## What changes

| Area | Change |
|---|---|
| Settings | `alert_tolerance_points` (5), `status_watch_points` (0), `status_at_risk_points` (5), `checkpoint_escalation_emails` (empty = all executives), `land_reminder_days` ([30, 7, 1]) |
| Land | `land_closings.actual_closing_cost`, `settlement_reference`; new table `land_critical_dates`; land payments on `payment_approvals` (`land_disbursement_type`, `payee_name`, `land_closing_id`) and `fn_request_land_disbursement` |
| Property tax | `parcel_acres`, `sold_acres` (the sold % can be entered as acres) |
| Cash flow | new item type `reimbursement`, bucket `reimbursements` (TIF / CID / NID, impact fee credits); billing method and retainage passed to the forecast |
| On hold | payments and finance handoffs are no longer blocked; new bid packages, awards and variances still are |
| Variances | rejecting cancels the line and returns the full amount to contingency; the creator of an invoice variance is the person who uploaded the invoice |
| Groundbreaking | contingency at groundbreaking is recorded when bidding is marked complete; approved top-ups after it raise the base |
| Payments | every payment needs a second approval by a different internal employee; land payments need an executive; the finance handoff carries the business entity |
| Speed | index `idx_land_closings_line` for the budget list |
