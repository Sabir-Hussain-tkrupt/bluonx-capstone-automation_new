"""Vendor progress emails and in-app notifications (Phase B · Task B.5).

  progress request (PM button or vendor self-service) → vendor contact: the link
  progress / invoice received                         → the project's manager and
                                                         field manager (else every
                                                         field manager): email + in-app
  agreed / adjusted / rejected                        → vendor contact

Called after the write has committed; never raises.
"""

from __future__ import annotations

import logging
from typing import Any

from starlette.concurrency import run_in_threadpool
from supabase import Client

from app.services import po_pdf
from app.services.contingency_notifications import _role_users
from app.services.email_service import EmailService
from app.services.notification_service import create_notification
from app.services.payment_notifications import _link, _send
from app.services.vendor_progress_service import set_link_email

logger = logging.getLogger(__name__)

_DECISION = {"agreed": "agreed", "adjusted": "adjusted", "rejected": "rejected"}
_KIND = {"progress": "Progress payment", "final": "Final payment", "retainage_release": "Retainage release"}


def _pct(value: Any) -> str:
    if value is None:
        return "—"
    text = f"{float(value):.2f}".rstrip("0").rstrip(".")
    return f"{text}%"


def _billing_rows(c: dict) -> list[tuple[str, str]]:
    rows = [
        ("Contract", c.get("contract_number")), ("Project", c.get("project_name")), ("Work", c.get("task_name")),
        ("Contract value", po_pdf.usd(c.get("contract_value"))),
        ("Billed to date", po_pdf.usd(c.get("billed_to_date"))),
        ("Left to bill", po_pdf.usd(c.get("left_to_bill"))),
    ]
    if float(c.get("retainage_held") or 0):
        rows.append(("Retainage held", po_pdf.usd(c.get("retainage_held"))))
    return [(k, str(v)) for k, v in rows if v]


def _invoice_rows(r: dict) -> list[tuple[str, str]]:
    if not r.get("invoice_id"):
        return []
    rows = [
        ("Payment request", _KIND.get(r.get("invoice_kind") or "", "Payment")),
        ("Invoice number", r.get("invoice_number")),
        ("Work value", po_pdf.usd(r.get("gross_amount"))),
    ]
    if float(r.get("retainage_amount") or 0):
        rows.append(("Retainage held", po_pdf.usd(r.get("retainage_amount"))))
    rows.append(("Amount to pay", po_pdf.usd(r.get("net_amount"))))
    return [(k, str(v)) for k, v in rows if v]


def _project_team(db: Client, project_id: str) -> list[dict]:
    p = db.table("projects").select("manager_id, field_manager_id").eq("id", project_id).maybe_single().execute()
    ids = [i for i in ((p.data or {}).get("manager_id"), (p.data or {}).get("field_manager_id")) if i] if p else []
    people: list[dict] = []
    if ids:
        people = db.table("users").select("id, email, full_name, is_active, deleted_at").in_("id", ids) \
            .execute().data or []
        people = [u for u in people if u.get("is_active") and not u.get("deleted_at")]
    if not (p and (p.data or {}).get("field_manager_id")):
        people += _role_users(db, "field_manager")
    seen: set[str] = set()
    return [u for u in people if not (str(u["id"]) in seen or seen.add(str(u["id"])))]


def _vendor_email(db: Client, r: dict) -> str | None:
    if r.get("source") == "vendor" and r.get("id"):
        row = db.table("vendor_progress_reports").select("vendor_contact_id").eq("id", r["id"]).maybe_single() \
            .execute()
        cid = ((row.data if row else None) or {}).get("vendor_contact_id")
        if cid:
            c = db.table("vendor_contacts").select("email").eq("id", cid).maybe_single().execute()
            if c and (c.data or {}).get("email"):
                return c.data["email"]
    rows = db.table("vendor_contacts").select("email, is_primary").eq("vendor_id", r["vendor_id"]) \
        .execute().data or []
    rows.sort(key=lambda x: not x.get("is_primary"))
    return next((x["email"] for x in rows if x.get("email")), None)


