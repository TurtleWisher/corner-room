"""Corner Room's income: how and what it earns from every source (owner, 2026-12-06, D-INCOME-01).

Pure rules, no database. One `IncomeLine` per sale line (a song, a release, a pre-order, a fan
gift, a ticket, or a payment made by hand before launch). The service builds the lines from orders
and the royalty rates; everything here only adds them up.

What counts (owner, 2026-12-06):
- Music: Corner Room keeps what the fan paid, minus refunds, minus the act's share at the rate
  set on the Royalties page (D-ROYALTY-RATE-01/02). A sale with no rate yet keeps nothing known:
  it is counted apart as "No rate yet", never guessed.
- Tickets: sales and refunds in full, but Corner Room's share is not decided yet, so ticket money
  never adds to what Corner Room keeps.
- Paid before launch (the imported pre-sale list): its own source, from each record's amount and
  paid date; a record already claimed into an order is counted once, through that order.

Money is integer minor units per currency; currencies are never added together. Milestone steps
are marks on a timeline (৳1,000 to ৳1 crore, 1 to 10,000 sales), not business rules.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo

DHAKA = ZoneInfo("Asia/Dhaka")

PIPELINES = ("SONGS", "RELEASES", "PREORDERS", "FAN_GIFTS", "PRE_LAUNCH", "TICKETS")
# Owner, 2026-12-06: Corner Room's share of ticket money is not decided yet (Q-P5-*, no ticket fee).
UNDECIDED = frozenset({"TICKETS"})

# Timeline marks for money reached (BDT minor units): ৳1,000, ৳10,000, ৳50,000, ৳1 lakh,
# ৳5 lakh, ৳10 lakh, ৳50 lakh, ৳1 crore.
MONEY_STEPS_MINOR = (
    100_000,
    1_000_000,
    5_000_000,
    10_000_000,
    50_000_000,
    100_000_000,
    500_000_000,
    1_000_000_000,
)
MONEY_STEPS_CURRENCY = "BDT"
COUNT_STEPS = (10, 50, 100, 500, 1_000, 5_000, 10_000)
DAYS = 90
TOP_MUSIC = 40


@dataclass(frozen=True, slots=True)
class IncomeLine:
    key: str
    pipeline: str
    at: datetime
    currency_code: str
    paid_minor: int
    refunded_minor: int
    # The act's share after any collectible cost; None when no rate covers the sale, or for tickets.
    artists_minor: int | None
    cost_minor: int
    act_id: UUID | None
    subject_type: str  # TRACK, RELEASE or EVENT
    subject_id: UUID | None
    title: str | None
    order_id: UUID | None
    method: str | None
    collectible: bool = False

    @property
    def net_minor(self) -> int:
        return self.paid_minor - self.refunded_minor

    @property
    def state(self) -> str:
        """KEPT when Corner Room's part is known, NO_RATE (music without a rate), NOT_DECIDED (tickets)."""
        if self.pipeline in UNDECIDED:
            return "NOT_DECIDED"
        if self.artists_minor is None:
            return "NO_RATE"
        return "KEPT"

    @property
    def kept_minor(self) -> int | None:
        if self.state != "KEPT":
            return None
        return self.net_minor - (self.artists_minor or 0)


def dhaka_day(at: datetime) -> date:
    return at.astimezone(DHAKA).date()


