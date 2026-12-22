"""Phase B — vendor progress % and invoice requests.

The amounts, the 100% cap, retainage, one open request per contract, the
adjust / reject paths and completion at 100% are enforced by the stored
procedures (tested against Postgres when the migration is built). These tests
cover what Python owns: the link rules, what each call sends to the database,
files, permissions, emails and the health feed.
"""

from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone
from decimal import Decimal as D

import pytest

from app.services import contract_pdf, financial_health as fh, financial_health_service, payment_notifications
from app.services import vendor_progress_service as svc
from app.core.rate_limit import validate_token_rate_limit
from app.services.email_service import get_email_service
from app.services.template_renderer import template_renderer
from app.main import app
from tests.financial._memdb import MemDB, api_error
from tests.financial.conftest import ADMIN, FIELD_MANAGER, PM, identity

C = "c0000000-0000-0000-0000-000000000001"
P = "11111111-1111-1111-1111-111111111111"
R = "a0000000-0000-0000-0000-000000000001"
LINK = "b0000000-0000-0000-0000-000000000001"
VC = "d0000000-0000-0000-0000-000000000001"
V = "e0000000-0000-0000-0000-000000000001"
RAW = "raw-token-abc"
PDF = b"%PDF-1.4\n%fake\n" + b"0" * 100
JPG = b"\xff\xd8\xff\xe0" + b"0" * 100


def _future(days=5):
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


def contract(**kw):
    return {"contract_id": C, "contract_number": "C-001", "contract_status": "executed", "billing_method": "progress",
            "retainage_percent": "10.00", "project_id": P, "project_name": "Oak", "task_id": "t1",
            "task_name": "Framing", "vendor_id": V, "vendor_name": "Acme", "budget_line_id": "l1",
            "contract_value": "100000.00", "billed_to_date": "0", "pending_invoice": "0", "left_to_bill": "100000.00",
            "retainage_held": "0", "agreed_percent": None, "billed_percent": "0", "open_invoice_id": None,
            "milestones_total": 2, "milestones_completed": 1, **kw}


def report(**kw):
    return {"id": R, "contract_id": C, "project_id": P, "project_name": "Oak", "task_name": "Framing",
            "vendor_id": V, "vendor_name": "Acme", "source": "vendor", "reported_percent": "40.00",
            "status": "submitted", "agreed_percent": None, "note": None, "photo_count": 0, "invoice_id": None,
            "created_at": "2027-02-01T00:00:00+00:00", **kw}


def link(**kw):
    return {"id": LINK, "contract_id": C, "vendor_contact_id": VC, "token_hash": hashlib.sha256(RAW.encode()).hexdigest(),
            "expires_at": _future(), "submitted_at": None, "revoked_at": None, "first_opened_at": None,
            "request_note": "Please update", **kw}


def tables(**extra):
    base = {
        "v_contract_progress": [contract()], "v_vendor_progress": [report()],
        "vendor_progress_links": [link()],
        "vendor_contacts": [{"id": VC, "vendor_id": V, "full_name": "Ann", "email": "ann@acme.test", "is_primary": True}],
        "vendor_progress_reports": [{"id": R, "vendor_contact_id": VC}],
        "contracts": [{"id": C, "vendor_id": V, "status": "executed", "contract_number": "C-001"}],
        "projects": [{"id": P, "manager_id": PM["user_id"], "field_manager_id": FIELD_MANAGER["user_id"]}],
        "users": [{"id": PM["user_id"], "email": "pm@x.test", "is_active": True, "deleted_at": None},
                  {"id": FIELD_MANAGER["user_id"], "email": "fm@x.test", "is_active": True, "deleted_at": None}],
        "milestones": [],
    }
    base.update(extra)
    return base


class _Result:
    status = "sent"
    log_id = "log-1"


class FakeEmail:
    def __init__(self):
        self.sent: list[dict] = []

    async def send_email(self, **kw):
        self.sent.append(kw)
        return _Result()


@pytest.fixture
def client(fin_client, monkeypatch):
    async def _noop(*_a, **_k):
        return None

    monkeypatch.setattr(financial_health_service, "after_change", _noop)

    def make(db, user=ADMIN):
        email = FakeEmail()
        app.dependency_overrides[get_email_service] = lambda: email
        app.dependency_overrides[validate_token_rate_limit] = lambda: None
        tc = fin_client(db, user)
        tc.email = email
        return tc

    yield make
    app.dependency_overrides.pop(get_email_service, None)
    app.dependency_overrides.pop(validate_token_rate_limit, None)


