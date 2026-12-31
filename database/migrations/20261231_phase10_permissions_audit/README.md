# 4.17.0 — Phase 10: permissions hardening and audit trail

Run after 4.16.0 (`20261231_bond_completed`).

1. `001_phase10_permissions_audit.sql`
2. `002_verify_phase10_permissions_audit.sql` (all 6 rows must say PASS)
3. Restart the backend.

What it changes:

* **Read access (Task 10.4):** financial tables are readable only by people
  holding a financial role (project manager, field manager, executive,
  finance) or admin. Before, any active user could read them. Finance-only
  tables are unchanged.
* **Audit trail (Task 10.3):** new view `v_financial_audit_trail`, read by
  `GET /api/v1/financial-audit` and its export.

Roles (Task 10.1) need no schema change. Rollback: `099_rollback_phase10_permissions_audit.sql`.
