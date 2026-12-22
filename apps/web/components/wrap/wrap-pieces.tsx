"use client";

/* The Wrap's showpieces (owner, 2026-12-19, D-WRAP-03), shared by each listener's Wrap and Corner
 * Room's own: curtains that open, the emblem grown from listening hours, rolling numbers, a podium,
 * a roller coaster of months, string lights, a wall of week bulbs, a crate of records, a tear-off
 * calendar and a crowd of lights. Shapes and positions come from lib/wrap-style-view.ts (the video
 * draws the same ones); every number and name comes from the API. Motion is CSS in wrap.css and
 * stops under reduced motion. */

import { useEffect, useRef, useState } from "react";
import type * as React from "react";

import { formatCount } from "@/lib/format/count";
import {
  SPARK_MS,
  actName,
  actReel,
  coaster,
  emblem,
  festoon,
  sparksAt,
  weekLevels,
  weekdayName,
  type SparkKind,
  type WrapScene,
} from "@/lib/wrap-style-view";
import { biggestMonth, hourLabel, monthLabel, plural } from "@/lib/wrap-view";
import type { WrapStyle } from "@/features/wraps/api";

const css = (vars: Record<string, string | number>) => vars as React.CSSProperties;

function still(): boolean {
  return typeof window === "undefined" || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** Two stage curtains over a card, drawn back as it arrives. */
export function Curtains() {
  return (
    <span className="wr-curtains" aria-hidden>
      <span />
      <span />
      <span className="wr-pelmet" />
    </span>
  );
}

/** The emblem: 24 petals for the hours, a bead per month, something in the middle. */
export function Emblem({ hours, months, seed, className, label, children }: { hours: readonly number[]; months: readonly number[]; seed: number; className?: string; label?: string; children?: React.ReactNode }) {
  const e = emblem(hours, months, seed);
  return (
    <svg viewBox="-120 -120 240 240" className={`wr-emblem ${className ?? ""}`} role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <circle r={e.outer} className="wr-emblem-rim" />
      <g className="wr-emblem-beads">
        {e.beads.map((b, i) => (
          <circle key={i} cx={b.x} cy={b.y} r={b.r} data-on={b.on || undefined} />
        ))}
      </g>
      <g className="wr-emblem-petals">
        {e.petals.map((p, i) => (
          <path key={i} d={p.d} data-peak={p.peak || undefined} style={css({ "--i": i, "--p": p.height.toFixed(2) })} />
        ))}
      </g>
      <circle r={e.inner - 3} className="wr-emblem-heart" />
      {children}
    </svg>
  );
}

/** A number whose digits roll into place like a fairground counter; commas hold still. */
export function Odometer({ value }: { value: number }) {
  const text = formatCount(value);
  return (
    <span className="wr-odo">
      <span className="sr-only">{text}</span>
      <span aria-hidden className="wr-odo-row">
        {Array.from(text).map((ch, i) =>
          /\d/.test(ch) ? (
            <span key={i} className="wr-odo-slot">
              <span className="wr-odo-hold">{ch}</span>
              <span className="wr-odo-strip" style={css({ "--to": Number(ch) + 10, "--i": i })}>
                {Array.from({ length: 20 }, (_, n) => (
                  <span key={n}>{n % 10}</span>
                ))}
              </span>
            </span>
          ) : (
            <span key={i} className="wr-odo-mark">
              {ch}
            </span>
          ),
        )}
      </span>
    </span>
  );
}

export type PodiumItem = { key: string; title: string | null; act: string | null; listens: number; cover: React.ReactNode };

/** The first three on winners' steps: 2, 1, 3. `wrapItem` makes each one a button or a link. */
export function Podium({ items, wrapItem }: { items: PodiumItem[]; wrapItem: (item: PodiumItem, rank: number, inside: React.ReactNode) => React.ReactNode }) {
  const top = items.slice(0, 3);
  const order = top.length === 3 ? [1, 0, 2] : top.map((_, i) => i);
  return (
    <ol className="wr-podium" data-count={top.length}>
      {order.map((i) => (
        <li key={top[i].key} data-rank={i + 1} style={css({ "--i": 2 - i, order: order.indexOf(i) })}>
          {wrapItem(
            top[i],
            i,
            <>
              <span className="wr-podium-cover">{top[i].cover}</span>
              <span className="wr-podium-step">
                <span className="wr-podium-rank">{i + 1}</span>
                <span className="wr-podium-n">{plural(top[i].listens, "listen")}</span>
              </span>
              <span className="wr-podium-title">{top[i].title ?? "Not available"}</span>
              <span className="wr-podium-act">{top[i].act ?? "Not available"}</span>
            </>,
          )}
        </li>
      ))}
    </ol>
  );
}

const CW = 320;
const CH = 150;

/** The months as a roller coaster: the car climbs to the biggest month and stops there. */
export function CoasterView({ months, rider }: { months: { month: string; listens: number }[]; rider?: React.ReactNode }) {
  const track = coaster(
    months.map((m) => m.listens),
    CW,
    CH,
    14,
    28,
  );
  const best = biggestMonth(months);
  const [bx, by] = track.stations[track.best];
  return (
    <div className="wr-coaster" role="img" aria-label={best ? `Most listens in ${monthLabel(best.month)}: ${formatCount(best.listens)}` : "Listens by month"}>
      <svg viewBox={`0 0 ${CW} ${CH + 22}`} aria-hidden>
        <g className="wr-coaster-legs">
          {track.points
            .filter((_, i) => i % 7 === 0)
            .map(([x, y], i) => (
              <line key={i} x1={x} y1={y} x2={x} y2={CH} />
            ))}
        </g>
        <path d={track.d} className="wr-coaster-bed" />
        <path d={track.d} className="wr-coaster-rail" pathLength={1} />
        {months.map((m, i) => (
          <g key={m.month} className="wr-coaster-stop" data-best={i === track.best || undefined} style={css({ "--i": i })}>
            <circle cx={track.stations[i][0]} cy={track.stations[i][1]} r={i === track.best ? 5 : 3} />
            <text x={track.stations[i][0]} y={CH + 16} textAnchor="middle">
              {monthLabel(m.month).slice(0, 1)}
            </text>
          </g>
        ))}
        <g className="wr-coaster-car" style={{ offsetPath: `path("${track.d}")`, offsetDistance: `${track.bestShare * 100}%` }}>
          <path d="M-13 -15 L10 -15 Q15 -9 13 -3 L-13 -3 Z" />
          <circle cx="-7" cy="-2" r="2.6" />
          <circle cx="7" cy="-2" r="2.6" />
          <circle cx="-5" cy="-19" r="3.4" className="wr-coaster-rider" />
          <circle cx="4" cy="-19" r="3.4" className="wr-coaster-rider" />
        </g>
      </svg>
      {rider ? (
        <span className="wr-coaster-prize" style={css({ "--x": `${Math.min(88, Math.max(12, (bx / CW) * 100))}%`, "--y": `${(by / (CH + 22)) * 100}%` })}>
          {rider}
        </span>
      ) : null}
    </div>
  );
}

/** One bulb per day in a row, on sagging wires. */
export function StringLights({ days }: { days: number }) {
  const f = festoon(days, 300);
  return (
    <svg viewBox={`0 0 300 ${f.height}`} className="wr-festoon" aria-hidden>
      {f.wires.map((d) => (
        <path key={d} d={d} className="wr-festoon-wire" />
      ))}
      {f.bulbs.map((b, i) => (
        <g key={i} className="wr-festoon-bulb" style={css({ "--i": i })}>
          <rect x={b.x - 3} y={b.y - 8} width="6" height="5" />
          <circle cx={b.x} cy={b.y + 3} r="7.5" />
        </g>
      ))}
    </svg>
  );
}

/** The week as a wall of 168 bulbs: a row a day, a bulb an hour, brighter for more listens. */
export function WeekWall({ week, peak }: { week: number[][]; peak: { weekday: number; hour: number; listens: number } }) {
  const levels = weekLevels(week);
  return (
    <div className="wr-week" role="img" aria-label={`Most listens on ${weekdayName(peak.weekday)}s at ${hourLabel(peak.hour)}`}>
      {levels.map((row, d) => (
        <span key={d} className="wr-week-row" aria-hidden>
          <span className="wr-week-day">{weekdayName(d).slice(0, 1)}</span>
          {row.map((level, h) => (
            <span key={h} className="wr-week-bulb" data-level={level} data-peak={(d === peak.weekday && h === peak.hour) || undefined} style={css({ "--i": h + d })} />
          ))}
        </span>
      ))}
      <span className="wr-week-row wr-week-hours" aria-hidden>
        <span />
        {[0, 6, 12, 18].map((h) => (
          <span key={h}>{hourLabel(h)}</span>
        ))}
      </span>
    </div>
  );
}

/** Music kept, as records in a crate (up to nine drawn); `front` is a real cover when there is one. */
export function Crate({ count, front }: { count: number; front?: React.ReactNode }) {
  const n = Math.max(1, Math.min(9, count));
  return (
    <div className="wr-crate" aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <span key={i} className="wr-crate-sleeve" data-front={i === n - 1 || undefined} style={css({ "--i": i, "--n": n })}>
          {i === n - 1 ? front : null}
        </span>
      ))}
      <span className="wr-crate-box" />
    </div>
  );
}

