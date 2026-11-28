"""Corner Room Wrap (owner, 2026-11-28, D-WRAP-01): each person's look back at a period, and the
staff console that runs it; and Corner Room's own Wrap with its engine (owner, 2026-11-29, D-WRAP-02). Thin: rules live in modules/analytics/domain/wraps.py and the service
in modules/analytics/application/wraps.py."""

from __future__ import annotations

from datetime import date, datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from cornerroom.api.deps import db_session, get_auth_context, get_optional_auth_context
from cornerroom.kernel.auth_context import AuthContext
from cornerroom.modules.analytics.application.platform_wraps import PlatformWrapService
from cornerroom.modules.analytics.application.wraps import WrapService
from cornerroom.modules.analytics.domain import platform_wraps as platform_rules
from cornerroom.modules.analytics.domain import wraps as rules

router = APIRouter(tags=["wraps"])


async def wrap_service(session: AsyncSession = Depends(db_session)) -> WrapService:
    return WrapService(session)


Svc = Annotated[WrapService, Depends(wrap_service)]
Ctx = Annotated[AuthContext, Depends(get_auth_context)]
MaybeCtx = Annotated[AuthContext | None, Depends(get_optional_auth_context)]


class CountIn(BaseModel):
    kind: Literal["FINISHED", "SHARED_SHEET", "SHARED_SAVE", "SHARED_LINK", "PLAYED"]


class CreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=rules.NAME_MAX)
    starts_on: date
    ends_on: date


class WindowIn(BaseModel):
    opens_at: datetime | None = None
    closes_at: datetime | None = None


class UpdateIn(BaseModel):
    version: int
    name: str | None = Field(default=None, max_length=rules.NAME_MAX)
    starts_on: date | None = None
    ends_on: date | None = None
    # Sent whole when staff change when it opens or closes; null times clear them.
    window: WindowIn | None = None
    settings: dict[str, Any] | None = None


class TransitionIn(BaseModel):
    to: Literal["DRAFT", "LIVE", "ENDED"]


# --- fans ------------------------------------------------------------------------------------------


@router.get("/wraps")
async def list_wraps(ctx: MaybeCtx, svc: Svc) -> dict[str, Any]:
    """Wraps open now (anyone, so the page can ask guests to sign in); staff also see the rest."""
    return {"items": await svc.open_list(ctx)}


@router.get("/wraps/{season_id}")
async def my_wrap(season_id: UUID, ctx: Ctx, svc: Svc, preview: Annotated[bool, Query()] = False) -> dict[str, Any]:
    """The signed-in person's own Wrap. 404 unless it is open (or the viewer is platform staff)."""
    return await svc.read(ctx, season_id, preview=preview)


@router.post("/wraps/{season_id}/count", status_code=204)
async def count_wrap(season_id: UUID, body: CountIn, ctx: Ctx, svc: Svc) -> Response:
    """Finished, shared or played: running totals only, never who."""
    await svc.counted(ctx, season_id, body.kind)
    return Response(status_code=204)


# --- staff -----------------------------------------------------------------------------------------


@router.get("/staff/wraps")
async def staff_wraps(ctx: Ctx, svc: Svc) -> dict[str, Any]:
    """Platform admins only; anyone else gets 404."""
    return {
        "items": await svc.staff_list(ctx),
        "options": {
            "cards": list(rules.CARD_KEYS),
            "looks": list(rules.LOOKS),
            "motions": list(rules.MOTIONS),
            "dithers": list(rules.DITHERS),
            "fill_ins": list(rules.FILL_INS),
            "limits": {
                "top": [rules.TOP_MIN, rules.TOP_MAX],
                "cell": [rules.CELL_MIN, rules.CELL_MAX],
                "slide_seconds": [rules.SLIDE_MIN_S, rules.SLIDE_MAX_S],
                "period_days": rules.PERIOD_MAX_DAYS,
                "title": rules.TITLE_MAX,
                "words": rules.WORDS_MAX,
            },
        },
    }


