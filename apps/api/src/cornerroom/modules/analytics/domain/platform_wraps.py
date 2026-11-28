"""Corner Room's own Wrap (owner, 2026-11-29, D-WRAP-02): the platform's look back at a period.

A platform admin picks a start and end date and generates it. The engine
(`application/platform_wraps.py`) counts what happened on Corner Room in that period, straight from
the source tables in one consistent database snapshot, checks its own numbers against each other,
and keeps the result. It is featured on Corner Room until an admin removes it, or until a time they
set; then they generate another.

The engine runs by itself too: a Wrap whose period has ended builds itself with the final numbers
(`auto_build`), and can feature itself once those numbers pass every check (`auto_feature`). A
featured Wrap whose period is still running is rebuilt every `REFRESH_HOURS`.

Counts only: never money, never a fan named. Acts and their music are named, as on the site.
This file holds the tables and the pure rules.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import Boolean, CheckConstraint, Date, DateTime, ForeignKey, Index, Integer, String, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from cornerroom.infra.base import ActorMixin, Base, TimestampMixin, UUIDPrimaryKeyMixin
from cornerroom.infra.errors import AppError
from cornerroom.modules.analytics.domain import wraps as personal

IDLE, QUEUED, BUILDING, FAILED = "IDLE", "QUEUED", "BUILDING", "FAILED"
BUILD_STATES = (IDLE, QUEUED, BUILDING, FAILED)

CARD_KEYS = (
    "INTRO",
    "LISTENING",
    "TOP_SONG",
    "TOP_SONGS",
    "TOP_ACTS",
    "BREAKOUT",
    "NEW_MUSIC",
    "CLOCK",
    "MONTHS",
    "BUSIEST_DAY",
    "COMMUNITY",
    "COLLECTION",
    "EVENTS",
    "GIFTS",
    "SUMMARY",
)

# How the engine runs (scheduling choices, not business rules).
REFRESH_HOURS = 6
STALE_BUILD_MINUTES = 15
MAX_BUILD_ATTEMPTS = 3
TOP_DEFAULT = 10
NEW_RELEASES_LISTED = 6

DEFAULT_SETTINGS: dict[str, Any] = {
    "tagline": "Corner Room's year in music",
    "intro": "Everyone who listened, bought, gave and showed up. This is what Corner Room sounded like.",
    "outro": "Thank you for listening with us. See you in the next one.",
    "look": "MARQUEE",
    "dither": {"style": "BAYER", "cell": 3, "motion": "LIVELY"},
    "slide_seconds": 7,
    "top_count": TOP_DEFAULT,
    "cards": [{"key": k, "on": True, "title": None} for k in CARD_KEYS],
}

COUNT_KINDS = ("OPENED", "FINISHED", "SHARED_LINK")


class PlatformWrap(UUIDPrimaryKeyMixin, TimestampMixin, ActorMixin, Base):
    """One Corner Room Wrap: the period, how it looks, its kept numbers and the engine's state."""

    __tablename__ = "platform_wraps"
    __table_args__ = (
        CheckConstraint("ends_on >= starts_on", name="period"),
        CheckConstraint("build_state IN ('IDLE','QUEUED','BUILDING','FAILED')", name="build_state"),
        CheckConstraint("NOT featured OR stats IS NOT NULL", name="featured_built"),
        Index("ix_platform_wraps_build_state", "build_state"),
        Index("uq_platform_wraps_one_featured", "featured", unique=True, postgresql_where=text("featured AND deleted_at IS NULL")),
        {"schema": "analytics"},
    )

    name: Mapped[str] = mapped_column(String(personal.NAME_MAX), nullable=False)
    starts_on: Mapped[date] = mapped_column(Date, nullable=False)
    ends_on: Mapped[date] = mapped_column(Date, nullable=False)
    settings: Mapped[dict] = mapped_column(JSONB, nullable=False, server_default=text("'{}'::jsonb"))
    stats: Mapped[dict | None] = mapped_column(JSONB, nullable=True)
    checks: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    built_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    build_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    complete: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    build_state: Mapped[str] = mapped_column(String(16), nullable=False, default=IDLE, server_default=IDLE)
    build_asked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    build_started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    build_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    build_error: Mapped[str | None] = mapped_column(String(64), nullable=True)
    auto_build: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default=text("true"))
    auto_feature: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    featured: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("false"))
    featured_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    feature_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class PlatformWrapCount(UUIDPrimaryKeyMixin, Base):
    """Opens, finishes and link shares per Corner Room Wrap and Dhaka day. Nothing about who."""

    __tablename__ = "platform_wrap_counts"
    __table_args__ = (
        CheckConstraint("count >= 0", name="count"),
        UniqueConstraint("wrap_id", "day", "kind", name="uq_platform_wrap_counts_wrap_day_kind"),
        {"schema": "analytics"},
    )

    wrap_id: Mapped[UUID] = mapped_column(ForeignKey("analytics.platform_wraps.id", ondelete="CASCADE"), nullable=False)
    day: Mapped[date] = mapped_column(Date, nullable=False)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")