def share_bps(part: int, whole: int) -> int:
    """part of whole in basis points, rounded down; 0 when there is no whole."""
    if whole <= 0 or part <= 0:
        return 0
    return min(10_000, part * 10_000 // whole)


def empty_bucket() -> dict[str, int]:
    return {
        "sales": 0,
        "paid_minor": 0,
        "refunded_minor": 0,
        "net_minor": 0,
        "artists_minor": 0,
        "cost_minor": 0,
        "kept_minor": 0,
        "no_rate_sales": 0,
        "no_rate_net_minor": 0,
        "undecided_net_minor": 0,
    }


def add_line(bucket: dict[str, int], line: IncomeLine) -> None:
    bucket["sales"] += 1
    bucket["paid_minor"] += line.paid_minor
    bucket["refunded_minor"] += line.refunded_minor
    bucket["net_minor"] += line.net_minor
    state = line.state
    if state == "NOT_DECIDED":
        bucket["undecided_net_minor"] += line.net_minor
    elif state == "NO_RATE":
        bucket["no_rate_sales"] += 1
        bucket["no_rate_net_minor"] += line.net_minor
    else:
        bucket["artists_minor"] += line.artists_minor or 0
        bucket["cost_minor"] += line.cost_minor
        bucket["kept_minor"] += line.kept_minor or 0


def bucket_of(lines: list[IncomeLine]) -> dict[str, int]:
    out = empty_bucket()
    for line in lines:
        add_line(out, line)
    return out


def _by(lines: list[IncomeLine], key) -> dict[Any, list[IncomeLine]]:
    out: dict[Any, list[IncomeLine]] = defaultdict(list)
    for line in lines:
        out[key(line)].append(line)
    return out


def _milestone(kind: str, line: IncomeLine, **extra: Any) -> dict[str, Any]:
    return {
        "kind": kind,
        "at": line.at,
        "pipeline": line.pipeline,
        "title": line.title,
        "act_id": line.act_id,
        "subject_type": line.subject_type,
        "subject_id": line.subject_id,
        **extra,
    }


def milestones(lines: list[IncomeLine]) -> list[dict[str, Any]]:
    """Firsts and marks reached, oldest first, for one currency's lines."""
    ordered = sorted(lines, key=lambda x: (x.at, x.key))
    out: list[dict[str, Any]] = []
    seen_pipelines: set[str] = set()
    seen_acts: set[UUID] = set()
    net = 0
    kept = 0
    steps = MONEY_STEPS_MINOR if ordered and ordered[0].currency_code == MONEY_STEPS_CURRENCY else ()
    net_step = 0
    kept_step = 0
    for n, line in enumerate(ordered, start=1):
        if n == 1:
            out.append(_milestone("FIRST_SALE", line, amount_minor=line.paid_minor))
        if line.pipeline not in seen_pipelines:
            seen_pipelines.add(line.pipeline)
            out.append(_milestone("FIRST_IN", line, amount_minor=line.paid_minor))
        if line.act_id is not None and line.act_id not in seen_acts:
            seen_acts.add(line.act_id)
            out.append(_milestone("FIRST_FOR_ACT", line, amount_minor=line.paid_minor))
        if n in COUNT_STEPS:
            out.append(_milestone("SALES", line, count=n))
        net += line.net_minor
        while net_step < len(steps) and net >= steps[net_step]:
            out.append(_milestone("PAID_REACHED", line, amount_minor=steps[net_step]))
            net_step += 1
        if line.kept_minor is not None:
            kept += line.kept_minor
            while kept_step < len(steps) and kept >= steps[kept_step]:
                out.append(_milestone("KEPT_REACHED", line, amount_minor=steps[kept_step]))
                kept_step += 1
    return out


def records(lines: list[IncomeLine]) -> dict[str, Any]:
    """The best day, the best month and the biggest single order, by what fans paid after refunds."""
    if not lines:
        return {"best_day": None, "best_month": None, "biggest_order": None}
    days = {d: bucket_of(group) for d, group in _by(lines, lambda x: dhaka_day(x.at)).items()}
    best_day = max(days.items(), key=lambda kv: (kv[1]["net_minor"], kv[0]))
    months = {m: bucket_of(group) for m, group in _by(lines, lambda x: dhaka_day(x.at).strftime("%Y-%m")).items()}
    best_month = max(months.items(), key=lambda kv: (kv[1]["net_minor"], kv[0]))
    orders = _by(lines, lambda x: x.order_id or x.key)
    biggest_key, biggest = max(orders.items(), key=lambda kv: (sum(x.paid_minor for x in kv[1]), max(x.at for x in kv[1])))
    first = min(biggest, key=lambda x: x.at)
    return {
        "best_day": {"day": best_day[0].isoformat(), **best_day[1]},
        "best_month": {"month": best_month[0], **best_month[1]},
        "biggest_order": {
            "at": first.at,
            "paid_minor": sum(x.paid_minor for x in biggest),
            "lines": len(biggest),
            "pipeline": first.pipeline,
            "title": first.title if len(biggest) == 1 else None,
            "order_ref": str(biggest_key)[:8],
        },
    }


def summarise(lines: list[IncomeLine], *, today: date) -> dict[str, Any]:
    """Every view of one currency's lines: totals, sources, months, days, acts, music, events,
    payment methods, milestones and records."""
    totals = bucket_of(lines)
    net_all = totals["net_minor"]
    pipelines = []
    by_pipe = _by(lines, lambda x: x.pipeline)
    for key in PIPELINES:
        b = bucket_of(by_pipe.get(key, []))
        if not b["sales"]:
            continue
        first = min(by_pipe[key], key=lambda x: x.at).at
        last = max(by_pipe[key], key=lambda x: x.at).at
        pipelines.append(
            {
                "key": key,
                **b,
                "share_bps": share_bps(b["net_minor"], net_all),
                "decided": key not in UNDECIDED,
                "first_at": first,
                "last_at": last,
            }
        )

    months = []
    for month, group in sorted(_by(lines, lambda x: dhaka_day(x.at).strftime("%Y-%m")).items()):
        b = bucket_of(group)
        months.append(
            {
                "month": month,
                **b,
                "by_pipeline": {k: bucket_of(g)["net_minor"] for k, g in _by(group, lambda x: x.pipeline).items()},
            }
        )

    since = today - timedelta(days=DAYS - 1)
    days = []
    for day, group in sorted(_by([x for x in lines if dhaka_day(x.at) >= since], lambda x: dhaka_day(x.at)).items()):
        b = bucket_of(group)
        days.append({"day": day.isoformat(), "sales": b["sales"], "net_minor": b["net_minor"], "kept_minor": b["kept_minor"]})

    acts = [
        {"act_id": act_id, **bucket_of(group)}
        for act_id, group in _by([x for x in lines if x.act_id is not None], lambda x: x.act_id).items()
    ]
    acts.sort(key=lambda a: (-a["net_minor"], str(a["act_id"])))
    for a in acts:
        a["share_bps"] = share_bps(a["net_minor"], net_all)

    music_groups = _by(
        [x for x in lines if x.subject_type in ("TRACK", "RELEASE") and x.subject_id is not None],
        lambda x: (x.subject_type, x.subject_id),
    )
    music = []
    for (kind, sid), group in music_groups.items():
        music.append({"subject_type": kind, "subject_id": sid, "title": group[0].title, "act_id": group[0].act_id, **bucket_of(group)})
    music.sort(key=lambda m: (-m["net_minor"], str(m["subject_id"])))

    events = []
    for eid, group in _by([x for x in lines if x.subject_type == "EVENT"], lambda x: x.subject_id).items():
        events.append({"event_id": eid, "title": group[0].title, **bucket_of(group)})
    events.sort(key=lambda e: (-e["net_minor"], str(e["event_id"])))

    methods = []
    for method, group in _by(lines, lambda x: x.method or ("PRE_LAUNCH" if x.pipeline == "PRE_LAUNCH" else "NOT_RECORDED")).items():
        b = bucket_of(group)
        methods.append({"method": method, "sales": b["sales"], "net_minor": b["net_minor"], "share_bps": share_bps(b["net_minor"], net_all)})
    methods.sort(key=lambda m: (-m["net_minor"], m["method"]))

    return {
        "totals": {
            **totals,
            "acts": len(acts),
            "music": len(music),
            "first_at": min((x.at for x in lines), default=None),
            "last_at": max((x.at for x in lines), default=None),
        },
        "pipelines": pipelines,
        "months": months,
        "days": days,
        "acts": acts,
        "music": music[:TOP_MUSIC],
        "events": events,
        "methods": methods,
        "milestones": milestones(lines),
        "records": records(lines),
    }


def line_out(line: IncomeLine) -> dict[str, Any]:
    return {
        "key": line.key,
        "pipeline": line.pipeline,
        "at": line.at,
        "currency_code": line.currency_code,
        "paid_minor": line.paid_minor,
        "refunded_minor": line.refunded_minor,
        "net_minor": line.net_minor,
        "artists_minor": line.artists_minor,
        "cost_minor": line.cost_minor,
        "kept_minor": line.kept_minor,
        "state": line.state,
        "act_id": line.act_id,
        "subject_type": line.subject_type,
        "subject_id": line.subject_id,
        "title": line.title,
        "order_ref": str(line.order_id)[:8] if line.order_id else None,
        "method": line.method,
        "collectible": line.collectible,
    }
