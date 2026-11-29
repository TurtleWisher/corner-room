"""Corner Room's own Wrap (owner, 2026-11-29, D-WRAP-02): the engine that builds it and the service
that runs it.

The engine (`WrapEngine.compute`) counts in the database, never in Python: each number is one
aggregate query over the source tables (counted listens, orders, releases, events and tickets,
gifts, accounts, follows, previews), filtered exactly as the rest of Corner Room counts them (kept
orders, never test buys, music gifts are not purchases, counted listens only). The worker runs every
query of one build inside one REPEATABLE READ, READ ONLY transaction, so all of them read the same
snapshot of the database and agree with each other even while people keep listening. The numbers
then go through `check_numbers`; a build that fails a check is never kept.

Builds run in the worker (`build_due`), never inside a web request: staff press Generate and the
page follows the build. A Wrap whose period ended builds itself; one that is featured while its
period runs is refreshed every few hours. While a build runs, the numbers people see stay the last
good ones and are swapped in one write.

Staff (platform admins only, `is_platform_staff`; anyone else 404) make, generate, feature and
remove. The public sees only the Wrap featured now.
"""

from __future__ import annotations

import hashlib
import hmac
import time
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import structlog
from sqlalchemy import and_, case, func, literal_column, select, text, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from cornerroom.infra.errors import AppError, NotFoundError
from cornerroom.kernel.auth_context import AuthContext
from cornerroom.modules.analytics.domain import platform_wraps as rules
from cornerroom.modules.analytics.domain import wraps as personal
from cornerroom.modules.analytics.domain.platform_wraps import PlatformWrap, PlatformWrapCount

log = structlog.get_logger("platform_wraps")

DHAKA_TZ = "Asia/Dhaka"
ENGINE_ACTOR = "corner-room-wrap-engine"


def _now() -> datetime:
    return datetime.now(UTC)


def _day_start(d: date) -> datetime:
    return datetime(d.year, d.month, d.day, tzinfo=personal.DHAKA).astimezone(UTC)


# --- the engine ------------------------------------------------------------------------------------


