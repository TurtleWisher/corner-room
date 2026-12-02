"use client";

/* Corner Room's own Wrap cards (owner, 2026-11-29, D-WRAP-02): the platform's look back, in the same
 * carnival glass as a listener's Wrap. Every number comes from the server's engine (checked against
 * itself before it was kept); nothing here counts. Songs and releases open their own pages; no fan
 * is ever named. Sikat only for words, Archivo for every numeral (brand). */

import Link from "next/link";
import type * as React from "react";

import { ActPicture, Big, SongCover, Stat, Vinyl, Words } from "@/components/wrap/wrap-cards";
import type { CrWrap, CrWrapCard, CrWrapStats } from "@/features/wraps/api";
import {
  CR_CARD_WORDS,
  boughtTimes,
  busiestWeekday,
  countingDay,
  crFill,
  crHeadline,
  dayLabel,
  earlierLine,
  percentOf,
} from "@/lib/corner-room-wrap-view";
import { coverUrl } from "@/lib/cover-view";
import { formatCount } from "@/lib/format/count";
import { DAY_PART_WORDS, barHeights, biggestMonth, hourLabel, monthLabel, plural } from "@/lib/wrap-view";
import { CoverArt } from "@/components/brand/cover-art";

type Body = (p: { wrap: CrWrap; stats: CrWrapStats }) => React.ReactNode;

function actHref(act: { act_id: string; kind: "SOLO" | "BAND" | null }): string {
  return act.kind === "BAND" ? `/bands/${act.act_id}` : `/artists/${act.act_id}`;
}

function initials(text: string | null | undefined): string {
  return (text || "?").trim().slice(0, 2).toUpperCase();
}

