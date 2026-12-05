import { describe, expect, it } from "vitest";

import type { IncomeLine, IncomeMilestone } from "@/features/staff-portal/api";

import {
  barShare,
  dhakaMonth,
  fillDays,
  filterLines,
  methodLabel,
  milestonesByMonth,
  milestoneWords,
  monthLabel,
  shareWords,
  subjectHref,
  tabForHash,
} from "./income-view";

const line = (over: Partial<IncomeLine> = {}): IncomeLine => ({
  key: "item:1",
  pipeline: "SONGS",
  at: "2026-11-02T06:00:00Z",
  currency_code: "BDT",
  paid_minor: 3000,
  refunded_minor: 0,
  net_minor: 3000,
  artists_minor: 2100,
  cost_minor: 0,
  kept_minor: 900,
  state: "KEPT",
  act_id: "a1",
  subject_type: "TRACK",
  subject_id: "t1",
  title: "Night Bus",
  order_ref: "ab12cd34",
  method: "BKASH",
  collectible: false,
  ...over,
});

describe("income view", () => {
  it("names shares from basis points without floats", () => {
    expect(shareWords(4250)).toBe("42.5%");
    expect(shareWords(10000)).toBe("100%");
    expect(shareWords(0)).toBe("0%");
  });

  it("gives every non-zero bar a sliver and caps at full", () => {
    expect(barShare(0, 10)).toBe(0);
    expect(barShare(1, 1000)).toBe(0.03);
    expect(barShare(20, 10)).toBe(1);
    expect(barShare(5, 0)).toBe(0);
  });

  it("fills the days with no sales", () => {
    const days = fillDays([{ day: "2026-12-05", sales: 2, net_minor: 6000, kept_minor: 900 }], "2026-12-06", 3);
    expect(days.map((d) => [d.day, d.sales])).toEqual([
      ["2026-12-04", 0],
      ["2026-12-05", 2],
      ["2026-12-06", 0],
    ]);
  });

  it("reads months and Dhaka months", () => {
    expect(monthLabel("2026-11")).toBe("November 2026");
    expect(monthLabel("2026-01", true)).toBe("Jan");
    expect(dhakaMonth("2026-11-30T20:00:00Z")).toBe("2026-12");
  });

  it("names payment ways and the pre-launch source", () => {
    expect(methodLabel("BKASH")).toBe("bKash");
    expect(methodLabel(null, "PRE_LAUNCH")).toBe("Paid before launch");
    expect(methodLabel(null)).toBe("Not recorded");
  });

  it("filters the sale list by source, state and words", () => {
    const act = (id: string | null) => (id === "a1" ? "Kaal Bela" : "Other");
    const lines = [line(), line({ key: "item:2", pipeline: "TICKETS", state: "NOT_DECIDED", title: "Live at Dhaka", act_id: null, method: "NAGAD" })];
    expect(filterLines(lines, { pipeline: "TICKETS", state: "ALL", q: "" }, act).map((l) => l.key)).toEqual(["item:2"]);
    expect(filterLines(lines, { pipeline: "ALL", state: "KEPT", q: "" }, act).map((l) => l.key)).toEqual(["item:1"]);
    expect(filterLines(lines, { pipeline: "ALL", state: "ALL", q: "kaal bkash" }, act).map((l) => l.key)).toEqual(["item:1"]);
    expect(filterLines(lines, { pipeline: "ALL", state: "ALL", q: "nagad" }, act).map((l) => l.key)).toEqual(["item:2"]);
  });

  it("says each milestone in words", () => {
    const m = (over: Partial<IncomeMilestone>): IncomeMilestone => ({
      kind: "FIRST_SALE",
      at: "2026-10-27T10:00:00Z",
      pipeline: "SONGS",
      title: "Night Bus",
      act_id: "a1",
      subject_type: "TRACK",
      subject_id: "t1",
      amount_minor: 3000,
      ...over,
    });
    const act = () => "Kaal Bela";
    expect(milestoneWords(m({}), "BDT", act).title).toBe("The very first sale");
    expect(milestoneWords(m({ kind: "FIRST_FOR_ACT" }), "BDT", act).title).toBe("Kaal Bela's first sale");
    expect(milestoneWords(m({ kind: "SALES", count: 1000 }), "BDT", act).title).toBe("1,000 sales");
    expect(milestoneWords(m({ kind: "KEPT_REACHED", amount_minor: 10_000_000 }), "BDT", act).title).toContain("kept");
  });

  it("groups milestones by month, newest first", () => {
    const list: IncomeMilestone[] = [
      { kind: "FIRST_SALE", at: "2026-10-27T10:00:00Z", pipeline: "SONGS", title: null, act_id: null, subject_type: "TRACK", subject_id: null },
      { kind: "SALES", at: "2026-11-30T20:00:00Z", pipeline: "SONGS", title: null, act_id: null, subject_type: "TRACK", subject_id: null, count: 10 },
    ];
    expect(milestonesByMonth(list).map((g) => g.month)).toEqual(["2026-12", "2026-10"]);
  });

  it("links titles and reads the tab from the address", () => {
    expect(subjectHref({ subject_type: "RELEASE", subject_id: "r1" })).toBe("/releases/r1");
    expect(subjectHref({ subject_type: "EVENT", subject_id: null })).toBeNull();
    expect(tabForHash("#milestones")).toBe("milestones");
    expect(tabForHash("#nope")).toBe("overview");
  });
});
