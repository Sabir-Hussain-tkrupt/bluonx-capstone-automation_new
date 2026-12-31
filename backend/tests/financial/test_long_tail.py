"""Long-tail items (Phase 7): reminder tiers, schemas and emails."""

from __future__ import annotations

from decimal import Decimal

import pytest
from pydantic import ValidationError

from app.jobs.long_tail_reminders import bond_tier, tax_tier
from app.models.long_tail import EscrowSave, TaxYearSave
from app.services.notification_service import build_notification_deep_link
from app.services.template_renderer import template_renderer


@pytest.mark.parametrize(("days", "reminded", "expected"), [
    (31, None, None), (30, None, 30), (20, 30, None), (7, 30, 7), (7, None, 7), (3, 7, None), (-1, None, None),
])
def test_tax_reminder_tiers(days, reminded, expected):
    assert tax_tier(days, 30, reminded) == expected


@pytest.mark.parametrize(("days", "sent", "expected"), [
    (61, set(), None), (60, set(), 60), (40, {60}, None), (14, {60}, 14), (10, set(), 14), (5, {14}, None),
    (-3, {60}, 14),
])
def test_bond_reminder_tiers(days, sent, expected):
    assert bond_tier(days, 60, sent) == expected


def test_escrow_needs_an_area():
    base = {"name": "Roads", "beneficiary": "city", "security_form": "bond", "secured_amount": "10000"}
    with pytest.raises(ValidationError):
        EscrowSave(**base, covered_areas=["  "])
    e = EscrowSave(**base, covered_areas=[" landscaping ", "trails", "benches"])
    assert e.covered_areas == ["landscaping", "trails", "benches"]


def test_tax_year_basis_needs_its_inputs():
    j = "00000000-0000-0000-0000-000000000001"
    with pytest.raises(ValidationError):
        TaxYearSave(tax_year=2027, jurisdiction_id=j, estimate_basis="manual")
    with pytest.raises(ValidationError):
        TaxYearSave(tax_year=2027, jurisdiction_id=j, estimate_basis="assessed_value", assessed_value=Decimal("1"))
    assert TaxYearSave(tax_year=2028, jurisdiction_id=j, estimate_basis="prior_year_actual").amount is None


@pytest.mark.parametrize("name", ["property_tax_reminder", "bond_renewal_reminder"])
def test_reminder_emails_render(name):
    ctx = {"heading": "Due soon", "intro": "Pay it", "rows": [("Project", "Oak")], "link": "https://x.test/l"}
    assert "Oak" in template_renderer.render(f"{name}.html", ctx)
    assert "https://x.test/l" in template_renderer.render_text(f"{name}.txt", ctx)


def test_reminders_open_the_long_tail_tab():
    n = {"reference_type": "long_tail", "reference_id": "p1"}
    assert build_notification_deep_link(n, None) == "/projects/p1?tab=long-tail"


# ── v1.1: HOA cash only, land date reminders, acres sold ────────────────────


def test_land_reminder_tiers():
    from app.services.land_service import reminder_tier

    tiers = [30, 7, 1]
    assert reminder_tier(40, tiers, None) is None
    assert reminder_tier(20, tiers, None) == 30
    assert reminder_tier(20, tiers, 30) is None
    assert reminder_tier(5, tiers, 30) == 7
    assert reminder_tier(5, tiers, None) == 7  # first seen late: only the nearest tier
    assert reminder_tier(1, tiers, 7) == 1
    assert reminder_tier(0, tiers, 1) is None
    assert reminder_tier(-1, tiers, None) is None


def test_sold_portion_from_acres():
    from decimal import Decimal

    from app.models.long_tail import SoldPortion

    assert SoldPortion(parcel_acres=Decimal("80"), sold_acres=Decimal("20")).percent == Decimal("25.00")
    assert SoldPortion(percent=Decimal("10")).percent == Decimal("10")
    with pytest.raises(ValueError):
        SoldPortion(parcel_acres=Decimal("10"), sold_acres=Decimal("11"))
    with pytest.raises(ValueError):
        SoldPortion(sold_acres=Decimal("5"))


def test_hoa_takes_cash_only():
    from decimal import Decimal

    from app.models.long_tail import EscrowSave

    base = {"name": "Trails", "beneficiary": "hoa", "covered_areas": ["Amenity center"], "secured_amount": Decimal("1000")}
    assert EscrowSave(**base, security_form="cash").security_form == "cash"
    with pytest.raises(ValueError, match="HOA takes cash only"):
        EscrowSave(**base, security_form="bond")
    assert EscrowSave(**{**base, "beneficiary": "city"}, security_form="bond").security_form == "bond"


def test_spent_percent():
    from decimal import Decimal

    from app.models.long_tail import EscrowSave

    city = {"name": "Roads", "beneficiary": "city", "covered_areas": ["Roads"], "secured_amount": Decimal("10000"),
            "security_form": "cash"}
    assert EscrowSave(**city).spent_percent == Decimal("10")
    assert EscrowSave(**city, spent_percent=Decimal("25")).spent_percent == Decimal("25")
    for bad in (Decimal("-1"), Decimal("100.01")):
        with pytest.raises(ValueError):
            EscrowSave(**city, spent_percent=bad)
    # An HOA spends all of its cash and has no release date.
    hoa = EscrowSave(**{**city, "beneficiary": "hoa"}, spent_percent=Decimal("5"),
                     expected_release_date="2028-01-01")
    assert hoa.spent_percent == Decimal("100")
    assert hoa.expected_release_date is None

def test_hoa_is_complete_at_sign_off():
    from app.services.long_tail_service import is_open

    assert is_open({"beneficiary": "city", "status": "signed_off"}) is True
    assert is_open({"beneficiary": "hoa", "status": "signed_off"}) is False
    assert is_open({"beneficiary": "hoa", "status": "posted"}) is True
    assert is_open({"beneficiary": "city", "status": "released"}) is False


def test_bond_is_completed_not_released():
    from app.services.long_tail_service import is_open, next_steps

    assert next_steps({"status": "signed_off", "beneficiary": "city", "security_form": "bond"}) == ["completed"]
    assert next_steps({"status": "signed_off", "beneficiary": "city", "security_form": "cash"}) == ["released"]
    assert next_steps({"status": "signed_off", "beneficiary": "hoa", "security_form": "cash"}) == []
    assert is_open({"beneficiary": "city", "status": "completed"}) is False