def _bad(message: str) -> AppError:
    return AppError("VALIDATION_ERROR", message, 422)


# --- settings --------------------------------------------------------------------------------------


def merged_settings(stored: dict[str, Any] | None) -> dict[str, Any]:
    """The stored settings over the defaults; cards keep their order, new cards join switched off."""
    stored = stored or {}
    out: dict[str, Any] = {k: (dict(v) if isinstance(v, dict) else v) for k, v in DEFAULT_SETTINGS.items()}
    for key in ("tagline", "intro", "outro", "look", "slide_seconds", "top_count"):
        if key in stored:
            out[key] = stored[key]
    if isinstance(stored.get("dither"), dict):
        out["dither"] = {**DEFAULT_SETTINGS["dither"], **stored["dither"]}
    if isinstance(stored.get("cards"), list):
        seen: set[str] = set()
        cards = []
        for card in stored["cards"]:
            if isinstance(card, dict) and card.get("key") in CARD_KEYS and card["key"] not in seen:
                seen.add(card["key"])
                cards.append({"key": card["key"], "on": bool(card.get("on", True)), "title": card.get("title")})
        out["cards"] = cards + [{"key": k, "on": False, "title": None} for k in CARD_KEYS if k not in seen]
    else:
        out["cards"] = [dict(c) for c in DEFAULT_SETTINGS["cards"]]
    return out


def clean_settings(raw: dict[str, Any]) -> dict[str, Any]:
    """Check what staff sent; the same limits as a listener's Wrap."""
    if not isinstance(raw, dict):
        raise _bad("Settings must be an object")
    s = merged_settings(raw)
    s["tagline"] = personal.clean_words(s.get("tagline"), personal.WORDS_MAX, "The tagline", allow_empty=False)
    s["intro"] = personal.clean_words(s.get("intro"), personal.WORDS_MAX * 2, "The opening words")
    s["outro"] = personal.clean_words(s.get("outro"), personal.WORDS_MAX * 2, "The closing words")
    if s.get("look") not in personal.LOOKS:
        raise _bad("Choose one of the looks")
    s["slide_seconds"] = personal._int(s.get("slide_seconds"), personal.SLIDE_MIN_S, personal.SLIDE_MAX_S, "Seconds per card")
    s["top_count"] = personal._int(s.get("top_count"), personal.TOP_MIN, personal.TOP_MAX, "Songs and acts in the top lists")
    d = s["dither"]
    if d.get("style") not in personal.DITHERS:
        raise _bad("Choose a dither style")
    if d.get("motion") not in personal.MOTIONS:
        raise _bad("Choose how much the background moves")
    s["dither"] = {
        "style": d["style"],
        "cell": personal._int(d.get("cell"), personal.CELL_MIN, personal.CELL_MAX, "Dither size"),
        "motion": d["motion"],
    }
    s["cards"] = [
        {"key": c["key"], "on": bool(c["on"]), "title": personal.clean_words(c.get("title"), personal.TITLE_MAX, "A card's headline")}
        for c in s["cards"]
    ]
    if not any(c["on"] for c in s["cards"]):
        raise _bad("Keep at least one card switched on")
    return s