@router.post("/staff/wraps", status_code=201)
async def create_wrap(body: CreateIn, ctx: Ctx, svc: Svc) -> dict[str, Any]:
    season = await svc.create(ctx, name=body.name, starts_on=body.starts_on, ends_on=body.ends_on)
    return await svc.staff_get(ctx, season.id)


@router.get("/staff/wraps/{season_id}")
async def staff_wrap(season_id: UUID, ctx: Ctx, svc: Svc) -> dict[str, Any]:
    view = await svc.staff_get(ctx, season_id)
    view["people_with_listens"] = await svc.people_with_activity(ctx, season_id)
    return view


@router.put("/staff/wraps/{season_id}")
async def update_wrap(season_id: UUID, body: UpdateIn, ctx: Ctx, svc: Svc) -> dict[str, Any]:
    await svc.update(
        ctx,
        season_id,
        version=body.version,
        name=body.name,
        starts_on=body.starts_on,
        ends_on=body.ends_on,
        opens_at=body.window.opens_at if body.window else None,
        closes_at=body.window.closes_at if body.window else None,
        window_sent=body.window is not None,
        settings=body.settings,
    )
    return await staff_wrap(season_id, ctx, svc)


@router.post("/staff/wraps/{season_id}/transition")
async def transition_wrap(season_id: UUID, body: TransitionIn, ctx: Ctx, svc: Svc) -> dict[str, Any]:
    await svc.transition(ctx, season_id, body.to)
    return await staff_wrap(season_id, ctx, svc)


@router.post("/staff/wraps/{season_id}/rebuild")
async def rebuild_wrap(season_id: UUID, ctx: Ctx, svc: Svc) -> dict[str, Any]:
    cleared = await svc.rebuild(ctx, season_id)
    view = await staff_wrap(season_id, ctx, svc)
    view["cleared"] = cleared
    return view


@router.delete("/staff/wraps/{season_id}", status_code=204)
async def delete_wrap(season_id: UUID, ctx: Ctx, svc: Svc) -> Response:
    await svc.remove(ctx, season_id)
    return Response(status_code=204)


# --- Corner Room's own Wrap (owner, 2026-11-29, D-WRAP-02) ------------------------------------------


async def platform_service(session: AsyncSession = Depends(db_session)) -> PlatformWrapService:
    return PlatformWrapService(session)


PSvc = Annotated[PlatformWrapService, Depends(platform_service)]


class PlatformCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=rules.NAME_MAX)
    starts_on: date
    ends_on: date
    auto_build: bool = True
    auto_feature: bool = False
    # Start building at once (when the period has started).
    generate: bool = True


class PlatformUpdateIn(BaseModel):
    version: int
    name: str | None = Field(default=None, max_length=rules.NAME_MAX)
    starts_on: date | None = None
    ends_on: date | None = None
    settings: dict[str, Any] | None = None
    auto_build: bool | None = None
    auto_feature: bool | None = None


class FeatureIn(BaseModel):
    # Featured until this time; null keeps it until staff remove it.
    until: datetime | None = None


class PlatformCountIn(BaseModel):
    kind: Literal["OPENED", "FINISHED", "SHARED_LINK"]


@router.get("/corner-room-wrap")
async def featured_corner_room_wrap(svc: PSvc) -> dict[str, Any]:
    """The Corner Room Wrap featured now, for anyone (null when none is)."""
    w = await svc.featured()
    return {"item": svc.public_view(w) if w else None}


@router.get("/corner-room-wraps/{wrap_id}")
async def corner_room_wrap(wrap_id: UUID, ctx: MaybeCtx, svc: PSvc, preview: Annotated[bool, Query()] = False) -> dict[str, Any]:
    """A Corner Room Wrap: the featured one for anyone, any generated one for platform staff."""
    return await svc.read(ctx, wrap_id, preview=preview)


