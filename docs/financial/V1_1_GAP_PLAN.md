# Plan v1.1 review: feedback mapping, gaps in Phases 1–9, and change plan

Date: 17 December 2026
Inputs:
- `new.docx`: client feedback (Sections 3, 4 and 5)
- `PROJECT_PLAN__Financial_Automation.pdf`: plan v1.1 dated 9 December 2026, with yellow highlights
- The code on branch `dev`: the master schema, the backend and the frontend

The plan was built to v1.0. Most of the yellow (v1.1) items were never built, so most gaps below are yellow items.

Status words used below:
- **Done**: built and matches v1.1
- **Partial**: built, but part of v1.1 is missing
- **Wrong**: built, but works differently from v1.1
- **Missing**: not built

---

## Part A: Does the yellow mapping match the client feedback?

### A.1 Section 3: Scope wording changes

| # | Client asked for | Where the plan answers it (yellow) | Verdict |
|---|---|---|---|
| 3.1 | A second internal approver on every payment; amounts above the limit go to the reports-to manager; amounts above the executive threshold also go to an executive | Key objectives; Task 6.3; Phase 6 acceptance criteria | ✅ Mapped. ⚠️ **Task 4.3 still says "Amounts above the field manager limit routed to manager approval"** (not yellow). That is the old rule and contradicts 3.1. Reword it to the 6.3 wording. |
| 3.2 | Land disbursements need two internal approvals, one an executive; record actual closing costs; land stays out of the contingency base | Task 1.2 (land_closings fields); Task 2.3; Task 6.1; Phase 2 and Phase 6 acceptance criteria | ✅ Mapped |
| 3.3 | On hold blocks only new bid packages, awards and variances; payments for work already done carry on | Task 5.4 and its acceptance criterion | ✅ Mapped |
| 3.4 | Define the alert metrics: "contingency at groundbreaking", alert tolerance, watch / at-risk thresholds | Task 3.4 (checkpoint records it); Task 5.1 (definition); Task 5.2 (5-point tolerance); Task 9.2 (thresholds); Assumptions | ✅ Mapped. Near-zero and negative thresholds are still listed as "to confirm" in Client Dependencies, which is fine. |
| 3.5 | A rejected or cancelled variance returns its full amount to contingency | Task 4.2 and its acceptance criterion | ✅ Mapped |
| 3.6 | Define who creates a variance; who the "creator" of an auto variance is | Task 2.6; Task 4.1; Task 4.3 | ✅ Mapped |
| 3.7 | Payment milestones set at project award | Tasks 2.5, 6.1, 8.1, 12.3; acceptance criteria; Assumptions; Client Dependencies | ✅ Mapped |
| 3.8 | **Move the master-project schema (A.1) into Sprint 1, so Phases 2–9 are built phase-aware; re-estimate Phase 11** | Phase 11 is fully yellow, but the sprint plan puts Tasks 11.1–11.5 in **Sprint 5** and Task 11.7 still back-fills the views "built in Phases 2–9" | ❌ **Not mapped.** The client's request was not applied: there is no schema in Sprint 1 and no re-estimate. Either move Task 11.1 into Sprint 1 and lower Task 11.7, or write down why not (Phases 1–9 are already built, so this is now too late to do as asked). |
| 3.9 | **Rename the 14 internal sections "Modules 1–14"; keep "phase" for development phases only** | Nothing | ❌ **Not mapped.** The plan still says "Phase 1 … Phase 14", with "Module N" only as a subtitle. "Phase 11: Project Phases" still mixes both meanings. |
| 3.10 | Recipients held in financial settings and editable by admins; David has left the company | Tasks 3.4, 3.5, 5.2, 9.6, 10.2; Assumptions | ✅ Mapped. The plan no longer names David. ⚠️ The **code** still has "Steve, Tom, Ashleigh and David" in the `owner_summary_emails` setting description; fix the text. |

### A.2 Section 4: Items to add, or to list as out of scope

