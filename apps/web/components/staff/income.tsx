"use client";

/*
 * Corner Room's income (owner, 2026-12-06, D-INCOME-01): how and what Corner Room earns from every
 * source, down to each sale. The hero says what Corner Room kept and where every taka fans paid went
 * (refunds, artists, kept, no rate yet, tickets with the share not decided); then tiles, a month
 * chart stacked by source, the last 30 or 90 days, records, and tabs for Sources, Acts and music,
 * Milestones and Every sale. The server works out every amount (GET /staff/income); this file only
 * draws, filters and sizes bars from its numbers. Used by /staff/income and /theme-kit/income.
 */

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Award, CalendarDays, Crown, Flag, Gift, Music2, RefreshCw, Search, Sparkles, Ticket, TrendingUp } from "lucide-react";

import { DateTime, Money } from "@/components/ds";
import { useSpotlight } from "@/components/ds/spotlight";
import { Tabs } from "@/components/ds/tabs";
import { PersonMark, StatTile } from "@/components/staff/customers-kit";
import type { CornerRoomIncome, IncomeLine, IncomeMilestone, IncomePipeline, IncomeState, IncomeSummary } from "@/features/staff-portal/api";
import { formatCount } from "@/lib/format/count";
import { formatMoney } from "@/lib/format/money";
import {
  actName,
  barShare,
  fillDays,
  filterLines,
  INCOME_TABS,
  keptLine,
  methodLabel,
  milestonesByMonth,
  milestoneWords,
  monthLabel,
  PIPELINE_ABOUT,
  PIPELINE_LABEL,
  PIPELINES,
  shareWords,
  STATE_LABEL,
  subjectHref,
  tabForHash,
  type IncomeTab,
} from "@/lib/income-view";

const M = ({ v, c, className }: { v: number; c: string; className?: string }) => (
  <Money value={{ amount_minor: v, currency_code: c }} minorDigits="always" className={className} />
);

// ---------- the rolling figure ----------

/** The formatted amount with each digit rolling up into place once (transform only). */
function RollingAmount({ minor, currency }: { minor: number; currency: string }) {
  const text = formatMoney({ amount_minor: minor, currency_code: currency }, { minorDigits: "always" }) ?? "Not available";
  const [on, setOn] = useState(false);
  useEffect(() => {
    // A short timer, not an animation frame: a page opened in a background tab still rolls.
    const id = window.setTimeout(() => setOn(true), 60);
    return () => window.clearTimeout(id);
  }, []);
  let digit = 0;
  return (
    <span className="inc-roll" data-on={on || undefined} aria-label={text} role="img">
      {[...text].map((ch, i) => {
        if (!/\d/.test(ch)) {
          return (
            <span key={i} className={ch === "৳" ? "inc-roll-sym cr-taka" : "inc-roll-sym"} aria-hidden="true">
              {ch}
            </span>
          );
        }
        digit += 1;
        return (
          <span key={i} className="inc-roll-col" aria-hidden="true" style={{ "--d": Number(ch), "--i": digit } as React.CSSProperties}>
            <span className="inc-roll-strip">0123456789</span>
          </span>
        );
      })}
    </span>
  );
}

// ---------- where every taka went ----------

type Part = { key: string; label: string; value: number; hint: string };

function parts(t: IncomeSummary["totals"]): Part[] {
  return [
    { key: "kept", label: "Corner Room kept", value: t.kept_minor, hint: "After refunds and artists' shares" },
    { key: "artists", label: "Artists' share", value: t.artists_minor, hint: "At the rates set on Royalties" },
    { key: "norate", label: "No rate yet", value: t.no_rate_net_minor, hint: "Music sales no rate covers yet" },
    { key: "tickets", label: "Tickets, share not decided", value: t.undecided_net_minor, hint: "Not added to what Corner Room kept" },
    { key: "refunded", label: "Refunded", value: t.refunded_minor, hint: "Given back to fans" },
  ].filter((p) => p.value > 0);
}

