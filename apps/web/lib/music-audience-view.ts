/**
 * Music audience for staff (owner, 2026-11-29, D-AUDIENCE-01): one song's or release's audience,
 * ranked by what staff choose and narrowed by filters. Pure helpers: words, sorting, filtering,
 * the per-day series and the CSV. The server counts and adds up every number; nothing here
 * computes money (sorting by an amount the server gave is not computing it).
 */

import type { StatusTone } from "@/lib/format/status";

export type MusicKind = "track" | "release";

export type Touchpoint = "LISTENED" | "OWNS" | "BOUGHT" | "GAVE_GIFT" | "LIKED" | "SAVED" | "IN_PLAYLIST" | "FOLLOWS_ACT";
export type OwnedHow = "BOUGHT" | "PRESALE" | "GIFT" | "MUSIC_GIFT" | "CREDIT" | "STAFF";

export type AudiencePerson = {
  key: string;
  user_id: string;
  name: string | null;
  email: string | null;
  picture_url: string | null;
  account_types: string[];
  listens: number;
  listened_ms: number;
  first_listen_at: string | null;
  last_listen_at: string | null;
  owns: boolean;
  how: OwnedHow | null;
  owned_since: string | null;
  paid_orders: number;
  bought_for_self: boolean;
  spent: Record<string, number>;
  unfinished: number;
  gifts_given: number;
  gift_received: boolean;
  liked: boolean;
  saved: boolean;
  playlists: number;
  follows_act: boolean;
  touchpoints: Touchpoint[];
  last_activity_at: string | null;
};

export type MusicAudience = {
  music: { kind: MusicKind; id: string; title: string; songs: number; release_ids: string[]; act_id: string | null; act_name: string | null };
  summary: {
    people: number;
    listeners: number;
    listens: number;
    listened_ms: number;
    owners: number;
    buyers: number;
    gift_givers: number;
    unfinished: number;
    liked: number;
    in_playlists: number;
    follow_act: number;
  };
  daily: { day: string; listens: number; buys: number }[];
  days: number;
  people: AudiencePerson[];
  truncated: boolean;
};

// ---------- which music (in the address: ?music=track:<id>) ----------

export function readMusicParam(value: string | null | undefined): { kind: MusicKind; id: string } | null {
  const m = /^(track|release):([0-9a-fA-F-]{36})$/.exec((value ?? "").trim());
  return m ? { kind: m[1] as MusicKind, id: m[2] } : null;
}

export function musicParam(kind: MusicKind, id: string): string {
  return `${kind}:${id}`;
}

// ---------- words ----------

export const TOUCHPOINT_LABEL: Record<Touchpoint, string> = {
  LISTENED: "Listened",
  OWNS: "Owns it",
  BOUGHT: "Bought it",
  GAVE_GIFT: "Gave it as a gift",
  LIKED: "Liked",
  SAVED: "Saved",
  IN_PLAYLIST: "In a playlist",
  FOLLOWS_ACT: "Follows the act",
};
export const TOUCHPOINTS = Object.keys(TOUCHPOINT_LABEL) as Touchpoint[];

export const HOW_LABEL: Record<OwnedHow, string> = {
  BOUGHT: "Bought",
  PRESALE: "Pre-sale",
  GIFT: "Gift from a fan",
  MUSIC_GIFT: "Gift from the act",
  CREDIT: "Gift credit",
  STAFF: "Given by staff",
};

export function howTone(how: OwnedHow | null): StatusTone {
  if (!how) return "neutral";
  return how === "BOUGHT" || how === "PRESALE" || how === "CREDIT" ? "positive" : how === "STAFF" ? "neutral" : "accent";
}

/** "1 h 4 min", "12 min", "40 s"; "None" for nothing. */
export function listenTime(ms: number): string {
  const sec = Math.round(Math.max(0, ms) / 1000);
  if (sec === 0) return "None";
  if (sec < 60) return `${sec} s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} h ${rest} min` : `${h} h`;
}

