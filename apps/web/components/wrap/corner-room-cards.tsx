"use client";

/* Corner Room's own Wrap cards (owner, 2026-11-29, D-WRAP-02): the platform's look back, in the same
 * carnival glass as a listener's Wrap. Every number comes from the server's engine (checked against
 * itself before it was kept); nothing here counts. Songs and releases open their own pages; no fan
 * is ever named. Sikat only for words, Archivo for every numeral (brand). */

import Link from "next/link";
import type * as React from "react";

import { CalendarPage, CoasterView, Crate, Curtains, Emblem, PeopleLights, Podium } from "@/components/wrap/wrap-pieces";
import { ActPicture, Big, SongCover, Stat, Vinyl, Words } from "@/components/wrap/wrap-cards";
import type { CrWrap, CrWrapCard, CrWrapStats } from "@/features/wraps/api";
import {
  CR_CARD_WORDS,
  boughtTimes,
  busiestWeekday,
  countingDay,
  crFill,
  crHeadline,
  earlierLine,
  percentOf,
} from "@/lib/corner-room-wrap-view";
import { coverUrl } from "@/lib/cover-view";
import { formatCount } from "@/lib/format/count";
import { minutesAsTime, oneInEvery, openingWords, seedOf } from "@/lib/wrap-style-view";
import { DAY_PART_WORDS, biggestMonth, hourLabel, monthLabel, plural } from "@/lib/wrap-view";
import { CoverArt } from "@/components/brand/cover-art";

type Body = (p: { wrap: CrWrap; stats: CrWrapStats }) => React.ReactNode;

function actHref(act: { act_id: string; kind: "SOLO" | "BAND" | null }): string {
  return act.kind === "BAND" ? `/bands/${act.act_id}` : `/artists/${act.act_id}`;
}

function initials(text: string | null | undefined): string {
  return (text || "?").trim().slice(0, 2).toUpperCase();
}

const monthListens = (s: CrWrapStats) => s.months.map((m) => m.listens);

