"""Each artist's royalty settings, and what they earn on every sale (D-ROYALTY-RATE-01, -02).

Owner, 2026-11-28: an admin sets a royalty percentage for a particular artist, as agreed with that
artist, and it applies to every sale of that artist's music. Answers the same day: the percentage
is a share of **what the fan paid**; sales made before a rate existed show "No rate yet" and the
admin decides, each time they save, whether it also covers those earlier sales.

Owner, 2026-11-29 (D-ROYALTY-RATE-02): a setting is for **all** of the act's music, or for **one
release** or **one song**; a song uses its own setting, else its release's, else the act's. Each
setting may carry a **collectible cost**, set by staff: it comes off the artist's earning, only on
sales that earn the act's collectible (a gift recipient row for that order in one of the act's
campaigns), and an earning never goes below 0 (nothing carries over to other sales).

What an artist earns is worked out from the operational tables every time (orders, order lines,
refunds, gift recipients) and the setting spans (`royalties.artist_rates`), never stored twice:

    share  = (what the fan paid for the line - its share of refunds) * share_bps / 10000
    earned = max(0, share - collectible cost, when the sale earns a collectible)

rounded down to the minor unit. A sale belongs to the artist named first on the song or release
(`primary_artist_id`, else `primary_band_id`: a band's artist row has the band's id,
D-ARTIST-UNIFY-01). How credited or featured artists share stays OPEN (owner, 2026-10-17), and
nothing here posts to the ledger or pays anyone: payouts still go through statements.

Sales are what Studio Sales counts: orders that reached PAID, staff test buys excluded
(D-TEST-BUY-01). ৳0 lines (the act's own gifts, credit orders) earn nothing and are left out.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from cornerroom.infra.errors import AppError, ForbiddenError, NotFoundError
from cornerroom.infra.outbox import enqueue_outbox
from cornerroom.kernel.auth_context import AuthContext
from cornerroom.kernel.clock import Clock, SystemClock
from cornerroom.kernel.events import ARTIST_ROYALTY_RATE_ENDED, ARTIST_ROYALTY_RATE_SET, DomainEvent
from cornerroom.modules.artists.domain.models import Artist
from cornerroom.modules.audit.application.service import AuditService
from cornerroom.modules.authorization.application.service import AuthorizationService
from cornerroom.modules.commerce.application.sales import SOLD_ORDER_STATUSES
from cornerroom.modules.commerce.domain.fan_gifts import FanGift
from cornerroom.modules.commerce.domain.models import Order, OrderItem
from cornerroom.modules.finance.domain.models_payments import Payment, Refund
from cornerroom.modules.music.domain.models import Release, ReleaseTrack, Track
from cornerroom.modules.royalties.domain.artist_rates import (
    NOTE_MAX,
    Applied,
    ArtistRoyaltyRate,
    RateSpan,
    ScopeKey,
    earned_after_cost,
    line_refund,
    resolve,
    uncovered_before,
    valid_bps,
)

READ_PERMISSION = "royalty.read"
WRITE_PERMISSION = "royalty.run"
# Corner Room's default currency (CLAUDE.md: "Default currency is BDT"); a cost applies to sales in it.
COST_CURRENCY = "BDT"
COST_MAX_MINOR = 100_000_000  # ৳1,000,000: a typing guard, not a business rule


@dataclass(frozen=True, slots=True)
class SaleLine:
    item_id: UUID
    order_id: UUID
    artist_id: UUID
    item_type: str
    ref_id: UUID
    title: str | None
    paid_minor: int
    refunded_minor: int
    currency_code: str
    made_at: datetime
    how: str | None  # GIFT, CREDIT, PRESALE or None


@dataclass(frozen=True, slots=True)
class Judged:
    """One sale with the setting it uses and what it earns."""

    line: SaleLine
    applied: Applied | None
    has_collectible: bool
    earned_minor: int | None
    cost_minor: int


def scope_key(scope_type: str, scope_id: UUID | None) -> ScopeKey:
    return (scope_type, None if scope_type == "ALL" else scope_id)


def scope_ref(key: ScopeKey) -> str:
    """"ALL", "RELEASE:<id>" or "TRACK:<id>": the key the web app reads."""
    return "ALL" if key[0] == "ALL" else f"{key[0]}:{key[1]}"


def _span(row: ArtistRoyaltyRate) -> RateSpan:
    return RateSpan(row.share_bps, row.effective_from, row.effective_to, row.collectible_cost_minor, row.cost_currency)


def _by_scope(rows: list[ArtistRoyaltyRate]) -> dict[ScopeKey, list[RateSpan]]:
    out: dict[ScopeKey, list[RateSpan]] = defaultdict(list)
    for row in rows:
        out[scope_key(row.scope_type, row.scope_id)].append(_span(row))
    return out


async def _pictures(session: AsyncSession, act_ids: list[UUID]) -> dict[UUID, str]:
    """Each act's approved picture as a signed link (owner, 2026-11-29: every account and artist
    shows its picture). A storage hiccup must not hide the list, so it falls back to initials."""
    from cornerroom.modules.commerce.application.customers import act_pictures

    try:
        return await act_pictures(session, set(act_ids))
    except Exception:
        return {}


class ArtistRatesService:
    def __init__(self, session: AsyncSession, *, clock: Clock | None = None) -> None:
        self.session = session
        self.clock = clock or SystemClock()
        self.authz = AuthorizationService(session, clock=self.clock)
        self.audit = AuditService(session)

    async def _require(self, ctx: AuthContext, permission: str) -> frozenset[str]:
        keys = await self.authz.permission_keys(ctx.user_id, organization_id=ctx.organization_id)
        if permission not in keys:
            raise ForbiddenError(f"Missing permission {permission}")
        return keys

    # ----- facts -----------------------------------------------------------------------

    async def sale_lines(
        self, artist_ids: list[UUID] | None = None, *, order_ids: list[UUID] | None = None, limit: int | None = None
    ) -> list[SaleLine]:
        """Paid music sale lines (newest first), each with its artist and its share of refunds."""
        t = aliased(Track)
        r = aliased(Release)
        act = func.coalesce(t.primary_artist_id, t.primary_band_id, r.primary_artist_id, r.primary_band_id)
        title = func.coalesce(t.title, r.title)
        refunded = (
            select(Payment.order_id.label("order_id"), func.sum(Refund.amount_minor).label("refunded"))
            .join(Refund, Refund.payment_id == Payment.id)
            .where(Refund.status == "COMPLETED", Payment.order_id.is_not(None))
            .group_by(Payment.order_id)
            .subquery()
        )
        stmt = (
            select(
                OrderItem.id,
                OrderItem.order_id,
                act.label("artist_id"),
                OrderItem.item_type,
                OrderItem.ref_id,
                title.label("title"),
                OrderItem.amount_minor,
                OrderItem.currency_code,
                Order.created_at,
                Order.total_amount_minor,
                func.coalesce(refunded.c.refunded, 0).label("refunded"),
                FanGift.id.is_not(None).label("is_gift"),
                (Order.paid_with_credit_minor > 0).label("with_credit"),
                Order.is_presale,
            )
            .join(Order, Order.id == OrderItem.order_id)
            .outerjoin(t, (OrderItem.item_type == "TRACK") & (t.id == OrderItem.ref_id))
            .outerjoin(r, (OrderItem.item_type == "RELEASE") & (r.id == OrderItem.ref_id))
            .outerjoin(refunded, refunded.c.order_id == Order.id)
            .outerjoin(FanGift, FanGift.order_id == Order.id)
            .where(
                OrderItem.item_type.in_(("TRACK", "RELEASE")),
                OrderItem.amount_minor > 0,
                Order.status.in_(SOLD_ORDER_STATUSES),
                Order.deleted_at.is_(None),
                Order.is_test.is_(False),
                act.is_not(None),
            )
            .order_by(Order.created_at.desc(), OrderItem.id.desc())
        )
        if artist_ids is not None:
            if not artist_ids:
                return []
            stmt = stmt.where(act.in_(artist_ids))
        if order_ids is not None:
            if not order_ids:
                return []
            stmt = stmt.where(Order.id.in_(order_ids))
        if limit is not None:
            stmt = stmt.limit(limit)
        out: list[SaleLine] = []
        for row in (await self.session.execute(stmt)).all():
            out.append(
                SaleLine(
                    item_id=row.id,
                    order_id=row.order_id,
                    artist_id=row.artist_id,
                    item_type=row.item_type,
                    ref_id=row.ref_id,
                    title=row.title,
                    paid_minor=int(row.amount_minor),
                    refunded_minor=line_refund(int(row.refunded), int(row.amount_minor), int(row.total_amount_minor or 0)),
                    currency_code=row.currency_code,
                    made_at=row.created_at,
                    how="GIFT" if row.is_gift else "CREDIT" if row.with_credit else "PRESALE" if row.is_presale else None,
                )
            )
        return out

    async def rates_for(self, artist_ids: list[UUID]) -> dict[UUID, list[ArtistRoyaltyRate]]:
        if not artist_ids:
            return {}
        rows = (
            await self.session.execute(
                select(ArtistRoyaltyRate)
                .where(ArtistRoyaltyRate.artist_id.in_(artist_ids))
                .order_by(ArtistRoyaltyRate.effective_from.asc().nulls_first(), ArtistRoyaltyRate.created_at.asc())
            )
        ).scalars()
        out: dict[UUID, list[ArtistRoyaltyRate]] = defaultdict(list)
        for row in rows:
            out[row.artist_id].append(row)
        return out

    async def _track_releases(self, track_ids: set[UUID]) -> dict[UUID, list[UUID]]:
        """Releases each song is on, oldest first (a song on several takes the first with a setting)."""
        if not track_ids:
            return {}
        rows = (
            await self.session.execute(
                select(ReleaseTrack.track_id, ReleaseTrack.release_id)
                .join(Release, Release.id == ReleaseTrack.release_id)
                .where(ReleaseTrack.track_id.in_(list(track_ids)), Release.deleted_at.is_(None))
                .order_by(Release.created_at.asc(), Release.id.asc())
            )
        ).all()
        out: dict[UUID, list[UUID]] = defaultdict(list)
        for track_id, release_id in rows:
            if release_id not in out[track_id]:
                out[track_id].append(release_id)
        return out

    async def _collectible_orders(self, lines: list[SaleLine]) -> set[tuple[UUID, UUID]]:
        """(order, act) pairs whose buyer earns that act's collectible (a recipient row for the order)."""
        from cornerroom.modules.commerce.domain.gifts import GiftCampaign, GiftRecipient

        order_ids = list({line.order_id for line in lines})
        if not order_ids:
            return set()
        rows = (
            await self.session.execute(
                select(GiftRecipient.order_id, GiftCampaign.profile_id)
                .join(GiftCampaign, GiftCampaign.id == GiftRecipient.campaign_id)
                .where(GiftRecipient.order_id.in_(order_ids), GiftRecipient.waiting.is_(False))
            )
        ).all()
        return {(oid, pid) for oid, pid in rows if oid is not None}

    async def judge(
        self, lines: list[SaleLine], rates: dict[UUID, list[ArtistRoyaltyRate]] | None = None
    ) -> list[Judged]:
        """Each sale with the setting it uses (song, else release, else the act) and its earning."""
        if not lines:
            return []
        if rates is None:
            rates = await self.rates_for(list({line.artist_id for line in lines}))
        scopes = {aid: _by_scope(rows) for aid, rows in rates.items()}
        releases = await self._track_releases({line.ref_id for line in lines if line.item_type == "TRACK"})
        collectibles = await self._collectible_orders(lines)
        out: list[Judged] = []
        for line in lines:
            applied = resolve(
                scopes.get(line.artist_id, {}),
                item_type=line.item_type,
                ref_id=line.ref_id,
                release_ids=releases.get(line.ref_id, []),
                when=line.made_at,
            )
            has = (line.order_id, line.artist_id) in collectibles
            earned, cost = earned_after_cost(
                line.paid_minor, line.refunded_minor, applied, currency_code=line.currency_code, has_collectible=has
            )
            out.append(Judged(line, applied, has, earned, cost))
        return out

    @staticmethod
    def totals(judged: list[Judged]) -> dict[str, Any]:
        """Per currency: sales, what fans paid and kept paid, collectible costs taken, what the artist
        earned, and the sales no setting covers yet."""
        money: dict[str, dict[str, int]] = {}
        for j in judged:
            line = j.line
            bucket = money.setdefault(
                line.currency_code,
                {
                    "sales": 0,
                    "paid_minor": 0,
                    "refunded_minor": 0,
                    "earned_minor": 0,
                    "cost_minor": 0,
                    "collectible_sales": 0,
                    "no_rate_sales": 0,
                    "no_rate_paid_minor": 0,
                },
            )
            bucket["sales"] += 1
            bucket["paid_minor"] += line.paid_minor
            bucket["refunded_minor"] += line.refunded_minor
            bucket["collectible_sales"] += 1 if j.has_collectible else 0
            if j.earned_minor is None:
                bucket["no_rate_sales"] += 1
                bucket["no_rate_paid_minor"] += line.paid_minor - line.refunded_minor
            else:
                bucket["earned_minor"] += j.earned_minor
                bucket["cost_minor"] += j.cost_minor
        return {
            "by_currency": [{"currency_code": code, **vals} for code, vals in sorted(money.items())],
            "sales": sum(v["sales"] for v in money.values()),
            "no_rate_sales": sum(v["no_rate_sales"] for v in money.values()),
            "last_sale_at": judged[0].line.made_at if judged else None,
        }

    # ----- the act's music and scope names -----------------------------------------------

    async def _music(self, artist_id: UUID) -> list[dict[str, Any]]:
        """The act's releases with their songs, then songs on no release of theirs: the picker."""
        releases = list(
            (
                await self.session.execute(
                    select(Release.id, Release.title, Release.status)
                    .where(
                        func.coalesce(Release.primary_artist_id, Release.primary_band_id) == artist_id,
                        Release.deleted_at.is_(None),
                    )
                    .order_by(Release.created_at.asc())
                )
            ).all()
        )
        rel_ids = [r.id for r in releases]
        on_release: dict[UUID, list[dict[str, Any]]] = defaultdict(list)
        placed: set[UUID] = set()
        if rel_ids:
            for rid, tid, title in (
                await self.session.execute(
                    select(ReleaseTrack.release_id, Track.id, Track.title)
                    .join(Track, Track.id == ReleaseTrack.track_id)
                    .where(ReleaseTrack.release_id.in_(rel_ids), Track.deleted_at.is_(None))
                    .order_by(ReleaseTrack.release_id, ReleaseTrack.position)
                )
            ).all():
                on_release[rid].append({"id": tid, "title": title})
                placed.add(tid)
        loose = [
            {"id": tid, "title": title}
            for tid, title in (
                await self.session.execute(
                    select(Track.id, Track.title).where(
                        func.coalesce(Track.primary_artist_id, Track.primary_band_id) == artist_id,
                        Track.deleted_at.is_(None),
                    )
                )
            ).all()
            if tid not in placed
        ]
        out = [{"kind": "RELEASE", "id": r.id, "title": r.title, "status": r.status, "tracks": on_release.get(r.id, [])} for r in releases]
        if loose:
            out.append({"kind": "SONGS", "id": None, "title": "Songs on no release", "status": None, "tracks": loose})
        return out

    async def _scope_names(self, keys: set[ScopeKey]) -> dict[ScopeKey, str]:
        names: dict[ScopeKey, str] = {("ALL", None): "All music"}
        rel = [k[1] for k in keys if k[0] == "RELEASE" and k[1]]
        trk = [k[1] for k in keys if k[0] == "TRACK" and k[1]]
        if rel:
            for rid, title in (await self.session.execute(select(Release.id, Release.title).where(Release.id.in_(rel)))).all():
                names[("RELEASE", rid)] = title
        if trk:
            for tid, title in (await self.session.execute(select(Track.id, Track.title).where(Track.id.in_(trk)))).all():
                names[("TRACK", tid)] = title
        return names

    async def _belongs(self, artist_id: UUID, scope_type: str, scope_id: UUID | None) -> None:
        """A release or song setting must be for music of this act."""
        if scope_type == "ALL":
            return
        if scope_id is None:
            raise AppError("BAD_SCOPE", "Choose the release or song this rate is for.", 422)
        if scope_type == "RELEASE":
            row = await self.session.get(Release, scope_id)
            ok = row is not None and row.deleted_at is None and (row.primary_artist_id or row.primary_band_id) == artist_id
        elif scope_type == "TRACK":
            row = await self.session.get(Track, scope_id)
            ok = row is not None and row.deleted_at is None
            if ok and (row.primary_artist_id or row.primary_band_id) != artist_id:
                on = (
                    await self.session.execute(
                        select(func.count())
                        .select_from(ReleaseTrack)
                        .join(Release, Release.id == ReleaseTrack.release_id)
                        .where(
                            ReleaseTrack.track_id == scope_id,
                            func.coalesce(Release.primary_artist_id, Release.primary_band_id) == artist_id,
                        )
                    )
                ).scalar_one()
                ok = on > 0
        else:
            raise AppError("BAD_SCOPE", "Choose all music, a release or a song.", 422)
        if not ok:
            raise AppError("BAD_SCOPE", "That music isn't this artist's.", 422)

    @staticmethod
    def _current(rows: list[ArtistRoyaltyRate], key: ScopeKey = ("ALL", None)) -> ArtistRoyaltyRate | None:
        return next((r for r in rows if r.effective_to is None and scope_key(r.scope_type, r.scope_id) == key), None)

    @staticmethod
    def _no_rate_by_scope(judged: list[Judged], releases: dict[UUID, list[UUID]]) -> dict[str, int]:
        """Sales with no setting yet, counted for every scope that would cover them."""
        out: dict[str, int] = defaultdict(int)
        for j in judged:
            if j.applied is not None:
                continue
            line = j.line
            out["ALL"] += 1
            if line.item_type == "TRACK":
                out[f"TRACK:{line.ref_id}"] += 1
                for rid in releases.get(line.ref_id, []):
                    out[f"RELEASE:{rid}"] += 1
            else:
                out[f"RELEASE:{line.ref_id}"] += 1
        return dict(out)

    # ----- staff reads -------------------------------------------------------------------

    async def list_artists(self, ctx: AuthContext, *, q: str | None = None) -> dict[str, Any]:
        keys = await self._require(ctx, READ_PERMISSION)
        stmt = select(Artist).where(Artist.deleted_at.is_(None))
        if q and q.strip():
            stmt = stmt.where(Artist.stage_name.ilike(f"%{q.strip()[:80]}%"))
        artists = list((await self.session.execute(stmt.order_by(Artist.stage_name.asc()).limit(300))).scalars())
        ids = [a.id for a in artists]
        rates = await self.rates_for(ids)
        judged = await self.judge(await self.sale_lines(ids), rates)
        by_artist: dict[UUID, list[Judged]] = defaultdict(list)
        for j in judged:
            by_artist[j.line.artist_id].append(j)
        pictures = await _pictures(self.session, ids)
        items = []
        for a in artists:
            rows = rates.get(a.id, [])
            current = self._current(rows)
            sold = by_artist.get(a.id, [])
            if not sold and not rows and not (q and q.strip()) and a.status != "ACTIVE":
                continue
            items.append(
                {
                    "artist_id": a.id,
                    "name": a.stage_name,
                    "kind": a.kind,
                    "status": a.status,
                    "picture_url": pictures.get(a.id),
                    "share_bps": current.share_bps if current else None,
                    "collectible_cost_minor": current.collectible_cost_minor if current else None,
                    "rate_since": current.effective_from if current else None,
                    "rate_set_at": current.created_at if current else None,
                    "specific_settings": sum(1 for r in rows if r.effective_to is None and r.scope_type != "ALL"),
                    "has_history": bool(rows),
                    **self.totals(sold),
                }
            )
        items.sort(key=lambda i: (i["share_bps"] is not None, -(i["no_rate_sales"]), i["name"].lower()))
        return {"items": items, "can_set": WRITE_PERMISSION in keys, "cost_currency": COST_CURRENCY}

    async def _artist(self, artist_id: UUID, *, lock: bool = False) -> Artist:
        stmt = select(Artist).where(Artist.id == artist_id, Artist.deleted_at.is_(None))
        if lock:
            stmt = stmt.with_for_update()
        artist = (await self.session.execute(stmt)).scalar_one_or_none()
        if artist is None:
            raise NotFoundError("Artist not found")
        return artist

    def _setting_out(self, row: ArtistRoyaltyRate, names: dict[ScopeKey, str], people: dict[UUID, dict]) -> dict[str, Any]:
        key = scope_key(row.scope_type, row.scope_id)
        return {
            "id": row.id,
            "scope": scope_ref(key),
            "scope_type": row.scope_type,
            "scope_id": row.scope_id,
            "scope_name": names.get(key, "Music no longer listed"),
            "share_bps": row.share_bps,
            "collectible_cost_minor": row.collectible_cost_minor,
            "cost_currency": row.cost_currency,
            "effective_from": row.effective_from,
            "effective_to": row.effective_to,
            "covers_earlier": row.covers_earlier,
            "note": row.note,
            "set_at": row.created_at,
            "set_by": (people.get(row.created_by) or {}).get("name") if row.created_by else None,
            "ended_by": (people.get(row.ended_by) or {}).get("name") if row.ended_by else None,
        }

    def _line_out(self, j: Judged, names: dict[ScopeKey, str]) -> dict[str, Any]:
        line = j.line
        return {
            "id": line.item_id,
            "kind": line.item_type,
            "title": line.title,
            "made_at": line.made_at,
            "paid_minor": line.paid_minor,
            "refunded_minor": line.refunded_minor,
            "currency_code": line.currency_code,
            "share_bps": j.applied.share_bps if j.applied else None,
            "setting": names.get(j.applied.scope) if j.applied else None,
            "has_collectible": j.has_collectible,
            "cost_minor": j.cost_minor,
            "earned_minor": j.earned_minor,
            "how": line.how,
        }

    async def detail(self, ctx: AuthContext, artist_id: UUID) -> dict[str, Any]:
        from cornerroom.modules.administration.application.staff_accounts import StaffAccountsService

        keys = await self._require(ctx, READ_PERMISSION)
        artist = await self._artist(artist_id)
        rows = (await self.rates_for([artist_id])).get(artist_id, [])
        lines = await self.sale_lines([artist_id])
        judged = await self.judge(lines, {artist_id: rows})
        releases = await self._track_releases({line.ref_id for line in lines if line.item_type == "TRACK"})
        scope_keys = {scope_key(r.scope_type, r.scope_id) for r in rows} | {j.applied.scope for j in judged if j.applied}
        names = await self._scope_names(scope_keys)
        people = await StaffAccountsService(self.session, clock=self.clock).people(
            list({r.created_by for r in rows if r.created_by} | {r.ended_by for r in rows if r.ended_by})
        )
        current = self._current(rows)
        currents = [r for r in rows if r.effective_to is None]
        currents.sort(key=lambda r: ({"ALL": 0, "RELEASE": 1, "TRACK": 2}[r.scope_type], names.get(scope_key(r.scope_type, r.scope_id), "")))
        return {
            "artist_id": artist.id,
            "name": artist.stage_name,
            "kind": artist.kind,
            "picture_url": (await _pictures(self.session, [artist.id])).get(artist.id),
            "share_bps": current.share_bps if current else None,
            "collectible_cost_minor": current.collectible_cost_minor if current else None,
            "rate_since": current.effective_from if current else None,
            "can_set": WRITE_PERMISSION in keys,
            "cost_currency": COST_CURRENCY,
            "totals": self.totals(judged),
            "settings": [self._setting_out(r, names, people) for r in currents],
            "no_rate_by_scope": self._no_rate_by_scope(judged, releases),
            # Kept for older pages: earlier sales no setting covers at all.
            "earlier_without_rate": {"sales": sum(1 for j in judged if j.applied is None)},
            "music": await self._music(artist_id),
            "history": [self._setting_out(r, names, people) for r in sorted(rows, key=lambda r: r.created_at, reverse=True)],
            "sales": [self._line_out(j, names) for j in judged[:100]],
        }

    # ----- staff writes ------------------------------------------------------------------

    async def set_rate(
        self,
        ctx: AuthContext,
        artist_id: UUID,
        *,
        share_bps: int,
        note: str | None,
        cover_earlier: bool,
        scope_type: str = "ALL",
        scope_id: UUID | None = None,
        collectible_cost_minor: int | None = None,
    ) -> dict[str, Any]:
        await self._require(ctx, WRITE_PERMISSION)
        if not valid_bps(share_bps):
            raise AppError("BAD_RATE", "Type a percentage from 0 to 100, with at most two decimals.", 422)
        cost = collectible_cost_minor or None
        if cost is not None and not (0 < cost <= COST_MAX_MINOR):
            raise AppError("BAD_COST", "Type the collectible cost in taka, or leave it empty.", 422)
        key = scope_key(scope_type, scope_id)
        clean_note = (note or "").strip()[:NOTE_MAX] or None
        artist = await self._artist(artist_id, lock=True)  # one change per artist at a time
        await self._belongs(artist_id, key[0], key[1])
        rows = (await self.rates_for([artist_id])).get(artist_id, [])
        mine = [r for r in rows if scope_key(r.scope_type, r.scope_id) == key]
        current = self._current(rows, key)
        now = self.clock.now()
        gaps = uncovered_before([_span(r) for r in mine], now) if cover_earlier else []
        if current is not None and current.share_bps == share_bps and current.collectible_cost_minor == cost and not gaps:
            raise AppError("SAME_RATE", "That is already the setting for this music.", 409)
        previous = (current.share_bps, current.collectible_cost_minor) if current else (None, None)
        if current is not None:
            current.effective_to = now
            current.ended_by = ctx.user_id
            current.updated_by = ctx.user_id
            await self.session.flush()  # the one-current-setting index must see it closed first

        def row(start: datetime | None, end: datetime | None, earlier: bool) -> ArtistRoyaltyRate:
            return ArtistRoyaltyRate(
                artist_id=artist_id,
                scope_type=key[0],
                scope_id=key[1],
                share_bps=share_bps,
                collectible_cost_minor=cost,
                cost_currency=COST_CURRENCY if cost is not None else None,
                effective_from=start,
                effective_to=end,
                covers_earlier=earlier,
                note=clean_note,
                created_by=ctx.user_id,
                updated_by=ctx.user_id,
            )

        new_from: datetime | None = now
        for gap in gaps:
            if current is None and gap.end == now:
                new_from = gap.start  # nothing ever covered this music: run from the start
                continue
            self.session.add(row(gap.start, gap.end, True))
        self.session.add(row(new_from, None, new_from != now))
        await self.session.flush()
        state = {
            "artist_id": str(artist_id),
            "scope": scope_ref(key),
            "share_bps": share_bps,
            "collectible_cost_minor": cost,
            "previous_share_bps": previous[0],
            "previous_collectible_cost_minor": previous[1],
            "covers_earlier": bool(gaps),
        }
        await self.audit.record_from_auth(
            ctx,
            action="royalty_rate.set",
            entity_type="Artist",
            entity_id=artist_id,
            previous_state={"share_bps": previous[0], "collectible_cost_minor": previous[1]},
            new_state=state,
            reason=clean_note,
            organization_id=artist.primary_org_id,
        )
        await enqueue_outbox(
            self.session,
            DomainEvent(
                event_type=ARTIST_ROYALTY_RATE_SET,
                producer="royalties",
                aggregate_type="Artist",
                aggregate_id=artist_id,
                payload=state,
                occurred_at=now,
                actor_id=ctx.user_id,
                organization_id=artist.primary_org_id,
                correlation_id=ctx.request_id,
            ),
        )
        return await self.detail(ctx, artist_id)

    async def end_rate(
        self,
        ctx: AuthContext,
        artist_id: UUID,
        *,
        note: str | None,
        scope_type: str = "ALL",
        scope_id: UUID | None = None,
    ) -> dict[str, Any]:
        await self._require(ctx, WRITE_PERMISSION)
        key = scope_key(scope_type, scope_id)
        artist = await self._artist(artist_id, lock=True)
        current = self._current((await self.rates_for([artist_id])).get(artist_id, []), key)
        if current is None:
            raise AppError("NO_RATE", "This music has no setting to stop.", 409)
        now = self.clock.now()
        current.effective_to = now
        current.ended_by = ctx.user_id
        current.updated_by = ctx.user_id
        await self.session.flush()
        clean_note = (note or "").strip()[:NOTE_MAX] or None
        await self.audit.record_from_auth(
            ctx,
            action="royalty_rate.ended",
            entity_type="Artist",
            entity_id=artist_id,
            previous_state={"scope": scope_ref(key), "share_bps": current.share_bps},
            new_state={"scope": scope_ref(key), "share_bps": None},
            reason=clean_note,
            organization_id=artist.primary_org_id,
        )
        await enqueue_outbox(
            self.session,
            DomainEvent(
                event_type=ARTIST_ROYALTY_RATE_ENDED,
                producer="royalties",
                aggregate_type="Artist",
                aggregate_id=artist_id,
                payload={"artist_id": str(artist_id), "scope": scope_ref(key), "previous_share_bps": current.share_bps},
                occurred_at=now,
                actor_id=ctx.user_id,
                organization_id=artist.primary_org_id,
                correlation_id=ctx.request_id,
            ),
        )
        return await self.detail(ctx, artist_id)

    def _by_music(
        self,
        judged: list[Judged],
        spans: dict[ScopeKey, list[RateSpan]],
        releases: dict[UUID, list[UUID]],
        names: dict[ScopeKey, str],
    ) -> list[dict[str, Any]]:
        """Owner, 2026-11-29: what each song and release earned the act, with the rate that applies
        to its next sale. Best earners first."""
        now = self.clock.now()
        groups: dict[tuple[str, UUID, str], list[Judged]] = defaultdict(list)
        for j in judged:
            groups[(j.line.item_type, j.line.ref_id, j.line.currency_code)].append(j)
        out = []
        for (kind, ref, currency), items in groups.items():
            nxt = resolve(spans, item_type=kind, ref_id=ref, release_ids=releases.get(ref, []), when=now)
            out.append(
                {
                    "kind": kind,
                    "id": ref,
                    "title": items[0].line.title,
                    "currency_code": currency,
                    "sales": len(items),
                    "paid_minor": sum(j.line.paid_minor for j in items),
                    "refunded_minor": sum(j.line.refunded_minor for j in items),
                    "cost_minor": sum(j.cost_minor for j in items),
                    "earned_minor": sum(j.earned_minor or 0 for j in items),
                    "collectible_sales": sum(1 for j in items if j.has_collectible),
                    "no_rate_sales": sum(1 for j in items if j.applied is None),
                    "last_sale_at": max(j.line.made_at for j in items),
                    "rate_now_bps": nxt.share_bps if nxt else None,
                    "cost_now_minor": nxt.cost_minor if nxt else None,
                    "rate_now_from": names.get(nxt.scope) if nxt else None,
                }
            )
        out.sort(key=lambda m: (-m["earned_minor"], -m["sales"], (m["title"] or "").lower()))
        return out

    # ----- overview and the act's own view -----------------------------------------------

    async def overview(self) -> dict[str, int]:
        """For the staff home: acts with any setting, sales no setting covers, acts waiting."""
        judged = await self.judge(await self.sale_lines())
        uncovered = [j for j in judged if j.applied is None]
        with_rate = await self.session.scalar(
            select(func.count(func.distinct(ArtistRoyaltyRate.artist_id))).where(ArtistRoyaltyRate.effective_to.is_(None))
        )
        return {
            "artists_with_rate": int(with_rate or 0),
            "sales_without_rate": len(uncovered),
            "artists_waiting_for_rate": len({j.line.artist_id for j in uncovered}),
        }

    async def for_team_member(self, user_id: UUID) -> list[dict[str, Any]]:
        """The settings and earnings of every act this account runs (owner or manager)."""
        from cornerroom.modules.artists.application.team import artist_ids_run_by

        ids = await artist_ids_run_by(self.session, user_id)
        if not ids:
            return []
        artists = {a.id: a for a in (await self.session.execute(select(Artist).where(Artist.id.in_(ids)))).scalars()}
        rates = await self.rates_for(ids)
        lines = await self.sale_lines(ids)
        judged = await self.judge(lines, rates)
        releases = await self._track_releases({line.ref_id for line in lines if line.item_type == "TRACK"})
        pictures = await _pictures(self.session, ids)
        by_artist: dict[UUID, list[Judged]] = defaultdict(list)
        for j in judged:
            by_artist[j.line.artist_id].append(j)
        keys = {scope_key(r.scope_type, r.scope_id) for rows in rates.values() for r in rows} | {
            j.applied.scope for j in judged if j.applied
        }
        names = await self._scope_names(keys)
        out = []
        for aid in ids:
            artist = artists.get(aid)
            if artist is None:
                continue
            rows = rates.get(aid, [])
            current = self._current(rows)
            sold = by_artist.get(aid, [])
            out.append(
                {
                    "artist_id": aid,
                    "name": artist.stage_name,
                    "kind": artist.kind,
                    "picture_url": pictures.get(aid),
                    "share_bps": current.share_bps if current else None,
                    "rate_since": current.effective_from if current else None,
                    "settings": [self._setting_out(r, names, {}) for r in rows if r.effective_to is None],
                    **self.totals(sold),
                    "by_music": self._by_music(sold, _by_scope(rows), releases, names),
                    "sales_lines": [self._line_out(j, names) for j in sold[:30]],
                }
            )
        return out


__all__ = ["ArtistRatesService"]
