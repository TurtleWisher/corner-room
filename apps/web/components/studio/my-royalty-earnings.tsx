"use client";

/*
 * The act's own royalty earnings in Studio (owner, 2026-11-28, D-ROYALTY-RATE-01; 2026-11-29: "artists
 * should see their earning per music with required overviews"). For each act this account runs: its
 * picture and all-music rate, four overview tiles, then every song and release with its sales, what
 * fans paid, collectible costs, what it earned and the rate its next sale gets. Every amount comes
 * from the server (`GET /me/royalty-rates`); nothing is worked out here.
 */

import { Disc3, Music2 } from "lucide-react";

import { Avatar, Card, DateTime, ErrorState, Money, Skeleton } from "@/components/ds";
import { RetryButton } from "@/components/shell/staff-panel";
import { loadErrorMessage, useAsync } from "@/components/use-async";
import { fetchMyRoyaltyRates, type MusicEarning, type MyActRate, type RateMoney } from "@/features/staff-portal/api";
import { bpsToPercent, rateLabel, spanWords } from "@/lib/royalty-rate-view";

function money(amount: number, currency: string) {
  return <Money value={{ amount_minor: amount, currency_code: currency }} minorDigits="always" />;
}

function Tile({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <Card className="grid content-between gap-1 p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-fg-muted">{label}</p>
      <p className="text-2xl font-bold text-fg">{children}</p>
      {hint ? <p className="text-xs text-fg-muted">{hint}</p> : null}
    </Card>
  );
}

function Overview({ m }: { m: RateMoney }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Tile label="Sales" hint={m.collectible_sales > 0 ? `${m.collectible_sales} with a collectible` : undefined}>
        <span className="cr-num">{m.sales}</span>
      </Tile>
      <Tile label="Fans paid" hint={m.refunded_minor > 0 ? <>Refunded {money(m.refunded_minor, m.currency_code)}</> : "No refunds"}>
        {money(m.paid_minor, m.currency_code)}
      </Tile>
      <Tile label="You earned" hint={m.cost_minor > 0 ? <>After {money(m.cost_minor, m.currency_code)} collectible costs</> : "At each sale's rate"}>
        {money(m.earned_minor, m.currency_code)}
      </Tile>
      <Tile label="Waiting for a rate" hint={m.no_rate_sales > 0 ? "They earn once Corner Room sets the rate" : "Every sale has a rate"}>
        <span className="cr-num">{m.no_rate_sales}</span>
      </Tile>
    </div>
  );
}

function MusicRow({ item }: { item: MusicEarning }) {
  const Icon = item.kind === "RELEASE" ? Disc3 : Music2;
  return (
    <li className="grid gap-x-4 gap-y-1 border-b border-line py-3 last:border-b-0 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 items-start gap-3">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-fg-muted" />
        <div className="min-w-0">
          <p className="truncate font-semibold text-fg">{item.title ?? (item.kind === "RELEASE" ? "A release" : "A song")}</p>
          <p className="text-xs text-fg-muted">
            {item.kind === "RELEASE" ? "Release" : "Song"} · {item.sales} {item.sales === 1 ? "sale" : "sales"} · last <DateTime value={item.last_sale_at} format="date" />
            {item.no_rate_sales > 0 ? ` · ${item.no_rate_sales} waiting for a rate` : ""}
          </p>
          <p className="text-xs text-fg-muted">
            Next sale: {item.rate_now_bps === null ? "no rate yet" : `${bpsToPercent(item.rate_now_bps)}%`}
            {item.rate_now_from && item.rate_now_from !== "All music" ? ` (its own rate)` : item.rate_now_bps !== null ? " (your all-music rate)" : ""}
            {item.cost_now_minor ? <> · collectible cost {money(item.cost_now_minor, item.currency_code)}</> : null}
          </p>
        </div>
      </div>
      <dl className="flex flex-wrap gap-x-5 gap-y-1 pl-7 text-sm sm:justify-end sm:pl-0 sm:text-right">
        <div>
          <dt className="text-xs text-fg-muted">Fans paid</dt>
          <dd className="font-semibold tabular-nums text-fg">{money(item.paid_minor, item.currency_code)}</dd>
        </div>
        {item.cost_minor > 0 ? (
          <div>
            <dt className="text-xs text-fg-muted">Collectibles</dt>
            <dd className="tabular-nums text-fg">−{money(item.cost_minor, item.currency_code)}</dd>
          </div>
        ) : null}
        <div>
          <dt className="text-xs text-fg-muted">You earned</dt>
          <dd className="font-bold tabular-nums text-fg">{money(item.earned_minor, item.currency_code)}</dd>
        </div>
      </dl>
    </li>
  );
}

function Act({ act }: { act: MyActRate }) {
  const own = act.settings.filter((s) => s.scope !== "ALL").length;
  return (
    <section aria-labelledby={`act-${act.artist_id}`} className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Avatar name={act.name} src={act.picture_url} size={48} className="rounded-full" />
        <div className="min-w-0 flex-1">
          <h2 id={`act-${act.artist_id}`} className="truncate text-lg font-bold text-fg">
            {act.name}
          </h2>
          <p className="text-sm text-fg-muted">
            {act.share_bps === null ? (
              "No rate set yet. Corner Room's team sets it once it is agreed with you."
            ) : (
              <>
                <span className="font-semibold text-fg">{rateLabel(act.share_bps)}</span> of what fans pay for your music, {spanWords(act.rate_since, null).replace(/^[SF]/, (c) => c.toLowerCase())}
              </>
            )}
            {own > 0 ? ` · ${own} song or release ${own === 1 ? "has" : "have"} its own rate` : ""}
          </p>
        </div>
      </div>
      {act.by_currency.length === 0 ? <p className="text-sm text-fg-muted">No sales yet.</p> : act.by_currency.map((m) => <Overview key={m.currency_code} m={m} />)}
      {act.by_music.length > 0 ? (
        <Card className="p-4 sm:p-5">
          <h3 className="text-base font-bold text-fg">What each song and release earned</h3>
          <p className="text-xs text-fg-muted">Best earners first.</p>
          <ul className="mt-2">
            {act.by_music.map((item) => (
              <MusicRow key={`${item.kind}-${item.id}-${item.currency_code}`} item={item} />
            ))}
          </ul>
        </Card>
      ) : null}
    </section>
  );
}

export function MyRoyaltyEarnings() {
  const data = useAsync(() => fetchMyRoyaltyRates(), []);
  if (data.status === "loading") return <Skeleton className="h-48 w-full" />;
  if (data.status === "error") {
    return <ErrorState title="Your earnings are unavailable" message={loadErrorMessage(data.error, "your royalty earnings")} action={<RetryButton onClick={data.reload} />} />;
  }
  if (data.data.length === 0) return null;
  return (
    <div className="space-y-10">
      {data.data.map((act) => (
        <Act key={act.artist_id} act={act} />
      ))}
      <p className="text-xs text-fg-muted">
        Each sale earns its rate of what the fan paid and kept paid; when the buyer gets your collectible, its cost comes off that sale&rsquo;s earning (never below ৳0). Payments to you
        still come through your statements.
      </p>
    </div>
  );
}