| # | Item | Where the plan answers it (yellow) | Verdict |
|---|---|---|---|
| 4.1 | Paid-status feedback from finance (please quote) | Optional item O-1 (8h); Task 6.6; Out of Scope | ✅ Mapped as an optional item with a quote |
| 4.2 | Mark Systems upload format | Tools table; Task 6.6; Phase 6 acceptance criterion; Client Dependencies (format and GL mapping by Week 2) | ✅ Mapped |
| 4.3 | Business entity field in Task 1.3, used for filters, exports and the Mark Systems file | Task 1.3; Phase 1 acceptance criterion; Tasks 6.4, 6.6, 9.3, 10.2; Client Dependencies | ✅ Mapped |
| 4.4 | Lien waivers and retainage release (client: "discuss further", prefers adding to scope) | Optional item O-2 (12h); Out of Scope | ✅ Mapped as optional. Confirm with the client that "optional" matches their "discuss further". |
| 4.5 | Land contract critical dates with reminders | Tasks 1.2, 2.3; Phase 2 acceptance criterion | ✅ Mapped |
| 4.6 | Financing | Out of Scope | ✅ Mapped |
| 4.7 | Lot inventory; how 7.4 knows the sold portion | Task 7.4 (entered by finance as % or acreage); Assumptions; Out of Scope | ✅ Mapped |
| 4.8 | Reimbursements, credits, TIF / CID / NID | Task 8.5 (manual cash-in); Phase 8 acceptance criterion; Out of Scope | ✅ Mapped |
| 4.9 | Shared costs split across phases | Out of Scope | ✅ Mapped |
| 4.10 | Vendor change orders as DocuSign amendments | Out of Scope | ✅ Mapped |

### A.3 Section 5: Acceptance criteria

| # | Criterion | Where | Verdict |
|---|---|---|---|
| 5.1 | Dashboard under 2 s with 25 projects / 2,000 lines | Phase 9 acceptance criteria; Task 13.x (load test) | ✅ |
| 5.2 | Usable without training, using the quick-start sheet | Phase 9 acceptance criteria; Phase 14 has the quick-start sheets (not yellow, already there) | ✅ |
| 5.3 | UAT script with the discovery examples | Phase 13 | ✅ |
| 5.4 | Bug severity defined | Phase 13 acceptance criterion | ✅ |
| 5.5 | Old Willow, Karst, Stillwater and Junction reconcile to the cent | Phase 14 task and acceptance criterion | ✅ |
| 5.6 | Mark Systems export imports cleanly | Phase 6 acceptance criterion | ✅ |

### A.4 Summary of the mapping check
- **Not mapped (2):** 3.8 (schema in Sprint 1 and Phase 11 re-estimate) and 3.9 (Modules vs Phases naming).
- **Leftover old wording (1):** Task 4.3, "above the field manager limit routed to manager", contradicts 3.1.
- **Small fix in code:** remove David from the owner summary setting description.
- Everything else in Sections 3, 4 and 5 is mapped correctly.
- Phases 11 and 12 are yellow as whole new phases from the Addendum, not from this feedback. Phase 12 (vendor progress %) is already built.

---

## Part B: What is actually missing or wrong in Phases 1–9

### Phase 1: Data foundation, roles, schema

| Item | Status | What the code does today | What v1.1 wants |
|---|---|---|---|
| 1.2 `land_closings` actual closing cost and settlement statement reference | **Missing** | The table has acres, amount, planned and actual date, status and notes only | Add `actual_closing_cost` and `settlement_reference` (plus a settlement statement file) |
| 1.2 Land critical dates per deal | **Missing** | Nothing | Due-diligence end, earnest money non-refundable date, extension deadlines, closing dates |
| 1.3 `projects.business_entity` | **Partial** | The column exists. It can only be set from **Budget → Contingency health → Setup**, which shows only after the budget is baselined | Set from the project itself (see Part C) |
| 1.3 Roles, user_roles, is_employee, reports_to, approval_limit, backup approver | Done | | |
| 1.6 Invite with several roles and an external flag | Done | | |

### Phase 2: Budget structure

