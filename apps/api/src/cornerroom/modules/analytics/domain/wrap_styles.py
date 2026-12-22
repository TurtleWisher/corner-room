"""Each listener's own Wrap style (owner, 2026-12-19, D-WRAP-03).

Every listener is given an act at the carnival, worked out from what they really did: a ride (how
they listen) and an hour (when they listen), such as "The Midnight Carousel". The act picks the
Wrap's world (Ember or Sky, never both: brand D1), its four tones and the pattern of its light; the
person's own 24 listening hours and 12 months then shape that light and their emblem in the web
app, and a seed turns the small details, so no two Wraps look the same.

Worked out from the kept numbers on every read, never stored: pure functions of the person's stats
and an id. Decoration only. It never decides who gets a Wrap, what it counts or what anyone pays.
"""

from __future__ import annotations

import hashlib
from typing import Any
from uuid import UUID

# How someone listens. SHOW is for a listener no other ride stands out for.
RIDES = ("CAROUSEL", "FRONT_ROW", "WANDERER", "EVERLIGHT", "KEEPER", "GIVER", "CROWD", "SHOW")
# When someone listens, from the part of the day with the most listens.
TIMES = {"EARLY_BIRD": "FIRST_LIGHT", "DAYTIME": "MATINEE", "SUNDOWN": "GOLDEN_HOUR", "NIGHT_OWL": "MIDNIGHT"}

# Each ride has its own light; the web app draws them (lib/wrap-style-view.ts, wrap-dither.ts).
PATTERN_OF = {
    "CAROUSEL": "SPIRAL",
    "FRONT_ROW": "BEAMS",
    "WANDERER": "TRAILS",
    "EVERLIGHT": "LANTERNS",
    "KEEPER": "RINGS",
    "GIVER": "BURSTS",
    "CROWD": "WAVES",
    "SHOW": "RAYS",
}
# Each hour lives in one world, with two sets of that world's own brand tones to pick from.
WORLD_OF = {"FIRST_LIGHT": "sky", "MATINEE": "ember", "GOLDEN_HOUR": "ember", "MIDNIGHT": "sky"}
PALETTES_OF = {
    "FIRST_LIGHT": ("ICE", "SKY"),
    "MATINEE": ("LAMP", "CREAM"),
    "GOLDEN_HOUR": ("GLOW", "LAMP"),
    "MIDNIGHT": ("VIOLET", "SKY"),
}

# What it takes for a ride to stand out. Taste, not business rules: they only choose decoration.
LOOP_LISTENS, LOOP_SHARE = 5, 0.35
ROW_LISTENS, ROW_SHARE, ROW_SONGS = 10, 0.6, 2
WANDER_ACTS, WANDER_SHARE = 6, 0.35
EVER_DAYS = 7
KEEP_BUYS = 3
CROWD_NIGHTS = 2
STRENGTH_MAX = 3.0


def _share(part: int, whole: int) -> float:
    return part / whole if whole > 0 else 0.0


def ride_strengths(stats: dict[str, Any]) -> dict[str, float]:
    """How strongly each ride fits (1 is just enough); rides that don't fit are left out."""
    listens = int(stats.get("listens") or 0)
    out: dict[str, float] = {}
    songs = stats.get("top_songs") or []
    if songs and songs[0]["listens"] >= LOOP_LISTENS:
        share = _share(songs[0]["listens"], listens)
        if share >= LOOP_SHARE:
            out["CAROUSEL"] = share / LOOP_SHARE
    acts = stats.get("top_acts") or []
    if acts:
        share = _share(acts[0]["listens"], listens)
        if acts[0]["listens"] >= ROW_LISTENS and share >= ROW_SHARE and acts[0].get("songs", 0) >= ROW_SONGS:
            # Several songs of one act beat looping any one of them.
            out["FRONT_ROW"] = share / ROW_SHARE + (0.5 if acts[0]["songs"] > 3 else 0)
        if int(stats.get("acts") or 0) >= WANDER_ACTS and share <= WANDER_SHARE:
            out["WANDERER"] = int(stats["acts"]) / WANDER_ACTS
    days = int((stats.get("streak") or {}).get("days") or 0)
    if days >= EVER_DAYS:
        out["EVERLIGHT"] = days / EVER_DAYS
    bought = stats.get("bought") or {}
    kept = int(bought.get("songs") or 0) + int(bought.get("releases") or 0)
    if kept >= KEEP_BUYS:
        out["KEEPER"] = kept / KEEP_BUYS
    given = int((stats.get("gifts") or {}).get("given") or 0)
    if given >= 1:
        out["GIVER"] = 1.0 + given * 0.5
    nights = int((stats.get("events") or {}).get("attended") or 0)
    if nights >= CROWD_NIGHTS:
        out["CROWD"] = nights / CROWD_NIGHTS
    return {k: min(STRENGTH_MAX, v) for k, v in out.items()}


def ride_for(stats: dict[str, Any]) -> str:
    """The ride that fits best; on a tie, the rarer one to earn. SHOW when none stands out."""
    strengths = ride_strengths(stats)
    if not strengths:
        return "SHOW"
    rarer_first = ("GIVER", "CROWD", "EVERLIGHT", "KEEPER", "WANDERER", "FRONT_ROW", "CAROUSEL")
    return max(rarer_first, key=lambda k: strengths.get(k, 0.0))


def seed_for(user_id: UUID, season_id: UUID) -> int:
    """A steady number per person and Wrap for the small details. One way: it tells nothing about
    who they are."""
    digest = hashlib.sha256(f"wrap-style:{season_id}:{user_id}".encode()).digest()
    return int.from_bytes(digest[:4], "big") & 0x7FFFFFFF


def style_for(stats: dict[str, Any], *, user_id: UUID, season_id: UUID) -> dict[str, Any]:
    """The person's act and the look that goes with it."""
    ride = ride_for(stats)
    time = TIMES.get(stats.get("day_part") or "", "GOLDEN_HOUR")
    seed = seed_for(user_id, season_id)
    palettes = PALETTES_OF[time]
    return {
        "ride": ride,
        "time": time,
        "world": WORLD_OF[time],
        "palette": palettes[seed % len(palettes)],
        "pattern": PATTERN_OF[ride],
        "seed": seed,
    }