/** A day torn from a calendar. */
export function CalendarPage({ day }: { day: string }) {
  const d = new Date(`${day}T00:00:00`);
  return (
    <div className="wr-calendar">
      <span className="wr-calendar-month">{d.toLocaleDateString("en-GB", { month: "long" })}</span>
      <span className="wr-calendar-day">{d.getDate()}</span>
      <span className="wr-calendar-week">{d.toLocaleDateString("en-GB", { weekday: "long" })}</span>
    </div>
  );
}

/** A hundred lights in a crowd, `percent` of them lit. */
export function PeopleLights({ percent }: { percent: number }) {
  return (
    <div className="wr-people" aria-hidden>
      {Array.from({ length: 100 }, (_, i) => (
        // 37 is coprime with 100, so the lit ones spread through the crowd.
        <span key={i} data-on={(i * 37) % 100 < percent || undefined} style={css({ "--i": i % 20 })} />
      ))}
    </div>
  );
}

const REEL_MS = [70, 70, 80, 95, 120, 150, 190, 250, 330];

/** The person's act: the names flick past, slower and slower, then theirs lands. */
export function ActReveal({ style, children }: { style: WrapStyle; children: React.ReactNode }) {
  const [reel] = useState(() => actReel(style, REEL_MS.length));
  const last = reel.length - 1;
  const [at, setAt] = useState(0);
  useEffect(() => {
    if (at >= last) return;
    if (still()) {
      setAt(last);
      return;
    }
    const id = window.setTimeout(() => setAt(at + 1), REEL_MS[at]);
    return () => window.clearTimeout(id);
  }, [at, last]);
  const landed = at >= last;
  return (
    <div className="wr-act" data-landed={landed || undefined}>
      <p className="wr-act-name" data-landed={landed || undefined}>
        <span className="sr-only">{actName(style)}</span>
        <span aria-hidden key={at}>
          {reel[at]}
        </span>
      </p>
      {children}
    </div>
  );
}

