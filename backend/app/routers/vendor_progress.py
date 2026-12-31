"""Vendor progress % and invoice requests (Phase B) — staff and vendor routes.

Staff (signed in):
  GET  /tasks/{task_id}/contract-progress          the task's contract: billing + reports
  GET  /projects/{project_id}/contract-progress    every signed contract on the project
  GET  /vendor-progress                            review queue / history
  GET  /vendor-progress/{report_id}                one report with photo / invoice links
  POST /contracts/{contract_id}/progress-requests  email the vendor a progress link (B.2)
  POST /contracts/{contract_id}/progress           staff entry, e.g. an invoice received by email (B.3)
  POST /vendor-progress/{report_id}/review         agree / adjust / reject (B.4)

Vendor (public, emailed link, rate limited):
  GET  /vendor-progress-portal/{token}             page context (records nothing)
  POST /vendor-progress-portal/{token}             explicit submit: %, note, photos, payment request
  POST /vendor-progress-portal/request-link        email a fresh link to a contact on file
"""

from __future__ import annotations

import logging
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from supabase import Client

from app.core.auth import require_roles, user_has_any_role
from app.core.permissions import require
from app.core.file_validation import read_upload, sanitize_filename, validate_upload
from app.core.rate_limit import validate_token_rate_limit
from app.core.supabase_client import get_supabase
from app.services import financial_health_service, payment_notifications, payment_service
from app.services import vendor_progress_notifications as notify
from app.services import vendor_progress_service as svc
from app.services.email_service import EmailService, get_email_service
from app.services.financial_errors import FinancialError

logger = logging.getLogger(__name__)

router = APIRouter()
_reviewer = require_roles("field_manager", "project_manager", "executive")
_entry = require_roles("field_manager", "project_manager", "executive", "finance")

_PHOTO_EXT = {".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"}


