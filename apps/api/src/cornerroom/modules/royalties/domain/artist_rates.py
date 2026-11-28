"""Each artist's royalty rate (owner, 2026-11-28, D-ROYALTY-RATE-01).

Staff set a percentage per artist (solo or band), agreed with that artist. It is a share of what
the fan paid for that artist's music, applied to every sale: songs, releases, pre-orders and gift
purchases alike. ৳0 lines (gifts from the act, credit orders, staff test buys are never sales)
earn nothing because nothing was paid. Money a sale gave back in a refund earns nothing either.

A rate is a row with a time span. A sale takes the rate whose span holds the moment the order
was made, so a later change never touches earlier sales. Sales made while no rate covered them
show as "No rate yet"; when an admin saves a rate they may let it cover those earlier sales too,
which adds spans for the uncovered time (`covers_earlier`). The percentage itself is data the
admin types; nothing here decides one.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, func, text
from sqlalchemy.orm import Mapped, mapped_column

from cornerroom.infra.base import ActorMixin, Base, TimestampMixin, UUIDPrimaryKeyMixin

FULL_BPS = 10_000
NOTE_MAX = 1000


class ArtistRoyaltyRate(UUIDPrimaryKeyMixin, TimestampMixin, ActorMixin, Base):
    __tablename__ = "artist_rates"
    __table_args__ = (
        CheckConstraint("share_bps >= 0 AND share_bps <= 10000", name="share_bps"),
        CheckConstraint(
            "effective_to IS NULL OR effective_from IS NULL OR effective_to > effective_from",
            name="range",
        ),
        CheckConstraint("scope_type IN ('ALL','RELEASE','TRACK')", name="scope_type"),
        CheckConstraint("(scope_type = 'ALL') = (scope_id IS NULL)", name="scope_pair"),
        CheckConstraint(
            "(collectible_cost_minor IS NULL) = (cost_currency IS NULL) AND "
            "(collectible_cost_minor IS NULL OR collectible_cost_minor >= 0)",
            name="cost",
        ),
        Index("ix_artist_rates_artist", "artist_id", "effective_from"),
        # At most one current setting per act and scope (migration 0069).
        Index(
            "uq_artist_rates_current_scope",
            "artist_id",
            "scope_type",
            func.coalesce(text("scope_id"), text("'00000000-0000-0000-0000-000000000000'::uuid")),
            unique=True,
            postgresql_where=text("effective_to IS NULL"),
        ),
        {"schema": "royalties"},
    )

    artist_id: Mapped[UUID] = mapped_column(ForeignKey("artists.artists.id"), nullable=False)
    share_bps: Mapped[int] = mapped_column(Integer, nullable=False)
    # None: from the very start. A sale belongs to a span when from <= made < to.
    effective_from: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    effective_to: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    covers_earlier: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    # D-ROYALTY-RATE-02: ALL (every song and release of the act), RELEASE or TRACK with scope_id.
    scope_type: Mapped[str] = mapped_column(String(8), nullable=False, default="ALL", server_default="ALL")
    scope_id: Mapped[UUID | None] = mapped_column(nullable=True)
    # Comes off the earning of each sale that earns the act's collectible; never below 0.
    collectible_cost_minor: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    cost_currency: Mapped[str | None] = mapped_column(String(3), nullable=True)
    note: Mapped[str | None] = mapped_column(String(NOTE_MAX), nullable=True)
    ended_by: Mapped[UUID | None] = mapped_column(nullable=True)


@dataclass(frozen=True, slots=True)
class Span:
    """A stretch of time with no rate: [start, end). None start means from the very start."""

    start: datetime | None
    end: datetime


@dataclass(frozen=True, slots=True)
class RateSpan:
    share_bps: int
    start: datetime | None
    end: datetime | None
    cost_minor: int | None = None
    cost_currency: str | None = None


SCOPES = ("ALL", "RELEASE", "TRACK")
ScopeKey = tuple[str, "UUID | None"]


@dataclass(frozen=True, slots=True)
class Applied:
    """The setting a sale uses: which scope, its share and its collectible cost."""

    scope: ScopeKey
    share_bps: int
    cost_minor: int | None
    cost_currency: str | None


def resolve(
    spans: dict[ScopeKey, list[RateSpan]],
    *,
    item_type: str,
    ref_id: UUID,
    release_ids: list[UUID],
    when: datetime,
) -> Applied | None:
    """Owner, 2026-11-29: a song uses its own setting, else its release's, else the act's.

    A song on several releases takes the first of `release_ids` (the caller orders them oldest
    first) that has a setting at that moment. A scope with settings that don't reach `when`
    falls through to the next, so a gap never hides the act's own rate.
    """
    order: list[ScopeKey] = []
    if item_type == "TRACK":
        order.append(("TRACK", ref_id))
        order.extend(("RELEASE", rid) for rid in release_ids)
    elif item_type == "RELEASE":
        order.append(("RELEASE", ref_id))
    order.append(("ALL", None))
    for key in order:
        for span in spans.get(key, []):
            if covers(span, when):
                return Applied(key, span.share_bps, span.cost_minor, span.cost_currency)
    return None


def earned_after_cost(
    paid_minor: int,
    refunded_minor: int,
    applied: Applied | None,
    *,
    currency_code: str,
    has_collectible: bool,
) -> tuple[int | None, int]:
    """(earned, cost taken). The cost comes off only when the sale earns a collectible and is in
    the cost's currency, and the earning stops at 0 (owner, 2026-11-29: nothing carries over)."""
    if applied is None:
        return None, 0
    share = earned_minor(paid_minor, refunded_minor, applied.share_bps) or 0
    cost = 0
    if has_collectible and applied.cost_minor and applied.cost_currency == currency_code:
        cost = min(share, applied.cost_minor)
    return share - cost, cost