@router.post("/corner-room-wraps/{wrap_id}/count", status_code=204)
async def count_corner_room_wrap(wrap_id: UUID, body: PlatformCountIn, request: Request, svc: PSvc) -> Response:
    """Opened, finished or link shared. Always 204; counts only, never who."""
    await svc.count(wrap_id, body.kind, address=request.client.host if request.client else None)
    return Response(status_code=204)


@router.get("/staff/corner-room-wraps")
async def staff_corner_room_wraps(ctx: Ctx, svc: PSvc) -> dict[str, Any]:
    """Platform admins only; anyone else gets 404."""
    return {
        "items": await svc.staff_list(ctx),
        "options": {
            "cards": list(platform_rules.CARD_KEYS),
            "looks": list(rules.LOOKS),
            "motions": list(rules.MOTIONS),
            "dithers": list(rules.DITHERS),
            "limits": {
                "top": [rules.TOP_MIN, rules.TOP_MAX],
                "cell": [rules.CELL_MIN, rules.CELL_MAX],
                "slide_seconds": [rules.SLIDE_MIN_S, rules.SLIDE_MAX_S],
                "period_days": rules.PERIOD_MAX_DAYS,
                "title": rules.TITLE_MAX,
                "words": rules.WORDS_MAX,
            },
            "refresh_hours": platform_rules.REFRESH_HOURS,
        },
    }


@router.post("/staff/corner-room-wraps", status_code=201)
async def create_corner_room_wrap(body: PlatformCreateIn, ctx: Ctx, svc: PSvc) -> dict[str, Any]:
    w = await svc.create(
        ctx, name=body.name, starts_on=body.starts_on, ends_on=body.ends_on,
        auto_build=body.auto_build, auto_feature=body.auto_feature, generate=body.generate,
    )
    return await svc.staff_get(ctx, w.id)


@router.get("/staff/corner-room-wraps/{wrap_id}")
async def staff_corner_room_wrap(wrap_id: UUID, ctx: Ctx, svc: PSvc) -> dict[str, Any]:
    return await svc.staff_get(ctx, wrap_id)


@router.put("/staff/corner-room-wraps/{wrap_id}")
async def update_corner_room_wrap(wrap_id: UUID, body: PlatformUpdateIn, ctx: Ctx, svc: PSvc) -> dict[str, Any]:
    await svc.update(
        ctx, wrap_id, version=body.version, name=body.name, starts_on=body.starts_on, ends_on=body.ends_on,
        settings=body.settings, auto_build=body.auto_build, auto_feature=body.auto_feature,
    )
    return await svc.staff_get(ctx, wrap_id)


@router.post("/staff/corner-room-wraps/{wrap_id}/generate")
async def generate_corner_room_wrap(wrap_id: UUID, ctx: Ctx, svc: PSvc) -> dict[str, Any]:
    """Ask the engine to build fresh numbers (the worker builds; the current numbers stay until then)."""
    await svc.generate(ctx, wrap_id)
    return await svc.staff_get(ctx, wrap_id)


@router.post("/staff/corner-room-wraps/{wrap_id}/feature")
async def feature_corner_room_wrap(wrap_id: UUID, body: FeatureIn, ctx: Ctx, svc: PSvc) -> dict[str, Any]:
    await svc.feature(ctx, wrap_id, until=body.until)
    return await svc.staff_get(ctx, wrap_id)


@router.post("/staff/corner-room-wraps/{wrap_id}/unfeature")
async def unfeature_corner_room_wrap(wrap_id: UUID, ctx: Ctx, svc: PSvc) -> dict[str, Any]:
    await svc.unfeature(ctx, wrap_id)
    return await svc.staff_get(ctx, wrap_id)


@router.delete("/staff/corner-room-wraps/{wrap_id}", status_code=204)
async def delete_corner_room_wrap(wrap_id: UUID, ctx: Ctx, svc: PSvc) -> Response:
    await svc.remove(ctx, wrap_id)
    return Response(status_code=204)
