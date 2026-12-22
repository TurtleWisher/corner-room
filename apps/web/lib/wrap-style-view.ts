/* Each listener's own Wrap style (owner, 2026-12-19, D-WRAP-03). The server gives everyone an act at
 * the carnival from what they really did (a ride and an hour, like "The Midnight Carousel"), a world,
 * a set of that world's brand tones and a light pattern. Here that becomes pictures: the pattern is
 * bent by the person's own 24 listening hours, their emblem is those hours as petals with their
 * months around them, and a seed turns the small details. Everything is a pure function, so the
 * story, the share pictures and the video draw the same thing. One world per card, never mixed (D1). */

import type { WrapLook, WrapPalette, WrapPattern, WrapRide, WrapStats, WrapStyle, WrapTime } from "@/features/wraps/api";
import { formatCount } from "@/lib/format/count";
import { WORLD_TONES, backdropLight, barHeights, plural, worldFor, type WrapWorld } from "@/lib/wrap-view";

const TAU = Math.PI * 2;

export type Tones = readonly [string, string, string, string];

/** The dither's four tones for each palette, darkest first, with the colour words are lit in. Only
 * brand colours of that one world. */
export const PALETTES: Record<WrapPalette, { world: WrapWorld; tones: Tones; accent: string; hot: string; shadow: string }> = {
  LAMP: { world: "ember", tones: ["#140707", "#831515", "#b21f24", "#fcf475"], accent: "#fcf475", hot: "#b21f24", shadow: "#831515" },
  CREAM: { world: "ember", tones: ["#140707", "#831515", "#b21f24", "#f6ece6"], accent: "#fcf475", hot: "#b21f24", shadow: "#831515" },
  GLOW: { world: "ember", tones: ["#140707", "#b21f24", "#ff5a4e", "#fcf475"], accent: "#fcf475", hot: "#b21f24", shadow: "#831515" },
  SKY: { world: "sky", tones: ["#120f26", "#2e2860", "#4f4789", "#53c8ea"], accent: "#53c8ea", hot: "#4f4789", shadow: "#2e2860" },
  ICE: { world: "sky", tones: ["#120f26", "#2e2860", "#53c8ea", "#bbedfe"], accent: "#bbedfe", hot: "#4f4789", shadow: "#2e2860" },
  VIOLET: { world: "sky", tones: ["#120f26", "#2e2860", "#4f4789", "#bbedfe"], accent: "#bbedfe", hot: "#4f4789", shadow: "#2e2860" },
};

export const PATTERNS: readonly WrapPattern[] = ["RAYS", "SPIRAL", "BEAMS", "TRAILS", "LANTERNS", "RINGS", "BURSTS", "WAVES"];

export const TIME_WORDS: Record<WrapTime, string> = {
  FIRST_LIGHT: "First Light",
  MATINEE: "Matinee",
  GOLDEN_HOUR: "Golden Hour",
  MIDNIGHT: "Midnight",
};

export const RIDE_WORDS: Record<WrapRide, { name: string; line: string }> = {
  CAROUSEL: { name: "Carousel", line: "When a song is right, you go round again." },
  FRONT_ROW: { name: "Front Row", line: "You found your act and stayed right at the stage." },
  WANDERER: { name: "Wanderer", line: "Every tent is worth a look. You never stop at one." },
  EVERLIGHT: { name: "Everlight", line: "The lights never went out. You came back day after day." },
  KEEPER: { name: "Keeper", line: "You don't just pass through. You take the music home." },
  GIVER: { name: "Giver", line: "You hear something good and hand it on." },
  CROWD: { name: "Crowd", line: "Music is better out loud, with everyone there." },
  SHOW: { name: "Show", line: "A bit of everything, always at your own hour." },
};

const PATTERN_WORDS: Record<WrapPattern, string> = {
  RAYS: "tent rays",
  SPIRAL: "a spiral",
  BEAMS: "stage beams",
  TRAILS: "winding trails",
  LANTERNS: "lanterns",
  RINGS: "record rings",
  BURSTS: "fireworks",
  WAVES: "a crowd of waves",
};

