"""Owner dashboard (Phase 9): status rule, PDF / Excel summary, weekly email."""

from __future__ import annotations

import io
from decimal import Decimal as D

from openpyxl import load_workbook

from app.services import financial_health as fh
from app.services import owner_service as svc
from app.services.template_renderer import template_renderer


def _status(**kw):
    base = dict(live=True, on_hold=False, active=set(), proceed_approved=set())
    return fh.owner_status(**{**base, **kw})


def test_status_examples_from_the_spec():
    # Halfway with half the contingency left: no shortfall → on track.
    half = fh.calculate(fh.HealthInput(total_budget=D("110000"), contingency=D("5000"), contingency_base=D("10000"),
                                       lines=(fh.Line(approved=D("52500")),)))
    assert fh.pct_out(half.contingency_left_pct) == "50.00" and fh.pct_out(half.work_left_pct) == "50.00"
    assert _status(active={c.type for c in half.checks if c.active}) == fh.ON_TRACK
    # 10% through with half used: shortfall → at risk.
    fast = fh.calculate(fh.HealthInput(total_budget=D("105000"), contingency=D("5000"), contingency_base=D("10000"),
                                       lines=(fh.Line(approved=D("10000")),)))
    assert _status(active={c.type for c in fast.checks if c.active}) == fh.AT_RISK


def test_status_follows_the_decisions():
    assert _status(active={fh.HEALTH}, proceed_approved={fh.HEALTH}) == fh.WATCH
    assert _status(active={fh.HEALTH, fh.RESERVE}, proceed_approved={fh.HEALTH}) == fh.AT_RISK
    assert _status(on_hold=True, active={fh.HEALTH}) == fh.ON_HOLD
    assert _status(live=False) == fh.NOT_BASELINED


ROWS = [
    {"project_id": "a", "name": "Oak", "business_entity": "bluonx", "health_status": "at_risk", "total_budget": "100000",
     "spent": "30000", "remaining": "70000", "contingency_start": "10000", "contingency_now": "5000",
     "contingency_left_pct": "50.00", "complete_dollars_pct": "31.58", "complete_physical_pct": None,
     "planned_total": "100000", "forecast_total": "100000", "planned_end": "2027-12-31", "forecast_end": "2028-03-31",
     "open_alerts": 1},
    {"project_id": "b", "name": "Pine", "business_entity": "capstone", "health_status": "on_track", "total_budget": "2000000",
     "spent": "500000", "remaining": "1500000", "contingency_start": "200000", "contingency_now": "190000",
     "contingency_left_pct": "95.00", "complete_dollars_pct": "26.32", "complete_physical_pct": "20.00",
     "planned_total": "2000000", "forecast_total": "2500000", "planned_end": None, "forecast_end": None, "open_alerts": 0},
]


def test_totals_per_entity():
    groups = dict(svc._groups(ROWS))
    assert set(groups) == {"Blu OnX", "Capstone"}
    t = svc.totals(groups["Capstone"])
    assert (t["projects"], t["total_budget"], t["forecast_total"]) == (1, "2000000.00", "2500000.00")


def test_pdf_and_excel_summary():
    assert svc.summary_pdf(ROWS).startswith(b"%PDF")
    wb = load_workbook(io.BytesIO(svc.summary_xlsx(ROWS)))
    assert wb.sheetnames == ["Blu OnX", "Capstone"]
    assert wb["Blu OnX"]["A2"].value == "Oak" and wb["Blu OnX"]["B2"].value == "At risk"


def test_weekly_email_renders():
    ctx = {"date": "December 7, 2026", "groups": [(label, svc.totals(g), g) for label, g in svc._groups(ROWS)],
           "usd": svc.usd, "pct": svc.pct, "labels": svc.STATUS_LABELS,
           "at_risk": [r for r in ROWS if r["health_status"] == "at_risk"], "link": "https://x.test/owner"}
    html = template_renderer.render("owner_weekly_summary.html", ctx)
    text = template_renderer.render_text("owner_weekly_summary.txt", ctx)
    for body in (html, text):
        assert "Oak" in body and "Capstone" in body and "https://x.test/owner" in body and "at risk" in body
