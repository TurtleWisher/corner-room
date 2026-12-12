"""Past music sales added to the ledger (D-LEDGER-MUSIC-01, stage 3)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import UUID

import pytest
from httpx import AsyncClient
from sqlalchemy import delete, func, select, update

from cornerroom.infra.db import get_session_factory
from cornerroom.modules.audit.domain.models import AuditLog
from cornerroom.modules.finance.application.artist_shares import ArtistSharesService
from cornerroom.modules.finance.domain.ledger_history import (
    EARN,
    REFUND,
    SALE,
    SHARE,
    PastLine,
    PastRefund,
    order_history,
    summary,
)
from cornerroom.modules.finance.domain.models import FinanceTransaction, LedgerEntry, Revenue
from cornerroom.modules.finance.domain.music_ledger import OutState
from cornerroom.modules.music.domain.models import Release
from cornerroom.modules.royalties.domain.artist_rates import Applied
from cornerroom.worker import settle_music_ledger
from tests.auth_helpers import bearer, register_and_login
from tests.test_audio_phase7_release_commerce import _buy
from tests.test_phase16_artist_shares_ledger import _shares
from tests.test_phase16_music_ledger import _drain, _journals, _lines, _refund, _released_offer

PAID = datetime(2026, 11, 1, 9, tzinfo=timezone.utc)
OUT = PAID + timedelta(days=5)
SEVENTY = Applied(("ALL", None), 7000, None, None)


def _past(out: OutState, refunds: list[tuple[int, int]] = [], applied: Applied | None = SEVENTY, lines: int = 1):  # noqa: B006
    """Steps for a ৳30 order; refunds as (days after payment, amount)."""
    steps = order_history(
        paid_at=PAID, out=out, total_minor=3000 * lines, currency_code="BDT",
        lines=[PastLine(UUID(int=i + 1), 3000, applied) for i in range(lines)],
        refunds=[PastRefund(UUID(int=100 + n), PAID + timedelta(days=d), a) for n, (d, a) in enumerate(refunds)],
    )
    return steps


def _short(steps) -> list[tuple[str, int, int, int]]:  # type: ignore[no-untyped-def]
    return [(s.kind, (s.at - PAID).days, s.amount_minor, s.held_minor) for s in steps]


def test_a_sale_of_released_music_and_its_refund() -> None:
    steps = _past(OutState(True, PAID - timedelta(days=9)), [(3, 1000)])
    assert _short(steps) == [(SALE, 0, 3000, 0), (SHARE, 0, 2100, 0), (REFUND, 3, 1000, 0), (SHARE, 3, -700, 0)]
    assert summary(steps) == {"sales_minor": 3000, "refunds_minor": 1000, "revenue_minor": 2000, "held_minor": 0, "owed_minor": 1400}


def test_a_preorder_is_held_then_earned_on_release_day() -> None:
    steps = _past(OutState(True, OUT), [(2, 500), (8, 1000)])
    assert _short(steps) == [
        (SALE, 0, 3000, 3000), (REFUND, 2, 500, 500), (EARN, 5, 2500, 0), (SHARE, 5, 1750, 0),
        (REFUND, 8, 1000, 0), (SHARE, 8, -700, 0),
    ]
    assert summary(steps) == {"sales_minor": 3000, "refunds_minor": 1500, "revenue_minor": 1500, "held_minor": 0, "owed_minor": 1050}


def test_music_not_out_yet_stays_held_and_owes_nothing() -> None:
    steps = _past(OutState(False), [(1, 1000)])
    assert _short(steps) == [(SALE, 0, 3000, 3000), (REFUND, 1, 1000, 1000)]
    assert summary(steps)["held_minor"] == 2000 and summary(steps)["owed_minor"] == 0
    # Given back in full before release day: nothing is left to earn.
    assert [s.kind for s in _past(OutState(True, OUT), [(1, 3000)])] == [SALE, REFUND]


def test_no_rate_owes_nothing_and_a_gift_has_a_share_per_person() -> None:
    assert [s.kind for s in _past(OutState(True, None), applied=None)] == [SALE]
    steps = _past(OutState(True, None), [(1, 3000)], lines=2)
    assert summary(steps) == {"sales_minor": 6000, "refunds_minor": 3000, "revenue_minor": 3000, "held_minor": 0, "owed_minor": 2100}


async def _forget() -> None:
    """As if everything so far was sold before the ledger booked music."""
    await _drain()
    async with get_session_factory()() as session:
        for model in (Revenue, LedgerEntry, FinanceTransaction):
            await session.execute(delete(model))
        await session.commit()


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_past_sales_are_reported_then_added_once_on_their_dates(client: AsyncClient) -> None:
    ops, offer_id, _product = await _released_offer(client, "past")
    async with get_session_factory()() as session:
        release = (await session.execute(select(Release))).scalars().one()
        act = str(release.primary_artist_id)
    rate = await client.put(
        f"/api/v1/staff/royalty-rates/{act}", headers=bearer(ops), json={"share_bps": 7000, "cover_earlier": True}
    )
    assert rate.status_code == 200, rate.text
    fan1 = await register_and_login(client, "cu-fan1@example.com")
    fan2 = await register_and_login(client, "cu-fan2@example.com")
    first = await _buy(client, fan1["access_token"], offer_id)
    second = await _buy(client, fan2["access_token"], offer_id)
    await _refund(client, fan2["access_token"], ops, second["payment"]["id"], 1000)
    await _forget()
    # The first fan pre-paid on 1 November, the music came out on the 6th, the second bought on the 10th.
    async with get_session_factory()() as session:
        await session.execute(update(Release).values(release_at=OUT))
        for payment, at in ((first, PAID), (second, PAID + timedelta(days=9))):
            await session.execute(
                update(AuditLog)
                .where(AuditLog.action == "payment.captured", AuditLog.entity_id == payment["payment"]["id"])
                .values(occurred_at=at)
            )
        await session.execute(
            update(AuditLog).where(AuditLog.action == "refund.completed").values(occurred_at=PAID + timedelta(days=40))
        )
        await session.commit()

    url = "/api/v1/staff/finance/catch-up"
    report = (await client.get(url, headers=bearer(ops))).json()
    assert (report["orders"], report["sales"], report["can_add"]) == (2, 2, True)
    [bdt] = report["by_currency"]
    assert {k: bdt[k] for k in ("sales_minor", "refunds_minor", "revenue_minor", "held_minor", "owed_minor")} == {
        "sales_minor": 6000, "refunds_minor": 1000, "revenue_minor": 5000, "held_minor": 0, "owed_minor": 3500,
    }
    assert [m["month"] for m in bdt["months"]] == ["2026-11", "2026-12"]
    # The report writes nothing.
    assert await _journals() == [] and await _shares() == []
    assert (await client.get(url, headers=bearer(fan1["access_token"]))).status_code in (404, 409)
    assert (await client.post(url, headers=bearer(fan1["access_token"]))).status_code in (404, 409)

    done = await client.post(url, headers=bearer(ops))
    assert done.status_code == 200, done.text
    assert done.json() == {"added": 2, "entries": report["entries"], "failed": 0, "remaining": 0}
    journals = sorted(await _journals(), key=lambda j: (j[2], j[0]))
    assert _lines(journals) == [
        ("ORDER_ITEM", {"1000": 3000, "2100": -3000}),
        ("PRESALE_RELEASED", {"2100": 3000, "4200": -3000}),
        ("ORDER_ITEM", {"1000": 3000, "4200": -3000}),
        ("REFUND", {"1000": -1000, "4500": 1000}),
    ]
    assert [(at - PAID).days for _k, _l, at in journals] == [0, 5, 9, 40]
    assert sorted(amount for _s, amount, _a in await _shares()) == [-700, 2100, 2100]

    # Nothing is left, pressing again adds nothing, and the live job agrees with every entry.
    again = (await client.post(url, headers=bearer(ops))).json()
    assert again == {"added": 0, "entries": 0, "failed": 0, "remaining": 0}
    assert (await client.get(url, headers=bearer(ops))).json()["orders"] == 0
    assert await settle_music_ledger({}) == 0
    async with get_session_factory()() as session:
        assert await ArtistSharesService(session).settle() == 0
        approvals = (
            await session.execute(
                select(func.count()).select_from(AuditLog).where(AuditLog.action == "ledger.past_sales_added")
            )
        ).scalar_one()
    assert approvals == 1
    desk = (await client.get("/api/v1/staff/finance/desk", headers=bearer(ops))).json()
    assert desk["ledger_gap"] == {"music_sales": 2, "recorded": 2}
    assert desk["type_totals"]["LIABILITY"] == [{"currency_code": "BDT", "balance_minor": 3500}]
    assert desk["type_totals"]["REVENUE"] == [{"currency_code": "BDT", "balance_minor": 5000}]
