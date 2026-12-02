import { describe, expect, it } from "vitest";

import type { StaffCrWrap } from "@/features/wraps/api";
import {
  autoLine,
  boughtTimes,
  buildRunning,
  buildTime,
  busiestWeekday,
  countingDay,
  crFill,
  crHeadline,
  earlierLine,
  percentOf,
  previewHref,
  standing,
} from "@/lib/corner-room-wrap-view";

const stats = {
  minutes: 12345,
  listens: 9000,
  listeners: 410,
  top_songs: [{ track_id: "t", title: "Chaya Pore", act_id: null, act: "MIZULS", listens: 10, listeners: 4, minutes: 30 }],
  top_acts: [{ act_id: "a", name: "MIZULS", kind: "BAND" as const, picture: null, listens: 10, listeners: 4, songs: 1 }],
};

const when = (iso: string) => iso.slice(0, 10);

function staff(over: Partial<StaffCrWrap> = {}): StaffCrWrap {
  return {
    id: "w", name: "W", starts_on: "2026-01-01", ends_on: "2026-12-31", version: 1, settings: {} as StaffCrWrap["settings"],
    built: true, built_period: null, built_at: null, build_ms: 1234, complete: false, checks: [], checks_passed: true,
    build_state: "IDLE", build_asked_at: null, build_error: null, auto_build: true, auto_feature: false, featured: false,
    featured_at: null, feature_until: null, shown: false, period_over: false, can_build: true, headline: null, updated_at: "",
    numbers: { opened: 0, finished: 0, shared_link: 0 }, ...over,
  };
}

describe("Corner Room Wrap words", () => {
  it("fills in the Wrap's own numbers and never leaves a brace", () => {
    expect(crFill("{year}: {minutes} minutes, {listeners} listeners, {top_song} by {top_act}", 2026, stats)).toBe(
      "2026: 12,345 minutes, 410 listeners, Chaya Pore by MIZULS",
    );
    expect(crFill("{top_song} {unknown}", 2026, null)).toBe("the top song {unknown}");
    expect(crHeadline("INTRO", null, { year: 2026, stats: stats as never })).toBe("Corner Room's 2026");
    expect(crHeadline("INTRO", "  Our {year}  ", { year: 2026, stats: stats as never })).toBe("Our 2026");
  });

  it("finds the busiest weekday", () => {
    expect(busiestWeekday([1, 5, 5, 0, 0, 0, 2])).toEqual({ name: "Tuesday", listens: 5 });
    expect(busiestWeekday([0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });

  it("writes shares and build times", () => {
    expect(percentOf(1, 3)).toBe("33%");
    expect(percentOf(5, 0)).toBe("0%");
    expect(percentOf(9, 4)).toBe("100%");
    expect(buildTime(null)).toBe("Not available");
    expect(buildTime(450)).toBe("450 ms");
    expect(buildTime(2345)).toBe("2.3 s");
    expect(buildTime(65_000)).toBe("65 s");
  });

  it("says where a Wrap stands and what the engine does next", () => {
    expect(standing(staff({ shown: true, featured: true }), when)).toBe("On Corner Room until you remove it.");
    expect(standing(staff({ shown: true, featured: true, feature_until: "2026-12-05T00:00:00Z" }), when)).toBe("On Corner Room until 2026-12-05.");
    expect(standing(staff({ built: false }), when)).toBe("Not generated yet.");
    expect(standing(staff({ built: false, can_build: false }), when)).toMatch(/hasn't started/);
    expect(standing(staff({ checks_passed: false }), when)).toMatch(/checks/);
    expect(autoLine(staff(), 6)).toMatch(/by itself the day after/);
    expect(autoLine(staff({ auto_feature: true }), 6)).toMatch(/features itself/);
    expect(autoLine(staff({ featured: true }), 6)).toMatch(/every 6 hours/);
    expect(autoLine(staff({ auto_build: false }), 6)).toMatch(/Nothing happens by itself/);
    expect(buildRunning(staff({ build_state: "QUEUED" }))).toBe(true);
    expect(buildRunning(staff({ build_state: "FAILED" }))).toBe(false);
    expect(previewHref("a b")).toBe("/wrap/corner-room?id=a%20b");
  });
});

describe("plays from before counting and music bought (owner, 2026-11-29)", () => {
  it("names the earlier plays only when there are some", () => {
    expect(earlierLine(641, "2026-10-27")).toBe("Includes 641 plays from before listen counting began on 27 October 2026.");
    expect(earlierLine(1, "2026-10-27")).toContain("1 play from");
    expect(earlierLine(0, "2026-10-27")).toBeNull();
    expect(earlierLine(undefined, undefined)).toBeNull();
    expect(countingDay(undefined)).toBe("Not available");
  });

  it("counts every time music was bought, songs and releases together", () => {
    const bought = { songs: 0, releases: 159, orders: 150, buyers: 135, preorders: 7, most_bought: null };
    expect(boughtTimes({ ...bought, items: 159 })).toBe(159);
    expect(boughtTimes({ ...bought, songs: 4 })).toBe(163);
  });
});
