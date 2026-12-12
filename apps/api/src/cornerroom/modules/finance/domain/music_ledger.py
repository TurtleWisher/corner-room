"""Booking music sales in the ledger (owner, 2026-12-06, D-LEDGER-MUSIC-01). Pure rules, no database.

Owner's decisions: every paid music sale is booked; a pre-order is money received in advance
(deferred revenue) until its music is out, then it is music revenue.

"Out" is the music's own status, never the order's: a payment made by hand before launch and a
pre-order on Corner Room follow the same rule.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

MUSIC_ITEM_TYPES = frozenset({"TRACK", "RELEASE"})
MUSIC_PURPOSES = frozenset({"TRACK", "RELEASE"})

# Journal sources. A sale is booked per order line; moves between deferred and earned per order.
SOURCE_SALE = "ORDER_ITEM"
SOURCE_RELEASED = "PRESALE_RELEASED"
SOURCE_REOPENED = "PRESALE_REOPENED"
# The act's share of a sale line: the first booking, then each later difference (stage 2).
SOURCE_SHARE = "SALE_SHARE"
SOURCE_SHARE_CHANGE = "SALE_SHARE_CHANGE"

# Release and track states before fans can hear the music (music/domain/lifecycle.py).
NOT_OUT_STATUSES = frozenset(
    {
        "IDEA",
        "DEMO",
        "IN_PRODUCTION",
        "QC",
        "METADATA_REVIEW",
        "DRAFT",
        "SUBMITTED",
        "IN_REVIEW",
        "REJECTED",
        "APPROVED",
        "SCHEDULED",
    }
)


@dataclass(frozen=True, slots=True)
class OutState:
    out: bool
    # The day it came out, when that is known and has passed. Released early keeps its later date,
    # so the day is unknown then (None).
    since: datetime | None = None


def out_state(status: str, release_at: datetime | None, now: datetime) -> OutState:
    past = release_at if release_at is not None and release_at <= now else None
    if status == "RELEASED":
        return OutState(True, past)
    if status in NOT_OUT_STATUSES:
        return OutState(False)
    # Taken down or archived: it was out if its day had come.
    return OutState(past is not None, past)


def held_when_paid(state: OutState, paid_at: datetime) -> bool:
    """Whether the money was received before the music came out."""
    return not state.out or (state.since is not None and state.since > paid_at)


def split_refund(refund_minor: int, held_minor: int) -> tuple[int, int]:
    """(taken from deferred revenue, taken from earned revenue)."""
    from_held = min(refund_minor, max(held_minor, 0))
    return from_held, refund_minor - from_held


def split_back(amount_minor: int, music_minor: int, platform_minor: int) -> tuple[int, int]:
    """Taking earned revenue back to deferred, in the proportion it was earned: (music, platform)."""
    earned = music_minor + platform_minor
    if earned <= 0 or platform_minor <= 0:
        return amount_minor, 0
    platform = amount_minor * platform_minor // earned
    return amount_minor - platform, platform


def share_date(earned_at: datetime, now: datetime, *, first: bool) -> datetime:
    """The act's share is dated with the sale it belongs to when it is booked right after it, so a
    sale just before midnight keeps its share in the same month. Anything later (a rate set or
    changed afterwards, a refund) is dated when it happened."""
    if first and timedelta(0) <= now - earned_at <= timedelta(hours=2):
        return earned_at
    return now
