"""Send project documents outside bidding (client request, Dec 2026).

  GET  /document-shares/recipients                 vendors with contacts and trades (picker)
  GET  /projects/{project_id}/document-shares      history of sent documents
  POST /projects/{project_id}/document-shares      send documents to vendors / email addresses
  POST /document-shares/{share_id}/revoke          stop a link
  POST /document-shares/{share_id}/resend          new link, same person and files
  GET  /shared-documents/{token}                   public: what the link holds
  GET  /shared-documents/{token}/files/{doc_id}    public: a short download link for one file
"""

from __future__ import annotations

import logging
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, EmailStr, Field, field_validator
from supabase import Client

from app.core.auth import get_current_active_user, require_roles
from app.core.rate_limit import validate_token_rate_limit
from app.core.supabase_client import get_supabase
from app.services import document_share_service as svc
from app.services.email_service import EmailService, get_email_service
from app.services.financial_errors import FinancialError
from app.services.payment_notifications import _send

logger = logging.getLogger(__name__)
router = APIRouter()

_senders = require_roles("project_manager", "field_manager", "executive")


class ShareRequest(BaseModel):
    document_ids: list[UUID] = Field(min_length=1, max_length=50)
    contact_ids: list[UUID] = Field(default_factory=list, max_length=25)
    vendor_ids: list[UUID] = Field(default_factory=list, max_length=25)
    emails: list[EmailStr] = Field(default_factory=list, max_length=25)
    subject: str | None = Field(default=None, max_length=255)
    message: str | None = Field(default=None, max_length=4000)
    expires_in_days: int | None = Field(default=None, ge=1, le=svc.MAX_DAYS)

    @field_validator("subject", "message")
    @classmethod
    def _clean(cls, v: str | None) -> str | None:
        return (v or "").strip() or None