def default_tagline(starts_on: date, ends_on: date) -> str:
    return f"Corner Room's {ends_on.year} in music" if starts_on.year == ends_on.year else DEFAULT_SETTINGS["tagline"]


# --- when the engine runs --------------------------------------------------------------------------


def period_over(ends_on: date, today: date) -> bool:
    """The period has ended once its last Dhaka day is behind us."""
    return today > ends_on


def can_build(starts_on: date, today: date) -> bool:
    """Nothing to count before the period starts."""
    return today >= starts_on


def wants_auto_build(w: PlatformWrap, today: date) -> bool:
    """The period ended and the kept numbers aren't its final ones: build them by itself, once."""
    return (
        w.auto_build
        and w.deleted_at is None
        and period_over(w.ends_on, today)
        and not w.complete
        and w.build_state == IDLE
    )


def wants_refresh(w: PlatformWrap, now: datetime, today: date) -> bool:
    """A featured Wrap whose period is still running gets fresh numbers every REFRESH_HOURS."""
    return (
        w.featured
        and w.deleted_at is None
        and w.build_state == IDLE
        and not period_over(w.ends_on, today)
        and (w.built_at is None or now - w.built_at >= timedelta(hours=REFRESH_HOURS))
    )


def build_is_stale(w: PlatformWrap, now: datetime) -> bool:
    """A build that started and never finished (the worker stopped): take it again."""
    return w.build_state == BUILDING and (w.build_started_at is None or now - w.build_started_at >= timedelta(minutes=STALE_BUILD_MINUTES))


def check_ask_build(w: PlatformWrap, today: date) -> None:
    if w.build_state in (QUEUED, BUILDING):
        raise AppError("ALREADY_BUILDING", "The engine is already building this Wrap", 409)
    if not can_build(w.starts_on, today):
        raise AppError("NOT_STARTED", "This Wrap's period hasn't started yet. It can build itself once it ends", 409)


def checks_passed(checks: list[dict[str, Any]] | None) -> bool:
    return bool(checks) and all(c.get("ok") for c in checks)


def is_shown(w: PlatformWrap, now: datetime) -> bool:
    """On Corner Room now: featured, built, not past the time staff set."""
    return bool(
        w.featured
        and w.deleted_at is None
        and w.stats is not None
        and (w.feature_until is None or now < w.feature_until)
    )


def check_feature(w: PlatformWrap, until: datetime | None, now: datetime) -> None:
    if w.stats is None:
        raise AppError("NOT_BUILT", "Generate this Wrap before featuring it", 409)
    if not checks_passed(w.checks):
        raise AppError("CHECKS_FAILED", "This Wrap's numbers didn't pass the engine's checks. Generate it again", 409)
    if until is not None and until <= now:
        raise AppError("VALIDATION_ERROR", "Choose a time in the future, or leave it featured until you remove it", 422)


# --- the engine's own checks -----------------------------------------------------------------------


