import { describe, expect, it } from "vitest";

import { RAIL_AUTO_MS, railTarget, shouldAdvance, type RailHold } from "@/lib/release-rail-view";

describe("railTarget (owner, 2026-12-06: the New releases rail steps one release and wraps)", () => {
  it("steps forward and back by one release, snapping to a whole step", () => {
    expect(railTarget(0, 1000, 200, 1)).toBe(200);
    expect(railTarget(410, 1000, 200, 1)).toBe(600);
    expect(railTarget(600, 1000, 200, -1)).toBe(400);
    expect(railTarget(190, 1000, 200, -1)).toBe(0);
  });

  it("never goes past the end, and wraps round both ends", () => {
    expect(railTarget(900, 1000, 200, 1)).toBe(1000);
    expect(railTarget(1000, 1000, 200, 1)).toBe(0);
    expect(railTarget(999, 1000, 200, 1)).toBe(0);
    expect(railTarget(0, 1000, 200, -1)).toBe(1000);
    expect(railTarget(1, 1000, 200, -1)).toBe(1000);
  });

  it("stays at the start when everything fits", () => {
    expect(railTarget(0, 0, 200, 1)).toBe(0);
    expect(railTarget(0, 1, 200, -1)).toBe(0);
    expect(railTarget(0, 1000, 0, 1)).toBe(0);
  });
});

describe("shouldAdvance", () => {
  const free: RailHold = { pointer: false, focus: false, away: false, reduced: false, fits: false };

  it("moves on once it has rested long enough", () => {
    expect(shouldAdvance(RAIL_AUTO_MS - 1, 0, free)).toBe(false);
    expect(shouldAdvance(RAIL_AUTO_MS, 0, free)).toBe(true);
  });

  it("holds still while pointed at, focused, away, asked for less motion, or when everything fits", () => {
    for (const key of ["pointer", "focus", "away", "reduced", "fits"] as const) {
      expect(shouldAdvance(RAIL_AUTO_MS * 10, 0, { ...free, [key]: true })).toBe(false);
    }
  });
});
