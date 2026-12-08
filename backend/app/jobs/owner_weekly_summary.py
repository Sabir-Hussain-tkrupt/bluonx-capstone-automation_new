"""Weekly owner summary (Phase 9 · Task 9.6).

Every Monday: the owner summary as PDF and Excel, emailed to the recipients in
financial_settings.owner_summary_emails (e.g. Steve, Tom, Ashleigh and David).
Sent through EmailService, so every email is in email_log. See README.md for
the job contract.
"""

from __future__ import annotations

import logging
from datetime import datetime, timezone

from apscheduler.triggers.cron import CronTrigger
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.core.supabase_client import get_supabase_client
from app.jobs.scheduler import DEFAULT_JOB_KWARGS, tracked_job
from app.services import owner_service as svc
from app.services.contingency_service import get_settings
from app.services.email_service import Attachment, EmailService, create_email_provider
from app.services.template_renderer import template_renderer

logger = logging.getLogger(__name__)

JOB_ID = "owner_weekly_summary"


def _recipients(db) -> list[str]:
    raw = get_settings(db).get("owner_summary_emails") or []
    seen: list[str] = []
    for e in raw:
        if isinstance(e, str) and "@" in e and e.strip().lower() not in (x.lower() for x in seen):
            seen.append(e.strip())
    return seen


async def send_summary(db, service: EmailService) -> dict:
    now = datetime.now(timezone.utc)
    to = await run_in_threadpool(_recipients, db)
    rows = await run_in_threadpool(svc.portfolio, db, None)
    result = {"recipients": len(to), "projects": len(rows), "sent": 0}
    if not to:
        return result
    pdf = await run_in_threadpool(svc.summary_pdf, rows, now)
    xlsx = await run_in_threadpool(svc.summary_xlsx, rows)
    groups = [(label, svc.totals(g), g) for label, g in svc._groups(rows)]
    ctx = {
        "date": now.strftime("%B %d, %Y"), "groups": groups, "usd": svc.usd, "pct": svc.pct,
        "labels": svc.STATUS_LABELS, "at_risk": [r for r in rows if r["health_status"] == "at_risk"],
        "link": f"{settings.FRONTEND_BASE_URL.rstrip('/')}/owner",
    }
    html = template_renderer.render("owner_weekly_summary.html", ctx)
    text = template_renderer.render_text("owner_weekly_summary.txt", ctx)
    attachments = [
        Attachment(svc.summary_name("pdf", now.date()), pdf, "application/pdf"),
        Attachment(svc.summary_name("xlsx", now.date()), xlsx,
                   "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
    ]
    for address in to:
        try:
            r = await service.send_email(
                to_email=address, subject=f"BluOnX owner summary: week of {now:%B %d, %Y}", html_body=html,
                plain_text_body=text, attachments=attachments, email_type="owner_weekly_summary",
                recipient_type="user",
            )
            result["sent"] += r.status == "sent"
        except Exception:  # noqa: BLE001 - one bad address must not stop the others
            logger.exception("Owner summary to %s failed", address)
    return result


@tracked_job(JOB_ID)
async def _run() -> dict:
    db = get_supabase_client()
    return await send_summary(db, EmailService(provider=create_email_provider(), db_client=db))


def register(scheduler) -> None:
    """Mondays at 13:30 UTC (6:30 AM Mountain Standard Time)."""
    scheduler.add_job(
        _run,
        CronTrigger(day_of_week="mon", hour=13, minute=30),  # 13:30 UTC = 06:30 America/Denver (MST)
        id=JOB_ID,
        replace_existing=True,
        **DEFAULT_JOB_KWARGS,
    )
    logger.info("Registered job %s (Mondays at 13:30 UTC)", JOB_ID)