# ── Vendor page: the link rules ─────────────────────────────────────────────


class TestVendorLink:
    def test_unknown_link_is_404(self, client):
        assert client(MemDB(tables())).get("/api/v1/vendor-progress-portal/nope").status_code == 404

    @pytest.mark.parametrize("change", [{"submitted_at": "2027-01-01"}, {"revoked_at": "2027-01-01"},
                                        {"expires_at": "2020-01-01T00:00:00+00:00"}])
    def test_used_revoked_or_expired_is_410(self, client, change):
        db = MemDB(tables(vendor_progress_links=[link(**change)]))
        assert client(db).get(f"/api/v1/vendor-progress-portal/{RAW}").status_code == 410

    def test_opening_records_nothing(self, client):
        db = MemDB(tables())
        resp = client(db).get(f"/api/v1/vendor-progress-portal/{RAW}")
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["contract"]["contract_value"] == "100000.00" and body["contract"]["left_to_bill"] == "100000.00"
        assert body["can_request_payment"] and not body["waiting_review"]
        assert db.rpc_calls == []  # only an explicit submit records progress
        assert db.tables["vendor_progress_links"][0]["first_opened_at"]


# ── Vendor submit ───────────────────────────────────────────────────────────


def _submit(tc, data=None, files=None):
    return tc.post(f"/api/v1/vendor-progress-portal/{RAW}", data={"percent": "40", **(data or {})}, files=files)


class TestVendorSubmit:
    def test_progress_only(self, client):
        db = MemDB(tables(), rpc={"fn_record_progress_report": lambda p: [{"id": R}]})
        tc = client(db)
        resp = _submit(tc, {"note": "walls up"}, files=[("photos", ("a.jpg", JPG, "image/jpeg"))])
        assert resp.status_code == 201, resp.text
        params = db.calls("fn_record_progress_report")[0]
        assert params["p_link_id"] == LINK and params["p_vendor_contact_id"] == VC and params["p_actor"] is None
        assert params["p_percent"] == "40.00" and params["p_invoice"] is None
        assert params["p_photos"][0]["name"] == "a.jpg" and db.uploads[0][0] == "vendor-progress"
        # The project manager and field manager hear about it.
        assert {m["to_email"] for m in tc.email.sent} == {"pm@x.test", "fm@x.test"}
        assert all(m["email_type"] == "vendor_progress_received" for m in tc.email.sent)

    def test_payment_request_goes_in_the_same_call(self, client):
        db = MemDB(tables(v_vendor_progress=[report(invoice_id="i1", invoice_kind="progress", invoice_number="INV-9",
                                                    gross_amount="40000", retainage_amount="4000", net_amount="36000")]),
                   rpc={"fn_record_progress_report": lambda p: [{"id": R}]})
        tc = client(db)
        resp = _submit(tc, {"payment": "progress", "invoice_number": "INV-9", "invoice_date": "2027-02-01"},
                       files=[("invoice", ("inv.pdf", PDF, "application/pdf"))])
        assert resp.status_code == 201, resp.text
        inv = db.calls("fn_record_progress_report")[0]["p_invoice"]
        assert inv["kind"] == "progress" and inv["number"] == "INV-9" and inv["path"].startswith(f"{C}/invoices/")
        assert resp.json()["net_amount"] == "36000"  # amounts come back from the database, never from the vendor
        assert all(m["email_type"] == "vendor_invoice_received" for m in tc.email.sent)

    @pytest.mark.parametrize("data,files", [
        ({"payment": "progress"}, [("invoice", ("inv.pdf", PDF, "application/pdf"))]),   # no number
        ({"payment": "progress", "invoice_number": "1"}, None),                           # no PDF
        ({"payment": "progress", "invoice_number": "1"}, [("invoice", ("inv.jpg", JPG, "image/jpeg"))]),
        ({"percent": "101"}, None), ({"percent": "abc"}, None), ({"payment": "other"}, None),
    ])
    def test_rejected_before_the_database(self, client, data, files):
        db = MemDB(tables(), rpc={"fn_record_progress_report": lambda p: [{"id": R}]})
        assert _submit(client(db), data, files).status_code == 422
        assert db.calls("fn_record_progress_report") == []

    def test_database_refusal_removes_the_files(self, client):
        db = MemDB(tables(), rpc={"fn_record_progress_report": lambda p: api_error(
            "PT409", "A payment request for this contract is waiting for review.")})
        resp = _submit(client(db), {"payment": "progress", "invoice_number": "1"},
                       files=[("invoice", ("inv.pdf", PDF, "application/pdf")), ("photos", ("a.jpg", JPG, "image/jpeg"))])
        assert resp.status_code == 409 and "waiting for review" in resp.json()["detail"]
        assert len(db.removed) == 2


