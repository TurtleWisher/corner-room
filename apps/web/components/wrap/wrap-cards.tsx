"use client";

/* Corner Room Wrap cards (owner, 2026-11-28, D-WRAP-01). One card per part of the person's look
 * back, drawn as carnival pieces in glass: curtains, rolling counters, a record, a podium, a stage of
 * acts, a strength tester for fan rank, an emblem grown from their hours, a week of bulbs, a roller
 * coaster of months, string lights for days in a row and the act their listening makes them
 * (pieces in wrap-pieces.tsx; owner, 2026-12-19, D-WRAP-03). Every number comes from the API; nothing here counts or invents. Sikat is only for
 * words; every numeral is Archivo (brand). */

import { Play } from "lucide-react";
import type * as React from "react";

import { CoverArt } from "@/components/brand/cover-art";
import { ActReveal, CoasterView, Crate, Curtains, Emblem, Odometer, Podium, StringLights, WeekWall } from "@/components/wrap/wrap-pieces";
import { YEAR_PATTERN, YearMark } from "@/components/wrap/year-mark";
import type { MyWrap, WrapAct, WrapCard, WrapSong, WrapStats } from "@/features/wraps/api";
import { coverUrl } from "@/lib/cover-view";
import { formatCount } from "@/lib/format/count";
import { RIDE_WORDS, actName, actReason, emblemLetter, lightLine, minutesAsTime, oneInEvery, openingWords, seedOf, weekdayName } from "@/lib/wrap-style-view";
import {
  CARD_WORDS,
  DAY_PART_WORDS,
  biggestMonth,
  fillIn,
  headlineFor,
  hourLabel,
  monthLabel,
  plural,
  type FillContext,
} from "@/lib/wrap-view";

/** Display words in Sikat with any numerals set in Archivo (Sikat never draws numerals); a year
 * becomes the lit celebration mark (owner, 2026-11-28). */
