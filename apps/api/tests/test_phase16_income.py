"""Corner Room's income and the Finance desk read (owner, 2026-12-06, D-INCOME-01)."""

from __future__ import annotations

import pytest
from httpx import AsyncClient

from tests.auth_helpers import bearer, register_and_login
from tests.test_audio_phase5_intake import _orgs, _staff_with
from tests.test_audio_phase7_release_commerce import _buy, _released


@pytest.mark.postgres
@pytest.mark.asyncio
async def test_income_counts_each_sale_with_the_act_share_and_the_finance_desk_reads_the_ledger(
    client: AsyncClient,
) -> None:
    admin, orgs = await _orgs(client)
    label = orgs["LABEL"]
    release_id, _track, owner, artist_id = await _released(client, admin, label, "inc-owner@example.com", "Income Act")
    ops = await _staff_with(client, admin, "inc-ops@example.com", "finance_manager", label)
    queue = (await client.get("/api/v1/offer-proposals", headers=bearer(ops))).json()
    pid = next(p["id"] for p in queue if p["release_id"] == release_id)
    assert (await client.post(f"/api/v1/offer-proposals/{pid}/decision", headers=bearer(ops), json={"decision": "accept"})).status_code == 200
    offer_id = next(o["id"] for o in (await client.get("/api/v1/offers")).json()["items"] if o.get("subject_id") == release_id)

    empty = await client.get("/api/v1/staff/income", headers=bearer(ops))
    assert empty.status_code == 200, empty.text

    fan = await register_and_login(client, "inc-fan1@example.com")
    await _buy(client, fan["access_token"], offer_id)  # ৳30, before any rate
    rate = await client.put(f"/api/v1/staff/royalty-rates/{artist_id}", headers=bearer(admin), json={"share_bps": 7000})
    assert rate.status_code == 200, rate.text
    fan2 = await register_and_login(client, "inc-fan2@example.com")
    await _buy(client, fan2["access_token"], offer_id)  # ৳30 at 70 %

    res = await client.get("/api/v1/staff/income", headers=bearer(ops))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["main_currency"] == "BDT" and body["tickets_share"] == "NOT_DECIDED"
    bdt = body["by_currency"]["BDT"]
    totals = bdt["totals"]
    # Two ৳30 sales: one at 70 % (the act ৳21, Corner Room ৳9), one with no rate yet.
    assert (totals["sales"], totals["net_minor"]) == (2, 6000)
    assert (totals["artists_minor"], totals["kept_minor"]) == (2100, 900)
    assert (totals["no_rate_sales"], totals["no_rate_net_minor"]) == (1, 3000)
    [pipe] = bdt["pipelines"]
    assert pipe["key"] == "RELEASES" and pipe["share_bps"] == 10000 and pipe["decided"] is True
    assert bdt["acts"][0]["act_id"] == artist_id and body["acts"][artist_id]["name"] == "Income Act"
    assert bdt["music"][0]["subject_id"] == release_id and bdt["music"][0]["sales"] == 2
    kinds = {m["kind"] for m in bdt["milestones"]}
    assert {"FIRST_SALE", "FIRST_IN", "FIRST_FOR_ACT"} <= kinds
    assert bdt["records"]["best_day"]["net_minor"] == 6000
    assert [line["state"] for line in body["recent"]] == ["KEPT", "NO_RATE"]
    assert body["recent"][0]["kept_minor"] == 900 and body["total_lines"] == 2
    # No buyer is named anywhere on the page.
    assert "inc-fan1@example.com" not in res.text and "inc-fan2@example.com" not in res.text

    # Who may see it: finance readers only; everyone else gets 404.
    assert (await client.get("/api/v1/staff/income", headers=bearer(fan["access_token"]))).status_code == 404
    assert (await client.get("/api/v1/staff/income", headers=bearer(owner["access_token"]))).status_code == 404

    desk = await client.get("/api/v1/staff/finance/desk", headers=bearer(ops))
    assert desk.status_code == 200, desk.text
    d = desk.json()
    assert "1000" in {a["code"] for a in d["accounts"]}
    assert set(d["config"]) >= {"payout_minimum_threshold_minor", "payout_schedule"}
    assert d["ledger_gap"]["music_sales"] == 2
    assert 0 <= d["ledger_gap"]["recorded"] <= 2
    for journal in d["journals"]:
        debit = sum(x["amount_minor"] for x in journal["lines"] if x["direction"] == "DEBIT")
        credit = sum(x["amount_minor"] for x in journal["lines"] if x["direction"] == "CREDIT")
        assert debit == credit == journal["amount_minor"]
    assert (await client.get("/api/v1/staff/finance/desk", headers=bearer(fan["access_token"]))).status_code in {404, 409}
