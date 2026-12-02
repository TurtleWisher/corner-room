import { describe, expect, it } from "vitest";

import {
  audienceCsv,
  barShare,
  dhakaToday,
  fillDays,
  filterCount,
  listenTime,
  mainCurrency,
  musicParam,
  rankPeople,
  readMusicParam,
  searchPicks,
  type AudiencePerson,
} from "./music-audience-view";

function p(patch: Partial<AudiencePerson> & { key: string }): AudiencePerson {
  return {
    user_id: patch.key,
    name: null,
    email: `${patch.key}@example.com`,
    picture_url: null,
    account_types: ["fan"],
    listens: 0,
    listened_ms: 0,
    first_listen_at: null,
    last_listen_at: null,
    owns: false,
    how: null,
    owned_since: null,
    paid_orders: 0,
    bought_for_self: false,
    spent: {},
    unfinished: 0,
    gifts_given: 0,
    gift_received: false,
    liked: false,
    saved: false,
    playlists: 0,
    follows_act: false,
    touchpoints: [],
    last_activity_at: null,
    ...patch,
  };
}

const PEOPLE = [
  p({ key: "a", name: "Nadia", listens: 40, listened_ms: 4_000_000, owns: true, bought_for_self: true, paid_orders: 1, spent: { BDT: 11400 }, touchpoints: ["LISTENED", "OWNS", "BOUGHT"], last_activity_at: "2026-11-20T10:00:00Z" }),
  p({ key: "b", name: "Tanvir", listens: 12, listened_ms: 9_000_000, owns: true, how: "GIFT", gift_received: true, touchpoints: ["LISTENED", "OWNS", "LIKED", "FOLLOWS_ACT"], liked: true, follows_act: true, last_activity_at: "2026-11-28T10:00:00Z" }),
  p({ key: "c", name: "Imran", unfinished: 1, last_activity_at: "2026-11-29T09:00:00Z" }),
  p({ key: "d", name: "Sadia", gifts_given: 3, paid_orders: 1, spent: { BDT: 34200 }, touchpoints: ["GAVE_GIFT"], last_activity_at: "2026-11-01T10:00:00Z" }),
];

describe("which music is shown", () => {
  it("reads and writes the address part, refusing anything else", () => {
    const id = "0f6e1a52-0000-4000-8000-000000000002";
    expect(readMusicParam(musicParam("release", id))).toEqual({ kind: "release", id });
    expect(readMusicParam("album:" + id)).toBeNull();
    expect(readMusicParam(null)).toBeNull();
  });

  it("finds songs and releases by every typed word, titles that start with it first", () => {
    const items = [
      { kind: "track" as const, id: "1", title: "Meghe Dhaka", act: "MIZULS" },
      { kind: "release" as const, id: "2", title: "Chaya Pore", act: "MIZULS" },
      { kind: "track" as const, id: "3", title: "Arek Fagun", act: "Other Act" },
    ];
    expect(searchPicks(items, "mizuls chaya").map((i) => i.id)).toEqual(["2"]);
    expect(searchPicks(items, "a").length).toBe(3);
    expect(searchPicks(items, "arek")[0].id).toBe("3");
  });
});

describe("ranking an audience", () => {
  it("ranks by the chosen number, ties to the most recent", () => {
    expect(rankPeople(PEOPLE, { sort: "listens", filters: [], q: "" }).map((r) => r.key)).toEqual(["a", "b", "c", "d"]);
    expect(rankPeople(PEOPLE, { sort: "listened_ms", filters: [], q: "" })[0].key).toBe("b");
    expect(rankPeople(PEOPLE, { sort: "spent", filters: [], q: "" }).map((r) => r.key).slice(0, 2)).toEqual(["d", "a"]);
    expect(rankPeople(PEOPLE, { sort: "touchpoints", filters: [], q: "" })[0].key).toBe("b");
    expect(rankPeople(PEOPLE, { sort: "recent", filters: [], q: "" })[0].key).toBe("c");
  });

  it("applies every chosen filter, the search and a least number of listens", () => {
    expect(rankPeople(PEOPLE, { sort: "listens", filters: ["OWNS", "LIKED"], q: "" }).map((r) => r.key)).toEqual(["b"]);
    expect(rankPeople(PEOPLE, { sort: "listens", filters: ["UNFINISHED"], q: "" }).map((r) => r.key)).toEqual(["c"]);
    expect(rankPeople(PEOPLE, { sort: "listens", filters: [], q: "tanv" }).map((r) => r.key)).toEqual(["b"]);
    expect(rankPeople(PEOPLE, { sort: "listens", filters: [], q: "", minListens: 20 }).map((r) => r.key)).toEqual(["a"]);
    expect(filterCount(PEOPLE, "GIFT_RECEIVED")).toBe(1);
    expect(filterCount(PEOPLE, "NOT_LISTENED")).toBe(2);
  });

  it("sorts money by one currency only", () => {
    expect(mainCurrency(PEOPLE)).toBe("BDT");
    expect(mainCurrency([p({ key: "x" })])).toBeNull();
  });

  it("draws bars and times plainly", () => {
    expect(barShare(5, 10)).toBe(0.5);
    expect(barShare(5, 0)).toBe(0);
    expect(listenTime(0)).toBe("None");
    expect(listenTime(42_000)).toBe("42 s");
    expect(listenTime(12 * 60_000)).toBe("12 min");
    expect(listenTime(64 * 60_000)).toBe("1 h 4 min");
  });
});

describe("the per-day chart", () => {
  it("fills every Dhaka day of the window with zeros where nothing happened", () => {
    const days = fillDays([{ day: "2026-11-28", listens: 4, buys: 1 }], 3, "2026-11-29");
    expect(days).toEqual([
      { day: "2026-11-27", listens: 0, buys: 0 },
      { day: "2026-11-28", listens: 4, buys: 1 },
      { day: "2026-11-29", listens: 0, buys: 0 },
    ]);
    // 20:00 UTC is already the next day in Dhaka.
    expect(dhakaToday(new Date("2026-11-28T20:00:00Z"))).toBe("2026-11-29");
  });
});

describe("the CSV", () => {
  it("keeps the shown order, one column per currency, cells safe from formulas", () => {
    const csv = audienceCsv([p({ key: "z", name: "=HYPERLINK(1)", spent: { BDT: 11400 }, listens: 2 })]);
    const [header, line] = csv.replace("﻿", "").trim().split("\r\n");
    expect(header).toContain("Spent (BDT)");
    expect(line.startsWith("1,'=HYPERLINK(1),")).toBe(true);
    expect(line).toContain(",114.00,");
  });
});