/** "The Midnight Carousel". */
export function actName(style: Pick<WrapStyle, "ride" | "time">): string {
  return `The ${TIME_WORDS[style.time]} ${RIDE_WORDS[style.ride].name}`;
}

/** Why they got it, in their own numbers (never anything the server didn't count). */
export function actReason(style: Pick<WrapStyle, "ride">, s: WrapStats): string {
  const song = s.top_songs[0];
  const act = s.top_acts[0];
  switch (style.ride) {
    case "CAROUSEL":
      return song ? `${song.title ?? "One song"} was ${formatCount(song.listens)} of your ${plural(s.listens, "listen")}.` : "";
    case "FRONT_ROW":
      return act ? `${act.name ?? "One act"} was ${formatCount(act.listens)} of your ${plural(s.listens, "listen")}, across ${plural(act.songs, "song")}.` : "";
    case "WANDERER":
      return `You heard ${plural(s.acts, "act")}, and none of them took over.`;
    case "EVERLIGHT":
      return `You listened ${plural(s.streak?.days ?? 0, "day")} in a row.`;
    case "KEEPER":
      return `You made ${plural(s.bought.songs + s.bought.releases, "song or release", "songs and releases")} your own.`;
    case "GIVER":
      return s.gifts.given === 1 ? "You gave someone music." : `You gave music to ${plural(s.gifts.given, "person", "people")}.`;
    case "CROWD":
      return `You went to ${plural(s.events.attended, "event")}.`;
    default:
      return `${plural(s.listens, "listen")} over ${plural(s.songs, "song")} by ${plural(s.acts, "act")}.`;
  }
}

export function lightLine(pattern: WrapPattern): string {
  return `The light behind your Wrap is ${PATTERN_WORDS[pattern]}, bent by the hours you listen.`;
}

/** Every act name, in a steady scramble, for the reveal to flick through; the person's own is last. */
export function actReel(style: WrapStyle, steps = 9): string[] {
  const rides = Object.keys(RIDE_WORDS) as WrapRide[];
  const times = Object.keys(TIME_WORDS) as WrapTime[];
  const mine = actName(style);
  const all = rides.flatMap((ride) => times.map((time) => actName({ ride, time }))).filter((n) => n !== mine);
  const next = rng(style.seed);
  const out: string[] = [];
  while (out.length < steps) {
    const pick = all.splice(Math.floor(next() * all.length), 1)[0];
    out.push(pick);
  }
  return [...out, mine];
}

/** One sample act per ride, for the staff look preview and the sample board (never a real person). */
export const SAMPLE_STYLES: WrapStyle[] = [
  { ride: "CAROUSEL", time: "MIDNIGHT", world: "sky", palette: "VIOLET", pattern: "SPIRAL", seed: 11 },
  { ride: "FRONT_ROW", time: "GOLDEN_HOUR", world: "ember", palette: "GLOW", pattern: "BEAMS", seed: 22 },
  { ride: "WANDERER", time: "MATINEE", world: "ember", palette: "LAMP", pattern: "TRAILS", seed: 33 },
  { ride: "EVERLIGHT", time: "FIRST_LIGHT", world: "sky", palette: "ICE", pattern: "LANTERNS", seed: 44 },
  { ride: "KEEPER", time: "MIDNIGHT", world: "sky", palette: "SKY", pattern: "RINGS", seed: 55 },
  { ride: "GIVER", time: "GOLDEN_HOUR", world: "ember", palette: "LAMP", pattern: "BURSTS", seed: 66 },
  { ride: "CROWD", time: "MATINEE", world: "ember", palette: "CREAM", pattern: "WAVES", seed: 77 },
  { ride: "SHOW", time: "FIRST_LIGHT", world: "sky", palette: "SKY", pattern: "RAYS", seed: 88 },
];

// --- steady randomness -------------------------------------------------------------------------------

/** Numbers 0..1 in a fixed order for a seed (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seedOf(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return (h >>> 0) & 0x7fffffff;
}

// --- the light -----------------------------------------------------------------------------------------

/** What the backdrop draws for one card. `hours` are 24 heights 0..1. */
export type WrapScene = {
  world: WrapWorld;
  tones: Tones;
  accent: string;
  hot: string;
  shadow: string;
  pattern: WrapPattern;
  origin: [number, number];
  arms: number;
  twist: number;
  dir: 1 | -1;
  phase: number;
  hours: readonly number[];
};

