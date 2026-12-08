"""
Pydantic models for award and contract tables:
  - awards
  - contracts
  - docusign_envelopes
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import Field

from app.models.common import BluOnXBase


# ── awards ───────────────────────────────────────────────────────────────

AWARD_STATUSES = Literal[
    "pending_acceptance", "accepted", "declined_by_vendor", "cancelled",
]


class AwardCreate(BluOnXBase):
    task_id: UUID  # denormalized, validated by DB trigger
    bid_submission_id: UUID
    vendor_id: UUID  # denormalized, validated by DB trigger
    award_amount: Decimal = Field(ge=0)
    has_override: bool = False
    override_justification: str | None = None
    validation_results: dict | None = None


class AwardCreateRequest(BluOnXBase):
    """Task 9.2 award-create payload. Only the candidate submission plus the
    (optional) override decision come from the client; award_amount, task_id,
    vendor_id, awarded_by, status and the validation_results snapshot are all
    derived server-side and never trusted from the request body."""

    bid_submission_id: UUID
    has_override: bool = False
    override_justification: str | None = None
    # PM-authored free-text guidance (mobilization, site access, etc.). Persisted
    # on the award and rendered in the award email. Optional.
    instructions: str | None = None
    # Contract-term parameters — PM knobs set at award time, realized
    # onto the contract later. contract_valid_days defaults to 365 (1-year term)
    # when omitted; work_duration_days is optional. Both must be > 0 when given
    # and are capped at 3650 days (10 years) — a sane ceiling for a legal term
    # that also blocks fat-finger input on a direct API call.
    contract_valid_days: int | None = Field(default=None, gt=0, le=3650)
    work_duration_days: int | None = Field(default=None, gt=0, le=3650)
    # Which BluOnX signer countersigns this contract. Required: there is no
    # server-side default, and the choice becomes the DocuSign routingOrder-1
    # recipient plus the printed name on the contract PDF. Validated against the
    # live roster before the award is written.
    signer_id: UUID
    # Phase B billing terms, copied to the contract (and written into its
    # DocuSign terms): progress billing or one invoice on completion,
    # retainage % and payment terms in days. Omitted = progress, no retainage,
    # default terms.
    billing_method: Literal["progress", "on_completion"] = "progress"
    retainage_percent: Decimal | None = Field(default=None, ge=0, le=100)
    payment_terms_days: int | None = Field(default=None, ge=0, le=365)


class AwardUpdate(BluOnXBase):
    status: AWARD_STATUSES | None = None
    override_justification: str | None = None


class AwardResponse(BluOnXBase):
    id: UUID
    task_id: UUID
    bid_submission_id: UUID
    vendor_id: UUID
    awarded_by: UUID
    awarded_at: datetime
    award_amount: Decimal
    has_override: bool
    override_justification: str | None = None
    instructions: str | None = None
    contract_valid_days: int
    work_duration_days: int | None = None
    # NULL on awards created before the signer roster existed; those fall back
    # to the CONTRACT_OWNER_SIGNER_* settings at envelope-send.
    signer_id: UUID | None = None
    validation_results: dict | None = None
    status: str
    created_at: datetime
    updated_at: datetime
    # FALSE means the award was recorded but the contract never reached the vendor:
    # the post-commit envelope send raised and was swallowed so the award would not
    # roll back. The award then sits at pending_acceptance with no envelope row and
    # nothing else in the API distinguishes that from a healthy in-flight contract,
    # which is why it is reported here — the comparison UI needs to know at the
    # moment of failure, while the PM is still on the page.
    envelope_sent: bool


# ── pre-award validation (Task 9.1) ──────────────────────────────────────

CHECK_SEVERITY = Literal["block", "warn", "pass", "skipped"]
CHECK_STATUS = Literal["pass", "fail", "skipped"]


class PreAwardCheck(BluOnXBase):
    check: str
    severity: CHECK_SEVERITY
    status: CHECK_STATUS
    message: str
    inputs: dict


class PreAwardValidationResult(BluOnXBase):
    rubric_version: str
    can_award: bool
    has_blocking: bool
    has_warnings: bool
    requires_override: bool
    validated_at: str
    award_amount: Decimal | None = None
    checks: list[PreAwardCheck]


# ── contracts ────────────────────────────────────────────────────────────

CONTRACT_STATUSES = Literal[
    "draft", "sent_for_signature", "executed", "active", "completed", "terminated",
]


class ContractCreate(BluOnXBase):
    award_id: UUID
    vendor_id: UUID  # denormalized, validated by DB trigger
    task_id: UUID  # denormalized, validated by DB trigger
    contract_number: str
    start_date: date | None = None
    end_date: date | None = None
    contract_amount: Decimal = Field(ge=0)
    payment_terms: str | None = None
    status: CONTRACT_STATUSES = "draft"


class ContractUpdate(BluOnXBase):
    start_date: date | None = None
    end_date: date | None = None
    payment_terms: str | None = None
    status: CONTRACT_STATUSES | None = None


class ContractResponse(BluOnXBase):
    id: UUID
    award_id: UUID
    vendor_id: UUID
    task_id: UUID
    contract_number: str
    start_date: date | None = None
    end_date: date | None = None
    contract_amount: Decimal
    payment_terms: str | None = None
    status: str
    signed_at: datetime | None = None
    created_at: datetime
    updated_at: datetime


# ── docusign_envelopes ───────────────────────────────────────────────────

DOCUSIGN_STATUSES = Literal[
    "sent", "delivered", "signed", "completed", "declined", "voided",
]


class DocuSignEnvelopeCreate(BluOnXBase):
    contract_id: UUID
    envelope_id: str
    sent_at: datetime | None = None


class DocuSignEnvelopeUpdate(BluOnXBase):
    status: DOCUSIGN_STATUSES | None = None
    completed_at: datetime | None = None
    document_url: str | None = None
    webhook_payload: dict | None = None


class DocuSignEnvelopeResponse(BluOnXBase):
    id: UUID
    contract_id: UUID
    envelope_id: str
    status: str
    sent_at: datetime | None = None
    completed_at: datetime | None = None
    document_url: str | None = None
    webhook_payload: dict | None = None
    created_at: datetime
    updated_at: datetime
