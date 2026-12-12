"""Music sales in the ledger (owner, 2026-12-06, D-LEDGER-MUSIC-01, stage 1).

- `book_sale`: a captured payment books one journal per order line (songs, releases, fan gifts).
  Music that is out is music revenue; music that isn't out yet is deferred revenue.
- `settle_due` (worker, every minute): once the music is out, what is still deferred for its
  pre-orders becomes music revenue; if staff put a release back on pre-sale, it goes back to
  deferred. Nothing in the release flow calls this, so booking can never stop a release.
- `book_refund`: money given back comes off deferred revenue first, then off earned revenue
  (contra-revenue, as for tickets).

What is deferred or earned for an order is always read from the ledger's own entries, never kept
anywhere else. Test buys, ৳0 lines and orders paid with gift credit have no captured payment and
book nothing. A sale made before this shipped is not in the ledger until the catch-up (stage 3);
its refund waits for the same catch-up, so cash never goes below what was booked. The acts' shares
are stage 2.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, time
from uuid import UUID

import structlog
from sqlalchemy import Select, and_, case, func, or_, select, union_all
from sqlalchemy.ext.asyncio import AsyncSession

from cornerroom.kernel.auth_context import AuthContext
from cornerroom.kernel.clock import Clock, SystemClock
from cornerroom.modules.commerce.domain.models import Order, OrderItem, PresaleClaim, Product
from cornerroom.modules.finance.application.ledger import LedgerLineInput, LedgerService
from cornerroom.modules.finance.domain.coa import (
    CODE_CONTRA_REVENUE,
    CODE_DEFERRED_REVENUE,
    CODE_MUSIC_REVENUE,
    CODE_PLATFORM_INCOME,
    CODE_PSP_CLEARING,
)
from cornerroom.modules.finance.domain.income import DHAKA
from cornerroom.modules.finance.domain.lifecycle import revenue_transition_action
from cornerroom.modules.finance.domain.models import (
    FinanceTransaction,
    LedgerAccount,
    LedgerEntry,
    Payment,
    Refund,
    Revenue,
)
from cornerroom.modules.finance.domain.music_ledger import (
    MUSIC_ITEM_TYPES,
    MUSIC_PURPOSES,
    NOT_OUT_STATUSES,
    SOURCE_RELEASED,
    SOURCE_REOPENED,
    SOURCE_SALE,
    OutState,
    held_when_paid,
    out_state,
    split_back,
    split_refund,
)
from cornerroom.modules.music.domain.models import Release, ReleaseReview, ReleaseTrack, Track

log = structlog.get_logger("finance.music_ledger")

JOURNAL_TYPE = "MUSIC_PURCHASE"
CATEGORY = "MUSIC_PURCHASE"
# Pre-launch buyers' claims become orders with this key (commerce/application/presales.py).
CLAIM_KEY = "presale:"


@dataclass(frozen=True, slots=True)
class MusicFacts:
    state: OutState
    org_id: UUID | None
    artist_id: UUID | None
    track_id: UUID | None


@dataclass(slots=True)
class Balance:
    """What the ledger holds for one order, in minor units of its currency."""

    organization_id: UUID
    currency_code: str
    held: int = 0
    music: int = 0
    platform: int = 0
    refunded: int = 0  # already taken off earned revenue

    @property
    def earned(self) -> int:
        return self.music + self.platform - self.refunded


class MusicLedgerService:
    def __init__(self, session: AsyncSession, clock: Clock | None = None) -> None:
        from cornerroom.modules.finance.application.recognition import RecognitionService

        self.session = session
        self.clock = clock or SystemClock()
        self.ledger = LedgerService(session, clock=self.clock)
        self.books = RecognitionService(session, clock=self.clock)

    # ----- facts -----------------------------------------------------------------------

    async def facts(self, item: OrderItem) -> MusicFacts:
        now = self.clock.now()
        if item.item_type == "RELEASE":
            row = (
                await self.session.execute(
                    select(
                        Release.status, Release.release_at, Release.primary_org_id,
                        Release.primary_artist_id, Release.primary_band_id,
                    ).where(Release.id == item.ref_id)
                )
            ).one_or_none()
            if row is None:
                return MusicFacts(OutState(False), None, None, None)
            state = out_state(row.status, row.release_at, now)
            if state.out and state.since is None:
                # Released before its date: the day staff released it, from the release's history.
                released = (
                    await self.session.execute(
                        select(func.max(ReleaseReview.created_at)).where(
                            ReleaseReview.release_id == item.ref_id, ReleaseReview.to_status == "RELEASED"
                        )
                    )
                ).scalar_one_or_none()
                state = OutState(True, released)
            return MusicFacts(state, row.primary_org_id, row.primary_artist_id or row.primary_band_id, None)
        track = (
            await self.session.execute(
                select(Track.status, Track.primary_org_id, Track.primary_artist_id, Track.primary_band_id).where(
                    Track.id == item.ref_id
                )
            )
        ).one_or_none()
        if track is None:
            return MusicFacts(OutState(False), None, None, item.ref_id)
        # A song came out with the first released release it is on.
        since = (
            await self.session.execute(
                select(func.min(Release.release_at))
                .join(ReleaseTrack, ReleaseTrack.release_id == Release.id)
                .where(ReleaseTrack.track_id == item.ref_id, Release.status == "RELEASED", Release.deleted_at.is_(None))
            )
        ).scalar_one_or_none()
        return MusicFacts(
            out_state(track.status, since, now), track.primary_org_id,
            track.primary_artist_id or track.primary_band_id, item.ref_id,
        )

    async def _organization(self, item: OrderItem, music: MusicFacts) -> UUID | None:
        """The workspace that sells the music: the product's, else the music's own."""
        if item.product_id is not None:
            org_id = (
                await self.session.execute(select(Product.organization_id).where(Product.id == item.product_id))
            ).scalar_one_or_none()
            if org_id is not None:
                return org_id
        return music.org_id

    async def _paid_at(self, order: Order) -> datetime:
        """Now, or for a payment made by hand before launch, the day the buyer paid (noon, Dhaka)."""
        now = self.clock.now()
        if not order.idempotency_key.startswith(CLAIM_KEY):
            return now
        try:
            claim_id = UUID(order.idempotency_key.removeprefix(CLAIM_KEY))
        except ValueError:
            return now
        paid_on = (
            await self.session.execute(select(PresaleClaim.paid_on).where(PresaleClaim.id == claim_id))
        ).scalar_one_or_none()
        if paid_on is None:
            return now
        return min(datetime.combine(paid_on, time(12), tzinfo=DHAKA), now)

    async def _booked(self, idempotency_key: str) -> bool:
        return (
            await self.session.execute(
                select(FinanceTransaction.id).where(FinanceTransaction.idempotency_key == idempotency_key)
            )
        ).scalar_one_or_none() is not None

    async def _lock(self, order_id: UUID) -> None:
        """A refund and the worker's settling never read the same order's balance at once."""
        await self.session.execute(select(Order.id).where(Order.id == order_id).with_for_update())

    def _movements(self) -> Select:
        """Every music entry as (order, account code, signed amount): credits up, debits down."""
        tx = FinanceTransaction
        signed = case((LedgerEntry.direction == "CREDIT", LedgerEntry.amount_minor), else_=-LedgerEntry.amount_minor)

        def part(order_id) -> Select:
            return (
                select(
                    order_id.label("order_id"),
                    tx.organization_id.label("organization_id"),
                    tx.currency_code.label("currency_code"),
                    LedgerAccount.code.label("code"),
                    signed.label("amount"),
                )
                .select_from(tx)
                .join(LedgerEntry, LedgerEntry.transaction_id == tx.id)
                .join(LedgerAccount, LedgerAccount.id == LedgerEntry.account_id)
                .where(tx.status != "DRAFT")
            )

        sales = (
            part(OrderItem.order_id)
            .join(OrderItem, OrderItem.id == tx.source_id)
            .where(tx.type == JOURNAL_TYPE, tx.source_type == SOURCE_SALE, OrderItem.item_type.in_(MUSIC_ITEM_TYPES))
        )
        moves = part(tx.source_id).where(
            tx.type == JOURNAL_TYPE, tx.source_type.in_((SOURCE_RELEASED, SOURCE_REOPENED))
        )
        refunds = (
            part(Payment.order_id)
            .join(Refund, Refund.id == tx.source_id)
            .join(Payment, Payment.id == Refund.payment_id)
            .join(Order, Order.id == Payment.order_id)
            .where(tx.type == "REFUND", tx.source_type == "REFUND", Order.purpose.in_(MUSIC_PURPOSES))
        )
        return union_all(sales, moves, refunds).subquery("movements")

    async def balance(self, order_id: UUID) -> Balance | None:
        return (await self.balances(order_id)).get(order_id)

    async def balances(self, order_id: UUID | None = None) -> dict[UUID, Balance]:
        """What the ledger holds for one music order, or for every one it has."""
        m = self._movements()
        stmt = select(
            m.c.order_id, m.c.organization_id, m.c.currency_code, m.c.code, func.sum(m.c.amount)
        ).group_by(m.c.order_id, m.c.organization_id, m.c.currency_code, m.c.code)
        if order_id is not None:
            stmt = stmt.where(m.c.order_id == order_id)
        found: dict[UUID, Balance] = {}
        for oid, org_id, currency, code, amount in (await self.session.execute(stmt)).all():
            out = found.setdefault(oid, Balance(org_id, currency))
            if code == CODE_DEFERRED_REVENUE:
                out.held += int(amount)
            elif code == CODE_MUSIC_REVENUE:
                out.music += int(amount)
            elif code == CODE_PLATFORM_INCOME:
                out.platform += int(amount)
            elif code == CODE_CONTRA_REVENUE:
                out.refunded -= int(amount)
        return found

    async def _first_music_item(self, order_id: UUID) -> OrderItem | None:
        """Every line of a music order is the same song or release (a fan gift has one per person)."""
        return (
            await self.session.execute(
                select(OrderItem)
                .where(OrderItem.order_id == order_id, OrderItem.item_type.in_(MUSIC_ITEM_TYPES))
                .order_by(OrderItem.created_at, OrderItem.id)
                .limit(1)
            )
        ).scalar_one_or_none()

    async def _revenue_lines(
        self, org_id: UUID, amount_minor: int, direction: str, music: MusicFacts
    ) -> tuple[list[LedgerLineInput], int]:
        """Music revenue, less the platform's take where the workspace has one (Q-P0-07)."""
        net, take = self.books._split_take(amount_minor, await self.books._org_share_bps(org_id))
        tags = {"artist_id": music.artist_id, "track_id": music.track_id}
        lines = [
            LedgerLineInput(code, direction, part, **tags)
            for code, part in ((CODE_MUSIC_REVENUE, net), (CODE_PLATFORM_INCOME, take))
            if part > 0
        ]
        return lines, net

    # ----- sales -----------------------------------------------------------------------

    async def book_sale(self, ctx: AuthContext | None, order: Order, items: list[OrderItem]) -> list[Revenue]:
        if order.is_test:
            return []
        paid_at = await self._paid_at(order)
        out: list[Revenue] = []
        out_since: datetime | None = None
        for item in items:
            if item.item_type not in MUSIC_ITEM_TYPES or item.amount_minor <= 0:
                continue
            key = f"music-purchase:{item.id}"
            if await self._booked(key):
                continue
            music = await self.facts(item)
            org_id = await self._organization(item, music)
            if org_id is None:
                # Never guess whose books a sale belongs to: the Finance page counts it as missing.
                log.warning("music_sale_without_workspace", order_item_id=str(item.id))
                continue
            held = held_when_paid(music.state, paid_at)
            if held:
                credit = [
                    LedgerLineInput(
                        CODE_DEFERRED_REVENUE, "CREDIT", item.amount_minor,
                        artist_id=music.artist_id, track_id=music.track_id,
                    )
                ]
                net = 0
            else:
                credit, net = await self._revenue_lines(org_id, item.amount_minor, "CREDIT", music)
            journal = await self.ledger.post(
                ctx,
                organization_id=org_id,
                journal_type=JOURNAL_TYPE,
                source_module="COMMERCE",
                source_type=SOURCE_SALE,
                source_id=item.id,
                currency_code=item.currency_code,
                idempotency_key=key,
                occurred_at=paid_at,
                lines=[
                    LedgerLineInput(
                        CODE_PSP_CLEARING, "DEBIT", item.amount_minor,
                        artist_id=music.artist_id, track_id=music.track_id,
                    ),
                    *credit,
                ],
            )
            if held:
                if music.state.out:
                    out_since = music.state.since
                continue
            out.append(
                await self._recognized(ctx, org_id, SOURCE_SALE, item.id, net, item.currency_code, journal.id, music)
            )
        if out_since is not None:
            # Paid before launch for music that is out by now: earned on its release day.
            moved = await self.settle_order(order.id, at=out_since, ctx=ctx)
            if moved is not None:
                out.append(moved)
        return out

    async def _recognized(
        self, ctx: AuthContext | None, org_id: UUID, source_type: str, source_id: UUID, net: int,
        currency: str, journal_id: UUID, music: MusicFacts, at: datetime | None = None,
    ) -> Revenue:
        row = await self.books._upsert_revenue(
            organization_id=org_id,
            category=CATEGORY,
            source_type=source_type,
            source_id=source_id,
            amount_minor=net,
            currency_code=currency,
            transaction_id=journal_id,
            actor_id=ctx.user_id if ctx else None,
            track_id=music.track_id,
            recognized_at=at,
        )
        await self.books._emit_recognized(ctx, row, org_id)
        return row

    # ----- release day -----------------------------------------------------------------

    async def settle_order(
        self, order_id: UUID, *, at: datetime | None = None, ctx: AuthContext | None = None
    ) -> Revenue | None:
        """Bring one order in line with its music: out means earned, not out means deferred."""
        await self._lock(order_id)
        item = await self._first_music_item(order_id)
        balance = await self.balance(order_id)
        if item is None or balance is None:
            return None
        music = await self.facts(item)
        if music.state.out and balance.held > 0:
            return await self._earn(ctx, order_id, balance, music, at)
        if not music.state.out and balance.earned > 0:
            await self._hold_again(ctx, order_id, balance, music)
        return None

    async def _next_key(self, order_id: UUID) -> str:
        moves = (
            await self.session.execute(
                select(func.count())
                .select_from(FinanceTransaction)
                .where(
                    FinanceTransaction.source_type.in_((SOURCE_RELEASED, SOURCE_REOPENED)),
                    FinanceTransaction.source_id == order_id,
                )
            )
        ).scalar_one()
        return f"music-settle:{order_id}:{int(moves) + 1}"

    async def _earn(
        self, ctx: AuthContext | None, order_id: UUID, balance: Balance, music: MusicFacts, at: datetime | None
    ) -> Revenue:
        org_id = balance.organization_id
        credit, net = await self._revenue_lines(org_id, balance.held, "CREDIT", music)
        journal = await self.ledger.post(
            ctx,
            organization_id=org_id,
            journal_type=JOURNAL_TYPE,
            source_module="COMMERCE",
            source_type=SOURCE_RELEASED,
            source_id=order_id,
            currency_code=balance.currency_code,
            idempotency_key=await self._next_key(order_id),
            occurred_at=at,
            lines=[
                LedgerLineInput(
                    CODE_DEFERRED_REVENUE, "DEBIT", balance.held, artist_id=music.artist_id, track_id=music.track_id
                ),
                *credit,
            ],
        )
        return await self._recognized(
            ctx, org_id, SOURCE_RELEASED, journal.id, net, balance.currency_code, journal.id, music
        )

    async def _hold_again(self, ctx: AuthContext | None, order_id: UUID, balance: Balance, music: MusicFacts) -> None:
        music_part, platform_part = split_back(balance.earned, balance.music, balance.platform)
        tags = {"artist_id": music.artist_id, "track_id": music.track_id}
        await self.ledger.post(
            ctx,
            organization_id=balance.organization_id,
            journal_type=JOURNAL_TYPE,
            source_module="COMMERCE",
            source_type=SOURCE_REOPENED,
            source_id=order_id,
            currency_code=balance.currency_code,
            idempotency_key=await self._next_key(order_id),
            lines=[
                *[
                    LedgerLineInput(code, "DEBIT", part, **tags)
                    for code, part in ((CODE_MUSIC_REVENUE, music_part), (CODE_PLATFORM_INCOME, platform_part))
                    if part > 0
                ],
                LedgerLineInput(CODE_DEFERRED_REVENUE, "CREDIT", balance.earned, **tags),
            ],
        )
        journals = select(FinanceTransaction.id).where(
            FinanceTransaction.source_type == SOURCE_RELEASED, FinanceTransaction.source_id == order_id
        )
        lines = select(OrderItem.id).where(OrderItem.order_id == order_id)
        rows = (
            await self.session.execute(
                select(Revenue).where(
                    Revenue.category == CATEGORY,
                    Revenue.status == "RECOGNIZED",
                    or_(
                        and_(Revenue.source_type == SOURCE_RELEASED, Revenue.source_id.in_(journals)),
                        and_(Revenue.source_type == SOURCE_SALE, Revenue.source_id.in_(lines)),
                    ),
                )
            )
        ).scalars()
        for row in rows:
            revenue_transition_action(row.status, "REVERSED")
            row.status = "REVERSED"
        await self.session.flush()

    async def due_orders(self, *, limit: int = 200) -> list[UUID]:
        """Orders whose deferred or earned money no longer matches whether their music is out."""
        m = self._movements()
        items = (
            select(OrderItem.order_id)
            .outerjoin(Release, and_(OrderItem.item_type == "RELEASE", Release.id == OrderItem.ref_id))
            .outerjoin(Track, and_(OrderItem.item_type == "TRACK", Track.id == OrderItem.ref_id))
        )
        status = func.coalesce(Release.status, Track.status)

        def total(codes: tuple[str, ...]):
            return func.coalesce(func.sum(m.c.amount).filter(m.c.code.in_(codes)), 0)

        held = total((CODE_DEFERRED_REVENUE,))
        earned = total((CODE_MUSIC_REVENUE, CODE_PLATFORM_INCOME, CODE_CONTRA_REVENUE))
        rows = await self.session.execute(
            select(m.c.order_id)
            .group_by(m.c.order_id)
            .having(
                or_(
                    and_(held > 0, m.c.order_id.in_(items.where(status == "RELEASED"))),
                    and_(earned > 0, m.c.order_id.in_(items.where(status.in_(NOT_OUT_STATUSES)))),
                )
            )
            .order_by(m.c.order_id)
            .limit(limit)
        )
        return [order_id for (order_id,) in rows.all()]

    async def settle_due(self, *, limit: int = 200) -> int:
        settled = 0
        for order_id in await self.due_orders(limit=limit):
            try:
                # One order that can't be booked never holds up the others.
                async with self.session.begin_nested():
                    await self.settle_order(order_id)
                settled += 1
            except Exception:
                log.exception("music_order_not_settled", order_id=str(order_id))
        return settled

    # ----- refunds ---------------------------------------------------------------------

    async def book_refund(self, ctx: AuthContext | None, refund: Refund, order: Order) -> None:
        key = f"refund:{refund.id}"
        if refund.amount_minor <= 0 or await self._booked(key):
            return
        await self._lock(order.id)
        balance = await self.balance(order.id)
        if balance is None:
            log.info("music_refund_waits_for_catch_up", refund_id=str(refund.id), order_id=str(order.id))
            return
        item = await self._first_music_item(order.id)
        music = await self.facts(item) if item is not None else None
        tags = {"artist_id": music.artist_id, "track_id": music.track_id} if music is not None else {}
        from_held, from_earned = split_refund(refund.amount_minor, balance.held)
        await self.ledger.post(
            ctx,
            organization_id=balance.organization_id,
            journal_type="REFUND",
            source_module="FINANCE",
            source_type="REFUND",
            source_id=refund.id,
            currency_code=refund.currency_code,
            idempotency_key=key,
            lines=[
                *[
                    LedgerLineInput(code, "DEBIT", part, **tags)
                    for code, part in ((CODE_DEFERRED_REVENUE, from_held), (CODE_CONTRA_REVENUE, from_earned))
                    if part > 0
                ],
                LedgerLineInput(CODE_PSP_CLEARING, "CREDIT", refund.amount_minor, **tags),
            ],
        )