class WrapEngine:
    """Counts one period of Corner Room. Read-only: run it inside a snapshot transaction."""

    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    async def compute(self, starts_on: date, ends_on: date, top: int) -> dict[str, Any]:
        from cornerroom.modules.music.domain.models import Track
        from cornerroom.modules.streaming.domain.models import Listen

        s = self.session
        lo, hi = _day_start(starts_on), _day_start(ends_on + timedelta(days=1))
        in_period = and_(Listen.listen_day >= starts_on, Listen.listen_day <= ends_on)
        act = func.coalesce(Track.primary_artist_id, Track.primary_band_id)

        # Plays from before counting began (D-LISTEN-02), per song, when they belong to the period.
        earlier = await self._earlier_plays(starts_on, ends_on)

        ms, listeners = (
            await s.execute(
                select(func.coalesce(func.sum(Listen.listened_ms), 0), func.count(func.distinct(Listen.user_id))).where(in_period)
            )
        ).one()

        # Every song heard in the period, counted listens and earlier plays together, the way the
        # song page counts them; then the top of that list.
        n = func.count().label("n")
        per_song: dict[Any, dict[str, Any]] = {}
        for t, a, c, u, m in (
            await s.execute(
                select(Listen.track_id, act, n, func.count(func.distinct(Listen.user_id)), func.coalesce(func.sum(Listen.listened_ms), 0))
                .join(Track, Track.id == Listen.track_id)
                .where(in_period)
                .group_by(Listen.track_id, act)
            )
        ).all():
            per_song[t] = {"act": a, "counted": int(c), "listeners": int(u), "ms": int(m), "earlier": 0}
        for t, (before, a) in earlier.items():
            row = per_song.setdefault(t, {"act": a, "counted": 0, "listeners": 0, "ms": 0, "earlier": 0})
            row["earlier"] = before
        counted = sum(r["counted"] for r in per_song.values())
        earlier_total = sum(r["earlier"] for r in per_song.values())
        stats: dict[str, Any] = {
            "listens": counted + earlier_total,
            "counted_listens": counted,
            "earlier_plays": earlier_total,
            "counting_began": rules.LISTENS_COUNTED_FROM,
            "minutes": int(ms) // 60_000,
            "listeners": int(listeners),
            "songs": len(per_song),
            "acts": len({r["act"] for r in per_song.values() if r["act"] is not None}),
        }

        ranked_songs = sorted(per_song.items(), key=lambda kv: (-(kv[1]["counted"] + kv[1]["earlier"]), -kv[1]["ms"], str(kv[0])))
        stats["top_songs"] = [
            {
                "track_id": t,
                "listens": r["counted"] + r["earlier"],
                "earlier": r["earlier"],
                "listeners": r["listeners"],
                "minutes": r["ms"] // 60_000,
            }
            for t, r in ranked_songs[:top]
        ]

        per_act: dict[Any, dict[str, Any]] = {}
        for a, c, u in (
            await s.execute(
                select(act.label("act"), n, func.count(func.distinct(Listen.user_id)))
                .select_from(Listen)
                .join(Track, Track.id == Listen.track_id)
                .where(in_period, act.is_not(None))
                .group_by(literal_column("act"))
            )
        ).all():
            per_act[a] = {"listens": int(c), "listeners": int(u), "songs": 0}
        for r in per_song.values():
            if r["act"] is None:
                continue
            row = per_act.setdefault(r["act"], {"listens": 0, "listeners": 0, "songs": 0})
            row["listens"] += r["earlier"]
            row["songs"] += 1
        ranked_acts = sorted(per_act.items(), key=lambda kv: (-kv[1]["listens"], str(kv[0])))
        stats["top_acts"] = [{"act_id": a, **r} for a, r in ranked_acts[:top]]

        hour = func.extract("hour", func.timezone(DHAKA_TZ, Listen.counted_at))
        hours = [0] * 24
        for h, c in (await s.execute(select(hour, func.count()).where(in_period).group_by(hour))).all():
            hours[int(h)] = int(c)
        stats["hours"] = hours
        stats["peak_hour"] = max(range(24), key=lambda i: (hours[i], -i)) if counted else None
        stats["day_part"] = personal.day_part(hours)

        dow = func.extract("isodow", Listen.listen_day)
        weekdays = [0] * 7
        for d, c in (await s.execute(select(dow, func.count()).where(in_period).group_by(dow))).all():
            weekdays[int(d) - 1] = int(c)
        stats["weekdays"] = weekdays

        month = func.to_char(Listen.listen_day, "YYYY-MM")
        by_month = dict.fromkeys(personal.months_between(starts_on, ends_on), 0)
        for m, c in (await s.execute(select(month, func.count()).where(in_period).group_by(month))).all():
            by_month[m] = int(c)
        stats["months"] = [{"month": k, "listens": v} for k, v in by_month.items()]

        # The song of each month: the most listens that month (ties by time heard, then id).
        per = (
            select(
                month.label("month"),
                Listen.track_id.label("track_id"),
                func.count().label("c"),
                func.sum(Listen.listened_ms).label("ms"),
            )
            .where(in_period)
            .group_by(literal_column("month"), Listen.track_id)
            .subquery()
        )
        ranked = select(
            per.c.month,
            per.c.track_id,
            per.c.c,
            func.row_number().over(partition_by=per.c.month, order_by=(per.c.c.desc(), per.c.ms.desc(), per.c.track_id)).label("rn"),
        ).subquery()
        stats["song_of_month"] = [
            {"month": m, "track_id": t, "listens": int(c)}
            for m, t, c in (await s.execute(select(ranked.c.month, ranked.c.track_id, ranked.c.c).where(ranked.c.rn == 1).order_by(ranked.c.month))).all()
        ]

        busiest = (
            await s.execute(
                select(Listen.listen_day, n).where(in_period).group_by(Listen.listen_day).order_by(n.desc(), Listen.listen_day).limit(1)
            )
        ).first()
        stats["busiest_day"] = {"day": busiest[0], "listens": int(busiest[1])} if busiest else None

        # New listeners: people whose first counted listen ever falls in the period.
        first = select(Listen.user_id, func.min(Listen.listen_day).label("first")).where(Listen.listen_day <= ends_on).group_by(Listen.user_id).subquery()
        stats["new_listeners"] = int((await s.execute(select(func.count()).select_from(first).where(first.c.first >= starts_on))).scalar_one())

        # The breakout act: the most people who heard it for the first time in the period.
        first_act = (
            select(Listen.user_id, act.label("act"), func.min(Listen.listen_day).label("first"))
            .join(Track, Track.id == Listen.track_id)
            .where(Listen.listen_day <= ends_on, act.is_not(None))
            .group_by(Listen.user_id, literal_column("act"))
            .subquery()
        )
        fresh = func.count().label("fresh")
        breakout = (
            await s.execute(
                select(first_act.c.act, fresh)
                .where(first_act.c.first >= starts_on)
                .group_by(first_act.c.act)
                .order_by(fresh.desc(), first_act.c.act)
                .limit(1)
            )
        ).first()
        stats["breakout"] = {"act_id": breakout[0], "new_listeners": int(breakout[1])} if breakout else None

        stats["new_music"] = await self._new_music(lo, hi, in_period, earlier)
        stats["bought"] = await self._bought(lo, hi)
        stats["events"] = await self._events(lo, hi)
        stats["gifts"] = await self._gifts(lo, hi)
        stats["community"] = await self._community(lo, hi)
        stats["previews"] = await self._previews(lo, hi)
        await self._name_everything(stats)
        stats["period"] = {"starts_on": starts_on, "ends_on": ends_on}
        stats["engine"] = rules.ENGINE_VERSION
        return personal.jsonable(stats)

    async def _earlier_plays(self, starts_on: date, ends_on: date) -> dict[Any, tuple[int, Any]]:
        """Each song's plays from before counting began, with its act, when they belong to the period
        (`earlier_plays_in`: from the day the song first came out to the day before counting)."""
        from cornerroom.modules.music.domain.models import Release, ReleaseTrack, Track

        out_on = and_(Release.id == ReleaseTrack.release_id, Release.status == "RELEASED", Release.deleted_at.is_(None))
        rows = (
            await self.session.execute(
                select(
                    Track.id,
                    Track.listens_before_counting,
                    func.coalesce(Track.primary_artist_id, Track.primary_band_id),
                    func.min(Release.release_at),
                )
                .outerjoin(ReleaseTrack, ReleaseTrack.track_id == Track.id)
                .outerjoin(Release, out_on)
                .where(Track.listens_before_counting > 0)
                .group_by(Track.id)
            )
        ).all()
        return {
            t: (int(before), a)
            for t, before, a, first in rows
            if rules.earlier_plays_in(starts_on, ends_on, personal.dhaka_day(first) if first else None)
        }

    async def _new_music(self, lo: datetime, hi: datetime, in_period: Any, earlier: dict[Any, tuple[int, Any]]) -> dict[str, Any]:
        from cornerroom.modules.music.domain.models import Release, ReleaseTrack
        from cornerroom.modules.streaming.domain.models import Listen

        out_now = and_(Release.status == "RELEASED", Release.deleted_at.is_(None), Release.release_at >= lo, Release.release_at < hi)
        listened = func.count(Listen.id).label("listened")
        rows = (
            await self.session.execute(
                select(Release.id, Release.title, Release.primary_artist_id, Release.primary_band_id, Release.release_at, listened)
                .outerjoin(ReleaseTrack, ReleaseTrack.release_id == Release.id)
                .outerjoin(Listen, and_(Listen.track_id == ReleaseTrack.track_id, in_period))
                .where(out_now)
                .group_by(Release.id)
            )
        ).all()
        # A new release's songs may carry plays from before counting began too (D-LISTEN-02).
        extra: dict[Any, int] = {}
        if earlier and rows:
            for r, t in (
                await self.session.execute(
                    select(ReleaseTrack.release_id, ReleaseTrack.track_id).where(
                        ReleaseTrack.release_id.in_([row[0] for row in rows]), ReleaseTrack.track_id.in_(list(earlier))
                    )
                )
            ).all():
                extra[r] = extra.get(r, 0) + earlier[t][0]
        listed = sorted(
            ({"row": row, "listens": int(row[5]) + extra.get(row[0], 0)} for row in rows),
            key=lambda x: (-x["listens"], -x["row"][4].timestamp(), str(x["row"][0])),
        )
        return {
            "releases": len(rows),
            "list": [
                {"release_id": r, "title": t, "act_id": a or b, "released_on": personal.dhaka_day(at), "listens": x["listens"]}
                for x in listed[: rules.NEW_RELEASES_LISTED]
                for r, t, a, b, at, _ in [x["row"]]
            ],
        }

    async def _bought(self, lo: datetime, hi: datetime) -> dict[str, Any]:
        from cornerroom.modules.commerce.application.sales import KEPT_ORDER_STATUSES
        from cornerroom.modules.commerce.domain.models import Order, OrderItem

        kept = and_(
            Order.deleted_at.is_(None),
            Order.is_test.is_(False),
            Order.status.in_(KEPT_ORDER_STATUSES),
            # Music an act gives away arrives as a ৳0 order: a gift, not a buy.
            Order.music_gift_id.is_(None),
            Order.created_at >= lo,
            Order.created_at < hi,
        )
        music = OrderItem.item_type.in_(("TRACK", "RELEASE"))
        songs, releases, orders, buyers, preorders = (
            await self.session.execute(
                select(
                    func.count(case((OrderItem.item_type == "TRACK", 1))),
                    func.count(case((OrderItem.item_type == "RELEASE", 1))),
                    func.count(func.distinct(Order.id)),
                    func.count(func.distinct(Order.user_id)),
                    func.count(func.distinct(case((Order.is_presale.is_(True), Order.id)))),
                )
                .select_from(OrderItem)
                .join(Order, Order.id == OrderItem.order_id)
                .where(kept, music)
            )
        ).one()
        n = func.count().label("n")
        top = (
            await self.session.execute(
                select(OrderItem.item_type, OrderItem.ref_id, n)
                .join(Order, Order.id == OrderItem.order_id)
                .where(kept, music)
                .group_by(OrderItem.item_type, OrderItem.ref_id)
                .order_by(n.desc(), OrderItem.ref_id)
                .limit(1)
            )
        ).first()
        return {
            # Songs bought on their own and releases bought; together, every time music was bought.
            "songs": int(songs),
            "releases": int(releases),
            "items": int(songs) + int(releases),
            "orders": int(orders),
            "buyers": int(buyers),
            "preorders": int(preorders),
            "most_bought": {"kind": top[0], "id": top[1], "count": int(top[2])} if top else None,
        }

    async def _events(self, lo: datetime, hi: datetime) -> dict[str, Any]:
        from cornerroom.modules.events.domain.models import Event
        from cornerroom.modules.ticketing.domain.models import CheckIn, Ticket, TicketType

        held = and_(Event.deleted_at.is_(None), Event.starts_at >= lo, Event.starts_at < hi, Event.status.not_in(("DRAFT", "CANCELLED")))
        events = int((await self.session.execute(select(func.count()).select_from(Event).where(held))).scalar_one())
        tickets, checked_in = (
            await self.session.execute(
                select(func.count(func.distinct(Ticket.id)), func.count(func.distinct(CheckIn.ticket_id)))
                .select_from(Ticket)
                .join(TicketType, TicketType.id == Ticket.ticket_type_id)
                .join(Event, Event.id == TicketType.event_id)
                .outerjoin(CheckIn, and_(CheckIn.ticket_id == Ticket.id, CheckIn.status == "RECORDED"))
                .where(held, Ticket.deleted_at.is_(None), Ticket.status.in_(("PAID", "ISSUED", "CHECKED_IN")))
            )
        ).one()
        return {"events": events, "tickets": int(tickets), "checked_in": int(checked_in)}

    async def _gifts(self, lo: datetime, hi: datetime) -> dict[str, Any]:
        from cornerroom.modules.commerce.domain.fan_gifts import FanGift, FanGiftRecipient
        from cornerroom.modules.commerce.domain.music_gifts import MusicGiftRecipient

        fan = (
            await self.session.execute(
                select(func.count(FanGiftRecipient.id))
                .join(FanGift, FanGift.id == FanGiftRecipient.gift_id)
                .where(FanGift.paid_at >= lo, FanGift.paid_at < hi, FanGift.status != "CANCELLED")
            )
        ).scalar_one()
        music = (
            await self.session.execute(
                select(func.count(MusicGiftRecipient.id)).where(
                    MusicGiftRecipient.status == "GIVEN", MusicGiftRecipient.given_at >= lo, MusicGiftRecipient.given_at < hi
                )
            )
        ).scalar_one()
        return {"fan": int(fan or 0), "music": int(music or 0)}

    async def _community(self, lo: datetime, hi: datetime) -> dict[str, Any]:
        from cornerroom.modules.artists.domain.models import Follow
        from cornerroom.modules.identity.domain.models import User

        accounts = (
            await self.session.execute(
                select(func.count(User.id)).where(User.deleted_at.is_(None), User.created_at >= lo, User.created_at < hi)
            )
        ).scalar_one()
        follows = (
            await self.session.execute(
                select(func.count(Follow.id)).where(Follow.deleted_at.is_(None), Follow.created_at >= lo, Follow.created_at < hi)
            )
        ).scalar_one()
        return {"accounts": int(accounts or 0), "follows": int(follows or 0)}

    async def _previews(self, lo: datetime, hi: datetime) -> dict[str, Any]:
        from cornerroom.modules.music.domain.models import TeaserCount

        starts, completes = (
            await self.session.execute(
                select(func.coalesce(func.sum(TeaserCount.starts), 0), func.coalesce(func.sum(TeaserCount.completes), 0)).where(
                    TeaserCount.hour >= lo, TeaserCount.hour < hi
                )
            )
        ).one()
        return {"plays": int(starts), "full": int(completes)}

    async def _name_everything(self, stats: dict[str, Any]) -> None:
        """Titles, act names and picture ids, so the page needs nothing else."""
        from cornerroom.modules.artists.domain.models import Artist, Band
        from cornerroom.modules.music.domain.models import Release, Track

        none = {UUID(int=0)}
        track_ids = {x["track_id"] for x in stats["top_songs"]} | {x["track_id"] for x in stats["song_of_month"]}
        most = stats["bought"]["most_bought"]
        if most and most["kind"] == "TRACK":
            track_ids.add(most["id"])
        tracks = {t.id: t for t in (await self.session.execute(select(Track).where(Track.id.in_(track_ids or none)))).scalars()}
        most_release = await self.session.get(Release, most["id"]) if most and most["kind"] == "RELEASE" else None
        act_ids = {a["act_id"] for a in stats["top_acts"]} | {r["act_id"] for r in stats["new_music"]["list"] if r["act_id"]}
        if stats["breakout"]:
            act_ids.add(stats["breakout"]["act_id"])
        act_ids |= {t.primary_artist_id or t.primary_band_id for t in tracks.values() if t.primary_artist_id or t.primary_band_id}
        if most_release is not None and (most_release.primary_artist_id or most_release.primary_band_id):
            act_ids.add(most_release.primary_artist_id or most_release.primary_band_id)
        acts: dict[UUID, dict[str, Any]] = {}
        for a in (await self.session.execute(select(Artist).where(Artist.id.in_(act_ids or none)))).scalars():
            acts[a.id] = {"name": a.stage_name, "kind": a.kind, "picture": a.portrait_asset_id}
        for b in (await self.session.execute(select(Band).where(Band.id.in_(act_ids or none)))).scalars():
            acts.setdefault(b.id, {"name": b.name, "kind": "BAND", "picture": b.portrait_asset_id})

        def song(tid: UUID) -> dict[str, Any]:
            t = tracks.get(tid)
            a = (t.primary_artist_id or t.primary_band_id) if t else None
            return {"title": t.title if t else None, "act_id": a, "act": acts.get(a, {}).get("name") if a else None}

        def act_view(aid: UUID) -> dict[str, Any]:
            a = acts.get(aid, {})
            return {"name": a.get("name"), "kind": a.get("kind"), "picture": a.get("picture")}

        stats["top_songs"] = [{**x, **song(x["track_id"])} for x in stats["top_songs"]]
        stats["song_of_month"] = [{**x, **song(x["track_id"])} for x in stats["song_of_month"]]
        stats["top_acts"] = [{**a, **act_view(a["act_id"])} for a in stats["top_acts"]]
        if stats["breakout"]:
            stats["breakout"] = {**stats["breakout"], **act_view(stats["breakout"]["act_id"])}
        stats["new_music"]["list"] = [{**r, "act": acts.get(r["act_id"], {}).get("name") if r["act_id"] else None} for r in stats["new_music"]["list"]]
        if most:
            if most["kind"] == "TRACK":
                most.update(song(most["id"]))
            else:
                a = (most_release.primary_artist_id or most_release.primary_band_id) if most_release else None
                most.update({"title": most_release.title if most_release else None, "act_id": a, "act": acts.get(a, {}).get("name") if a else None})


