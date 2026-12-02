"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { CornerRoomStory } from "@/components/wrap/corner-room-story";
import type { CrWrap, CrWrapCardKey, WrapLook } from "@/features/wraps/api";

const CARDS: CrWrapCardKey[] = ["INTRO", "LISTENING", "TOP_SONG", "TOP_SONGS", "TOP_ACTS", "BREAKOUT", "NEW_MUSIC", "CLOCK", "MONTHS", "BUSIEST_DAY", "COMMUNITY", "COLLECTION", "EVENTS", "GIFTS", "SUMMARY"];

/** SAMPLE CONTENT: every name and number below is made up for the board. */
function sample(look: WrapLook, card: CrWrapCardKey | null): CrWrap {
  const songs = ["Sample song one", "A much longer sample song title", "Sample song three", "Sample song four", "Sample song five"];
  const months = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"].map((m, i) => ({ month: `2026-${m}`, listens: 900 + ((i * 37) % 11) * 120 }));
  const listens = months.reduce((a, m) => a + m.listens, 0);
  return {
    id: "sample",
    name: "Corner Room Wrap 2026",
    starts_on: "2026-01-01",
    ends_on: "2026-12-31",
    year: 2026,
    tagline: "Corner Room's 2026 in music",
    intro: "Everyone who listened, bought, gave and showed up. This is what Corner Room sounded like.",
    outro: "Thank you for listening with us. See you in the next one.",
    look,
    dither: { style: "BAYER", cell: 3, motion: "LIVELY" },
    slide_seconds: 7,
    built_at: "2026-11-29T06:00:00Z",
    complete: false,
    preview: true,
    cards: (card ? [card] : CARDS).map((key) => ({ key, title: null })),
    stats: {
      period: { starts_on: "2026-01-01", ends_on: "2026-12-31" },
      listens: listens + 641,
      counted_listens: listens,
      earlier_plays: 641,
      counting_began: "2026-10-27",
      minutes: listens * 3,
      listeners: 1840,
      songs: 212,
      acts: 48,
      top_songs: songs.map((title, i) => ({ track_id: `sample-${i}`, title, act_id: null, act: "Sample act", listens: 900 - i * 120 + (i ? 0 : 641), earlier: i ? 0 : 641, listeners: 400 - i * 50, minutes: 2400 - i * 300 })),
      top_acts: ["Sample act", "Second sample act", "Third act", "Fourth act"].map((name, i) => ({ act_id: `sample-act-${i}`, name, kind: "SOLO" as const, picture: null, listens: 2000 - i * 300, listeners: 600 - i * 90, songs: 12 - i })),
      hours: Array.from({ length: 24 }, (_, h) => Math.round(200 + 400 * Math.max(0, Math.sin(((h - 14) / 24) * Math.PI * 2)))),
      peak_hour: 20,
      day_part: "SUNDOWN",
      weekdays: [1800, 1700, 1750, 1900, 2600, 2400, 1500],
      months,
      song_of_month: months.map((m, i) => ({ month: m.month, track_id: `sample-${i % 5}`, listens: 200, title: songs[i % 5], act: "Sample act" })),
      busiest_day: { day: "2026-04-14", listens: 980 },
      new_listeners: 1210,
      breakout: { act_id: "sample-act-9", new_listeners: 640, name: "Sample breakout act", kind: "BAND", picture: null },
      new_music: { releases: 37, list: ["Sample release", "Another release", "Third release", "Fourth release"].map((title, i) => ({ release_id: `sample-r-${i}`, title, act_id: null, act: "Sample act", released_on: "2026-03-01", listens: 500 - i * 80 })) },
      bought: { songs: 1420, releases: 380, items: 1800, orders: 1500, buyers: 910, preorders: 120, most_bought: { kind: "RELEASE", id: "sample-r-0", count: 210, title: "Sample release", act: "Sample act" } },
      events: { events: 14, tickets: 5200, checked_in: 4630 },
      gifts: { fan: 260, music: 140 },
      community: { accounts: 2300, follows: 5400 },
      previews: { plays: 8800, full: 3100 },
    },
  };
}

function Board() {
  const q = useSearchParams();
  const look = (q.get("look") ?? "FAIRGROUND") as WrapLook;
  const card = q.get("card") as CrWrapCardKey | null;
  return <CornerRoomStory wrap={sample(["MARQUEE", "CAROUSEL", "FAIRGROUND"].includes(look) ? look : "FAIRGROUND", card && CARDS.includes(card) ? card : null)} closeHref="/theme-kit" />;
}

export function CornerRoomWrapBoard() {
  return (
    <main data-module="wrap" className="wr-main">
      <Suspense fallback={null}>
        <Board />
      </Suspense>
    </main>
  );
}
