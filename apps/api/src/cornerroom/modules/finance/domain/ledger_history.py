"""What a past music order should look like in the ledger, entry by entry (owner, 2026-12-06,
D-LEDGER-MUSIC-01, stage 3). Pure rules, no database.

The report staff read and the booking they approve both come from `order_history`, so what is
added is what was shown. The rules are the live ones (stages 1 and 2), played back on their dates:
the sale when it was paid, a refund when it was completed, a pre-order's money when its music came
out, and the act's share with each of them.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from cornerroom.modules.finance.domain.music_ledger import OutState, held_when_paid, split_refund
from cornerroom.modules.royalties.domain.artist_rates import Applied, earned_after_cost, line_refund

SALE = "SALE"
REFUND = "REFUND"
EARN = "EARN"
SHARE = "SHARE"


@dataclass(frozen=True, slots=True)
class PastLine:
    item_id: UUID
    paid_minor: int
    # The rate that covers the sale (None: no rate yet) and whether it earns the act's collectible.
    applied: Applied | None = None
    has_collectible: bool = False


@dataclass(frozen=True, slots=True)
class PastRefund:
    refund_id: UUID
    at: datetime
    amount_minor: int


@dataclass(frozen=True, slots=True)
class Step:
    kind: str
    # The order line (SALE, SHARE), the refund (REFUND), or None for the order (EARN).
    source_id: UUID | None
    at: datetime
    # SHARE is signed: below zero takes back what was owed. Everything else is above zero.
    amount_minor: int
    # How much of it is money held for music that wasn't out: all or nothing of a SALE, part of a REFUND.
    held_minor: int = 0


def order_history(
    *,
    paid_at: datetime,
    out: OutState,
    total_minor: int,
    currency_code: str,
    lines: list[PastLine],
    refunds: list[PastRefund],
) -> list[Step]:
    held_first = held_when_paid(out, paid_at)
    steps: list[Step] = []
    owed: dict[UUID, int] = {line.item_id: 0 for line in lines}
    held = 0
    refunded = 0
    earned = not held_first
    release_day = out.since if held_first and out.out else None

    def shares(at: datetime) -> None:
        for line in lines:
            share, _cost = earned_after_cost(
                line.paid_minor,
                line_refund(refunded, line.paid_minor, total_minor),
                line.applied,
                currency_code=currency_code,
                has_collectible=line.has_collectible,
            )
            difference = (share or 0) - owed[line.item_id]
            if difference:
                owed[line.item_id] += difference
                steps.append(Step(SHARE, line.item_id, at, difference))

    def release(at: datetime) -> None:
        nonlocal held, earned
        if held > 0:
            steps.append(Step(EARN, None, at, held))
        held = 0
        earned = True
        shares(at)

    for line in lines:
        steps.append(Step(SALE, line.item_id, paid_at, line.paid_minor, line.paid_minor if held_first else 0))
        held += line.paid_minor if held_first else 0
    if earned:
        shares(paid_at)
    for refund in sorted(refunds, key=lambda r: (r.at, str(r.refund_id))):
        if not earned and release_day is not None and release_day <= refund.at:
            release(release_day)
        # A refund is never dated before the sale it gives back.
        at = max(refund.at, paid_at)
        from_held, _from_earned = split_refund(refund.amount_minor, held)
        held -= from_held
        refunded += refund.amount_minor
        steps.append(Step(REFUND, refund.refund_id, at, refund.amount_minor, from_held))
        if earned:
            shares(at)
    if not earned and release_day is not None:
        release(release_day)
    return steps


def summary(steps: list[Step]) -> dict[str, int]:
    """One order's entries added up: what was paid and given back, and where the rest stands."""
    out = {"sales_minor": 0, "refunds_minor": 0, "revenue_minor": 0, "held_minor": 0, "owed_minor": 0}
    for step in steps:
        if step.kind == SALE:
            out["sales_minor"] += step.amount_minor
            out["held_minor"] += step.held_minor
            out["revenue_minor"] += step.amount_minor - step.held_minor
        elif step.kind == REFUND:
            out["refunds_minor"] += step.amount_minor
            out["held_minor"] -= step.held_minor
            out["revenue_minor"] -= step.amount_minor - step.held_minor
        elif step.kind == EARN:
            out["held_minor"] -= step.amount_minor
            out["revenue_minor"] += step.amount_minor
        else:
            out["owed_minor"] += step.amount_minor
    return out
