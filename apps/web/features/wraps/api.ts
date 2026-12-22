/* Corner Room Wrap (owner, 2026-11-28, D-WRAP-01). The API builds every number from what the person
 * really did and decides who may see what; the web app only tells the story and draws the share
 * picture. Platform staff run each Wrap from the staff console. */

import { apiFetch } from "@/lib/api/client";

export type WrapLook = "MARQUEE" | "CAROUSEL" | "FAIRGROUND";
export type WrapMotion = "LIVELY" | "CALM" | "STILL";
export type WrapDitherStyle = "BAYER" | "GRAIN";
export type WrapCardKey =
  | "INTRO"
  | "MINUTES"
  | "FIRST_SONG"
  | "TOP_SONG"
  | "TOP_SONGS"
  | "TOP_ACTS"
  | "FAN_RANK"
  | "CLOCK"
  | "WEEK"
  | "MONTHS"
  | "STREAK"
  | "DISCOVERY"
  | "COLLECTION"
  | "EVENTS"
  | "GIFTS"
  | "PERSONA"
  | "SUMMARY";
export type WrapStatus = "DRAFT" | "LIVE" | "ENDED";
export type WrapFanState = "OPEN" | "SOON" | "CLOSED";
export type WrapDayPart = "EARLY_BIRD" | "DAYTIME" | "SUNDOWN" | "NIGHT_OWL";

/* A listener's own look (owner, 2026-12-19, D-WRAP-03), worked out by the server from what they did. */
export type WrapRide = "CAROUSEL" | "FRONT_ROW" | "WANDERER" | "EVERLIGHT" | "KEEPER" | "GIVER" | "CROWD" | "SHOW";
export type WrapTime = "FIRST_LIGHT" | "MATINEE" | "GOLDEN_HOUR" | "MIDNIGHT";
export type WrapPalette = "LAMP" | "CREAM" | "GLOW" | "SKY" | "ICE" | "VIOLET";
export type WrapPattern = "RAYS" | "SPIRAL" | "BEAMS" | "TRAILS" | "LANTERNS" | "RINGS" | "BURSTS" | "WAVES";
export type WrapStyle = { ride: WrapRide; time: WrapTime; world: "ember" | "sky"; palette: WrapPalette; pattern: WrapPattern; seed: number };

export type WrapDither = { style: WrapDitherStyle; cell: number; motion: WrapMotion };
export type WrapSharing = { on: boolean; show_name: boolean; show_link: boolean };

export type WrapSeasonView = {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  year: number;
  opens_at: string | null;
  closes_at: string | null;
  fan_state: WrapFanState;
  tagline: string;
  intro: string | null;
  outro: string | null;
  look: WrapLook;
  /** Each listener gets their own colours, light and emblem; off: everyone gets `look`. */
  personal?: boolean;
  dither: WrapDither;
  slide_seconds: number;
  sharing: WrapSharing;
  /** Listed only because the viewer is staff (a draft, or not open yet). */
  staff_only?: boolean;
};

export type WrapSong = { track_id: string; title: string | null; act_id: string | null; act: string | null; listens: number; minutes: number };
export type WrapAct = { act_id: string; name: string | null; kind: "SOLO" | "BAND" | null; picture: string | null; listens: number; songs: number };
export type WrapEvent = { event_id: string; title: string; starts_at: string; has_poster: boolean; tickets: number; attended: boolean };

export type WrapStats = {
  period: { starts_on: string; ends_on: string };
  listens: number;
  minutes: number;
  songs: number;
  acts: number;
  top_songs: WrapSong[];
  top_acts: WrapAct[];
  fan_rank: { act_id: string; act: string | null; rank: number; listeners: number; top_percent: number } | null;
  hours: number[];
  peak_hour: number | null;
  day_part: WrapDayPart | null;
  months: { month: string; listens: number }[];
  /** Each month's most played song. */
  month_songs?: { month: string; track_id: string; listens: number; title: string | null; act: string | null }[];
  /** Listens by weekday (Monday first) and Dhaka hour. */
  week?: number[][];
  week_peak?: { weekday: number; hour: number; listens: number } | null;
  days_listened?: number;
  streak: { days: number; from: string; to: string } | null;
  busiest_day: { day: string; listens: number } | null;
  first_song: { track_id: string; day: string; title: string | null; act: string | null } | null;
  new_songs: number;
  new_acts: number;
  new_act_names: string[];
  bought: { songs: number; releases: number; preorders: number; first: { kind: "TRACK" | "RELEASE"; id: string; day: string; title: string | null } | null };
  events: { tickets: number; events: number; attended: number; list: WrapEvent[] };
  gifts: { given: number; received: number };
  follows: number;
};

