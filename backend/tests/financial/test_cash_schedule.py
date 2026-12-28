"""Cash schedule engine (Phase 8): the discovery rules."""

from __future__ import annotations

from datetime import date
from decimal import Decimal as D

from app.services import cash_schedule as cs


def line(id_="l1", amount="1000", start="2027-01-01", end="2027-01-31", terms=30, **kw):
    return {"id": id_, "type": "bid_activity", "name": id_, "amount": amount, "start": start, "end": end,
            "terms": terms, "bucket": "land", **kw}


def months(schedule) -> dict[str, D]:
    out: dict[str, D] = {}
    for r in schedule.rows:
        key = f"{r.month:%Y-%m}:{r.direction}"
        out[key] = out.get(key, D("0")) + r.amount
    return out


def test_thirty_day_terms_move_cash_one_month():
    s = cs.build({"lines": [line(start="2027-02-01", end="2027-02-01")]})
    assert months(s) == {"2027-03:out": D("1000")}  # work ending Feb 1 → paid in March


def test_spread_by_days_over_months():
    s = cs.build({"lines": [line(amount="3100", start="2027-01-01", end="2027-03-31", terms=0)]})
    assert months(s) == {"2027-01:out": D("1067.78"), "2027-02:out": D("964.44"), "2027-03:out": D("1067.78")}  # 31, 28, 31 of 90 days
    assert sum(r.amount for r in s.rows) == D("3100")


def test_overlaps_add_up():
    s = cs.build({"lines": [line("a", "500"), line("b", "700")]})
    assert months(s) == {"2027-02:out": D("1200")}


def test_terms_rounding():
    assert [cs.terms_months(d) for d in (0, 14, 15, 30, 45, 60)] == [0, 0, 1, 1, 2, 2]


def test_approved_payment_uses_expected_date_and_the_rest_is_spread():
    s = cs.build({
        "lines": [line(amount="1000")],
        "payments": [{"id": "p1", "line_id": "l1", "amount": "400", "date": "2027-06-15"}],
    })
    assert months(s) == {"2027-02:out": D("600"), "2027-06:out": D("400")}
    assert {r.kind for r in s.rows} == {"forecast", "expected"}


def test_land_closings_in_their_month():
    s = cs.build({
        "lines": [line(amount="1000", type="land", start=None, end=None)],
        "closings": [{"id": "c1", "line_id": "l1", "amount": "400", "date": "2027-04-10"},
                     {"id": "c2", "line_id": "l1", "amount": "600", "date": "2027-09-01"}],
    })
    assert months(s) == {"2027-04:out": D("400"), "2027-09:out": D("600")}
    assert s.unscheduled == []


def test_escrow_cash_out_then_in_and_its_lines():
    s = cs.build({
        "lines": [line("prem", "800", start=None, end=None), line("rep", "1000", start=None, end=None)],
        "escrows": [{"id": "e1", "name": "Roads", "form": "cash", "secured": "10000", "status": "posted",
                     "posted": "2027-01-10", "release": "2028-02-01", "premium_line_id": "prem",
                     "repair_line_id": "rep", "premium_date": "2027-01-10", "repair_date": "2027-11-05"}],
    })
    assert months(s) == {"2027-01:out": D("10800"), "2028-02:in": D("10000"), "2027-11:out": D("1000")}


def test_cash_escrow_returns_only_the_part_not_kept():
    # $10,000 cash posted, 20% used on the works: $2,000 is never returned and its
    # "cash not returned" line adds no cash row of its own (it is in the posted cash).
    s = cs.build({
        "lines": [line("prem", "0", start=None, end=None), line("rep", "0", start=None, end=None),
                  line("kept", "2000", start=None, end=None)],
        "escrows": [{"id": "e1", "name": "HOA reserve", "form": "cash", "secured": "10000", "status": "released",
                     "posted": "2027-01-10", "release": "2028-02-01", "premium_line_id": "prem",
                     "repair_line_id": "rep", "kept_line_id": "kept", "kept": "2000",
                     "premium_date": "2027-01-10", "repair_date": "2027-11-05"}],
    })
    assert months(s) == {"2027-01:out": D("10000"), "2028-02:in": D("8000")}
    assert s.unscheduled == []


def test_bond_never_keeps_cash():
    s = cs.build({
        "lines": [line("prem", "0", start=None, end=None), line("rep", "0", start=None, end=None)],
        "escrows": [{"id": "e1", "name": "Roads", "form": "bond", "secured": "10000", "status": "posted",
                     "posted": "2027-01-10", "release": "2028-02-01", "premium_line_id": "prem",
                     "repair_line_id": "rep", "kept_line_id": None, "kept": "0"}],
    })
    assert months(s) == {}


def test_closed_months_are_kept_and_cash_moves_to_the_next_open_month():
    s = cs.build({
        "lines": [line(amount="3000", start="2027-01-01", end="2027-03-31", terms=0)],
        "closed_months": ["2027-01-01"],
        "closed_by_line": {"l1": "900"},  # January was closed holding 900
    })
    got = months(s)
    assert "2027-01:out" not in got
    assert sum(got.values()) == D("2100")


def test_no_dates_is_reported_not_guessed():
    s = cs.build({"lines": [line(start=None, end=None)]})
    assert s.rows == [] and s.unscheduled[0]["amount"] == "1000"


def test_contingency_and_unallocated_are_not_cash():
    s = cs.build({"lines": [line(type="contingency"), line("u", subtype="unallocated")]})
    assert s.rows == []


def test_property_tax_instalments_on_due_dates():
    s = cs.build({
        "lines": [line("t", "2400", start=None, end=None, type="long_tail")],
        "taxes": [{"line_id": "t", "amount": "1200", "date": "2027-01-31", "label": "A"},
                  {"line_id": "t", "amount": "1200", "date": "2027-06-30", "label": "A"}],
    })
    assert months(s) == {"2027-01:out": D("1200"), "2027-06:out": D("1200")}


def test_merge_adds_same_month_rows():
    r = cs.Row(date(2027, 1, 1), D("1"), line_id="x")
    assert cs.merge([r, r])[0].amount == D("2")