/** Where the light starts from, card by card, so the same pattern never sits twice the same way. */
const ORIGINS: readonly [number, number][] = [
  [0.5, 0.44],
  [0.84, 0.2],
  [0.14, 0.3],
  [0.5, 0.98],
  [0.88, 0.78],
  [0.12, 0.82],
  [0.5, 0.04],
];

export type SceneInput = { look: WrapLook; hours: readonly number[]; style?: WrapStyle | null; seed?: number };

/** One card's light. With a personal style: their world, tones and pattern all the way through, the
 * light moving to a new place each card. Without one: the look's world and a new pattern each card,
 * like walking past every ride in the park. */
export function sceneFor(index: number, { look, hours, style, seed = 1 }: SceneInput): WrapScene {
  const s = style?.seed ?? seed;
  const r = rng(s);
  const arms = 3 + Math.floor(r() * 6);
  const twist = 2 + r() * 4;
  const dir = r() < 0.5 ? -1 : 1;
  const phase = r() * TAU;
  const world = style ? PALETTES[style.palette].world : worldFor(look, index);
  const base = style ? PALETTES[style.palette] : world === "ember" ? PALETTES.LAMP : PALETTES.SKY;
  return {
    world,
    tones: style ? base.tones : WORLD_TONES[world],
    accent: base.accent,
    hot: base.hot,
    shadow: base.shadow,
    pattern: style ? style.pattern : PATTERNS[(index + s) % PATTERNS.length],
    origin: ORIGINS[index === 0 ? 0 : 1 + ((index - 1 + (s % 6)) % (ORIGINS.length - 1))],
    arms,
    twist,
    dir,
    phase: phase + index * 0.7,
    hours: hours.length === 24 ? barHeights([...hours]) : Array<number>(24).fill(0.5),
  };
}

/** The listening hours as a smooth ring, at 0..1 round the clock (0 is midnight, at the top). */
export function hourAt(hours: readonly number[], at: number): number {
  const x = (((at % 1) + 1) % 1) * 24;
  const lo = Math.floor(x) % 24;
  let f = x - Math.floor(x);
  f = f * f * (3 - 2 * f);
  return hours[lo] * (1 - f) + hours[(lo + 1) % 24] * f;
}

const fract = (x: number) => x - Math.floor(x);
const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};
const hash = (x: number) => fract(Math.sin(x * 12.9898) * 43758.5453);

/** The light (0..1) at a point (0..1 across and down), `t` in seconds. The shader in wrap-dither.ts
 * draws the same fields; the share pictures and the video use this one. */
