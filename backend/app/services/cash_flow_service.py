"""Cash flow forecasting (Phase 8 · Module 8).

`recalculate` rebuilds one project's forecast: fn_project_cash_inputs → the pure
engine (cash_schedule) → fn_replace_cash_forecast, which only touches OPEN
months. It runs after every budget, award, payment, variance, closing, escrow,
tax or date change (financial_health_service.after_change calls it).

The read side rolls cash_flow_entries (v_cash_flow) up line → project → all
projects, by month, quarter or year, split by cash bucket and direction.
"""

from __future__ import annotations

import csv
import io
import logging
from datetime import date
from decimal import Decimal
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Font
from postgrest.exceptions import APIError
from supabase import Client

from app.core.auth import user_has_any_role
from app.services import cash_schedule as engine
from app.services.financial_errors import FinancialError, call_rpc, first, money, to_financial_error

logger = logging.getLogger(__name__)

OUT_BUCKETS = ("land", "vertical_construction", "overhead")
IN_BUCKETS = ("deposits", "closings", "reimbursements")
BUCKET_LABELS = {
    "land": "Land", "vertical_construction": "Vertical construction", "overhead": "Overhead",
    "deposits": "Deposits", "closings": "Closings", "reimbursements": "Reimbursements / credits",
}
_PAGE = 1000


def _d(v: Any) -> Decimal:
    return Decimal(str(v)) if v not in (None, "") else Decimal("0")


def can_close_months(user: dict) -> bool:
    held = set(user.get("roles") or []) | {user.get("role")}
    return bool(held & {"finance", "executive"})


def can_edit_company(user: dict) -> bool:
    return user_has_any_role(user, "finance", "executive")


# ── 8.1 Recalculation ───────────────────────────────────────────────────────


def recalculate(db: Client, project_id: str) -> dict:
    data = first(call_rpc(db, "fn_project_cash_inputs", {"p_project": str(project_id)},
                          "The cash flow could not be calculated."))
    if not data:
        raise FinancialError(404, "Project not found")
    if data.get("budget_status") == "none":
        return {"rows": 0, "unscheduled": []}
    schedule = engine.build(data)
    rows = [r.as_json() for r in engine.merge(schedule.rows)]
    n = call_rpc(db, "fn_replace_cash_forecast", {"p_project": str(project_id), "p_rows": rows},
                 "The cash flow could not be saved.")
    return {"rows": n or 0, "unscheduled": schedule.unscheduled}


def safe_recalculate(db: Client, project_id: Any) -> None:
    try:
        if project_id:
            recalculate(db, str(project_id))
    except Exception:  # noqa: BLE001 - the change it follows has committed
        logger.exception("Cash flow: recalculation failed for project %s", project_id)


# ── 8.6 Roll-ups ────────────────────────────────────────────────────────────


def _entries(db: Client, *, project_id: str | None, start: date | None, end: date | None,
             entity: str | None = None) -> list[dict]:
    rows: list[dict] = []
    while True:
        q = db.table("v_cash_flow").select("*")
        if project_id:
            q = q.eq("project_id", project_id)
        if start:
            q = q.gte("period_month", start.isoformat())
        if end:
            q = q.lte("period_month", end.isoformat())
        if entity:
            q = q.eq("entity", entity)
        batch = (q.order("period_month").order("id").range(len(rows), len(rows) + _PAGE - 1).execute()).data or []
        rows.extend(batch)
        if len(batch) < _PAGE:
            return rows


def _period(row: dict, group: str) -> str:
    key = {"month": "period_month", "quarter": "period_quarter", "year": "period_year"}[group]
    return str(row[key])[:10]


def period_label(period: str, group: str) -> str:
    d = date.fromisoformat(period)
    if group == "year":
        return str(d.year)
    if group == "quarter":
        return f"Q{(d.month - 1) // 3 + 1} {d.year}"
    return d.strftime("%b %Y")