export type WrapCard = { key: WrapCardKey; title: string | null };

export type MyWrap = {
  season: WrapSeasonView;
  /** Staff looking at it before fans can (built from their own listening, never kept). */
  preview: boolean;
  person: { name: string | null; first_name: string | null };
  enough: boolean;
  min_listens: number;
  cards: WrapCard[];
  /** Their own act and look; null when staff give everyone the same look. */
  style?: WrapStyle | null;
  stats: WrapStats;
};

export type WrapCountKind = "FINISHED" | "SHARED_SHEET" | "SHARED_SAVE" | "SHARED_LINK" | "PLAYED";

export async function fetchWraps(): Promise<WrapSeasonView[]> {
  const page = await apiFetch<{ items: WrapSeasonView[] }>("/api/v1/wraps", { retry: false });
  return page.items;
}

export function fetchMyWrap(id: string, preview = false): Promise<MyWrap> {
  return apiFetch<MyWrap>(`/api/v1/wraps/${encodeURIComponent(id)}${preview ? "?preview=true" : ""}`);
}

const json = { "Content-Type": "application/json" };

/** Counts only. Never throws: a count that doesn't land changes nothing for the person. */
export async function countWrap(id: string, kind: WrapCountKind): Promise<void> {
  try {
    await apiFetch<void>(`/api/v1/wraps/${encodeURIComponent(id)}/count`, { method: "POST", headers: json, body: JSON.stringify({ kind }), retry: false });
  } catch {
    /* counting is best effort */
  }
}

// --- staff -------------------------------------------------------------------------------------------

export type WrapCardSetting = { key: WrapCardKey; on: boolean; title: string | null };
export type WrapSettings = {
  tagline: string;
  intro: string | null;
  outro: string | null;
  look: WrapLook;
  personal: boolean;
  dither: WrapDither;
  slide_seconds: number;
  cards: WrapCardSetting[];
  rules: { min_listens: number; top_count: number; fan_rank_min_listeners: number };
  sharing: WrapSharing;
};

export type WrapNumbers = {
  built: number;
  opened: number;
  finished: number;
  shared_sheet: number;
  shared_save: number;
  shared_link: number;
  played: number;
};

export type StaffWrap = WrapSeasonView & {
  status: WrapStatus;
  version: number;
  settings: WrapSettings;
  transitions: WrapStatus[];
  went_live_at: string | null;
  ended_at: string | null;
  updated_at: string;
  numbers: WrapNumbers;
  days?: ({ day: string } & Omit<WrapNumbers, "built">)[];
  people_with_listens?: number;
  cleared?: number;
};

export type WrapOptions = {
  cards: WrapCardKey[];
  looks: WrapLook[];
  motions: WrapMotion[];
  dithers: WrapDitherStyle[];
  fill_ins: string[];
  limits: { top: [number, number]; cell: [number, number]; slide_seconds: [number, number]; period_days: number; title: number; words: number };
};

export function fetchStaffWraps(): Promise<{ items: StaffWrap[]; options: WrapOptions }> {
  return apiFetch("/api/v1/staff/wraps");
}

export function fetchStaffWrap(id: string): Promise<StaffWrap> {
  return apiFetch(`/api/v1/staff/wraps/${encodeURIComponent(id)}`);
}

export function createWrap(body: { name: string; starts_on: string; ends_on: string }): Promise<StaffWrap> {
  return apiFetch("/api/v1/staff/wraps", { method: "POST", headers: json, body: JSON.stringify(body) });
}

export type WrapUpdate = {
  version: number;
  name?: string;
  starts_on?: string;
  ends_on?: string;
  window?: { opens_at: string | null; closes_at: string | null };
  settings?: WrapSettings;
};

export function updateWrap(id: string, body: WrapUpdate): Promise<StaffWrap> {
  return apiFetch(`/api/v1/staff/wraps/${encodeURIComponent(id)}`, { method: "PUT", headers: json, body: JSON.stringify(body) });
}

