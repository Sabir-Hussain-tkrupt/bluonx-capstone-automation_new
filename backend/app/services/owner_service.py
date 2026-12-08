"""Owner financial dashboard (Phase 9 · Module 9).

The dashboard itself reads v_owner_portfolio straight from Supabase under RLS.
This module serves what needs the backend: the project drill-down, the PDF /
Excel owner summary, the weekly email and a manual refresh of the snapshots.
"""

from __future__ import annotations

import io
import logging
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill
from reportlab.lib import colors
from reportlab.lib.pagesizes import landscape, letter
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
from supabase import Client

from app.services.financial_errors import FinancialError, money

logger = logging.getLogger(__name__)

STATUS_LABELS = {"on_track": "On track", "watch": "Watch", "at_risk": "At risk", "on_hold": "On hold",
                 "not_baselined": "No baseline yet"}
STATUS_ORDER = {"at_risk": 0, "on_hold": 1, "watch": 2, "on_track": 3, "not_baselined": 4}
ENTITY_LABELS = {"bluonx": "Blu OnX", "capstone": "Capstone", None: "Not classified"}
_STATUS_COLORS = {"on_track": "#16a34a", "watch": "#d97706", "at_risk": "#dc2626", "on_hold": "#64748b",
                  "not_baselined": "#94a3b8"}


def _d(v: Any) -> Decimal:
    return Decimal(str(v)) if v not in (None, "") else Decimal("0")


def usd(v: Any) -> str:
    return f"${_d(v):,.0f}"


def pct(v: Any) -> str:
    return "—" if v in (None, "") else f"{_d(v):.0f}%"


# ── Data ────────────────────────────────────────────────────────────────────


def portfolio(db: Client, entity: str | None = None) -> list[dict]:
    q = db.table("v_owner_portfolio").select("*")
    if entity in ("bluonx", "capstone"):
        q = q.eq("business_entity", entity)
    rows = q.execute().data or []
    return sorted(rows, key=lambda r: (STATUS_ORDER.get(r["health_status"], 9), -float(r["total_budget"] or 0)))


def totals(rows: list[dict]) -> dict:
    s = lambda k: sum((_d(r[k]) for r in rows), Decimal("0")).quantize(Decimal("0.01"))  # noqa: E731
    by_status: dict[str, int] = {}
    for r in rows:
        by_status[r["health_status"]] = by_status.get(r["health_status"], 0) + 1
    return {
        "projects": len(rows), "total_budget": money(s("total_budget")), "spent": money(s("spent")),
        "remaining": money(s("remaining")), "contingency_start": money(s("contingency_start")),
        "contingency_now": money(s("contingency_now")), "planned_total": money(s("planned_total")),
        "forecast_total": money(s("forecast_total")), "by_status": by_status,
    }


def drilldown(db: Client, project_id: str) -> dict:
    """9.5 — budget vs spent by line group, contingency trend, open alerts."""
    row = next((r for r in portfolio(db) if str(r["project_id"]) == project_id), None)
    if not row:
        raise FinancialError(404, "Project not found on the owner dashboard")
    lines = (
        db.table("v_budget_lines").select("section_name, line_type, budget_amount, committed, spent")
        .eq("project_id", project_id).execute()
    ).data or []
    groups: dict[str, dict] = {}
    for l in lines:
        if l["line_type"] == "contingency":
            continue
        name = l.get("section_name") or l["line_type"].replace("_", " ").title()
        g = groups.setdefault(name, {"group": name, "budget": Decimal("0"), "committed": Decimal("0"), "paid": Decimal("0")})
        g["budget"] += _d(l["budget_amount"])
        g["committed"] += _d(l["committed"])
        g["paid"] += _d(l["spent"])
    ledger = (
        db.table("contingency_ledger").select("created_at, balance_after, movement_type")
        .eq("project_id", project_id).order("entry_no").execute()
    ).data or []
    alerts = (
        db.table("v_financial_alerts").select("id, alert_type, severity, status, message, created_at")
        .eq("project_id", project_id).in_("status", ["open", "acknowledged", "proceed_approved", "on_hold"])
        .neq("alert_type", "bidding_checkpoint").order("created_at", desc=True).execute()
    ).data or []
    return {
        "project": row,
        "groups": [{**g, "budget": money(g["budget"]), "committed": money(g["committed"]), "paid": money(g["paid"])}
                   for g in groups.values()],
        "contingency_trend": [{"at": e["created_at"], "balance": e["balance_after"], "movement": e["movement_type"]}
                              for e in ledger],
        "alerts": alerts,
    }


def refresh_all(db: Client) -> dict:
    """Recalculate every active baselined project (snapshots + alerts)."""
    from app.services import financial_health_service

    ids = [
        str(r["id"]) for r in (
            db.table("projects").select("id").eq("budget_status", "baselined").is_("deleted_at", "null")
            .is_("archived_at", "null").execute()
        ).data or []
    ]
    failed = 0
    for pid in ids:
        try:
            financial_health_service.recalculate(db, pid)
        except Exception:  # noqa: BLE001 - one project must not stop the others
            failed += 1
            logger.exception("Owner refresh: project %s failed", pid)
    return {"projects": len(ids), "failed": failed}


# ── 9.6 Owner summary: PDF and Excel ────────────────────────────────────────

