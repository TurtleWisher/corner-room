"use client";

/*
 * Music audience (owner, 2026-11-29, D-AUDIENCE-01): one song's or release's audience for staff.
 * The music's own numbers and its listens and purchases per day, a podium of the top three, then
 * everyone ranked by what staff choose (listens, listening time, spent, touchpoints, gifts, most
 * recent) and narrowed by filters. Rows glide to their new place on every change (useFlip) and
 * open the person's page. The server counts everything; this only sorts, filters and draws.
 * Used by /staff/audience and the sample board /theme-kit/audience.
 */

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  BadgeCheck,
  Bookmark,
  ChevronRight,
  Download,
  Gift,
  Headphones,
  Heart,
  ListMusic,
  Search,
  ShoppingBag,
  UserPlus,
  type LucideIcon,
} from "lucide-react";

import { DateTime, Money } from "@/components/ds";
import { useSpotlight } from "@/components/ds/spotlight";
import { PersonMark, StatTile, TonePill, useNow } from "@/components/staff/customers-kit";
import { useFlip } from "@/components/staff/use-flip";
import { coverUrl } from "@/lib/cover-view";
import { profileHref, timeAgo } from "@/lib/customer-profile-view";
import { formatCount } from "@/lib/format/count";
import {
  audienceCsv,
  barShare,
  dhakaToday,
  fillDays,
  filterCount,
  FILTERS,
  HOW_LABEL,
  howTone,
  listenTime,
  mainCurrency,
  personName,
  rankPeople,
  SORTS,
  sortValue,
  TOUCHPOINT_LABEL,
  TOUCHPOINTS,
  type AudiencePerson,
  type FilterKey,
  type MusicAudience,
  type SortKey,
  type Touchpoint,
} from "@/lib/music-audience-view";

const ICON: Record<Touchpoint, LucideIcon> = {
  LISTENED: Headphones,
  OWNS: BadgeCheck,
  BOUGHT: ShoppingBag,
  GAVE_GIFT: Gift,
  LIKED: Heart,
  SAVED: Bookmark,
  IN_PLAYLIST: ListMusic,
  FOLLOWS_ACT: UserPlus,
};

