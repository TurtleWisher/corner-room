"use client";

/* SAMPLE CONTENT ONLY: invented sales and numbers for the developer board. The real page gets every
 * amount from the API; the small sums below only make a believable sample. */

import { FinanceDeskView } from "@/components/staff/finance-desk";
import { IncomeView } from "@/components/staff/income";
import type {
  CatchUpReport,
  LedgerCheck,
  CornerRoomIncome,
  FinanceDesk,
  IncomeBucket,
  IncomeLine,
  IncomeMilestone,
  IncomePipeline,
  IncomeSummary,
} from "@/features/staff-portal/api";

const ACTS = [
  { id: "act-1", name: "Kaal Bela", kind: "BAND" as const, rate: 7000 },
  { id: "act-2", name: "Night Bus", kind: "BAND" as const, rate: 6500 },
  { id: "act-3", name: "Rumi", kind: "SOLO" as const, rate: 7500 },
  { id: "act-4", name: "Low Tide", kind: "BAND" as const, rate: null },
];
const MUSIC = [
  { id: "r-1", type: "RELEASE" as const, title: "Shohor (EP)", act: 0, price: 15000 },
  { id: "t-1", type: "TRACK" as const, title: "Ghum Nei", act: 0, price: 3000 },
  { id: "t-2", type: "TRACK" as const, title: "Last Stop", act: 1, price: 3000 },
  { id: "r-2", type: "RELEASE" as const, title: "Late Lines", act: 1, price: 12000 },
  { id: "t-3", type: "TRACK" as const, title: "Brishti", act: 2, price: 2500 },
  { id: "t-4", type: "TRACK" as const, title: "Shoreline", act: 3, price: 3000 },
];
const METHODS = ["BKASH", "BKASH", "NAGAD", "BKASH", "ROCKET", "BANK_APP"];
const TODAY = "2026-12-06";

