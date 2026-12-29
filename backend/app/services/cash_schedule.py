"""Cash schedule engine (Phase 8 · Task 8.1). Pure: no database, no clock.

From a project's budget lines, payments, land closings, escrows and property
taxes, works out which month each dollar leaves (or comes back into) the
bank account:

  * a line's amount is spread over the months between its start and end date,
    by days, and each month's work is paid `round(terms / 30)` months later
    (work ending 1 February with 30-day terms is paid in March);
  * v1.1: the contract's billing method set at award decides the timing — a
    contract billed on completion is paid in one go after its end date, and
    the retainage % of a progress contract is held back until the end;
  * an approved payment is paid on its expected payment date instead;
  * each phased land closing is paid in the month of its closing date;
  * escrow cash goes out when posted and comes back when released, less the
    spent part (its "Escrow spent" line is paid out of the posted cash, so it
    adds no row of its own; an HOA spends all of it, so nothing comes back);
    a bond's premium and spent lines and each property tax instalment are
    paid on their own dates;
  * overlapping items simply add up in the same month.

Closed months are never touched: what they already hold is taken off a line
before the rest is spread, and anything that would fall in a closed month
moves to the next open month. Contingency and the Unallocated line are a
reserve, not cash, so they are not scheduled.
"""

from __future__ import annotations

import calendar
from dataclasses import dataclass, field
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

ZERO = Decimal("0")
CENT = Decimal("0.01")
NOT_CASH = ("contingency",)


def dec(v: Any) -> Decimal:
    return ZERO if v in (None, "") else Decimal(str(v))


def to_date(v: Any) -> date | None:
    if v in (None, ""):
        return None
    return v if isinstance(v, date) else date.fromisoformat(str(v)[:10])


def month_start(d: date) -> date:
    return d.replace(day=1)


def add_months(m: date, n: int) -> date:
    y, mo = divmod(m.month - 1 + n, 12)
    return date(m.year + y, mo + 1, 1)


