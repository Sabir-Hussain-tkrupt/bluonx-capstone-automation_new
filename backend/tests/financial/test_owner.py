"""Owner dashboard (Phase 9): status rule, PDF / Excel summary, weekly email."""

from __future__ import annotations

import io
from decimal import Decimal as D

from openpyxl import load_workbook

from app.services import financial_health as fh
from app.services import owner_service as svc
from app.services.template_renderer import template_renderer


def _status(result=None, **kw):
    base = dict(live=True, on_hold=False, active=set(), gap_points=None)
    if result is not None:
        base.update(active={c.type for c in result.checks if c.active}, gap_points=fh.gap(result))
    return fh.owner_status(**{**base, **kw})


def test_status_examples_from_the_spec():
    # Halfway with half the contingency left: no shortfall → on track.
    half = fh.calculate(fh.HealthInput(total_budget=D("110000"), contingency=D("5000"), contingency_base=D("10000"),
                                       lines=(fh.Line(approved=D("52500")),)))
    assert fh.pct_out(half.contingency_left_pct) == "50.00" and fh.pct_out(half.work_left_pct) == "50.00"
    assert _status(half) == fh.ON_TRACK
    # 10% through with half used: 40-point shortfall → at risk.
    fast = fh.calculate(fh.HealthInput(total_budget=D("105000"), contingency=D("5000"), contingency_base=D("10000"),
                                       lines=(fh.Line(approved=D("10000")),)))
    assert _status(fast) == fh.AT_RISK


def test_status_thresholds_v1_1():
    # 0 to 5 points behind: watch, and no alert (within the 5-point tolerance).
    assert _status(gap_points=D("3")) == fh.WATCH
    assert _status(gap_points=D("5")) == fh.WATCH
    assert _status(gap_points=D("5.01")) == fh.AT_RISK
    assert _status(gap_points=D("0")) == fh.ON_TRACK
    assert _status(gap_points=D("-10")) == fh.ON_TRACK
    # Below the reserve, near zero or negative: at risk whatever the gap.
    assert _status(gap_points=D("-10"), active={fh.RESERVE}) == fh.AT_RISK
    assert _status(on_hold=True, gap_points=D("20")) == fh.ON_HOLD
    assert _status(live=False) == fh.NOT_BASELINED


def test_alert_tolerance():
    def check(contingency: str, spent: str) -> bool:
        r = fh.calculate(fh.HealthInput(total_budget=D("110000"), contingency=D(contingency), contingency_base=D("10000"),
                                        lines=(fh.Line(approved=D(spent)),)))
        return next(c for c in r.checks if c.type == fh.HEALTH).active
    # Work left 50%: contingency left 47% (3 points) → no alert; 40% (10 points) → alert.
    assert check("4700", "52500") is False
    assert check("4000", "52000") is True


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
