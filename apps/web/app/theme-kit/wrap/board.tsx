"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { WrapStory } from "@/components/wrap/wrap-story";
import type { MyWrap, WrapCardKey, WrapLook, WrapStyle } from "@/features/wraps/api";
import { SAMPLE_STYLES } from "@/lib/wrap-style-view";

/* ?act=0..7 shows one of the eight sample acts, ?act=none the plain look (?look=), ?card=KEY one card. */

const CARDS: WrapCardKey[] = [
  "INTRO",
  "MINUTES",
  "FIRST_SONG",
  "TOP_SONG",
  "TOP_SONGS",
  "TOP_ACTS",
  "FAN_RANK",
  "CLOCK",
  "WEEK",
  "MONTHS",
  "STREAK",
  "DISCOVERY",
  "COLLECTION",
  "EVENTS",
  "GIFTS",
  "PERSONA",
  "SUMMARY",
];

/** Sample hours leaning toward each sample act's own hour, so their lights and emblems differ. */
const HOURS: Record<WrapStyle["time"], { hours: number[]; peak: number; part: MyWrap["stats"]["day_part"] }> = {
  FIRST_LIGHT: { hours: [0, 0, 0, 0, 2, 9, 22, 31, 26, 14, 8, 5, 4, 3, 2, 3, 5, 6, 8, 7, 5, 3, 1, 0], peak: 7, part: "EARLY_BIRD" },
  MATINEE: { hours: [1, 0, 0, 0, 0, 1, 2, 4, 7, 11, 16, 21, 28, 31, 27, 22, 15, 9, 7, 6, 8, 5, 3, 1], peak: 13, part: "DAYTIME" },
  GOLDEN_HOUR: { hours: [3, 1, 0, 0, 0, 1, 4, 8, 10, 9, 7, 6, 8, 9, 7, 6, 9, 14, 20, 26, 31, 28, 19, 9], peak: 20, part: "SUNDOWN" },
  MIDNIGHT: { hours: [31, 27, 18, 9, 4, 1, 0, 1, 2, 2, 3, 4, 3, 5, 4, 3, 5, 6, 8, 9, 12, 17, 24, 29], peak: 0, part: "NIGHT_OWL" },
};

function sample(look: WrapLook, card: WrapCardKey | null, style: WrapStyle | null): MyWrap {
  const day = HOURS[style?.time ?? "GOLDEN_HOUR"];
  const songs = ["Sample song one", "A much longer sample song title", "Sample song three", "Sample song four", "Sample song five"];
  return {
    season: {
      id: "sample",
      name: "Corner Room Wrap 2026",
      starts_on: "2026-01-01",
      ends_on: "2026-12-31",
      year: 2026,
      opens_at: null,
      closes_at: null,
      fan_state: "OPEN",
      tagline: "Your 2026 in Corner Room",
      intro: "Step right up. This is what you played, bought and lived on Corner Room.",
      outro: "Thank you for listening. See you in the next one.",
      look,
      personal: !!style,
      dither: { style: "BAYER", cell: 3, motion: "LIVELY" },
      slide_seconds: 7,
      sharing: { on: true, show_name: true, show_link: true },
    },
    preview: false,
    person: { name: "Sample Listener", first_name: "Sample" },
    enough: true,
    min_listens: 1,
    cards: (card ? [card] : CARDS).map((key) => ({ key, title: null })),
    style,
    stats: {
      period: { starts_on: "2026-01-01", ends_on: "2026-12-31" },
      listens: 812,
      minutes: 2436,
      songs: 64,
      acts: 18,
      top_songs: songs.map((title, i) => ({ track_id: `sample-${i}`, title, act_id: null, act: "Sample act", listens: 90 - i * 12, minutes: 270 - i * 30 })),
      top_acts: ["Sample act", "Second act", "Third act", "Fourth act", "Fifth act"].map((name, i) => ({ act_id: `sample-act-${i}`, name, kind: "SOLO" as const, picture: null, listens: 120 - i * 20, songs: 8 - i })),
      fan_rank: { act_id: "sample-act-0", act: "Sample act", rank: 3, listeners: 240, top_percent: 2 },
      hours: day.hours,
      peak_hour: day.peak,
      day_part: day.part,
      week: Array.from({ length: 7 }, (_, d) => day.hours.map((n, h) => Math.round((n * (d > 3 ? 1.3 : 0.7) * (1 + ((h * 7 + d * 5) % 4))) / 12))),
      week_peak: { weekday: 4, hour: day.peak, listens: 13 },
      days_listened: 143,
      month_songs: [{ month: "2026-11", track_id: "sample-1", listens: 24, title: songs[1], act: "Sample act" }],
      months: [30, 42, 51, 38, 60, 72, 66, 81, 95, 88, 102, 87].map((listens, i) => ({ month: `2026-${String(i + 1).padStart(2, "0")}`, listens })),
      streak: { days: 12, from: "2026-03-01", to: "2026-03-12" },
      busiest_day: { day: "2026-08-14", listens: 31 },
      first_song: { track_id: "sample-2", day: "2026-01-03", title: songs[2], act: "Sample act" },
      new_songs: 23,
      new_acts: 6,
      new_act_names: ["Second act", "Third act"],
      bought: { songs: 7, releases: 2, preorders: 1, first: { kind: "TRACK", id: "sample-0", day: "2026-02-02", title: "Sample song one" } },
      events: {
        tickets: 3,
        events: 2,
        attended: 2,
        list: [
          { event_id: "sample-ev-1", title: "Sample night out", starts_at: "2026-05-10T14:00:00Z", has_poster: false, tickets: 2, attended: true },
          { event_id: "sample-ev-2", title: "Second sample show", starts_at: "2026-10-02T14:00:00Z", has_poster: false, tickets: 1, attended: true },
        ],
      },
      gifts: { given: 2, received: 1 },
      follows: 4,
    },
  };
}

function Board() {
  const q = useSearchParams();
  const look = (q.get("look")?.toUpperCase() as WrapLook) || "FAIRGROUND";
  const card = (q.get("card")?.toUpperCase() as WrapCardKey) || null;
  const act = q.get("act") ?? "0";
  const style = act === "none" ? null : (SAMPLE_STYLES[Number(act)] ?? SAMPLE_STYLES[0]);
  return <WrapStory wrap={sample(["MARQUEE", "CAROUSEL", "FAIRGROUND"].includes(look) ? look : "FAIRGROUND", card && CARDS.includes(card) ? card : null, style)} closeHref="/theme-kit" />;
}

export function WrapBoard() {
  return (
    <main data-module="wrap" className="wr-main">
      <Suspense>
        <Board />
      </Suspense>
    </main>
  );
}
