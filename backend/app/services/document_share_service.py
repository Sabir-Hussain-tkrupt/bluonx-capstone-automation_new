"""Send project documents outside bidding (client request, Dec 2026).

A project manager picks project documents and recipients (vendors in the
system and / or any email address) and the system emails each recipient a
private download link. The link needs no login and works until it expires
(`document_share_link_days`, default 30) or is revoked. One share row per
recipient, so each link can be tracked and revoked on its own.

Downloads go through the backend: opening a file asks for a fresh 10-minute
storage link, so an expired or revoked share stops working at once.
"""

from __future__ import annotations

import hashlib
import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from supabase import Client

from app.core.config import settings
from app.core.storage import get_signed_url
from app.services.bid_package_service import _generate_magic_link_token
from app.services.financial_errors import FinancialError

logger = logging.getLogger(__name__)

BUCKET = "project-documents"
DEFAULT_DAYS = 30
MAX_DAYS = 90
MAX_RECIPIENTS = 25
DOWNLOAD_LINK_SECONDS = 600


def _sha256(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _parse_ts(value: Any) -> datetime:
    dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def link_days(db: Client) -> int:
    try:
        rows = db.table("financial_settings").select("value").eq("setting_key", "document_share_link_days") \
            .limit(1).execute().data or []
        return max(1, min(int(rows[0]["value"] if rows else DEFAULT_DAYS), MAX_DAYS))
    except Exception:  # noqa: BLE001 - before the migration, or a bad value
        return DEFAULT_DAYS


def share_url(raw_token: str) -> str:
    return f"{settings.PORTAL_BASE_URL.rstrip('/')}/shared/{raw_token}"


def status_of(share: dict, now: datetime | None = None) -> str:
    if share.get("revoked_at"):
        return "revoked"
    if _parse_ts(share["expires_at"]) <= (now or _now()):
        return "expired"
    return "active"


# ── Sending ─────────────────────────────────────────────────────────────────


def _project(db: Client, project_id: str) -> dict:
    resp = db.table("projects").select("id, name, archived_at, deleted_at").eq("id", project_id).maybe_single().execute()
    project = resp.data if resp else None
    if not project or project.get("deleted_at"):
        raise FinancialError(404, "Project not found")
    return project


def _documents(db: Client, project_id: str, document_ids: list[str]) -> list[dict]:
    ids = list(dict.fromkeys(str(d) for d in document_ids))
    if not ids:
        raise FinancialError(422, "Choose at least one document to send.")
    rows = (
        db.table("project_documents").select("id, file_name, file_size").eq("project_id", project_id)
        .in_("id", ids).execute()
    ).data or []
    if len(rows) != len(ids):
        raise FinancialError(422, "One of the documents is not on this project any more. Refresh and try again.")
    order = {d: i for i, d in enumerate(ids)}
    return sorted(rows, key=lambda r: order[str(r["id"])])


def _vendor_recipients(db: Client, vendor_ids: list[str]) -> list[dict]:
    ids = list(dict.fromkeys(str(v) for v in vendor_ids))
    if not ids:
        return []
    vendors = {
        str(v["id"]): v for v in (
            db.table("vendors").select("id, company_name, deleted_at").in_("id", ids).execute()
        ).data or [] if not v.get("deleted_at")
    }
    contacts = (
        db.table("vendor_contacts").select("vendor_id, full_name, email, is_primary").in_("vendor_id", ids)
        .execute()
    ).data or []
    out, missing = [], []
    for vid in ids:
        vendor = vendors.get(vid)
        if not vendor:
            raise FinancialError(422, "One of the vendors was not found. Refresh and try again.")
        mine = sorted((c for c in contacts if str(c["vendor_id"]) == vid and c.get("email")),
                      key=lambda c: not c.get("is_primary"))
        if not mine:
            missing.append(vendor["company_name"])
            continue
        out.append({"email": mine[0]["email"].strip(), "name": mine[0].get("full_name"),
                    "vendor_id": vid, "vendor_name": vendor["company_name"]})
    if missing:
        raise FinancialError(422, f"No contact email for: {', '.join(missing)}. Add a contact to the vendor first.")
    return out


def recipient_options(db: Client) -> list[dict]:
    """Every active vendor with its contacts, city and trades, for the picker.

    The picker loads this once and filters in the browser, so all matches show
    and two companies with the same name can be told apart.
    """
    vendors = (
        db.table("vendors").select("id, company_name, city, state").eq("status", "active").is_("deleted_at", "null")
        .order("company_name").limit(5000).execute()
    ).data or []
    if not vendors:
        return []
    contacts = (
        db.table("vendor_contacts").select("id, vendor_id, full_name, email, title, is_primary")
        .order("full_name").limit(20000).execute()
    ).data or []
    trades = (
        db.table("vendor_trades").select("vendor_id, trades(name)").limit(20000).execute()
    ).data or []
    by_vendor: dict[str, list[dict]] = {}
    for c in contacts:
        if c.get("email"):
            by_vendor.setdefault(str(c["vendor_id"]), []).append(
                {k: c.get(k) for k in ("id", "full_name", "email", "title", "is_primary")})
    trade_names: dict[str, list[str]] = {}
    for t in trades:
        name = (t.get("trades") or {}).get("name")
        if name:
            trade_names.setdefault(str(t["vendor_id"]), []).append(name)
    out = []
    for v in vendors:
        people = sorted(by_vendor.get(str(v["id"]), []), key=lambda c: (not c.get("is_primary"), c.get("full_name") or ""))
        out.append({**v, "contacts": people, "trades": sorted(set(trade_names.get(str(v["id"]), [])))})
    return out


def _contact_recipients(db: Client, contact_ids: list[str]) -> list[dict]:
    ids = list(dict.fromkeys(str(c) for c in contact_ids))
    if not ids:
        return []
    rows = (
        db.table("vendor_contacts").select("id, vendor_id, full_name, email, vendors(company_name, deleted_at)")
        .in_("id", ids).execute()
    ).data or []
    found = {str(r["id"]): r for r in rows if r.get("email") and not (r.get("vendors") or {}).get("deleted_at")}
    if len(found) != len(ids):
        raise FinancialError(422, "One of the contacts was not found or has no email. Refresh and try again.")
    return [
        {"email": found[i]["email"].strip(), "name": found[i].get("full_name"), "vendor_id": str(found[i]["vendor_id"]),
         "vendor_name": (found[i].get("vendors") or {}).get("company_name")}
        for i in ids
    ]


def recipients(db: Client, vendor_ids: list[str], emails: list[str], contact_ids: list[str] | None = None) -> list[dict]:
    """Chosen vendor contacts, vendors (their primary contact) and typed addresses, one per email."""
    people = _contact_recipients(db, contact_ids or []) + _vendor_recipients(db, vendor_ids) + [
        {"email": e.strip(), "name": None, "vendor_id": None, "vendor_name": None} for e in emails if e.strip()
    ]
    seen: set[str] = set()
    out = [p for p in people if not (p["email"].lower() in seen or seen.add(p["email"].lower()))]
    if not out:
        raise FinancialError(422, "Choose a vendor or enter an email address.")
    if len(out) > MAX_RECIPIENTS:
        raise FinancialError(422, f"Send to at most {MAX_RECIPIENTS} recipients at a time.")
    return out


def create_shares(
    db: Client, *, project_id: str, user_id: str, document_ids: list[str], vendor_ids: list[str],
    emails: list[str], subject: str | None, message: str | None, days: int | None,
    contact_ids: list[str] | None = None,
) -> tuple[dict, list[dict], list[tuple[dict, str, dict]]]:
    """Create one share per recipient. Returns (project, documents, [(share, url, recipient)])."""
    project = _project(db, project_id)
    if project.get("archived_at"):
        raise FinancialError(409, "This project is archived. Unarchive it to send documents.")
    docs = _documents(db, project_id, document_ids)
    people = recipients(db, vendor_ids, emails, contact_ids)
    span = max(1, min(int(days or link_days(db)), MAX_DAYS))
    expires = (_now() + timedelta(days=span)).isoformat()
    title = (subject or "").strip() or f"Documents for {project['name']}"
    note = (message or "").strip() or None

    out: list[tuple[dict, str, dict]] = []
    for person in people:
        raw, token_hash = _generate_magic_link_token()
        rows = db.table("document_shares").insert({
            "project_id": project_id, "vendor_id": person["vendor_id"], "recipient_email": person["email"],
            "recipient_name": person["name"], "subject": title[:255], "message": note, "token_hash": token_hash,
            "expires_at": expires, "sent_by": user_id,
        }).execute().data or []
        if not rows:
            raise FinancialError(500, "The documents could not be sent. Please try again.")
        share = rows[0]
        db.table("document_share_files").insert(
            [{"share_id": share["id"], "project_document_id": d["id"]} for d in docs]
        ).execute()
        out.append((share, share_url(raw), person))
    return project, docs, out


def set_email_log(db: Client, share_id: str, email_log_id: str | None) -> None:
    if email_log_id and email_log_id != "sent":
        try:
            db.table("document_shares").update({"email_log_id": email_log_id}).eq("id", share_id).execute()
        except Exception:  # noqa: BLE001 - the history just shows no delivery status
            logger.warning("Could not link email log to document share %s", share_id)


# ── History ─────────────────────────────────────────────────────────────────


def list_shares(db: Client, project_id: str) -> list[dict]:
    shares = (
        db.table("document_shares").select("*").eq("project_id", project_id).order("created_at", desc=True)
        .limit(200).execute()
    ).data or []
    if not shares:
        return []
    ids = [s["id"] for s in shares]
    files = (
        db.table("document_share_files").select("share_id, project_documents(id, file_name)")
        .in_("share_id", ids).execute()
    ).data or []
    by_share: dict[str, list[dict]] = {}
    for f in files:
        doc = f.get("project_documents")
        if doc:
            by_share.setdefault(str(f["share_id"]), []).append({"id": doc["id"], "file_name": doc["file_name"]})
    user_ids = list({str(s["sent_by"]) for s in shares if s.get("sent_by")})
    names = {
        str(u["id"]): u.get("full_name") for u in (
            db.table("users").select("id, full_name").in_("id", user_ids).execute().data or []
        )
    } if user_ids else {}
    vendor_ids = list({str(s["vendor_id"]) for s in shares if s.get("vendor_id")})
    vendors = {
        str(v["id"]): v.get("company_name") for v in (
            db.table("vendors").select("id, company_name").in_("id", vendor_ids).execute().data or []
        )
    } if vendor_ids else {}
    log_ids = [s["email_log_id"] for s in shares if s.get("email_log_id")]
    logs = {
        str(e["id"]): e for e in (
            db.table("email_log").select("id, status, opened_at").in_("id", log_ids).execute().data or []
        )
    } if log_ids else {}
    now = _now()
    out = []
    for s in shares:
        log = logs.get(str(s.get("email_log_id"))) or {}
        row = {k: v for k, v in s.items() if k != "token_hash"}
        row.update(
            status=status_of(s, now), files=by_share.get(str(s["id"]), []),
            sent_by_name=names.get(str(s.get("sent_by"))), vendor_name=vendors.get(str(s.get("vendor_id"))),
            email_status=log.get("status"), email_opened_at=log.get("opened_at"),
        )
        out.append(row)
    return out


def _share(db: Client, share_id: str) -> dict:
    rows = db.table("document_shares").select("*").eq("id", share_id).limit(1).execute().data or []
    if not rows:
        raise FinancialError(404, "Sent document link not found.")
    return rows[0]


def revoke(db: Client, *, share_id: str, user_id: str) -> dict:
    share = _share(db, share_id)
    if not share.get("revoked_at"):
        db.table("document_shares").update({"revoked_at": _now().isoformat(), "revoked_by": user_id}) \
            .eq("id", share_id).execute()
    return share


def resend_source(db: Client, share_id: str) -> tuple[dict, list[str]]:
    """The share to send again (a new link to the same person with the same files)."""
    share = _share(db, share_id)
    files = db.table("document_share_files").select("project_document_id").eq("share_id", share_id) \
        .execute().data or []
    doc_ids = [str(f["project_document_id"]) for f in files]
    if not doc_ids:
        raise FinancialError(422, "The documents of this send were deleted from the project.")
    return share, doc_ids


# ── Public link ─────────────────────────────────────────────────────────────


def resolve(db: Client, raw_token: str) -> dict:
    rows = db.table("document_shares").select("*").eq("token_hash", _sha256(raw_token)).limit(1).execute().data or []
    if not rows:
        raise FinancialError(404, "This link is not valid.")
    share = rows[0]
    state = status_of(share)
    if state == "revoked":
        raise FinancialError(410, "This link was withdrawn. Ask the sender for a new one.")
    if state == "expired":
        raise FinancialError(410, "This link has expired. Ask the sender for a new one.")
    return share


def public_context(db: Client, raw_token: str) -> dict:
    share = resolve(db, raw_token)
    now = _now().isoformat()
    try:
        db.table("document_shares").update(
            {"last_opened_at": now, **({} if share.get("first_opened_at") else {"first_opened_at": now})}
        ).eq("id", share["id"]).execute()
    except Exception:  # noqa: BLE001
        logger.warning("Could not stamp the view of document share %s", share["id"])
    project = db.table("projects").select("name").eq("id", share["project_id"]).maybe_single().execute()
    sender = None
    if share.get("sent_by"):
        u = db.table("users").select("full_name").eq("id", share["sent_by"]).maybe_single().execute()
        sender = ((u.data if u else None) or {}).get("full_name")
    files = (
        db.table("document_share_files").select("project_documents(id, file_name, file_size, file_type)")
        .eq("share_id", share["id"]).execute()
    ).data or []
    return {
        "project_name": ((project.data if project else None) or {}).get("name"),
        "subject": share["subject"], "message": share.get("message"), "sender_name": sender,
        "recipient_name": share.get("recipient_name"), "expires_at": share["expires_at"],
        "files": [f["project_documents"] for f in files if f.get("project_documents")],
    }


def public_file_url(db: Client, raw_token: str, document_id: str) -> str:
    share = resolve(db, raw_token)
    rows = (
        db.table("document_share_files").select("project_documents(file_path)").eq("share_id", share["id"])
        .eq("project_document_id", document_id).limit(1).execute()
    ).data or []
    doc = rows[0].get("project_documents") if rows else None
    if not doc:
        raise FinancialError(404, "This file is not part of the link.")
    try:
        db.table("document_shares").update({"download_count": int(share.get("download_count") or 0) + 1}) \
            .eq("id", share["id"]).execute()
    except Exception:  # noqa: BLE001
        logger.warning("Could not count the download of document share %s", share["id"])
    return get_signed_url(db, BUCKET, doc["file_path"], expires_in=DOWNLOAD_LINK_SECONDS)
