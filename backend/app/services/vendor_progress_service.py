"""Vendor progress % and invoice requests (Phase B).

Vendors report the % of their contract that is complete from an emailed link
(same security as milestone check-ins: the raw token is only in the email, its
SHA-256 hash is stored, opening the link records nothing, one submit per link).
With a progress report they can ask to be paid: the stored procedures work out
every amount (gross, retainage, net), never above 100% of the contract, one
open request per contract. A field manager agrees, adjusts the % or rejects;
agreeing creates the payment approval that follows the existing chain.

All writes go through fn_record_progress_report / fn_review_progress_report
(one transaction each). This module shapes parameters, stores files and reads.
"""

from __future__ import annotations

import hashlib
import logging
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any

from supabase import Client

from app.core.config import settings
from app.core.storage import delete_file, get_signed_url, unique_object_path, upload_file
from app.core.time import business_today
from app.services.bid_package_service import _generate_magic_link_token
from app.services.contingency_service import get_settings
from app.services.financial_errors import FinancialError, call_rpc, first

logger = logging.getLogger(__name__)

BUCKET = "vendor-progress"
MAX_FILE_MB = 25  # bucket limit; the vendor_invoice_max_mb setting can only lower it
MAX_PHOTOS = 10
REVIEW_DECISIONS = ("agree", "adjust", "reject")