export function personName(p: { name: string | null; email: string | null }): string {
  return p.name?.trim() || p.email?.split("@")[0] || "No name";
}

// ---------- ranking ----------

export type SortKey = "listens" | "listened_ms" | "spent" | "touchpoints" | "gifts_given" | "recent";

export const SORTS: { key: SortKey; label: string; hint: string }[] = [
  { key: "listens", label: "Listens", hint: "Counted listens" },
  { key: "listened_ms", label: "Listening time", hint: "Time really heard" },
  { key: "spent", label: "Spent", hint: "Paid for it, for themselves or as gifts" },
  { key: "touchpoints", label: "Touchpoints", hint: "How many different ways they engaged" },
  { key: "gifts_given", label: "Gifts given", hint: "People they gave it to" },
  { key: "recent", label: "Most recent", hint: "Latest thing they did with it" },
];

/** The currency most people spent in, so "Spent" sorts by one currency, never a mix. */
export function mainCurrency(people: readonly AudiencePerson[]): string | null {
  const seen = new Map<string, number>();
  for (const p of people) for (const c of Object.keys(p.spent)) seen.set(c, (seen.get(c) ?? 0) + 1);
  let best: string | null = null;
  for (const [c, n] of seen) if (best === null || n > (seen.get(best) ?? 0)) best = c;
  return best;
}

/** The value a person ranks by (the server's numbers, read as they are). */
export function sortValue(p: AudiencePerson, sort: SortKey, currency: string | null): number {
  if (sort === "listens") return p.listens;
  if (sort === "listened_ms") return p.listened_ms;
  if (sort === "spent") return currency ? (p.spent[currency] ?? 0) : 0;
  if (sort === "touchpoints") return p.touchpoints.length;
  if (sort === "gifts_given") return p.gifts_given;
  return p.last_activity_at ? new Date(p.last_activity_at).getTime() : 0;
}

export type FilterKey =
  | "OWNS"
  | "NOT_OWNS"
  | "BOUGHT"
  | "GIFT_RECEIVED"
  | "GAVE_GIFT"
  | "LISTENED"
  | "NOT_LISTENED"
  | "LIKED"
  | "IN_PLAYLIST"
  | "FOLLOWS_ACT"
  | "UNFINISHED";

export const FILTERS: { key: FilterKey; label: string; test: (p: AudiencePerson) => boolean }[] = [
  { key: "OWNS", label: "Own it", test: (p) => p.owns },
  { key: "NOT_OWNS", label: "Don't own it", test: (p) => !p.owns },
  { key: "BOUGHT", label: "Bought it", test: (p) => p.bought_for_self },
  { key: "GIFT_RECEIVED", label: "Got it as a gift", test: (p) => p.gift_received || p.how === "MUSIC_GIFT" },
  { key: "GAVE_GIFT", label: "Gave it as a gift", test: (p) => p.gifts_given > 0 },
  { key: "LISTENED", label: "Listened", test: (p) => p.listens > 0 },
  { key: "NOT_LISTENED", label: "Never listened", test: (p) => p.listens === 0 },
  { key: "LIKED", label: "Liked or saved", test: (p) => p.liked || p.saved },
  { key: "IN_PLAYLIST", label: "In a playlist", test: (p) => p.playlists > 0 },
  { key: "FOLLOWS_ACT", label: "Follow the act", test: (p) => p.follows_act },
  { key: "UNFINISHED", label: "Opened checkout, didn't pay", test: (p) => p.unfinished > 0 && p.paid_orders === 0 },
];

export function filterCount(people: readonly AudiencePerson[], key: FilterKey): number {
  const f = FILTERS.find((x) => x.key === key);
  return f ? people.filter(f.test).length : 0;
}