def rollup(rows: list[dict], group: str) -> list[dict]:
    periods: dict[str, dict] = {}
    for r in rows:
        p = _period(r, group)
        cur = periods.setdefault(p, {
            "period": p, "label": period_label(p, group), "out": {b: Decimal("0") for b in OUT_BUCKETS},
            "in": {b: Decimal("0") for b in IN_BUCKETS + ("land",)}, "closed": True,
        })
        side = "in" if r["direction"] == "in" else "out"
        bucket = r["cash_bucket"]
        cur[side][bucket] = cur[side].get(bucket, Decimal("0")) + _d(r["amount"])
        cur["closed"] = cur["closed"] and bool(r.get("month_closed"))
    out = []
    for p in sorted(periods):
        cur = periods[p]
        total_out = sum(cur["out"].values(), Decimal("0"))
        total_in = sum(cur["in"].values(), Decimal("0"))
        out.append({
            "period": p, "label": cur["label"], "closed": cur["closed"],
            "out": {k: money(v) for k, v in cur["out"].items()},
            "in": {k: money(v) for k, v in cur["in"].items() if v or k in IN_BUCKETS},
            "total_out": money(total_out), "total_in": money(total_in), "net": money(total_in - total_out),
        })
    return out


def by_line(rows: list[dict], group: str) -> list[dict]:
    """Line → periods, for the project table."""
    lines: dict[str, dict] = {}
    for r in rows:
        key = r.get("budget_line_id") or r.get("escrow_id") or r.get("company_cash_item_id") or "other"
        name = r.get("line_name") or r.get("source_note") or "Other"
        cur = lines.setdefault(str(key), {"key": str(key), "name": name, "line_type": r.get("line_type"),
                                          "bucket": r["cash_bucket"], "periods": {}, "total": Decimal("0")})
        signed = _d(r["signed_amount"])
        p = _period(r, group)
        cur["periods"][p] = cur["periods"].get(p, Decimal("0")) + signed
        cur["total"] += signed
    return [
        {**v, "periods": {k: money(x) for k, x in v["periods"].items()}, "total": money(v["total"])}
        for v in sorted(lines.values(), key=lambda x: x["name"])
    ]


def project_view(db: Client, project_id: str, group: str, user: dict) -> dict:
    result = recalculate(db, project_id)  # always current when opened
    rows = _entries(db, project_id=project_id, start=None, end=None)
    proposals = (
        db.table("line_date_proposals").select("*, budget_lines(name)").eq("project_id", project_id)
        .eq("status", "pending").order("created_at").execute()
    ).data or []
    return {
        "group": group,
        "periods": rollup(rows, group),
        "lines": by_line(rows, group),
        "unscheduled": result["unscheduled"],
        "proposals": [{**p, "line_name": (p.get("budget_lines") or {}).get("name")} for p in proposals],
        "permissions": {"decide_dates": user_has_any_role(user, "project_manager")},
    }


def portfolio_view(db: Client, group: str, start: date | None, end: date | None, entity: str | None = None) -> dict:
    rows = _entries(db, project_id=None, start=start, end=end, entity=entity)
    projects: dict[str, dict] = {}
    for r in rows:
        key = str(r.get("project_id") or "company")
        cur = projects.setdefault(key, {"project_id": r.get("project_id"),
                                        "name": r.get("project_name") or "Company (no project)",
                                        "out": Decimal("0"), "in": Decimal("0")})
        cur["in" if r["direction"] == "in" else "out"] += _d(r["amount"])
    return {
        "group": group,
        "periods": rollup(rows, group),
        "projects": [{**v, "out": money(v["out"]), "in": money(v["in"]), "net": money(v["in"] - v["out"])}
                     for v in sorted(projects.values(), key=lambda x: x["name"])],
    }