const SPARK_CELL = 3;
const SPARK_DELAY_MS = 420;

/** Square sparks over the story when a big card arrives: once, then nothing is drawn. */
export function Sparks({ kind, seed, scene }: { kind: SparkKind; seed: number; scene: WrapScene }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx || still()) return;
    el.width = Math.max(1, Math.round(el.clientWidth / SPARK_CELL));
    el.height = Math.max(1, Math.round(el.clientHeight / SPARK_CELL));
    const tones = [scene.tones[3], scene.world === "ember" ? "#f6ece6" : "#bbedfe", scene.tones[2]];
    const aspect = el.width / el.height;
    const start = performance.now() + SPARK_DELAY_MS;
    let raf = 0;
    const draw = (now: number) => {
      const ms = now - start;
      ctx.clearRect(0, 0, el.width, el.height);
      for (const s of sparksAt(kind, seed, ms, aspect)) {
        const size = Math.max(1, Math.round(s.size * 2.4));
        ctx.globalAlpha = s.alpha;
        ctx.fillStyle = tones[s.tone];
        ctx.fillRect(Math.round(s.x * el.width - size / 2), Math.round(s.y * el.height - size / 2), size, size);
      }
      if (ms < SPARK_MS[kind]) raf = requestAnimationFrame(draw);
      else ctx.clearRect(0, 0, el.width, el.height);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [kind, seed, scene]);
  return <canvas ref={canvas} className="wr-sparks" aria-hidden />;
}
