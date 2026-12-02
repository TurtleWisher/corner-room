"""One song's or release's audience, for staff (owner, 2026-11-29, D-AUDIENCE-01).

Staff pick a song or a release (Chaya Pore, Arek Fagun, Meghe Dhaka...) and see everyone who has
touched it, ranked by what they choose: counted listens, listening time, money spent on it, gifts
given of it, or touchpoints (how many different ways they engaged: listened, own it, bought it,
gave it, liked it, saved it, put it in a playlist, follow the act). Plus the music's own numbers
and its listens and purchases per day.

Every number is counted and added up here; the page only sorts and filters them. "Touchpoints" is a
plain count of kinds, with no weights (no invented formula). Nothing about previews (counted
without names, D-TEASER-*), email link presses (D-MAIL-02) or pre-sale page visits (D-PRESALE-04)
can be tied to a person, so none of it is here. Staff test buys are left out (D-TEST-BUY-01).

Same access as Customers and users (platform admins, or finance staff in the platform workspace;
others 404), and every view is audited (the music and the count, never the people).
"""

from __future__ import annotations

from collections import defaultdict
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from cornerroom.infra.errors import NotFoundError
from cornerroom.kernel.auth_context import AuthContext
from cornerroom.modules.commerce.application.customers import CustomerService, user_pictures
from cornerroom.modules.commerce.application.sales import SOLD_ORDER_STATUSES
from cornerroom.modules.commerce.domain.models import Order, OrderItem, PresaleClaim, Product
from cornerroom.modules.identity.domain.models import CustomerProfile, User

MAX_PEOPLE = 5000  # a technical ceiling for one screen, not a business rule
DAYS = 90  # how far back the per-day chart goes
UNFINISHED_STATUSES = ("PENDING_PAYMENT", "CANCELLED")
# The kinds of engagement a person can have with one piece of music, in the order they're shown.
TOUCHPOINTS = ("LISTENED", "OWNS", "BOUGHT", "GAVE_GIFT", "LIKED", "SAVED", "IN_PLAYLIST", "FOLLOWS_ACT")


def touchpoints_of(row: dict[str, Any]) -> list[str]:
    """The kinds of engagement one person has with the music (a plain list, no weights)."""
    found = {
        "LISTENED": row["listens"] > 0,
        "OWNS": row["owns"],
        "BOUGHT": row["bought_for_self"],
        "GAVE_GIFT": row["gifts_given"] > 0,
        "LIKED": row["liked"],
        "SAVED": row["saved"],
        "IN_PLAYLIST": row["playlists"] > 0,
        "FOLLOWS_ACT": row["follows_act"],
    }
    return [t for t in TOUCHPOINTS if found[t]]


def how_owned(*, presale: bool, music_gift: bool, credit: bool, gift_received: bool, staff: bool) -> str:
    """How a person came to own the music, the most specific first."""
    if gift_received:
        return "GIFT"
    if music_gift:
        return "MUSIC_GIFT"
    if presale:
        return "PRESALE"
    if credit:
        return "CREDIT"
    if staff:
        return "STAFF"
    return "BOUGHT"


def _naive(at: datetime | None) -> datetime:
    return at.replace(tzinfo=None) if at else datetime.min


