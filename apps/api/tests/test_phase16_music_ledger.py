"""Music sales in the ledger, stage 1 (owner, 2026-12-06, D-LEDGER-MUSIC-01)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import delete, select, update
from sqlalchemy.dialects import postgresql
from sqlalchemy.ext.asyncio import AsyncSession

from cornerroom.infra.db import get_session_factory
from cornerroom.modules.finance.application.music_ledger import MusicLedgerService
from cornerroom.modules.finance.domain.models import (
    FinanceTransaction,
    LedgerAccount,
    LedgerEntry,
    Revenue,
)
from cornerroom.modules.finance.domain.music_ledger import (
    OutState,
    held_when_paid,
    out_state,
    split_back,
    split_refund,
)
from cornerroom.modules.music.domain.models import Release
from cornerroom.modules.ticketing.domain.models import RefundPolicy
from cornerroom.worker import drain_outbox, release_scheduled, settle_music_ledger
from tests.auth_helpers import bearer, register_and_login
from tests.test_audio_phase5_intake import _orgs, _staff_with
from tests.test_audio_phase6_review import _review
from tests.test_audio_phase7_release_commerce import _buy, _released
from tests.test_phase16_onsite_presales import _presale_release, _schedule
from tests.test_phase16_presales import _mark_verified

NOW = datetime(2026, 12, 12, 9, tzinfo=timezone.utc)
DAY = timedelta(days=1)


def test_music_is_out_by_its_own_status() -> None:
    assert out_state("RELEASED", NOW - DAY, NOW) == OutState(True, NOW - DAY)
    # Released before its date: out, on a day we don't know.
    assert out_state("RELEASED", NOW + DAY, NOW) == OutState(True, None)
    assert out_state("SCHEDULED", NOW - DAY, NOW) == OutState(False)
    assert out_state("TAKEN_DOWN", NOW - DAY, NOW) == OutState(True, NOW - DAY)
    assert out_state("TAKEN_DOWN", None, NOW) == OutState(False)


def test_money_is_held_only_when_paid_before_the_music_was_out() -> None:
    assert held_when_paid(OutState(False), NOW)
    assert held_when_paid(OutState(True, NOW), NOW - DAY)
    assert not held_when_paid(OutState(True, NOW - DAY), NOW)
    assert not held_when_paid(OutState(True, None), NOW)


def test_splits_always_add_up() -> None:
    assert split_refund(500, 2000) == (500, 0)
    assert split_refund(500, 200) == (200, 300)
    assert split_refund(500, 0) == (0, 500)
    assert split_back(1000, 1000, 0) == (1000, 0)
    assert split_back(999, 700, 300) == (700, 299)
    assert sum(split_back(999, 700, 300)) == 999


def test_queries_compile_for_postgres() -> None:
    service = MusicLedgerService(AsyncSession())
    sql = str(select(service._movements().c.amount).compile(dialect=postgresql.dialect()))
    assert sql.count("UNION ALL") == 2


# ----- with a database -------------------------------------------------------------------------


async def _journals(source_ids: list[str] | None = None) -> list[tuple[str, dict[str, int], datetime]]:
    """(source type, signed amount per account: debit +, credit -, date), oldest first."""
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(FinanceTransaction, LedgerAccount.code, LedgerEntry.direction, LedgerEntry.amount_minor)
                .join(LedgerEntry, LedgerEntry.transaction_id == FinanceTransaction.id)
                .join(LedgerAccount, LedgerAccount.id == LedgerEntry.account_id)
                .where(FinanceTransaction.type.in_(("MUSIC_PURCHASE", "REFUND")))
                .order_by(FinanceTransaction.created_at, FinanceTransaction.occurred_at)
            )
        ).all()
    out: dict[UUID, tuple[str, dict[str, int], datetime]] = {}
    for tx, code, direction, amount in rows:
        kind, lines, at = out.setdefault(tx.id, (tx.source_type, {}, tx.occurred_at))
        lines[code] = lines.get(code, 0) + (amount if direction == "DEBIT" else -amount)
    return list(out.values())


def _lines(journals: list[tuple[str, dict[str, int], datetime]]) -> list[tuple[str, dict[str, int]]]:
    return [(kind, lines) for kind, lines, _at in journals]


async def _revenue() -> list[tuple[str, int]]:
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(Revenue.status, Revenue.amount_minor).where(Revenue.category == "MUSIC_PURCHASE").order_by(Revenue.created_at)
            )
        ).all()
    return [(status, amount) for status, amount in rows]


async def _drain() -> None:
    while await drain_outbox({}):
        pass


async def _refund(client: AsyncClient, fan: str, staff: str, payment_id: str, amount: int) -> None:
    async with get_session_factory()() as session:
        found = (await session.execute(select(RefundPolicy).where(RefundPolicy.reason_code == "ML_REFUND"))).scalars().first()
        if found is None:
            session.add(RefundPolicy(scope_type="PLATFORM", reason_code="ML_REFUND", requires_finance_approve=True))
            await session.commit()
    asked = await client.post(
        "/api/v1/refunds", headers={**bearer(fan), "Idempotency-Key": f"r-{uuid4()}"},
        json={"payment_id": payment_id, "amount_minor": amount, "reason_code": "ML_REFUND"},
    )
    assert asked.status_code == 201, asked.text
    rid = asked.json()["id"]
    assert (await client.post(f"/api/v1/refunds/{rid}/approve", headers=bearer(staff))).status_code == 200
    done = await client.post(f"/api/v1/refunds/{rid}/sandbox-complete", headers=bearer(staff))
    assert done.status_code == 200, done.text


async def _released_offer(client: AsyncClient, tag: str) -> tuple[str, str, str]:
    admin, orgs = await _orgs(client)
    label = orgs["LABEL"]
    release_id, _track, _owner, _artist = await _released(client, admin, label, f"ml-{tag}@example.com", f"Ledger {tag}")
    ops = await _staff_with(client, admin, f"ml-ops-{tag}@example.com", "finance_manager", label)
    queue = (await client.get("/api/v1/offer-proposals", headers=bearer(ops))).json()
    pid = next(p["id"] for p in queue if p["release_id"] == release_id)
    assert (await client.post(f"/api/v1/offer-proposals/{pid}/decision", headers=bearer(ops), json={"decision": "accept"})).status_code == 200
    offer = next(o for o in (await client.get("/api/v1/offers")).json()["items"] if o.get("subject_id") == release_id)
    return ops, offer["id"], offer["product_id"]


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_a_release_sale_and_its_refunds_reach_the_ledger_once(client: AsyncClient) -> None:
    ops, offer_id, _product = await _released_offer(client, "sale")
    fan = await register_and_login(client, "ml-fan@example.com")
    paid = await _buy(client, fan["access_token"], offer_id)
    sale = ("ORDER_ITEM", {"1000": 3000, "4200": -3000})
    assert _lines(await _journals()) == [sale]
    # The payment event is delivered too, and the worker runs: nothing is booked twice.
    await _drain()
    assert await settle_music_ledger({}) == 0
    assert _lines(await _journals()) == [sale]
    assert await _revenue() == [("RECOGNIZED", 3000)]

    await _refund(client, fan["access_token"], ops, paid["payment"]["id"], 1000)
    await _refund(client, fan["access_token"], ops, paid["payment"]["id"], 2000)
    await _drain()
    assert _lines(await _journals()) == [
        sale,
        ("REFUND", {"1000": -1000, "4500": 1000}),
        ("REFUND", {"1000": -2000, "4500": 2000}),
    ]
    desk = (await client.get("/api/v1/staff/finance/desk", headers=bearer(ops))).json()
    assert desk["ledger_gap"] == {"music_sales": 1, "recorded": 1}
    assert desk["type_totals"]["REVENUE"] == [{"currency_code": "BDT", "balance_minor": 0}]


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_a_preorder_is_held_until_its_music_is_out(client: AsyncClient) -> None:
    admin, orgs = await _orgs(client)
    release_id, _track, _owner, reviewer, ops = await _presale_release(client, admin, orgs["LABEL"], "ml")
    assert (await _schedule(client, reviewer, release_id, datetime.now(timezone.utc) + timedelta(days=2))).status_code == 200
    offer_id = (await client.get(f"/api/v1/presales/releases/{release_id}")).json()["offer"]["id"]
    fan = await register_and_login(client, "ml-pre@example.com")
    paid = await _buy(client, fan["access_token"], offer_id)
    await _drain()
    assert await settle_music_ledger({}) == 0  # not out: the money waits
    held = ("ORDER_ITEM", {"1000": 2000, "2100": -2000})
    assert _lines(await _journals()) == [held] and await _revenue() == []
    desk = (await client.get("/api/v1/staff/finance/desk", headers=bearer(ops))).json()
    assert desk["ledger_gap"] == {"music_sales": 1, "recorded": 1}  # held counts as recorded

    # Part of it is given back before release day: it comes off the held money.
    await _refund(client, fan["access_token"], ops, paid["payment"]["id"], 500)
    part = ("REFUND", {"1000": -500, "2100": 500})
    assert _lines(await _journals()) == [held, part]

    # Staff release it early: what is still held is earned, once.
    assert (await _review(client, reviewer, release_id, "release")).status_code == 200
    assert await settle_music_ledger({}) == 1 and await settle_music_ledger({}) == 0
    earned = ("PRESALE_RELEASED", {"2100": 1500, "4200": -1500})
    assert _lines(await _journals()) == [held, part, earned]
    assert await _revenue() == [("RECOGNIZED", 1500)]

    # Back to pre-sale: held again.
    back = await client.post(f"/api/v1/catalog-intake/releases/{release_id}/back-to-presale", headers=bearer(reviewer), json={})
    assert back.status_code == 200, back.text
    assert await settle_music_ledger({}) == 1 and await settle_music_ledger({}) == 0
    reopened = ("PRESALE_REOPENED", {"2100": -1500, "4200": 1500})
    assert _lines(await _journals())[-1] == reopened and await _revenue() == [("REVERSED", 1500)]

    # Its date comes: earned again, and a later refund comes off earned revenue.
    async with get_session_factory()() as session:
        await session.execute(update(Release).where(Release.id == UUID(release_id)).values(release_at=datetime.now(timezone.utc) - timedelta(minutes=1)))
        await session.commit()
    assert await release_scheduled({}) == 1
    assert await settle_music_ledger({}) == 1
    await _refund(client, fan["access_token"], ops, paid["payment"]["id"], 1500)
    assert await settle_music_ledger({}) == 0
    assert _lines(await _journals()) == [held, part, earned, reopened, earned, ("REFUND", {"1000": -1500, "4500": 1500})]
    assert await _revenue() == [("REVERSED", 1500), ("RECOGNIZED", 1500)]
    async with get_session_factory()() as session:
        balance = await MusicLedgerService(session).balance(UUID(paid["id"]))
    assert balance is not None and (balance.held, balance.earned) == (0, 0)


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_a_payment_made_before_launch_is_dated_when_it_was_paid(client: AsyncClient) -> None:
    ops, _offer, product_id = await _released_offer(client, "claim")
    await register_and_login(client, "ml-early@example.com")
    await _mark_verified("ml-early@example.com")
    # The music came out on 5 September; this buyer paid on the 1st.
    out = datetime(2026, 9, 5, 14, tzinfo=timezone.utc)
    async with get_session_factory()() as session:
        await session.execute(update(Release).values(release_at=out))
        await session.commit()
    up = await client.post(
        "/api/v1/staff/presales", headers=bearer(ops),
        json={"product_id": product_id, "rows": [{"email": "ml-early@example.com", "amount_minor": 25000, "paid_on": "2026-09-01"}]},
    )
    assert up.status_code == 201 and up.json()["claimed_now"] == 1, up.text
    await _drain()
    journals = await _journals()
    assert _lines(journals) == [
        ("ORDER_ITEM", {"1000": 25000, "2100": -25000}),
        ("PRESALE_RELEASED", {"2100": 25000, "4200": -25000}),
    ]
    assert [at for _k, _l, at in journals] == [datetime(2026, 9, 1, 6, tzinfo=timezone.utc), out]
    assert await settle_music_ledger({}) == 0


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_a_refund_of_a_sale_the_ledger_never_saw_waits_for_the_catch_up(client: AsyncClient) -> None:
    ops, offer_id, _product = await _released_offer(client, "old")
    fan = await register_and_login(client, "ml-oldfan@example.com")
    paid = await _buy(client, fan["access_token"], offer_id)
    await _drain()
    # As if it was sold before this shipped: take its journal away.
    async with get_session_factory()() as session:
        await session.execute(delete(Revenue))
        await session.execute(delete(LedgerEntry))
        await session.execute(delete(FinanceTransaction))
        await session.commit()
    await _refund(client, fan["access_token"], ops, paid["payment"]["id"], 3000)
    await _drain()
    assert await _journals() == []
    desk = (await client.get("/api/v1/staff/finance/desk", headers=bearer(ops))).json()
    assert desk["ledger_gap"] == {"music_sales": 1, "recorded": 0}