def _http(exc: FinancialError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


class ProgressRequestIn(BaseModel):
    note: str | None = Field(default=None, max_length=2000)


class ReviewIn(BaseModel):
    decision: Literal["agree", "adjust", "reject"]
    percent: Decimal | None = Field(default=None, ge=0, le=100)
    note: str | None = Field(default=None, max_length=2000)


class LinkRequestIn(BaseModel):
    email: str = Field(min_length=3, max_length=255)
    contract_number: str = Field(min_length=1, max_length=50)


# ── Upload parsing (shared by staff entry and the vendor page) ──────────────


def _percent(value: str) -> Decimal:
    try:
        pct = Decimal(str(value).strip().rstrip("%"))
    except (InvalidOperation, AttributeError) as exc:
        raise HTTPException(status_code=422, detail="Enter the % complete as a number from 0 to 100.") from exc
    if pct < 0 or pct > 100:
        raise HTTPException(status_code=422, detail="Enter the % complete as a number from 0 to 100.")
    return pct.quantize(Decimal("0.01"))


async def _read(file: UploadFile, limit: int, allowed: set[str], what: str) -> tuple[str, str, bytes]:
    name = sanitize_filename(file.filename or what)
    ext = ("." + name.rsplit(".", 1)[-1].lower()) if "." in name else ""
    if ext not in allowed:
        raise HTTPException(status_code=422, detail=f"The {what} must be one of: {', '.join(sorted(allowed))}.")
    data = await read_upload(file, svc.BUCKET)
    if not data:
        raise HTTPException(status_code=422, detail=f"The {what} is empty.")
    if len(data) > limit:
        raise HTTPException(status_code=422, detail=f"The {what} is larger than {limit // (1024 * 1024)} MB.")
    ctype = file.content_type or "application/octet-stream"
    validate_upload(data, name, ctype, svc.BUCKET)
    return name, ctype, data


async def _submission(
    db: Client, *, contract_id: str, percent: str, note: str | None, milestone_id: str | None,
    payment: str | None, invoice_number: str | None, invoice_date: date | None,
    invoice_file: UploadFile | None, photos: list[UploadFile] | None, link: dict | None, actor_id: str | None,
) -> dict:
    """Validate, store the files, record (one DB transaction), clean up files on failure."""
    pct = _percent(percent)
    kind = (payment or "").strip() or None
    if kind not in (None, "progress", "retainage_release"):
        raise HTTPException(status_code=422, detail="Unknown payment request type.")
    if kind and not (invoice_number or "").strip():
        raise HTTPException(status_code=422, detail="Enter your invoice number.")
    if kind and not invoice_file:
        raise HTTPException(status_code=422, detail="Attach your invoice as a PDF.")
    photos = [p for p in photos or [] if p and p.filename]
    if len(photos) > svc.MAX_PHOTOS:
        raise HTTPException(status_code=422, detail=f"Attach at most {svc.MAX_PHOTOS} photos.")
    limit = await run_in_threadpool(svc.max_file_bytes, db)
    photo_files = [await _read(p, limit, _PHOTO_EXT, "photo") for p in photos]
    invoice = await _read(invoice_file, limit, {".pdf"}, "invoice") if kind and invoice_file else None

    stored_photos = await run_in_threadpool(svc.store_files, db, contract_id, photo_files, "photos")
    stored_invoice: list[dict] = []
    try:
        if invoice:
            stored_invoice = await run_in_threadpool(svc.store_files, db, contract_id, [invoice], "invoices")
        return await run_in_threadpool(lambda: svc.record(
            db, contract_id=contract_id, percent=pct, note=(note or "").strip() or None,
            milestone_id=milestone_id or None, link=link, actor_id=actor_id, photos=stored_photos,
            invoice=svc.invoice_payload(kind=kind, number=invoice_number, invoice_date=invoice_date,
                                        stored=stored_invoice[0]) if stored_invoice else None,
        ))
    except Exception:
        await run_in_threadpool(svc.remove_files, db, stored_photos + stored_invoice)
        raise


async def _after_submit(db: Client, email: EmailService, report: dict) -> None:
    contract = await run_in_threadpool(svc.contract_row, db, str(report["contract_id"]))
    await notify.after_submit(db, email, report=report, contract=contract)
    await financial_health_service.after_change_background(db, report["project_id"], email)


# ── Staff ───────────────────────────────────────────────────────────────────


@router.get("/tasks/{task_id}/contract-progress")
async def task_progress(task_id: UUID, user: dict = Depends(require("financial.view")),
                        db: Client = Depends(get_supabase)):
    def load() -> dict:
        contract = svc.task_contract(db, str(task_id))
        reports = svc.list_reports(db, contract_id=str(contract["contract_id"])) if contract else []
        return {"contract": contract, "reports": reports,
                "permissions": {"review": user_has_any_role(user, "field_manager", "project_manager", "executive"),
                                "enter": user_has_any_role(user, "field_manager", "project_manager", "executive",
                                                           "finance")}}
    return await run_in_threadpool(load)


@router.get("/projects/{project_id}/contract-progress")
async def project_progress(project_id: UUID, user: dict = Depends(require("financial.view")),
                           db: Client = Depends(get_supabase)):
    return await run_in_threadpool(svc.project_contracts, db, str(project_id))


@router.get("/vendor-progress")
async def list_progress(
    status_: Literal["submitted", "agreed", "adjusted", "rejected", "superseded"] | None = None,
    project_id: UUID | None = None,
    user: dict = Depends(require("financial.view")), db: Client = Depends(get_supabase),
):
    return await run_in_threadpool(lambda: svc.list_reports(
        db, status=status_, project_id=str(project_id) if project_id else None))


@router.get("/vendor-progress/{report_id}")
async def get_progress(report_id: UUID, user: dict = Depends(require("financial.view")),
                       db: Client = Depends(get_supabase)):
    try:
        report = await run_in_threadpool(svc.get_report, db, str(report_id))
        files = await run_in_threadpool(svc.report_files, db, str(report_id))
        contract = await run_in_threadpool(svc.contract_row, db, str(report["contract_id"]))
    except FinancialError as exc:
        raise _http(exc) from exc
    return {"report": report, "contract": contract, **files,
            "permissions": {"review": user_has_any_role(user, "field_manager", "project_manager", "executive")}}


@router.post("/contracts/{contract_id}/progress-requests", status_code=status.HTTP_201_CREATED)
async def request_progress(
    contract_id: UUID, payload: ProgressRequestIn, user: dict = Depends(_reviewer),
    db: Client = Depends(get_supabase), email: EmailService = Depends(get_email_service),
):
    """PM / field manager: email the vendor a link to report progress now."""
    try:
        link, url, contact = await run_in_threadpool(lambda: svc.mint_link(
            db, str(contract_id), requested_by=str(user["user_id"]), note=payload.note))
        contract = await run_in_threadpool(svc.contract_row, db, str(contract_id))
    except FinancialError as exc:
        raise _http(exc) from exc
    sent = await notify.send_request(db, email, link=link, url=url, contact=contact, contract=contract,
                                     requested_by=user.get("full_name") or user.get("email"))
    return {"sent": sent, "to": contact["email"], "expires_at": link["expires_at"]}


@router.post("/contracts/{contract_id}/progress", status_code=status.HTTP_201_CREATED)
async def enter_progress(
    contract_id: UUID,
    percent: str = Form(...),
    note: str | None = Form(None),
    milestone_id: UUID | None = Form(None),
    payment: str | None = Form(None),
    invoice_number: str | None = Form(None),
    invoice_date: date | None = Form(None),
    invoice: UploadFile | None = File(None),
    photos: list[UploadFile] | None = File(None),
    user: dict = Depends(_entry),
    db: Client = Depends(get_supabase), email: EmailService = Depends(get_email_service),
):
    """Staff entry (e.g. an invoice that arrived by email): the same procedure as the vendor page."""
    try:
        report = await _submission(
            db, contract_id=str(contract_id), percent=percent, note=note,
            milestone_id=str(milestone_id) if milestone_id else None, payment=payment,
            invoice_number=invoice_number, invoice_date=invoice_date, invoice_file=invoice, photos=photos,
            link=None, actor_id=str(user["user_id"]),
        )
    except FinancialError as exc:
        raise _http(exc) from exc
    await _after_submit(db, email, report)
    return report


@router.post("/vendor-progress/{report_id}/review")
async def review_progress(
    report_id: UUID, payload: ReviewIn, user: dict = Depends(_reviewer),
    db: Client = Depends(get_supabase), email: EmailService = Depends(get_email_service),
):
    """Agree, adjust the % or reject. With a payment request, agreeing creates the
    payment approval; the reviewer's agreement confirms the work, so it moves on
    to the next approver in the existing chain."""
    try:
        report = await run_in_threadpool(lambda: svc.review(
            db, report_id=str(report_id), actor_id=str(user["user_id"]), decision=payload.decision,
            percent=payload.percent, note=payload.note))
        contract = await run_in_threadpool(svc.contract_row, db, str(report["contract_id"]))
    except FinancialError as exc:
        raise _http(exc) from exc

    payment = None
    if report.get("payment_approval_id"):
        try:
            out = await run_in_threadpool(lambda: payment_service.approve(
                db, payment_id=str(report["payment_approval_id"]), user=user,
                note=f"Vendor progress {report.get('agreed_percent')}% agreed", work_confirmed=True))
            payment = out["payment"]
        except FinancialError as exc:
            # The request stays pending in the Payments queue for the normal first step.
            logger.info("Vendor progress %s: payment left pending (%s)", report_id, exc.detail)
            payment = await run_in_threadpool(payment_service.get_payment, db, str(report["payment_approval_id"]))
        await payment_notifications.after_step(db, email, pa=payment, actor=user)
        report = await run_in_threadpool(svc.get_report, db, str(report_id))
    await notify.after_review(db, email, report=report, contract=contract)
    await financial_health_service.after_change_background(db, report["project_id"], email)
    return {"report": report, "payment": payment}


# ── Vendor (public) ─────────────────────────────────────────────────────────


@router.post("/vendor-progress-portal/request-link", status_code=status.HTTP_202_ACCEPTED)
async def vendor_request_link(
    payload: LinkRequestIn, request: Request, _rl: None = Depends(validate_token_rate_limit),
    db: Client = Depends(get_supabase), email: EmailService = Depends(get_email_service),
):
    """A vendor asks for a link. It is only ever emailed to a contact on file for
    that contract's vendor, and the answer is the same either way."""
    try:
        match = await run_in_threadpool(lambda: svc.find_contract_for_vendor(
            db, email=payload.email, contract_number=payload.contract_number))
        if match:
            contract, contact = match
            link, url, contact = await run_in_threadpool(lambda: svc.mint_link(db, str(contract["id"]), contact=contact))
            row = await run_in_threadpool(svc.contract_row, db, str(contract["id"]))
            await notify.send_request(db, email, link=link, url=url, contact=contact, contract=row, requested_by=None)
    except FinancialError:
        logger.info("Vendor link request not served")
    return {"message": "If the email and contract number match our records, a link is on its way."}


@router.get("/vendor-progress-portal/{token}")
async def vendor_page(token: str, _rl: None = Depends(validate_token_rate_limit),
                      db: Client = Depends(get_supabase)):
    try:
        return await run_in_threadpool(svc.portal_context, db, token)
    except FinancialError as exc:
        raise _http(exc) from exc


@router.post("/vendor-progress-portal/{token}", status_code=status.HTTP_201_CREATED)
async def vendor_submit(
    token: str,
    percent: str = Form(...),
    note: str | None = Form(None),
    milestone_id: UUID | None = Form(None),
    payment: str | None = Form(None),
    invoice_number: str | None = Form(None),
    invoice_date: date | None = Form(None),
    invoice: UploadFile | None = File(None),
    photos: list[UploadFile] | None = File(None),
    _rl: None = Depends(validate_token_rate_limit),
    db: Client = Depends(get_supabase), email: EmailService = Depends(get_email_service),
):
    """The only call that records anything for a vendor."""
    try:
        link = await run_in_threadpool(svc.resolve_link, db, token)
        report = await _submission(
            db, contract_id=str(link["contract_id"]), percent=percent, note=note,
            milestone_id=str(milestone_id) if milestone_id else None, payment=payment,
            invoice_number=invoice_number, invoice_date=invoice_date, invoice_file=invoice, photos=photos,
            link=link, actor_id=None,
        )
    except FinancialError as exc:
        raise _http(exc) from exc
    await _after_submit(db, email, report)
    return {
        "reported_percent": report["reported_percent"], "invoice_number": report.get("invoice_number"),
        "invoice_kind": report.get("invoice_kind"), "gross_amount": report.get("gross_amount"),
        "retainage_amount": report.get("retainage_amount"), "net_amount": report.get("net_amount"),
    }
