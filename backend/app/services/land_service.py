"""Land contract critical dates (plan v1.1 · Task 2.3 / client feedback 4.5).

Due diligence end, earnest money going non-refundable, extension deadlines and
closings, per land line. The daily long-tail job reminds the project manager
and the land team before each open date (`land_reminder_days`, default 30, 7
and 1 days). Marking a date done stops its reminders.
"""

from __future__ import annotations

from datetime import date
from typing import Any

from postgrest.exceptions import APIError
from supabase import Client

from app.models.budgets import LandCriticalDateCreate, LandCriticalDateUpdate
from app.services.budget_service import _land_line
from app.services.financial_errors import FinancialError, money, to_financial_error

KIND_LABELS = {
    "due_diligence_end": "Due diligence ends",
    "earnest_money_nonrefundable": "Earnest money goes non-refundable",
    "extension_deadline": "Extension deadline",
    "closing": "Closing",
    "other": "Other",
}


def label(row: dict) -> str:
    return (row.get("label") or "").strip() or KIND_LABELS.get(row.get("kind") or "", "Land date")


def list_dates(db: Client, project_id: str) -> list[dict]:
    rows = (
        db.table("land_critical_dates").select("*").eq("project_id", project_id).is_("deleted_at", "null")
        .order("due_date").execute()
    ).data or []
    return [{**r, "display_label": label(r)} for r in rows]


def _get(db: Client, date_id: str) -> dict:
    resp = db.table("land_critical_dates").select("*").eq("id", date_id).maybe_single().execute()
    row = resp.data if resp else None
    if not row or row.get("deleted_at"):
        raise FinancialError(404, "Land date not found")
    return row


def _clean(changes: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in changes.items():
        if isinstance(v, date):
            out[k] = v.isoformat()
        elif k == "amount":
            out[k] = money(v)
        elif isinstance(v, str):
            out[k] = v.strip() or None
        else:
            out[k] = v
    return out


def add_date(db: Client, *, line_id: str, payload: LandCriticalDateCreate, actor_id: str) -> dict:
    line = _land_line(db, line_id)
    row = {**_clean(payload.model_dump()), "project_id": str(line["project_id"]), "budget_line_id": str(line_id),
           "created_by": str(actor_id)}
    try:
        resp = db.table("land_critical_dates").insert(row).execute()
    except APIError as exc:
        raise to_financial_error(exc, "The land date could not be saved.") from exc
    out = (resp.data or [row])[0]
    return {**out, "display_label": label(out)}


def update_date(db: Client, *, date_id: str, payload: LandCriticalDateUpdate, actor_id: str) -> dict:
    current = _get(db, date_id)
    _land_line(db, current["budget_line_id"])
    changes = payload.model_dump(exclude_unset=True)
    completed = changes.pop("completed", None)
    row = _clean(changes)
    if "due_date" in row and row["due_date"] != current.get("due_date"):
        # A moved date is reminded again from scratch.
        row.update(last_reminder_days=None, last_reminded_at=None)
    if completed is True:
        row.update(completed_at="now()", completed_by=str(actor_id))
    elif completed is False:
        row.update(completed_at=None, completed_by=None, last_reminder_days=None, last_reminded_at=None)
    if not row:
        return {**current, "display_label": label(current)}
    try:
        resp = db.table("land_critical_dates").update(row).eq("id", date_id).execute()
    except APIError as exc:
        raise to_financial_error(exc, "The land date could not be saved.") from exc
    out = (resp.data or [{**current, **row}])[0]
    return {**out, "display_label": label(out)}


def delete_date(db: Client, *, date_id: str) -> dict:
    current = _get(db, date_id)
    _land_line(db, current["budget_line_id"])
    db.table("land_critical_dates").update({"deleted_at": "now()"}).eq("id", date_id).execute()
    return current


def reminder_tier(days_left: int, tiers: list[int], last: int | None) -> int | None:
    """The reminder due now: the smallest tier the date has reached, if not sent yet.

    tiers = [30, 7, 1]: 20 days left → 30 (once); 5 days left → 7; the day before → 1.
    """
    if days_left < 0:
        return None
    reached = [t for t in tiers if days_left <= t]
    if not reached:
        return None
    tier = min(reached)
    if last is not None and last <= tier:
        return None
    return tier