def terms_months(days: int) -> int:
    """30-day terms move cash one month on (45 → 2, 14 → 0)."""
    return int((Decimal(max(days, 0)) / 30).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


@dataclass(frozen=True)
class Row:
    month: date
    amount: Decimal
    direction: str = "out"
    bucket: str = "land"
    kind: str = "forecast"
    line_id: str | None = None
    payment_id: str | None = None
    closing_id: str | None = None
    escrow_id: str | None = None
    note: str = ""

    def as_json(self) -> dict:
        return {
            "month": self.month.isoformat(), "amount": str(self.amount), "direction": self.direction,
            "bucket": self.bucket, "kind": self.kind, "line_id": self.line_id, "payment_id": self.payment_id,
            "closing_id": self.closing_id, "escrow_id": self.escrow_id, "note": self.note[:500],
        }


@dataclass
class Schedule:
    rows: list[Row] = field(default_factory=list)
    unscheduled: list[dict] = field(default_factory=list)  # lines with money left but no dates


class _Months:
    def __init__(self, closed: set[date]):
        self.closed = closed

    def open(self, m: date) -> date:
        """The month itself, or the next open month after it."""
        while m in self.closed:
            m = add_months(m, 1)
        return m


def spread(start: date, end: date, amount: Decimal) -> list[tuple[date, Decimal]]:
    """Amount over the calendar months from start to end, by days (to the cent)."""
    if end < start:
        start, end = end, start
    total_days = (end - start).days + 1
    parts: list[tuple[date, Decimal]] = []
    m = month_start(start)
    given = ZERO
    while m <= end:
        last = date(m.year, m.month, calendar.monthrange(m.year, m.month)[1])
        days = (min(last, end) - max(m, start)).days + 1
        share = (amount * days / total_days).quantize(CENT, rounding=ROUND_HALF_UP)
        parts.append((m, share))
        given += share
        m = add_months(m, 1)
    if parts:  # rounding remainder to the last month
        parts[-1] = (parts[-1][0], parts[-1][1] + amount - given)
    return [(m, a) for m, a in parts if a != 0]


def build(data: dict) -> Schedule:
    """`data` = fn_project_cash_inputs."""
    out = Schedule()
    months = _Months({month_start(to_date(m)) for m in data.get("closed_months") or []})
    closed_by_line = {str(k): dec(v) for k, v in (data.get("closed_by_line") or {}).items()}
    closed_keys = set(data.get("closed_keys") or [])
    default_terms = int(data.get("default_terms") or 30)
    lines = {str(l["id"]): l for l in data.get("lines") or []}

    def add(row: Row) -> None:
        if row.amount > 0:
            out.rows.append(Row(**{**row.__dict__, "month": months.open(row.month)}))

    # Money already planned on a line by a payment, closing, escrow or tax.
    planned: dict[str, Decimal] = {}

    def plan(line_id: str, amount: Decimal) -> None:
        planned[line_id] = planned.get(line_id, ZERO) + amount

    bucket = lambda line_id: (lines.get(line_id) or {}).get("bucket") or "land"  # noqa: E731

    for p in data.get("payments") or []:
        line_id = str(p["line_id"])
        amount = dec(p["amount"])
        plan(line_id, amount)
        if f"payment:{p['id']}" in closed_keys:
            continue
        add(Row(month_start(to_date(p["date"])), amount, bucket=bucket(line_id), kind="expected",
                line_id=line_id, payment_id=str(p["id"]), note=f"Approved payment: {(lines.get(line_id) or {}).get('name', '')}"))

    for c in data.get("closings") or []:
        line_id = str(c["line_id"])
        amount = dec(c["amount"])
        plan(line_id, amount)
        if f"closing:{c['id']}" in closed_keys or not c.get("date"):
            continue
        add(Row(month_start(to_date(c["date"])), amount, bucket=bucket(line_id), line_id=line_id,
                closing_id=str(c["id"]), note=f"Land closing: {(lines.get(line_id) or {}).get('name', '')}"))

    escrow_lines: dict[str, tuple[str, date | None]] = {}
    for e in data.get("escrows") or []:
        eid = str(e["id"])
        cash = e.get("form") == "cash"
        escrow_lines[str(e["premium_line_id"])] = (eid, to_date(e.get("premium_date")))
        spent_lines = [str(e["repair_line_id"])] + ([str(e["kept_line_id"])] if e.get("kept_line_id") else [])
        spent = ZERO
        if cash:
            # Cash escrow / HOA: the spent part is paid out of the posted cash, so its line adds no cash row.
            for line_id in spent_lines:
                amount = dec((lines.get(line_id) or {}).get("amount"))
                plan(line_id, amount)
                spent += amount
        else:
            # Bond: the spent amount is our own money, paid on its date.
            escrow_lines[spent_lines[0]] = (eid, to_date(e.get("repair_date")))
            for line_id in spent_lines[1:]:
                plan(line_id, dec((lines.get(line_id) or {}).get("amount")))
        if cash and e.get("posted") and e.get("status") != "planned":
            secured = dec(e["secured"])
            spent = min(spent, secured)
            if f"escrow:{eid}:out" not in closed_keys:
                add(Row(month_start(to_date(e["posted"])), secured, "out", "land", escrow_id=eid,
                        note=f"Escrow cash posted: {e['name']}"))
            back = secured - spent
            if e.get("release") and back > 0 and f"escrow:{eid}:in" not in closed_keys:
                note = f"Escrow cash returned: {e['name']}"
                if spent > 0:
                    note += f" (${spent:,.2f} spent)"
                add(Row(month_start(to_date(e["release"])), back, "in", "land", escrow_id=eid, note=note))

    taxes_by_line: dict[str, list[dict]] = {}
    for t in data.get("taxes") or []:
        taxes_by_line.setdefault(str(t["line_id"]), []).append(t)

    for line_id, line in lines.items():
        if line.get("type") in NOT_CASH or line.get("subtype") == "unallocated":
            continue
        left = dec(line.get("amount")) - closed_by_line.get(line_id, ZERO) - planned.get(line_id, ZERO)
        if left <= 0:
            continue
        b = line.get("bucket") or "land"
        if line_id in taxes_by_line:
            for t in taxes_by_line[line_id]:
                when = to_date(t.get("date"))
                if when and month_start(when) not in months.closed:
                    add(Row(month_start(when), min(dec(t["amount"]), left), bucket=b, line_id=line_id,
                            note=f"Property tax {t.get('label', '')}"))
            continue
        if line_id in escrow_lines:
            eid, when = escrow_lines[line_id]
            if when:
                add(Row(month_start(when), left, bucket=b, line_id=line_id, escrow_id=eid, note=line.get("name", "")))
            continue
        start, end = to_date(line.get("start")), to_date(line.get("end"))
        if not start or not end:
            out.unscheduled.append({"line_id": line_id, "name": line.get("name"), "amount": str(left)})
            continue
        shift = terms_months(int(line["terms"]) if line.get("terms") is not None else default_terms)
        name = line.get("name", "")
        if line.get("billing") == "on_completion":
            add(Row(add_months(month_start(max(start, end)), shift), left, bucket=b, line_id=line_id,
                    note=f"{name} (paid on completion)"))
            continue
        retainage = ZERO
        pct = dec(line.get("retainage"))
        if line.get("billing") == "progress" and pct > 0:
            retainage = (left * pct / 100).quantize(CENT, rounding=ROUND_HALF_UP)
        for m, amount in spread(start, end, left - retainage):
            add(Row(add_months(m, shift), amount, bucket=b, line_id=line_id, note=name))
        if retainage > 0:
            add(Row(add_months(month_start(max(start, end)), shift), retainage, bucket=b, line_id=line_id,
                    note=f"{name} (retainage released)"))
    return out


def merge(rows: list[Row]) -> list[Row]:
    """Same month, line, source and direction → one row (overlaps add up)."""
    totals: dict[tuple, Row] = {}
    for r in rows:
        key = (r.month, r.direction, r.bucket, r.kind, r.line_id, r.payment_id, r.closing_id, r.escrow_id)
        prev = totals.get(key)
        totals[key] = r if prev is None else Row(**{**prev.__dict__, "amount": prev.amount + r.amount})
    return list(totals.values())
