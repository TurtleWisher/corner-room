"""Corner Room's income, worked out from orders on every read (owner, 2026-12-06, D-INCOME-01).

Staff > Money > Income (`GET /staff/income`). Sources:
- music sales (songs, releases, pre-orders, fan gifts): the same paid sale lines and the same act
  shares as the Royalties page (`ArtistRatesService.sale_lines` and `judge`), so the two pages can
  never disagree;
- payments made by hand before launch (`commerce.presale_claims`): a claimed record is already an
  order (its line is moved to this source), a waiting one is counted from its own amount and date;
- tickets: paid ticket lines with their share of refunds; Corner Room's share is not decided.

Test buys, ৳0 lines (music gifts, credit orders) and deleted orders never count. Nothing is stored
or posted to the ledger: this reads only. The rules and sums are in `domain/income.py`.
"""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, time
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from cornerroom.infra.errors import NotFoundError
from cornerroom.kernel.auth_context import AuthContext
from cornerroom.kernel.clock import Clock, SystemClock
from cornerroom.modules.artists.domain.models import Artist
from cornerroom.modules.authorization.application.service import AuthorizationService
from cornerroom.modules.commerce.application.sales import SOLD_ORDER_STATUSES
from cornerroom.modules.commerce.domain.fan_gifts import GiftCredit
from cornerroom.modules.commerce.domain.models import Order, OrderItem, PresaleClaim, Product
from cornerroom.modules.events.domain.models import Event
from cornerroom.modules.finance.domain.income import (
    DHAKA,
    IncomeLine,
    dhaka_day,
    line_out,
    summarise,
)
from cornerroom.modules.finance.domain.models_payments import Payment, PaymentSubmission, Refund
from cornerroom.modules.music.domain.models import Release, Track
from cornerroom.modules.royalties.application.artist_rates import ArtistRatesService, SaleLine
from cornerroom.modules.royalties.domain.artist_rates import line_refund
from cornerroom.modules.ticketing.domain.models import TicketType

READ_PERMISSION = "finance.read"
RECENT_LINES = 400


def _refunds_by_order():
    return (
        select(Payment.order_id.label("order_id"), func.sum(Refund.amount_minor).label("refunded"))
        .join(Refund, Refund.payment_id == Payment.id)
        .where(Refund.status == "COMPLETED", Payment.order_id.is_not(None))
        .group_by(Payment.order_id)
        .subquery()
    )