export function transitionWrap(id: string, to: WrapStatus): Promise<StaffWrap> {
  return apiFetch(`/api/v1/staff/wraps/${encodeURIComponent(id)}/transition`, { method: "POST", headers: json, body: JSON.stringify({ to }) });
}

export function rebuildWrap(id: string): Promise<StaffWrap> {
  return apiFetch(`/api/v1/staff/wraps/${encodeURIComponent(id)}/rebuild`, { method: "POST" });
}

export function deleteWrap(id: string): Promise<void> {
  return apiFetch(`/api/v1/staff/wraps/${encodeURIComponent(id)}`, { method: "DELETE" });
}

// --- Corner Room's own Wrap (owner, 2026-11-29, D-WRAP-02) ----------------------------------------
/* The platform's look back at a period, built by the server's engine from everything that happened
 * on Corner Room. Counts only; never money and never a fan named. */

export type CrWrapCardKey =
  | "INTRO"
  | "LISTENING"
  | "TOP_SONG"
  | "TOP_SONGS"
  | "TOP_ACTS"
  | "BREAKOUT"
  | "NEW_MUSIC"
  | "CLOCK"
  | "MONTHS"
  | "BUSIEST_DAY"
  | "COMMUNITY"
  | "COLLECTION"
  | "EVENTS"
  | "GIFTS"
  | "SUMMARY";

export type CrWrapSong = {
  track_id: string;
  title: string | null;
  act_id: string | null;
  act: string | null;
  /** Counted listens plus `earlier`, as the song page counts them. */
  listens: number;
  /** Plays from before listen counting began (D-LISTEN-02), when the period reaches back before it. */
  earlier?: number;
  /** People counted since listen counting began. */
  listeners: number;
  minutes: number;
};
export type CrWrapAct = { act_id: string; name: string | null; kind: "SOLO" | "BAND" | null; picture: string | null; listens: number; listeners: number; songs: number };

export type CrWrapStats = {
  period: { starts_on: string; ends_on: string };
  /** Counted listens plus `earlier_plays`, as the song page counts them (D-LISTEN-02). */
  listens: number;
  /** Listens counted one by one since `counting_began`; hours, weekdays and months hold only these. Missing on Wraps built before 2026-11-29. */
  counted_listens?: number;
  /** Plays from before listen counting began, added when the period reaches back before it. */
  earlier_plays?: number;
  counting_began?: string;
  minutes: number;
  listeners: number;
  songs: number;
  acts: number;
  top_songs: CrWrapSong[];
  top_acts: CrWrapAct[];
  hours: number[];
  peak_hour: number | null;
  day_part: WrapDayPart | null;
  weekdays: number[];
  months: { month: string; listens: number }[];
  song_of_month: { month: string; track_id: string; listens: number; title: string | null; act: string | null }[];
  busiest_day: { day: string; listens: number } | null;
  new_listeners: number;
  breakout: { act_id: string; new_listeners: number; name: string | null; kind: "SOLO" | "BAND" | null; picture: string | null } | null;
  new_music: { releases: number; list: { release_id: string; title: string; act_id: string | null; act: string | null; released_on: string; listens: number }[] };
  bought: {
    songs: number;
    releases: number;
    /** Songs plus releases: every time music was bought. Missing on Wraps built before 2026-11-29. */
    items?: number;
    orders: number;
    buyers: number;
    preorders: number;
    most_bought: { kind: "TRACK" | "RELEASE"; id: string; count: number; title: string | null; act: string | null } | null;
  };
  events: { events: number; tickets: number; checked_in: number };
  gifts: { fan: number; music: number };
  community: { accounts: number; follows: number };
  previews: { plays: number; full: number };
};

export type CrWrapCard = { key: CrWrapCardKey; title: string | null };

export type CrWrap = {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  year: number;
  tagline: string;
  intro: string | null;
  outro: string | null;
  look: WrapLook;
  dither: WrapDither;
  slide_seconds: number;
  built_at: string | null;
  complete: boolean;
  cards: CrWrapCard[];
  stats: CrWrapStats;
  preview?: boolean;
};

export type CrWrapCountKind = "OPENED" | "FINISHED" | "SHARED_LINK";

export async function fetchFeaturedCrWrap(): Promise<CrWrap | null> {
  const page = await apiFetch<{ item: CrWrap | null }>("/api/v1/corner-room-wrap", { retry: false });
  return page.item;
}