const BODIES: Record<CrWrapCard["key"], Body> = {
  INTRO: ({ wrap }) => (
    <div className="wr-intro">
      <span className="wr-ticket" aria-hidden>
        <span>Everyone</span>
        <span className="wr-ticket-year">{wrap.year}</span>
      </span>
      <p className="wr-tagline">
        <Words text={crFill(wrap.tagline, wrap.year, wrap.stats)} />
      </p>
      {wrap.intro ? <p className="wr-lede">{crFill(wrap.intro, wrap.year, wrap.stats)}</p> : null}
    </div>
  ),
  LISTENING: ({ stats }) => (
    <div className="wr-stack">
      <Big value={stats.minutes} unit="minutes" />
      <div className="wr-wells">
        <Stat label={stats.listens === 1 ? "listen" : "listens"} value={formatCount(stats.listens)} />
        <Stat label={stats.listeners === 1 ? "listener" : "listeners"} value={formatCount(stats.listeners)} />
        <Stat label={stats.songs === 1 ? "song" : "songs"} value={formatCount(stats.songs)} />
      </div>
      <p className="wr-lede">From {plural(stats.acts, "act")}, heard all the way through and counted.</p>
      {earlierLine(stats.earlier_plays, stats.counting_began) ? (
        <p className="wr-meta">{earlierLine(stats.earlier_plays, stats.counting_began)}</p>
      ) : null}
    </div>
  ),
  TOP_SONG: ({ stats }) => {
    const song = stats.top_songs[0];
    return (
      <div className="wr-prize">
        <Vinyl song={song} />
        <Link href={`/tracks/${song.track_id}`} className="wr-song-title cr-focus">
          {song.title ?? "Not available"}
        </Link>
        <p className="wr-song-act">{song.act ?? "Not available"}</p>
        {song.earlier ? (
          <p className="wr-meta">
            {plural(song.listens, "listen")}, {formatCount(song.earlier)} of them before counting began on{" "}
            {countingDay(stats.counting_began)}
          </p>
        ) : (
          <p className="wr-meta">
            {plural(song.listens, "listen")} from {plural(song.listeners, "listener")}
          </p>
        )}
      </div>
    );
  },
  TOP_SONGS: ({ stats }) => (
    <ol className="wr-stubs">
      {stats.top_songs.slice(0, 6).map((s, i) => (
        <li key={s.track_id} className="wr-stub" style={{ "--i": i } as React.CSSProperties}>
          <Link href={`/tracks/${s.track_id}`} className="wr-stub-btn">
            <span className="wr-stub-rank">{i + 1}</span>
            <SongCover song={s} size={160} className="wr-cover wr-cover-sm" />
            <span className="wr-stub-text">
              <span className="wr-stub-title">{s.title ?? "Not available"}</span>
              <span className="wr-stub-act">{s.act ?? "Not available"}</span>
            </span>
            <span className="wr-stub-n">{formatCount(s.listens)}</span>
          </Link>
        </li>
      ))}
    </ol>
  ),
  TOP_ACTS: ({ stats }) => {
    const [first, ...rest] = stats.top_acts;
    return (
      <div className="wr-stage-acts">
        <Link href={actHref(first)} className="wr-headliner cr-focus">
          <span className="wr-spot" aria-hidden />
          <ActPicture act={first} className="wr-act-pic wr-act-pic-xl" />
          <span className="wr-song-title">{first.name ?? "Not available"}</span>
          <span className="wr-meta">
            {plural(first.listeners, "listener")} · {plural(first.listens, "listen")}
          </span>
        </Link>
        {rest.length ? (
          <ul className="wr-support">
            {rest.slice(0, 4).map((a, i) => (
              <li key={a.act_id} style={{ "--i": i } as React.CSSProperties}>
                <ActPicture act={a} />
                <span className="wr-support-rank">{i + 2}</span>
                <span className="wr-support-name">{a.name ?? "Not available"}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  },
  BREAKOUT: ({ stats }) => {
    const b = stats.breakout!;
    return (
      <div className="wr-stage-acts">
        <Link href={actHref(b)} className="wr-headliner cr-focus">
          <span className="wr-spot" aria-hidden />
          <ActPicture act={b} className="wr-act-pic wr-act-pic-xl" />
          <span className="wr-song-title">{b.name ?? "Not available"}</span>
        </Link>
        <p className="wr-lede">
          {plural(b.new_listeners, "person", "people")} heard {b.name ?? "this act"} for the first time.
        </p>
      </div>
    );
  },
  NEW_MUSIC: ({ stats }) => (
    <div className="wr-stack">
      <Big value={stats.new_music.releases} unit={stats.new_music.releases === 1 ? "new release" : "new releases"} />
      <ul className="wr-posters">
        {stats.new_music.list.slice(0, 4).map((r) => (
          <li key={r.release_id}>
            <Link href={`/releases/${r.release_id}`} className="contents">
              <CoverArt
                src={coverUrl({ release: r.release_id }, 160)}
                fallback={<span className="wr-cover-fallback">{initials(r.title)}</span>}
                className="wr-cover wr-cover-sm"
              />
              <span className="wr-stub-text">
                <span className="wr-stub-title">{r.title}</span>
                <span className="wr-stub-act">{r.act ?? "Not available"}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  ),
  CLOCK: ({ stats }) => {
    const heights = barHeights(stats.hours);
    const part = stats.day_part ? DAY_PART_WORDS[stats.day_part] : null;
    return (
      <div className="wr-stack">
        <svg viewBox="-120 -120 240 240" className="wr-clock" role="img" aria-label={`Most listens at ${hourLabel(stats.peak_hour ?? 0)}, Dhaka time`}>
          <circle r="54" className="wr-clock-face" />
          {heights.map((h, i) => {
            const a = (i / 24) * Math.PI * 2 - Math.PI / 2;
            return (
              <line
                key={i}
                x1={Math.cos(a) * 60}
                y1={Math.sin(a) * 60}
                x2={Math.cos(a) * (64 + h * 52)}
                y2={Math.sin(a) * (64 + h * 52)}
                className={i === stats.peak_hour ? "wr-clock-bar wr-clock-peak" : "wr-clock-bar"}
                style={{ "--i": i } as React.CSSProperties}
              />
            );
          })}
          <text y="-6" textAnchor="middle" className="wr-clock-time">
            {hourLabel(stats.peak_hour ?? 0)}
          </text>
          <text y="16" textAnchor="middle" className="wr-clock-sub">
            our hour
          </text>
        </svg>
        {part ? <p className="wr-lede">Corner Room is a {part.name.toLowerCase()} kind of place.</p> : null}
      </div>
    );
  },
  MONTHS: ({ stats }) => {
    const heights = barHeights(stats.months.map((m) => m.listens));
    const best = biggestMonth(stats.months);
    const song = best ? stats.song_of_month.find((m) => m.month === best.month) : null;
    return (
      <div className="wr-stack">
        <div className="wr-lights" role="img" aria-label={best ? `Most listens in ${monthLabel(best.month)}: ${best.listens}` : "Listens by month"}>
          {stats.months.map((m, i) => (
            <span key={m.month} className="wr-light-col" data-best={best?.month === m.month || undefined} style={{ "--h": heights[i], "--i": i } as React.CSSProperties}>
              <span className="wr-light-bar" />
              <span className="wr-light-label">{monthLabel(m.month).slice(0, 1)}</span>
            </span>
          ))}
        </div>
        {best ? (
          <p className="wr-lede">
            {monthLabel(best.month)} was the biggest month, with {plural(best.listens, "listen")}
            {song?.title ? `. Its song: ${song.title}${song.act ? ` by ${song.act}` : ""}` : ""}.
          </p>
        ) : null}
      </div>
    );
  },
  BUSIEST_DAY: ({ stats }) => {
    const day = stats.busiest_day!;
    const week = busiestWeekday(stats.weekdays);
    return (
      <div className="wr-stack">
        <Big value={day.listens} unit={day.listens === 1 ? "listen" : "listens"} />
        <p className="wr-song-title">{dayLabel(day.day)}</p>
        {week ? <p className="wr-lede">Across the whole time, {week.name}s were the busiest day of the week.</p> : null}
      </div>
    );
  },
  COMMUNITY: ({ stats }) => (
    <div className="wr-stack">
      <Big value={stats.new_listeners} unit={stats.new_listeners === 1 ? "new listener" : "new listeners"} />
      <div className="wr-wells">
        <Stat label={stats.community.accounts === 1 ? "new account" : "new accounts"} value={formatCount(stats.community.accounts)} />
        <Stat label={stats.community.follows === 1 ? "follow" : "follows"} value={formatCount(stats.community.follows)} />
        {stats.previews.plays ? <Stat label="preview plays" value={formatCount(stats.previews.plays)} /> : null}
      </div>
      {stats.listeners ? <p className="wr-lede">{percentOf(stats.new_listeners, stats.listeners)} of everyone who listened was new.</p> : null}
    </div>
  ),
  COLLECTION: ({ stats }) => {
    const most = stats.bought.most_bought;
    return (
      <div className="wr-stack">
        <Big value={boughtTimes(stats.bought)} unit={boughtTimes(stats.bought) === 1 ? "time music was bought" : "times music was bought"} />
        <div className="wr-wells">
          {stats.bought.releases ? (
            <Stat label={stats.bought.releases === 1 ? "release" : "releases"} value={formatCount(stats.bought.releases)} />
          ) : null}
          {stats.bought.songs ? (
            <Stat label={stats.bought.songs === 1 ? "song on its own" : "songs on their own"} value={formatCount(stats.bought.songs)} />
          ) : null}
          <Stat label={stats.bought.buyers === 1 ? "buyer" : "buyers"} value={formatCount(stats.bought.buyers)} />
        </div>
        {stats.bought.preorders ? <p className="wr-meta">{plural(stats.bought.preorders, "pre-order")} before release day.</p> : null}
        {most?.title ? (
          <p className="wr-lede">
            Most bought: {most.title}
            {most.act ? ` by ${most.act}` : ""}, {plural(most.count, "time")}.
          </p>
        ) : null}
      </div>
    );
  },
  EVENTS: ({ stats }) => (
    <div className="wr-wells">
      <Stat label={stats.events.events === 1 ? "event" : "events"} value={formatCount(stats.events.events)} />
      <Stat label={stats.events.tickets === 1 ? "ticket" : "tickets"} value={formatCount(stats.events.tickets)} />
      <Stat label="through the door" value={formatCount(stats.events.checked_in)} />
    </div>
  ),
  GIFTS: ({ stats }) => (
    <div className="wr-wells">
      <Stat label={stats.gifts.fan === 1 ? "gift from a fan" : "gifts from fans"} value={formatCount(stats.gifts.fan)} />
      <Stat label={stats.gifts.music === 1 ? "gift from an act" : "gifts from acts"} value={formatCount(stats.gifts.music)} />
    </div>
  ),
  SUMMARY: ({ wrap, stats }) => (
    <div className="wr-summary">
      <div className="wr-wells">
        <Stat label="minutes" value={formatCount(stats.minutes)} />
        <Stat label="listeners" value={formatCount(stats.listeners)} />
        <Stat label="songs" value={formatCount(stats.songs)} />
      </div>
      {stats.top_songs.length ? (
        <ol className="wr-mini-list">
          {stats.top_songs.slice(0, 5).map((s, i) => (
            <li key={s.track_id}>
              <span className="wr-stub-rank">{i + 1}</span>
              <SongCover song={s} size={160} className="wr-cover wr-cover-xs" />
              <span className="wr-stub-title">{s.title ?? "Not available"}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {stats.top_acts[0]?.name ? <p className="wr-meta">Top act: {stats.top_acts[0].name}</p> : null}
      {wrap.outro ? <p className="wr-lede">{crFill(wrap.outro, wrap.year, stats)}</p> : null}
    </div>
  ),
};

export function CrWrapCardView({ card, wrap }: { card: CrWrapCard; wrap: CrWrap }) {
  const Body = BODIES[card.key];
  return (
    <article className="wr-card cr-cut" data-card={card.key} aria-roledescription="Wrap card">
      <span className="wr-sheen" aria-hidden />
      <p className="wr-eyebrow">
        <span>{CR_CARD_WORDS[card.key].name}</span>
        <span className="wr-eyebrow-year">{wrap.year}</span>
      </p>
      <h2 className="wr-headline">
        <Words text={crHeadline(card.key, card.title, wrap)} />
      </h2>
      <div className="wr-body">
        <Body wrap={wrap} stats={wrap.stats} />
      </div>
    </article>
  );
}