HEADERS = ["Project", "Status", "Budget", "Spent", "Remaining", "Contingency start", "Contingency now",
           "Contingency left", "Complete ($)", "Complete (work)", "Plan", "Forecast", "Planned end", "Forecast end",
           "Open alerts"]


def _row(r: dict) -> list:
    return [
        r["name"], STATUS_LABELS.get(r["health_status"], r["health_status"]), usd(r["total_budget"]), usd(r["spent"]),
        usd(r["remaining"]), usd(r["contingency_start"]), usd(r["contingency_now"]), pct(r["contingency_left_pct"]),
        pct(r["complete_dollars_pct"]), pct(r["complete_physical_pct"]), usd(r["planned_total"]),
        usd(r["forecast_total"]), r.get("planned_end") or "—", r.get("forecast_end") or "—", r.get("open_alerts", 0),
    ]


def _groups(rows: list[dict]) -> list[tuple[str, list[dict]]]:
    out = []
    for key in ("bluonx", "capstone", None):
        group = [r for r in rows if r.get("business_entity") == key]
        if group:
            out.append((ENTITY_LABELS[key], group))
    return out


def summary_pdf(rows: list[dict], generated: datetime | None = None) -> bytes:
    generated = generated or datetime.now(timezone.utc)
    styles = getSampleStyleSheet()
    buf = io.BytesIO()
    doc = SimpleDocTemplate(buf, pagesize=landscape(letter), leftMargin=0.4 * inch, rightMargin=0.4 * inch,
                            topMargin=0.5 * inch, bottomMargin=0.5 * inch, title="Owner summary")
    small = styles["BodyText"].clone("small", fontSize=7, leading=9)
    story = [Paragraph("BluOnX owner summary", styles["Title"]),
             Paragraph(f"Generated {generated:%B %d, %Y}. Status uses the contingency guardrail: at risk = contingency "
                       "is being used faster than the work is done.", styles["Italic"]), Spacer(1, 0.15 * inch)]
    for label, group in _groups(rows) or [("Projects", [])]:
        t = totals(group)
        story.append(Paragraph(f"{label}: {t['projects']} project(s) · budget {usd(t['total_budget'])} · spent "
                               f"{usd(t['spent'])} · contingency {usd(t['contingency_now'])} of {usd(t['contingency_start'])}",
                               styles["Heading3"]))
        data = [[Paragraph(f"<b>{h}</b>", small) for h in HEADERS]]
        data += [[Paragraph(str(c), small) for c in _row(r)] for r in group]
        table = Table(data, repeatRows=1)
        style = [("GRID", (0, 0), (-1, -1), 0.4, colors.HexColor("#d0d7de")),
                 ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#f1f5f9")), ("VALIGN", (0, 0), (-1, -1), "TOP")]
        for i, r in enumerate(group, start=1):
            style.append(("TEXTCOLOR", (1, i), (1, i), colors.HexColor(_STATUS_COLORS.get(r["health_status"], "#000000"))))
            if r["health_status"] == "at_risk":
                style.append(("BACKGROUND", (0, i), (-1, i), colors.HexColor("#fef2f2")))
        table.setStyle(TableStyle(style))
        story += [table, Spacer(1, 0.2 * inch)]
    doc.build(story)
    return buf.getvalue()


def summary_xlsx(rows: list[dict]) -> bytes:
    wb = Workbook()
    wb.remove(wb.active)
    red = PatternFill("solid", fgColor="FEE2E2")
    for label, group in _groups(rows) or [("Projects", [])]:
        ws = wb.create_sheet(label[:31])
        ws.append(HEADERS)
        for c in ws[1]:
            c.font = Font(bold=True)
        for r in group:
            values = [r["name"], STATUS_LABELS.get(r["health_status"], r["health_status"]),
                      *(float(_d(r[k])) for k in ("total_budget", "spent", "remaining", "contingency_start", "contingency_now")),
                      *(float(r[k]) if r.get(k) is not None else None
                        for k in ("contingency_left_pct", "complete_dollars_pct", "complete_physical_pct")),
                      float(_d(r["planned_total"])), float(_d(r["forecast_total"])),
                      r.get("planned_end"), r.get("forecast_end"), r.get("open_alerts", 0)]
            ws.append(values)
            if r["health_status"] == "at_risk":
                for c in ws[ws.max_row]:
                    c.fill = red
            for col in (3, 4, 5, 6, 7, 11, 12):
                ws.cell(row=ws.max_row, column=col).number_format = "$#,##0"
        t = totals(group)
        ws.append([])
        ws.append(["Total", "", float(_d(t["total_budget"])), float(_d(t["spent"])), float(_d(t["remaining"])),
                   float(_d(t["contingency_start"])), float(_d(t["contingency_now"])), None, None, None,
                   float(_d(t["planned_total"])), float(_d(t["forecast_total"]))])
        ws[ws.max_row][0].font = Font(bold=True)
        for i, w in enumerate([30, 14, 14, 14, 14, 16, 16, 14, 12, 14, 14, 14, 12, 12, 10], start=1):
            ws.column_dimensions[ws.cell(row=1, column=i).column_letter].width = w
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


def summary_name(ext: str, on: date | None = None) -> str:
    return f"owner-summary-{(on or date.today()).isoformat()}.{ext}"