export function fetchCrWrap(id: string, preview = false): Promise<CrWrap> {
  return apiFetch<CrWrap>(`/api/v1/corner-room-wraps/${encodeURIComponent(id)}${preview ? "?preview=true" : ""}`);
}

/** Counts only. Never throws. */
export async function countCrWrap(id: string, kind: CrWrapCountKind): Promise<void> {
  try {
    await apiFetch<void>(`/api/v1/corner-room-wraps/${encodeURIComponent(id)}/count`, { method: "POST", headers: json, body: JSON.stringify({ kind }), retry: false });
  } catch {
    /* counting is best effort */
  }
}

export type CrBuildState = "IDLE" | "QUEUED" | "BUILDING" | "FAILED";
export type CrCheck = { key: string; ok: boolean; words: string };
export type CrWrapSettings = {
  tagline: string;
  intro: string | null;
  outro: string | null;
  look: WrapLook;
  dither: WrapDither;
  slide_seconds: number;
  top_count: number;
  cards: { key: CrWrapCardKey; on: boolean; title: string | null }[];
};

export type StaffCrWrap = {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  version: number;
  settings: CrWrapSettings;
  built: boolean;
  built_period: { starts_on: string; ends_on: string } | null;
  built_at: string | null;
  build_ms: number | null;
  complete: boolean;
  checks: CrCheck[];
  checks_passed: boolean;
  build_state: CrBuildState;
  build_asked_at: string | null;
  build_error: string | null;
  auto_build: boolean;
  auto_feature: boolean;
  featured: boolean;
  featured_at: string | null;
  feature_until: string | null;
  shown: boolean;
  period_over: boolean;
  can_build: boolean;
  headline: { listens: number; minutes: number; listeners: number; top_song: { title: string | null; act: string | null } | null } | null;
  updated_at: string;
  numbers: { opened: number; finished: number; shared_link: number };
  stats?: CrWrapStats | null;
};

export type CrWrapOptions = {
  cards: CrWrapCardKey[];
  looks: WrapLook[];
  motions: WrapMotion[];
  dithers: WrapDitherStyle[];
  limits: WrapOptions["limits"];
  refresh_hours: number;
};

export function fetchStaffCrWraps(): Promise<{ items: StaffCrWrap[]; options: CrWrapOptions }> {
  return apiFetch("/api/v1/staff/corner-room-wraps");
}

export function fetchStaffCrWrap(id: string): Promise<StaffCrWrap> {
  return apiFetch(`/api/v1/staff/corner-room-wraps/${encodeURIComponent(id)}`);
}

export function createCrWrap(body: { name: string; starts_on: string; ends_on: string; auto_build: boolean; auto_feature: boolean; generate: boolean }): Promise<StaffCrWrap> {
  return apiFetch("/api/v1/staff/corner-room-wraps", { method: "POST", headers: json, body: JSON.stringify(body) });
}

export type CrWrapUpdate = {
  version: number;
  name?: string;
  starts_on?: string;
  ends_on?: string;
  settings?: CrWrapSettings;
  auto_build?: boolean;
  auto_feature?: boolean;
};

export function updateCrWrap(id: string, body: CrWrapUpdate): Promise<StaffCrWrap> {
  return apiFetch(`/api/v1/staff/corner-room-wraps/${encodeURIComponent(id)}`, { method: "PUT", headers: json, body: JSON.stringify(body) });
}

export function generateCrWrap(id: string): Promise<StaffCrWrap> {
  return apiFetch(`/api/v1/staff/corner-room-wraps/${encodeURIComponent(id)}/generate`, { method: "POST" });
}

export function featureCrWrap(id: string, until: string | null): Promise<StaffCrWrap> {
  return apiFetch(`/api/v1/staff/corner-room-wraps/${encodeURIComponent(id)}/feature`, { method: "POST", headers: json, body: JSON.stringify({ until }) });
}

export function unfeatureCrWrap(id: string): Promise<StaffCrWrap> {
  return apiFetch(`/api/v1/staff/corner-room-wraps/${encodeURIComponent(id)}/unfeature`, { method: "POST" });
}

export function deleteCrWrap(id: string): Promise<void> {
  return apiFetch(`/api/v1/staff/corner-room-wraps/${encodeURIComponent(id)}`, { method: "DELETE" });
}
