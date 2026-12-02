import { describe, expect, it } from "vitest";

import { YEAR_FACES, YEAR_FLASH_MS, YEAR_LANDED, yearFaceAt, yearFamily, yearFont } from "@/lib/wrap-view";

describe("the year's flash of typefaces", () => {
  it("lands in Archivo and stays there", () => {
    expect(yearFaceAt(YEAR_FLASH_MS)).toEqual(YEAR_LANDED);
    expect(yearFaceAt(60_000)).toEqual(YEAR_LANDED);
    expect(YEAR_LANDED.family).toBe("ui");
  });

  it("shows the landed face for odd times (no flash in a still picture)", () => {
    expect(yearFaceAt(Number.NaN)).toEqual(YEAR_LANDED);
    expect(yearFaceAt(-5)).toEqual(YEAR_LANDED);
  });

  it("is a pure function of time and changes face many times, faster and faster", () => {
    expect(yearFaceAt(50)).toEqual(yearFaceAt(50));
    const changes: number[] = [];
    let last = yearFaceAt(0);
    for (let ms = 1; ms < YEAR_FLASH_MS; ms++) {
      const f = yearFaceAt(ms);
      if (f !== last) changes.push(ms);
      last = f;
    }
    expect(changes.length).toBeGreaterThan(14);
    const gaps = changes.slice(1).map((m, i) => m - changes[i]);
    expect(gaps[0]).toBeGreaterThan(gaps[gaps.length - 2]);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(29);
  });

  it("only uses faces from the list while flashing", () => {
    for (let ms = 0; ms < YEAR_FLASH_MS; ms += 7) expect(YEAR_FACES).toContain(yearFaceAt(ms));
  });

  it("writes canvas and CSS fonts", () => {
    expect(yearFont(YEAR_LANDED, 100, "Archivo")).toBe("700 100px Archivo");
    expect(yearFont({ family: "serif", weight: 400, stretch: 100, italic: true }, 50, "A")).toBe('italic 400 50px Georgia, "Times New Roman", serif');
    expect(yearFamily("ui", "X")).toBe("X");
  });
});
