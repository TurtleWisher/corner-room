/*
 * Corner Room's income, in words (owner, 2026-12-06, D-INCOME-01). The server works out every
 * amount from orders and the royalty rates (GET /staff/income); this file only names things, fills
 * empty days, filters the sale list and gives bar heights from the server's own numbers.
 */

import type {
  CornerRoomIncome,
  IncomeLine,
  IncomeMilestone,
  IncomePipeline,
  IncomeState,
  IncomeSummary,
} from "@/features/staff-portal/api";
import { formatMoney } from "@/lib/format/money";
import { bpsToPercent } from "@/lib/royalty-rate-view";

export const PIPELINES: IncomePipeline[] = ["SONGS", "RELEASES", "PREORDERS", "FAN_GIFTS", "PRE_LAUNCH", "TICKETS"];

export const PIPELINE_LABEL: Record<IncomePipeline, string> = {
  SONGS: "Songs",
  RELEASES: "Releases",
  PREORDERS: "Pre-orders",
  FAN_GIFTS: "Fan gifts",
  PRE_LAUNCH: "Paid before launch",
  TICKETS: "Tickets",
};

/** One line each on where the money comes from. Facts of the product only. */
export const PIPELINE_ABOUT: Record<IncomePipeline, string> = {
  SONGS: "Fans buying single songs on their own.",
  RELEASES: "Fans buying a whole release: an EP, album or single.",
  PREORDERS: "Fans pre-booking a release on its pre-sale, at the pre-sale price.",
  FAN_GIFTS: "Fans buying music as a gift for up to ten people. The giver pays.",
  PRE_LAUNCH: "Buyers who paid by hand before Corner Room launched (the imported pre-sale list).",
  TICKETS: "Event tickets. Corner Room's share of ticket money is not decided yet.",
};

export const STATE_LABEL: Record<IncomeState, string> = {
  KEPT: "Kept",
  NO_RATE: "No rate yet",
  NOT_DECIDED: "Share not decided",
};

export const METHOD_LABEL: Record<string, string> = {
  BKASH: "bKash",
  NAGAD: "Nagad",
  ROCKET: "Rocket",
  UPAY: "Upay",
  BANK_APP: "Bank app",
  OTHER: "Other way",
  PRE_LAUNCH: "Paid before launch",
  NOT_RECORDED: "Not recorded",
};

export function methodLabel(method: string | null | undefined, pipeline?: IncomePipeline): string {
  if (!method) return pipeline === "PRE_LAUNCH" ? METHOD_LABEL.PRE_LAUNCH : METHOD_LABEL.NOT_RECORDED;
  return METHOD_LABEL[method] ?? method;
}

export const INCOME_TABS = [
  { id: "overview", label: "Overview" },
  { id: "sources", label: "Sources" },
  { id: "acts", label: "Acts and music" },
  { id: "milestones", label: "Milestones" },
  { id: "sales", label: "Every sale" },
] as const;
export type IncomeTab = (typeof INCOME_TABS)[number]["id"];

