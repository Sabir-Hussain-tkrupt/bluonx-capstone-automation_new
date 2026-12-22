"""Send project documents outside bidding: link state, recipients, request rules."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from pydantic import ValidationError

from app.routers.document_shares import ShareRequest
from app.services import document_share_service as svc
from app.services.financial_errors import FinancialError


def _ts(days: float) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


def test_link_state():
    assert svc.status_of({"expires_at": _ts(5)}) == "active"
    assert svc.status_of({"expires_at": _ts(-1)}) == "expired"
    assert svc.status_of({"expires_at": _ts(5), "revoked_at": _ts(-1)}) == "revoked"


def test_link_points_at_the_public_page():
    assert svc.share_url("abc").endswith("/shared/abc")


def test_typed_addresses_are_deduped_and_required():
    people = svc.recipients(None, [], ["a@x.com", "A@X.com ", "b@x.com"])
    assert [p["email"] for p in people] == ["a@x.com", "b@x.com"]
    with pytest.raises(FinancialError):
        svc.recipients(None, [], [])
    with pytest.raises(FinancialError):
        svc.recipients(None, [], [f"p{i}@x.com" for i in range(svc.MAX_RECIPIENTS + 1)])


def test_expired_or_withdrawn_link_is_refused():
    class _DB:
        def __init__(self, row):
            self.row = row

        def table(self, _name):
            return self

        def select(self, *_a):
            return self

        def eq(self, *_a):
            return self

        def limit(self, _n):
            return self

        def execute(self):
            return type("R", (), {"data": [self.row] if self.row else []})()

    with pytest.raises(FinancialError) as e:
        svc.resolve(_DB(None), "x")
    assert e.value.status_code == 404
    with pytest.raises(FinancialError) as e:
        svc.resolve(_DB({"expires_at": _ts(-1)}), "x")
    assert e.value.status_code == 410
    with pytest.raises(FinancialError) as e:
        svc.resolve(_DB({"expires_at": _ts(3), "revoked_at": _ts(-1)}), "x")
    assert e.value.status_code == 410
    assert svc.resolve(_DB({"expires_at": _ts(3)}), "x")["expires_at"]


def test_request_rules():
    doc = "00000000-0000-0000-0000-000000000001"
    ok = ShareRequest(document_ids=[doc], emails=["a@x.com"], subject="  ", expires_in_days=30)
    assert ok.subject is None
    with pytest.raises(ValidationError):
        ShareRequest(document_ids=[], emails=["a@x.com"])
    with pytest.raises(ValidationError):
        ShareRequest(document_ids=[doc], emails=["not-an-email"])
    with pytest.raises(ValidationError):
        ShareRequest(document_ids=[doc], emails=["a@x.com"], expires_in_days=91)


class _Rows:
    """Tiny fake: each table returns its seeded rows whatever the filters."""

    def __init__(self, **tables):
        self.tables = tables
        self._t = ""

    def table(self, name):
        self._t = name
        return self

    def __getattr__(self, _name):
        return lambda *a, **k: self

    def execute(self):
        return type("R", (), {"data": self.tables.get(self._t, [])})()


def test_picker_lists_every_vendor_with_contacts_and_trades():
    db = _Rows(
        vendors=[{"id": "v1", "company_name": "Acme", "city": "Denver", "state": "CO"},
                 {"id": "v2", "company_name": "Acme", "city": "Boise", "state": "ID"}],
        vendor_contacts=[{"id": "c1", "vendor_id": "v1", "full_name": "Zoe", "email": "z@a.com", "is_primary": False},
                         {"id": "c2", "vendor_id": "v1", "full_name": "Al", "email": "al@a.com", "is_primary": True},
                         {"id": "c3", "vendor_id": "v2", "full_name": "No mail", "email": None, "is_primary": True}],
        vendor_trades=[{"vendor_id": "v1", "trades": {"name": "SWPPP"}}],
    )
    out = svc.recipient_options(db)
    assert [v["city"] for v in out] == ["Denver", "Boise"]  # same name, told apart
    assert [c["id"] for c in out[0]["contacts"]] == ["c2", "c1"]  # primary first
    assert out[0]["trades"] == ["SWPPP"] and out[1]["contacts"] == []


def test_several_people_at_one_company():
    db = _Rows(vendor_contacts=[
        {"id": "c1", "vendor_id": "v1", "full_name": "Al", "email": "al@a.com", "vendors": {"company_name": "Acme"}},
        {"id": "c2", "vendor_id": "v1", "full_name": "Bo", "email": "bo@a.com", "vendors": {"company_name": "Acme"}},
    ])
    people = svc.recipients(db, [], ["al@a.com"], ["c1", "c2"])
    assert [(p["email"], p["vendor_name"]) for p in people] == [("al@a.com", "Acme"), ("bo@a.com", "Acme")]
