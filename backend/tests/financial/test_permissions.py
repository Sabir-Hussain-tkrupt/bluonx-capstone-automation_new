"""Phase 10 · Task 10.1: the financial permission matrix."""

import asyncio

import pytest
from fastapi import HTTPException

from app.core import permissions as perm


def u(*roles, employee=True):
    return {"user_id": "x", "role": "project_manager", "roles": list(roles), "is_employee": employee}


def test_field_manager_only_can_view_and_raise_variances_but_not_manage():
    fm = u("field_manager")
    assert perm.can(fm, "financial.view")
    assert perm.can(fm, "variance.create")
    assert perm.can(fm, "escrow.record_works")
    assert not perm.can(fm, "escrow.manage")
    assert not perm.can(fm, "bidding.complete")
    assert not perm.can(fm, "health.manage")
    assert not perm.can(fm, "owner.view")


def test_top_up_and_baselined_total_are_executive_only_even_for_admin():
    admin = u("admin")
    assert not perm.can(admin, "contingency.approve_top_up")
    assert not perm.can(admin, "budget.change_total")
    assert perm.can(u("executive"), "contingency.approve_top_up")
    assert perm.can(admin, "escrow.manage")  # admin is still an override elsewhere


def test_external_people_cannot_close_months():
    assert perm.can(u("finance"), "cash_flow.close_month")
    assert not perm.can(u("finance", employee=False), "cash_flow.close_month")


def test_no_financial_role_sees_nothing():
    nobody = {"user_id": "x", "role": "project_manager", "roles": ["vendor_viewer"]}
    assert not perm.can(nobody, "financial.view")


def test_matrix_for_lists_every_action():
    m = perm.matrix_for(u("finance"))
    assert set(m) == set(perm.MATRIX)
    assert m["payment.handoff"] and not m["payment.authorise"]


def test_require_raises_403():
    dep = perm.require("owner.view")
    with pytest.raises(HTTPException) as exc:
        asyncio.run(dep(user=u("field_manager")))
    assert exc.value.status_code == 403


def test_external_field_manager_cannot_authorise_payment_beyond_confirmation():
    from app.services import payment_rules as rules

    ext = rules.Approver(id="e", roles=frozenset({"field_manager"}), is_employee=False)
    pay = rules.Payment(status="field_approved", gross=__import__("decimal").Decimal("100"),
                        field_approved_by="someone")
    assert not rules.decide(pay, ext, rules.Policy(default_limit=__import__("decimal").Decimal("5000"))).allowed


# ── Task 10.3: audit trail ───────────────────────────────────────────────────
from tests.financial._memdb import MemDB  # noqa: E402
from tests.financial.conftest import ADMIN, identity  # noqa: E402

P1 = "00000000-0000-0000-0000-0000000000p1".replace("p", "a")
AUDIT = [
    {"entry_id": "ledger:1", "source": "contingency", "occurred_at": "2026-12-01T10:00:00+00:00",
     "project_id": P1, "project_name": "Junction", "actor_user_id": "u1", "actor_name": "Pat",
     "action": "variance_created", "amount": "-1200.00", "detail": "Extra grading", "ref_id": "r1"},
    {"entry_id": "payment:2", "source": "payment", "occurred_at": "2026-12-05T10:00:00+00:00",
     "project_id": P1, "project_name": "Junction", "actor_user_id": "u2", "actor_name": "Sam",
     "action": "payment_approved", "amount": "5000.00", "detail": None, "ref_id": "r2"},
    {"entry_id": "close:3", "source": "month_close", "occurred_at": "2026-11-30T10:00:00+00:00",
     "project_id": None, "project_name": None, "actor_user_id": "u3", "actor_name": "Fin",
     "action": "month_closed", "amount": None, "detail": "Nov 2026", "ref_id": "r3"},
]


def _audit_client(fin_client, user=ADMIN):
    return fin_client(MemDB({"v_financial_audit_trail": [dict(r) for r in AUDIT]}), user)


def test_audit_lists_newest_first_with_labels(fin_client):
    body = _audit_client(fin_client).get("/api/v1/financial-audit").json()
    assert body["total"] == 3
    assert [r["entry_id"] for r in body["items"]] == ["payment:2", "ledger:1", "close:3"]
    assert body["items"][0]["source_label"] == "Payment approval"
    assert body["items"][0]["action_label"] == "Payment approved"


def test_audit_filters(fin_client):
    tc = _audit_client(fin_client)
    assert tc.get(f"/api/v1/financial-audit?project_id={P1}").json()["total"] == 2
    assert tc.get("/api/v1/financial-audit?source=month_close").json()["total"] == 1
    assert tc.get("/api/v1/financial-audit?q=grading").json()["total"] == 1
    assert tc.get("/api/v1/financial-audit?q=sam").json()["total"] == 1
    assert tc.get("/api/v1/financial-audit?date_from=2026-12-02").json()["total"] == 1


def test_audit_export_xlsx_and_csv(fin_client):
    tc = _audit_client(fin_client)
    x = tc.get("/api/v1/financial-audit/export?format=xlsx")
    assert x.status_code == 200 and x.content[:2] == b"PK"
    c = tc.get("/api/v1/financial-audit/export?format=csv")
    assert c.status_code == 200 and "Extra grading" in c.content.decode("utf-8-sig")


def test_field_manager_cannot_read_audit(fin_client):
    fm = {**identity("00000000-0000-0000-0000-0000000000f1", "project_manager"), "roles": ["field_manager"]}
    assert _audit_client(fin_client, fm).get("/api/v1/financial-audit").status_code == 403


def test_project_assignments_admin_only(fin_client):
    db = MemDB({"projects": [{"id": P1, "name": "Junction", "status": "active", "manager_id": None,
                              "field_manager_id": None, "business_entity": "bluonx", "deleted_at": None}]})
    assert fin_client(db).get("/api/v1/org/project-assignments").json()[0]["business_entity"] == "bluonx"
    fin = {**identity("00000000-0000-0000-0000-0000000000f2", "project_manager"), "roles": ["finance"]}
    assert fin_client(db, fin).get("/api/v1/org/project-assignments").status_code == 403


def test_my_permissions(fin_client):
    fm = {**identity("00000000-0000-0000-0000-0000000000f3", "project_manager"), "roles": ["field_manager"],
          "is_employee": False}
    body = fin_client(MemDB(), fm).get("/api/v1/users/me/permissions").json()
    assert body["roles"] == ["field_manager"] and body["is_employee"] is False
    assert body["can"]["financial.view"] and not body["can"]["escrow.manage"]