function save(text: string, name: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** What a person's value reads as for the chosen ranking. */
function Value({ p, sort, currency }: { p: AudiencePerson; sort: SortKey; currency: string | null }) {
  if (sort === "listens") return <>{formatCount(p.listens)} {p.listens === 1 ? "listen" : "listens"}</>;
  if (sort === "listened_ms") return <>{listenTime(p.listened_ms)}</>;
  if (sort === "spent")
    return currency && p.spent[currency] ? <Money value={{ amount_minor: p.spent[currency], currency_code: currency }} minorDigits="always" /> : <>Nothing</>;
  if (sort === "touchpoints") return <>{p.touchpoints.length} of {TOUCHPOINTS.length}</>;
  if (sort === "gifts_given") return <>{formatCount(p.gifts_given)} {p.gifts_given === 1 ? "person" : "people"}</>;
  return <>{p.last_activity_at ? <DateTime value={p.last_activity_at} format="date" /> : "Not available"}</>;
}

function Touchpoints({ p }: { p: AudiencePerson }) {
  const has = new Set(p.touchpoints);
  return (
    <span className="au-touch" role="img" aria-label={p.touchpoints.length ? p.touchpoints.map((t) => TOUCHPOINT_LABEL[t]).join(", ") : "No touchpoints"}>
      {TOUCHPOINTS.map((t) => {
        const Icon = ICON[t];
        return (
          <span key={t} className="au-touch-dot" data-on={has.has(t) || undefined} title={TOUCHPOINT_LABEL[t]}>
            <Icon aria-hidden="true" />
          </span>
        );
      })}
    </span>
  );
}

// ---------- the chart ----------

function DayChart({ data, now }: { data: MusicAudience; now: Date }) {
  const [span, setSpan] = useState<30 | 90>(30);
  const [hover, setHover] = useState<number | null>(null);
  const series = useMemo(() => fillDays(data.daily, data.days, dhakaToday(now)).slice(-span), [data.daily, data.days, now, span]);
  const top = Math.max(1, ...series.map((d) => d.listens));
  const shown = hover !== null ? series[hover] : null;
  const listens = series.reduce((n, d) => n + d.listens, 0);
  const buys = series.reduce((n, d) => n + d.buys, 0);
  return (
    <section className="cx-glass cr-cut cx-pad au-chart" aria-labelledby="au-chart-title" data-spot>
      <div className="cx-section-title">
        <h2 id="au-chart-title">Listens and purchases per day</h2>
        <div className="cx-chips !p-0" role="group" aria-label="How many days">
          {([30, 90] as const).map((n) => (
            <button key={n} type="button" className="cx-chip cr-cut cr-focus" aria-pressed={span === n} onClick={() => setSpan(n)}>
              {n} days
            </button>
          ))}
        </div>
      </div>
      <p className="au-readout" aria-live="polite">
        {shown ? (
          <>
            <DateTime value={`${shown.day}T12:00:00+06:00`} format="date" /> · <strong>{formatCount(shown.listens)}</strong> listens ·{" "}
            <strong>{formatCount(shown.buys)}</strong> {shown.buys === 1 ? "purchase" : "purchases"}
          </>
        ) : (
          <>
            Last {span} days · <strong>{formatCount(listens)}</strong> counted listens · <strong>{formatCount(buys)}</strong>{" "}
            {buys === 1 ? "purchase" : "purchases"}
          </>
        )}
      </p>
      <div
        className="au-bars"
        key={span}
        role="img"
        aria-label={`Counted listens per day for the last ${span} days: ${formatCount(listens)} in all, ${formatCount(buys)} purchases.`}
        onMouseLeave={() => setHover(null)}
      >
        {series.map((d, i) => (
          <span
            key={d.day}
            className="au-bar"
            data-on={hover === i || undefined}
            style={{ "--h": barShare(d.listens, top).toFixed(3), "--i": i } as React.CSSProperties}
            onMouseEnter={() => setHover(i)}
          >
            <span className="au-bar-fill" />
            {d.buys ? <span className="au-buy" aria-hidden="true" /> : null}
          </span>
        ))}
      </div>
      <p className="au-legend">
        <span>
          <span className="au-key au-key-listen" aria-hidden="true" /> Counted listens
        </span>
        <span>
          <span className="au-key au-key-buy" aria-hidden="true" /> A day with a purchase
        </span>
      </p>
    </section>
  );
}

// ---------- podium ----------

function Podium({ people, sort, currency }: { people: AudiencePerson[]; sort: SortKey; currency: string | null }) {
  const top = people.slice(0, 3);
  if (!top.length) return null;
  // Second, first, third, the way a podium stands.
  const order = [top[1], top[0], top[2]].filter(Boolean) as AudiencePerson[];
  return (
    <section className="au-podium" aria-label="Top three">
      {order.map((p) => {
        const rank = top.indexOf(p) + 1;
        return (
          <Link key={`${sort}-${p.key}`} href={profileHref(p.key)} className="au-step cr-cut cr-focus" data-rank={rank}>
            <span className="au-rank" aria-label={`Number ${rank}`}>
              {rank}
            </span>
            <PersonMark name={personName(p)} seed={p.key} src={p.picture_url} size={rank === 1 ? "4rem" : "3.25rem"} />
            <span className="au-step-name">{personName(p)}</span>
            <span className="au-step-value">
              <Value p={p} sort={sort} currency={currency} />
            </span>
          </Link>
        );
      })}
    </section>
  );
}

// ---------- the whole view ----------

export function MusicAudienceView({ data, now: fixedNow, picker }: { data: MusicAudience; now?: Date; picker?: React.ReactNode }) {
  const ticking = useNow();
  const now = fixedNow ?? ticking;
  const spotRef = useSpotlight<HTMLDivElement>();
  const [sort, setSort] = useState<SortKey>("listens");
  const [filters, setFilters] = useState<FilterKey[]>([]);
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(60);
  const currency = useMemo(() => mainCurrency(data.people), [data.people]);
  const ranked = useMemo(() => rankPeople(data.people, { sort, filters, q }), [data.people, sort, filters, q]);
  const topValue = ranked.length ? sortValue(ranked[0], sort, currency) : 0;
  const listRef = useFlip<HTMLOListElement>(`${sort}|${filters.join(",")}|${q}|${limit}`);
  const m = data.music;
  const s = data.summary;
  const cover = m.kind === "release" ? coverUrl({ release: m.id }) : coverUrl({ track: m.id });
  const toggle = (k: FilterKey) => setFilters((f) => (f.includes(k) ? f.filter((x) => x !== k) : [...f, k]));
  const csvName = `corner-room-audience-${m.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "music"}-${dhakaToday(now)}.csv`;

  return (
    <div className="cx au" data-module="audience" ref={spotRef}>
      <header className="cx-head">
        <div>
          <p className="cx-eyebrow">Money · Music audience</p>
          <h1 className="cx-title">Music audience</h1>
          <p className="cx-lede">
            Pick a song or release to see everyone who has touched it, ranked by what matters to you: listens, listening time, money spent on it,
            gifts, or touchpoints (how many different ways they engaged). Open anyone for their whole history. Every view is recorded in the audit log.
          </p>
        </div>
      </header>
      {picker}

      <section className="au-hero">
        <div className="au-cover cr-cut" aria-hidden="true">
          {/* eslint-disable-next-line @next/next/no-img-element -- public cover addresses from the API */}
          {cover ? <img src={cover} alt="" onError={(e) => (e.currentTarget.style.visibility = "hidden")} /> : null}
        </div>
        <div className="min-w-0">
          <p className="cx-eyebrow">{m.kind === "release" ? `Release · ${formatCount(m.songs)} ${m.songs === 1 ? "song" : "songs"}` : "Song"}</p>
          <h2 className="au-title">{m.title}</h2>
          {m.act_name ? <p className="au-act">{m.act_name}</p> : null}
          <div className="cx-tiles mt-4" style={{ "--cx-cols": 4 } as React.CSSProperties}>
            <StatTile label="Listeners" value={formatCount(s.listeners)} hint={`${formatCount(s.listens)} counted listens`} tone="info" />
            <StatTile label="Listening time" value={listenTime(s.listened_ms)} hint="Really heard, in all" style={{ "--i": 1 } as React.CSSProperties} />
            <StatTile label="Own it" value={formatCount(s.owners)} hint={`${formatCount(s.buyers)} bought it themselves`} tone="positive" style={{ "--i": 2 } as React.CSSProperties} />
            <StatTile
              label="Didn't finish"
              value={formatCount(s.unfinished)}
              hint="Opened checkout, never paid"
              tone={s.unfinished ? "warning" : undefined}
              style={{ "--i": 3 } as React.CSSProperties}
            />
            <StatTile label="Gave it as a gift" value={formatCount(s.gift_givers)} hint="People who gave it" tone="accent" style={{ "--i": 4 } as React.CSSProperties} />
            <StatTile label="Liked" value={formatCount(s.liked)} hint={`${formatCount(s.in_playlists)} in a playlist`} style={{ "--i": 5 } as React.CSSProperties} />
            <StatTile label="Follow the act" value={formatCount(s.follow_act)} hint="Of this music's audience" style={{ "--i": 6 } as React.CSSProperties} />
            <StatTile label="Everyone" value={formatCount(s.people)} hint="Touched it in any way" style={{ "--i": 7 } as React.CSSProperties} />
          </div>
        </div>
      </section>

      <DayChart data={data} now={now} />

      <section className="cx-glass cr-cut cx-pad" aria-label="Rank and filter" data-spot>
        <div className="au-sorts" role="radiogroup" aria-label="Rank by">
          {SORTS.map((o) => (
            <button key={o.key} type="button" role="radio" aria-checked={sort === o.key} className="au-sort cr-cut cr-focus" onClick={() => setSort(o.key)} title={o.hint}>
              {o.label}
            </button>
          ))}
        </div>
        <div className="cx-toolbar mt-3">
          <label className="cx-search cr-cut">
            <Search aria-hidden="true" />
            <span className="sr-only">Search people</span>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or email" maxLength={120} />
          </label>
          <button type="button" className="cx-lamp cr-cut cr-focus" disabled={ranked.length === 0} onClick={() => save(audienceCsv(ranked), csvName)}>
            <Download aria-hidden="true" className="size-4" /> Download CSV ({formatCount(ranked.length)})
          </button>
        </div>
        <div className="cx-chips mt-3" role="group" aria-label="Filters (all chosen ones apply)">
          {FILTERS.map((f) => (
            <button key={f.key} type="button" className="cx-chip cr-cut cr-focus" aria-pressed={filters.includes(f.key)} onClick={() => toggle(f.key)}>
              {f.label} <span className="cx-chip-count">{formatCount(filterCount(data.people, f.key))}</span>
            </button>
          ))}
          {filters.length ? (
            <button type="button" className="cx-chip cr-cut cr-focus" onClick={() => setFilters([])}>
              Clear
            </button>
          ) : null}
        </div>
      </section>

      <Podium people={ranked} sort={sort} currency={currency} />

      <section className="cx-glass cr-cut" aria-labelledby="au-list-title">
        <div className="cx-pad flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="au-list-title" className="text-sm font-semibold">
            {formatCount(ranked.length)} {ranked.length === 1 ? "person" : "people"}
            <span className="font-normal text-fg-muted"> ranked by {SORTS.find((o) => o.key === sort)?.label.toLowerCase()}</span>
          </h2>
          {data.truncated ? <span className="cx-quiet">The audience is very large: the first 5,000 are shown.</span> : null}
        </div>
        {ranked.length === 0 ? (
          <p className="cx-pad cx-quiet">Nobody matches.</p>
        ) : (
          <>
            <div className="au-row au-row-head" aria-hidden="true">
              <span>#</span>
              <span>Person</span>
              <span>{sort === "touchpoints" ? "How many" : SORTS.find((o) => o.key === sort)?.label}</span>
              <span>Touchpoints</span>
              <span>Owns it</span>
              <span />
            </div>
            <ol className="au-list" ref={listRef}>
              {ranked.slice(0, limit).map((p, i) => {
                const value = sortValue(p, sort, currency);
                const ago = timeAgo(p.last_activity_at, now);
                return (
                  <li key={p.key} data-flip={p.key}>
                    <Link href={profileHref(p.key)} className="au-row cr-focus">
                      <span className="au-num" data-top={i < 3 || undefined}>
                        {i + 1}
                      </span>
                      <span className="cx-who">
                        <PersonMark name={personName(p)} seed={p.key} src={p.picture_url} />
                        <span className="cx-who-text">
                          <span className="cx-name">{personName(p)}</span>
                          <span className="cx-sub">
                            {p.email ?? "No email"}
                            {ago ? ` · ${ago}` : ""}
                          </span>
                        </span>
                      </span>
                      <span className="au-metric">
                        <span className="au-metric-value">
                          <Value p={p} sort={sort} currency={currency} />
                        </span>
                        {sort !== "recent" ? (
                          <span className="au-meter" aria-hidden="true">
                            <span style={{ transform: `scaleX(${barShare(value, topValue).toFixed(3)})` }} />
                          </span>
                        ) : null}
                      </span>
                      <Touchpoints p={p} />
                      <span className="au-own">
                        {p.owns ? (
                          <TonePill tone={howTone(p.how)}>{p.how ? HOW_LABEL[p.how] : "Owns it"}</TonePill>
                        ) : p.unfinished && !p.paid_orders ? (
                          <TonePill tone="warning">Didn&apos;t pay</TonePill>
                        ) : (
                          <TonePill tone="neutral">No</TonePill>
                        )}
                      </span>
                      <ChevronRight aria-hidden="true" className="cx-chev hidden md:block" />
                    </Link>
                  </li>
                );
              })}
            </ol>
            {ranked.length > limit ? (
              <div className="cx-more">
                <button type="button" className="cx-ghost cr-cut cr-focus" onClick={() => setLimit(limit + 60)}>
                  Show {formatCount(Math.min(60, ranked.length - limit))} more
                </button>
              </div>
            ) : null}
          </>
        )}
      </section>
      <p className="cx-quiet">
        Not counted per person, on purpose: preview plays, email link presses and pre-sale page visits are only ever counted without names.
      </p>
    </div>
  );
}
