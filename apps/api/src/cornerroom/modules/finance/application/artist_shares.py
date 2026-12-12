"""Each act's share of music sales, owed in the ledger (owner, 2026-12-06, D-LEDGER-MUSIC-01, stage 2).

The Royalties page decides what a sale earns its act (`ArtistRatesService.judge`: the rate of the
sale's moment, less refunds and any collectible cost). This keeps the ledger at the same number:
for each booked sale line it compares the share already booked with the share now, and books only
the difference (royalty expense 5100 / royalty liability 2200). Earlier journals are never edited,
so a rate that covers earlier sales, a refund or a stopped setting each show as their own entry.

- A pre-order owes nothing until its money is earned (its music is out).
- A sale with no rate yet owes nothing known, so nothing is booked until a rate covers it.
- Sales the ledger doesn't have yet (before stage 1) wait for the catch-up (stage 3).

The worker runs this every minute for what changed lately and once an hour for everything, so a payment or a rate change never waits on it and nothing is missed for long.
Being owed is not being paid: statements and payouts still pay (D-ROYALTY-RATE-01).
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

import structlog
from sqlalchemy import case, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from cornerroom.kernel.auth_context import AuthContext
from cornerroom.kernel.clock import Clock, SystemClock
from cornerroom.modules.commerce.domain.models import Order, OrderItem
from cornerroom.modules.finance.application.ledger import LedgerLineInput, LedgerService
from cornerroom.modules.finance.application.music_ledger import JOURNAL_TYPE, MusicLedgerService
from cornerroom.modules.finance.domain.coa import (
    CODE_DEFERRED_REVENUE,
    CODE_ROYALTY_EXPENSE,
    CODE_ROYALTY_LIABILITY,
)
from cornerroom.modules.finance.domain.models import (
    FinanceTransaction,
    LedgerAccount,
    LedgerEntry,
    Payment,
    Refund,
)
from cornerroom.modules.finance.domain.music_ledger import (
    MUSIC_ITEM_TYPES,
    SOURCE_RELEASED,
    SOURCE_REOPENED,
    SOURCE_SALE,
    SOURCE_SHARE,
    SOURCE_SHARE_CHANGE,
    share_date,
)
from cornerroom.modules.royalties.application.artist_rates import ArtistRatesService, Judged
from cornerroom.modules.royalties.domain.artist_rates import ArtistRoyaltyRate

log = structlog.get_logger("finance.artist_shares")

SHARE_TYPE = "ROYALTY_ACCRUAL"
# How far back the every-minute run looks; the hourly run looks at everything.
RECENT = timedelta(minutes=15)


@dataclass(frozen=True, slots=True)
class _Sale:
    """One sale line as the ledger has it."""

    item_id: UUID
    order_id: UUID
    organization_id: UUID
    currency_code: str
    earned_at: datetime


class ArtistSharesService:
    def __init__(self, session: AsyncSession, clock: Clock | None = None) -> None:
        self.session = session
        self.clock = clock or SystemClock()
        self.ledger = LedgerService(session, clock=self.clock)
        self.music = MusicLedgerService(session, clock=self.clock)
        self.rates = ArtistRatesService(session, clock=self.clock)

    # ----- which orders ----------------------------------------------------------------

    async def recent_orders(self, since: datetime) -> list[UUID]:
        """Orders with a music journal booked since, or of an act whose rates changed since."""
        tx = FinanceTransaction
        fresh = tx.created_at >= since
        sold = (
            select(OrderItem.order_id)
            .join(tx, tx.source_id == OrderItem.id)
            .where(fresh, tx.type == JOURNAL_TYPE, tx.source_type == SOURCE_SALE)
        )
        moved = select(tx.source_id).where(
            fresh, tx.type == JOURNAL_TYPE, tx.source_type.in_((SOURCE_RELEASED, SOURCE_REOPENED))
        )
        refunded = (
            select(Payment.order_id)
            .join(Refund, Refund.payment_id == Payment.id)
            .join(tx, tx.source_id == Refund.id)
            .where(fresh, tx.type == "REFUND", tx.source_type == "REFUND", Payment.order_id.is_not(None))
        )
        out: set[UUID] = set()
        for stmt in (sold, moved, refunded):
            out.update((await self.session.execute(stmt)).scalars())
        acts = list(
            (
                await self.session.execute(
                    select(ArtistRoyaltyRate.artist_id).where(ArtistRoyaltyRate.updated_at >= since).distinct()
                )
            ).scalars()
        )
        if acts:
            out.update(line.order_id for line in await self.rates.sale_lines(acts))
        return sorted(out)

    # ----- facts -----------------------------------------------------------------------

    async def _sales(self, order_ids: list[UUID] | None) -> list[_Sale]:
        """Booked music sale lines, each with the day its money was last earned."""
        tx = FinanceTransaction
        stmt = (
            select(OrderItem.id, OrderItem.order_id, tx.organization_id, tx.currency_code, tx.occurred_at)
            .join(tx, (tx.source_id == OrderItem.id) & (tx.source_type == SOURCE_SALE) & (tx.type == JOURNAL_TYPE))
            .where(OrderItem.item_type.in_(MUSIC_ITEM_TYPES))
        )
        released = (
            select(tx.source_id, func.max(tx.occurred_at))
            .where(tx.type == JOURNAL_TYPE, tx.source_type == SOURCE_RELEASED)
            .group_by(tx.source_id)
        )
        if order_ids is not None:
            stmt = stmt.where(OrderItem.order_id.in_(order_ids))
            released = released.where(tx.source_id.in_(order_ids))
        days = {oid: at for oid, at in (await self.session.execute(released)).all()}
        return [
            _Sale(item_id, oid, org, currency, days.get(oid, at))
            for item_id, oid, org, currency, at in (await self.session.execute(stmt)).all()
        ]

    async def _held_orders(self, order_ids: list[UUID] | None) -> set[UUID]:
        m = self.music._movements()
        stmt = (
            select(m.c.order_id)
            .where(m.c.code == CODE_DEFERRED_REVENUE)
            .group_by(m.c.order_id)
            .having(func.sum(m.c.amount) > 0)
        )
        if order_ids is not None:
            stmt = stmt.where(m.c.order_id.in_(order_ids))
        return set((await self.session.execute(stmt)).scalars())

    async def booked(self, item_ids: list[UUID] | None = None) -> dict[UUID, int]:
        """The share each sale line has in the ledger now (credits less debits on 2200)."""
        tx = FinanceTransaction
        signed = case((LedgerEntry.direction == "CREDIT", LedgerEntry.amount_minor), else_=-LedgerEntry.amount_minor)
        stmt = (
            select(tx.source_id, func.sum(signed))
            .join(LedgerEntry, LedgerEntry.transaction_id == tx.id)
            .join(LedgerAccount, LedgerAccount.id == LedgerEntry.account_id)
            .where(
                tx.type == SHARE_TYPE,
                tx.source_type.in_((SOURCE_SHARE, SOURCE_SHARE_CHANGE)),
                LedgerAccount.code == CODE_ROYALTY_LIABILITY,
            )
            .group_by(tx.source_id)
        )
        if item_ids is not None:
            stmt = stmt.where(tx.source_id.in_(item_ids))
        return {item_id: int(total) for item_id, total in (await self.session.execute(stmt)).all()}

    # ----- booking ---------------------------------------------------------------------

    async def settle(self, order_ids: list[UUID] | None = None, *, ctx: AuthContext | None = None) -> int:
        """Bring the booked shares of these orders (or of every order) to what they earn now."""
        if order_ids is not None and not order_ids:
            return 0
        sales = await self._sales(order_ids)
        if not sales:
            return 0
        judged = {
            j.line.item_id: j
            for j in await self.rates.judge(await self.rates.sale_lines(order_ids=order_ids))
        }
        held = await self._held_orders(order_ids)
        booked = await self.booked([s.item_id for s in sales] if order_ids is not None else None)
        changed: dict[UUID, list[tuple[_Sale, Judged | None, int]]] = defaultdict(list)
        for sale in sales:
            j = judged.get(sale.item_id)
            target = 0 if sale.order_id in held or j is None else (j.earned_minor or 0)
            if target != booked.get(sale.item_id, 0):
                changed[sale.order_id].append((sale, j, target))
        posted = 0
        for order_id, lines in changed.items():
            try:
                # One order that can't be booked never holds up the others.
                async with self.session.begin_nested():
                    posted += await self._book(ctx, order_id, lines)
            except Exception:
                log.exception("artist_share_not_booked", order_id=str(order_id))
        return posted

    async def _book(
        self, ctx: AuthContext | None, order_id: UUID, lines: list[tuple[_Sale, Judged | None, int]]
    ) -> int:
        await self.session.execute(select(Order.id).where(Order.id == order_id).with_for_update())
        # Read again under the lock: another run may have booked it meanwhile.
        booked = await self.booked([sale.item_id for sale, _j, _t in lines])
        posted = 0
        for sale, j, target in lines:
            difference = target - booked.get(sale.item_id, 0)
            if difference == 0:
                continue
            entries = await self._entries(sale.item_id)
            act_id, track_id = await self._act(sale.item_id, j)
            tags = {"artist_id": act_id, "track_id": track_id}
            owed = {**tags, "payee_type": "ARTIST" if act_id else None, "payee_id": act_id}
            up = difference > 0
            amount = abs(difference)
            await self.ledger.post(
                ctx,
                organization_id=sale.organization_id,
                journal_type=SHARE_TYPE,
                source_module="ROYALTIES",
                source_type=SOURCE_SHARE if entries == 0 else SOURCE_SHARE_CHANGE,
                source_id=sale.item_id,
                currency_code=sale.currency_code,
                idempotency_key=f"sale-share:{sale.item_id}:{entries + 1}",
                occurred_at=share_date(sale.earned_at, self.clock.now(), first=entries == 0),
                lines=[
                    LedgerLineInput(CODE_ROYALTY_EXPENSE, "DEBIT" if up else "CREDIT", amount, **tags),
                    LedgerLineInput(CODE_ROYALTY_LIABILITY, "CREDIT" if up else "DEBIT", amount, **owed),
                ],
            )
            posted += 1
        return posted

    async def _entries(self, item_id: UUID) -> int:
        tx = FinanceTransaction
        return int(
            (
                await self.session.execute(
                    select(func.count())
                    .select_from(tx)
                    .where(tx.source_id == item_id, tx.source_type.in_((SOURCE_SHARE, SOURCE_SHARE_CHANGE)))
                )
            ).scalar_one()
        )

    async def _act(self, item_id: UUID, j: Judged | None) -> tuple[UUID | None, UUID | None]:
        """Whose share it is. A correction goes to the act the share was first booked to."""
        tx = FinanceTransaction
        row = (
            await self.session.execute(
                select(LedgerEntry.artist_id, LedgerEntry.track_id)
                .join(tx, tx.id == LedgerEntry.transaction_id)
                .where(
                    tx.source_id == item_id,
                    or_(
                        tx.source_type.in_((SOURCE_SHARE, SOURCE_SHARE_CHANGE)),
                        (tx.source_type == SOURCE_SALE) & (tx.type == JOURNAL_TYPE),
                    ),
                )
                .order_by(case((tx.source_type == SOURCE_SALE, 1), else_=0), tx.created_at)
                .limit(1)
            )
        ).first()
        act_id = row.artist_id if row is not None else None
        return act_id or (j.line.artist_id if j is not None else None), row.track_id if row is not None else None
