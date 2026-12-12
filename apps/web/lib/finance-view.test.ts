import { describe, expect, it } from "vitest";

import {
  formatMinor,
  journalStatusLabel,
  payoutNeedsSecondApprover,
} from "./finance-view";

describe("finance view is display-only", () => {
  it("formats API integers without inventing a rate", () => {
    expect(formatMinor(2500, "BDT")).toBe("৳25.00");
    expect(formatMinor(2500, "XXXX")).toBe("Not available");
  });

  it("labels posted journals from server status", () => {
    expect(journalStatusLabel("POSTED")).toBe("Posted");
    expect(journalStatusLabel("REVERSED")).toBe("Reversed");
  });

  it("treats a missing payout threshold as fail-closed in the UI hint", () => {
    expect(payoutNeedsSecondApprover(1, null)).toBe(true);
    expect(payoutNeedsSecondApprover(99, 100)).toBe(false);
    expect(payoutNeedsSecondApprover(100, 100)).toBe(true);
  });
});

describe("finance page helpers (2026-12-06)", () => {
  it("names journals and account types", async () => {
    const { journalWords, ACCOUNT_TYPE_LABEL } = await import("./finance-view");
    expect(journalWords("MUSIC_PURCHASE")).toBe("Music purchase");
    expect(journalWords("SOMETHING_NEW")).toBe("Something new");
    expect(journalWords("MUSIC_PURCHASE", "PRESALE_RELEASED")).toBe("Pre-order now out");
    expect(journalWords("ROYALTY_ACCRUAL", "SALE_SHARE")).toBe("Artist's share owed");
    expect(journalWords("MUSIC_PURCHASE", "ORDER_ITEM")).toBe("Music purchase");
    expect(ACCOUNT_TYPE_LABEL.LIABILITY).toBe("Liabilities");
  });

  it("fills the payout form from what was saved and sends only changes", async () => {
    const { payoutFormFrom, payoutChanges } = await import("./finance-view");
    const saved = payoutFormFrom({
      payout_minimum_threshold_minor: { int_value: 50000, text_value: null },
      payout_second_approver_threshold_minor: null,
      payout_schedule: { int_value: null, text_value: "MONTHLY" },
    });
    expect(saved).toEqual({ minimum: "500", second: "", schedule: "MONTHLY" });
    expect(payoutChanges(saved, saved)).toEqual({ writes: [], problem: null });
    expect(payoutChanges({ ...saved, second: "1,250.50" }, saved).writes).toEqual([
      { key: "payout_second_approver_threshold_minor", int_value: 125050 },
    ]);
    expect(payoutChanges({ ...saved, minimum: "lots" }, saved).problem).toContain("Minimum payout");
    expect(payoutChanges({ ...saved, minimum: "" }, saved).problem).toContain("can't be emptied");
    expect(payoutChanges({ ...saved, schedule: "WEEKLY" }, saved).writes).toEqual([{ key: "payout_schedule", text_value: "WEEKLY" }]);
  });
});
