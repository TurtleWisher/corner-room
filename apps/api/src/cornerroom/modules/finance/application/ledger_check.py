"""Finance's check that the ledger and Income agree (owner, 2026-12-06, D-LEDGER-MUSIC-01, stage 4).

`GET /staff/finance/check`: for music across Corner Room, per currency, Income's own lines against
the ledger's own entries (`domain/ledger_check.py`), whether every journal balances, and the money
still held for music that isn't out, by release. Reads only; nothing is ever corrected here. Same
access as the rest of Finance: `finance.read` in the active workspace, else 404.
"""

from __future__ import annotations

from collections import defaultdict
from typing import Any
from uuid import UUID

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from cornerroom.kernel.auth_context import AuthContext
from cornerroom.kernel.clock import Clock, SystemClock
from cornerroom.modules.artists.domain.models import Artist
from cornerroom.modules.commerce.domain.models import OrderItem
from cornerroom.modules.finance.application.artist_shares import ArtistSharesService
from cornerroom.modules.finance.application.desk import FinanceDeskService
from cornerroom.modules.finance.application.income import IncomeService
from cornerroom.modules.finance.application.music_ledger import MusicLedgerService
from cornerroom.modules.finance.domain.ledger_check import IncomeLineFact, LedgerOrderFact, compare
from cornerroom.modules.finance.domain.models import FinanceTransaction, LedgerEntry
from cornerroom.modules.finance.domain.music_ledger import MUSIC_ITEM_TYPES
from cornerroom.modules.music.domain.models import Release, Track


class LedgerCheckService:
    def __init__(self, session: AsyncSession, clock: Clock | None = None) -> None:
        self.session = session
        self.clock = clock or SystemClock()
        self.music = MusicLedgerService(session, clock=self.clock)
        self.shares = ArtistSharesService(session, clock=self.clock)

    async def _unbalanced(self) -> int:
        """Journals whose debits and credits differ. Posting refuses them, so this should be 0."""
        signed = case((LedgerEntry.direction == "DEBIT", LedgerEntry.amount_minor), else_=-LedgerEntry.amount_minor)
        bad = (
            select(LedgerEntry.transaction_id)
            .join(FinanceTransaction, FinanceTransaction.id == LedgerEntry.transaction_id)
            .where(FinanceTransaction.status != "DRAFT")
            .group_by(LedgerEntry.transaction_id, LedgerEntry.currency_code)
            .having(func.sum(signed) != 0)
            .subquery()
        )
        return int((await self.session.execute(select(func.count()).select_from(bad))).scalar_one())

    async def _held(self, held: dict[UUID, tuple[str, int]]) -> list[dict[str, Any]]:
        """Money received for music that isn't out, by song or release, the nearest release day first."""
        if not held:
            return []
        rows = (
            await self.session.execute(
                select(
                    OrderItem.order_id, OrderItem.item_type, OrderItem.ref_id,
                    func.coalesce(Release.title, Track.title).label("title"),
                    func.coalesce(Release.status, Track.status).label("status"),
                    Release.release_at,
                    Artist.stage_name,
                )
                .outerjoin(Release, (OrderItem.item_type == "RELEASE") & (Release.id == OrderItem.ref_id))
                .outerjoin(Track, (OrderItem.item_type == "TRACK") & (Track.id == OrderItem.ref_id))
                .outerjoin(
                    Artist,
                    Artist.id
                    == func.coalesce(
                        Release.primary_artist_id, Release.primary_band_id, Track.primary_artist_id, Track.primary_band_id
                    ),
                )
                .where(OrderItem.order_id.in_(list(held)), OrderItem.item_type.in_(MUSIC_ITEM_TYPES))
                .distinct()
            )
        ).all()
        out: dict[tuple[str, UUID, str], dict[str, Any]] = {}
        for row in rows:
            currency, amount = held[row.order_id]
            cell = out.setdefault(
                (row.item_type, row.ref_id, currency),
                {
                    "subject_type": row.item_type, "subject_id": row.ref_id, "title": row.title, "act": row.stage_name,
                    "status": row.status, "release_at": row.release_at, "currency_code": currency,
                    "orders": 0, "held_minor": 0,
                },
            )
            cell["orders"] += 1
            cell["held_minor"] += amount
        return sorted(
            out.values(),
            key=lambda c: (c["release_at"] is None, c["release_at"].timestamp() if c["release_at"] else 0, -c["held_minor"]),
        )

    async def check(self, ctx: AuthContext) -> dict[str, Any]:
        await FinanceDeskService(self.session, clock=self.clock)._require(ctx)
        income: dict[str, list[IncomeLineFact]] = defaultdict(list)
        for line in await IncomeService(self.session, clock=self.clock).lines():
            if line.subject_type not in MUSIC_ITEM_TYPES:
                continue  # tickets are booked by their own path
            income[line.currency_code].append(
                IncomeLineFact(
                    item_id=UUID(line.key.split(":", 1)[1]), order_id=line.order_id,
                    net_minor=line.net_minor, share_minor=line.artists_minor or 0,
                )
            )
        balances = await self.music.balances()
        ledger: dict[str, dict[UUID, LedgerOrderFact]] = defaultdict(dict)
        held: dict[UUID, tuple[str, int]] = {}
        for order_id, b in balances.items():
            ledger[b.currency_code][order_id] = LedgerOrderFact(b.earned + b.held, b.held)
            if b.held > 0:
                held[order_id] = (b.currency_code, b.held)
        booked = await self.shares.booked()
        orders_of: dict[UUID, UUID] = {}
        if booked:
            orders_of = {
                item_id: order_id
                for item_id, order_id in (
                    await self.session.execute(
                        select(OrderItem.id, OrderItem.order_id).where(OrderItem.id.in_(list(booked)))
                    )
                ).all()
            }
        shares: dict[str, dict[UUID, int]] = defaultdict(dict)
        for item_id, amount in booked.items():
            order_id = orders_of.get(item_id)
            if order_id is not None and order_id in balances:
                shares[balances[order_id].currency_code][item_id] = amount
        currencies = sorted({*income, *ledger}, key=lambda c: (c != "BDT", c))
        return {
            "generated_at": self.clock.now(),
            "unbalanced_journals": await self._unbalanced(),
            "by_currency": [
                {
                    "currency_code": code,
                    "held_minor": sum(f.held_minor for f in ledger[code].values()),
                    **compare(income[code], ledger[code], shares[code], orders_of),
                }
                for code in currencies
            ],
            "held": await self._held(held),
        }