| Item | Status | Today | v1.1 |
|---|---|---|---|
| 2.3 Land disbursement approvals (earnest money, extension payments, closing funds): two internal approvals, one an executive | **Missing** | Land lines are payment-exempt by a database rule (`line_type IN ('land', …)` must be `is_payment_exempt`). No approval record exists for the largest wires. | Land payments go through Payments with a forced executive step |
| 2.3 Actual closing costs recorded against each closing | **Missing** | | Fields on each closing; shown in the Land closings modal |
| 2.3 Critical dates and reminder emails | **Missing** | No table and no job | New table, UI on the land line, daily job using the scheduler, email template |
| 2.5 Payment milestones set at award | **Partial** | Phase B added billing method (progress or on completion), retainage % and payment terms on the award, carried to the contract and DocuSign | v1.1 also mentions stages (e.g. "50% of grading"). The vendor-% flow covers progress billing. **Confirm with the client** that billing method + retainage + vendor % is enough, or whether named stages are needed. |
| 2.6 Over-allowance variance: the **uploader** is its creator and cannot approve it | **Wrong** | `fn_categorise_internal_invoice` sets `created_by` = the person who **categorises** the invoice, who may not be the uploader | `created_by` = `internal_invoices.uploaded_by` |
| 2.6 Manual variances only by field managers, managers and admins | Done | `CREATE_ROLES` = field_manager and project_manager; admins pass every role check | |
| 2.8 Budget import / export | Done | | |

### Phase 3: Contingency engine

| Item | Status | Today | v1.1 |
|---|---|---|---|
| 3.4 The checkpoint records contingency at groundbreaking | **Wrong** | Groundbreaking is a **separate "Record groundbreaking" button** (`fn_record_groundbreaking`), not part of "Mark bidding complete" | Marking bidding complete stores the contingency at groundbreaking. Remove the separate step or make it automatic. |
| 3.4 Low contingency escalates to the executives configured in settings | **Partial** | Emails every user with the executive role, plus finance | Use a recipients list in financial settings (default: the executive role) |
| 3.5 Top-up: executive only; finance and sales notified from settings | Done | | |

### Phase 4: Variances

| Item | Status | Today | v1.1 |
|---|---|---|---|
| 4.2 A **rejected** variance returns its full amount to contingency | **Wrong** | `fn_reject_variance` rejects the payment and the variance but **keeps the money on the variance line**: the line goes back to the field manager to rework. Only **cancel** returns money. | Reject = final: return the full amount to contingency with a ledger row. The field manager raises a new variance if still needed. |
| 4.2 Cancel returns the full amount | Done | | |
| 4.3 The creator cannot approve | Done | It also needs the 2.6 fix for invoice variances | |
| 4.3 "Above the field manager limit routed to manager" | Plan wording | Code follows this old rule | Follow 6.3 (see Phase 6) |

### Phase 5: Health guardrail

| Item | Status | Today | v1.1 |
|---|---|---|---|
| 5.1 Contingency at groundbreaking = checkpoint balance **plus executive top-ups after it** | **Missing** | Top-ups don't change `contingency_at_groundbreaking`, so a top-up after groundbreaking makes "contingency left %" read **above 100%** and hides real problems | `fn_approve_contingency_top_up` adds the approved amount to `contingency_at_groundbreaking` when groundbreaking is already recorded |
| 5.1 Agreed vendor % as physical progress | Done | Phase B | |
| 5.2 Alert tolerance (default 5 points) | **Wrong** | The alert fires when contingency left % < work left % with **no tolerance** | Alert only when the gap is **more than** the tolerance in financial settings |
| 5.2 Near-zero and negative recipients per severity | Done | Settings: warning / urgent / critical emails | |
| 5.4 On hold | **Wrong** | Triggers block new **payment approvals, every approval step and finance hand-offs** on a held project, plus bid packages, awards and variances | Block only new bid packages, awards and variances. **Let payments continue** for work done before the hold, and approvals already in progress. |
| 5.5 Daily sweep, alert emails | Done | | |

### Phase 6: Payments and finance hand-off

