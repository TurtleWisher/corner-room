"""Corner Room's income rules (owner, 2026-12-06, D-INCOME-01): pure sums, no database."""

from __future__ import annotations

from datetime import date, datetime, timezone
from uuid import UUID, uuid4

from cornerroom.modules.finance.domain.income import (
    IncomeLine,
    bucket_of,
    milestones,
    records,
    share_bps,
    summarise,
)

ACT = uuid4()
SONG = uuid4()


def line(
    pipeline: str = "SONGS",
    *,
    at: datetime | None = None,
    paid: int = 10_000,
    refunded: int = 0,
    artists: int | None = 7_000,
    cost: int = 0,
    currency: str = "BDT",
    act: UUID | None = ACT,
    subject: UUID | None = SONG,
    order: UUID | None = None,
    method: str | None = "BKASH",
) -> IncomeLine:
    return IncomeLine(
        key=f"item:{uuid4()}",
        pipeline=pipeline,
        at=at or datetime(2026, 11, 2, 6, tzinfo=timezone.utc),
        currency_code=currency,
        paid_minor=paid,
        refunded_minor=refunded,
        artists_minor=None if pipeline == "TICKETS" else artists,
        cost_minor=cost,
        act_id=None if pipeline == "TICKETS" else act,
        subject_type="EVENT" if pipeline == "TICKETS" else "TRACK",
        subject_id=subject,
        title="Song",
        order_id=order or uuid4(),
        method=method,
    )


def test_music_keeps_what_is_left_after_refunds_and_the_act() -> None:
    sale = line(paid=10_000, refunded=2_000, artists=5_600)
    assert sale.state == "KEPT"
    assert sale.net_minor == 8_000
    assert sale.kept_minor == 2_400


def test_no_rate_and_tickets_never_add_to_what_corner_room_keeps() -> None:
    no_rate = line(artists=None)
    ticket = line("TICKETS", paid=50_000)
    assert no_rate.state == "NO_RATE" and no_rate.kept_minor is None
    assert ticket.state == "NOT_DECIDED" and ticket.kept_minor is None
    b = bucket_of([line(paid=10_000, artists=7_000), no_rate, ticket])
    assert b["kept_minor"] == 3_000
    assert b["no_rate_sales"] == 1 and b["no_rate_net_minor"] == 10_000
    assert b["undecided_net_minor"] == 50_000
    assert b["net_minor"] == 70_000


def test_collectible_cost_shows_but_the_kept_part_uses_the_act_share_after_it() -> None:
    sale = line(paid=10_000, artists=6_500, cost=500)
    b = bucket_of([sale])
    assert b["cost_minor"] == 500
    assert b["kept_minor"] == 3_500


def test_share_bps_rounds_down_and_handles_nothing() -> None:
    assert share_bps(1, 3) == 3333
    assert share_bps(5, 0) == 0
    assert share_bps(0, 5) == 0


def test_milestones_mark_firsts_counts_and_money_reached_in_order() -> None:
    days = [datetime(2026, 10, d, 6, tzinfo=timezone.utc) for d in range(1, 13)]
    # The act's share is ৳0 here so what Corner Room keeps reaches ৳1,000 on the 10th song too.
    lines = [line(at=days[i], paid=10_000, artists=0) for i in range(10)]
    lines.append(line("TICKETS", at=days[10], paid=95_000))
    marks = milestones(lines)
    kinds = [m["kind"] for m in marks]
    assert kinds[0] == "FIRST_SALE"
    assert marks[0]["at"] == days[0]
    assert {"FIRST_IN", "FIRST_FOR_ACT", "SALES", "PAID_REACHED", "KEPT_REACHED"} <= set(kinds)
    tenth = next(m for m in marks if m["kind"] == "SALES")
    assert tenth["count"] == 10 and tenth["at"] == days[9]
    # ৳1,000 (100,000 paisa) of fans' money is reached on the 10th song (10 x ৳100).
    first_paid = next(m for m in marks if m["kind"] == "PAID_REACHED")
    assert first_paid["amount_minor"] == 100_000 and first_paid["at"] == days[9]
    # Tickets count toward money paid but never toward what Corner Room keeps.
    assert [m["amount_minor"] for m in marks if m["kind"] == "PAID_REACHED"] == [100_000]
    kept = [m for m in marks if m["kind"] == "KEPT_REACHED"]
    assert [m["amount_minor"] for m in kept] == [100_000] and kept[0]["at"] == days[9]
    assert [m["at"] for m in marks] == sorted(m["at"] for m in marks)


def test_money_marks_are_only_for_taka() -> None:
    marks = milestones([line(paid=10_000_000, artists=0, currency="USD")])
    assert not [m for m in marks if m["kind"] in ("PAID_REACHED", "KEPT_REACHED")]


def test_records_pick_the_best_day_month_and_biggest_order() -> None:
    big = uuid4()
    lines = [
        line(at=datetime(2026, 11, 1, 6, tzinfo=timezone.utc), paid=10_000, order=big),
        line(at=datetime(2026, 11, 1, 6, tzinfo=timezone.utc), paid=20_000, order=big),
        line(at=datetime(2026, 12, 2, 6, tzinfo=timezone.utc), paid=25_000),
    ]
    r = records(lines)
    assert r["best_day"]["day"] == "2026-11-01" and r["best_day"]["net_minor"] == 30_000
    assert r["best_month"]["month"] == "2026-11"
    assert r["biggest_order"]["paid_minor"] == 30_000 and r["biggest_order"]["lines"] == 2
    assert records([])["best_day"] is None


def test_dhaka_day_decides_the_month() -> None:
    # 20:00 UTC on 30 November is 02:00 on 1 December in Dhaka.
    late = line(at=datetime(2026, 11, 30, 20, tzinfo=timezone.utc))
    out = summarise([late], today=date(2026, 12, 6))
    assert [m["month"] for m in out["months"]] == ["2026-12"]
    assert out["days"][0]["day"] == "2026-12-01"


def test_summary_has_every_view_and_sources_in_a_fixed_order() -> None:
    other_act = uuid4()
    lines = [
        line("TICKETS", paid=50_000, method=None),
        line("RELEASES", paid=30_000, artists=21_000),
        line("SONGS", paid=10_000, artists=7_000, act=other_act, subject=uuid4()),
        line("PRE_LAUNCH", paid=10_000, artists=7_000, method=None),
    ]
    out = summarise(lines, today=date(2026, 12, 6))
    assert [p["key"] for p in out["pipelines"]] == ["SONGS", "RELEASES", "PRE_LAUNCH", "TICKETS"]
    tickets = next(p for p in out["pipelines"] if p["key"] == "TICKETS")
    assert tickets["decided"] is False and tickets["share_bps"] == 5000
    assert out["totals"]["kept_minor"] == 3_000 + 9_000 + 3_000
    assert out["totals"]["acts"] == 2
    assert {m["method"] for m in out["methods"]} == {"BKASH", "NOT_RECORDED", "PRE_LAUNCH"}
    assert out["acts"][0]["act_id"] == ACT
    assert out["events"] and out["events"][0]["net_minor"] == 50_000
    assert out["records"]["best_day"] is not None
