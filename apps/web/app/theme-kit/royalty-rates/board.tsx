"use client";

/* SAMPLE CONTENT ONLY: invented acts, music and sales for the developer board of Royalties >
 * Artist rates (D-ROYALTY-RATE-01, -02). The real page asks the API; here the board answers those
 * same requests from this file, so the page itself is drawn unchanged. */

import { Suspense, useState } from "react";

import { ArtistRates } from "@/components/staff/artist-rates";
import type { ArtistRateDetail, ArtistRateRow, RateMoney } from "@/features/staff-portal/api";

const NOW = "2026-11-29T06:00:00Z";
const day = (d: number) => new Date(Date.parse(NOW) - d * 86_400_000).toISOString();

function moneyRow(p: Partial<RateMoney>): RateMoney {
  return { currency_code: "BDT", sales: 0, paid_minor: 0, refunded_minor: 0, earned_minor: 0, cost_minor: 0, collectible_sales: 0, no_rate_sales: 0, no_rate_paid_minor: 0, ...p };
}

const ROWS: ArtistRateRow[] = [
  {
    artist_id: "a1", name: "Sample Band", kind: "BAND", status: "ACTIVE", picture_url: null, share_bps: null, collectible_cost_minor: null, rate_since: null, rate_set_at: null,
    specific_settings: 0, has_history: false, sales: 141, no_rate_sales: 141, last_sale_at: day(1),
    by_currency: [moneyRow({ sales: 141, paid_minor: 1708000, no_rate_sales: 141, no_rate_paid_minor: 1708000, collectible_sales: 90 })],
  },
  {
    artist_id: "a2", name: "Sample Singer", kind: "SOLO", status: "ACTIVE", picture_url: null, share_bps: 7000, collectible_cost_minor: null, rate_since: day(30), rate_set_at: day(30),
    specific_settings: 1, has_history: true, sales: 8, no_rate_sales: 0, last_sale_at: day(3),
    by_currency: [moneyRow({ sales: 8, paid_minor: 91200, earned_minor: 61840, cost_minor: 2000 })],
  },
  {
    artist_id: "a3", name: "Another Sample Act", kind: "SOLO", status: "ACTIVE", picture_url: null, share_bps: null, collectible_cost_minor: null, rate_since: null, rate_set_at: null,
    specific_settings: 0, has_history: false, sales: 0, no_rate_sales: 0, last_sale_at: null, by_currency: [],
  },
];

const MUSIC = [
  { kind: "RELEASE" as const, id: "r1", title: "Sample Single", status: "RELEASED", tracks: [{ id: "t1", title: "Sample Song" }] },
  { kind: "RELEASE" as const, id: "r2", title: "Sample Album", status: "RELEASED", tracks: [{ id: "t2", title: "Opening Sample" }, { id: "t3", title: "Closing Sample" }] },
];

function detailFor(id: string): ArtistRateDetail {
  const row = ROWS.find((r) => r.artist_id === id) ?? ROWS[0];
  const rated = row.share_bps !== null;
  return {
    artist_id: row.artist_id,
    name: row.name,
    kind: row.kind,
    picture_url: row.picture_url,
    share_bps: row.share_bps,
    collectible_cost_minor: null,
    rate_since: row.rate_since,
    can_set: true,
    cost_currency: "BDT",
    totals: { by_currency: row.by_currency, sales: row.sales, no_rate_sales: row.no_rate_sales, last_sale_at: row.last_sale_at },
    settings: rated
      ? [
          { id: "s1", scope: "ALL", scope_type: "ALL", scope_id: null, scope_name: "All music", share_bps: 7000, collectible_cost_minor: null, cost_currency: null, effective_from: day(30), effective_to: null, covers_earlier: false, note: "Agreed on a call", set_at: day(30), set_by: "Sample Admin", ended_by: null },
          { id: "s2", scope: "RELEASE:r2", scope_type: "RELEASE", scope_id: "r2", scope_name: "Sample Album", share_bps: 8000, collectible_cost_minor: 15000, cost_currency: "BDT", effective_from: day(10), effective_to: null, covers_earlier: false, note: null, set_at: day(10), set_by: "Sample Admin", ended_by: null },
        ]
      : [],
    no_rate_by_scope: rated ? {} : { ALL: 141, "RELEASE:r1": 141, "TRACK:t1": 141 },
    music: MUSIC,
    history: [],
    sales: Array.from({ length: 6 }, (_, i) => ({
      id: `l${i}`,
      kind: i % 2 ? ("TRACK" as const) : ("RELEASE" as const),
      title: i % 2 ? "Sample Song" : "Sample Album",
      made_at: day(i + 1),
      paid_minor: 11400,
      refunded_minor: i === 3 ? 11400 : 0,
      currency_code: "BDT",
      share_bps: rated ? 7000 : null,
      setting: rated ? "All music" : null,
      has_collectible: i < 2,
      cost_minor: rated && i < 2 ? 1000 : 0,
      earned_minor: rated ? 7980 : null,
      how: i === 1 ? ("GIFT" as const) : null,
    })),
  };
}

function installSampleApi() {
  if (typeof window === "undefined") return;
  const real = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const m = /\/api\/v1\/staff\/royalty-rates(?:\/([^/?]+))?/.exec(url);
    if (!m) return real(input, init);
    const body = m[1] ? detailFor(decodeURIComponent(m[1])) : { items: ROWS, can_set: true, cost_currency: "BDT" };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
}

export function RoyaltyRatesBoard() {
  // Installed once, before the page below asks for anything.
  useState(() => {
    installSampleApi();
    return true;
  });
  return (
    <Suspense fallback={null}>
      <ArtistRates />
    </Suspense>
  );
}
