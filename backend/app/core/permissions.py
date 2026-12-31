"""Financial permission matrix (Phase 10 · Task 10.1).

One place that says which role may do what in the financial module. The
backend is the real gate: every write uses the service role, which bypasses
RLS, so each financial endpoint depends on `require(<action>)` (or an older
`require_roles` with the same roles). The stored procedures re-check the
money rules (limits, two-person rule, executive level).

Rules
  * A user holds the roles in `user_roles` (several are allowed). The legacy
    users.role column is only a fallback when that list cannot be read.
  * Admin may do every action except the `strict` ones: approving a
    contingency increase or changing a baselined total budget needs the
    executive role itself (the plan: "executives only").
  * `employee_only` actions are refused to external / temporary people
    (users.is_employee = false).

docs/financial/PERMISSION_MATRIX.md describes the same matrix for people.
"""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import Depends, HTTPException, status

from app.core.auth import effective_roles, get_current_active_user

FINANCIAL = ("project_manager", "field_manager", "executive", "finance")


@dataclass(frozen=True)
class Rule:
    roles: tuple[str, ...]
    label: str
    strict: bool = False          # admin alone is not enough
    employee_only: bool = False   # external people are refused


MATRIX: dict[str, Rule] = {
    # Reading
    "financial.view": Rule(FINANCIAL, "See budgets, contingency, payments, cash flow and long-tail figures"),
    "owner.view": Rule(("executive", "finance"), "Owner dashboard and weekly summary"),
    "audit.view": Rule(("project_manager", "executive", "finance"), "Financial audit trail and its export"),
    # Budget and contingency
    "budget.manage": Rule((), "Create, edit, baseline and import budgets (admin)"),
    "budget.change_total": Rule(("executive",), "Change a baselined total budget (through a top-up)", strict=True),
    "contingency.request_top_up": Rule(("project_manager",), "Ask for a contingency top-up"),
    "contingency.approve_top_up": Rule(("executive",), "Approve or reject a contingency top-up", strict=True),
    "bidding.complete": Rule(("project_manager",), "Mark bidding complete (contingency checkpoint)"),
    # Variances
    "variance.create": Rule(("field_manager", "project_manager"), "Raise or edit a variance"),
    "variance.approve": Rule(("field_manager", "project_manager", "executive"), "Approve or reject a variance"),
    # Payments
    "payment.request": Rule(("field_manager", "project_manager", "executive", "finance"), "Request a payment"),
    "payment.authorise": Rule(("field_manager", "project_manager", "executive"),
                              "Confirm or approve a payment (external people may only confirm the work)"),
    "payment.handoff": Rule(("finance", "executive"), "Finance hand-offs, exports and resends"),
    # Cash flow
    "cash_flow.recalculate": Rule(("project_manager", "executive", "finance"), "Recalculate a project's cash flow"),
    "cash_flow.close_month": Rule(("finance", "executive"), "Close an accounting month", employee_only=True),
    "cash_flow.company_items": Rule(("finance", "executive"), "Company-level cash items"),
    "cash_flow.dates": Rule(("project_manager",), "Decide date changes and contract terms"),
    # Health and alerts
    "health.manage": Rule(("project_manager", "executive"), "Project health setup, alerts, on hold"),
    # Long-tail
    "escrow.manage": Rule(("project_manager",), "Set up, post, release, complete or cancel escrows"),
    "escrow.record_works": Rule(("field_manager", "project_manager"), "Record escrow works, inspection, defects"),
    "tax.manage": Rule(("project_manager", "finance"), "Property taxes, cities and counties, bond renewals"),
    # Invoices and vendor progress
    "invoice.work": Rule(("field_manager", "finance", "project_manager"), "Internal invoices"),
    "vendor_progress.review": Rule(("field_manager", "project_manager", "executive"), "Request and review vendor progress"),
    # Administration
    "settings.financial": Rule((), "Financial settings and recipients (admin)"),
    "users.manage": Rule((), "Users, roles, reporting lines and limits (admin)"),
}


def can(user: dict, action: str) -> bool:
    rule = MATRIX[action]
    held = effective_roles(user)
    if rule.employee_only and user.get("is_employee") is False:
        return False
    if rule.strict:
        return bool(held & set(rule.roles))
    return "admin" in held or bool(held & set(rule.roles))


def matrix_for(user: dict) -> dict[str, bool]:
    """Every action with True / False for this user (drives buttons and menus)."""
    return {action: can(user, action) for action in MATRIX}


def require(action: str):
    """Dependency: 403 unless the caller may do `action`.

        @router.post(...)
        async def f(user: dict = Depends(require("payment.authorise"))): ...
    """
    rule = MATRIX[action]

    async def _dependency(user: dict = Depends(get_current_active_user)) -> dict:
        if not can(user, action):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"You do not have permission to {rule.label[0].lower()}{rule.label[1:]}.",
            )
        return user

    return _dependency