export function sceneLight(sc: WrapScene, u: number, v: number, t: number, aspect: number, pointer: [number, number]): number {
  if (sc.pattern === "RAYS") return backdropLight(u, v, t, pointer);
  const px = (u - sc.origin[0]) * aspect;
  const py = v - sc.origin[1];
  const r = Math.hypot(px, py);
  const a = Math.atan2(py, px);
  const hh = hourAt(sc.hours, a / TAU + 0.25);
  const env = 1 - smooth((0.45 + 0.55 * hh) * 0.5, (0.45 + 0.55 * hh) * 1.7, r);
  const pdx = (u - pointer[0]) * aspect;
  const pdy = v - pointer[1];
  const pool = Math.exp(-(pdx * pdx + pdy * pdy) * 3.2);
  let f = 0;
  switch (sc.pattern) {
    case "SPIRAL": {
      const s = 0.5 + 0.5 * Math.cos(a * sc.arms + sc.dir * (r * sc.twist * 6 - t * 0.7));
      f = s * s * (0.35 + 0.65 * env);
      break;
    }
    case "BEAMS":
      for (let i = 0; i < 5; i++) {
        const ang = Math.sin(t * 0.35 + sc.phase + i * 1.9) * 0.55;
        const dx = Math.sin(ang);
        const dy = -Math.cos(ang);
        const qx = (u - (0.08 + 0.21 * i)) * aspect;
        const qy = v - 1.08;
        const along = qx * dx + qy * dy;
        if (along <= 0) continue;
        const across = (qx * dy - qy * dx) / (0.018 + 0.11 * along);
        f += Math.exp(-across * across) * Math.max(0, 1 - 0.55 * along) * (0.5 + 0.5 * hourAt(sc.hours, i / 5));
      }
      break;
    case "TRAILS": {
      const x = px * 2.2;
      const y = py * 2.2;
      const w = Math.sin(x * 1.7 + Math.sin(y * 1.9 + t * 0.22 + sc.phase) * 1.4) + Math.sin(y * 2.1 + Math.sin(x * 1.6 - t * 0.18) * 1.6);
      const l = Math.abs(fract(w * sc.twist * 0.55) - 0.5) * 2;
      f = l * l * l * (0.6 + 0.55 * hh) + 0.12 * (w * 0.25 + 0.5);
      break;
    }
    case "LANTERNS": {
      const n = sc.arms + 3;
      const gy = py * n;
      const row = Math.floor(gy);
      const gx = px * n + 0.5 * (((row % 2) + 2) % 2) + t * 0.12 * sc.dir;
      const id = Math.floor(gx);
      const cx = gx - id - 0.5;
      const cy = gy - row - 0.5;
      const h = hash(id * 1.31 + row * 7.77 + sc.phase);
      const tw = 0.5 + 0.5 * Math.sin(t * (0.5 + h) + h * TAU);
      f = Math.exp(-(cx * cx + cy * cy) * 14) * (0.3 + 0.7 * tw) * (0.55 + 0.45 * hh) * 1.15;
      break;
    }
    case "RINGS": {
      const s = 0.5 + 0.5 * Math.cos(r * (16 + sc.twist * 4) - t * 0.9 * sc.dir + hh * 5);
      f = s * s * (0.3 + 0.7 * env);
      break;
    }
    case "BURSTS":
      for (let i = 0; i < 6; i++) {
        const at = t * 0.11 + i / 6 + sc.phase * 0.1;
        const life = fract(at);
        const n = Math.floor(at);
        const qx = (u - (0.12 + 0.76 * hash(n * 1.7 + i * 3.1 + 0.3))) * aspect;
        const qy = v - (0.1 + 0.55 * hash(n * 2.3 + i * 5.7 + 0.9));
        const len = Math.hypot(qx, qy);
        const ang = Math.atan2(qy, qx);
        const d = len - (0.04 + life * 0.42 * (0.6 + 0.6 * hourAt(sc.hours, ang / TAU + 0.25)));
        const spoke = 0.5 + 0.5 * Math.cos(ang * sc.arms * 2);
        f += Math.exp(-(d * d) / (0.0014 + 0.007 * life)) * (0.25 + 0.75 * spoke * spoke) * Math.sqrt(1 - life) * 1.35;
        f += Math.exp(-len * 9) * (1 - life) * (1 - life) * (1 - life);
        // Spokes left glowing behind the ring.
        if (d < 0) f += spoke * spoke * spoke * Math.exp(d * 9) * (1 - life) * 0.55;
      }
      break;
    case "WAVES":
      for (let i = 0; i < 6; i++) {
        const y =
          0.22 + 0.15 * i + Math.sin(u * aspect * (2 + i * 0.7) + t * (0.35 + 0.09 * i) * sc.dir + sc.phase + i) * (0.02 + 0.05 * hourAt(sc.hours, u * 0.9 + i * 0.04));
        const d = v - y;
        if (d > 0) f = 0.1 + 0.02 * i + Math.exp(-d * 13) * 0.75;
      }
      break;
  }
  return clamp01(f * 0.82 + pool * 0.32 - 0.03);
}

// --- how cards arrive --------------------------------------------------------------------------------

export const ENTRANCES = ["SWING", "SLIDE", "RISE", "SPIN", "DROP"] as const;
export type Entrance = (typeof ENTRANCES)[number];

/** A different way in for each card, in the person's own order. */
export function entranceFor(index: number, seed: number): Entrance {
  return ENTRANCES[(index * 2 + (seed % ENTRANCES.length)) % ENTRANCES.length];
}

// --- the emblem --------------------------------------------------------------------------------------

export type Emblem = { petals: { d: string; peak: boolean; height: number }[]; beads: { x: number; y: number; r: number; on: boolean }[]; inner: number; outer: number };

