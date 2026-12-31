"""
BluOnX API — FastAPI application entry point.

Lifespan creates the global Supabase client.
CORS allows the frontend dev server.
All routers are mounted under /api/v1 (except /health).
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from postgrest.exceptions import APIError

from app.core.body_limit import BodySizeLimitMiddleware
from app.core.config import settings
from app.core.db_errors import api_error_handler
from app.core.host_validation import HostValidationMiddleware
from app.core.logging_config import configure_logging
from app.core.request_logging import RequestLoggingMiddleware
from app.core.supabase_client import init_supabase
from app.jobs.scheduler import start_scheduler, stop_scheduler
from app.routers import (
    awards,
    bid_invitations,
    bid_packages,
    bid_revisions,
    bid_submissions,
    bid_templates,
    budget_templates,
    budgets,
    contingency,
    financial_health,
    payments,
    long_tail,
    cash_flow,
    owner,
    vendor_progress,
    document_shares,
    contract_signers,
    contracts,
    docusign_health,
    docusign_webhooks,
    health,
    holidays,
    internal_invoices,
    milestones,
    notifications,
    project_notes,
    projects,
    reviews,
    scheduler_health,
    tasks,
    task_templates,
    trades,
    users,
    vendor_auth,
    vendor_portal,
    variances,
    vendors,
    webhooks,
    org_audit,
)


# Install the root logging configuration before anything else logs, so lifespan
# and startup lines already carry the configured formatter.
configure_logging()

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: create and store global Supabase client, then start the scheduler
    client = init_supabase(settings.SUPABASE_URL, settings.SUPABASE_SERVICE_ROLE_KEY)
    app.state.supabase = client
    # Make the active email mode unmissable in logs.
    if settings.EMAIL_PROVIDER == "ses":
        logger.info(
            "Email: SES provider active (from=%s, region=%s)",
            settings.SES_FROM_EMAIL,
            settings.AWS_REGION,
        )
    else:
        logger.warning(
            "Email: MOCK provider active (EMAIL_PROVIDER=%s), no real emails will be sent",
            settings.EMAIL_PROVIDER,
        )
    start_scheduler()
    yield
    # Shutdown: stop the scheduler (httpx client handles its own pool)
    stop_scheduler()


app = FastAPI(
    title="BluOnX Bid Management API",
    description="Backend API for BluOnX Bid Management & Vendor Coordination System",
    version="0.1.0",
    lifespan=lifespan,
)

# ── Body Size Limit Middleware ────────────────────────────────────────────
# Added FIRST so it is the innermost of these layers: CORS wraps its 413, so
# the browser can read the status instead of reporting an opaque CORS failure.
app.add_middleware(BodySizeLimitMiddleware)

# ── CORS Middleware ───────────────────────────────────────────────────────
# allow_credentials is deliberately omitted: both auth paths are
# `Authorization: Bearer` (Supabase JWT for staff, custom JWT for vendors) and
# nothing sets or reads a cookie, so credentialed CORS is surface we don't use.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)

# ── Request Logging Middleware ────────────────────────────────────────────
# Registered AFTER CORS on purpose: add_middleware() inserts at position 0, so
# the last one added is the OUTERMOST layer. Outermost is what we want — it
# times the full request including CORS handling, and assigns a correlation id
# to preflight and CORS-rejected requests too.
app.add_middleware(RequestLoggingMiddleware)

# ── Host Validation Middleware ────────────────────────────────────────────
# Outermost: a request for a foreign Host is refused before anything else
# runs. Skipped entirely while ALLOWED_HOSTS is the "*" default.
if "*" not in settings.ALLOWED_HOSTS:
    app.add_middleware(HostValidationMiddleware, allowed_hosts=settings.ALLOWED_HOSTS)

# ── Exception Handlers ────────────────────────────────────────────────────
# Net under every write path that does not catch APIError itself: a unique
# violation becomes a 409 instead of a bare 500. Routers and services that
# already catch APIError are unaffected, since a local except consumes the
# exception before it can reach here. Registered as an exception handler
# rather than middleware on purpose: handlers run inside ExceptionMiddleware,
# BELOW RequestLoggingMiddleware, so the response passes back through the
# send wrapper that stamps x-request-id. ServerErrorMiddleware's default 500
# sits above that wrapper, which is why the uncaught response had no id.
app.add_exception_handler(APIError, api_error_handler)

# ── Health (root-level, no prefix) ───────────────────────────────────────
app.include_router(health.router)

# ── API v1 Routers ───────────────────────────────────────────────────────
_v1 = settings.API_V1_PREFIX

app.include_router(users.router, prefix=_v1, tags=["Users"])
app.include_router(vendors.router, prefix=_v1, tags=["Vendors"])
app.include_router(projects.router, prefix=_v1, tags=["Projects"])
app.include_router(tasks.router, prefix=_v1, tags=["Tasks"])
app.include_router(trades.router, prefix=_v1, tags=["Trades"])
app.include_router(holidays.router, prefix=_v1, tags=["Holidays"])
app.include_router(bid_packages.router, prefix=_v1, tags=["Bid Packages"])
app.include_router(bid_templates.router, prefix=_v1, tags=["Bid Templates"])
app.include_router(task_templates.router, prefix=_v1, tags=["Task Templates"])
app.include_router(bid_invitations.router, prefix=_v1, tags=["Bid Invitations"])
app.include_router(bid_revisions.router, prefix=_v1, tags=["Bid Revisions"])
app.include_router(bid_submissions.router, prefix=_v1, tags=["Bid Submissions"])
app.include_router(awards.router, prefix=_v1, tags=["Awards"])
app.include_router(contracts.router, prefix=_v1, tags=["Contracts"])
app.include_router(contract_signers.router, prefix=_v1, tags=["Contract Signers"])
app.include_router(reviews.router, prefix=_v1, tags=["Reviews"])
app.include_router(milestones.router, prefix=_v1, tags=["Milestones"])
app.include_router(budgets.router, prefix=_v1, tags=["Budgets"])
app.include_router(contingency.router, prefix=_v1, tags=["Contingency"])
app.include_router(variances.router, prefix=_v1, tags=["Variances"])
app.include_router(financial_health.router, prefix=_v1, tags=["Financial Health"])
app.include_router(payments.router, prefix=_v1, tags=["Payments"])
app.include_router(long_tail.router, prefix=_v1, tags=["Long-tail"])
app.include_router(cash_flow.router, prefix=_v1, tags=["Cash flow"])
app.include_router(owner.router, prefix=_v1, tags=["Owner dashboard"])
app.include_router(vendor_progress.router, prefix=_v1, tags=["Vendor progress"])
app.include_router(document_shares.router, prefix=_v1, tags=["Sent documents"])
app.include_router(budget_templates.router, prefix=_v1, tags=["Budget Templates"])
app.include_router(internal_invoices.router, prefix=_v1, tags=["Internal Invoices"])
app.include_router(project_notes.router, prefix=_v1, tags=["Project Notes"])
app.include_router(notifications.router, prefix=_v1, tags=["Notifications"])
app.include_router(webhooks.router, prefix=_v1, tags=["Webhooks"])
app.include_router(docusign_webhooks.router, prefix=_v1, tags=["DocuSign Webhooks"])
app.include_router(scheduler_health.router, prefix=_v1, tags=["Scheduler"])
app.include_router(docusign_health.router, prefix=_v1, tags=["DocuSign"])
app.include_router(vendor_auth.router, prefix=_v1, tags=["Vendor Auth"])
app.include_router(vendor_portal.router, prefix=_v1, tags=["Vendor Portal"])
app.include_router(org_audit.router, prefix=_v1, tags=["Audit & Organisation"])