const BODIES: Record<CrWrapCard["key"], Body> = {
  INTRO: ({ wrap, stats }) => {
    const card = wrap.cards.find((c) => c.key === "INTRO");
    const { tagline } = openingWords(crHeadline("INTRO", card?.title ?? null, wrap), crFill(wrap.tagline, wrap.year, stats));
    return (
      <div className="wr-intro">
        <span className="wr-ticket" aria-hidden>
          <span>Admit everyone</span>
          <span className="wr-ticket-year">{wrap.year}</span>
        </span>
        {tagline ? (
          <p className="wr-tagline">
            <Words text={tagline} />
          </p>
        ) : null}
        {wrap.intro ? <p className="wr-lede">{crFill(wrap.intro, wrap.year, stats)}</p> : null}
        <Emblem hours={stats.hours} months={monthListens(stats)} seed={seedOf(wrap.id)} className="wr-emblem-back" />
      </div>
    );
  },
  LISTENING: ({ stats }) => (
    <div className="wr-stack">
      <Big value={stats.minutes} unit="minutes" />
      {minutesAsTime(stats.minutes) ? <p className="wr-lede">{minutesAsTime(stats.minutes)}</p> : null}
      <div className="wr-wells">
        <Stat label={stats.listens === 1 ? "listen" : "listens"} value={formatCount(stats.listens)} />
        <Stat label={stats.listeners === 1 ? "listener" : "listeners"} value={formatCount(stats.listeners)} />
        <Stat label={stats.songs === 1 ? "song" : "songs"} value={formatCount(stats.songs)} />
        <Stat label={stats.acts === 1 ? "act" : "acts"} value={formatCount(stats.acts)} />
      </div>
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
        {oneInEvery(song.listens, stats.listens) ? <p className="wr-meta">{oneInEvery(song.listens, stats.listens)}</p> : null}
      </div>
    );
  },
  TOP_SONGS: ({ stats }) => (
    <div className="wr-chart">
      <Podium
        items={stats.top_songs.slice(0, 3).map((s) => ({ key: s.track_id, title: s.title, act: s.act, listens: s.listens, cover: <SongCover song={s} size={480} /> }))}
        wrapItem={(item, _i, inside) => (
          <Link href={`/tracks/${item.key}`} className="wr-podium-btn">
            {inside}
          </Link>
        )}
      />
      {stats.top_songs.length > 3 ? (
        <ol className="wr-stubs" start={4}>
          {stats.top_songs.slice(3, 6).map((s, i) => (
            <li key={s.track_id} className="wr-stub" style={{ "--i": i + 3 } as React.CSSProperties}>
              <Link href={`/tracks/${s.track_id}`} className="wr-stub-btn">
                <span className="wr-stub-rank">{i + 4}</span>
                <SongCover song={s} size={160} className="wr-cover wr-cover-xs" />
                <span className="wr-stub-text">
                  <span className="wr-stub-title">{s.title ?? "Not available"}</span>
                  <span className="wr-stub-act">{s.act ?? "Not available"}</span>
                </span>
                <span className="wr-stub-n">{formatCount(s.listens)}</span>
              </Link>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  ),
  TOP_ACTS: ({ stats }) => {
    const [first, ...rest] = stats.top_acts;
    return (
      <div className="wr-stage-acts">
        <Link href={actHref(first)} className="wr-headliner cr-focus">
          <span className="wr-spot" aria-hidden>
            <span />
            <span />
          </span>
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
          <span className="wr-spot" aria-hidden>
            <span />
            <span />
          </span>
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
  CLOCK: ({ wrap, stats }) => {
    const part = stats.day_part ? DAY_PART_WORDS[stats.day_part] : null;
    return (
      <div className="wr-stack wr-centre">
        <Emblem
          hours={stats.hours}
          months={monthListens(stats)}
          seed={seedOf(wrap.id)}
          className="wr-emblem-clock"
          label={`Most listens at ${hourLabel(stats.peak_hour ?? 0)}, Dhaka time`}
        >
          <text y="4" textAnchor="middle" className="wr-clock-time">
            {hourLabel(stats.peak_hour ?? 0)}
          </text>
          <text y="17" textAnchor="middle" className="wr-clock-sub">
            our hour
          </text>
        </Emblem>
        {part ? <p className="wr-lede">Corner Room is a {part.name.toLowerCase()} kind of place.</p> : null}
      </div>
    );
  },
  MONTHS: ({ stats }) => {
    const best = biggestMonth(stats.months);
    const song = best ? stats.song_of_month.find((m) => m.month === best.month) : null;
    return (
      <div className="wr-stack">
        <CoasterView months={stats.months} rider={song ? <SongCover song={song} size={160} className="wr-coaster-cover" /> : null} />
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
        <CalendarPage day={day.day} />
        <Big value={day.listens} unit={day.listens === 1 ? "listen" : "listens"} />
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
      {stats.listeners ? (
        <>
          <PeopleLights percent={Number.parseInt(percentOf(stats.new_listeners, stats.listeners), 10)} />
          <p className="wr-lede">{percentOf(stats.new_listeners, stats.listeners)} of everyone who listened was new.</p>
        </>
      ) : null}
    </div>
  ),
  COLLECTION: ({ stats }) => {
    const most = stats.bought.most_bought;
    // Only one kind was bought: the big number already says it.
    const both = stats.bought.releases > 0 && stats.bought.songs > 0;
    return (
      <div className="wr-stack">
        <Crate
          count={boughtTimes(stats.bought)}
          front={
            most && !most.id.startsWith("sample-") ? (
              <CoverArt
                src={coverUrl(most.kind === "TRACK" ? { track: most.id } : { release: most.id }, 480)}
                fallback={<span className="wr-cover-fallback">{initials(most.title)}</span>}
                className="wr-crate-cover"
              />
            ) : null
          }
        />
        <Big value={boughtTimes(stats.bought)} unit={boughtTimes(stats.bought) === 1 ? "time music was bought" : "times music was bought"} />
        <div className="wr-wells">
          {both ? (
            <Stat label={stats.bought.releases === 1 ? "release" : "releases"} value={formatCount(stats.bought.releases)} />
          ) : null}
          {both ? (
            <Stat label={stats.bought.songs === 1 ? "song on its own" : "songs on their own"} value={formatCount(stats.bought.songs)} />
          ) : null}
          <Stat label={stats.bought.buyers === 1 ? "buyer" : "buyers"} value={formatCount(stats.bought.buyers)} />
          {stats.bought.preorders ? <Stat label={stats.bought.preorders === 1 ? "pre-order" : "pre-orders"} value={formatCount(stats.bought.preorders)} /> : null}
        </div>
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
  let headline = crHeadline(card.key, card.title, wrap);
  if (card.key === "INTRO") headline = openingWords(headline, crFill(wrap.tagline, wrap.year, wrap.stats)).headline;
  return (
    <article className="wr-card cr-cut" data-card={card.key} aria-roledescription="Wrap card">
      <span className="wr-sheen" aria-hidden />
      {card.key === "INTRO" ? <Curtains /> : null}
      <p className="wr-eyebrow">
        <span>{CR_CARD_WORDS[card.key].name}</span>
        <span className="wr-eyebrow-year">{wrap.year}</span>
      </p>
      <h2 className="wr-headline">
        <Words text={headline} />
      </h2>
      <div className="wr-body">
        <Body wrap={wrap} stats={wrap.stats} />
      </div>
    </article>
  );
}