function Flow({ totals, currency }: { totals: IncomeSummary["totals"]; currency: string }) {
  const list = parts(totals);
  const whole = Math.max(1, totals.paid_minor);
  return (
    <div className="inc-flow">
      <p className="inc-flow-title">Where every taka fans paid went</p>
      <div className="inc-flow-bar" role="img" aria-label={list.map((p) => `${p.label} ${formatMoney({ amount_minor: p.value, currency_code: currency }, { minorDigits: "always" })}`).join(", ")}>
        {list.map((p, i) => (
          <span key={p.key} className="inc-flow-seg" data-part={p.key} style={{ "--w": (p.value / whole).toFixed(4), "--i": i } as React.CSSProperties} />
        ))}
      </div>
      <ul className="inc-flow-keys">
        {list.map((p) => (
          <li key={p.key}>
            <span className="inc-key" data-part={p.key} aria-hidden="true" />
            <span className="inc-flow-label">
              {p.label}
              <span className="cx-quiet">{p.hint}</span>
            </span>
            <M v={p.value} c={currency} className="inc-flow-value" />
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------- charts ----------

function MonthChart({ months, currency }: { months: IncomeSummary["months"]; currency: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const shown = months.slice(-18);
  const top = Math.max(1, ...shown.map((m) => m.net_minor));
  const pick = hover !== null ? shown[hover] : shown[shown.length - 1];
  if (!shown.length) return null;
  return (
    <section className="cx-glass cr-cut cx-pad inc-chart" aria-labelledby="inc-months" data-spot>
      <div className="cx-section-title">
        <h2 id="inc-months">Month by month</h2>
        <span className="cx-quiet">Fans&apos; money after refunds, by source</span>
      </div>
      {pick ? (
        <p className="inc-readout" aria-live="polite">
          <strong>{monthLabel(pick.month)}</strong> · <M v={pick.net_minor} c={currency} /> paid · <M v={pick.kept_minor} c={currency} /> kept ·{" "}
          {formatCount(pick.sales)} {pick.sales === 1 ? "sale" : "sales"}
        </p>
      ) : null}
      <div className="inc-months" onMouseLeave={() => setHover(null)} role="img" aria-label={`Fans' money per month for ${shown.length} months`}>
        {shown.map((m, i) => (
          <button
            key={m.month}
            type="button"
            className="inc-month cr-focus"
            data-on={hover === i || undefined}
            onMouseEnter={() => setHover(i)}
            onFocus={() => setHover(i)}
            aria-label={`${monthLabel(m.month)}: ${formatMoney({ amount_minor: m.net_minor, currency_code: currency }, { minorDigits: "always" })}`}
            style={{ "--h": barShare(m.net_minor, top).toFixed(3), "--i": i } as React.CSSProperties}
          >
            <span className="inc-month-stack">
              {PIPELINES.filter((p) => (m.by_pipeline[p] ?? 0) > 0).map((p) => (
                <span key={p} className="inc-month-seg" data-pipe={p} style={{ "--s": ((m.by_pipeline[p] ?? 0) / Math.max(1, m.net_minor)).toFixed(4) } as React.CSSProperties} />
              ))}
            </span>
            <span className="inc-month-label">{monthLabel(m.month, true)}</span>
          </button>
        ))}
      </div>
      <PipeKeys />
    </section>
  );
}

function PipeKeys({ only }: { only?: IncomePipeline[] }) {
  return (
    <p className="inc-keys">
      {(only ?? PIPELINES).map((p) => (
        <span key={p}>
          <span className="inc-key" data-pipe={p} aria-hidden="true" /> {PIPELINE_LABEL[p]}
        </span>
      ))}
    </p>
  );
}

function DayChart({ data, summary, currency }: { data: CornerRoomIncome; summary: IncomeSummary; currency: string }) {
  const [span, setSpan] = useState<30 | 90>(30);
  const [hover, setHover] = useState<number | null>(null);
  const series = useMemo(() => fillDays(summary.days, data.today, span), [summary.days, data.today, span]);
  const top = Math.max(1, ...series.map((d) => d.net_minor));
  const shown = hover !== null ? series[hover] : null;
  return (
    <section className="cx-glass cr-cut cx-pad inc-chart" aria-labelledby="inc-days" data-spot>
      <div className="cx-section-title">
        <h2 id="inc-days">Day by day</h2>
        <div className="cx-chips !p-0" role="group" aria-label="How many days">
          {([30, 90] as const).map((n) => (
            <button key={n} type="button" className="cx-chip cr-cut cr-focus" aria-pressed={span === n} onClick={() => setSpan(n)}>
              {n} days
            </button>
          ))}
        </div>
      </div>
      <p className="inc-readout" aria-live="polite">
        {shown ? (
          <>
            <DateTime value={`${shown.day}T12:00:00+06:00`} format="date" /> · <M v={shown.net_minor} c={currency} /> paid · <M v={shown.kept_minor} c={currency} /> kept ·{" "}
            {formatCount(shown.sales)} {shown.sales === 1 ? "sale" : "sales"}
          </>
        ) : (
          <>Point at a day to read it. Days are Dhaka days.</>
        )}
      </p>
      <div className="inc-days" key={span} onMouseLeave={() => setHover(null)} role="img" aria-label={`Fans' money per day for the last ${span} days`}>
        {series.map((d, i) => (
          <span key={d.day} className="inc-day" data-on={hover === i || undefined} onMouseEnter={() => setHover(i)} style={{ "--h": barShare(d.net_minor, top).toFixed(3), "--k": barShare(d.kept_minor, top).toFixed(3), "--i": i } as React.CSSProperties}>
            <span className="inc-day-fill" />
            <span className="inc-day-kept" />
          </span>
        ))}
      </div>
      <p className="inc-keys">
        <span>
          <span className="inc-key" data-part="paid" aria-hidden="true" /> Fans paid, after refunds
        </span>
        <span>
          <span className="inc-key" data-part="kept" aria-hidden="true" /> Corner Room kept
        </span>
      </p>
    </section>
  );
}

function Records({ summary, currency }: { summary: IncomeSummary; currency: string }) {
  const r = summary.records;
  if (!r.best_day) return null;
  return (
    <div className="inc-records">
      <div className="inc-record cr-cut cx-rise">
        <Crown aria-hidden="true" />
        <span className="inc-record-label">Best day</span>
        <M v={r.best_day.net_minor} c={currency} className="inc-record-value" />
        <span className="cx-quiet">
          <DateTime value={`${r.best_day.day}T12:00:00+06:00`} format="date" /> · {formatCount(r.best_day.sales)} sales
        </span>
      </div>
      {r.best_month ? (
        <div className="inc-record cr-cut cx-rise" style={{ "--i": 1 } as React.CSSProperties}>
          <CalendarDays aria-hidden="true" />
          <span className="inc-record-label">Best month</span>
          <M v={r.best_month.net_minor} c={currency} className="inc-record-value" />
          <span className="cx-quiet">
            {monthLabel(r.best_month.month)} · {formatCount(r.best_month.sales)} sales
          </span>
        </div>
      ) : null}
      {r.biggest_order ? (
        <div className="inc-record cr-cut cx-rise" style={{ "--i": 2 } as React.CSSProperties}>
          <Award aria-hidden="true" />
          <span className="inc-record-label">Biggest single order</span>
          <M v={r.biggest_order.paid_minor} c={currency} className="inc-record-value" />
          <span className="cx-quiet">
            {r.biggest_order.title ?? `${formatCount(r.biggest_order.lines)} lines`} · {PIPELINE_LABEL[r.biggest_order.pipeline]} ·{" "}
            <DateTime value={r.biggest_order.at} format="date" />
          </span>
        </div>
      ) : null}
    </div>
  );
}

// ---------- sources ----------

function keptCell(b: { kept_minor: number; no_rate_sales: number; undecided_net_minor: number }, currency: string, decided: boolean) {
  if (!decided) return <span className="cx-quiet">Share not decided</span>;
  return (
    <>
      <M v={b.kept_minor} c={currency} />
      {b.no_rate_sales ? <span className="inc-flag">{formatCount(b.no_rate_sales)} with no rate yet</span> : null}
    </>
  );
}

function Sources({ data, summary, currency }: { data: CornerRoomIncome; summary: IncomeSummary; currency: string }) {
  return (
    <div className="grid gap-4">
      <div className="inc-sources">
        {summary.pipelines.map((p, i) => (
          <article key={p.key} className="inc-source cx-glass cr-cut cx-rise" data-pipe={p.key} style={{ "--i": i } as React.CSSProperties} data-spot>
            <header className="inc-source-head">
              <span className="inc-source-mark" data-pipe={p.key} aria-hidden="true">
                {p.key === "TICKETS" ? <Ticket /> : p.key === "FAN_GIFTS" ? <Gift /> : p.key === "PRE_LAUNCH" ? <Flag /> : p.key === "PREORDERS" ? <Sparkles /> : <Music2 />}
              </span>
              <span>
                <span className="inc-source-name">{PIPELINE_LABEL[p.key]}</span>
                <span className="cx-quiet block">{PIPELINE_ABOUT[p.key]}</span>
              </span>
            </header>
            <M v={p.net_minor} c={currency} className="inc-source-value" />
            <span className="inc-share" aria-label={`${shareWords(p.share_bps)} of all fans' money`}>
              <span className="inc-share-fill" data-pipe={p.key} style={{ "--w": (p.share_bps / 10000).toFixed(4) } as React.CSSProperties} />
            </span>
            <span className="cx-quiet">{shareWords(p.share_bps)} of all fans&apos; money after refunds</span>
            <dl className="inc-kv">
              <dt>Sales</dt>
              <dd>{formatCount(p.sales)}</dd>
              <dt>Fans paid</dt>
              <dd>
                <M v={p.paid_minor} c={currency} />
              </dd>
              <dt>Refunded</dt>
              <dd>
                <M v={p.refunded_minor} c={currency} />
              </dd>
              {p.decided ? (
                <>
                  <dt>Artists&apos; share</dt>
                  <dd>
                    <M v={p.artists_minor} c={currency} />
                  </dd>
                </>
              ) : null}
              <dt>Corner Room kept</dt>
              <dd>{keptCell(p, currency, p.decided)}</dd>
              <dt>First sale</dt>
              <dd>
                <DateTime value={p.first_at} format="date" />
              </dd>
              <dt>Latest sale</dt>
              <dd>
                <DateTime value={p.last_at} format="date" />
              </dd>
            </dl>
          </article>
        ))}
      </div>
      <div className="cx-grid-2">
        <section className="cx-glass cr-cut cx-pad" aria-labelledby="inc-methods" data-spot>
          <h2 id="inc-methods" className="cx-section-title">
            How fans paid <span className="cx-quiet">the wallet on each confirmed payment check</span>
          </h2>
          <ul className="inc-rank">
            {summary.methods.map((m) => (
              <li key={m.method}>
                <span className="inc-rank-name">{methodLabel(m.method === "NOT_RECORDED" ? null : m.method, m.method === "PRE_LAUNCH" ? "PRE_LAUNCH" : undefined)}</span>
                <span className="inc-share inc-share-thin">
                  <span className="inc-share-fill" style={{ "--w": (m.share_bps / 10000).toFixed(4) } as React.CSSProperties} />
                </span>
                <span className="inc-rank-num">
                  <M v={m.net_minor} c={currency} />
                  <span className="cx-quiet">
                    {formatCount(m.sales)} · {shareWords(m.share_bps)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>
        <section className="cx-glass cr-cut cx-pad" aria-labelledby="inc-free" data-spot>
          <h2 id="inc-free" className="cx-section-title">
            Moved with no new money <span className="cx-quiet">never counted as income</span>
          </h2>
          <dl className="inc-kv">
            <dt>Music given free by acts</dt>
            <dd>{formatCount(data.no_money.music_gift_orders)} orders</dd>
            <dt>Orders paid with gift credit</dt>
            <dd>{formatCount(data.no_money.credit_orders)}</dd>
            <dt>Gift credit fans still hold</dt>
            <dd>
              {data.no_money.credit_held.length
                ? data.no_money.credit_held.map((c) => <M key={c.currency_code} v={c.amount_minor} c={c.currency_code} />)
                : "None"}
            </dd>
            <dt>Collectible costs taken from artists</dt>
            <dd>
              <M v={summary.totals.cost_minor} c={currency} />
            </dd>
          </dl>
          <p className="cx-quiet mt-2">
            Gift credit was already paid for when the gift was bought; spending it later brings no new money. Staff test buys are never counted.
          </p>
        </section>
      </div>
    </div>
  );
}

// ---------- acts and music ----------

function ActsAndMusic({ data, summary, currency }: { data: CornerRoomIncome; summary: IncomeSummary; currency: string }) {
  const top = Math.max(1, ...summary.acts.map((a) => a.net_minor));
  const topMusic = Math.max(1, ...summary.music.map((m) => m.net_minor));
  return (
    <div className="grid gap-4">
      <section className="cx-glass cr-cut cx-pad" aria-labelledby="inc-acts" data-spot>
        <h2 id="inc-acts" className="cx-section-title">
          Acts <span className="cx-quiet">{formatCount(summary.acts.length)} with sales</span>
        </h2>
        <ol className="inc-acts">
          {summary.acts.map((a, i) => {
            const act = data.acts[a.act_id];
            return (
              <li key={a.act_id} className="inc-act cx-rise" style={{ "--i": Math.min(i, 12) } as React.CSSProperties}>
                <span className="inc-act-rank">{i + 1}</span>
                <PersonMark name={act?.name ?? "Act"} seed={a.act_id} src={act?.picture_url} size="2.5rem" />
                <span className="inc-act-who">
                  <Link href={`/staff/royalties?artist=${a.act_id}`} className="inc-act-name cr-focus">
                    {act?.name ?? "An act"}
                  </Link>
                  <span className="inc-share inc-share-thin">
                    <span className="inc-share-fill" style={{ "--w": barShare(a.net_minor, top).toFixed(4) } as React.CSSProperties} />
                  </span>
                  <span className="cx-quiet">
                    {formatCount(a.sales)} sales · {shareWords(a.share_bps)} of all · artists <M v={a.artists_minor} c={currency} />
                    {a.no_rate_sales ? ` · ${formatCount(a.no_rate_sales)} with no rate yet` : ""}
                  </span>
                </span>
                <span className="inc-act-money">
                  <M v={a.net_minor} c={currency} />
                  <span className="cx-quiet">
                    kept <M v={a.kept_minor} c={currency} />
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      </section>
      <div className="cx-grid-2">
        <section className="cx-glass cr-cut cx-pad" aria-labelledby="inc-music" data-spot>
          <h2 id="inc-music" className="cx-section-title">
            Music that earned most <span className="cx-quiet">songs and releases</span>
          </h2>
          <ol className="inc-rank">
            {summary.music.map((m) => {
              const href = subjectHref(m);
              return (
                <li key={`${m.subject_type}-${m.subject_id}`}>
                  <span className="inc-rank-name">
                    {href ? (
                      <Link href={href} className="cr-focus">
                        {m.title ?? "Untitled"}
                      </Link>
                    ) : (
                      (m.title ?? "Untitled")
                    )}
                    <span className="cx-quiet block">
                      {m.subject_type === "RELEASE" ? "Release" : "Song"} · {actName(data, m.act_id)}
                    </span>
                  </span>
                  <span className="inc-share inc-share-thin">
                    <span className="inc-share-fill" style={{ "--w": barShare(m.net_minor, topMusic).toFixed(4) } as React.CSSProperties} />
                  </span>
                  <span className="inc-rank-num">
                    <M v={m.net_minor} c={currency} />
                    <span className="cx-quiet">
                      {formatCount(m.sales)} · kept <M v={m.kept_minor} c={currency} />
                    </span>
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
        <section className="cx-glass cr-cut cx-pad" aria-labelledby="inc-events" data-spot>
          <h2 id="inc-events" className="cx-section-title">
            Events <span className="cx-quiet">ticket money; Corner Room&apos;s share not decided</span>
          </h2>
          {summary.events.length ? (
            <ol className="inc-rank">
              {summary.events.map((e) => (
                <li key={e.event_id ?? "none"}>
                  <span className="inc-rank-name">
                    {e.event_id ? (
                      <Link href={`/events/${e.event_id}`} className="cr-focus">
                        {e.title ?? "An event"}
                      </Link>
                    ) : (
                      "An event"
                    )}
                  </span>
                  <span className="inc-rank-num">
                    <M v={e.net_minor} c={currency} />
                    <span className="cx-quiet">
                      {formatCount(e.sales)} {e.sales === 1 ? "order line" : "order lines"} · refunded <M v={e.refunded_minor} c={currency} />
                    </span>
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="cx-quiet">No ticket sales yet.</p>
          )}
        </section>
      </div>
    </div>
  );
}

// ---------- milestones ----------

function Milestones({ data, summary, currency }: { data: CornerRoomIncome; summary: IncomeSummary; currency: string }) {
  const groups = useMemo(() => milestonesByMonth(summary.milestones), [summary.milestones]);
  const act = (id: string | null) => actName(data, id);
  if (!groups.length) return <p className="cx-quiet">No milestones yet: the first sale will be the first one.</p>;
  let n = 0;
  return (
    <section className="cx-glass cr-cut cx-pad" aria-labelledby="inc-ms" data-spot>
      <h2 id="inc-ms" className="cx-section-title">
        Milestones <span className="cx-quiet">newest first · money marks after refunds</span>
      </h2>
      <ol className="inc-tl">
        {groups.map((g) => (
          <li key={g.month} className="inc-tl-month">
            <p className="inc-tl-head">{monthLabel(g.month)}</p>
            <ol>
              {g.items.map((m: IncomeMilestone) => {
                const words = milestoneWords(m, currency, act);
                const href = subjectHref(m);
                n += 1;
                return (
                  <li key={`${m.kind}-${m.at}-${m.amount_minor ?? m.count ?? m.pipeline}-${m.act_id ?? ""}`} className="inc-ms cx-rise" data-kind={m.kind} style={{ "--i": Math.min(n, 14) } as React.CSSProperties}>
                    <span className="inc-ms-node" aria-hidden="true">
                      {m.kind === "PAID_REACHED" || m.kind === "KEPT_REACHED" ? <TrendingUp /> : m.kind === "SALES" ? <Award /> : <Flag />}
                    </span>
                    <span className="inc-ms-body">
                      <span className="inc-ms-title">{words.title}</span>
                      <span className="cx-quiet">
                        {href ? (
                          <Link href={href} className="cr-focus">
                            {words.detail}
                          </Link>
                        ) : (
                          words.detail
                        )}
                      </span>
                    </span>
                    <DateTime value={m.at} className="inc-ms-when" />
                  </li>
                );
              })}
            </ol>
          </li>
        ))}
      </ol>
    </section>
  );
}

// ---------- every sale ----------

const STATES: (IncomeState | "ALL")[] = ["ALL", "KEPT", "NO_RATE", "NOT_DECIDED"];

function EverySale({ data, currency }: { data: CornerRoomIncome; currency: string }) {
  const [pipeline, setPipeline] = useState<IncomePipeline | "ALL">("ALL");
  const [state, setState] = useState<IncomeState | "ALL">("ALL");
  const [q, setQ] = useState("");
  const act = (id: string | null) => actName(data, id);
  const mine = useMemo(() => data.recent.filter((l) => l.currency_code === currency), [data.recent, currency]);
  const lines = useMemo(() => filterLines(mine, { pipeline, state, q }, act), [mine, pipeline, state, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const present = PIPELINES.filter((p) => mine.some((l) => l.pipeline === p));
  return (
    <section className="cx-glass cr-cut cx-pad" aria-labelledby="inc-sales">
      <div className="cx-section-title">
        <h2 id="inc-sales">Every sale</h2>
        <span className="cx-quiet">
          {data.total_lines > data.recent.length ? `The newest ${formatCount(data.recent.length)} of ${formatCount(data.total_lines)}` : `${formatCount(mine.length)} in all`}
        </span>
      </div>
      <div className="inc-toolbar">
        <label className="cx-search cr-cut">
          <Search aria-hidden="true" className="size-4" />
          <span className="sr-only">Search sales</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search a title, act, wallet or order" />
        </label>
        <div className="cx-chips !p-0" role="group" aria-label="Source">
          {(["ALL", ...present] as const).map((p) => (
            <button key={p} type="button" className="cx-chip cr-cut cr-focus" aria-pressed={pipeline === p} onClick={() => setPipeline(p)}>
              {p === "ALL" ? "All sources" : PIPELINE_LABEL[p]}
            </button>
          ))}
        </div>
        <div className="cx-chips !p-0" role="group" aria-label="Corner Room's part">
          {STATES.map((s) => (
            <button key={s} type="button" className="cx-chip cr-cut cr-focus" aria-pressed={state === s} onClick={() => setState(s)}>
              {s === "ALL" ? "Any" : STATE_LABEL[s]}
            </button>
          ))}
        </div>
      </div>
      {lines.length ? (
        <div className="overflow-x-auto" role="region" aria-label="Sales" tabIndex={0}>
          <table className="inc-table">
            <thead>
              <tr>
                <th>When</th>
                <th>What</th>
                <th>Source</th>
                <th>Paid with</th>
                <th className="num">Paid</th>
                <th className="num">Refunded</th>
                <th className="num">Artists</th>
                <th className="num">Corner Room</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l: IncomeLine) => {
                const href = subjectHref(l);
                return (
                  <tr key={l.key}>
                    <td className="tabular-nums">
                      <DateTime value={l.at} />
                    </td>
                    <td>
                      {href ? (
                        <Link href={href} className="cr-focus font-semibold">
                          {l.title ?? "Untitled"}
                        </Link>
                      ) : (
                        <span className="font-semibold">{l.title ?? "Untitled"}</span>
                      )}
                      <span className="cx-quiet block">
                        {l.subject_type === "EVENT" ? "Tickets" : `${l.subject_type === "RELEASE" ? "Release" : "Song"} · ${act(l.act_id)}`}
                        {l.order_ref ? <span className="cx-mono"> · {l.order_ref}</span> : null}
                        {l.collectible ? " · earns a collectible" : ""}
                      </span>
                    </td>
                    <td>
                      <span className="inc-pipe" data-pipe={l.pipeline}>
                        {PIPELINE_LABEL[l.pipeline]}
                      </span>
                    </td>
                    <td>{methodLabel(l.method, l.pipeline)}</td>
                    <td className="num">
                      <M v={l.paid_minor} c={l.currency_code} />
                    </td>
                    <td className="num">{l.refunded_minor ? <M v={l.refunded_minor} c={l.currency_code} /> : <span className="cx-quiet">None</span>}</td>
                    <td className="num">
                      {l.artists_minor !== null ? <M v={l.artists_minor} c={l.currency_code} /> : <span className="cx-quiet">{l.state === "NOT_DECIDED" ? "Not decided" : "No rate yet"}</span>}
                    </td>
                    <td className="num">
                      {l.kept_minor !== null ? <M v={l.kept_minor} c={l.currency_code} className="font-semibold" /> : <span className="inc-flag">{STATE_LABEL[l.state]}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="cx-quiet">No sales match.</p>
      )}
    </section>
  );
}

// ---------- the page ----------

export function IncomeView({ data, onRefresh, refreshing }: { data: CornerRoomIncome; onRefresh?: () => void; refreshing?: boolean }) {
  const spotRef = useSpotlight<HTMLDivElement>();
  const [currency, setCurrency] = useState(data.main_currency);
  const [tab, setTab] = useState<IncomeTab>("overview");
  useEffect(() => {
    const read = () => setTab(tabForHash(window.location.hash));
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, []);
  const choose = (id: string) => {
    setTab(id as IncomeTab);
    history.replaceState(null, "", id === "overview" ? window.location.pathname + window.location.search : `#${id}`);
  };
  const summary = data.by_currency[currency];
  const t = summary?.totals;

  return (
    <div className="cx inc" data-module="income" ref={spotRef}>
      <header className="cx-head">
        <div>
          <p className="cx-eyebrow">Money · Income</p>
          <h1 className="cx-title">Corner Room income</h1>
          <p className="cx-lede">
            What Corner Room earns from every source, sale by sale: what fans paid, what went back as refunds, each act&apos;s share at its agreed rate, and
            what Corner Room kept. Worked out from orders every time this page opens.
          </p>
        </div>
        <div className="inc-head-side">
          {data.currencies.length > 1 ? (
            <div className="cx-chips !p-0" role="group" aria-label="Currency">
              {data.currencies.map((c) => (
                <button key={c} type="button" className="cx-chip cr-cut cr-focus" aria-pressed={currency === c} onClick={() => setCurrency(c)}>
                  {c}
                </button>
              ))}
            </div>
          ) : null}
          {onRefresh ? (
            <button type="button" className="cx-ghost cr-cut cr-focus" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw aria-hidden="true" className={`size-4 ${refreshing ? "animate-spin" : ""}`} /> Refresh
            </button>
          ) : null}
          <span className="cx-quiet">
            Worked out <DateTime value={data.generated_at} />
          </span>
        </div>
      </header>

      {!summary || !t ? (
        <section className="cx-glass cr-cut cx-pad inc-empty">
          <Sparkles aria-hidden="true" />
          <p>No sales yet. The first paid order will show here with every detail.</p>
        </section>
      ) : (
        <>
          <section className="inc-hero cx-glass cr-cut" aria-labelledby="inc-kept" data-spot>
            <div className="inc-hero-main">
              <p id="inc-kept" className="inc-hero-label">
                Corner Room has kept
              </p>
              <RollingAmount key={`${currency}-${t.kept_minor}`} minor={t.kept_minor} currency={currency} />
              <p className="inc-hero-sub">{keptLine(t, currency)}</p>
              <p className="cx-quiet">
                Since <DateTime value={t.first_at ?? data.generated_at} format="date" /> · {formatCount(t.sales)} {t.sales === 1 ? "sale" : "sales"} ·{" "}
                {formatCount(t.acts)} {t.acts === 1 ? "act" : "acts"}
              </p>
            </div>
            <Flow totals={t} currency={currency} />
          </section>

          <div className="cx-tiles" style={{ "--cx-cols": 6 } as React.CSSProperties}>
            <StatTile label="Fans paid" value={<M v={t.paid_minor} c={currency} />} hint="Before refunds" />
            <StatTile label="Refunded" value={<M v={t.refunded_minor} c={currency} />} hint="Given back" tone={t.refunded_minor ? "warning" : undefined} style={{ "--i": 1 } as React.CSSProperties} />
            <StatTile label="Artists' share" value={<M v={t.artists_minor} c={currency} />} hint="At their rates" style={{ "--i": 2 } as React.CSSProperties} />
            <StatTile label="Corner Room kept" value={<M v={t.kept_minor} c={currency} />} hint="Known so far" tone="positive" style={{ "--i": 3 } as React.CSSProperties} />
            <StatTile
              label="No rate yet"
              value={formatCount(t.no_rate_sales)}
              hint={t.no_rate_sales ? <M v={t.no_rate_net_minor} c={currency} /> : "Every sale has a rate"}
              tone={t.no_rate_sales ? "warning" : undefined}
              style={{ "--i": 4 } as React.CSSProperties}
            />
            <StatTile label="Sales" value={formatCount(t.sales)} hint={`${formatCount(t.music)} songs and releases`} style={{ "--i": 5 } as React.CSSProperties} />
          </div>

          <Tabs
            label="Income views"
            value={tab}
            onValueChange={choose}
            keepMounted
            items={INCOME_TABS.map((x) => ({
              id: x.id,
              label: x.label,
              content:
                x.id === "overview" ? (
                  <div className="grid gap-4">
                    <Records summary={summary} currency={currency} />
                    <MonthChart months={summary.months} currency={currency} />
                    <DayChart data={data} summary={summary} currency={currency} />
                  </div>
                ) : x.id === "sources" ? (
                  <Sources data={data} summary={summary} currency={currency} />
                ) : x.id === "acts" ? (
                  <ActsAndMusic data={data} summary={summary} currency={currency} />
                ) : x.id === "milestones" ? (
                  <Milestones data={data} summary={summary} currency={currency} />
                ) : (
                  <EverySale data={data} currency={currency} />
                ),
            }))}
          />
          <p className="cx-quiet inc-foot">
            Counted: paid music and ticket orders and payments made by hand before launch. Not counted: staff test buys, music given free, orders paid with
            gift credit. Tickets show in full, but Corner Room&apos;s share of them is not decided yet, so they never add to what Corner Room kept. A sale with no
            royalty rate yet keeps nothing known until a rate is set on <Link href="/staff/royalties" className="cr-focus underline">Royalties</Link>.
          </p>
        </>
      )}
    </div>
  );
}
