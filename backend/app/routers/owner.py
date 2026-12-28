"""Owner financial dashboard (Phase 9) — /api/v1/owner/...

Executives, finance and admins only. The portfolio itself is read by the
frontend straight from v_owner_portfolio under RLS; these endpoints serve the
drill-down, the PDF / Excel summary, a test send of the weekly email and a
manual refresh of the health snapshots.
"""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from supabase import Client

from app.core.auth import require_roles
from app.core.supabase_client import get_supabase
from app.jobs import owner_weekly_summary
from app.services import owner_service as svc
from app.services.email_service import EmailService, get_email_service
from app.services.financial_errors import FinancialError

router = APIRouter()
_owner = require_roles("executive", "finance")


@router.get("/owner/projects/{project_id}")
async def project_drilldown(project_id: UUID, user: dict = Depends(_owner), db: Client = Depends(get_supabase)):
    """Budget vs spent by line group, contingency trend and open alerts."""
    try:
        return await run_in_threadpool(svc.drilldown, db, str(project_id))
    except FinancialError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc


@router.get("/owner/summary")
async def owner_summary(
    format: Literal["pdf", "xlsx"] = "pdf", entity: Literal["bluonx", "capstone"] | None = None,
    user: dict = Depends(_owner), db: Client = Depends(get_supabase),
):
    """The owner summary as PDF or Excel (all projects, or one entity)."""
    rows = await run_in_threadpool(svc.portfolio, db, entity)
    if format == "pdf":
        body, media = await run_in_threadpool(svc.summary_pdf, rows), "application/pdf"
    else:
        body, media = await run_in_threadpool(svc.summary_xlsx, rows), \
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return Response(content=body, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="{svc.summary_name(format)}"'})


@router.post("/owner/refresh")
async def refresh(user: dict = Depends(_owner), db: Client = Depends(get_supabase)):
    """Recalculate every active project's guardrail status now."""
    return await run_in_threadpool(svc.refresh_all, db)


@router.post("/owner/weekly-summary/send")
async def send_weekly_now(
    user: dict = Depends(_owner), db: Client = Depends(get_supabase),
    email_service: EmailService = Depends(get_email_service),
):
    """Send the weekly owner summary now (to the configured recipients)."""
    result = await owner_weekly_summary.send_summary(db, email_service)
    if not result["recipients"]:
        raise HTTPException(status_code=422, detail="Add the owner summary emails in Settings → Financial Settings first.")
    return result