def period_detail(db: Client, month: date, project_id: str | None) -> list[dict]:
    """"What cash is going out the door in January 2027?" — every entry of the month."""
    rows = _entries(db, project_id=project_id, start=month, end=month)
    return [
        {"project_name": r.get("project_name") or "Company", "line_name": r.get("line_name"),
         "note": r.get("source_note"), "direction": r["direction"], "bucket": r["cash_bucket"],
         "amount": money(_d(r["amount"])), "kind": r["entry_kind"], "closed": r.get("month_closed")}
        for r in sorted(rows, key=lambda x: (x["direction"], -float(x["amount"])))
    ]


def export(rows: list[dict], group: str, fmt: str) -> tuple[str, str, bytes]:
    periods = rollup(rows, group)
    header = ["Period", *(BUCKET_LABELS[b] + " (out)" for b in OUT_BUCKETS), "Deposits (in)", "Closings (in)",
              "Reimbursements / credits (in)", "Escrow returns (in)", "Total out", "Total in", "Net", "Closed"]
    data = [
        [p["label"], *(p["out"][b] for b in OUT_BUCKETS), p["in"].get("deposits", "0.00"), p["in"].get("closings", "0.00"),
         p["in"].get("reimbursements", "0.00"), p["in"].get("land", "0.00"), p["total_out"], p["total_in"], p["net"], "yes" if p["closed"] else ""]
        for p in periods
    ]
    detail_header = ["Month", "Project", "Line", "Note", "Direction", "Bucket", "Amount", "Kind"]
    detail = [[str(r["period_month"])[:7], r.get("project_name") or "Company", r.get("line_name") or "",
               r.get("source_note") or "", r["direction"], BUCKET_LABELS.get(r["cash_bucket"], r["cash_bucket"]),
               money(_d(r["amount"])), r["entry_kind"]] for r in rows]
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(header)
        w.writerows(data)
        w.writerow([])
        w.writerow(detail_header)
        w.writerows(detail)
        return "text/csv; charset=utf-8", "csv", buf.getvalue().encode("utf-8-sig")
    wb = Workbook()
    ws = wb.active
    ws.title = "Cash flow"
    for title, head, body in ((ws, header, data), (wb.create_sheet("Entries"), detail_header, detail)):
        title.append(head)
        for c in title[1]:
            c.font = Font(bold=True)
        for row in body:
            title.append([float(v) if isinstance(v, str) and v.replace(".", "", 1).replace("-", "", 1).isdigit() else v
                          for v in row])
    out = io.BytesIO()
    wb.save(out)
    return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xlsx", out.getvalue()


# ── 8.3 Date proposals ──────────────────────────────────────────────────────


def propose_from_milestone(db: Client, *, task_id: Any, milestone_id: Any, new_end: date, actor_id: Any) -> None:
    """A milestone reschedule proposes a later line end date. Never raises."""
    try:
        pid = db.rpc("fn_propose_line_end_date", {
            "p_task_id": str(task_id), "p_milestone_id": str(milestone_id),
            "p_new_end": new_end.isoformat(), "p_actor": str(actor_id) if actor_id else None,
        }).execute().data
        if not pid:
            return
        from app.services.notification_service import create_notification

        row = db.table("line_date_proposals").select("project_id, proposed_end_date, budget_lines(name)") \
            .eq("id", str(pid)).maybe_single().execute()
        p = (row.data if row else None) or {}
        project = db.table("projects").select("name, manager_id").eq("id", p.get("project_id")).maybe_single().execute()
        proj = (project.data if project else None) or {}
        managers = [proj["manager_id"]] if proj.get("manager_id") else [
            r["user_id"] for r in (db.table("user_roles").select("user_id").eq("role", "project_manager")
                                   .is_("revoked_at", "null").execute()).data or []]
        for uid in set(map(str, managers)):
            create_notification(
                db, user_id=uid, notification_type="line_date_proposed",
                title=f"New end date to confirm: {proj.get('name', '')}",
                message=f"A milestone reschedule moves \"{(p.get('budget_lines') or {}).get('name')}\" to "
                        f"{p.get('proposed_end_date')}. Confirm it to re-spread the cash flow.",
                reference_type="cash_flow", reference_id=p.get("project_id"),
            )
    except Exception:  # noqa: BLE001
        logger.exception("Cash flow: date proposal for milestone %s failed", milestone_id)


