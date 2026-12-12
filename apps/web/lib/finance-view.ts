import { formatMoney } from "@/lib/format/money";
import { amountAsTyped } from "@/lib/open-price-view";
import { parsePriceToMinor } from "@/lib/studio-view";

/** Display-only helpers. UI is not the ledger. */

/** Finance views show the full minor-unit precision (D-P16-03); unknown currency says so. */
export function formatMinor(amountMinor: number, currencyCode: string): string {
  return formatMoney({ amount_minor: amountMinor, currency_code: currencyCode }, { minorDigits: "always" }) ?? "Not available";
}

export function journalStatusLabel(status: string): string {
  if (status === "POSTED") {
    return "Posted";
  }
  if (status === "REVERSED") {
    return "Reversed";
  }
  return status;
}

export function payoutNeedsSecondApprover(
  amountMinor: number,
  thresholdMinor: number | null,
): boolean {
  if (thresholdMinor === null) {
    return true;
  }
  return amountMinor >= thresholdMinor;
}

// ----- the Finance page (owner, 2026-12-06: "connect and properly activate the finance page") -----


export const ACCOUNT_TYPES = ["ASSET", "LIABILITY", "REVENUE", "EXPENSE"] as const;

export const ACCOUNT_TYPE_LABEL: Record<string, string> = {
  ASSET: "Assets",
  LIABILITY: "Liabilities",
  REVENUE: "Revenue",
  EXPENSE: "Expenses",
};

/** What each account type holds, in plain words. */
export const ACCOUNT_TYPE_ABOUT: Record<string, string> = {
  ASSET: "Money held or owed to Corner Room",
  LIABILITY: "Money Corner Room owes to others",
  REVENUE: "Money earned, as the ledger records it",
  EXPENSE: "Money spent",
};

const JOURNAL_WORDS: Record<string, string> = {
  TICKET_SALE: "Ticket sale",
  MUSIC_PURCHASE: "Music purchase",
  REFUND: "Refund",
  REFUND_REVERSAL: "Refund",
  ROYALTY_ACCRUAL: "Royalty owed",
  PAYOUT: "Payout",
  EXPENSE: "Expense",
  ADJUSTMENT: "Adjustment",
  SUBSCRIPTION_DEFERRAL: "Subscription (deferred)",
  SUBSCRIPTION_RECOGNITION: "Subscription (recognised)",
  MANUAL_REVENUE: "Revenue added by hand",
};

/** Pre-orders move between money held and money earned (D-LEDGER-MUSIC-01). */
const SOURCE_WORDS: Record<string, string> = {
  PRESALE_RELEASED: "Pre-order now out",
  PRESALE_REOPENED: "Back to pre-order",
  SALE_SHARE: "Artist's share owed",
  SALE_SHARE_CHANGE: "Artist's share corrected",
};

export function journalWords(type: string, sourceType?: string): string {
  if (sourceType && SOURCE_WORDS[sourceType]) return SOURCE_WORDS[sourceType];
  return JOURNAL_WORDS[type] ?? type.charAt(0) + type.slice(1).toLowerCase().replace(/_/g, " ");
}

export const CHECK_LABEL: Record<string, string> = {
  SUBMITTED: "Waiting for staff",
  CONFIRMED: "Confirmed",
  REJECTED: "Turned down",
};

export type PayoutForm = { minimum: string; second: string; schedule: string };

type Saved = { int_value: number | null; text_value: string | null } | null;

/** The form as saved: taka amounts typed the way people write them, the schedule as text. */
export function payoutFormFrom(config: Record<string, Saved>): PayoutForm {
  const amount = (row: Saved) => (row && row.int_value !== null ? amountAsTyped(row.int_value) : "");
  return {
    minimum: amount(config.payout_minimum_threshold_minor ?? null),
    second: amount(config.payout_second_approver_threshold_minor ?? null),
    schedule: config.payout_schedule?.text_value ?? "",
  };
}

export type ConfigWrite = { key: string; int_value?: number | null; text_value?: string | null };