def check_numbers(stats: dict[str, Any]) -> list[dict[str, Any]]:
    """Every total that can be counted two ways must agree. The engine refuses to keep numbers that
    fail any of these, so a Wrap never shows something that doesn't add up."""
    listens = int(stats.get("listens") or 0)
    listeners = int(stats.get("listeners") or 0)
    out: list[dict[str, Any]] = []

    def add(key: str, ok: bool, words: str) -> None:
        out.append({"key": key, "ok": bool(ok), "words": words})

    add("HOURS", sum(stats.get("hours") or []) == listens, "Listens by hour add up to every listen")
    add("WEEKDAYS", sum(stats.get("weekdays") or []) == listens, "Listens by weekday add up to every listen")
    add("MONTHS", sum(m["listens"] for m in stats.get("months") or []) == listens, "Listens by month add up to every listen")
    songs = stats.get("top_songs") or []
    add(
        "TOP_SONGS",
        all(s["listens"] <= listens and s["listeners"] <= listeners for s in songs)
        and all(songs[i]["listens"] >= songs[i + 1]["listens"] for i in range(len(songs) - 1)),
        "Top songs are in order and within the totals",
    )
    acts = stats.get("top_acts") or []
    add(
        "TOP_ACTS",
        sum(a["listens"] for a in acts) <= listens
        and all(a["listeners"] <= listeners for a in acts)
        and all(acts[i]["listens"] >= acts[i + 1]["listens"] for i in range(len(acts) - 1)),
        "Top acts are in order and within the totals",
    )
    months = {m["month"]: m["listens"] for m in stats.get("months") or []}
    add(
        "SONG_OF_MONTH",
        all(m["listens"] <= months.get(m["month"], -1) for m in stats.get("song_of_month") or []),
        "Each month's song is within that month's listens",
    )
    busiest = stats.get("busiest_day")
    add("BUSIEST_DAY", busiest is None or busiest["listens"] <= listens, "The busiest day is within the total")
    add(
        "LISTENERS",
        int(stats.get("new_listeners") or 0) <= listeners and listeners <= listens and int(stats.get("songs") or 0) <= listens,
        "New listeners, listeners and songs are within the totals",
    )
    bought = stats.get("bought") or {}
    add("BOUGHT", int(bought.get("buyers") or 0) <= int(bought.get("orders") or 0), "Every buyer has an order")
    events = stats.get("events") or {}
    add("EVENTS", int(events.get("checked_in") or 0) <= int(events.get("tickets") or 0), "Check-ins are within tickets")
    add("PERIOD", all(stats.get("period", {}).get(k) for k in ("starts_on", "ends_on")), "The numbers carry their period")
    return out


# --- the story -------------------------------------------------------------------------------------


def cards_for(settings: dict[str, Any], stats: dict[str, Any]) -> list[dict[str, Any]]:
    """The cards Corner Room's Wrap shows, in staff's order: switched on and with something real."""

    def has(key: str) -> bool:
        if key in ("INTRO", "SUMMARY"):
            return True
        listens = stats.get("listens", 0) > 0
        if key in ("LISTENING", "CLOCK"):
            return listens
        if key == "TOP_SONG":
            return bool(stats.get("top_songs"))
        if key == "TOP_SONGS":
            return len(stats.get("top_songs") or []) >= 2
        if key == "TOP_ACTS":
            return bool(stats.get("top_acts"))
        if key == "BREAKOUT":
            return bool(stats.get("breakout"))
        if key == "NEW_MUSIC":
            return bool((stats.get("new_music") or {}).get("releases"))
        if key == "MONTHS":
            return sum(1 for m in stats.get("months") or [] if m["listens"]) >= 2
        if key == "BUSIEST_DAY":
            return bool(stats.get("busiest_day"))
        if key == "COMMUNITY":
            c = stats.get("community") or {}
            return bool(stats.get("new_listeners") or c.get("accounts") or c.get("follows"))
        if key == "COLLECTION":
            b = stats.get("bought") or {}
            return bool(b.get("songs") or b.get("releases"))
        if key == "EVENTS":
            return bool((stats.get("events") or {}).get("events"))
        if key == "GIFTS":
            g = stats.get("gifts") or {}
            return bool(g.get("fan") or g.get("music"))
        return False

    return [{"key": c["key"], "title": c.get("title")} for c in settings["cards"] if c["on"] and has(c["key"])]
