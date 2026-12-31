"""Financial audit trail (Phase 10 · Task 10.3).

Reads public.v_financial_audit_trail (4.17.0): every financial action with who,
what, when and amount. Filters by project, source, dates and free text, and
exports to Excel or CSV.
"""

from __future__ import annotations

import csv
import io
from datetime import date
from typing import Any

from supabase import Client

VIEW = "v_financial_audit_trail"
SOURCES = {
    "contingency": "Contingency ledger",
    "top_up": "Contingency top-up",
    "payment": "Payment approval",
    "variance": "Variance",
    "escrow": "Escrow / bond / HOA",
    "alert": "Alert decision",
    "date_change": "Date change",
    "month_close": "Month close",
    "handoff": "Finance hand-off",
}
_PAGE = 1000
_CAP = 20000  # rows read per request; the trail is per project in practice


def _label(action: str) -> str:
    return (action or "").replace("_", " ").capitalize()


def _matches(row: dict, q: str | None, date_from: date | None, date_to: date | None) -> bool:
    day = str(row.get("occurred_at") or "")[:10]
    if date_from and day and day < date_from.isoformat():
        return False
    if date_to and day and day > date_to.isoformat():
        return False
    if q:
        hay = " ".join(str(row.get(k) or "") for k in ("action", "detail", "actor_name", "project_name", "source"))
        if q.lower() not in hay.lower():
            return False
    return True


def entries(
    db: Client, *, project_id: str | None = None, source: str | None = None, q: str | None = None,
    date_from: date | None = None, date_to: date | None = None,
) -> list[dict[str, Any]]:
    """Every matching entry, newest first."""
    rows: list[dict] = []
    start = 0
    while start < _CAP:
        query = db.table(VIEW).select("*")
        if project_id:
            query = query.eq("project_id", project_id)
        if source:
            query = query.eq("source", source)
        page = (query.order("occurred_at", desc=True).range(start, start + _PAGE - 1).execute()).data or []
        rows.extend(page)
        if len(page) < _PAGE:
            break
        start += _PAGE
    q = (q or "").strip() or None
    out = []
    for r in rows:
        if _matches(r, q, date_from, date_to):
            out.append({**r, "source_label": SOURCES.get(r.get("source"), r.get("source")),
                        "action_label": _label(r.get("action"))})
    out.sort(key=lambda r: str(r.get("occurred_at") or ""), reverse=True)
    return out


_COLUMNS = (
    ("occurred_at", "When"), ("project_name", "Project"), ("source_label", "Area"),
    ("action_label", "What"), ("actor_name", "Who"), ("amount", "Amount"), ("detail", "Details"),
)


def export(rows: list[dict], fmt: str) -> tuple[bytes, str, str]:
    """(content, media type, file extension)."""
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow([h for _, h in _COLUMNS])
        for r in rows:
            w.writerow(["" if r.get(k) is None else r.get(k) for k, _ in _COLUMNS])
        return buf.getvalue().encode("utf-8-sig"), "text/csv", "csv"

    from openpyxl import Workbook
    from openpyxl.styles import Font

    wb = Workbook()
    ws = wb.active
    ws.title = "Audit trail"
    ws.append([h for _, h in _COLUMNS])
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for r in rows:
        values = []
        for k, _ in _COLUMNS:
            v = r.get(k)
            if k == "amount" and v not in (None, ""):
                v = float(v)
            elif k == "occurred_at" and v:
                v = str(v).replace("T", " ")[:19]
            values.append(v)
        ws.append(values)
    for col, width in zip("ABCDEFG", (20, 28, 22, 28, 24, 14, 60)):
        ws.column_dimensions[col].width = width
    for row in ws.iter_rows(min_row=2, min_col=6, max_col=6):
        for cell in row:
            cell.number_format = "#,##0.00"
    ws.freeze_panes = "A2"
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx"


def project_assignments(db: Client) -> list[dict[str, Any]]:
    """Task 10.2: manager, field manager and business entity of every project."""
    rows = (
        db.table("projects").select("id, name, status, manager_id, field_manager_id, business_entity")
        .is_("deleted_at", "null").order("name").execute()
    ).data or []
    return rows
