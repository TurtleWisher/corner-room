"""Corner Room's own Wrap and its engine (owner, 2026-11-29, D-WRAP-02)."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace

import pytest
from httpx import AsyncClient

from cornerroom.infra.errors import AppError
from cornerroom.modules.analytics.domain import platform_wraps as rules
from tests.auth_helpers import bearer, register_and_login
from tests.test_audio_phase5_intake import _orgs, _staff_with
from tests.test_audio_phase7_release_commerce import _released
from tests.test_phase16_wrap import D, _listen

NOW = datetime(2026, 11, 29, 6, tzinfo=UTC)
TODAY = date(2026, 11, 29)


def _w(**kw) -> SimpleNamespace:
    base = dict(
        auto_build=True, auto_feature=False, deleted_at=None, ends_on=date(2026, 10, 31), starts_on=date(2026, 1, 1),
        complete=False, build_state=rules.IDLE, featured=False, built_at=None, build_started_at=None, stats=None,
        feature_until=None, checks=None, build_attempts=0,
    )
    base.update(kw)
    return SimpleNamespace(**base)


def _stats(**kw) -> dict:
    base = {
        "listens": 10, "listeners": 3, "songs": 2, "new_listeners": 1,
        "hours": [0] * 23 + [10], "weekdays": [10, 0, 0, 0, 0, 0, 0],
        "months": [{"month": "2026-01", "listens": 4}, {"month": "2026-02", "listens": 6}],
        "song_of_month": [{"month": "2026-01", "listens": 4}, {"month": "2026-02", "listens": 5}],
        "top_songs": [{"listens": 6, "listeners": 3}, {"listens": 4, "listeners": 2}],
        "top_acts": [{"listens": 10, "listeners": 3}],
        "busiest_day": {"day": "2026-02-01", "listens": 5},
        "bought": {"orders": 2, "buyers": 2}, "events": {"tickets": 3, "checked_in": 1},
        "period": {"starts_on": "2026-01-01", "ends_on": "2026-02-28"},
    }
    base.update(kw)
    return base


def test_the_engine_refuses_numbers_that_dont_add_up() -> None:
    assert rules.checks_passed(rules.check_numbers(_stats()))
    broken = rules.check_numbers(_stats(hours=[0] * 23 + [9]))
    assert not rules.checks_passed(broken)
    assert [c["key"] for c in broken if not c["ok"]] == ["HOURS"]
    out_of_order = rules.check_numbers(_stats(top_songs=[{"listens": 4, "listeners": 2}, {"listens": 6, "listeners": 3}]))
    assert [c["key"] for c in out_of_order if not c["ok"]] == ["TOP_SONGS"]
    assert not rules.checks_passed(rules.check_numbers(_stats(new_listeners=4)))
    assert not rules.checks_passed(rules.check_numbers(_stats(events={"tickets": 1, "checked_in": 2})))
    assert not rules.checks_passed([])


def test_when_the_engine_builds_by_itself() -> None:
    # The period ended and the numbers aren't final: build once.
    assert rules.wants_auto_build(_w(), TODAY)
    assert not rules.wants_auto_build(_w(complete=True), TODAY)
    assert not rules.wants_auto_build(_w(auto_build=False), TODAY)
    assert not rules.wants_auto_build(_w(ends_on=TODAY), TODAY)
    assert not rules.wants_auto_build(_w(build_state=rules.QUEUED), TODAY)
    # Featured while the period runs: refreshed every few hours.
    running = dict(ends_on=date(2026, 12, 31), featured=True)
    assert rules.wants_refresh(_w(**running, built_at=NOW - timedelta(hours=rules.REFRESH_HOURS)), NOW, TODAY)
    assert not rules.wants_refresh(_w(**running, built_at=NOW - timedelta(hours=1)), NOW, TODAY)
    assert not rules.wants_refresh(_w(featured=True, built_at=NOW - timedelta(days=9)), NOW, TODAY)
    # A build the worker dropped is taken again.
    assert rules.build_is_stale(_w(build_state=rules.BUILDING, build_started_at=NOW - timedelta(minutes=rules.STALE_BUILD_MINUTES)), NOW)
    assert not rules.build_is_stale(_w(build_state=rules.BUILDING, build_started_at=NOW - timedelta(minutes=1)), NOW)


def test_asking_featuring_and_showing() -> None:
    with pytest.raises(AppError) as busy:
        rules.check_ask_build(_w(build_state=rules.BUILDING), TODAY)
    assert busy.value.code == "ALREADY_BUILDING"
    with pytest.raises(AppError) as early:
        rules.check_ask_build(_w(starts_on=TODAY + timedelta(days=1), ends_on=TODAY + timedelta(days=9)), TODAY)
    assert early.value.code == "NOT_STARTED"
    with pytest.raises(AppError) as unbuilt:
        rules.check_feature(_w(), None, NOW)
    assert unbuilt.value.code == "NOT_BUILT"
    good = rules.check_numbers(_stats())
    with pytest.raises(AppError):
        rules.check_feature(_w(stats=_stats(), checks=good), NOW - timedelta(hours=1), NOW)
    rules.check_feature(_w(stats=_stats(), checks=good), None, NOW)
    assert rules.is_shown(_w(featured=True, stats=_stats()), NOW)
    assert not rules.is_shown(_w(featured=True, stats=_stats(), feature_until=NOW), NOW)
    assert not rules.is_shown(_w(featured=True, stats=None), NOW)


def test_settings_and_cards() -> None:
    s = rules.clean_settings({**rules.DEFAULT_SETTINGS, "top_count": 5})
    assert s["top_count"] == 5 and [c["key"] for c in s["cards"]] == list(rules.CARD_KEYS)
    with pytest.raises(AppError):
        rules.clean_settings({**rules.DEFAULT_SETTINGS, "top_count": 50})
    keys = [c["key"] for c in rules.cards_for(s, _stats(top_acts=[], new_music={"releases": 0}, gifts={}, community={}))]
    assert keys[0] == "INTRO" and keys[-1] == "SUMMARY"
    assert "TOP_ACTS" not in keys and "NEW_MUSIC" not in keys and "TOP_SONGS" in keys
    assert rules.default_tagline(date(2026, 1, 1), date(2026, 12, 31)) == "Corner Room's 2026 in music"


# --- with the database ------------------------------------------------------------------------------


async def _run_engine() -> int:
    from cornerroom.infra.db import get_session_factory
    from cornerroom.modules.analytics.application.platform_wraps import build_due

    return await build_due(get_session_factory())


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_admins_generate_feature_and_replace_corner_room_wraps(client: AsyncClient) -> None:
    admin, orgs = await _orgs(client)
    label = orgs["LABEL"]
    _rid, track_a, _o, _a = await _released(client, admin, label, "crw-a@example.com", "Engine Act")
    _rid2, track_b, _o2, _a2 = await _released(client, admin, label, "crw-b@example.com", "Second Act")
    label_staff = await _staff_with(client, admin, "crw-staff@example.com", "content_manager", label)
    fans = [await register_and_login(client, f"crw-fan{i}@example.com") for i in range(3)]
    now = datetime.now(UTC)
    today = now.astimezone(D).date()
    start = today - timedelta(days=20)
    # Three people: two heard A, one heard B; one listen is before the period.
    for days_ago in (5, 4, 3):
        await _listen(fans[0]["user"]["id"], track_a, now - timedelta(days=days_ago))
    await _listen(fans[1]["user"]["id"], track_a, now - timedelta(days=2))
    await _listen(fans[2]["user"]["id"], track_b, now - timedelta(days=1))
    await _listen(fans[2]["user"]["id"], track_b, now - timedelta(days=40))

    # Only platform admins.
    for token in (fans[0]["access_token"], label_staff):
        assert (await client.get("/api/v1/staff/corner-room-wraps", headers=bearer(token))).status_code == 404
    assert (await client.get("/api/v1/corner-room-wrap")).json() == {"item": None}

    made = await client.post(
        "/api/v1/staff/corner-room-wraps", headers=bearer(admin),
        json={"name": "Corner Room 2026", "starts_on": str(start), "ends_on": str(today)},
    )
    assert made.status_code == 201, made.text
    wid = made.json()["id"]
    assert made.json()["build_state"] == "QUEUED" and made.json()["built"] is False
    # Nothing to feature or show before the engine has built it.
    feat = await client.post(f"/api/v1/staff/corner-room-wraps/{wid}/feature", headers=bearer(admin), json={})
    assert feat.status_code == 409 and feat.json()["code"] == "NOT_BUILT"
    assert (await client.post(f"/api/v1/staff/corner-room-wraps/{wid}/generate", headers=bearer(admin))).json()["code"] == "ALREADY_BUILDING"

    assert await _run_engine() >= 1
    built = (await client.get(f"/api/v1/staff/corner-room-wraps/{wid}", headers=bearer(admin))).json()
    assert built["build_state"] == "IDLE" and built["checks_passed"] is True, built["checks"]
    assert built["complete"] is False  # the period runs to today
    s = built["stats"]
    assert s["listens"] == 5 and s["listeners"] == 3 and s["songs"] == 2 and s["acts"] == 2
    assert s["top_songs"][0]["track_id"] == track_a and s["top_songs"][0]["listens"] == 4 and s["top_songs"][0]["listeners"] == 2
    assert s["top_songs"][0]["act"] == "Engine Act"
    assert s["top_acts"][0]["name"] == "Engine Act" and s["top_acts"][0]["listeners"] == 2
    assert sum(s["hours"]) == 5 and sum(s["weekdays"]) == 5 and sum(m["listens"] for m in s["months"]) == 5
    # The third fan listened before the period too: not new. Two are.
    assert s["new_listeners"] == 2
    assert s["breakout"]["name"] == "Engine Act" and s["breakout"]["new_listeners"] == 2
    assert "amount_minor" not in str(s)

    # A fan can't see it until it is featured; staff preview it.
    assert (await client.get(f"/api/v1/corner-room-wraps/{wid}")).status_code == 404
    preview = await client.get(f"/api/v1/corner-room-wraps/{wid}?preview=true", headers=bearer(admin))
    assert preview.status_code == 200 and preview.json()["preview"] is True

    shown = await client.post(f"/api/v1/staff/corner-room-wraps/{wid}/feature", headers=bearer(admin), json={})
    assert shown.status_code == 200 and shown.json()["shown"] is True
    public = (await client.get("/api/v1/corner-room-wrap")).json()["item"]
    assert public["id"] == wid and public["stats"]["listens"] == 5
    assert public["cards"][0]["key"] == "INTRO" and public["cards"][-1]["key"] == "SUMMARY"
    assert (await client.get(f"/api/v1/corner-room-wraps/{wid}")).json()["preview"] is False

    # Generating again keeps the shown numbers until the new ones are ready, then swaps them.
    await _listen(fans[1]["user"]["id"], track_b, now - timedelta(hours=2))
    again = await client.post(f"/api/v1/staff/corner-room-wraps/{wid}/generate", headers=bearer(admin))
    assert again.status_code == 200 and again.json()["build_state"] == "QUEUED"
    assert (await client.get("/api/v1/corner-room-wrap")).json()["item"]["stats"]["listens"] == 5
    await _run_engine()
    assert (await client.get("/api/v1/corner-room-wrap")).json()["item"]["stats"]["listens"] == 6

    # Another Wrap that builds itself when its period is over, and features itself.
    old = await client.post(
        "/api/v1/staff/corner-room-wraps", headers=bearer(admin),
        json={"name": "Earlier", "starts_on": str(today - timedelta(days=60)), "ends_on": str(today - timedelta(days=30)), "generate": False, "auto_feature": True},
    )
    oid = old.json()["id"]
    assert old.json()["build_state"] == "IDLE"
    await _run_engine()
    earlier = (await client.get(f"/api/v1/staff/corner-room-wraps/{oid}", headers=bearer(admin))).json()
    assert earlier["complete"] is True and earlier["featured"] is True and earlier["stats"]["listens"] == 1
    # One featured at a time: the first one stepped down.
    first = (await client.get(f"/api/v1/staff/corner-room-wraps/{wid}", headers=bearer(admin))).json()
    assert first["featured"] is False
    assert (await client.get("/api/v1/corner-room-wrap")).json()["item"]["id"] == oid

    # Featured until a time; removing it takes it off Corner Room.
    until = (now + timedelta(days=7)).isoformat()
    timed = await client.post(f"/api/v1/staff/corner-room-wraps/{wid}/feature", headers=bearer(admin), json={"until": until})
    assert timed.status_code == 200 and timed.json()["feature_until"] is not None
    assert (await client.get("/api/v1/corner-room-wrap")).json()["item"]["id"] == wid
    for kind in ("OPENED", "FINISHED"):
        assert (await client.post(f"/api/v1/corner-room-wraps/{wid}/count", json={"kind": kind})).status_code == 204
    off = await client.post(f"/api/v1/staff/corner-room-wraps/{wid}/unfeature", headers=bearer(admin))
    assert off.status_code == 200 and off.json()["shown"] is False
    assert (await client.get("/api/v1/corner-room-wrap")).json() == {"item": None}

    # Settings are checked and versioned; a new top size asks for a rebuild.
    current = (await client.get(f"/api/v1/staff/corner-room-wraps/{wid}", headers=bearer(admin))).json()
    settings = {**current["settings"], "top_count": 3}
    saved = await client.put(f"/api/v1/staff/corner-room-wraps/{wid}", headers=bearer(admin), json={"version": current["version"], "settings": settings})
    assert saved.status_code == 200 and saved.json()["build_state"] == "QUEUED"
    stale = await client.put(f"/api/v1/staff/corner-room-wraps/{wid}", headers=bearer(admin), json={"version": current["version"], "name": "X"})
    assert stale.status_code == 409

    assert (await client.delete(f"/api/v1/staff/corner-room-wraps/{oid}", headers=bearer(admin))).status_code == 204
    assert (await client.get("/api/v1/corner-room-wrap")).json() == {"item": None}