const f1 = (n: number) => Math.round(n * 10) / 10;

/** The person's emblem in a 240 x 240 box round 0,0: 24 petals for their hours (midnight at the top,
 * going round like a clock), and a bead per month as big as that month. `lean` curls the petals. */
export function emblem(hours: readonly number[], months: readonly number[], seed: number): Emblem {
  const hs = barHeights([...hours]);
  const ms = barHeights([...months]);
  const r = rng(seed ^ 0x5bd1e995);
  const lean = (r() - 0.5) * 0.5;
  const plump = 0.75 + r() * 0.5;
  const peakAt = hs.indexOf(1);
  const inner = 34;
  const petals = hs.map((h, i) => {
    const a = (i / 24) * TAU - Math.PI / 2;
    const half = (TAU / 48) * 0.86;
    // Quieter hours still show as petals, so the shape reads as a whole day.
    const tip = 44 + Math.pow(h, 0.65) * 54;
    const mid = inner + (tip - inner) * 0.6;
    const at = (ang: number, rad: number) => `${f1(Math.cos(ang) * rad)} ${f1(Math.sin(ang) * rad)}`;
    const d = `M${at(a - half * 0.55, inner)} Q${at(a - half * 2 * plump + lean * 0.4, mid)} ${at(a + lean, tip)} Q${at(a + half * 2 * plump + lean * 0.4, mid)} ${at(a + half * 0.55, inner)} Z`;
    return { d, peak: i === peakAt, height: h };
  });
  const beads = ms.map((h, i) => {
    const a = (i / ms.length) * TAU - Math.PI / 2;
    return { x: f1(Math.cos(a) * 109), y: f1(Math.sin(a) * 109), r: f1(1.6 + h * 4.6), on: h > 0 };
  });
  return { petals, beads, inner, outer: 109 };
}

/** The letter in the middle of the emblem. */
export function emblemLetter(name: string | null | undefined): string {
  const first = Array.from((name ?? "").trim())[0];
  return first ? first.toLocaleUpperCase() : "★";
}

// --- the roller coaster (months) -----------------------------------------------------------------------

export type Coaster = { d: string; points: [number, number][]; stations: [number, number][]; best: number; bestShare: number };

/** The months as a roller coaster: a smooth track through one station per month, as high as that
 * month's listens, inside w x h (`top` leaves room for the car). `bestShare` is how far along the track its highest month is, where
 * the car stops. */
export function coaster(values: readonly number[], w: number, h: number, pad = 14, top = pad): Coaster {
  const hs = barHeights([...values]);
  const n = Math.max(2, hs.length);
  const stations = Array.from({ length: n }, (_, i): [number, number] => [pad + (i / (n - 1)) * (w - pad * 2), h - pad - (hs[i] ?? 0) * (h - pad - top)]);
  const best = Math.max(0, hs.indexOf(1));
  const points: [number, number][] = [];
  const step = 14;
  let bestAt = 0;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = stations[i];
    const [x1, y1] = stations[i + 1];
    if (i === best) bestAt = points.length;
    for (let k = 0; k < step; k++) {
      const f = k / step;
      // Level at every station, so the track never dips below the ground or above a peak.
      const e = f * f * (3 - 2 * f);
      points.push([f1(x0 + (x1 - x0) * f), f1(y0 + (y1 - y0) * e)]);
    }
  }
  points.push([f1(stations[n - 1][0]), f1(stations[n - 1][1])]);
  if (best === n - 1) bestAt = points.length - 1;
  const lengths = [0];
  for (let i = 1; i < points.length; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const total = lengths[lengths.length - 1] || 1;
  return { d: `M${points.map((p) => p.join(" ")).join(" L")}`, points, stations, best, bestShare: lengths[bestAt] / total };
}