| Item | Status | Today | v1.1 |
|---|---|---|---|
| 6.1 Approve for payment on land disbursements | **Missing** | Land is payment-exempt | Allowed on earnest money, extension and closing-fund lines |
| 6.1 Land: two internal approvals, one an executive | **Missing** | | Forced executive step for every land payment, whatever the amount |
| 6.3 **Every** payment needs a second internal employee | **Wrong** | `payment_rules.py`: "internal and within their limit: **approved (one approver)**" | Field confirmation, then always a different internal approver. Above the approver's limit it goes to the reports-to manager; above the executive threshold, also to an executive. |
| 6.3 Backup approver | Done | | |
| 6.4 PO PDF shows the business entity | **Missing** | `po_pdf.py` has no entity | Add "Blu OnX / Capstone" to the PO |
| 6.6 Hand-off email and daily summary show the business entity | **Missing** | Not in `finance_handoff` or the daily summary | Add it |
| 6.6 Mark Systems export with GL mapping | **Missing** | A **QuickBooks** CSV export exists (`to_quickbooks`, "QuickBooks expense account" setting) | Mark Systems format. **Blocked: waiting for the client's upload format and GL mapping.** |
| 6.1 Progress payments and retainage follow the award | Done | Phase B | |

### Phase 7: Long-tail

| Item | Status | Today | v1.1 |
|---|---|---|---|
| 7.4 Sold portion entered as % **or acreage** | **Partial** | % only (`sold_portion_percent`) | Also accept acres sold of the parcel acres, and work out the % |
| 7.1 HOA area | Done (extra) | Separate HOA section, cash or bond | |
| The rest of Phase 7 | Done | | |

### Phase 8: Cash flow

| Item | Status | Today | v1.1 |
|---|---|---|---|
| 8.1 Cash timing follows the payment milestones set at award | **Missing** | `cash_schedule.py` spreads every line over its dates. It ignores billing method, so an "on completion" contract still shows cash going out every month. | On-completion contracts: one payment at the end date + terms. Progress contracts: spread as today. Retainage held back until release. |
| 8.5 Reimbursements, impact-fee credits, TIF / CID / NID as manual cash-in | **Missing** | Company item types: overhead, vertical construction, deposit, closing, other (other is **cash out**) | Add a "Reimbursement / credit (in)" type and show it in the cash-in totals |
| 8.5 CSV import of company items | Done | | |

### Phase 9: Owner dashboard

| Item | Status | Today | v1.1 |
|---|---|---|---|
| 9.2 Status thresholds | **Wrong** | At risk = any guardrail check fires; watch = it fires but someone gave OK to proceed | **On track:** contingency left ≥ work left. **Watch:** below by 0–5 points. **At risk:** below by more than 5 points, or below the long-tail reserve. **On hold:** on hold. Values in settings, the same as the 5.2 tolerance. |
| 9.3 Filter and separate views by business entity | Done | Blu OnX / Capstone / All tabs | Works, but depends on the entity being set (Part C) |
| 9.6 Weekly summary recipients in settings | Done | | Fix the "David" text |
| Dashboard loads under 2 s with 25 projects / 2,000 lines | **Not tested** | | Phase 13 load test |
| Quick-start sheet for UAT | **Not done** | | Phase 14 deliverable |

### Settings screen
Contingency settings (on the Budget templates page) need these new fields:
- Alert tolerance (points)
- Watch and at-risk thresholds
- Bidding-checkpoint escalation recipients
- Land critical-date reminder days and land team recipients (land team emails exist)

---

## Part C: Where to set Blu OnX / Capstone

**Today:** the only place is Project → Budget → Contingency health → **Setup**. That card appears only after the budget is baselined. A project in planning, or one without a budget, can't be classified, so it shows as "Not classified" on the owner dashboard.