/** Everyone who passes every chosen filter and the search, ranked by `sort` (ties: most recent). */
export function rankPeople(
  people: readonly AudiencePerson[],
  { sort, filters, q, minListens = 0 }: { sort: SortKey; filters: readonly FilterKey[]; q: string; minListens?: number },
): AudiencePerson[] {
  const tests = FILTERS.filter((f) => filters.includes(f.key)).map((f) => f.test);
  const needle = q.trim().toLowerCase();
  const currency = mainCurrency(people);
  return people
    .filter((p) => tests.every((t) => t(p)))
    .filter((p) => p.listens >= minListens)
    .filter((p) => !needle || `${p.name ?? ""} ${p.email ?? ""}`.toLowerCase().includes(needle))
    .sort((a, b) => {
      const d = sortValue(b, sort, currency) - sortValue(a, sort, currency);
      if (d !== 0) return d;
      return sortValue(b, "recent", currency) - sortValue(a, "recent", currency);
    });
}

/** How full a person's bar is against the top value shown, 0 to 1 (drawing only). */
export function barShare(value: number, top: number): number {
  return top > 0 ? Math.min(1, Math.max(0, value / top)) : 0;
}

// ---------- the per-day chart ----------

/** Every day of the window, oldest first, with zeros where nothing happened (Dhaka days). */
export function fillDays(daily: MusicAudience["daily"], days: number, today: string): { day: string; listens: number; buys: number }[] {
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const end = new Date(`${today}T00:00:00Z`).getTime();
  const out = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const day = new Date(end - i * 86_400_000).toISOString().slice(0, 10);
    const hit = byDay.get(day);
    out.push({ day, listens: hit?.listens ?? 0, buys: hit?.buys ?? 0 });
  }
  return out;
}

/** Today's date in Dhaka (D-TIME-01), as the server's listen days are. */
export function dhakaToday(now: Date): string {
  return new Date(now.getTime() + 6 * 3_600_000).toISOString().slice(0, 10);
}

// ---------- CSV ----------

function cell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function major(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${sign}${Math.trunc(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** The people shown, in their order, as a spreadsheet (formula-safe cells, BOM for Bangla). */
export function audienceCsv(rows: readonly AudiencePerson[]): string {
  const currencies = [...new Set(rows.flatMap((r) => Object.keys(r.spent)))].sort();
  const header = [
    "Rank",
    "Name",
    "Email",
    "Counted listens",
    "Listening minutes",
    "Owns it",
    "How",
    ...currencies.map((c) => `Spent (${c})`),
    "Paid orders",
    "Opened checkout, didn't pay",
    "Gifts given",
    "Liked",
    "Saved",
    "Playlists",
    "Follows the act",
    "Touchpoints",
    "Last activity",
  ];
  const lines = rows.map((r, i) => [
    i + 1,
    r.name,
    r.email,
    r.listens,
    Math.round(r.listened_ms / 60000),
    r.owns ? "Yes" : "No",
    r.how ? HOW_LABEL[r.how] : "",
    ...currencies.map((c) => (r.spent[c] !== undefined ? major(r.spent[c]) : "")),
    r.paid_orders,
    r.unfinished,
    r.gifts_given,
    r.liked ? "Yes" : "No",
    r.saved ? "Yes" : "No",
    r.playlists,
    r.follows_act ? "Yes" : "No",
    r.touchpoints.map((t) => TOUCHPOINT_LABEL[t]).join("; "),
    r.last_activity_at ? r.last_activity_at.slice(0, 10) : "",
  ]);
  return "﻿" + [header, ...lines].map((line) => line.map(cell).join(",")).join("\r\n") + "\r\n";
}

// ---------- the picker ----------

export type PickItem = { kind: MusicKind; id: string; title: string; act: string | null };

/** Songs and releases whose title or act holds every typed word; releases first on a tie. */
export function searchPicks(items: readonly PickItem[], q: string, max = 12): PickItem[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return items.slice(0, max);
  const hits = items.filter((it) => {
    const text = `${it.title} ${it.act ?? ""}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const starts = (it: PickItem) => (it.title.toLowerCase().startsWith(words[0]) ? 0 : 1);
  return hits.sort((a, b) => starts(a) - starts(b) || (a.kind === b.kind ? 0 : a.kind === "release" ? -1 : 1)).slice(0, max);
}