/** Only what changed, checked: a taka amount (up to two decimals) or a short schedule key. */
export function payoutChanges(form: PayoutForm, saved: PayoutForm): { writes: ConfigWrite[]; problem: string | null } {
  const writes: ConfigWrite[] = [];
  const money: [keyof PayoutForm, string, string][] = [
    ["minimum", "payout_minimum_threshold_minor", "Minimum payout"],
    ["second", "payout_second_approver_threshold_minor", "Second approver from"],
  ];
  for (const [field, key, label] of money) {
    const text = form[field].trim();
    if (text === saved[field].trim()) continue;
    if (!text) return { writes: [], problem: `${label} can't be emptied here once set.` };
    const minor = parsePriceToMinor(text);
    if (minor === null) return { writes: [], problem: `${label}: type an amount in taka, like 500 or 1,250.50.` };
    if (minor > 2_000_000_000) return { writes: [], problem: `${label} is too large.` };
    writes.push({ key, int_value: minor });
  }
  const schedule = form.schedule.trim();
  if (schedule !== saved.schedule.trim()) {
    if (!schedule) return { writes: [], problem: "The schedule can't be emptied here once set." };
    if (schedule.length > 120) return { writes: [], problem: "The schedule is too long." };
    writes.push({ key: "payout_schedule", text_value: schedule });
  }
  return { writes, problem: null };
}

// ----- past music sales (D-LEDGER-MUSIC-01, stage 3) ------------------------------------------------

const many = (n: number, one: string, more: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;

/** What to know before adding: sales left out or not complete, in plain words. */
export function catchUpNotes(report: {
  by_currency: { no_rate_sales: number; held_minor: number }[];
  other_workspaces: { name: string; sales: number }[];
  without_workspace: number;
}): string[] {
  const out: string[] = [];
  const noRate = report.by_currency.reduce((n, c) => n + c.no_rate_sales, 0);
  if (noRate) {
    out.push(`${many(noRate, "sale has", "sales have")} no royalty rate yet, so nothing is booked as owed for ${noRate === 1 ? "it" : "them"}. Setting a rate later books it by itself.`);
  }
  if (report.by_currency.some((c) => c.held_minor > 0)) {
    out.push("Money for music that isn't out yet stays held until its release day.");
  }
  for (const w of report.other_workspaces) {
    out.push(`${many(w.sales, "sale belongs", "sales belong")} to ${w.name}. Switch to that workspace to add ${w.sales === 1 ? "it" : "them"}.`);
  }
  if (report.without_workspace) {
    out.push(`${many(report.without_workspace, "sale is", "sales are")} of music with no workspace and can't be added until the music has one.`);
  }
  return out;
}

/** "2026-11" reads "November 2026". */
export function catchUpMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

// ----- does the ledger agree with Income? (D-LEDGER-MUSIC-01, stage 4) --------------------------------

export const VERDICT_LABEL: Record<string, string> = {
  AGREES: "Agrees with Income",
  EXPLAINED: "Agrees, with known differences",
  DIFFERS: "Needs a look",
};

const CHECK_REASON: Record<string, string> = {
  NOT_RECORDED: "Past sales not added to the ledger yet",
  NOT_CLAIMED: "Paid before launch, not claimed by the buyer yet",
  NOT_OUT: "Pre-orders: owed once the music is out",
  ROUNDING: "Rounding on refunds shared between a gift's people",
};

export function checkReason(reason: string): string {
  return CHECK_REASON[reason] ?? reason;
}

export function orderReason(reason: string): string {
  return reason === "LEDGER_ONLY" ? "In the ledger, but not a sale on Income" : "The two amounts differ";
}

/** The one line at the top: the worst verdict of every comparison, and whether the books balance. */
export function checkSummary(check: {
  unbalanced_journals: number;
  by_currency: { money: { verdict: string }; shares: { verdict: string } }[];
}): { verdict: "AGREES" | "EXPLAINED" | "DIFFERS"; text: string } {
  const all = check.by_currency.flatMap((c) => [c.money.verdict, c.shares.verdict]);
  if (check.unbalanced_journals > 0) {
    return { verdict: "DIFFERS", text: `${many(check.unbalanced_journals, "journal does", "journals do")} not balance. Tell whoever looks after the software before relying on these numbers.` };
  }
  if (all.includes("DIFFERS")) return { verdict: "DIFFERS", text: "Some orders differ for a reason that isn't known. A sale made in the last minute can show here until the ledger catches up." };
  if (all.includes("EXPLAINED")) return { verdict: "EXPLAINED", text: "Every difference has a known reason, listed below." };
  return { verdict: "AGREES", text: "Music on Income and in the ledger is the same, to the paisa, and every journal balances." };
}
