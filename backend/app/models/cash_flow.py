"""Schemas for cash flow (Phase 8)."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator

from app.models.common import BluOnXBase


class CompanyCashItem(BluOnXBase):
    item_type: Literal["overhead", "deposit", "closing", "vertical_construction", "reimbursement", "other"]
    direction: Literal["out", "in"]
    cash_bucket: Literal["land", "vertical_construction", "overhead", "deposits", "closings", "reimbursements"]
    business_entity: Literal["bluonx", "capstone"] | None = None
    project_id: UUID | None = None
    description: str = Field(min_length=1, max_length=255)
    period_month: date
    amount: Decimal = Field(ge=0, max_digits=15, decimal_places=2)

    @field_validator("description")
    @classmethod
    def _desc(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("A description is required")
        return v


class CompanyCashImport(BluOnXBase):
    items: list[CompanyCashItem] = Field(min_length=1, max_length=2000)


class CloseMonth(BluOnXBase):
    month: date
    note: str | None = Field(default=None, max_length=2000)


class ProposalDecision(BluOnXBase):
    accept: bool
    note: str | None = Field(default=None, max_length=2000)


class ContractTerms(BluOnXBase):
    payment_terms_days: int | None = Field(default=None, ge=0, le=365)
    retainage_percent: Decimal | None = Field(default=None, ge=0, le=100, max_digits=5, decimal_places=2)
