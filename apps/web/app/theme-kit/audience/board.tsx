"use client";

import { MusicAudienceView } from "@/components/staff/music-audience";
import { MusicPicker } from "@/components/staff/music-picker";
import type { AudiencePerson, MusicAudience, Touchpoint } from "@/lib/music-audience-view";

/* SAMPLE CONTENT ONLY: invented people and numbers for the developer board. */
const NOW = new Date("2026-11-29T12:00:00Z");
const ago = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

const NAMES = [
  "Nadia Rahman", "Tanvir Ahmed", "Farhana Kabir", "Imran Hossain", "Sadia Islam", "Rafi Chowdhury", "Mehnaz Akter", "Arif Hasan",
  "Lamia Sultana", "Sabbir Khan", "Tasnim Jahan", "Rakib Uddin", "Nusrat Faria", "Mahin Alam", "Ayesha Siddiqua", "Shuvo Das",
];

function person(i: number): AudiencePerson {
  const listens = Math.max(0, Math.round(64 / (i + 1) + (i % 3) * 2 - (i > 12 ? 6 : 0)));
  const owns = i % 5 !== 3;
  const bought = owns && i % 4 !== 1;
  const row: AudiencePerson = {
    key: `u-${i}`,
    user_id: `u-${i}`,
    name: NAMES[i],
    email: `${NAMES[i].toLowerCase().replace(/\s+/g, ".")}@example.com`,
    picture_url: null,
    account_types: ["fan"],
    listens: owns ? listens : 0,
    listened_ms: (owns ? listens : 0) * 214_000,
    first_listen_at: owns ? ago(24 * 30) : null,
    last_listen_at: owns ? ago(i * 5 + 1) : null,
    owns,
    how: owns ? (i % 4 === 1 ? "GIFT" : i % 7 === 2 ? "PRESALE" : "BOUGHT") : null,
    owned_since: owns ? ago(24 * (30 - i)) : null,
    paid_orders: bought ? 1 + (i % 3 === 0 ? 1 : 0) : 0,
    bought_for_self: bought,
    spent: bought ? { BDT: 11400 * (1 + (i % 3 === 0 ? 1 : 0)) } : {},
    unfinished: owns ? 0 : 1,
    gifts_given: i % 3 === 0 ? 1 + (i % 2) : 0,
    gift_received: owns && i % 4 === 1,
    liked: i % 2 === 0,
    saved: i % 5 === 0,
    playlists: i % 3 === 1 ? 1 : 0,
    follows_act: i % 2 === 1 || i < 3,
    touchpoints: [],
    last_activity_at: ago(i * 5 + 1),
  };
  const t: Touchpoint[] = [];
  if (row.listens) t.push("LISTENED");
  if (row.owns) t.push("OWNS");
  if (row.bought_for_self) t.push("BOUGHT");
  if (row.gifts_given) t.push("GAVE_GIFT");
  if (row.liked) t.push("LIKED");
  if (row.saved) t.push("SAVED");
  if (row.playlists) t.push("IN_PLAYLIST");
  if (row.follows_act) t.push("FOLLOWS_ACT");
  row.touchpoints = t;
  return row;
}

const PEOPLE = NAMES.map((_, i) => person(i));
const DAILY = Array.from({ length: 90 }, (_, k) => {
  const day = new Date(NOW.getTime() + 6 * 3_600_000 - (89 - k) * 86_400_000).toISOString().slice(0, 10);
  const wave = Math.round(18 + 14 * Math.sin(k / 6) + (k > 70 ? 22 : 0) + ((k * 7) % 5));
  return { day, listens: Math.max(0, wave), buys: k % 9 === 0 || k > 84 ? 1 + (k % 2) : 0 };
});

const DATA: MusicAudience = {
  music: { kind: "track", id: "00000000-0000-4000-8000-000000000001", title: "Sample Song", songs: 1, release_ids: [], act_id: null, act_name: "Sample Band" },
  summary: {
    people: PEOPLE.length,
    listeners: PEOPLE.filter((p) => p.listens).length,
    listens: PEOPLE.reduce((n, p) => n + p.listens, 0),
    listened_ms: PEOPLE.reduce((n, p) => n + p.listened_ms, 0),
    owners: PEOPLE.filter((p) => p.owns).length,
    buyers: PEOPLE.filter((p) => p.bought_for_self).length,
    gift_givers: PEOPLE.filter((p) => p.gifts_given).length,
    unfinished: PEOPLE.filter((p) => p.unfinished && !p.paid_orders).length,
    liked: PEOPLE.filter((p) => p.liked).length,
    in_playlists: PEOPLE.filter((p) => p.playlists).length,
    follow_act: PEOPLE.filter((p) => p.follows_act).length,
  },
  daily: DAILY,
  days: 90,
  people: PEOPLE,
  truncated: false,
};

export function AudienceKitBoard() {
  return (
    <MusicAudienceView
      data={DATA}
      now={NOW}
      picker={
        <MusicPicker
          items={[
            { kind: "track", id: "00000000-0000-4000-8000-000000000001", title: "Sample Song", act: "Sample Band" },
            { kind: "release", id: "00000000-0000-4000-8000-000000000002", title: "Sample Release", act: "Sample Band" },
            { kind: "track", id: "00000000-0000-4000-8000-000000000003", title: "Another Sample Song", act: "Sample Artist" },
          ]}
          current={{ kind: "track", id: "00000000-0000-4000-8000-000000000001", title: "Sample Song", act: "Sample Band" }}
          onPick={() => undefined}
        />
      }
    />
  );
}