export function Words({ text }: { text: string }) {
  const parts = text.split(/(\d[\d,.]*)/);
  return (
    <>
      {parts.map((p, i) =>
        YEAR_PATTERN.test(p) ? (
          <YearMark key={i} year={p} />
        ) : /^\d/.test(p) ? (
          <span key={i} className="wr-num-inline">
            {p}
          </span>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

function initials(text: string | null | undefined): string {
  const t = (text || "?").trim();
  return t.slice(0, 2).toUpperCase();
}

export function SongCover({ song, size = 480, className }: { song: Pick<WrapSong, "track_id" | "title">; size?: 160 | 480 | 1200; className?: string }) {
  return (
    <CoverArt
      // The staff look preview uses sample songs with no cover to fetch.
      src={song.track_id.startsWith("sample-") ? null : coverUrl({ track: song.track_id }, size)}
      fallback={<span className="wr-cover-fallback">{initials(song.title)}</span>}
      className={className ?? "wr-cover"}
    />
  );
}

export function ActPicture({ act, className }: { act: Pick<WrapAct, "act_id" | "name" | "kind" | "picture">; className?: string }) {
  const src = act.picture ? coverUrl(act.kind === "BAND" ? { band: act.act_id, picture: act.picture } : { artist: act.act_id, picture: act.picture }, 480) : null;
  return <CoverArt src={src} fallback={<span className="wr-cover-fallback">{initials(act.name)}</span>} className={className ?? "wr-act-pic"} />;
}

/** The top song as a record half out of its sleeve (owner, 2026-11-29): a glossy black disc with
 * fine grooves and the quiet bands between songs, a still light catching the grooves while it turns
 * at 33 1/3 rpm, the cover as its centre label and a spindle hole; the sleeve is the cover with a
 * gloss, a faint ring worn by the record and its shadow falling on the disc. */
export function Vinyl({ song }: { song: Pick<WrapSong, "track_id" | "title"> }) {
  return (
    <div className="wr-vinyl">
      <div className="wr-vinyl-record" aria-hidden>
        <div className="wr-vinyl-spin">
          <SongCover song={song} size={480} className="wr-vinyl-label" />
          <span className="wr-vinyl-hole" />
        </div>
        <span className="wr-vinyl-light" />
      </div>
      <div className="wr-vinyl-sleeve">
        <SongCover song={song} size={1200} className="wr-cover wr-cover-xl" />
        <span className="wr-vinyl-gloss" aria-hidden />
      </div>
    </div>
  );
}

/** A big number whose digits roll into place when its card arrives (still under reduced motion: CSS). */
export function Big({ value, unit }: { value: number; unit?: string }) {
  return (
    <span className="wr-big">
      <span className="wr-big-n">
        <Odometer value={value} />
      </span>
      {unit ? <span className="wr-big-unit">{unit}</span> : null}
    </span>
  );
}

export function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="wr-well">
      <span className="wr-well-v">{value}</span>
      <span className="wr-well-l">{label}</span>
    </div>
  );
}

type Body = (p: { wrap: MyWrap; stats: WrapStats; ctx: FillContext; onPlay: (from: number) => void }) => React.ReactNode;

const monthListens = (s: WrapStats) => s.months.map((m) => m.listens);
const wrapSeed = (wrap: MyWrap) => wrap.style?.seed ?? seedOf(wrap.season.id);

const BODIES: Record<WrapCard["key"], Body> = {
  INTRO: ({ wrap, stats, ctx }) => {
    const card = wrap.cards.find((c) => c.key === "INTRO");
    const { tagline } = openingWords(headlineFor("INTRO", card?.title ?? null, ctx), fillIn(wrap.season.tagline, ctx));
    return (
      <div className="wr-intro">
        <span className="wr-ticket" aria-hidden>
          <span>Admit one</span>
          <span className="wr-ticket-year">{wrap.season.year}</span>
        </span>
        {tagline ? (
          <p className="wr-tagline">
            <Words text={tagline} />
          </p>
        ) : null}
        {wrap.season.intro ? <p className="wr-lede">{fillIn(wrap.season.intro, ctx)}</p> : null}
        <Emblem hours={stats.hours} months={monthListens(stats)} seed={wrapSeed(wrap)} className="wr-emblem-back" />
      </div>
    );
  },
  MINUTES: ({ stats }) => (
    <div className="wr-stack">
      <Big value={stats.minutes} unit="minutes" />
      {minutesAsTime(stats.minutes) ? <p className="wr-lede">{minutesAsTime(stats.minutes)}</p> : null}
      <div className="wr-wells">
        <Stat label={stats.listens === 1 ? "listen" : "listens"} value={formatCount(stats.listens)} />
        <Stat label={stats.songs === 1 ? "song" : "songs"} value={formatCount(stats.songs)} />
        <Stat label={stats.acts === 1 ? "act" : "acts"} value={formatCount(stats.acts)} />
        {stats.days_listened ? <Stat label={stats.days_listened === 1 ? "day with music" : "days with music"} value={formatCount(stats.days_listened)} /> : null}
      </div>
    </div>
  ),
  FIRST_SONG: ({ stats }) => {
    const first = stats.first_song;
    if (!first) return null;
    return (
      <div className="wr-first">
        <div className="wr-first-ticket">
          <SongCover song={first} size={480} className="wr-first-cover" />
          <div className="wr-first-stub">
            <span className="wr-first-label">First song played</span>
            <span className="wr-first-day">{new Date(`${first.day}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}</span>
          </div>
        </div>
        <p className="wr-song-title">{first.title ?? "Not available"}</p>
        <p className="wr-song-act">{first.act ?? "Not available"}</p>
        {stats.listens > 1 ? <p className="wr-lede">{plural(stats.listens - 1, "more listen")} came after it.</p> : null}
      </div>
    );
  },
  TOP_SONG: ({ stats, onPlay }) => {
    const song = stats.top_songs[0];
    const often = oneInEvery(song.listens, stats.listens);
    return (
      <div className="wr-prize">
        <Vinyl song={song} />
        <p className="wr-song-title">{song.title ?? "Not available"}</p>
        <p className="wr-song-act">{song.act ?? "Not available"}</p>
        <p className="wr-meta">
          {plural(song.listens, "listen")} · {plural(song.minutes, "minute")}
        </p>
        {often ? <p className="wr-meta">{often}</p> : null}
        <button type="button" className="wr-pill" onClick={() => onPlay(0)}>
          <Play aria-hidden className="size-4" /> Play it
        </button>
      </div>
    );
  },
  TOP_SONGS: ({ stats, onPlay }) => (
    <div className="wr-chart">
      <Podium
        items={stats.top_songs.slice(0, 3).map((s) => ({ key: s.track_id, title: s.title, act: s.act, listens: s.listens, cover: <SongCover song={s} size={480} /> }))}
        wrapItem={(item, i, inside) => (
          <button type="button" className="wr-podium-btn" onClick={() => onPlay(i)} aria-label={`Play ${item.title ?? "song"}`}>
            {inside}
          </button>
        )}
      />
      {stats.top_songs.length > 3 ? (
        <ol className="wr-stubs" start={4}>
          {stats.top_songs.slice(3).map((s, i) => (
            <li key={s.track_id} className="wr-stub" style={{ "--i": i + 3 } as React.CSSProperties}>
              <button type="button" className="wr-stub-btn" onClick={() => onPlay(i + 3)} aria-label={`Play ${s.title ?? "song"}`}>
                <span className="wr-stub-rank">{i + 4}</span>
                <SongCover song={s} size={160} className="wr-cover wr-cover-xs" />
                <span className="wr-stub-text">
                  <span className="wr-stub-title">{s.title ?? "Not available"}</span>
                  <span className="wr-stub-act">{s.act ?? "Not available"}</span>
                </span>
                <span className="wr-stub-n">{formatCount(s.listens)}</span>
              </button>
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
        <div className="wr-headliner">
          <span className="wr-spot" aria-hidden>
            <span />
            <span />
          </span>
          <ActPicture act={first} className="wr-act-pic wr-act-pic-xl" />
          <p className="wr-song-title">{first.name ?? "Not available"}</p>
          <p className="wr-meta">
            {plural(first.listens, "listen")} · {plural(first.songs, "song")}
          </p>
        </div>
        {rest.length ? (
          <ul className="wr-support">
            {rest.map((a, i) => (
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
  FAN_RANK: ({ stats }) => {
    const r = stats.fan_rank!;
    const fill = Math.max(0.06, 1 - (r.top_percent - 1) / 100);
    return (
      <div className="wr-striker">
        <div className="wr-striker-tower" aria-hidden>
          <span className="wr-striker-fill" style={{ "--fill": fill } as React.CSSProperties} />
          <span className="wr-striker-bell" />
        </div>
        <div className="wr-stack">
          <span className="wr-big">
            <span className="wr-big-unit">Top</span>
            <span className="wr-big-n">{r.top_percent}%</span>
          </span>
          <p className="wr-lede">
            of everyone who listened to {r.act ?? "this act"} in this Wrap&apos;s time. Number {formatCount(r.rank)} of {formatCount(r.listeners)} listeners.
          </p>
        </div>
      </div>
    );
  },
  CLOCK: ({ wrap, stats }) => {
    const part = stats.day_part ? DAY_PART_WORDS[stats.day_part] : null;
    return (
      <div className="wr-stack wr-centre">
        <Emblem
          hours={stats.hours}
          months={monthListens(stats)}
          seed={wrapSeed(wrap)}
          className="wr-emblem-clock"
          label={`Most listens at ${hourLabel(stats.peak_hour ?? 0)}, Dhaka time`}
        >
          <text y="4" textAnchor="middle" className="wr-clock-time">
            {hourLabel(stats.peak_hour ?? 0)}
          </text>
          <text y="17" textAnchor="middle" className="wr-clock-sub">
            your hour
          </text>
        </Emblem>
        {part ? (
          <>
            <p className="wr-song-title">{part.name}</p>
            <p className="wr-lede">{part.line}</p>
          </>
        ) : null}
      </div>
    );
  },
  WEEK: ({ stats }) => {
    const peak = stats.week_peak;
    if (!peak) return null;
    return (
      <div className="wr-stack">
        <WeekWall week={stats.week ?? []} peak={peak} />
        <p className="wr-song-title">
          {weekdayName(peak.weekday)}s at {hourLabel(peak.hour)}
        </p>
        <p className="wr-lede">Your fullest hour of the week, with {plural(peak.listens, "listen")}.</p>
      </div>
    );
  },
  MONTHS: ({ stats }) => {
    const best = biggestMonth(stats.months);
    const song = best ? stats.month_songs?.find((m) => m.month === best.month) : null;
    return (
      <div className="wr-stack">
        <CoasterView months={stats.months} rider={song ? <SongCover song={song} size={160} className="wr-coaster-cover" /> : null} />
        {best ? (
          <p className="wr-lede">
            {monthLabel(best.month)} was your biggest month, with {plural(best.listens, "listen")}
            {song?.title ? `. Its song: ${song.title}${song.act ? ` by ${song.act}` : ""}` : ""}.
          </p>
        ) : null}
      </div>
    );
  },
  STREAK: ({ stats }) => {
    const days = stats.streak?.days ?? 0;
    return (
      <div className="wr-stack">
        <Big value={days} unit={days === 1 ? "day" : "days"} />
        <StringLights days={days} />
        {stats.busiest_day ? (
          <p className="wr-lede">
            Your busiest day was {new Date(`${stats.busiest_day.day}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}, with{" "}
            {plural(stats.busiest_day.listens, "listen")}.
          </p>
        ) : null}
      </div>
    );
  },
  DISCOVERY: ({ stats }) => (
    <div className="wr-stack">
      <Big value={stats.new_songs} unit={stats.new_songs === 1 ? "new song" : "new songs"} />
      {stats.new_acts ? (
        <p className="wr-lede">
          and {plural(stats.new_acts, "act")} you heard for the first time
          {stats.new_act_names.length ? `, like ${stats.new_act_names.join(", ")}` : ""}.
        </p>
      ) : null}
      {stats.new_act_names.length ? (
        <span className="wr-balloons" aria-hidden>
          {stats.new_act_names.map((n, i) => (
            <span key={n} className="wr-balloon" style={{ "--i": i } as React.CSSProperties}>
              {initials(n)}
            </span>
          ))}
        </span>
      ) : null}
    </div>
  ),
  COLLECTION: ({ stats }) => (
    <div className="wr-stack">
      <Crate
        count={stats.bought.songs + stats.bought.releases}
        front={
          stats.bought.first && !stats.bought.first.id.startsWith("sample-") ? (
            <CoverArt
              src={coverUrl(stats.bought.first.kind === "TRACK" ? { track: stats.bought.first.id } : { release: stats.bought.first.id }, 480)}
              fallback={<span className="wr-cover-fallback">{initials(stats.bought.first.title)}</span>}
              className="wr-crate-cover"
            />
          ) : null
        }
      />
      <div className="wr-wells">
        <Stat label={stats.bought.songs === 1 ? "song" : "songs"} value={formatCount(stats.bought.songs)} />
        <Stat label={stats.bought.releases === 1 ? "release" : "releases"} value={formatCount(stats.bought.releases)} />
        {stats.bought.preorders ? <Stat label="pre-orders" value={formatCount(stats.bought.preorders)} /> : null}
      </div>
      {stats.bought.first?.title ? <p className="wr-lede">It started with {stats.bought.first.title}.</p> : null}
    </div>
  ),
  EVENTS: ({ stats }) => (
    <div className="wr-stack">
      <div className="wr-wells">
        <Stat label={stats.events.events === 1 ? "event" : "events"} value={formatCount(stats.events.events)} />
        <Stat label="went to" value={formatCount(stats.events.attended)} />
        <Stat label={stats.events.tickets === 1 ? "ticket" : "tickets"} value={formatCount(stats.events.tickets)} />
      </div>
      <ul className="wr-posters">
        {stats.events.list.map((e) => (
          <li key={e.event_id}>
            <CoverArt
              src={coverUrl({ event: e.event_id, hasCover: e.has_poster }, 160)}
              fallback={<span className="wr-cover-fallback">{initials(e.title)}</span>}
              className="wr-cover wr-cover-sm"
            />
            <span className="wr-stub-text">
              <span className="wr-stub-title">{e.title}</span>
              <span className="wr-stub-act">{new Date(e.starts_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dhaka" })}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  ),
  GIFTS: ({ stats }) => (
    <div className="wr-wells">
      <Stat label={stats.gifts.given === 1 ? "person got a gift from you" : "people got a gift from you"} value={formatCount(stats.gifts.given)} />
      <Stat label={stats.gifts.received === 1 ? "gift came to you" : "gifts came to you"} value={formatCount(stats.gifts.received)} />
    </div>
  ),
  PERSONA: ({ wrap, stats }) => {
    const style = wrap.style;
    const letter = (
      <text y="13" textAnchor="middle" className="wr-emblem-letter">
        {emblemLetter(wrap.person.first_name)}
      </text>
    );
    const mark = (
      <Emblem hours={stats.hours} months={monthListens(stats)} seed={wrapSeed(wrap)} className="wr-emblem-act">
        {letter}
      </Emblem>
    );
    if (!style) {
      // Everyone has the same look: the listener their hours make them stands in for the act.
      const part = stats.day_part ? DAY_PART_WORDS[stats.day_part] : null;
      return (
        <div className="wr-stack wr-centre">
          {mark}
          {part ? <p className="wr-song-title">{part.name}</p> : null}
          {part ? <p className="wr-lede">{part.line}</p> : null}
        </div>
      );
    }
    return (
      <ActReveal style={style}>
        {mark}
        <div className="wr-act-words">
          <p className="wr-act-line">{RIDE_WORDS[style.ride].line}</p>
          <p className="wr-lede">{actReason(style, stats)}</p>
          <p className="wr-meta wr-act-light">{lightLine(style.pattern)}</p>
        </div>
      </ActReveal>
    );
  },
  SUMMARY: ({ wrap, stats, ctx }) => (
    <div className="wr-summary">
      {wrap.style ? (
        <div className="wr-pass">
          <Emblem hours={stats.hours} months={monthListens(stats)} seed={wrap.style.seed} className="wr-emblem-pass">
            <text y="13" textAnchor="middle" className="wr-emblem-letter">
              {emblemLetter(wrap.person.first_name)}
            </text>
          </Emblem>
          <span className="wr-pass-act">{actName(wrap.style)}</span>
        </div>
      ) : null}
      <div className="wr-wells">
        <Stat label="minutes" value={formatCount(stats.minutes)} />
        <Stat label="songs" value={formatCount(stats.songs)} />
        {wrap.style ? (
          <Stat label={stats.acts === 1 ? "act" : "acts"} value={formatCount(stats.acts)} />
        ) : stats.day_part ? (
          <Stat label="listener" value={DAY_PART_WORDS[stats.day_part].name} />
        ) : null}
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
      {wrap.season.outro ? <p className="wr-lede">{fillIn(wrap.season.outro, ctx)}</p> : null}
    </div>
  ),
};

export function WrapCardView({
  card,
  wrap,
  ctx,
  onPlay,
}: {
  card: WrapCard;
  wrap: MyWrap;
  ctx: FillContext;
  onPlay: (from: number) => void;
}) {
  const Body = BODIES[card.key];
  let headline = headlineFor(card.key, card.title, ctx);
  if (card.key === "INTRO") headline = openingWords(headline, fillIn(wrap.season.tagline, ctx)).headline;
  return (
    <article className="wr-card cr-cut" data-card={card.key} aria-roledescription="Wrap card">
      <span className="wr-sheen" aria-hidden />
      {card.key === "INTRO" ? <Curtains /> : null}
      <p className="wr-eyebrow">
        <span>{CARD_WORDS[card.key].name}</span>
        <span className="wr-eyebrow-year">{wrap.season.year}</span>
      </p>
      <h2 className="wr-headline">
        <Words text={headline} />
      </h2>
      <div className="wr-body">
        <Body wrap={wrap} stats={wrap.stats} ctx={ctx} onPlay={onPlay} />
      </div>
    </article>
  );
}
