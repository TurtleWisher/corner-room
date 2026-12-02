/* Corner Room's own Wrap (owner, 2026-11-29, D-WRAP-02): words for the platform's look back and for
 * the staff page that runs its engine. The server counts and checks every number and decides which
 * cards have something to say; these only word and order them. */

import type { CrBuildState, CrWrap, CrWrapCardKey, CrWrapStats, StaffCrWrap } from "@/features/wraps/api";
import { formatCount } from "@/lib/format/count";

export const CR_CARD_WORDS: Record<CrWrapCardKey, { name: string; headline: string; about: string }> = {
  INTRO: { name: "Opening", headline: "Corner Room's {year}", about: "The Wrap's name, tagline and opening words." },
  LISTENING: { name: "Listening", headline: "Everything we played", about: "Minutes heard, listens, listeners, songs and acts." },
  TOP_SONG: { name: "Song of the year", headline: "The song of the year", about: "The most heard song, as a record." },
  TOP_SONGS: { name: "Top songs", headline: "Corner Room's top songs", about: "The most heard songs, ranked, with their listeners." },
  TOP_ACTS: { name: "Top acts", headline: "The acts on our stage", about: "The artists and bands heard most." },
  BREAKOUT: { name: "Breakout", headline: "The breakout act", about: "The act the most people heard for the first time." },
  NEW_MUSIC: { name: "New music", headline: "New music, out now", about: "Releases that came out in the period." },
  CLOCK: { name: "Listening clock", headline: "Corner Room's hour", about: "The hours everyone listens most, Dhaka time." },
  MONTHS: { name: "Months", headline: "The year, month by month", about: "Listens per month and each month's song." },
  BUSIEST_DAY: { name: "Busiest day", headline: "The day we listened most", about: "The busiest day and the busiest day of the week." },
  COMMUNITY: { name: "Community", headline: "More of us", about: "New listeners, new accounts and follows." },
  COLLECTION: { name: "Collection", headline: "Music people kept", about: "Every time music was bought, as releases and songs on their own, buyers and pre-orders. Never money." },
  EVENTS: { name: "Events", headline: "Nights out", about: "Events held, tickets and check-ins." },
  GIFTS: { name: "Gifts", headline: "Music passed on", about: "Fan gifts and music gifts given." },
  SUMMARY: { name: "The Wrap", headline: "Corner Room Wrap {year}", about: "Everything on one card." },
};

export const CR_FILL_INS = ["{year}", "{minutes}", "{listens}", "{listeners}", "{top_song}", "{top_act}"] as const;

/** Replace fill-ins with the Wrap's own numbers; a missing name reads as plain words, never a brace. */
export function crFill(text: string, year: number, stats: Pick<CrWrapStats, "minutes" | "listens" | "listeners" | "top_songs" | "top_acts"> | null): string {
  const values: Record<string, string> = {
    "{year}": String(year),
    "{minutes}": formatCount(stats?.minutes ?? 0),
    "{listens}": formatCount(stats?.listens ?? 0),
    "{listeners}": formatCount(stats?.listeners ?? 0),
    "{top_song}": stats?.top_songs?.[0]?.title || "the top song",
    "{top_act}": stats?.top_acts?.[0]?.name || "the top act",
  };
  return text.replace(/\{[a-z_]+\}/g, (m) => values[m] ?? m);
}

export function crHeadline(key: CrWrapCardKey, title: string | null, wrap: Pick<CrWrap, "year" | "stats">): string {
  return crFill(title?.trim() || CR_CARD_WORDS[key].headline, wrap.year, wrap.stats);
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** The weekday with the most listens (Monday first on a tie), or null with none. */
export function busiestWeekday(weekdays: number[]): { name: string; listens: number } | null {
  if (!weekdays.some((n) => n > 0)) return null;
  let best = 0;
  weekdays.forEach((n, i) => {
    if (n > weekdays[best]) best = i;
  });
  return { name: WEEKDAYS[best], listens: weekdays[best] };
}

export function dayLabel(day: string): string {
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

/** "27 October 2026": the day listen counting began, as the cards name it. */
export function countingDay(day: string | null | undefined): string {
  if (!day) return "Not available";
  return new Date(`${day}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
}

/** The line under a total that holds plays from before counting began (D-LISTEN-02); null when
 * there are none, so the card says nothing extra. */
export function earlierLine(earlier: number | null | undefined, began: string | null | undefined): string | null {
  if (!earlier) return null;
  return `Includes ${formatCount(earlier)} ${earlier === 1 ? "play" : "plays"} from before listen counting began on ${countingDay(began)}.`;
}

/** Every time music was bought: songs bought on their own plus releases. Wraps built before
 * 2026-11-29 have no `items`, so the two server counts are added for them. */
export function boughtTimes(bought: CrWrapStats["bought"]): number {
  return bought.items ?? bought.songs + bought.releases;
}

/** A share of a whole, as a whole percent for words ("62%"); never above 100. */
export function percentOf(part: number, whole: number): string {
  if (!whole) return "0%";
  return `${Math.min(100, Math.round((part * 100) / whole))}%`;
}

// --- the staff page ---------------------------------------------------------------------------------

export const BUILD_WORDS: Record<CrBuildState, { name: string; line: string }> = {
  IDLE: { name: "Ready", line: "The engine isn't building anything for this Wrap." },
  QUEUED: { name: "Waiting to build", line: "The engine picks it up within half a minute." },
  BUILDING: { name: "Building", line: "Counting everything in one snapshot of the database. The numbers on Corner Room stay as they are until it finishes." },
  FAILED: { name: "Didn't build", line: "The engine stopped. Generate it again; the numbers on Corner Room didn't change." },
};

/** Whether the staff page should keep asking for news (a build is on its way). */
export function buildRunning(w: Pick<StaffCrWrap, "build_state">): boolean {
  return w.build_state === "QUEUED" || w.build_state === "BUILDING";
}

/** One line on where this Wrap stands, in the order an admin would ask. */
export function standing(w: StaffCrWrap, when: (iso: string) => string): string {
  if (w.shown) return w.feature_until ? `On Corner Room until ${when(w.feature_until)}.` : "On Corner Room until you remove it.";
  if (w.featured) return "Featured, but its time has passed, so Corner Room no longer shows it.";
  if (!w.built) return w.can_build ? "Not generated yet." : "Its period hasn't started. It can build itself once the period ends.";
  if (!w.checks_passed) return "Its numbers didn't pass the engine's checks. Generate it again.";
  return "Generated, not on Corner Room. Feature it when you're ready.";
}

/** What the automatic engine will do next for this Wrap, in plain words. */
export function autoLine(w: Pick<StaffCrWrap, "auto_build" | "auto_feature" | "period_over" | "complete" | "featured">, refreshHours: number): string {
  const parts: string[] = [];
  if (w.auto_build && !w.complete) parts.push(w.period_over ? "It builds its final numbers now that the period is over." : "It builds its final numbers by itself the day after the period ends.");
  if (w.auto_build && w.complete) parts.push("Its final numbers are built.");
  if (w.auto_feature && !w.featured) parts.push("Once the final numbers pass every check, it features itself on Corner Room, replacing any other.");
  if (w.featured && !w.period_over) parts.push(`While featured and still running, it refreshes every ${refreshHours} hours.`);
  return parts.join(" ") || "Nothing happens by itself. Generate and feature it by hand.";
}

export function buildTime(ms: number | null): string {
  if (ms === null) return "Not available";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

/** The staff's own preview link (never shown to fans). */
export function previewHref(id: string): string {
  return `/wrap/corner-room?id=${encodeURIComponent(id)}`;
}