**Proposed:**
1. **Project form (create and edit):** add a required "Business entity" select (Blu OnX / Capstone) next to Status in `ProjectForm.tsx`. Backend: add `business_entity` to `ProjectCreate` / `ProjectUpdate` in `backend/app/models/projects.py`, and allow it in the projects service and router.
2. **Project header:** show a small "Blu OnX" or "Capstone" badge next to the status badge on `ProjectDetailPage.tsx`.
3. **Projects list:** add an entity column and filter on `ProjectListPage.tsx`.
4. **Health setup modal:** remove the entity field, keeping manager and field manager there. This leaves one place to set it.
5. **Existing projects:** they keep their current value. Any without one show a "Set the business entity" prompt on the project page; the owner dashboard's "not classified" note links there.
6. No DB change: the column and its CHECK already exist. Only admins and project managers can change it, as with other project edits.

---

## Part D: Change plan

Each item lists DB / backend / frontend / tests. The DB changes go in one new additive migration, `database/migrations/<date>_financial_v1_1_gaps/` (001 schema, 002 verify, 099 rollback, README), and the master schema and `rls_policies.sql` are updated as usual.

### Group 1: Business entity on the project (Part C), small
- **Backend:** projects models, service and router accept `business_entity`.
- **Frontend:**
  - Project form select
  - Header badge
  - List column and filter
  - Remove the field from the health setup modal
- **Tests:** project create and update with the entity; owner dashboard counts.

### Group 2: Payment approvals (3.1, 3.2, 6.1, 6.3)
1. **Two-person rule on every payment.** In `payment_rules.py` and `fn_payment_approval_step`, field confirmation never finishes a payment. The next step always goes to a **different internal employee**: the reports-to manager (or backup), within their limit. Above the executive threshold an executive step is added.
2. **Land disbursements.**
   - **DB:** allow payments on land lines for earnest money, extension and closing funds by dropping the payment-exempt rule for those lines. Add `payment_approvals.kind` value `land_disbursement`, or a flag.
   - **Rule:** land payments always add an executive step, whatever the amount.
   - **Spending:** land stays outside the contingency base and the health math.
   - **Frontend:** an "Approve for payment" button on land lines and land closings in the Budget tab.
3. **Business entity on the PO and hand-off.** Add the entity to `po_pdf.py`, the `finance_handoff` email, the daily summary and the CSV / Excel exports.
4. **Mark Systems export (blocked).** It replaces or sits beside the QuickBooks export, built to the client's format and GL mapping once received.
5. **Wording:** update Task 4.3 in the plan to the 6.3 rule.

**Tests:**
- One-approver payments are refused.
- Land always needs an executive.
- Routing to the backup approver.
- The existing payment tests are updated.

### Group 3: On-hold rule (3.3, 5.4)
- **DB:**
  - Drop or narrow the triggers on `payment_approvals` (insert and status update) and `finance_handoffs`.
  - Keep the triggers on bid packages and awards, and the variance block in `fin_lock_project`.
  - Store `hold_started_at` on the project when the hold is placed.
  - Allow new payment approvals only for work completed before that date (milestones or vendor progress agreed before it), plus approvals already in progress.
- **Backend / frontend:** change the hold message to "New bid packages, awards and variances are blocked while on hold. Payments for completed work continue."
- **Tests:** payments in progress go through on hold; new awards and variances are blocked.

### Group 4: Contingency at groundbreaking (3.4, 5.1)
- **DB:**
  - "Mark bidding complete" (the Task 3.4 checkpoint) now calls the groundbreaking record in the same transaction.
  - `fn_approve_contingency_top_up` adds the approved amount to `contingency_at_groundbreaking` when groundbreaking is already set.
  - Back-fill projects with top-ups after groundbreaking.
- **Frontend:** remove the separate "Record groundbreaking" button; show "Groundbreaking contingency: $X (set at bidding complete, + top-ups)".
- **Tests:** a top-up after groundbreaking keeps contingency left ≤ 100%.

### Group 5: Alert tolerance and dashboard thresholds (3.4, 5.2, 9.2)
- **DB:** settings `alert_tolerance_points` = 5, `dashboard_watch_points` = 0, `dashboard_at_risk_points` = 5.
- **Backend:**
  - In `financial_health.py`, the health alert fires only when the gap is more than the tolerance.
  - `owner_status` uses the gap: ≥ 0 on track, 0–5 watch, > 5 or below reserve at risk, and on hold.
  - Keep "OK to proceed" as a note on the card, not as the status.