def valid_bps(value: int) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and 0 <= value <= FULL_BPS


def covers(span: RateSpan, when: datetime) -> bool:
    if span.start is not None and when < span.start:
        return False
    if span.end is not None and when >= span.end:
        return False
    return True


def rate_at(spans: list[RateSpan], when: datetime) -> int | None:
    """The share in basis points for a sale made at `when`, or None when no rate covers it."""
    for span in spans:
        if covers(span, when):
            return span.share_bps
    return None


def line_refund(refunded_order_minor: int, line_minor: int, order_total_minor: int) -> int:
    """The part of an order's refunds that belongs to one line, never more than the line.

    Music orders usually carry one line; a fan's gift order carries one per person, so refunds
    are shared in proportion to each line (rounded down, integers only).
    """
    if refunded_order_minor <= 0 or line_minor <= 0:
        return 0
    if order_total_minor <= 0 or order_total_minor <= line_minor:
        return min(refunded_order_minor, line_minor)
    return min(line_minor, refunded_order_minor * line_minor // order_total_minor)


def earned_minor(paid_minor: int, refunded_minor: int, share_bps: int | None) -> int | None:
    """What the artist earns from one sale line: the share of what the fan paid and kept paid.

    Rounded down to the minor unit (integers only; never floats). None when no rate covers it.
    """
    if share_bps is None:
        return None
    kept = max(0, paid_minor - max(0, refunded_minor))
    return kept * share_bps // FULL_BPS


def uncovered_before(spans: list[RateSpan], until: datetime) -> list[Span]:
    """Stretches before `until` that no rate covers, oldest first.

    `spans` must not overlap (the service keeps it so). An open-ended span reaching `until`
    leaves nothing uncovered after its start.
    """
    ordered = sorted(spans, key=lambda s: (s.start is not None, s.start or until))
    gaps: list[Span] = []
    cursor: datetime | None = None  # None: the very start
    first = True
    for span in ordered:
        start = span.start
        if start is not None and start >= until:
            break
        if first:
            if start is not None:
                gaps.append(Span(None, start))
        elif cursor is not None and start is not None and start > cursor:
            gaps.append(Span(cursor, start))
        first = False
        if span.end is None:
            return gaps
        if cursor is None or span.end > cursor:
            cursor = span.end
    if first:
        return [Span(None, until)]
    if cursor is not None and cursor < until:
        gaps.append(Span(cursor, until))
    return gaps
