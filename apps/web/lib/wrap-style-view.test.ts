import { describe, expect, it } from "vitest";

import type { WrapStats, WrapStyle } from "@/features/wraps/api";
import {
  PALETTES,
  PATTERNS,
  RIDE_WORDS,
  SAMPLE_STYLES,
  SPARK_MS,
  TIME_WORDS,
  actName,
  actReason,
  actReel,
  alongTrack,
  coaster,
  emblem,
  emblemLetter,
  entranceFor,
  festoon,
  hourAt,
  minutesAsTime,
  oneInEvery,
  openingWords,
  sceneFor,
  sceneLight,
  sparksAt,
  weekLevels,
} from "@/lib/wrap-style-view";
import { WORLD_TONES } from "@/lib/wrap-view";

const hours = Array.from({ length: 24 }, (_, h) => (h === 21 ? 30 : h % 5));
const style: WrapStyle = { ride: "CAROUSEL", time: "MIDNIGHT", world: "sky", palette: "VIOLET", pattern: "SPIRAL", seed: 4242 };
const stats = {
  listens: 68,
  songs: 9,
  acts: 4,
  top_songs: [{ track_id: "t", title: "Chaya Pore", act_id: null, act: "MIZULS", listens: 42, minutes: 160 }],
  top_acts: [{ act_id: "a", name: "MIZULS", kind: "BAND", picture: null, listens: 50, songs: 3 }],
  streak: { days: 9, from: "", to: "" },
  bought: { songs: 2, releases: 1, preorders: 0, first: null },
  gifts: { given: 1, received: 0 },
  events: { tickets: 3, events: 2, attended: 2, list: [] },
} as unknown as WrapStats;

describe("each listener's act", () => {
  it("names the act and says why in their own numbers", () => {
    expect(actName(style)).toBe("The Midnight Carousel");
    expect(actReason(style, stats)).toBe("Chaya Pore was 42 of your 68 listens.");
    expect(actReason({ ride: "FRONT_ROW" }, stats)).toBe("MIZULS was 50 of your 68 listens, across 3 songs.");
    expect(actReason({ ride: "EVERLIGHT" }, stats)).toBe("You listened 9 days in a row.");
    expect(actReason({ ride: "GIVER" }, stats)).toBe("You gave someone music.");
    expect(actReason({ ride: "SHOW" }, stats)).toBe("68 listens over 9 songs by 4 acts.");
  });
  it("has words and one world for everything the server can send", () => {
    for (const s of SAMPLE_STYLES) {
      expect(RIDE_WORDS[s.ride].line).toBeTruthy();
      expect(TIME_WORDS[s.time]).toBeTruthy();
      expect(PATTERNS).toContain(s.pattern);
      expect(PALETTES[s.palette].world).toBe(s.world);
    }
    expect(new Set(SAMPLE_STYLES.map((s) => s.pattern)).size).toBe(PATTERNS.length);
  });
  it("flicks through other acts and lands on theirs", () => {
    const reel = actReel(style, 9);
    expect(reel).toHaveLength(10);
    expect(reel[9]).toBe("The Midnight Carousel");
    expect(reel.slice(0, 9)).not.toContain("The Midnight Carousel");
    expect(new Set(reel).size).toBe(10);
    expect(actReel(style, 9)).toEqual(reel);
  });
});

describe("the light", () => {
  it("keeps one world, palette and pattern on every card of a personal Wrap, and moves", () => {
    const scenes = Array.from({ length: 12 }, (_, i) => sceneFor(i, { look: "FAIRGROUND", hours, style }));
    expect(new Set(scenes.map((s) => s.world))).toEqual(new Set(["sky"]));
    expect(new Set(scenes.map((s) => s.pattern))).toEqual(new Set(["SPIRAL"]));
    expect(scenes[0].tones).toBe(PALETTES.VIOLET.tones);
    for (let i = 1; i < scenes.length; i++) expect(scenes[i].origin).not.toEqual(scenes[i - 1].origin);
  });
  it("without a personal style follows the look, with a new pattern each card", () => {
    const scenes = [0, 1, 2].map((i) => sceneFor(i, { look: "FAIRGROUND", hours, seed: 5 }));
    expect(scenes.map((s) => s.world)).toEqual(["ember", "sky", "ember"]);
    expect(scenes[1].tones).toBe(WORLD_TONES.sky);
    expect(new Set(scenes.map((s) => s.pattern)).size).toBe(3);
  });
  it("is different for two listeners with the same act", () => {
    const a = sceneFor(0, { look: "MARQUEE", hours, style });
    const b = sceneFor(0, { look: "MARQUEE", hours, style: { ...style, seed: 99 } });
    expect([a.arms, a.twist, a.phase]).not.toEqual([b.arms, b.twist, b.phase]);
  });
  it("stays between dark and full in every pattern", () => {
    for (const pattern of PATTERNS) {
      const sc = { ...sceneFor(3, { look: "MARQUEE", hours, seed: 8 }), pattern };
      let max = 0;
      for (let u = 0; u <= 1; u += 0.1)
        for (let v = 0; v <= 1; v += 0.1)
          for (const t of [0, 7.3, 900]) {
            const l = sceneLight(sc, u, v, t, 0.5625, [0.8, 0.2]);
            expect(l).toBeGreaterThanOrEqual(0);
            expect(l).toBeLessThanOrEqual(1);
            max = Math.max(max, l);
          }
      expect(max).toBeGreaterThan(0.3);
    }
  });
  it("reads the hours as a ring, whole at each hour, and copes with none", () => {
    const h = Array.from({ length: 24 }, (_, i) => i / 23);
    expect(hourAt(h, 0)).toBe(0);
    expect(hourAt(h, 6 / 24)).toBeCloseTo(6 / 23);
    expect(hourAt(h, 1 + 6 / 24)).toBeCloseTo(6 / 23);
    expect(hourAt(h, -1 / 24)).toBeCloseTo(1);
    expect(sceneFor(0, { look: "MARQUEE", hours: [] }).hours).toHaveLength(24);
  });
  it("brings cards in differently one after another", () => {
    for (let i = 0; i < 10; i++) expect(entranceFor(i + 1, 3)).not.toBe(entranceFor(i, 3));
  });
});