export function tabForHash(hash: string): IncomeTab {
  const id = hash.replace(/^#/, "");
  return (INCOME_TABS.find((t) => t.id === id)?.id ?? "overview") as IncomeTab;
}

export function money(amount_minor: number, currency_code: string, always = false): string {
  return formatMoney({ amount_minor, currency_code }, { minorDigits: always ? "always" : "auto" }) ?? "Not available";
}

/** 4250 -> "42.5%"; 0 -> "0%". */
export function shareWords(bps: number): string {
  return `${bpsToPercent(Math.max(0, Math.min(10_000, Math.floor(bps))))}%`;
}

/** A bar's height from 0 to 1, from the server's numbers. A non-zero value always shows a sliver. */
export function barShare(value: number, top: number): number {
  if (value <= 0 || top <= 0) return 0;
  return Math.max(0.03, Math.min(1, value / top));
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "2026-11" -> "November 2026"; short -> "Nov". */
export function monthLabel(month: string, short = false): string {
  const [y, m] = month.split("-").map(Number);
  const name = MONTHS[(m || 1) - 1] ?? month;
  return short ? name.slice(0, 3) : `${name} ${y}`;
}

/** The last `span` days ending today (Dhaka), with days that had no sales as zero. */
export function fillDays(
  days: IncomeSummary["days"],
  today: string,
  span: number,
): IncomeSummary["days"] {
  const known = new Map(days.map((d) => [d.day, d]));
  const end = new Date(`${today}T00:00:00Z`);
  const out: IncomeSummary["days"] = [];
  for (let i = span - 1; i >= 0; i -= 1) {
    const d = new Date(end.getTime() - i * 86_400_000).toISOString().slice(0, 10);
    out.push(known.get(d) ?? { day: d, sales: 0, net_minor: 0, kept_minor: 0 });
  }
  return out;
}

export function actName(data: Pick<CornerRoomIncome, "acts">, id: string | null | undefined): string {
  if (!id) return "No act";
  return data.acts[id]?.name ?? "An act";
}

/** What a milestone says: a headline and a quieter second line. */
export function milestoneWords(m: IncomeMilestone, currency: string, act: (id: string | null) => string): { title: string; detail: string } {
  const what = m.title ?? (m.subject_type === "EVENT" ? "an event" : "a sale");
  const from = PIPELINE_LABEL[m.pipeline];
  switch (m.kind) {
    case "FIRST_SALE":
      return { title: "The very first sale", detail: `${what} · ${from}${m.amount_minor ? ` · ${money(m.amount_minor, currency)}` : ""}` };
    case "FIRST_IN":
      return { title: `First money from ${from.toLowerCase()}`, detail: `${what}${m.amount_minor ? ` · ${money(m.amount_minor, currency)}` : ""}` };
    case "FIRST_FOR_ACT":
      return { title: `${act(m.act_id)}'s first sale`, detail: `${what} · ${from}` };
    case "SALES":
      return { title: `${(m.count ?? 0).toLocaleString("en-US")} sales`, detail: `Sale number ${(m.count ?? 0).toLocaleString("en-US")} was ${what}` };
    case "PAID_REACHED":
      return { title: `Fans have paid ${money(m.amount_minor ?? 0, currency)}`, detail: `After refunds, reached with ${what}` };
    case "KEPT_REACHED":
      return { title: `Corner Room has kept ${money(m.amount_minor ?? 0, currency)}`, detail: `After refunds and artists' shares, reached with ${what}` };
    default:
      return { title: "Milestone", detail: what };
  }
}

/** Milestones newest first, grouped by Dhaka month. */
export function milestonesByMonth(list: IncomeMilestone[]): { month: string; items: IncomeMilestone[] }[] {
  const groups = new Map<string, IncomeMilestone[]>();
  for (const m of [...list].sort((a, b) => b.at.localeCompare(a.at))) {
    const month = dhakaMonth(m.at);
    groups.set(month, [...(groups.get(month) ?? []), m]);
  }
  return [...groups.entries()].map(([month, items]) => ({ month, items }));
}

/** "2026-11-30T20:00:00Z" -> "2026-12" (Dhaka is UTC+6, no daylight saving). */
export function dhakaMonth(iso: string): string {
  return new Date(new Date(iso).getTime() + 6 * 3_600_000).toISOString().slice(0, 7);
}

export type LineFilter = { pipeline: IncomePipeline | "ALL"; state: IncomeState | "ALL"; q: string };

export function filterLines(lines: IncomeLine[], f: LineFilter, act: (id: string | null) => string): IncomeLine[] {
  const words = f.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return lines.filter((l) => {
    if (f.pipeline !== "ALL" && l.pipeline !== f.pipeline) return false;
    if (f.state !== "ALL" && l.state !== f.state) return false;
    if (!words.length) return true;
    const hay = [l.title, act(l.act_id), PIPELINE_LABEL[l.pipeline], methodLabel(l.method, l.pipeline), l.order_ref, STATE_LABEL[l.state]]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Where a sale's title links: its song, release or event page. */
export function subjectHref(l: { subject_type: string; subject_id: string | null }): string | null {
  if (!l.subject_id) return null;
  if (l.subject_type === "TRACK") return `/tracks/${l.subject_id}`;
  if (l.subject_type === "RELEASE") return `/releases/${l.subject_id}`;
  if (l.subject_type === "EVENT") return `/events/${l.subject_id}`;
  return null;
}

/** The plain-words line under the hero's number. */
export function keptLine(t: IncomeSummary["totals"], currency: string): string {
  const parts = [`${money(t.net_minor, currency)} paid by fans after refunds`, `${money(t.artists_minor, currency)} to artists`];
  if (t.no_rate_sales) parts.push(`${t.no_rate_sales.toLocaleString("en-US")} ${t.no_rate_sales === 1 ? "sale" : "sales"} with no rate yet`);
  if (t.undecided_net_minor) parts.push(`${money(t.undecided_net_minor, currency)} in tickets with the share not decided`);
  return parts.join(" · ");
}