/** Where on a track `share` (0..1) of its length is, and which way it faces. */
export function alongTrack(points: readonly [number, number][], share: number): { x: number; y: number; angle: number } {
  let total = 0;
  const seg = points.slice(1).map((p, i) => {
    const l = Math.hypot(p[0] - points[i][0], p[1] - points[i][1]);
    total += l;
    return l;
  });
  let left = clamp01(share) * total;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) {
      const f = seg[i] ? Math.min(1, left / seg[i]) : 0;
      const [ax, ay] = points[i];
      const [bx, by] = points[i + 1];
      return { x: ax + (bx - ax) * f, y: ay + (by - ay) * f, angle: Math.atan2(by - ay, bx - ax) };
    }
    left -= seg[i];
  }
  return { x: points[0]?.[0] ?? 0, y: points[0]?.[1] ?? 0, angle: 0 };
}

// --- string lights (days in a row) ---------------------------------------------------------------------

export type Festoon = { wires: string[]; bulbs: { x: number; y: number }[]; height: number };

/** One bulb per day, hung on sagging wires, `perRow` to a wire (at most `max` drawn). */
export function festoon(days: number, w: number, perRow = 7, max = 35, rowGap = 40): Festoon {
  const n = Math.max(0, Math.min(days, max));
  const rows = Math.max(1, Math.ceil(n / perRow));
  const sag = (f: number) => Math.sin(f * Math.PI) * 15;
  const wires: string[] = [];
  const bulbs: { x: number; y: number }[] = [];
  for (let r = 0; r < rows; r++) {
    const y0 = 6 + r * rowGap;
    wires.push(`M0 ${y0} Q${f1(w / 2)} ${y0 + 30} ${f1(w)} ${y0}`);
    for (let i = 0; i < perRow && r * perRow + i < n; i++) {
      const f = (i + 0.5) / perRow;
      bulbs.push({ x: f1(f * w), y: f1(y0 + sag(f) + 8) });
    }
  }
  return { wires, bulbs, height: 6 + rows * rowGap + 4 };
}

// --- confetti and fireworks ------------------------------------------------------------------------------

export type SparkKind = "CONFETTI" | "FIREWORKS" | "EMBERS" | "FOUNTAIN";
export type Spark = { x: number; y: number; size: number; tone: 0 | 1 | 2; alpha: number };

/** How long each lasts; nothing loops. */
export const SPARK_MS: Record<SparkKind, number> = { CONFETTI: 3200, FIREWORKS: 2800, EMBERS: 3400, FOUNTAIN: 2400 };

/** The square sparks in the air `ms` after they went off, in 0..1 of the frame's width and height
 * (`aspect` is width over height). Square and snapped to the light's own grid by the painters, so
 * they look like pieces of the dithered light coming loose. Same seed, same sparks. */
export function sparksAt(kind: SparkKind, seed: number, ms: number, aspect: number): Spark[] {
  const T = SPARK_MS[kind];
  if (!(ms >= 0) || ms >= T) return [];
  const r = rng(seed);
  const t = ms / 1000;
  const out: Spark[] = [];
  const add = (x: number, y: number, size: number, tone: number, alpha: number) => {
    if (alpha > 0.02 && x > -0.05 && x < 1.05 && y > -0.05 && y < 1.05) out.push({ x, y, size, tone: (tone % 3) as 0 | 1 | 2, alpha: Math.min(1, alpha) });
  };
  if (kind === "CONFETTI") {
    for (let i = 0; i < 84; i++) {
      const x = r();
      const late = r() * 0.7;
      const speed = 0.28 + r() * 0.34;
      const sway = 0.02 + r() * 0.04;
      const spin = r() * TAU;
      const size = 0.6 + r() * 0.8;
      const age = t - late;
      if (age < 0) continue;
      const y = -0.03 + speed * age + 0.06 * age * age;
      // A turning square seems to thin and thicken.
      add(x + Math.sin(age * 3 + spin) * sway, y, size * (0.45 + 0.55 * Math.abs(Math.cos(age * 5 + spin))), i, (T / 1000 - t) * 1.6);
    }
  } else if (kind === "FIREWORKS") {
    for (let b = 0; b < 4; b++) {
      const cx = 0.16 + 0.68 * r();
      const cy = 0.1 + 0.34 * r();
      const start = b * 0.42;
      const reach = 0.12 + r() * 0.1;
      const n = 22;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * TAU + r() * 0.2;
        const far = reach * (0.75 + r() * 0.35);
        const age = t - start;
        if (age < 0 || age > 1.5) continue;
        const go = 1 - Math.exp(-age * 3.6);
        for (let k = 0; k < 3; k++) {
          const g = Math.max(0, go - k * 0.07);
          add(cx + (Math.cos(a) * far * g) / aspect, cy + Math.sin(a) * far * g + 0.06 * age * age, 1 - k * 0.25, b, (1.5 - age) * (1 - k * 0.3));
        }
      }
    }
  } else if (kind === "EMBERS") {
    for (let i = 0; i < 46; i++) {
      const x = r();
      const late = r() * 1.4;
      const speed = 0.16 + r() * 0.26;
      const w = r() * TAU;
      const size = 0.4 + r() * 0.7;
      const age = t - late;
      if (age < 0) continue;
      add(x + Math.sin(age * 2 + w) * 0.02, 1.03 - speed * age - 0.05 * age * age, size, i, Math.min(1, age * 3) * (T / 1000 - t) * 0.9);
    }
  } else {
    for (let i = 0; i < 70; i++) {
      const late = r() * 0.9;
      const a = -Math.PI / 2 + (r() - 0.5) * 0.9;
      const speed = 0.8 + r() * 0.5;
      const size = 0.5 + r() * 0.7;
      const age = t - late;
      if (age < 0) continue;
      add(0.5 + (Math.cos(a) * speed * age) / Math.max(0.5, aspect) / 1.6, 1.02 + Math.sin(a) * speed * age + 0.62 * age * age, size, i, (T / 1000 - t) * 1.4);
    }
  }
  return out;
}