class MusicAudienceService:
    def __init__(self, session: AsyncSession) -> None:
        self.session = session
        self.customers = CustomerService(session)

    async def _music(self, kind: str, music_id: UUID) -> tuple[dict[str, Any], set[UUID], set[UUID], UUID | None]:
        """The music, the songs whose listens count, the subjects whose orders and ownership count,
        and its act. A song counts with the releases it is on (buying the album buys the song); a
        release counts with its songs (buying them one by one)."""
        from cornerroom.modules.music.domain.models import Release, ReleaseTrack, Track

        if kind == "track":
            track = await self.session.get(Track, music_id)
            if track is None or track.deleted_at is not None:
                raise NotFoundError("Not found")
            releases = set(
                (
                    await self.session.execute(
                        select(ReleaseTrack.release_id)
                        .join(Release, Release.id == ReleaseTrack.release_id)
                        .where(ReleaseTrack.track_id == track.id, Release.deleted_at.is_(None))
                    )
                ).scalars()
            )
            act = track.primary_artist_id or track.primary_band_id
            info = {"kind": "track", "id": track.id, "title": track.title, "songs": 1, "release_ids": sorted(releases, key=str)}
            return info, {track.id}, {track.id} | releases, act
        if kind == "release":
            release = await self.session.get(Release, music_id)
            if release is None or release.deleted_at is not None:
                raise NotFoundError("Not found")
            tracks = set(
                (await self.session.execute(select(ReleaseTrack.track_id).where(ReleaseTrack.release_id == release.id))).scalars()
            )
            act = release.primary_artist_id or release.primary_band_id
            info = {"kind": "release", "id": release.id, "title": release.title, "songs": len(tracks), "release_ids": [release.id]}
            return info, tracks, {release.id} | tracks, act
        raise NotFoundError("Not found")

    async def audience(self, ctx: AuthContext, *, kind: str, music_id: UUID) -> dict[str, Any]:
        await self.customers._check_access(ctx)
        info, tracks, subjects, act_id = await self._music(kind, music_id)
        none = {UUID(int=0)}
        rows: dict[UUID, dict[str, Any]] = {}

        def person(uid: UUID) -> dict[str, Any]:
            if uid not in rows:
                rows[uid] = {
                    "user_id": uid,
                    "listens": 0,
                    "listened_ms": 0,
                    "first_listen_at": None,
                    "last_listen_at": None,
                    "owns": False,
                    "how": None,
                    "owned_since": None,
                    "paid_orders": 0,
                    # Paid for themselves (an order that isn't a gift to others).
                    "bought_for_self": False,
                    "spent": {},
                    "unfinished": 0,
                    "gifts_given": 0,
                    "gift_received": False,
                    "liked": False,
                    "saved": False,
                    "playlists": 0,
                    "follows_act": False,
                    "last_activity_at": None,
                }
            return rows[uid]

        def touched(row: dict[str, Any], at: datetime | None) -> None:
            if at is not None and _naive(at) > _naive(row["last_activity_at"]):
                row["last_activity_at"] = at

        # ---- counted listens (D-LISTEN-01) ----
        from cornerroom.modules.streaming.domain.models import LibraryItem, Listen, Playlist, PlaylistItem

        for uid, n, ms, first, last in (
            await self.session.execute(
                select(Listen.user_id, func.count(), func.sum(Listen.listened_ms), func.min(Listen.counted_at), func.max(Listen.counted_at))
                .where(Listen.track_id.in_(tracks or none))
                .group_by(Listen.user_id)
            )
        ).all():
            row = person(uid)
            row.update(listens=int(n), listened_ms=int(ms or 0), first_listen_at=first, last_listen_at=last)
            touched(row, last)

        # ---- orders: paid, unfinished, and how a paid one came ----
        products = set(
            (await self.session.execute(select(Product.id).where(Product.subject_id.in_(subjects or none)))).scalars()
        )
        item_rows = (
            await self.session.execute(
                select(OrderItem, Order)
                .join(Order, Order.id == OrderItem.order_id)
                .where(
                    or_(OrderItem.product_id.in_(products or none), OrderItem.ref_id.in_(subjects or none)),
                    Order.deleted_at.is_(None),
                    Order.is_test.is_(False),
                    Order.status.in_((*SOLD_ORDER_STATUSES, *UNFINISHED_STATUSES)),
                )
            )
        ).all()
        from cornerroom.modules.commerce.domain.fan_gifts import FanGift, FanGiftRecipient

        gift_orders = {
            g.order_id: g
            for g in (
                await self.session.execute(select(FanGift).where(FanGift.order_id.in_({o.id for _i, o in item_rows} or none)))
            ).scalars()
        }
        paid_orders: dict[UUID, set[UUID]] = defaultdict(set)
        unfinished_orders: dict[UUID, set[UUID]] = defaultdict(set)
        order_how: dict[UUID, dict[str, bool]] = defaultdict(lambda: {"presale": False, "music_gift": False, "credit": False})
        daily_buys: dict[date, set[UUID]] = defaultdict(set)
        since = datetime.now(UTC) - timedelta(days=DAYS)
        for item, order in item_rows:
            row = person(order.user_id)
            if order.status in SOLD_ORDER_STATUSES:
                if order.id not in paid_orders[order.user_id]:
                    paid_orders[order.user_id].add(order.id)
                    if order.created_at and _naive(order.created_at) >= _naive(since):
                        # The Dhaka calendar day (D-TIME-01), like counted listens.
                        daily_buys[(order.created_at + timedelta(hours=6)).date()].add(order.id)
                row["spent"][item.currency_code] = row["spent"].get(item.currency_code, 0) + item.amount_minor
                flags = order_how[order.user_id]
                flags["presale"] |= order.is_presale
                flags["music_gift"] |= order.music_gift_id is not None
                flags["credit"] |= order.paid_with_credit_minor > 0
                touched(row, order.updated_at or order.created_at)
            else:
                unfinished_orders[order.user_id].add(order.id)
                touched(row, order.created_at)
            gift = gift_orders.get(order.id)
            if gift is not None and order.status in SOLD_ORDER_STATUSES:
                row["gifts_given"] += 1  # one order line per person given to
            elif gift is None and order.status in SOLD_ORDER_STATUSES:
                row["bought_for_self"] = True
        for uid, ids in paid_orders.items():
            rows[uid]["paid_orders"] = len(ids)
        for uid, ids in unfinished_orders.items():
            rows[uid]["unfinished"] = len(ids)
        # Paying for a gift isn't a sale to the giver themselves; their spend still counts.
        received = set(
            (
                await self.session.execute(
                    select(FanGiftRecipient.user_id)
                    .join(FanGift, FanGift.id == FanGiftRecipient.gift_id)
                    .where(FanGift.order_id.in_(set(gift_orders) or none), FanGiftRecipient.status == "GIVEN", FanGiftRecipient.user_id.is_not(None))
                )
            ).scalars()
        )

        # ---- ownership (entitlements), and how it came ----
        from cornerroom.modules.entitlements.domain.models import Entitlement

        track_scope = set(tracks) if kind == "track" else set()
        release_scope = set(info["release_ids"])
        for ent in (
            await self.session.execute(
                select(Entitlement).where(
                    Entitlement.status == "ACTIVE",
                    Entitlement.deleted_at.is_(None),
                    or_(
                        (Entitlement.scope == "TRACK") & Entitlement.ref_id.in_(track_scope or none),
                        (Entitlement.scope == "RELEASE") & Entitlement.ref_id.in_(release_scope or none),
                    ),
                )
            )
        ).scalars():
            row = person(ent.user_id)
            if not row["owns"] or _naive(ent.created_at) < _naive(row["owned_since"]):
                row["owned_since"] = ent.created_at
            row["owns"] = True
            flags = order_how.get(ent.user_id, {"presale": False, "music_gift": False, "credit": False})
            row["how"] = how_owned(
                presale=flags["presale"],
                music_gift=flags["music_gift"],
                credit=flags["credit"],
                gift_received=ent.user_id in received,
                staff=ent.source_type == "STAFF_GRANT",
            )
            row["gift_received"] = ent.user_id in received
            touched(row, ent.created_at)
        # Pre-sale sheet buyers who signed up (claimed into an order above) are already counted.
        claims = (
            await self.session.execute(
                select(PresaleClaim.claimed_user_id).where(
                    PresaleClaim.product_id.in_(products or none),
                    PresaleClaim.claimed_user_id.is_not(None),
                    PresaleClaim.status != "CANCELLED",
                )
            )
        ).scalars().all()
        for uid in claims:
            row = person(uid)
            if row["owns"]:
                row["how"] = "PRESALE"

        # ---- likes, saves, playlists, follows ----
        library_ids = set(tracks) | release_scope
        for uid, item_kind, at in (
            await self.session.execute(
                select(LibraryItem.user_id, LibraryItem.kind, LibraryItem.created_at).where(
                    LibraryItem.item_id.in_(library_ids or none), LibraryItem.kind.in_(("LIKE", "SAVE"))
                )
            )
        ).all():
            row = person(uid)
            row["liked" if item_kind == "LIKE" else "saved"] = True
            touched(row, at)
        for uid, n, at in (
            await self.session.execute(
                select(Playlist.owner_user_id, func.count(func.distinct(Playlist.id)), func.max(PlaylistItem.created_at))
                .join(PlaylistItem, PlaylistItem.playlist_id == Playlist.id)
                .where(PlaylistItem.track_id.in_(tracks or none), Playlist.owner_user_id.is_not(None), Playlist.status != "ARCHIVED")
                .group_by(Playlist.owner_user_id)
            )
        ).all():
            row = person(uid)
            row["playlists"] = int(n)
            touched(row, at)
        act_name = None
        if act_id is not None:
            from cornerroom.modules.artists.domain.models import Artist, Band, Follow

            act_name = await self.session.scalar(select(Artist.stage_name).where(Artist.id == act_id)) or await self.session.scalar(
                select(Band.name).where(Band.id == act_id)
            )
            # Only people already in this music's audience get the "follows the act" mark: a
            # follower who never touched this music isn't part of its audience.
            for uid in (
                await self.session.execute(
                    select(Follow.user_id).where(
                        Follow.target_id == act_id,
                        Follow.status == "ACTIVE",
                        Follow.deleted_at.is_(None),
                        Follow.user_id.in_(list(rows) or [UUID(int=0)]),
                    )
                )
            ).scalars():
                rows[uid]["follows_act"] = True

        # ---- who they are ----
        users = {
            u.id: u
            for u in (
                await self.session.execute(select(User).where(User.id.in_(list(rows) or [UUID(int=0)]), User.deleted_at.is_(None)))
            ).scalars()
        }
        names = {
            p.user_id: p.display_name
            for p in (
                await self.session.execute(select(CustomerProfile).where(CustomerProfile.user_id.in_(list(users) or [UUID(int=0)])))
            ).scalars()
        }
        manages, types = await self.customers._profiles_and_types(list(users))
        pictures = await user_pictures(self.session, list(users))
        people = []
        for uid, row in rows.items():
            user = users.get(uid)
            if user is None:
                continue
            row["key"] = str(uid)
            row["name"] = names.get(uid) or next(iter(manages.get(uid, [])), None)
            row["email"] = user.email
            row["picture_url"] = pictures.get(uid)
            row["account_types"] = types.get(uid, ["fan"])
            row["touchpoints"] = touchpoints_of(row)
            people.append(row)
        # Default order: most counted listens, then most recent activity.
        people.sort(key=lambda r: (r["listens"], _naive(r["last_activity_at"])), reverse=True)

        # ---- the music's own numbers ----
        cut = (datetime.now(UTC) + timedelta(hours=6)).date() - timedelta(days=DAYS - 1)
        daily_listens = {
            d: int(n)
            for d, n in (
                await self.session.execute(
                    select(Listen.listen_day, func.count())
                    .where(Listen.track_id.in_(tracks or none), Listen.listen_day >= cut)
                    .group_by(Listen.listen_day)
                )
            ).all()
        }
        days = sorted(set(daily_listens) | {d for d in daily_buys if d >= cut})
        summary = {
            "people": len(people),
            "listeners": sum(1 for r in people if r["listens"]),
            "listens": sum(r["listens"] for r in people),
            "listened_ms": sum(r["listened_ms"] for r in people),
            "owners": sum(1 for r in people if r["owns"]),
            "buyers": sum(1 for r in people if r["bought_for_self"]),
            "gift_givers": sum(1 for r in people if r["gifts_given"]),
            "unfinished": sum(1 for r in people if r["unfinished"] and not r["paid_orders"]),
            "liked": sum(1 for r in people if r["liked"]),
            "in_playlists": sum(1 for r in people if r["playlists"]),
            "follow_act": sum(1 for r in people if r["follows_act"]),
        }
        await self.customers.audit.record_from_auth(
            ctx,
            action="music_audience.viewed",
            entity_type="Track" if kind == "track" else "Release",
            entity_id=music_id,
            new_state={"count": len(people)},
            organization_id=ctx.organization_id,
        )
        return {
            "music": {**info, "act_id": act_id, "act_name": act_name},
            "summary": summary,
            "daily": [{"day": d, "listens": daily_listens.get(d, 0), "buys": len(daily_buys.get(d, ()))} for d in days],
            "days": DAYS,
            "people": people[:MAX_PEOPLE],
            "truncated": len(people) > MAX_PEOPLE,
        }