def decide_proposal(db: Client, *, proposal_id: str, accept: bool, note: str | None, actor_id: str) -> dict:
    row = first(call_rpc(db, "fn_decide_line_date_proposal",
                         {"p_id": proposal_id, "p_actor": str(actor_id), "p_accept": accept, "p_note": note},
                         "The new date could not be saved."))
    if not row:
        raise FinancialError(404, "Proposal not found")
    return row


def date_history(db: Client, line_id: str) -> list[dict]:
    return (
        db.table("budget_line_date_changes").select("*").eq("budget_line_id", line_id).order("change_no").execute()
    ).data or []


# ── 8.4 Months ──────────────────────────────────────────────────────────────


def months(db: Client) -> list[dict]:
    return (db.table("accounting_periods").select("*").order("period_month", desc=True).execute()).data or []


def close_month(db: Client, *, month: date, note: str | None, actor_id: str) -> dict:
    return first(call_rpc(db, "fn_close_accounting_month",
                          {"p_month": month.replace(day=1).isoformat(), "p_actor": str(actor_id), "p_notes": note},
                          "The month could not be closed.")) or {}


# ── 8.5 Company cash items ──────────────────────────────────────────────────


def list_items(db: Client, start: date | None, end: date | None) -> list[dict]:
    q = db.table("company_cash_items").select("*, projects(name)").is_("deleted_at", "null")
    if start:
        q = q.gte("period_month", start.isoformat())
    if end:
        q = q.lte("period_month", end.isoformat())
    rows = q.order("period_month").execute().data or []
    return [{**r, "project_name": (r.get("projects") or {}).get("name")} for r in rows]


def _item_row(payload) -> dict:
    data = payload.model_dump(mode="json")
    data["period_month"] = payload.period_month.replace(day=1).isoformat()
    data["project_id"] = str(payload.project_id) if payload.project_id else None
    return data


def save_item(db: Client, *, item_id: str | None, payload, actor_id: str) -> dict:
    row = _item_row(payload)
    try:
        if item_id:
            resp = db.table("company_cash_items").update(row).eq("id", item_id).is_("deleted_at", "null").execute()
        else:
            resp = db.table("company_cash_items").insert({**row, "created_by": actor_id}).execute()
    except APIError as exc:
        raise to_financial_error(exc, "The cash item could not be saved.") from exc
    out = first(resp.data)
    if not out:
        raise FinancialError(404, "Cash item not found")
    return out


def delete_item(db: Client, item_id: str) -> None:
    try:
        db.table("company_cash_items").update({"deleted_at": "now()"}).eq("id", item_id).execute()
    except APIError as exc:
        raise to_financial_error(exc, "The cash item could not be deleted.") from exc


def import_items(db: Client, *, items: list, actor_id: str) -> int:
    rows = [{**_item_row(i), "source": "csv_import", "created_by": actor_id} for i in items]
    try:
        resp = db.table("company_cash_items").insert(rows).execute()
    except APIError as exc:
        raise to_financial_error(exc, "The import could not be saved (a row may fall in a closed month).") from exc
    return len(resp.data or [])


# ── 8.2 Contract terms ──────────────────────────────────────────────────────


def update_contract_terms(db: Client, *, contract_id: str, terms: int | None, retainage: Decimal | None) -> str:
    resp = db.table("contracts").select("id, task_id").eq("id", contract_id).maybe_single().execute()
    if not resp or not resp.data:
        raise FinancialError(404, "Contract not found")
    db.table("contracts").update({"payment_terms_days": terms, "retainage_percent": money(retainage)}) \
        .eq("id", contract_id).execute()
    task = db.table("tasks").select("project_id").eq("id", resp.data["task_id"]).maybe_single().execute()
    return str(((task.data if task else None) or {}).get("project_id"))