async def send_request(
    db: Client, service: EmailService, *, link: dict, url: str, contact: dict, contract: dict,
    requested_by: str | None,
) -> bool:
    """The link email to the vendor. Returns True when it was sent."""
    try:
        intro = (
            f"{requested_by} asked for a progress update on your work." if requested_by
            else "Here is the link you asked for to report your progress."
        )
        log_id = await _send(
            service, [contact["email"]], template="vendor_progress_request",
            subject=f"Progress update: {contract['task_name']} ({contract['project_name']})",
            context={
                "heading": "Please report your progress",
                "intro": intro + " Tell us the % of the work that is complete, add photos if you can, and "
                         "request a payment if one is due. Nothing is recorded until you press Submit.",
                "note": link.get("request_note"), "rows": _billing_rows(contract),
                "link": url, "link_label": "Report progress", "expires_at": str(link["expires_at"])[:10],
            },
            email_type="vendor_progress_request", recipient_type="vendor_contact",
            reference=("vendor_progress_links", str(link["id"])),
        )
        await run_in_threadpool(set_link_email, db, str(link["id"]), log_id)
        return bool(log_id)
    except Exception:  # noqa: BLE001
        logger.exception("Vendor progress request email failed (contract %s)", contract.get("contract_id"))
        return False


async def after_submit(db: Client, service: EmailService, *, report: dict, contract: dict) -> None:
    """Tell the project's manager and field manager a report (and payment request) arrived."""
    try:
        has_invoice = bool(report.get("invoice_id"))
        ntype = "vendor_invoice_received" if has_invoice else "vendor_progress_received"
        who = report.get("vendor_name") if report["source"] == "vendor" else (report.get("entered_by_name") or "Staff")
        title = (
            f"{who}: {_pct(report['reported_percent'])} complete"
            + (f", payment request {po_pdf.usd(report.get('net_amount'))}" if has_invoice else "")
            + f" — {report['task_name']}"
        )
        message = (f"{report['project_name']} · {report['task_name']}. Review it: agree, adjust the % or reject."
                   + (f" Note: {report['note']}" if report.get("note") else ""))
        team = await run_in_threadpool(_project_team, db, str(report["project_id"]))
        for u in team:
            try:
                await run_in_threadpool(lambda u=u: create_notification(
                    db, user_id=u["id"], notification_type=ntype, title=title[:255], message=message,
                    reference_type="vendor_progress_reports", reference_id=report["id"]))
            except Exception:  # noqa: BLE001
                logger.exception("Vendor progress notification for %s failed", u.get("id"))
        rows = [("Reported complete", _pct(report["reported_percent"]))]
        if report.get("milestone_name"):
            rows.append(("Milestone", report["milestone_name"]))
        if report.get("photo_count"):
            rows.append(("Photos", str(report["photo_count"])))
        await _send(
            service, [u["email"] for u in team if u.get("email")], template="vendor_progress_received",
            subject=title[:200],
            context={"heading": "Payment request to review" if has_invoice else "Progress to review",
                     "intro": message, "rows": rows + _invoice_rows(report) + _billing_rows(contract),
                     "link": _link(f"/vendor-progress?report={report['id']}"), "link_label": "Review"},
            email_type=ntype, reference=("vendor_progress_reports", str(report["id"])),
        )
    except Exception:  # noqa: BLE001
        logger.exception("Vendor progress received notice failed (report %s)", report.get("id"))


async def after_review(db: Client, service: EmailService, *, report: dict, contract: dict) -> None:
    """Tell the vendor the outcome."""
    try:
        to = await run_in_threadpool(_vendor_email, db, report)
        if not to:
            return
        status = _DECISION.get(report["status"], report["status"])
        if status == "rejected":
            heading = "Your progress report was not accepted"
            intro = f"Reason: {report.get('review_note')}. Please send a new report when ready."
        elif status == "adjusted":
            heading = f"Progress agreed at {_pct(report['agreed_percent'])}"
            intro = (f"You reported {_pct(report['reported_percent'])}; the field manager agreed "
                     f"{_pct(report['agreed_percent'])}. Reason: {report.get('review_note')}.")
        else:
            heading = f"Progress agreed at {_pct(report['agreed_percent'])}"
            intro = "Thank you, your progress report was agreed."
        if report.get("invoice_id") and status != "rejected":
            intro += " Your payment request is now in our approval process; you will hear from us once it is approved."
        await _send(
            service, [to], template="vendor_progress_decision",
            subject=f"{heading}: {report['task_name']} ({report['project_name']})",
            context={"heading": heading, "intro": intro, "rows": _invoice_rows(report) + _billing_rows(contract)},
            email_type="vendor_progress_decision", recipient_type="vendor_contact",
            reference=("vendor_progress_reports", str(report["id"])),
        )
    except Exception:  # noqa: BLE001
        logger.exception("Vendor progress decision email failed (report %s)", report.get("id"))