- **Frontend:** the three fields on the settings card; the dashboard legend text.
- **Tests:**
  - 70% work left with 50% contingency left (a 20-point gap) alerts and is at risk.
  - 3 points is watch with no alert.
  - 0 points is on track.

### Group 6: Variance rejection (3.5, 3.6, 2.6)
- **DB:**
  - `fn_reject_variance` returns the full amount to contingency with a ledger row, and the line amount becomes 0.
  - `fn_categorise_internal_invoice` sets the variance `created_by` from `internal_invoices.uploaded_by`.
- **Frontend:** reject dialog text: "The amount goes back to contingency."
- **Tests:** a rejected variance is refunded; the invoice uploader can't approve it even if someone else categorised it.

### Group 7: Land closing costs and critical dates (3.2, 4.5, 1.2, 2.3)
- **DB:**
  - `land_closings.actual_closing_cost`, `settlement_reference` and a settlement document path.
  - New table `land_critical_dates`: project, land line, kind (due_diligence_end / earnest_nonrefundable / extension_deadline / closing / other), date, note, done flag.
  - New email type `land_critical_date_reminder`.
  - Setting `land_reminder_days` (e.g. 30 and 7).
- **Backend:** CRUD endpoints, plus a daily job in `backend/app/jobs/` using the existing scheduler contract. It emails the project manager and the land team.
- **Frontend:**
  - "Actual closing cost" and "Settlement statement" fields in `LandClosingsModal.tsx`.
  - A "Critical dates" panel on the land line.
- **Tests:** reminder timing, no duplicates, done dates skipped.

### Group 8: Cash flow (3.7, 8.1, 8.5, 4.8)
- **Backend:** `cash_schedule.py` reads the contract's `billing_method` and `retainage_percent`.
  - On completion: the whole amount at the end date + terms.
  - Progress: spread as today, minus retainage, with retainage at the end + terms.
  - Approved payments still use their expected date.
- **DB:** company item type `reimbursement` (cash in).
- **Frontend:** the new item type in `CompanyItemsPanel` and in the cash-in column.
- **Tests:** an on-completion contract shows one month; retainage shows at the end; a reimbursement counts as cash in.

### Group 9: Small items
- Property tax sold portion: allow acres sold, converted to % from the parcel acres (7.4).
- Bidding-checkpoint escalation recipients in settings (3.4).
- Remove "David" from the owner summary setting text (3.10).
- Confirm with the client whether named payment stages are needed beyond billing method, retainage and vendor % (2.5).

### Group 10: Plan document fixes (not code)
- 3.8: either move Task 11.1 into Sprint 1 and re-estimate Task 11.7, or note that Phases 1–9 are already built, so Phase 11 must back-fill. Agree this with the client.
- 3.9: rename the 14 sections "Module 1–14" and keep "phase" for development phases.
- Task 4.3: replace the old limit wording with the 6.3 rule.

### Suggested order
1. Group 1 (business entity): quick, and needed for the PO and exports.
2. Group 2 (payments) and Group 3 (on hold): the money controls the client cares about most.
3. Groups 4, 5 and 6: guardrail accuracy.
4. Group 7: land.
5. Group 8: cash flow.
6. Group 9.
7. Mark Systems when the format arrives.
8. Group 10 in the plan document at any time.

### Questions for the client
1. Is billing method + retainage + vendor % enough, or do they want named payment stages at award (2.5)?
2. Should a rejected variance always give the money back, so the field manager raises a new variance, rather than keep it for rework (4.2)?
3. While on hold, which payments count as "work completed before the hold": confirmed before the hold date, or any work already started?
4. Who are the land team and checkpoint escalation recipients?
5. When will the Mark Systems upload format and GL mapping arrive?
6. Plan items 3.8 and 3.9 (see Group 10).
