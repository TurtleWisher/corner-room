"""One song's or release's audience for staff (owner, 2026-11-29, D-AUDIENCE-01): everyone who
touched it, with listens, ownership, purchases, unfinished checkouts and touchpoints, counted on the
server; the music's listens and purchases per day."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from httpx import AsyncClient

from cornerroom.modules.commerce.application.music_audience import how_owned, touchpoints_of
from tests.auth_helpers import admin_token, bearer, register_and_login
from tests.test_audio_phase5_intake import _orgs, _staff_with
from tests.test_audio_phase7_release_commerce import _buy, _released
from tests.test_phase16_wrap import _listen


def _row(**patch) -> dict:
    base = {
        "listens": 0, "owns": False, "bought_for_self": False, "gifts_given": 0, "liked": False,
        "saved": False, "playlists": 0, "follows_act": False,
    }
    return {**base, **patch}


def test_touchpoints_are_a_plain_list_of_kinds() -> None:
    assert touchpoints_of(_row()) == []
    assert touchpoints_of(_row(listens=3, owns=True, bought_for_self=True, liked=True)) == ["LISTENED", "OWNS", "BOUGHT", "LIKED"]
    assert touchpoints_of(_row(gifts_given=2, playlists=1, follows_act=True)) == ["GAVE_GIFT", "IN_PLAYLIST", "FOLLOWS_ACT"]


def test_how_someone_came_to_own_it() -> None:
    flags = {"presale": False, "music_gift": False, "credit": False, "gift_received": False, "staff": False}
    assert how_owned(**flags) == "BOUGHT"
    assert how_owned(**{**flags, "presale": True}) == "PRESALE"
    assert how_owned(**{**flags, "credit": True}) == "CREDIT"
    assert how_owned(**{**flags, "music_gift": True, "presale": True}) == "MUSIC_GIFT"
    assert how_owned(**{**flags, "gift_received": True, "presale": True}) == "GIFT"
    assert how_owned(**{**flags, "staff": True}) == "STAFF"


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_staff_see_one_songs_audience_ranked(client: AsyncClient) -> None:
    admin, orgs = await _orgs(client)
    label = orgs["LABEL"]
    release_id, track_id, _owner, _artist = await _released(client, admin, label, "au-owner@example.com", "Audience Act")
    ops = await _staff_with(client, admin, "au-ops@example.com", "finance_manager", label)
    proposal = next(p for p in (await client.get("/api/v1/offer-proposals", headers=bearer(ops))).json() if p["release_id"] == release_id)
    await client.post(f"/api/v1/offer-proposals/{proposal['id']}/decision", headers=bearer(ops), json={"decision": "accept"})
    offer = next(o for o in (await client.get("/api/v1/offers")).json()["items"] if o.get("subject_id") == release_id)

    # A buyer who listens a lot, and someone who opened the payment page and stopped there.
    buyer = await register_and_login(client, "au-buyer@example.com")
    await _buy(client, buyer["access_token"], offer["id"])
    now = datetime.now(UTC)
    for days in (0, 1, 1):
        await _listen(buyer["user"]["id"], track_id, now - timedelta(days=days, minutes=5))
    browser = await register_and_login(client, "au-browser@example.com")
    started = await client.post(
        "/api/v1/orders", headers={**bearer(browser["access_token"]), "Idempotency-Key": f"k-{uuid4()}"},
        json={"offer_id": offer["id"], "delivery_address_confirmed": True},
    )
    assert started.status_code == 201, started.text

    admin_t = await admin_token(client)
    # The song counts the release it is on: buying the single owns the song.
    res = await client.get(f"/api/v1/staff/audience/track/{track_id}", headers=bearer(admin_t))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["music"]["kind"] == "track" and body["music"]["act_name"] == "Audience Act"
    people = {p["email"]: p for p in body["people"]}
    top = body["people"][0]
    assert top["email"] == "au-buyer@example.com" and top["listens"] == 3
    assert top["owns"] is True and top["how"] == "BOUGHT" and top["bought_for_self"] is True
    assert top["spent"] == {offer["currency_code"]: offer["amount_minor"]}
    assert top["touchpoints"][:3] == ["LISTENED", "OWNS", "BOUGHT"]
    waiting = people["au-browser@example.com"]
    assert waiting["owns"] is False and waiting["unfinished"] == 1 and waiting["touchpoints"] == []
    summary = body["summary"]
    assert summary["listeners"] == 1 and summary["listens"] == 3 and summary["owners"] == 1
    assert summary["buyers"] == 1 and summary["unfinished"] == 1
    assert sum(d["listens"] for d in body["daily"]) == 3 and sum(d["buys"] for d in body["daily"]) == 1

    # The release reads the same people; others can't see any of it; unknown music is 404.
    release = (await client.get(f"/api/v1/staff/audience/release/{release_id}", headers=bearer(admin_t))).json()
    assert {p["email"] for p in release["people"]} >= {"au-buyer@example.com", "au-browser@example.com"}
    assert (await client.get(f"/api/v1/staff/audience/track/{track_id}", headers=bearer(buyer["access_token"]))).status_code == 404
    assert (await client.get(f"/api/v1/staff/audience/track/{uuid4()}", headers=bearer(admin_t))).status_code == 404
    assert (await client.get(f"/api/v1/staff/audience/album/{track_id}", headers=bearer(admin_t))).status_code == 422