# ── Staff ───────────────────────────────────────────────────────────────────


class TestStaff:
    def test_request_progress_update_emails_a_fresh_link(self, client):
        db = MemDB(tables(vendor_progress_links=[]))
        tc = client(db, FIELD_MANAGER)
        resp = tc.post(f"/api/v1/contracts/{C}/progress-requests", json={"note": "Before Friday please"})
        assert resp.status_code == 201, resp.text
        row = db.tables["vendor_progress_links"][0]
        mail = tc.email.sent[0]
        assert mail["to_email"] == "ann@acme.test" and mail["email_type"] == "vendor_progress_request"
        raw = mail["plain_text_body"].split("/progress/")[1].split()[0]
        assert row["token_hash"] == hashlib.sha256(raw.encode()).hexdigest() and raw not in str(row)
        assert "Before Friday please" in mail["plain_text_body"]

    def test_finance_cannot_request_or_review(self, client):
        finance_only = identity("f" * 8 + "-0000-0000-0000-000000000000", "finance")
        tc = client(MemDB(tables()), finance_only)
        assert tc.post(f"/api/v1/contracts/{C}/progress-requests", json={}).status_code == 403
        assert tc.post(f"/api/v1/vendor-progress/{R}/review", json={"decision": "agree"}).status_code == 403

    def test_staff_entry_uses_the_same_procedure(self, client):
        db = MemDB(tables(v_vendor_progress=[report(source="staff")]),
                   rpc={"fn_record_progress_report": lambda p: [{"id": R}]})
        finance_only = identity("f" * 8 + "-0000-0000-0000-000000000000", "finance")
        resp = client(db, finance_only).post(f"/api/v1/contracts/{C}/progress", data={
            "percent": "100", "payment": "progress", "invoice_number": "E-1"},
            files=[("invoice", ("inv.pdf", PDF, "application/pdf"))])
        assert resp.status_code == 201, resp.text
        params = db.calls("fn_record_progress_report")[0]
        assert params["p_link_id"] is None and params["p_actor"] == finance_only["user_id"]

    def test_review_reject_tells_the_vendor(self, client):
        db = MemDB(tables(v_vendor_progress=[report(status="rejected", review_note="Photos missing")]),
                   rpc={"fn_review_progress_report": lambda p: [{"id": R}]})
        tc = client(db, FIELD_MANAGER)
        resp = tc.post(f"/api/v1/vendor-progress/{R}/review", json={"decision": "reject", "note": "Photos missing"})
        assert resp.status_code == 200, resp.text
        call = db.calls("fn_review_progress_report")[0]
        assert call["p_decision"] == "reject" and call["p_note"] == "Photos missing"
        assert tc.email.sent[0]["to_email"] == "ann@acme.test"
        assert tc.email.sent[0]["email_type"] == "vendor_progress_decision"

    def test_review_adjust_sends_the_percent(self, client):
        db = MemDB(tables(v_vendor_progress=[report(status="adjusted", agreed_percent="35.00", review_note="Roof")]),
                   rpc={"fn_review_progress_report": lambda p: [{"id": R}]})
        resp = client(db, FIELD_MANAGER).post(f"/api/v1/vendor-progress/{R}/review",
                                              json={"decision": "adjust", "percent": "35", "note": "Roof"})
        assert resp.status_code == 200
        assert db.calls("fn_review_progress_report")[0]["p_percent"] == "35"

    def test_vendor_self_service_link_only_to_a_contact_on_file(self, client):
        db = MemDB(tables(vendor_progress_links=[]))
        tc = client(db)
        url = "/api/v1/vendor-progress-portal/request-link"
        assert tc.post(url, json={"email": "someone@else.test", "contract_number": "C-001"}).status_code == 202
        assert db.tables["vendor_progress_links"] == [] and tc.email.sent == []
        assert tc.post(url, json={"email": "ANN@acme.test", "contract_number": "C-001"}).status_code == 202
        assert len(db.tables["vendor_progress_links"]) == 1 and tc.email.sent[0]["to_email"] == "ann@acme.test"


