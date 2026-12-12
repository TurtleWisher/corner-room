"""Each act's share of music sales, owed in the ledger (D-LEDGER-MUSIC-01, stage 2)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from cornerroom.infra.db import get_session_factory
from cornerroom.modules.finance.application.artist_shares import ArtistSharesService
from cornerroom.modules.finance.domain.models import FinanceTransaction, LedgerAccount, LedgerEntry
from cornerroom.modules.finance.domain.music_ledger import share_date
from cornerroom.modules.music.domain.models import Release
from cornerroom.worker import settle_music_ledger
from tests.auth_helpers import bearer, register_and_login
from tests.test_audio_phase5_intake import _orgs, _staff_with
from tests.test_audio_phase6_review import _review
from tests.test_audio_phase7_release_commerce import _buy, _released
from tests.test_phase16_music_ledger import _refund
from tests.test_phase16_onsite_presales import _presale_release, _schedule

NOW = datetime(2026, 12, 12, 9, tzinfo=timezone.utc)


def test_a_share_is_dated_with_its_sale_only_when_booked_right_after_it() -> None:
    sale = NOW - timedelta(minutes=1)
    assert share_date(sale, NOW, first=True) == sale
    assert share_date(sale, NOW, first=False) == NOW  # a change is dated when it happened
    assert share_date(NOW - timedelta(days=40), NOW, first=True) == NOW


async def _shares() -> list[tuple[str, int, str | None]]:
    """(source, what was added to what Corner Room owes, the act), oldest first."""
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(FinanceTransaction, LedgerAccount.code, LedgerEntry)
                .join(LedgerEntry, LedgerEntry.transaction_id == FinanceTransaction.id)
                .join(LedgerAccount, LedgerAccount.id == LedgerEntry.account_id)
                .where(FinanceTransaction.type == "ROYALTY_ACCRUAL")
                .order_by(FinanceTransaction.created_at)
            )
        ).all()
    out = []
    sides: dict[object, int] = {}
    for tx, code, entry in rows:
        signed = entry.amount_minor if entry.direction == "CREDIT" else -entry.amount_minor
        sides[tx.id] = sides.get(tx.id, 0) + signed
        if code == "2200":
            out.append((tx.source_type, signed, str(entry.payee_id) if entry.payee_id else None))
    assert all(total == 0 for total in sides.values())  # every journal balances
    return out


async def _settle_all() -> int:
    """The hourly run: every sale, not only the latest changes."""
    async with get_session_factory()() as session:
        changed = await ArtistSharesService(session).settle()
        await session.commit()
    return changed


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_the_share_owed_follows_the_rate_and_refunds(client: AsyncClient) -> None:
    admin, orgs = await _orgs(client)
    label = orgs["LABEL"]
    release_id, _track, _owner, act = await _released(client, admin, label, "as-owner@example.com", "Share Act")
    ops = await _staff_with(client, admin, "as-ops@example.com", "finance_manager", label)
    queue = (await client.get("/api/v1/offer-proposals", headers=bearer(ops))).json()
    pid = next(p["id"] for p in queue if p["release_id"] == release_id)
    assert (await client.post(f"/api/v1/offer-proposals/{pid}/decision", headers=bearer(ops), json={"decision": "accept"})).status_code == 200
    offer_id = next(o["id"] for o in (await client.get("/api/v1/offers")).json()["items"] if o.get("subject_id") == release_id)

    # No rate yet: the sale is booked, nothing is owed, and a music-purchase pool isn't refused.
    fan = await register_and_login(client, "as-fan1@example.com")
    await _buy(client, fan["access_token"], offer_id)
    assert await settle_music_ledger({}) == 0 and await _shares() == []
    pool = {
        "period_start": "2026-11-01T00:00:00Z", "period_end": "2026-12-01T00:00:00Z",
        "source_type": "MUSIC_PURCHASE", "currency_code": "BDT", "rule_id": str(uuid4()),
    }
    assert (await client.post("/api/v1/revenue-pools", headers=bearer(ops), json=pool)).status_code == 404  # no such rule

    # 70 % from now on: the next sale owes ৳21, once; the first still owes nothing known.
    url = f"/api/v1/staff/royalty-rates/{act}"
    assert (await client.put(url, headers=bearer(admin), json={"share_bps": 7000})).status_code == 200
    fan2 = await register_and_login(client, "as-fan2@example.com")
    paid = await _buy(client, fan2["access_token"], offer_id)
    assert await settle_music_ledger({}) == 1
    assert await settle_music_ledger({}) == 0 and await _settle_all() == 0
    assert await _shares() == [("SALE_SHARE", 2100, act)]

    # 50 % covering the earlier sale: it owes ৳15 now; the 70 % sale keeps its rate.
    assert (await client.put(url, headers=bearer(admin), json={"share_bps": 5000, "cover_earlier": True})).status_code == 200
    assert await settle_music_ledger({}) == 1
    assert await _shares() == [("SALE_SHARE", 2100, act), ("SALE_SHARE", 1500, act)]

    # ৳10 of ৳30 given back: 70 % of ৳20 is ৳14, so ৳7 comes off in its own entry.
    await _refund(client, fan2["access_token"], ops, paid["payment"]["id"], 1000)
    assert await settle_music_ledger({}) == 1
    assert (await _shares())[-1] == ("SALE_SHARE_CHANGE", -700, act)

    # The ledger owes exactly what the Royalties page says the act earned.
    earned = (await client.get(url, headers=bearer(admin))).json()["totals"]["by_currency"][0]["earned_minor"]
    desk = (await client.get("/api/v1/staff/finance/desk", headers=bearer(ops))).json()
    assert desk["type_totals"]["LIABILITY"] == [{"currency_code": "BDT", "balance_minor": earned}] and earned == 2900

    # Rates are in use: a music-purchase pool would owe the same sales twice.
    refused = await client.post("/api/v1/revenue-pools", headers=bearer(ops), json=pool)
    assert refused.status_code == 409 and refused.json()["code"] == "RATES_IN_USE"


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_a_preorder_owes_its_act_only_once_the_music_is_out(client: AsyncClient) -> None:
    admin, orgs = await _orgs(client)
    release_id, _track, _owner, reviewer, _ops = await _presale_release(client, admin, orgs["LABEL"], "as")
    async with get_session_factory()() as session:
        act = str((await session.execute(select(Release.primary_artist_id).where(Release.id == UUID(release_id)))).scalar_one())
    assert (await client.put(f"/api/v1/staff/royalty-rates/{act}", headers=bearer(admin), json={"share_bps": 6000})).status_code == 200
    assert (await _schedule(client, reviewer, release_id, datetime.now(timezone.utc) + timedelta(days=2))).status_code == 200
    offer_id = (await client.get(f"/api/v1/presales/releases/{release_id}")).json()["offer"]["id"]
    fan = await register_and_login(client, "as-pre@example.com")
    await _buy(client, fan["access_token"], offer_id)  # ৳20
    assert await settle_music_ledger({}) == 0 and await _settle_all() == 0 and await _shares() == []

    assert (await _review(client, reviewer, release_id, "release")).status_code == 200
    assert await settle_music_ledger({}) == 2  # the money is earned, and the act's share with it
    assert await _shares() == [("SALE_SHARE", 1200, act)]

    back = await client.post(f"/api/v1/catalog-intake/releases/{release_id}/back-to-presale", headers=bearer(reviewer), json={})
    assert back.status_code == 200, back.text
    assert await settle_music_ledger({}) == 2
    assert await _shares() == [("SALE_SHARE", 1200, act), ("SALE_SHARE_CHANGE", -1200, act)]
