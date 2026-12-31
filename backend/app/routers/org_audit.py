"""Phase 10 — /api/v1/financial-audit and /api/v1/org/...

  * financial audit trail (search + export) ... project managers, executives, finance, admin
  * project assignments (manager, field manager, entity) ... admin
"""

from __future__ import annotations

from datetime import date
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from supabase import Client

from app.core.permissions import require
from app.core.supabase_client import get_supabase
from app.services import audit_service as svc

router = APIRouter()


@router.get("/financial-audit")
async def list_audit(
    project_id: UUID | None = None,
    source: str | None = Query(default=None, max_length=30),
    q: str | None = Query(default=None, max_length=200),
    date_from: date | None = None,
    date_to: date | None = None,
    limit: int = Query(default=100, ge=1, le=500),
    offset: int = Query(default=0, ge=0),
    _user: dict = Depends(require("audit.view")),
    db: Client = Depends(get_supabase),
) -> dict:
    rows = await run_in_threadpool(lambda: svc.entries(
        db, project_id=str(project_id) if project_id else None, source=source, q=q,
        date_from=date_from, date_to=date_to))
    return {"items": rows[offset:offset + limit], "total": len(rows), "sources": svc.SOURCES}


@router.get("/financial-audit/export")
async def export_audit(
    format: Literal["xlsx", "csv"] = "xlsx",
    project_id: UUID | None = None,
    source: str | None = Query(default=None, max_length=30),
    q: str | None = Query(default=None, max_length=200),
    date_from: date | None = None,
    date_to: date | None = None,
    _user: dict = Depends(require("audit.view")),
    db: Client = Depends(get_supabase),
) -> Response:
    rows = await run_in_threadpool(lambda: svc.entries(
        db, project_id=str(project_id) if project_id else None, source=source, q=q,
        date_from=date_from, date_to=date_to))
    content, media, ext = await run_in_threadpool(svc.export, rows, format)
    name = f"financial-audit-{date.today().isoformat()}.{ext}"
    return Response(content=content, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/org/project-assignments")
async def project_assignments(
    _user: dict = Depends(require("users.manage")),
    db: Client = Depends(get_supabase),
) -> list[dict]:
    return await run_in_threadpool(svc.project_assignments, db)