def _sha256(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def _parse_ts(value: str) -> datetime:
    dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def max_file_bytes(db: Client) -> int:
    try:
        mb = int(get_settings(db).get("vendor_invoice_max_mb") or MAX_FILE_MB)
    except (TypeError, ValueError):
        mb = MAX_FILE_MB
    return max(1, min(mb, MAX_FILE_MB)) * 1024 * 1024


def link_days(db: Client) -> int:
    try:
        return max(1, min(int(get_settings(db).get("vendor_progress_link_days") or 14), 90))
    except (TypeError, ValueError):
        return 14


# ── Reads ───────────────────────────────────────────────────────────────────


def contract_row(db: Client, contract_id: str) -> dict:
    rows = db.table("v_contract_progress").select("*").eq("contract_id", contract_id).limit(1).execute().data or []
    if not rows:
        raise FinancialError(404, "Signed contract not found.")
    return rows[0]


def project_contracts(db: Client, project_id: str) -> list[dict]:
    return (
        db.table("v_contract_progress").select("*").eq("project_id", project_id).order("task_name").execute()
    ).data or []


def task_contract(db: Client, task_id: str) -> dict | None:
    rows = db.table("v_contract_progress").select("*").eq("task_id", task_id).limit(1).execute().data or []
    return rows[0] if rows else None


def list_reports(
    db: Client, *, contract_id: str | None = None, project_id: str | None = None, status: str | None = None,
    limit: int = 200,
) -> list[dict]:
    q = db.table("v_vendor_progress").select("*")
    if contract_id:
        q = q.eq("contract_id", contract_id)
    if project_id:
        q = q.eq("project_id", project_id)
    if status:
        q = q.eq("status", status)
    return q.order("created_at", desc=True).limit(limit).execute().data or []


def get_report(db: Client, report_id: str) -> dict:
    rows = db.table("v_vendor_progress").select("*").eq("id", report_id).limit(1).execute().data or []
    if not rows:
        raise FinancialError(404, "Progress report not found.")
    return rows[0]


def report_files(db: Client, report_id: str) -> dict:
    """Signed links (1 hour) to the report's photos and invoice PDF."""
    photos = db.table("vendor_progress_photos").select("id, storage_path, file_name, content_type") \
        .eq("report_id", report_id).order("created_at").execute().data or []
    inv = db.table("vendor_invoices").select("file_path, file_name").eq("report_id", report_id) \
        .limit(1).execute().data or []
    return {
        "photos": [
            {"id": p["id"], "file_name": p["file_name"], "content_type": p.get("content_type"),
             "url": get_signed_url(db, BUCKET, p["storage_path"])}
            for p in photos
        ],
        "invoice": (
            {"file_name": inv[0]["file_name"], "url": get_signed_url(db, BUCKET, inv[0]["file_path"])} if inv else None
        ),
    }


def invoice_for_payment(db: Client, payment_approval_id: str) -> dict | None:
    rows = db.table("vendor_invoices").select("*").eq("payment_approval_id", payment_approval_id) \
        .limit(1).execute().data or []
    return rows[0] if rows else None


def download(db: Client, path: str) -> bytes:
    return db.storage.from_(BUCKET).download(path)


# ── Links ───────────────────────────────────────────────────────────────────


def _vendor_contact(db: Client, vendor_id: str) -> dict:
    rows = db.table("vendor_contacts").select("id, full_name, email, is_primary") \
        .eq("vendor_id", vendor_id).execute().data or []
    rows = [r for r in rows if r.get("email")]
    rows.sort(key=lambda r: not r.get("is_primary"))
    if not rows:
        raise FinancialError(422, "The vendor has no contact email to send the link to.")
    return rows[0]


def mint_link(
    db: Client, contract_id: str, *, requested_by: str | None = None, note: str | None = None,
    contact: dict | None = None,
) -> tuple[dict, str, dict]:
    """New link for the contract (older unused links are revoked). Returns (link, url, contact)."""
    contract = contract_row(db, contract_id)
    if contract["contract_status"] not in ("executed", "active", "completed"):
        raise FinancialError(422, "Progress can be requested once the contract is signed.")
    contact = contact or _vendor_contact(db, str(contract["vendor_id"]))
    now = datetime.now(timezone.utc)
    db.table("vendor_progress_links").update({"revoked_at": now.isoformat()}) \
        .eq("contract_id", contract_id).is_("submitted_at", "null").is_("revoked_at", "null").execute()
    raw, token_hash = _generate_magic_link_token()
    link = first(db.table("vendor_progress_links").insert({
        "contract_id": contract_id, "vendor_contact_id": contact["id"], "requested_by": requested_by,
        "request_note": (note or "").strip() or None, "token_hash": token_hash,
        "expires_at": (now + timedelta(days=link_days(db))).isoformat(),
    }).execute().data)
    if not link:
        raise FinancialError(500, "The progress link could not be created.")
    return link, f"{settings.PORTAL_BASE_URL.rstrip('/')}/progress/{raw}", contact


def set_link_email(db: Client, link_id: str, email_log_id: str | None) -> None:
    if email_log_id and email_log_id != "sent":
        try:
            db.table("vendor_progress_links").update({"email_log_id": email_log_id}).eq("id", link_id).execute()
        except Exception:  # noqa: BLE001
            logger.warning("Could not link email %s to progress link %s", email_log_id, link_id)


def find_contract_for_vendor(db: Client, *, email: str, contract_number: str) -> tuple[dict, dict] | None:
    """Vendor self-service: the contract and the matching contact, or None.
    Never says why it did not match (no way to probe contracts or emails)."""
    rows = db.table("contracts").select("id, vendor_id, status").eq("contract_number", contract_number.strip()) \
        .limit(1).execute().data or []
    if not rows or rows[0]["status"] not in ("executed", "active", "completed"):
        return None
    contacts = db.table("vendor_contacts").select("id, full_name, email, is_primary") \
        .eq("vendor_id", rows[0]["vendor_id"]).execute().data or []
    match = [c for c in contacts if (c.get("email") or "").strip().lower() == email.strip().lower()]
    return (rows[0], match[0]) if match else None


def resolve_link(db: Client, raw_token: str) -> dict:
    """The live link for a raw token, or FinancialError 404 (unknown) / 410 (used, revoked, expired)."""
    rows = db.table("vendor_progress_links").select("*").eq("token_hash", _sha256(raw_token)) \
        .limit(1).execute().data or []
    if not rows:
        raise FinancialError(404, "This link is not valid.")
    link = rows[0]
    if link.get("submitted_at"):
        raise FinancialError(410, "This link has already been used. Ask for a new one to report again.")
    if link.get("revoked_at") or _parse_ts(link["expires_at"]) <= datetime.now(timezone.utc):
        raise FinancialError(410, "This link has expired. Ask for a new one.")
    return link


def portal_context(db: Client, raw_token: str) -> dict:
    """What the vendor page shows. Opening the link records nothing but the first view time."""
    link = resolve_link(db, raw_token)
    if not link.get("first_opened_at"):
        try:
            db.table("vendor_progress_links").update({"first_opened_at": datetime.now(timezone.utc).isoformat()}) \
                .eq("id", link["id"]).execute()
        except Exception:  # noqa: BLE001
            logger.warning("Could not stamp first view of progress link %s", link["id"])
    c = contract_row(db, str(link["contract_id"]))
    contact = db.table("vendor_contacts").select("full_name").eq("id", link["vendor_contact_id"]) \
        .maybe_single().execute()
    milestones = db.table("milestones").select("id, name, status, start_date, end_date") \
        .eq("contract_id", str(link["contract_id"])).neq("status", "cancelled").order("sort_order") \
        .order("start_date").execute().data or []
    history = [
        {k: r.get(k) for k in ("id", "created_at", "reported_percent", "status", "agreed_percent", "review_note",
                                "invoice_number", "invoice_kind", "net_amount", "invoice_status", "payment_status")}
        for r in list_reports(db, contract_id=str(link["contract_id"]), limit=20) if r["status"] != "superseded"
    ]
    billed = Decimal(str(c.get("billed_to_date") or 0))
    value = Decimal(str(c.get("contract_value") or 0))
    return {
        "contract": {
            "contract_number": c["contract_number"], "project_name": c["project_name"], "task_name": c["task_name"],
            "vendor_name": c["vendor_name"], "billing_method": c["billing_method"],
            "retainage_percent": c.get("retainage_percent"), "contract_value": c.get("contract_value"),
            "billed_to_date": c.get("billed_to_date"), "billed_percent": c.get("billed_percent"),
            "left_to_bill": c.get("left_to_bill"), "pending_invoice": c.get("pending_invoice"),
            "retainage_held": c.get("retainage_held"), "agreed_percent": c.get("agreed_percent"),
            "latest_reported_percent": c.get("latest_reported_percent"),
        },
        "contact_name": ((contact.data if contact else None) or {}).get("full_name"),
        "request_note": link.get("request_note"),
        "expires_at": link["expires_at"],
        "milestones": milestones,
        "history": history,
        "can_request_payment": bool(c.get("budget_line_id")) and not c.get("open_invoice_id"),
        "can_release_retainage": value > 0 and billed >= value and Decimal(str(c.get("retainage_held") or 0)) > 0,
        "waiting_review": bool(c.get("open_invoice_id")),
        "max_file_mb": max_file_bytes(db) // (1024 * 1024),
    }


# ── Writes ──────────────────────────────────────────────────────────────────


def store_files(db: Client, contract_id: str, files: list[tuple[str, str, bytes]], folder: str) -> list[dict]:
    """Upload (name, content_type, bytes) files; returns [{path, name, type, size}]."""
    stored: list[dict] = []
    try:
        for name, ctype, data in files:
            path = unique_object_path(f"{contract_id}/{folder}", name)
            upload_file(db, BUCKET, path, data, ctype)
            stored.append({"path": path, "name": name, "type": ctype, "size": len(data)})
    except Exception:
        remove_files(db, stored)
        raise
    return stored


def remove_files(db: Client, stored: list[dict]) -> None:
    for f in stored:
        delete_file(db, BUCKET, f["path"])


def record(
    db: Client, *, contract_id: str, percent: Decimal, note: str | None, milestone_id: str | None,
    link: dict | None, actor_id: str | None, photos: list[dict], invoice: dict | None,
) -> dict:
    """fn_record_progress_report (with the optional payment request in the same
    transaction). Returns the report as v_vendor_progress shows it."""
    params: dict[str, Any] = {
        "p_contract_id": contract_id, "p_percent": str(percent), "p_note": note, "p_milestone_id": milestone_id,
        "p_link_id": link["id"] if link else None,
        "p_vendor_contact_id": link["vendor_contact_id"] if link else None,
        "p_actor": None if link else actor_id, "p_photos": photos,
        "p_today": business_today().isoformat(), "p_invoice": invoice,
    }
    report = first(call_rpc(db, "fn_record_progress_report", params, "The progress could not be recorded."))
    if not report:
        raise FinancialError(500, "The progress could not be recorded.")
    return get_report(db, str(report["id"]))


def invoice_payload(*, kind: str, number: str | None, invoice_date: date | None, stored: dict) -> dict:
    return {"kind": kind, "number": (number or "").strip(), "date": invoice_date.isoformat() if invoice_date else "",
            "path": stored["path"], "name": stored["name"]}


def review(db: Client, *, report_id: str, actor_id: str, decision: str, percent: Decimal | None,
           note: str | None) -> dict:
    if decision not in REVIEW_DECISIONS:
        raise FinancialError(422, "Choose agree, adjust or reject.")
    call_rpc(db, "fn_review_progress_report", {
        "p_report_id": report_id, "p_actor": actor_id, "p_decision": decision,
        "p_percent": None if percent is None else str(percent), "p_note": note,
    }, "The review could not be saved.")
    return get_report(db, report_id)


# ── Health input (B.6) ──────────────────────────────────────────────────────


def physical_done_pct(db: Client, project_id: str) -> Decimal | None:
    """Physical % done for the contingency check, from agreed vendor progress.

    None while no contract on the project has an agreed % (the milestone count
    is used then, as before). Otherwise a contract-value-weighted average: each
    contract counts at its agreed %, or its completed-milestone share when it
    has none yet, or 0 when it has neither.
    """
    rows = project_contracts(db, project_id)
    if not any(r.get("agreed_percent") is not None for r in rows):
        return None
    total = done = Decimal("0")
    for r in rows:
        value = Decimal(str(r.get("contract_value") or 0))
        if value <= 0:
            continue
        if r.get("agreed_percent") is not None:
            pct = Decimal(str(r["agreed_percent"]))
        elif r.get("milestones_total"):
            pct = Decimal(r.get("milestones_completed") or 0) * 100 / Decimal(r["milestones_total"])
        else:
            pct = Decimal("0")
        total += value
        done += value * pct / 100
    return None if total <= 0 else done * 100 / total