function makeLines(): IncomeLine[] {
  const out: IncomeLine[] = [];
  const start = Date.parse("2026-09-02T08:00:00Z");
  for (let i = 0; i < 260; i += 1) {
    const at = new Date(start + Math.floor((i * i) / 230 + i * 0.9) * 86_400_000 * 0.36 + (i % 9) * 3_600_000).toISOString();
    if (at.slice(0, 10) > TODAY) break;
    const m = MUSIC[(i * 7) % MUSIC.length];
    const act = ACTS[m.act];
    const pipeline: IncomePipeline =
      i < 22 ? "PRE_LAUNCH" : i % 23 === 0 ? "FAN_GIFTS" : i % 17 === 0 ? "PREORDERS" : m.type === "RELEASE" ? "RELEASES" : "SONGS";
    const paid = pipeline === "FAN_GIFTS" ? m.price * 2 : m.price;
    const refunded = i % 41 === 0 ? paid : 0;
    const artists = act.rate === null ? null : Math.floor(((paid - refunded) * act.rate) / 10000) - (i % 13 === 0 ? 500 : 0);
    out.push({
      key: `item:${i}`,
      pipeline,
      at,
      currency_code: "BDT",
      paid_minor: paid,
      refunded_minor: refunded,
      net_minor: paid - refunded,
      artists_minor: artists === null ? null : Math.max(0, artists),
      cost_minor: artists !== null && i % 13 === 0 ? 500 : 0,
      kept_minor: artists === null ? null : paid - refunded - Math.max(0, artists),
      state: artists === null ? "NO_RATE" : "KEPT",
      act_id: act.id,
      subject_type: m.type,
      subject_id: m.id,
      title: m.title,
      order_ref: pipeline === "PRE_LAUNCH" ? null : `0${(i * 7919).toString(16)}`.slice(-8),
      method: pipeline === "PRE_LAUNCH" ? null : METHODS[i % METHODS.length],
      collectible: i % 13 === 0,
    });
    if (i % 19 === 5) {
      out.push({
        key: `ticket:${i}`,
        pipeline: "TICKETS",
        at,
        currency_code: "BDT",
        paid_minor: 80000,
        refunded_minor: i % 38 === 5 ? 40000 : 0,
        net_minor: i % 38 === 5 ? 40000 : 80000,
        artists_minor: null,
        cost_minor: 0,
        kept_minor: null,
        state: "NOT_DECIDED",
        act_id: null,
        subject_type: "EVENT",
        subject_id: "e-1",
        title: "Corner Room Live: Winter Night",
        order_ref: `0${(i * 104729).toString(16)}`.slice(-8),
        method: "BKASH",
        collectible: false,
      });
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}

function bucket(lines: IncomeLine[]): IncomeBucket {
  const b: IncomeBucket = { sales: 0, paid_minor: 0, refunded_minor: 0, net_minor: 0, artists_minor: 0, cost_minor: 0, kept_minor: 0, no_rate_sales: 0, no_rate_net_minor: 0, undecided_net_minor: 0 };
  for (const l of lines) {
    b.sales += 1;
    b.paid_minor += l.paid_minor;
    b.refunded_minor += l.refunded_minor;
    b.net_minor += l.net_minor;
    if (l.state === "NOT_DECIDED") b.undecided_net_minor += l.net_minor;
    else if (l.state === "NO_RATE") {
      b.no_rate_sales += 1;
      b.no_rate_net_minor += l.net_minor;
    } else {
      b.artists_minor += l.artists_minor ?? 0;
      b.cost_minor += l.cost_minor;
      b.kept_minor += l.kept_minor ?? 0;
    }
  }
  return b;
}

const group = <K,>(lines: IncomeLine[], key: (l: IncomeLine) => K) => {
  const m = new Map<K, IncomeLine[]>();
  for (const l of lines) m.set(key(l), [...(m.get(key(l)) ?? []), l]);
  return m;
};
const dhaka = (iso: string) => new Date(Date.parse(iso) + 6 * 3_600_000).toISOString().slice(0, 10);
const bps = (part: number, whole: number) => (whole > 0 ? Math.floor((part * 10000) / whole) : 0);

function summary(lines: IncomeLine[]): IncomeSummary {
  const asc = [...lines].sort((a, b) => a.at.localeCompare(b.at));
  const t = bucket(lines);
  const pipes = (["SONGS", "RELEASES", "PREORDERS", "FAN_GIFTS", "PRE_LAUNCH", "TICKETS"] as IncomePipeline[])
    .map((key) => {
      const g = asc.filter((l) => l.pipeline === key);
      return g.length ? { key, ...bucket(g), share_bps: bps(bucket(g).net_minor, t.net_minor), decided: key !== "TICKETS", first_at: g[0].at, last_at: g[g.length - 1].at } : null;
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);
  const months = [...group(asc, (l) => dhaka(l.at).slice(0, 7))].map(([month, g]) => ({
    month,
    ...bucket(g),
    by_pipeline: Object.fromEntries([...group(g, (l) => l.pipeline)].map(([k, gg]) => [k, bucket(gg).net_minor])),
  }));
  const days = [...group(asc.filter((l) => dhaka(l.at) >= "2026-09-08"), (l) => dhaka(l.at))].map(([day, g]) => ({ day, sales: g.length, net_minor: bucket(g).net_minor, kept_minor: bucket(g).kept_minor }));
  const acts = [...group(asc.filter((l) => l.act_id), (l) => l.act_id as string)]
    .map(([act_id, g]) => ({ act_id, ...bucket(g), share_bps: bps(bucket(g).net_minor, t.net_minor) }))
    .sort((a, b) => b.net_minor - a.net_minor);
  const music = [...group(asc.filter((l) => l.subject_type !== "EVENT"), (l) => l.subject_id as string)]
    .map(([id, g]) => ({ subject_type: g[0].subject_type as "TRACK" | "RELEASE", subject_id: id, title: g[0].title, act_id: g[0].act_id, ...bucket(g) }))
    .sort((a, b) => b.net_minor - a.net_minor);
  const tickets = asc.filter((l) => l.pipeline === "TICKETS");
  const methods = [...group(asc, (l) => l.method ?? (l.pipeline === "PRE_LAUNCH" ? "PRE_LAUNCH" : "NOT_RECORDED"))]
    .map(([method, g]) => ({ method, sales: g.length, net_minor: bucket(g).net_minor, share_bps: bps(bucket(g).net_minor, t.net_minor) }))
    .sort((a, b) => b.net_minor - a.net_minor);
  const ms: IncomeMilestone[] = [];
  const seenPipe = new Set<string>();
  const seenAct = new Set<string>();
  let net = 0;
  let kept = 0;
  const steps = [100_000, 1_000_000, 5_000_000, 10_000_000];
  let ns = 0;
  let ks = 0;
  asc.forEach((l, i) => {
    const base = { at: l.at, pipeline: l.pipeline, title: l.title, act_id: l.act_id, subject_type: l.subject_type, subject_id: l.subject_id };
    if (i === 0) ms.push({ kind: "FIRST_SALE", ...base, amount_minor: l.paid_minor });
    if (!seenPipe.has(l.pipeline)) {
      seenPipe.add(l.pipeline);
      ms.push({ kind: "FIRST_IN", ...base, amount_minor: l.paid_minor });
    }
    if (l.act_id && !seenAct.has(l.act_id)) {
      seenAct.add(l.act_id);
      ms.push({ kind: "FIRST_FOR_ACT", ...base, amount_minor: l.paid_minor });
    }
    if ([10, 50, 100].includes(i + 1)) ms.push({ kind: "SALES", ...base, count: i + 1 });
    net += l.net_minor;
    while (ns < steps.length && net >= steps[ns]) ms.push({ kind: "PAID_REACHED", ...base, amount_minor: steps[ns++] });
    if (l.kept_minor !== null) {
      kept += l.kept_minor;
      while (ks < steps.length && kept >= steps[ks]) ms.push({ kind: "KEPT_REACHED", ...base, amount_minor: steps[ks++] });
    }
  });
  const best = [...group(asc, (l) => dhaka(l.at))].map(([day, g]) => ({ day, ...bucket(g) })).sort((a, b) => b.net_minor - a.net_minor)[0];
  const bestMonth = [...months].sort((a, b) => b.net_minor - a.net_minor)[0];
  return {
    totals: { ...t, acts: acts.length, music: music.length, first_at: asc[0].at, last_at: asc[asc.length - 1].at },
    pipelines: pipes,
    months,
    days,
    acts,
    music,
    events: tickets.length ? [{ event_id: "e-1", title: tickets[0].title, ...bucket(tickets) }] : [],
    methods,
    milestones: ms,
    records: {
      best_day: best,
      best_month: bestMonth,
      biggest_order: { at: tickets[0]?.at ?? asc[0].at, paid_minor: 160000, lines: 2, pipeline: "TICKETS", title: null, order_ref: "9f31c2aa" },
    },
  };
}

function sampleIncome(): CornerRoomIncome {
  const lines = makeLines();
  return {
    generated_at: "2026-12-06T10:30:00Z",
    today: TODAY,
    currencies: ["BDT"],
    main_currency: "BDT",
    by_currency: { BDT: summary(lines) },
    acts: Object.fromEntries(ACTS.map((a) => [a.id, { name: a.name, kind: a.kind, picture_url: null }])),
    recent: lines,
    total_lines: lines.length,
    no_money: { music_gift_orders: 14, credit_orders: 3, credit_held: [{ currency_code: "BDT", amount_minor: 9000 }] },
    tickets_share: "NOT_DECIDED",
  };
}

function sampleDesk(): FinanceDesk {
  const acc = (code: string, name: string, type: string, debit: number, credit: number, entries: number) => ({
    id: `acc-${code}`,
    code,
    name,
    type,
    status: "ACTIVE",
    provisional: true,
    by_currency: entries ? [{ currency_code: "BDT", debit_minor: debit, credit_minor: credit, balance_minor: type === "ASSET" || type === "EXPENSE" ? debit - credit : credit - debit, entries }] : [],
  });
  const accounts = [
    acc("1000", "Cash / PSP clearing", "ASSET", 2_160_000, 120_000, 31),
    acc("1100", "Accounts receivable", "ASSET", 0, 0, 0),
    acc("2200", "Royalty liability", "LIABILITY", 0, 0, 0),
    acc("4000", "Ticket revenue", "REVENUE", 120_000, 2_160_000, 30),
    acc("4200", "Music purchase revenue", "REVENUE", 0, 0, 0),
    acc("5000", "Operating expense", "EXPENSE", 0, 0, 0),
  ];
  return {
    generated_at: "2026-12-06T10:30:00Z",
    accounts,
    type_totals: { ASSET: [{ currency_code: "BDT", balance_minor: 2_040_000 }], REVENUE: [{ currency_code: "BDT", balance_minor: 2_040_000 }] },
    journals: [
      {
        id: "7c1f00aa-0000-0000-0000-000000000001",
        type: "TICKET_SALE",
        status: "POSTED",
        source_module: "TICKETING",
        source_type: "ORDER_ITEM",
        occurred_at: "2026-12-05T14:10:00Z",
        currency_code: "BDT",
        amount_minor: 80000,
        reversal_of_id: null,
        lines: [
          { account_code: "1000", account_name: "Cash / PSP clearing", direction: "DEBIT", amount_minor: 80000, currency_code: "BDT" },
          { account_code: "4000", account_name: "Ticket revenue", direction: "CREDIT", amount_minor: 80000, currency_code: "BDT" },
        ],
      },
      {
        id: "7c1f00aa-0000-0000-0000-000000000002",
        type: "REFUND",
        status: "POSTED",
        source_module: "FINANCE",
        source_type: "REFUND",
        occurred_at: "2026-11-20T09:00:00Z",
        currency_code: "BDT",
        amount_minor: 40000,
        reversal_of_id: null,
        lines: [
          { account_code: "4000", account_name: "Ticket revenue", direction: "DEBIT", amount_minor: 40000, currency_code: "BDT" },
          { account_code: "1000", account_name: "Cash / PSP clearing", direction: "CREDIT", amount_minor: 40000, currency_code: "BDT" },
        ],
      },
    ],
    journal_counts: { total: 31, posted: 31, by_type: { REFUND: 3, TICKET_SALE: 28 } },
    config: {
      payout_minimum_threshold_minor: { int_value: 50000, text_value: null, updated_at: "2026-11-01T10:00:00Z" },
      payout_second_approver_threshold_minor: null,
      payout_schedule: { int_value: null, text_value: "MONTHLY", updated_at: "2026-11-01T10:00:00Z" },
      tax_rate_bps: null,
    },
    payment_checks: [
      { status: "CONFIRMED", count: 212 },
      { status: "REJECTED", count: 9 },
      { status: "SUBMITTED", count: 2 },
    ],
    ledger_gap: { music_sales: 238, recorded: 0 },
  };
}

function sampleCheck(): LedgerCheck {
  const reason = (r: string, amount_minor: number) => ({ reason: r, amount_minor });
  return {
    generated_at: "2026-12-12T10:30:00Z", unbalanced_journals: 0,
    by_currency: [
      {
        currency_code: "BDT", held_minor: 36_000,
        money: { verdict: "EXPLAINED", income_minor: 1_546_000, ledger_minor: 1_437_000, difference_minor: 109_000, reasons: [reason("NOT_CLAIMED", 50_000), reason("NOT_RECORDED", 59_000)], orders: [], orders_total: 0 },
        shares: {
          verdict: "DIFFERS", income_minor: 966_000, ledger_minor: 902_300, difference_minor: 63_700, reasons: [reason("NOT_OUT", 23_400), reason("NOT_RECORDED", 38_350)],
          orders: [{ order_id: "9f31c2aa-0000-0000-0000-000000000001", reason: "DIFFERENT", income_minor: 10_500, ledger_minor: 8_550 }], orders_total: 1,
        },
      },
    ],
    held: [
      { subject_type: "RELEASE", subject_id: "r-9", title: "Low Light", act: "Low Tide", status: "SCHEDULED", release_at: "2026-12-24T14:00:00Z", currency_code: "BDT", orders: 18, held_minor: 36_000 },
    ],
  };
}

function samplePast(): CatchUpReport {
  return {
    generated_at: "2026-12-12T10:30:00Z", orders: 182, sales: 190, entries: 541, first_at: "2026-09-01T06:00:00Z", last_at: "2026-12-11T14:20:00Z",
    by_currency: [
      {
        currency_code: "BDT", sales: 190, no_rate_sales: 12, sales_minor: 1_482_000, refunds_minor: 45_000, revenue_minor: 1_401_000, held_minor: 36_000, owed_minor: 902_300,
        months: [
          { month: "2026-09", sales: 88, sales_minor: 640_000, refunds_minor: 0, released_minor: 640_000, owed_minor: 416_000 },
          { month: "2026-10", sales: 41, sales_minor: 330_000, refunds_minor: 15_000, released_minor: 0, owed_minor: 200_100 },
          { month: "2026-11", sales: 47, sales_minor: 396_000, refunds_minor: 30_000, released_minor: 60_000, owed_minor: 236_200 },
          { month: "2026-12", sales: 14, sales_minor: 116_000, refunds_minor: 0, released_minor: 0, owed_minor: 50_000 },
        ],
      },
    ],
    other_workspaces: [{ name: "Sample Label", sales: 3 }], without_workspace: 0, can_add: true,
  };
}

export function IncomeBoard({ view }: { view: "income" | "finance" }) {
  if (view === "finance") return <FinanceDeskView desk={sampleDesk()} payouts={[]} mismatches={[]} workspace="Corner Room (sample)" catchUp={{ load: async () => samplePast(), add: async () => ({ added: 182, entries: 541, failed: 0, remaining: 0 }) }} check={async () => sampleCheck()} />;
  return <IncomeView data={sampleIncome()} />;
}