# ── Health feed, contract terms, finance hand-off, emails ──────────────────


def test_agreed_progress_replaces_the_milestone_count():
    base = dict(total_budget=D("110000"), contingency=D("4000"), contingency_base=D("10000"),
                lines=(fh.Line(approved=D("10000")),), milestones_total=4, milestones_completed=0)
    milestones = fh.calculate(fh.HealthInput(**base))
    assert fh.pct_out(milestones.work_left_physical_pct) == "100.00"
    progress = fh.calculate(fh.HealthInput(**base, progress_done_pct=D("70")))
    assert fh.pct_out(progress.work_left_physical_pct) == "30.00"
    assert "vendor progress" in progress.checks[0].message or progress.work_left_basis == "dollars"


def test_physical_done_is_value_weighted():
    db = MemDB({"v_contract_progress": [
        contract(contract_value="100000", agreed_percent="50"),
        contract(contract_id="c2", contract_value="300000", agreed_percent=None, milestones_total=4,
                 milestones_completed=1),
        contract(contract_id="c3", contract_value="0", agreed_percent=None),
    ]})
    # (100000 × 50% + 300000 × 25%) / 400000 = 31.25%
    assert svc.physical_done_pct(db, P) == D("31.25")
    assert svc.physical_done_pct(MemDB({"v_contract_progress": [contract()]}), P) is None


def test_contract_terms_include_billing():
    text = contract_pdf.billing_terms_text({"billing_method": "progress", "retainage_percent": "5.00",
                                            "payment_terms_days": 45})
    assert "never exceed 100%" in text and "retainage of 5%" in text and "within 45 days" in text
    assert "100% complete" in contract_pdf.billing_terms_text({"billing_method": "on_completion"})
    assert contract_pdf.billing_terms_text({}) == ""
    assert "Billing Terms" in contract_pdf.render_terms_text({"billing_method": "progress"})


def test_finance_handoff_attaches_the_vendor_invoice(monkeypatch):
    db = MemDB({"vendor_invoices": [{"id": "i1", "payment_approval_id": "pa1", "invoice_number": "INV-9",
                                     "file_path": "c/invoices/x/inv.pdf", "file_name": "inv.pdf",
                                     "agreed_percent": "35.00"}]})
    monkeypatch.setattr(svc, "download", lambda _db, path: PDF)
    inv, att = payment_notifications._vendor_invoice(db, "pa1")
    assert inv["invoice_number"] == "INV-9" and att.content == PDF and att.filename.endswith(".pdf")
    assert payment_notifications._vendor_invoice(db, "other") is None


@pytest.mark.parametrize("name", ["vendor_progress_request", "vendor_progress_received", "vendor_progress_decision"])
def test_emails_render(name):
    ctx = {"heading": "H", "intro": "I", "rows": [("Contract", "C-001")], "link": "https://x/progress/t",
           "link_label": "Open", "note": "N", "expires_at": "2027-03-01"}
    assert "C-001" in template_renderer.render(f"{name}.html", ctx)
    assert "C-001" in template_renderer.render_text(f"{name}.txt", ctx)


def test_finance_handoff_email_mentions_the_vendor_invoice():
    ctx = {"payload": {"po_number": "PO-1", "vendor": "Acme", "amount": "100"}, "approvers": "", "kind": "Progress",
           "usd": lambda v: f"${v}", "link": "x", "vendor_invoice": {"invoice_number": "INV-9", "agreed_percent": "35.00"}}
    text = template_renderer.render_text("finance_handoff.txt", ctx)
    assert "INV-9 (attached)" in text and "35.00%" in text


def test_contract_pdf_builds_with_progress_billing_and_retainage():
    """Regression: the billing terms paragraph after "5. PAYMENT TERMS" nested a
    <para> inside reportlab's own and the PDF build crashed (contract never sent)."""
    from app.services import contract_pdf
    for method in ("progress", "on_completion"):
        pdf = contract_pdf.build_contract_pdf({"billing_method": method, "retainage_percent": "10",
                                               "payment_due_days": 30, "award_amount": 110})
        assert pdf.startswith(b"%PDF")
    assert contract_pdf._split_para_blocks('5. TERMS <para a="1">x</para>') == ["5. TERMS", '<para a="1">x</para>']
