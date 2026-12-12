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

describe("past music sales (2026-12-12)", () => {
  it("says what is left out or not complete, and nothing otherwise", async () => {
    const { catchUpNotes, catchUpMonth } = await import("./finance-view");
    const clean = { by_currency: [{ no_rate_sales: 0, held_minor: 0 }], other_workspaces: [], without_workspace: 0 };
    expect(catchUpNotes(clean)).toEqual([]);
    const notes = catchUpNotes({
      by_currency: [{ no_rate_sales: 1, held_minor: 500 }],
      other_workspaces: [{ name: "Sample Label", sales: 3 }],
      without_workspace: 2,
    });
    expect(notes).toHaveLength(4);
    expect(notes[0]).toContain("1 sale has no royalty rate yet");
    expect(notes[2]).toBe("3 sales belong to Sample Label. Switch to that workspace to add them.");
    expect(catchUpMonth("2026-11")).toBe("November 2026");
  });
});

describe("the ledger against Income (2026-12-12)", () => {
  it("gives the worst verdict, and an unbalanced journal before anything else", async () => {
    const { checkSummary, checkReason } = await import("./finance-view");
    const side = (money: string, shares: string) => ({ money: { verdict: money }, shares: { verdict: shares } });
    expect(checkSummary({ unbalanced_journals: 0, by_currency: [side("AGREES", "AGREES")] }).verdict).toBe("AGREES");
    expect(checkSummary({ unbalanced_journals: 0, by_currency: [] }).verdict).toBe("AGREES");
    expect(checkSummary({ unbalanced_journals: 0, by_currency: [side("AGREES", "EXPLAINED")] }).verdict).toBe("EXPLAINED");
    expect(checkSummary({ unbalanced_journals: 0, by_currency: [side("EXPLAINED", "DIFFERS")] }).verdict).toBe("DIFFERS");
    const broken = checkSummary({ unbalanced_journals: 2, by_currency: [side("AGREES", "AGREES")] });
    expect(broken.verdict).toBe("DIFFERS");
    expect(broken.text).toContain("2 journals do not balance");
    expect(checkReason("NOT_OUT")).toContain("once the music is out");
  });
});