class IncomeService:
    def __init__(self, session: AsyncSession, *, clock: Clock | None = None) -> None:
        self.session = session
        self.clock = clock or SystemClock()
        self.authz = AuthorizationService(session, clock=self.clock)
        self.rates = ArtistRatesService(session, clock=self.clock)

    async def _require(self, ctx: AuthContext) -> None:
        keys = await self.authz.permission_keys(ctx.user_id, organization_id=ctx.organization_id)
        if READ_PERMISSION not in keys:
            # Money pages answer 404 to anyone who may not read finance, like the rest of Finance.
            raise NotFoundError("Not found")

    # ----- facts -----------------------------------------------------------------------

    async def _claimed_orders(self) -> set[UUID]:
        rows = await self.session.execute(
            select(PresaleClaim.order_id).where(PresaleClaim.order_id.is_not(None), PresaleClaim.status == "CLAIMED")
        )
        return {oid for (oid,) in rows.all() if oid is not None}

    async def _waiting_claims(self) -> list[SaleLine]:
        """Payments made before launch whose buyer hasn't claimed them yet, as sale lines."""
        t = aliased(Track)
        r = aliased(Release)
        act = func.coalesce(t.primary_artist_id, t.primary_band_id, r.primary_artist_id, r.primary_band_id)
        rows = (
            await self.session.execute(
                select(
                    PresaleClaim.id,
                    PresaleClaim.amount_minor,
                    PresaleClaim.currency_code,
                    PresaleClaim.paid_on,
                    PresaleClaim.created_at,
                    Product.product_type,
                    Product.subject_id,
                    act.label("artist_id"),
                    func.coalesce(t.title, r.title).label("title"),
                )
                .join(Product, Product.id == PresaleClaim.product_id)
                .outerjoin(t, (Product.product_type == "TRACK") & (t.id == Product.subject_id))
                .outerjoin(r, (Product.product_type == "RELEASE") & (r.id == Product.subject_id))
                .where(PresaleClaim.status == "WAITING", PresaleClaim.amount_minor > 0, act.is_not(None))
            )
        ).all()
        out: list[SaleLine] = []
        for row in rows:
            # The day the buyer paid, at noon in Dhaka; else when the record was added.
            made = datetime.combine(row.paid_on, time(12), tzinfo=DHAKA) if row.paid_on else row.created_at
            out.append(
                SaleLine(
                    item_id=row.id,
                    order_id=row.id,
                    artist_id=row.artist_id,
                    item_type="RELEASE" if row.product_type == "RELEASE" else "TRACK",
                    ref_id=row.subject_id,
                    title=row.title,
                    paid_minor=int(row.amount_minor),
                    refunded_minor=0,
                    currency_code=row.currency_code,
                    made_at=made,
                    how=None,
                )
            )
        return out

    async def _methods(self) -> dict[UUID, str]:
        """How each order was paid: the wallet named on its confirmed payment check."""
        rows = await self.session.execute(
            select(Payment.order_id, PaymentSubmission.paid_with)
            .join(PaymentSubmission, PaymentSubmission.payment_id == Payment.id)
            .where(PaymentSubmission.status == "CONFIRMED", Payment.order_id.is_not(None))
            .order_by(PaymentSubmission.created_at.asc())
        )
        return {oid: paid_with for oid, paid_with in rows.all()}

    async def _ticket_lines(self, methods: dict[UUID, str]) -> list[IncomeLine]:
        refunded = _refunds_by_order()
        rows = (
            await self.session.execute(
                select(
                    OrderItem.id,
                    OrderItem.order_id,
                    OrderItem.amount_minor,
                    OrderItem.currency_code,
                    Order.created_at,
                    Order.total_amount_minor,
                    func.coalesce(refunded.c.refunded, 0).label("refunded"),
                    TicketType.event_id,
                    Event.title,
                )
                .join(Order, Order.id == OrderItem.order_id)
                .outerjoin(refunded, refunded.c.order_id == Order.id)
                .outerjoin(TicketType, TicketType.id == OrderItem.ref_id)
                .outerjoin(Event, Event.id == TicketType.event_id)
                .where(
                    OrderItem.item_type == "TICKET",
                    OrderItem.amount_minor > 0,
                    Order.status.in_(SOLD_ORDER_STATUSES),
                    Order.deleted_at.is_(None),
                    Order.is_test.is_(False),
                )
            )
        ).all()
        return [
            IncomeLine(
                key=f"ticket:{row.id}",
                pipeline="TICKETS",
                at=row.created_at,
                currency_code=row.currency_code,
                paid_minor=int(row.amount_minor),
                refunded_minor=line_refund(int(row.refunded), int(row.amount_minor), int(row.total_amount_minor or 0)),
                artists_minor=None,
                cost_minor=0,
                act_id=None,
                subject_type="EVENT",
                subject_id=row.event_id,
                title=row.title,
                order_id=row.order_id,
                method=methods.get(row.order_id),
            )
            for row in rows
        ]

    async def lines(self) -> list[IncomeLine]:
        """Every income line, newest first."""
        claimed = await self._claimed_orders()
        waiting = await self._waiting_claims()
        waiting_ids = {line.item_id for line in waiting}
        judged = await self.rates.judge([*(await self.rates.sale_lines()), *waiting])
        methods = await self._methods()
        out: list[IncomeLine] = []
        for j in judged:
            line = j.line
            before_launch = line.item_id in waiting_ids or line.order_id in claimed
            if before_launch:
                pipeline = "PRE_LAUNCH"
            elif line.how == "GIFT":
                pipeline = "FAN_GIFTS"
            elif line.how == "PRESALE":
                pipeline = "PREORDERS"
            else:
                pipeline = "RELEASES" if line.item_type == "RELEASE" else "SONGS"
            waiting_line = line.item_id in waiting_ids
            out.append(
                IncomeLine(
                    key=f"{'claim' if waiting_line else 'item'}:{line.item_id}",
                    pipeline=pipeline,
                    at=line.made_at,
                    currency_code=line.currency_code,
                    paid_minor=line.paid_minor,
                    refunded_minor=line.refunded_minor,
                    artists_minor=j.earned_minor,
                    cost_minor=j.cost_minor,
                    act_id=line.artist_id,
                    subject_type=line.item_type,
                    subject_id=line.ref_id,
                    title=line.title,
                    order_id=None if waiting_line else line.order_id,
                    method=None if before_launch else methods.get(line.order_id),
                    collectible=j.has_collectible,
                )
            )
        out.extend(await self._ticket_lines(methods))
        out.sort(key=lambda x: (x.at, x.key), reverse=True)
        return out

    async def _no_money(self) -> dict[str, Any]:
        """What moved with no new money: music given free, orders paid with credit, credit fans hold."""
        music_gifts = (
            await self.session.execute(
                select(func.count()).select_from(Order).where(
                    Order.music_gift_id.is_not(None), Order.deleted_at.is_(None), Order.is_test.is_(False)
                )
            )
        ).scalar_one()
        credit_orders = (
            await self.session.execute(
                select(func.count()).select_from(Order).where(
                    Order.paid_with_credit_minor > 0,
                    Order.status.in_(SOLD_ORDER_STATUSES),
                    Order.deleted_at.is_(None),
                    Order.is_test.is_(False),
                )
            )
        ).scalar_one()
        credit = (
            await self.session.execute(
                select(GiftCredit.currency_code, func.sum(GiftCredit.amount_minor)).group_by(GiftCredit.currency_code)
            )
        ).all()
        return {
            "music_gift_orders": int(music_gifts),
            "credit_orders": int(credit_orders),
            "credit_held": [
                {"currency_code": code, "amount_minor": int(total or 0)} for code, total in sorted(credit) if total
            ],
        }

    async def _acts(self, act_ids: set[UUID]) -> dict[str, dict[str, Any]]:
        if not act_ids:
            return {}
        from cornerroom.modules.commerce.application.customers import act_pictures

        rows = (
            await self.session.execute(select(Artist.id, Artist.stage_name, Artist.kind).where(Artist.id.in_(list(act_ids))))
        ).all()
        try:
            pictures = await act_pictures(self.session, act_ids)
        except Exception:  # a storage hiccup shows initials, never hides the page
            pictures = {}
        return {
            str(aid): {"name": name, "kind": kind, "picture_url": pictures.get(aid)} for aid, name, kind in rows
        }

    # ----- the page --------------------------------------------------------------------

    async def overview(self, ctx: AuthContext) -> dict[str, Any]:
        await self._require(ctx)
        lines = await self.lines()
        now = self.clock.now()
        today = dhaka_day(now)
        by_currency: dict[str, list[IncomeLine]] = defaultdict(list)
        for line in lines:
            by_currency[line.currency_code].append(line)
        currencies = sorted(by_currency, key=lambda c: (c != "BDT", c))
        return {
            "generated_at": now,
            "today": today.isoformat(),
            "currencies": currencies,
            "main_currency": currencies[0] if currencies else "BDT",
            "by_currency": {code: summarise(group, today=today) for code, group in by_currency.items()},
            "acts": await self._acts({x.act_id for x in lines if x.act_id is not None}),
            "recent": [line_out(x) for x in lines[:RECENT_LINES]],
            "total_lines": len(lines),
            "no_money": await self._no_money(),
            # Owner, 2026-12-06: Corner Room's share of ticket money is not decided yet.
            "tickets_share": "NOT_DECIDED",
        }