# --- the service -----------------------------------------------------------------------------------


class PlatformWrapService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session

    # access

    async def _check_staff(self, ctx: AuthContext) -> None:
        from cornerroom.modules.streaming.application.stream_access import StreamAccess

        if not await StreamAccess(self.session).is_platform_staff(ctx.user_id):
            raise NotFoundError("Not found")

    async def is_staff(self, ctx: AuthContext | None) -> bool:
        if ctx is None:
            return False
        try:
            await self._check_staff(ctx)
        except NotFoundError:
            return False
        return True

    async def _wrap(self, wrap_id: UUID, *, lock: bool = False) -> PlatformWrap:
        stmt = select(PlatformWrap).where(PlatformWrap.id == wrap_id, PlatformWrap.deleted_at.is_(None))
        if lock:
            stmt = stmt.with_for_update()
        w = (await self.session.execute(stmt)).scalars().first()
        if w is None:
            raise NotFoundError("Not found")
        return w

    # views

    def public_view(self, w: PlatformWrap) -> dict[str, Any]:
        settings = rules.merged_settings(w.settings)
        stats = w.stats or {}
        period = stats.get("period") or {"starts_on": w.starts_on.isoformat(), "ends_on": w.ends_on.isoformat()}
        return {
            "id": w.id,
            "name": w.name,
            "starts_on": period["starts_on"],
            "ends_on": period["ends_on"],
            "year": int(str(period["ends_on"])[:4]),
            "tagline": settings["tagline"],
            "intro": settings["intro"],
            "outro": settings["outro"],
            "look": settings["look"],
            "dither": settings["dither"],
            "slide_seconds": settings["slide_seconds"],
            "built_at": w.built_at,
            "complete": w.complete,
            "cards": rules.cards_for(settings, stats) if w.stats else [],
            "stats": stats,
        }

    def staff_view(self, w: PlatformWrap, *, now: datetime | None = None) -> dict[str, Any]:
        now = now or _now()
        today = personal.dhaka_day(now)
        return {
            "id": w.id,
            "name": w.name,
            "starts_on": w.starts_on,
            "ends_on": w.ends_on,
            "version": w.version,
            "settings": rules.merged_settings(w.settings),
            "built": w.stats is not None,
            "built_period": (w.stats or {}).get("period"),
            "built_at": w.built_at,
            "build_ms": w.build_ms,
            "complete": w.complete,
            "checks": w.checks or [],
            "checks_passed": rules.checks_passed(w.checks),
            "build_state": w.build_state,
            "build_asked_at": w.build_asked_at,
            "build_error": w.build_error,
            "auto_build": w.auto_build,
            "auto_feature": w.auto_feature,
            "featured": w.featured,
            "featured_at": w.featured_at,
            "feature_until": w.feature_until,
            "shown": rules.is_shown(w, now),
            "period_over": rules.period_over(w.ends_on, today),
            "can_build": rules.can_build(w.starts_on, today),
            "headline": self._headline(w.stats),
            "updated_at": w.updated_at,
        }

    @staticmethod
    def _headline(stats: dict[str, Any] | None) -> dict[str, Any] | None:
        if not stats:
            return None
        top = (stats.get("top_songs") or [None])[0]
        return {
            "listens": stats.get("listens", 0),
            "minutes": stats.get("minutes", 0),
            "listeners": stats.get("listeners", 0),
            "top_song": top and {"title": top.get("title"), "act": top.get("act")},
        }

    # public

    async def featured(self) -> PlatformWrap | None:
        now = _now()
        w = (
            await self.session.execute(select(PlatformWrap).where(PlatformWrap.featured.is_(True), PlatformWrap.deleted_at.is_(None)))
        ).scalars().first()
        return w if w is not None and rules.is_shown(w, now) else None

    async def read(self, ctx: AuthContext | None, wrap_id: UUID, *, preview: bool = False) -> dict[str, Any]:
        """The featured Wrap for anyone; any built one for platform staff (`preview`)."""
        w = await self._wrap(wrap_id)
        staff_preview = False
        if preview or not rules.is_shown(w, _now()):
            if not await self.is_staff(ctx):
                raise NotFoundError("Not found")
            staff_preview = True
        if w.stats is None:
            raise AppError("NOT_BUILT", "This Wrap hasn't been generated yet", 409)
        return {**self.public_view(w), "preview": staff_preview}

    async def count(self, wrap_id: UUID, kind: str, *, address: str | None) -> None:
        """Opens, finishes and link shares of the featured Wrap: running totals, never who. One
        address counts at most a few times an hour (a hashed key in Redis that expires); without
        Redis the count is dropped rather than guessed."""
        if kind not in rules.COUNT_KINDS:
            return
        w = await self.featured()
        if w is None or w.id != wrap_id or not await self._within_limit(address, wrap_id, kind):
            return
        await self.session.execute(
            insert(PlatformWrapCount)
            .values(wrap_id=wrap_id, day=personal.dhaka_day(_now()), kind=kind, count=1)
            .on_conflict_do_update(constraint="uq_platform_wrap_counts_wrap_day_kind", set_={"count": PlatformWrapCount.count + 1})
        )

    async def _within_limit(self, address: str | None, wrap_id: UUID, kind: str) -> bool:
        from cornerroom.infra.redis import get_redis, namespaced_key
        from cornerroom.infra.settings import get_settings

        settings = get_settings()
        cap = settings.presale_count_max_per_hour
        if cap <= 0:
            return True
        token = hmac.new((settings.jwt_secret or "cornerroom").encode(), (address or "unknown").encode(), hashlib.sha256).hexdigest()[:24]
        key = namespaced_key("cr-wrap", "count", token, str(wrap_id), kind, _now().strftime("%Y%m%d%H"), settings=settings)
        try:
            client = get_redis()
            seen = await client.incr(key)
            if seen == 1:
                await client.expire(key, 3600)
        except Exception:
            log.warning("platform_wrap_count_limiter_unavailable")
            return False
        return seen <= cap

    # staff

    async def staff_list(self, ctx: AuthContext) -> list[dict[str, Any]]:
        await self._check_staff(ctx)
        wraps = (
            await self.session.execute(
                select(PlatformWrap).where(PlatformWrap.deleted_at.is_(None)).order_by(PlatformWrap.ends_on.desc(), PlatformWrap.created_at.desc())
            )
        ).scalars().all()
        totals = await self._totals([w.id for w in wraps])
        now = _now()
        return [{**self.staff_view(w, now=now), "numbers": totals.get(w.id, self._empty())} for w in wraps]

    async def staff_get(self, ctx: AuthContext, wrap_id: UUID) -> dict[str, Any]:
        await self._check_staff(ctx)
        w = await self._wrap(wrap_id)
        return {**self.staff_view(w), "numbers": (await self._totals([w.id])).get(w.id, self._empty()), "stats": w.stats}

    async def create(
        self, ctx: AuthContext, *, name: str, starts_on: date, ends_on: date, auto_build: bool = True, auto_feature: bool = False, generate: bool = True
    ) -> PlatformWrap:
        await self._check_staff(ctx)
        clean = personal.clean_words(name, personal.NAME_MAX, "The name", allow_empty=False)
        personal.check_period(starts_on, ends_on)
        settings = rules.clean_settings({**rules.DEFAULT_SETTINGS, "tagline": rules.default_tagline(starts_on, ends_on)})
        w = PlatformWrap(
            name=clean,
            starts_on=starts_on,
            ends_on=ends_on,
            settings=settings,
            auto_build=auto_build,
            auto_feature=auto_feature,
            build_state=rules.IDLE,
            created_by=ctx.user_id,
            updated_by=ctx.user_id,
        )
        self.session.add(w)
        await self.session.flush()
        today = personal.dhaka_day(_now())
        if generate and rules.can_build(starts_on, today):
            self._queue(w)
        await self._audit(ctx, "corner_room_wrap.created", w, new_state={"name": clean, "starts_on": str(starts_on), "ends_on": str(ends_on)})
        return w

    def _queue(self, w: PlatformWrap) -> None:
        w.build_state = rules.QUEUED
        w.build_asked_at = _now()
        w.build_attempts = 0
        w.build_error = None

    async def update(
        self,
        ctx: AuthContext,
        wrap_id: UUID,
        *,
        version: int,
        name: str | None = None,
        starts_on: date | None = None,
        ends_on: date | None = None,
        settings: dict[str, Any] | None = None,
        auto_build: bool | None = None,
        auto_feature: bool | None = None,
    ) -> PlatformWrap:
        await self._check_staff(ctx)
        w = await self._wrap(wrap_id, lock=True)
        if version != w.version:
            raise AppError("STALE_VERSION", "Someone else changed this Wrap. Reload to see their changes", 409)
        before = {"name": w.name, "starts_on": str(w.starts_on), "ends_on": str(w.ends_on), "settings": w.settings}
        if name is not None:
            w.name = personal.clean_words(name, personal.NAME_MAX, "The name", allow_empty=False) or w.name
        if starts_on is not None or ends_on is not None:
            new_start, new_end = starts_on or w.starts_on, ends_on or w.ends_on
            personal.check_period(new_start, new_end)
            if (new_start, new_end) != (w.starts_on, w.ends_on):
                w.starts_on, w.ends_on = new_start, new_end
                # The kept numbers are another period's until the engine builds this one; they keep
                # showing (with their own dates) so a featured Wrap never goes blank.
                w.complete = False
                if rules.can_build(new_start, personal.dhaka_day(_now())) and w.build_state not in (rules.QUEUED, rules.BUILDING):
                    self._queue(w)
        rebuild_for_top = False
        if settings is not None:
            clean = rules.clean_settings(settings)
            rebuild_for_top = clean["top_count"] != rules.merged_settings(w.settings)["top_count"]
            w.settings = clean
        if rebuild_for_top and w.stats is not None and w.build_state not in (rules.QUEUED, rules.BUILDING):
            self._queue(w)
        if auto_build is not None:
            w.auto_build = auto_build
        if auto_feature is not None:
            w.auto_feature = auto_feature
        w.version += 1
        w.updated_by = ctx.user_id
        w.updated_at = _now()
        await self.session.flush()
        await self._audit(
            ctx,
            "corner_room_wrap.updated",
            w,
            previous_state=before,
            new_state={"name": w.name, "starts_on": str(w.starts_on), "ends_on": str(w.ends_on), "settings": w.settings},
        )
        return w

    async def generate(self, ctx: AuthContext, wrap_id: UUID) -> PlatformWrap:
        """Ask the engine for fresh numbers. The current ones stay until the new ones are ready."""
        await self._check_staff(ctx)
        w = await self._wrap(wrap_id, lock=True)
        rules.check_ask_build(w, personal.dhaka_day(_now()))
        self._queue(w)
        w.version += 1
        await self.session.flush()
        await self._audit(ctx, "corner_room_wrap.generate_asked", w)
        return w

    async def feature(self, ctx: AuthContext, wrap_id: UUID, *, until: datetime | None) -> PlatformWrap:
        """Feature this Wrap on Corner Room (one at a time: any other one stops being featured)."""
        await self._check_staff(ctx)
        w = await self._wrap(wrap_id, lock=True)
        now = _now()
        rules.check_feature(w, until, now)
        replaced = await self._feature(w, until, now)
        w.version += 1
        w.updated_by = ctx.user_id
        await self.session.flush()
        await self._audit(
            ctx, "corner_room_wrap.featured", w, new_state={"feature_until": until.isoformat() if until else None}, metadata={"replaced": replaced}
        )
        return w

    async def _feature(self, w: PlatformWrap, until: datetime | None, now: datetime) -> list[str]:
        others = (
            await self.session.execute(
                update(PlatformWrap)
                .where(PlatformWrap.featured.is_(True), PlatformWrap.id != w.id)
                .values(featured=False, version=PlatformWrap.version + 1)
                .returning(PlatformWrap.id)
            )
        ).scalars().all()
        await self.session.flush()
        if not w.featured:
            w.featured_at = now
        w.featured = True
        w.feature_until = until
        return [str(i) for i in others]

    async def unfeature(self, ctx: AuthContext, wrap_id: UUID) -> PlatformWrap:
        await self._check_staff(ctx)
        w = await self._wrap(wrap_id, lock=True)
        if not w.featured:
            raise AppError("NOT_FEATURED", "This Wrap isn't featured", 409)
        w.featured = False
        w.featured_at = None
        w.feature_until = None
        w.version += 1
        w.updated_by = ctx.user_id
        await self.session.flush()
        await self._audit(ctx, "corner_room_wrap.unfeatured", w)
        return w

    async def remove(self, ctx: AuthContext, wrap_id: UUID) -> None:
        await self._check_staff(ctx)
        w = await self._wrap(wrap_id, lock=True)
        w.deleted_at = _now()
        w.featured = False
        w.build_state = rules.IDLE
        await self.session.flush()
        await self._audit(ctx, "corner_room_wrap.deleted", w)

    @staticmethod
    def _empty() -> dict[str, int]:
        return {k.lower(): 0 for k in rules.COUNT_KINDS}

    async def _totals(self, ids: list[UUID]) -> dict[UUID, dict[str, int]]:
        out: dict[UUID, dict[str, int]] = {}
        if not ids:
            return out
        for wid, kind, n in (
            await self.session.execute(
                select(PlatformWrapCount.wrap_id, PlatformWrapCount.kind, func.sum(PlatformWrapCount.count))
                .where(PlatformWrapCount.wrap_id.in_(ids))
                .group_by(PlatformWrapCount.wrap_id, PlatformWrapCount.kind)
            )
        ).all():
            out.setdefault(wid, self._empty())[kind.lower()] = int(n or 0)
        return out

    async def _audit(
        self,
        ctx: AuthContext | None,
        action: str,
        w: PlatformWrap,
        *,
        previous_state: dict[str, Any] | None = None,
        new_state: dict[str, Any] | None = None,
        metadata: dict[str, Any] | None = None,
    ) -> None:
        from cornerroom.modules.audit.application.service import AuditService

        audit = AuditService(self.session)
        if ctx is None:
            await audit.record(
                action=action, entity_type="PlatformWrap", entity_id=w.id, actor_id=ENGINE_ACTOR, actor_type="system",
                previous_state=previous_state, new_state=new_state, metadata=metadata,
            )
        else:
            await audit.record_from_auth(
                ctx, action=action, entity_type="PlatformWrap", entity_id=w.id,
                previous_state=previous_state, new_state=new_state, metadata=metadata,
            )

    # the engine's runs (worker)

    async def queue_due(self) -> int:
        """Wraps that should build by themselves now: periods that ended, featured ones to refresh,
        numbers from an older engine, and builds the worker dropped. Returns how many were queued."""
        now = _now()
        today = personal.dhaka_day(now)
        wraps = (
            await self.session.execute(
                select(PlatformWrap)
                .where(PlatformWrap.deleted_at.is_(None), PlatformWrap.build_state.in_((rules.IDLE, rules.BUILDING)))
                .with_for_update(skip_locked=True)
            )
        ).scalars().all()
        queued = 0
        for w in wraps:
            if rules.build_is_stale(w, now):
                if w.build_attempts >= rules.MAX_BUILD_ATTEMPTS:
                    w.build_state, w.build_error = rules.FAILED, "STOPPED"
                else:
                    w.build_state = rules.QUEUED
                    queued += 1
            elif rules.wants_auto_build(w, today) or rules.wants_refresh(w, now, today) or rules.wants_new_engine(w):
                self._queue(w)
                queued += 1
        await self.session.flush()
        return queued

    async def claim(self) -> UUID | None:
        """Take the oldest queued build (one worker at a time per Wrap)."""
        w = (
            await self.session.execute(
                select(PlatformWrap)
                .where(PlatformWrap.deleted_at.is_(None), PlatformWrap.build_state == rules.QUEUED)
                .order_by(PlatformWrap.build_asked_at.nulls_first(), PlatformWrap.created_at)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
        ).scalars().first()
        if w is None:
            return None
        w.build_state = rules.BUILDING
        w.build_started_at = _now()
        w.build_attempts += 1
        await self.session.flush()
        return w.id

    async def period_of(self, wrap_id: UUID) -> tuple[date, date, int, bool]:
        w = await self._wrap(wrap_id)
        today = personal.dhaka_day(_now())
        return w.starts_on, w.ends_on, rules.merged_settings(w.settings)["top_count"], rules.period_over(w.ends_on, today)

    async def keep(self, wrap_id: UUID, stats: dict[str, Any], *, build_ms: int, complete: bool, built_for: tuple[date, date]) -> bool:
        """Save a finished build. Refused (FAILED) when a check fails or the period changed while it
        ran (then it queues again). Features it by itself when asked to and it is final."""
        w = await self._wrap(wrap_id, lock=True)
        if (w.starts_on, w.ends_on) != built_for:
            self._queue(w)
            await self.session.flush()
            return False
        checks = rules.check_numbers(stats)
        if not rules.checks_passed(checks):
            w.build_state, w.build_error, w.checks = rules.FAILED, "CHECKS_FAILED", checks
            await self.session.flush()
            await self._audit(None, "corner_room_wrap.build_failed", w, metadata={"error": "CHECKS_FAILED", "checks": checks})
            return False
        w.stats, w.checks = stats, checks
        w.built_at, w.build_ms, w.complete = _now(), build_ms, complete
        w.build_state, w.build_error = rules.IDLE, None
        w.version += 1
        meta: dict[str, Any] = {"build_ms": build_ms, "complete": complete, "listens": stats.get("listens")}
        if w.auto_feature and complete and not w.featured:
            meta["featured_by_itself"] = True
            meta["replaced"] = await self._feature(w, w.feature_until, _now())
        await self.session.flush()
        await self._audit(None, "corner_room_wrap.built", w, metadata=meta)
        return True

    async def fail(self, wrap_id: UUID, code: str) -> None:
        w = await self._wrap(wrap_id, lock=True)
        if w.build_attempts >= rules.MAX_BUILD_ATTEMPTS:
            w.build_state, w.build_error = rules.FAILED, code[:64]
        else:
            w.build_state, w.build_error = rules.QUEUED, code[:64]
        await self.session.flush()


async def build_due(factory: Any) -> int:
    """One worker run: queue what is due, then build queued Wraps one by one. Each build reads
    everything inside one REPEATABLE READ, READ ONLY transaction, then a short write keeps it."""
    async with factory() as session:
        await PlatformWrapService(session).queue_due()
        await session.commit()
    built = 0
    for _ in range(5):
        async with factory() as session:
            wrap_id = await PlatformWrapService(session).claim()
            await session.commit()
        if wrap_id is None:
            break
        async with factory() as session:
            starts_on, ends_on, top, complete = await PlatformWrapService(session).period_of(wrap_id)
            await session.commit()
        started = time.monotonic()
        try:
            async with factory() as session:
                await session.connection(execution_options={"isolation_level": "REPEATABLE READ"})
                await session.execute(text("SET TRANSACTION READ ONLY"))
                stats = await WrapEngine(session).compute(starts_on, ends_on, top)
                await session.rollback()
        except Exception as exc:  # noqa: BLE001 - recorded on the Wrap and retried
            log.exception("corner_room_wrap_build_failed", wrap_id=str(wrap_id))
            async with factory() as session:
                await PlatformWrapService(session).fail(wrap_id, type(exc).__name__.upper())
                await session.commit()
            continue
        ms = int((time.monotonic() - started) * 1000)
        async with factory() as session:
            kept = await PlatformWrapService(session).keep(wrap_id, stats, build_ms=ms, complete=complete, built_for=(starts_on, ends_on))
            await session.commit()
        if kept:
            built += 1
            log.info("corner_room_wrap_built", wrap_id=str(wrap_id), build_ms=ms, listens=stats.get("listens"), operation="analytics.corner_room_wrap")
    return built
