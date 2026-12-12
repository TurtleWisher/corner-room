"""Finance's check that the ledger and Income agree (D-LEDGER-MUSIC-01, stage 4)."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from cornerroom.infra.db import get_session_factory
from cornerroom.modules.finance.domain.ledger_check import IncomeLineFact, LedgerOrderFact, compare
from cornerroom.modules.music.domain.models import Release
from cornerroom.worker import settle_music_ledger
from tests.auth_helpers import bearer, register_and_login
from tests.test_audio_phase5_intake import _orgs
from tests.test_audio_phase6_review import _review
from tests.test_audio_phase7_release_commerce import _buy
from tests.test_phase16_ledger_catch_up import _forget
from tests.test_phase16_onsite_presales import _presale_release, _schedule

A, B = uuid4(), uuid4()


def _line(order: UUID | None, net: int = 3000, share: int = 2100) -> IncomeLineFact:
    return IncomeLineFact(uuid4(), order, net, share)


def _reasons(side: dict) -> dict[str, int]:
    return {r["reason"]: r["amount_minor"] for r in side["reasons"]}


def test_the_same_numbers_agree() -> None:
    one, two = _line(A), _line(B, 1000, 0)
    out = compare([one, two], {A: LedgerOrderFact(3000, 0), B: LedgerOrderFact(1000, 0)}, {one.item_id: 2100}, {one.item_id: A})
    assert out["money"]["verdict"] == out["shares"]["verdict"] == "AGREES"
    assert out["money"]["income_minor"] == out["money"]["ledger_minor"] == 4000
    assert compare([], {}, {}, {})["money"]["verdict"] == "AGREES"


def test_known_reasons_explain_the_whole_difference() -> None:
    lines = [_line(A), _line(None, 500, 350), _line(B, 2000, 1200)]
    out = compare(lines, {B: LedgerOrderFact(2000, 2000)}, {}, {})
    assert out["money"]["verdict"] == out["shares"]["verdict"] == "EXPLAINED"
    assert _reasons(out["money"]) == {"NOT_RECORDED": 3000, "NOT_CLAIMED": 500}
    assert _reasons(out["shares"]) == {"NOT_RECORDED": 2100, "NOT_CLAIMED": 350, "NOT_OUT": 1200}
    for side in out.values():
        assert side["difference_minor"] == sum(r["amount_minor"] for r in side["reasons"])


def test_a_gift_refund_may_round_but_nothing_else_may() -> None:
    gift = [_line(A, 1000, 0), _line(A, 1000, 0), _line(A, 1001, 0)]
    assert _reasons(compare(gift, {A: LedgerOrderFact(3000, 0)}, {}, {})["money"]) == {"ROUNDING": 1}
    single = compare([_line(A, 3001, 0)], {A: LedgerOrderFact(3000, 0)}, {}, {})["money"]
    assert single["verdict"] == "DIFFERS" and single["orders"][0]["reason"] == "DIFFERENT"


def test_an_order_only_the_ledger_has_is_named() -> None:
    item = uuid4()
    out = compare([], {A: LedgerOrderFact(3000, 0), B: LedgerOrderFact(0, 0)}, {item: 2100}, {item: A})
    assert [(o["order_id"], o["reason"]) for o in out["money"]["orders"]] == [(A, "LEDGER_ONLY")]
    assert out["shares"]["verdict"] == "DIFFERS"


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_finance_shows_held_money_and_agrees_with_income(client: AsyncClient) -> None:
    admin, orgs = await _orgs(client)
    release_id, _track, _owner, reviewer, ops = await _presale_release(client, admin, orgs["LABEL"], "lc")
    async with get_session_factory()() as session:
        act = str((await session.execute(select(Release.primary_artist_id).where(Release.id == UUID(release_id)))).scalar_one())
    assert (await client.put(f"/api/v1/staff/royalty-rates/{act}", headers=bearer(admin), json={"share_bps": 6000})).status_code == 200
    assert (await _schedule(client, reviewer, release_id, datetime.now(timezone.utc) + timedelta(days=2))).status_code == 200
    offer_id = (await client.get(f"/api/v1/presales/releases/{release_id}")).json()["offer"]["id"]
    fan = await register_and_login(client, "lc-fan@example.com")
    await _buy(client, fan["access_token"], offer_id)  # ৳20, the act ৳12
    await settle_music_ledger({})

    url = "/api/v1/staff/finance/check"
    waiting = (await client.get(url, headers=bearer(ops))).json()
    [bdt] = waiting["by_currency"]
    assert waiting["unbalanced_journals"] == 0 and bdt["held_minor"] == 2000
    assert bdt["money"]["verdict"] == "AGREES" and bdt["money"]["income_minor"] == 2000
    assert bdt["shares"]["verdict"] == "EXPLAINED" and _reasons(bdt["shares"]) == {"NOT_OUT": 1200}
    [music] = waiting["held"]
    assert (music["subject_id"], music["act"], music["orders"], music["held_minor"]) == (release_id, "Presale lc", 1, 2000)

    # Out: nothing is held, and both sides say the same.
    assert (await _review(client, reviewer, release_id, "release")).status_code == 200
    await settle_music_ledger({})
    done = (await client.get(url, headers=bearer(ops))).json()
    [bdt] = done["by_currency"]
    assert done["held"] == [] and bdt["money"]["verdict"] == bdt["shares"]["verdict"] == "AGREES"
    assert bdt["shares"]["ledger_minor"] == 1200

    # A sale the ledger doesn't have is said to be missing, not wrong.
    await _forget()
    [bdt] = (await client.get(url, headers=bearer(ops))).json()["by_currency"]
    assert bdt["money"]["verdict"] == "EXPLAINED" and _reasons(bdt["money"]) == {"NOT_RECORDED": 2000}

    assert (await client.get(url, headers=bearer(fan["access_token"]))).status_code in (404, 409)
