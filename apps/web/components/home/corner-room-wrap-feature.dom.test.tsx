// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CrWrap } from "@/features/wraps/api";

const featured = vi.hoisted(() => ({ value: null as unknown }));
vi.mock("@/features/wraps/api", () => ({ fetchFeaturedCrWrap: () => Promise.resolve(featured.value) }));

import { CornerRoomWrapFeature } from "./corner-room-wrap-feature";

function wrap(): CrWrap {
  return {
    id: "w1",
    name: "Corner Room Wrap 2026",
    starts_on: "2026-01-01",
    ends_on: "2026-12-31",
    year: 2026,
    tagline: "t",
    intro: null,
    outro: null,
    look: "MARQUEE",
    dither: { style: "BAYER", cell: 3, motion: "LIVELY" },
    slide_seconds: 7,
    built_at: null,
    complete: true,
    cards: [],
    stats: {
      minutes: 52200,
      listeners: 1840,
      songs: 212,
      top_songs: [{ track_id: "sample-1", title: "Sample song", act_id: null, act: "Sample act", listens: 9, listeners: 4, minutes: 20 }],
    } as CrWrap["stats"],
  };
}

afterEach(() => cleanup());

describe("Corner Room Wrap on the home page", () => {
  it("shows the featured Wrap as one ticket to its story", async () => {
    featured.value = wrap();
    render(<CornerRoomWrapFeature />);
    const link = await screen.findByRole("link");
    expect(link.getAttribute("href")).toBe("/wrap/corner-room");
    expect(link.textContent).toContain("52,200");
    expect(link.textContent).toContain("Sample song");
    expect(screen.getByRole("heading").textContent).toContain("Corner Room Wrap");
    expect(screen.getByRole("heading").textContent).toContain("2026");
  });

  it("shows nothing when no Wrap is featured", async () => {
    featured.value = null;
    const { container } = render(<CornerRoomWrapFeature />);
    await waitFor(() => expect(container.innerHTML).toBe(""));
  });
});