def _http(exc: FinancialError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


def _size(n: int | None) -> str:
    if not n:
        return ""
    return f"{n / 1_048_576:.1f} MB" if n >= 1_048_576 else f"{max(1, n // 1024)} KB"


async def _email(db: Client, email: EmailService, *, share: dict, url: str, person: dict, project: dict,
                 docs: list[dict], sender: str | None) -> bool:
    who = sender or "The BluOnX team"
    rows = [("Project", project["name"])] + [
        (f"File {i}", f"{d['file_name']} ({_size(d['file_size'])})" if d.get("file_size") else d["file_name"])
        for i, d in enumerate(docs, 1)
    ]
    log_id = await _send(
        email, [person["email"]], template="document_share", subject=share["subject"],
        context={
            "heading": share["subject"],
            "intro": f"{who} shared {len(docs)} document{'s' if len(docs) != 1 else ''} for {project['name']} with you.",
            "note": share.get("message"), "rows": rows, "link": url, "link_label": "Download the documents",
            "expires_at": str(share["expires_at"])[:10],
        },
        email_type="document_share", recipient_type="vendor_contact", reference=("document_shares", str(share["id"])),
    )
    await run_in_threadpool(svc.set_email_log, db, str(share["id"]), log_id)
    return bool(log_id)


async def _send_all(db: Client, email: EmailService, user: dict, project: dict, docs: list[dict],
                    created: list[tuple[dict, str, dict]]) -> dict:
    sent, failed = [], []
    for share, url, person in created:
        try:
            ok = await _email(db, email, share=share, url=url, person=person, project=project, docs=docs,
                              sender=user.get("full_name"))
        except Exception:  # noqa: BLE001 - one bad address must not stop the others
            logger.exception("Document share email to %s failed", person["email"])
            ok = False
        (sent if ok else failed).append(person["email"])
    return {"sent": sent, "failed": failed, "expires_at": created[0][0]["expires_at"] if created else None}


@router.get("/document-shares/recipients")
async def recipient_options(user: dict = Depends(_senders), db: Client = Depends(get_supabase)):
    """Every active vendor with its contacts (email), city and trades, for the send window."""
    return await run_in_threadpool(svc.recipient_options, db)


@router.get("/projects/{project_id}/document-shares")
async def list_document_shares(
    project_id: UUID, user: dict = Depends(get_current_active_user), db: Client = Depends(get_supabase),
):
    """Documents sent from this project outside bidding: to whom, which files, link state."""
    return await run_in_threadpool(svc.list_shares, db, str(project_id))


@router.post("/projects/{project_id}/document-shares", status_code=201)
async def send_documents(
    project_id: UUID, payload: ShareRequest, user: dict = Depends(_senders),
    db: Client = Depends(get_supabase), email: EmailService = Depends(get_email_service),
):
    """Email a private download link (no login) to each vendor / address."""
    try:
        project, docs, created = await run_in_threadpool(lambda: svc.create_shares(
            db, project_id=str(project_id), user_id=user["user_id"],
            document_ids=[str(d) for d in payload.document_ids], vendor_ids=[str(v) for v in payload.vendor_ids],
            emails=[str(e) for e in payload.emails], subject=payload.subject, message=payload.message,
            days=payload.expires_in_days, contact_ids=[str(c) for c in payload.contact_ids],
        ))
    except FinancialError as exc:
        raise _http(exc) from exc
    return await _send_all(db, email, user, project, docs, created)


@router.post("/document-shares/{share_id}/revoke")
async def revoke_share(
    share_id: UUID, user: dict = Depends(_senders), db: Client = Depends(get_supabase),
):
    """Stop a link at once (the recipient sees 'withdrawn')."""
    try:
        await run_in_threadpool(lambda: svc.revoke(db, share_id=str(share_id), user_id=user["user_id"]))
    except FinancialError as exc:
        raise _http(exc) from exc
    return {"revoked": True}


@router.post("/document-shares/{share_id}/resend", status_code=201)
async def resend_share(
    share_id: UUID, user: dict = Depends(_senders), db: Client = Depends(get_supabase),
    email: EmailService = Depends(get_email_service),
):
    """A fresh link to the same person with the same files; the old link is withdrawn."""
    try:
        old, doc_ids = await run_in_threadpool(svc.resend_source, db, str(share_id))
        project, docs, created = await run_in_threadpool(lambda: svc.create_shares(
            db, project_id=str(old["project_id"]), user_id=user["user_id"], document_ids=doc_ids,
            vendor_ids=[], emails=[old["recipient_email"]], subject=old["subject"], message=old.get("message"),
            days=None,
        ))
        if old.get("vendor_id") or old.get("recipient_name"):
            await run_in_threadpool(lambda: db.table("document_shares").update(
                {"vendor_id": old.get("vendor_id"), "recipient_name": old.get("recipient_name")}
            ).eq("id", created[0][0]["id"]).execute())
        await run_in_threadpool(lambda: svc.revoke(db, share_id=str(share_id), user_id=user["user_id"]))
    except FinancialError as exc:
        raise _http(exc) from exc
    return await _send_all(db, email, user, project, docs, created)


@router.get("/shared-documents/{token}")
async def shared_documents(
    token: str, _rl: None = Depends(validate_token_rate_limit), db: Client = Depends(get_supabase),
):
    """Public: the files behind an emailed link."""
    try:
        return await run_in_threadpool(svc.public_context, db, token)
    except FinancialError as exc:
        raise _http(exc) from exc


@router.get("/shared-documents/{token}/files/{document_id}")
async def shared_document_file(
    token: str, document_id: UUID, db: Client = Depends(get_supabase),
):
    """Public: a 10-minute download link for one file of the share.

    Not rate limited like the page itself: a recipient may download many files,
    and the 256-bit token cannot be guessed.
    """
    try:
        url = await run_in_threadpool(svc.public_file_url, db, token, str(document_id))
    except FinancialError as exc:
        raise _http(exc) from exc
    return {"url": url}
