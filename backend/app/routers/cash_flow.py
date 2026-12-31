"""Cash flow (Phase 8) — /api/v1/projects/{id}/cash-flow, /cash-flow, /accounting-periods,
/company-cash-items, /line-date-proposals, /contracts/{id}/terms

  * read ........................................ any active user
  * close a month ................................ finance or executive (also checked in SQL)
  * company cash items ........................... finance or executive (or admin)
  * confirm a proposed line date, contract terms . project manager or admin
"""

from __future__ import annotations

from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from supabase import Client

from app.core.auth import require_roles
from app.core.permissions import require
from app.core.supabase_client import get_supabase
from app.models.cash_flow import CloseMonth, CompanyCashImport, CompanyCashItem, ContractTerms, ProposalDecision
from app.services import cash_flow_service as svc
from app.services import financial_health_service
from app.services.financial_errors import FinancialError

router = APIRouter()
Group = Literal["month", "quarter", "year"]
_finance = require_roles("finance", "executive")
_pm = require_roles("project_manager")


def _http(exc: FinancialError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


@router.get("/projects/{project_id}/cash-flow")
async def project_cash_flow(
    project_id: UUID, group: Group = "month", user: dict = Depends(require("financial.view")),
    db: Client = Depends(get_supabase),
):
    """Line × period table, totals by bucket, lines without dates, date proposals."""
    try:
        return await run_in_threadpool(svc.project_view, db, str(project_id), group, user)
    except FinancialError as exc:
        raise _http(exc) from exc


@router.get("/cash-flow")
async def portfolio_cash_flow(
    group: Group = "month", start: date | None = None, end: date | None = None,
    entity: Literal["bluonx", "capstone"] | None = None,
    user: dict = Depends(require("financial.view")), db: Client = Depends(get_supabase),
):
    """All projects + company items, by period and bucket, cash in vs out and net."""
    return await run_in_threadpool(svc.portfolio_view, db, group, start, end, entity)


@router.get("/cash-flow/period")
async def cash_flow_period(
    month: date, project_id: UUID | None = None, user: dict = Depends(require("financial.view")),
    db: Client = Depends(get_supabase),
):
    """Everything going out (and coming in) in one month."""
    return await run_in_threadpool(svc.period_detail, db, month.replace(day=1), str(project_id) if project_id else None)


@router.get("/cash-flow/export")
async def export_cash_flow(
    format: Literal["csv", "xlsx"] = "xlsx", group: Group = "month", project_id: UUID | None = None,
    start: date | None = None, end: date | None = None, user: dict = Depends(require("financial.view")),
    db: Client = Depends(get_supabase),
):
    rows = await run_in_threadpool(lambda: svc._entries(
        db, project_id=str(project_id) if project_id else None, start=start, end=end))
    media, ext, body = await run_in_threadpool(svc.export, rows, group, format)
    name = f"cash-flow-{'project' if project_id else 'all-projects'}-{group}.{ext}"
    return Response(content=body, media_type=media, headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.post("/projects/{project_id}/cash-flow/recalculate")
async def recalculate(project_id: UUID, user: dict = Depends(require("cash_flow.recalculate")), db: Client = Depends(get_supabase)):
    try:
        return await run_in_threadpool(svc.recalculate, db, str(project_id))
    except FinancialError as exc:
        raise _http(exc) from exc


# ── 8.3 Date proposals and history ──────────────────────────────────────────


@router.post("/line-date-proposals/{proposal_id}/decision")
async def decide_proposal(
    proposal_id: UUID, payload: ProposalDecision, user: dict = Depends(_pm), db: Client = Depends(get_supabase),
):
    """Accept: the line's end date moves and its cash is re-spread over open months."""
    try:
        row = await run_in_threadpool(lambda: svc.decide_proposal(
            db, proposal_id=str(proposal_id), accept=payload.accept, note=payload.note, actor_id=user["user_id"]))
    except FinancialError as exc:
        raise _http(exc) from exc
    await financial_health_service.after_change(db, row["project_id"])
    return row


@router.get("/budget-lines/{line_id}/date-changes")
async def line_date_changes(line_id: UUID, user: dict = Depends(require("financial.view")), db: Client = Depends(get_supabase)):
    return await run_in_threadpool(svc.date_history, db, str(line_id))


# ── 8.4 Months ──────────────────────────────────────────────────────────────


@router.get("/accounting-periods")
async def list_months(user: dict = Depends(require("financial.view")), db: Client = Depends(get_supabase)):
    return {"periods": await run_in_threadpool(svc.months, db), "can_close": svc.can_close_months(user)}


@router.post("/accounting-periods/close")
async def close_month(payload: CloseMonth, user: dict = Depends(require("cash_flow.close_month")), db: Client = Depends(get_supabase)):
    """Finance or executive. A closed month is never changed again."""
    if not svc.can_close_months(user):
        raise HTTPException(status_code=403, detail="Only finance or an executive can close a month.")
    try:
        return await run_in_threadpool(lambda: svc.close_month(db, month=payload.month, note=payload.note,
                                                               actor_id=user["user_id"]))
    except FinancialError as exc:
        raise _http(exc) from exc


# ── 8.5 Company cash items ──────────────────────────────────────────────────


@router.get("/company-cash-items")
async def list_items(
    start: date | None = None, end: date | None = None, user: dict = Depends(require("financial.view")),
    db: Client = Depends(get_supabase),
):
    return await run_in_threadpool(svc.list_items, db, start, end)


@router.post("/company-cash-items", status_code=201)
async def create_item(payload: CompanyCashItem, user: dict = Depends(_finance), db: Client = Depends(get_supabase)):
    try:
        return await run_in_threadpool(lambda: svc.save_item(db, item_id=None, payload=payload, actor_id=user["user_id"]))
    except FinancialError as exc:
        raise _http(exc) from exc


@router.put("/company-cash-items/{item_id}")
async def update_item(item_id: UUID, payload: CompanyCashItem, user: dict = Depends(_finance), db: Client = Depends(get_supabase)):
    try:
        return await run_in_threadpool(lambda: svc.save_item(db, item_id=str(item_id), payload=payload,
                                                             actor_id=user["user_id"]))
    except FinancialError as exc:
        raise _http(exc) from exc


@router.delete("/company-cash-items/{item_id}", status_code=204)
async def delete_item(item_id: UUID, user: dict = Depends(_finance), db: Client = Depends(get_supabase)):
    try:
        await run_in_threadpool(svc.delete_item, db, str(item_id))
    except FinancialError as exc:
        raise _http(exc) from exc


@router.post("/company-cash-items/import", status_code=201)
async def import_items(payload: CompanyCashImport, user: dict = Depends(_finance), db: Client = Depends(get_supabase)):
    """Rows parsed from a CSV in the browser (PapaParse)."""
    try:
        return {"imported": await run_in_threadpool(lambda: svc.import_items(db, items=payload.items,
                                                                              actor_id=user["user_id"]))}
    except FinancialError as exc:
        raise _http(exc) from exc


# ── 8.2 Contract terms ──────────────────────────────────────────────────────


@router.put("/contracts/{contract_id}/terms")
async def contract_terms(contract_id: UUID, payload: ContractTerms, user: dict = Depends(_pm), db: Client = Depends(get_supabase)):
    """Numeric payment terms and retainage % of a contract (cash flow and payments use them)."""
    try:
        project_id = await run_in_threadpool(lambda: svc.update_contract_terms(
            db, contract_id=str(contract_id), terms=payload.payment_terms_days, retainage=payload.retainage_percent))
    except FinancialError as exc:
        raise _http(exc) from exc
    await financial_health_service.after_change(db, project_id)
    return {"ok": True}