describe("pieces", () => {
  it("grows the emblem from the hours and months", () => {
    const e = emblem(hours, [0, 5, 10], 7);
    expect(e.petals).toHaveLength(24);
    expect(e.petals.findIndex((p) => p.peak)).toBe(21);
    expect(e.beads.map((b) => b.on)).toEqual([false, true, true]);
    expect(e.beads[2].r).toBeGreaterThan(e.beads[1].r);
    expect(emblem([], [], 7).petals).toHaveLength(0);
    expect([emblemLetter("samiul"), emblemLetter("ছায়া"), emblemLetter(null)]).toEqual(["S", "ছ", "★"]);
  });
  it("runs the coaster through every month and stops at the biggest", () => {
    const track = coaster([1, 4, 10, 2], 300, 100, 10, 20);
    expect(track.stations).toHaveLength(4);
    expect(track.best).toBe(2);
    const at = alongTrack(track.points, track.bestShare);
    expect(at.x).toBeCloseTo(track.stations[2][0], 0);
    expect(at.y).toBeCloseTo(20, 0);
    for (const [, y] of track.points) {
      expect(y).toBeGreaterThanOrEqual(20);
      expect(y).toBeLessThanOrEqual(90);
    }
    expect(coaster([0, 0, 5], 300, 100).bestShare).toBeCloseTo(1);
  });
  it("hangs one bulb a day", () => {
    expect(festoon(12, 300).bulbs).toHaveLength(12);
    expect(festoon(12, 300).wires).toHaveLength(2);
    expect(festoon(400, 300, 7, 35).bulbs).toHaveLength(35);
  });
  it("lights the week's bulbs by how full each hour is", () => {
    expect(weekLevels([[0, 1, 8], [4, 2, 0]])).toEqual([[0, 1, 4], [2, 1, 0]]);
    expect(weekLevels([[0, 0]])).toEqual([[0, 0]]);
  });
  it("sends sparks up once, the same for the same seed", () => {
    for (const kind of ["CONFETTI", "FIREWORKS", "EMBERS", "FOUNTAIN"] as const) {
      expect(sparksAt(kind, 1, 900, 0.56).length).toBeGreaterThan(10);
      expect(sparksAt(kind, 1, 900, 0.56)).toEqual(sparksAt(kind, 1, 900, 0.56));
      expect(sparksAt(kind, 1, -1, 0.56)).toEqual([]);
      expect(sparksAt(kind, 1, SPARK_MS[kind], 0.56)).toEqual([]);
    }
  });
});

describe("words", () => {
  it("says the opening line once", () => {
    expect(openingWords("Corner Room's 2026", "Corner Room's 2026 in music")).toEqual({ headline: "Corner Room's 2026 in music", tagline: null });
    expect(openingWords("Mitu, step right up", "Your 2026 in Corner Room")).toEqual({ headline: "Mitu, step right up", tagline: "Your 2026 in Corner Room" });
    expect(openingWords("Same words", "same  words!")).toEqual({ headline: "Same words", tagline: null });
  });
  it("turns minutes into time, and only claims a share that is true", () => {
    expect(minutesAsTime(45)).toBeNull();
    expect(minutesAsTime(60)).toBe("That's 1 hour of music.");
    expect(minutesAsTime(2436)).toBe("That's 1 day and 16 hours of music, end to end.");
    expect(oneInEvery(10, 30)).toBe("About 1 in every 3 listens");
    expect(oneInEvery(30, 30)).toBe("Almost every listen");
    expect(oneInEvery(20, 30)).toBe("More than half of all listens");
    expect(oneInEvery(15, 30)).toBe("About 1 in every 2 listens");
    expect(oneInEvery(1, 50)).toBeNull();
    expect(oneInEvery(0, 0)).toBeNull();
  });
});