/** What goes off when a card arrives (most cards stay calm, so the big ones feel big). */
export function sparksFor(card: string): SparkKind | null {
  switch (card) {
    case "INTRO":
    case "PERSONA":
    case "BREAKOUT":
      return "CONFETTI";
    case "MINUTES":
    case "LISTENING":
    case "BUSIEST_DAY":
    case "SUMMARY":
      return "FIREWORKS";
    case "FAN_RANK":
    case "TOP_ACTS":
    case "GIFTS":
      return "FOUNTAIN";
    case "STREAK":
    case "COLLECTION":
    case "COMMUNITY":
      return "EMBERS";
    default:
      return null;
  }
}

// --- words ------------------------------------------------------------------------------------------------

/** The opening card says its line once (owner, 2026-12-19): when the tagline repeats the headline
 * ("Corner Room's 2026", "Corner Room's 2026 in music"), the fuller one is the headline alone. */
export function openingWords(headline: string, tagline: string): { headline: string; tagline: string | null } {
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const a = norm(headline);
  const b = norm(tagline);
  if (!b || a === b || a.startsWith(`${b} `)) return { headline, tagline: null };
  if (!a || b.startsWith(`${a} `)) return { headline: tagline, tagline: null };
  return { headline, tagline };
}

/** Minutes as time people feel: "That's 2 days, 3 hours." Null under an hour. */
export function minutesAsTime(minutes: number): string | null {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 60) return null;
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const rest = m % 60;
  const parts = days ? [plural(days, "day"), hours ? plural(hours, "hour") : ""] : [plural(hours, "hour"), rest ? plural(rest, "minute") : ""];
  return `That's ${parts.filter(Boolean).join(" and ")}${days ? " of music, end to end" : " of music"}.`;
}

/** "1 in every 3 listens", when a song or act is at least a tenth of them. */
export function oneInEvery(part: number, whole: number): string | null {
  if (part <= 0 || whole <= 0 || part > whole) return null;
  const share = part / whole;
  if (share >= 0.9) return "Almost every listen";
  if (share >= 0.6) return "More than half of all listens";
  const n = Math.round(whole / part);
  return n > 10 ? null : `About 1 in every ${n} listens`;
}

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
export const weekdayName = (i: number): string => WEEKDAYS[((i % 7) + 7) % 7];

/** How brightly each of the week's 168 bulbs shines, 0 (off) to 4 (the fullest hours). */
export function weekLevels(week: readonly (readonly number[])[]): number[][] {
  const max = Math.max(0, ...week.flat());
  return week.map((row) => row.map((n) => (n > 0 && max > 0 ? Math.max(1, Math.ceil((n / max) * 4)) : 0)));
}
