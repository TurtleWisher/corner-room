/* The whole Wrap as a story video (owner, 2026-11-28): every card of the person's Wrap in order,
 * 1080 x 1920, each frame a pure function of time so the preview and the recording match. The
 * person's own light moves and changes card by card (never blended), the bulbs chase, each glass
 * card rides in its own way, numbers count up, the emblem opens, the coaster climbs, the top song's
 * record slides out of its sleeve and turns, sparks fly on the big cards, and the year flashes
 * through typefaces before it lands (owner, 2026-12-19, D-WRAP-03: each person's own style).
 * Drawn on the device; only real numbers from the API. */

import type { MyWrap, WrapCardKey } from "@/features/wraps/api";
import { formatCount } from "@/lib/format/count";
import { SHARE_H, SHARE_W, backdrop, bulbs, cover, cutRect, drawEmblem, drawMixed, fit, glass, sleeveGloss, vinylRecord, type ShareAssets } from "@/lib/wrap-share-draw";
import {
  RIDE_WORDS,
  actName,
  actReason,
  actReel,
  alongTrack,
  coaster,
  emblemLetter,
  entranceFor,
  festoon,
  minutesAsTime,
  openingWords,
  sceneFor,
  seedOf,
  sparksAt,
  sparksFor,
  weekLevels,
  weekdayName,
  type Entrance,
  type WrapScene,
} from "@/lib/wrap-style-view";
import {
  CARD_WORDS,
  DAY_PART_WORDS,
  biggestMonth,
  countUp,
  easeOut,
  fillIn,
  headlineFor,
  hourLabel,
  monthLabel,
  segmentAt,
  shareTitle,
  videoTimeline,
  type FillContext,
  type VideoSegment,
  type WrapWorld,
} from "@/lib/wrap-view";

export type VideoAssets = ShareAssets & { acts: Map<string, CanvasImageSource> };

export type WrapVideoPlan = { segments: VideoSegment[]; total: number; scenes: WrapScene[]; seed: number };

/** The cards the video tells: the person's own, in staff's order. */
export function videoPlan(wrap: MyWrap): WrapVideoPlan {
  const keys = (wrap.enough ? wrap.cards : []).map((c) => c.key);
  const { segments, total } = videoTimeline(keys.length ? keys : (["INTRO"] as WrapCardKey[]));
  const seed = wrap.style?.seed ?? seedOf(wrap.season.id);
  return { segments, total, seed, scenes: segments.map((_, i) => sceneFor(i, { look: wrap.season.look, hours: wrap.stats.hours ?? [], style: wrap.style, seed })) };
}

const CX = 90;
const CY = 270;
const CW = SHARE_W - 180;
const CH = SHARE_H - 270 - 250;
const PAD = 70;
const SWEEP_S = 0.55;

type Ctx = {
  ctx: CanvasRenderingContext2D;
  wrap: MyWrap;
  a: VideoAssets;
  scene: WrapScene;
  seed: number;
  world: WrapWorld;
  local: number;
  t: number;
  ink: string;
  muted: string;
  accent: string;
  fill: FillContext;
};

/** How far a part has arrived (0..1), starting `delay` seconds into the card. */
const arrive = (c: Ctx, delay: number, dur = 0.6) => easeOut((c.local - delay) / dur);

function label(c: Ctx, text: string, x: number, y: number, size = 30, color = c.muted): void {
  c.ctx.fillStyle = color;
  c.ctx.font = `600 ${size}px ${c.a.fonts.ui}`;
  c.ctx.textAlign = "left";
  c.ctx.fillText(text, x, y);
}

function big(c: Ctx, value: string, x: number, y: number, size: number): number {
  const { ctx } = c;
  ctx.font = `800 ${size}px ${c.a.fonts.ui}`;
  ctx.textAlign = "left";
  const g = ctx.createLinearGradient(0, y - size, 0, y);
  g.addColorStop(0, "#ffffff");
  g.addColorStop(0.5, c.ink);
  g.addColorStop(1, c.accent);
  ctx.shadowColor = c.accent;
  ctx.shadowBlur = size * 0.18;
  ctx.fillStyle = g;
  ctx.fillText(value, x, y);
  ctx.shadowBlur = 0;
  return ctx.measureText(value).width;
}

function wells(c: Ctx, items: [string, string][], x: number, y: number, w: number, delay: number): void {
  const { ctx } = c;
  const gap = 26;
  const tw = (w - gap * (items.length - 1)) / items.length;
  items.forEach(([v, l], i) => {
    const k = arrive(c, delay + i * 0.12);
    if (k <= 0) return;
    ctx.save();
    ctx.globalAlpha = k;
    const tx = x + i * (tw + gap);
    const ty = y + (1 - k) * 30;
    ctx.fillStyle = "rgba(0,0,0,0.3)";
    ctx.fillRect(tx, ty, tw, 170);
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 2;
    ctx.strokeRect(tx + 1, ty + 1, tw - 2, 168);
    ctx.fillStyle = c.ink;
    ctx.font = `800 ${v.length > 8 ? 40 : 62}px ${c.a.fonts.ui}`;
    ctx.fillText(fit(ctx, v, tw - 40), tx + 22, ty + 90);
    label(c, l, tx + 22, ty + 138, 28);
    ctx.restore();
  });
}

function songRow(c: Ctx, i: number, song: MyWrap["stats"]["top_songs"][number], x: number, y: number, w: number, size: number): void {
  const { ctx } = c;
  ctx.fillStyle = c.accent;
  ctx.font = `800 ${Math.round(size * 0.42)}px ${c.a.fonts.ui}`;
  ctx.textAlign = "left";
  ctx.fillText(String(i + 1), x, y + size / 2 + size * 0.15);
  cover(ctx, c.a.covers.get(song.track_id), x + size * 0.5, y, size, song.title ?? "?", c.world, c.a.fonts.ui);
  const tx = x + size * 1.5 + 30;
  const tw = x + w - tx;
  ctx.fillStyle = c.ink;
  ctx.font = `700 ${Math.round(size * 0.3)}px ${c.a.fonts.ui}`;
  ctx.fillText(fit(ctx, song.title ?? "Not available", tw), tx, y + size * 0.45);
  ctx.fillStyle = c.muted;
  ctx.font = `500 ${Math.round(size * 0.22)}px ${c.a.fonts.ui}`;
  ctx.fillText(fit(ctx, song.act ?? "", tw), tx, y + size * 0.8);
}

function circle(c: Ctx, img: CanvasImageSource | undefined, name: string, cx: number, cy: number, r: number): void {
  const { ctx } = c;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (img) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  else {
    ctx.fillStyle = c.world === "ember" ? "#831515" : "#4f4789";
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    ctx.fillStyle = "#f6ece6";
    ctx.font = `700 ${Math.round(r * 0.7)}px ${c.a.fonts.ui}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(name.slice(0, 2).toUpperCase(), cx, cy);
    ctx.textBaseline = "alphabetic";
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, r + 4, 0, Math.PI * 2);
  ctx.strokeStyle = c.accent;
  ctx.lineWidth = 6;
  ctx.shadowColor = c.accent;
  ctx.shadowBlur = 30;
  ctx.stroke();
  ctx.shadowBlur = 0;
}

function emblemAt(c: Ctx, cy: number, size: number, delay: number, text: string, sub?: string): void {
  const s = c.wrap.stats;
  drawEmblem(c.ctx, {
    hours: s.hours,
    months: s.months.map((m) => m.listens),
    seed: c.seed,
    scene: c.scene,
    cx: SHARE_W / 2,
    cy,
    size,
    grow: easeOut((c.local - delay) / 1.2),
    turn: c.t * 0.1,
    text,
    sub,
    ui: c.a.fonts.ui,
  });
}

/** Balloons rising for acts heard for the first time, with their initials. */
function balloons(c: Ctx, names: string[], y: number): void {
  const { ctx } = c;
  names.slice(0, 3).forEach((n, i, all) => {
    const k = easeOut((c.local - 0.6 - i * 0.2) / 1.1);
    if (k <= 0) return;
    const x = SHARE_W / 2 + (i - (all.length - 1) / 2) * 240;
    const cy = y + (1 - k) * 500 + Math.sin(c.t * 1.4 + i) * 10;
    ctx.save();
    ctx.globalAlpha = k;
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x, cy + 120);
    ctx.quadraticCurveTo(x + 16, cy + 190, x, cy + 250);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(x, cy, 98, 120, 0, 0, Math.PI * 2);
    ctx.fillStyle = c.accent;
    ctx.fill();
    const shine = ctx.createRadialGradient(x - 34, cy - 50, 4, x - 34, cy - 50, 60);
    shine.addColorStop(0, "rgba(255,255,255,0.9)");
    shine.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = shine;
    ctx.fill();
    ctx.fillStyle = "#140707";
    ctx.font = `800 50px ${c.a.fonts.ui}`;
    ctx.textAlign = "center";
    ctx.fillText(n.trim().slice(0, 2).toUpperCase(), x, cy + 18);
    ctx.restore();
  });
}

/** Music kept, as records filed into a crate (up to nine drawn). */
function crate(c: Ctx, count: number, y: number): void {
  const { ctx } = c;
  const n = Math.max(1, Math.min(9, count));
  const size = 250;
  for (let i = 0; i < n; i++) {
    const k = easeOut((c.local - 0.5 - i * 0.09) / 0.5);
    if (k <= 0) continue;
    const off = i - (n - 1) / 2;
    ctx.save();
    ctx.globalAlpha = k;
    ctx.translate(SHARE_W / 2 + off * 44, y + size - (1 - k) * 160);
    ctx.rotate(off * 0.056 * k);
    ctx.fillStyle = c.scene.hot;
    ctx.fillRect(-size / 2, -size, size, size);
    ctx.globalAlpha = k * (i / n) * 0.8;
    ctx.fillStyle = c.accent;
    ctx.fillRect(-size / 2, -size, size, size);
    ctx.globalAlpha = k;
    ctx.strokeStyle = "rgba(255,255,255,0.35)";
    ctx.lineWidth = 3;
    ctx.strokeRect(-size / 2, -size, size, size);
    ctx.restore();
  }
  for (let i = 0; i < 2; i++) {
    ctx.fillStyle = c.scene.shadow;
    ctx.fillRect(SHARE_W / 2 - 290, y + size - 70 + i * 62, 580, 54);
    ctx.fillStyle = "rgba(255,255,255,0.16)";
    ctx.fillRect(SHARE_W / 2 - 290, y + size - 70 + i * 62, 580, 4);
  }
}

/** Lines centred in the card, from `y` down. */
function centred(c: Ctx, text: string, y: number, font: string, color: string, lh: number, lines: number): number {
  const { ctx } = c;
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  const max = CW - PAD * 2;
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    const next = line ? `${line} ${w}` : w;
    if (line && ctx.measureText(next).width > max) {
      out.push(line);
      line = w;
    } else line = next;
  }
  if (line) out.push(line);
  out.slice(0, lines).forEach((l, i) => ctx.fillText(i === lines - 1 ? fit(ctx, l, max) : l, SHARE_W / 2, y + i * lh));
  ctx.textAlign = "left";
  return y + Math.min(lines, out.length) * lh;
}

/** Each card's own part, below its headline, from `y` down. */
const BODIES: Record<WrapCardKey, (c: Ctx, y: number) => void> = {
  INTRO: (c, y) => {
    const k = arrive(c, 0.4);
    const card = c.wrap.cards.find((x) => x.key === "INTRO");
    const { tagline } = openingWords(headlineFor("INTRO", card?.title ?? null, c.fill), fillIn(c.wrap.season.tagline, c.fill));
    c.ctx.globalAlpha = k;
    let end = y;
    if (tagline) {
      end = drawMixed(c.ctx, tagline, CX + PAD, y + 80, CW - PAD * 2, 72, {
        display: c.a.fonts.display,
        ui: c.a.fonts.ui,
        world: c.world,
        ink: c.accent,
        t: c.local,
      });
    }
    if (c.wrap.season.intro) {
      c.ctx.fillStyle = c.muted;
      c.ctx.font = `500 38px ${c.a.fonts.ui}`;
      end = wrapText(c, fillIn(c.wrap.season.intro, c.fill), CX + PAD, end + 90, CW - PAD * 2, 50, 4);
    }
    c.ctx.globalAlpha = 1;
    const room = CY + CH - 50 - (end + 40);
    if (room > 260) emblemAt(c, end + 40 + room / 2, Math.min(560, room), 0.6, emblemLetter(c.wrap.person.first_name));
  },
  MINUTES: (c, y) => {
    const s = c.wrap.stats;
    big(c, formatCount(countUp(s.minutes, c.local - 0.3)), CX + PAD, y + 230, 210);
    label(c, "minutes of music", CX + PAD, y + 300, 44);
    const time = minutesAsTime(s.minutes);
    if (time) {
      c.ctx.globalAlpha = arrive(c, 1.1);
      label(c, time, CX + PAD, y + 640, 38);
      c.ctx.globalAlpha = 1;
    }
    wells(c, [[formatCount(s.listens), "listens"], [formatCount(s.songs), "songs"], [formatCount(s.acts), "acts"]], CX + PAD, y + 380, CW - PAD * 2, 0.7);
  },
  FIRST_SONG: (c, y) => {
    const first = c.wrap.stats.first_song;
    if (!first) return;
    const { ctx } = c;
    const k = easeOut((c.local - 0.35) / 0.45);
    const size = 420;
    const w = CW - PAD * 2;
    ctx.save();
    ctx.translate(SHARE_W / 2, y + 330);
    ctx.rotate(-0.035 + (1 - k) * 0.2);
    ctx.scale(1.35 - 0.35 * k, 1.35 - 0.35 * k);
    ctx.globalAlpha = k;
    ctx.fillStyle = c.accent;
    ctx.fillRect(-w / 2, -size / 2 - 24, w, size + 48);
    cover(ctx, c.a.covers.get(first.track_id), -w / 2 + 24, -size / 2, size, first.title ?? "?", c.world, c.a.fonts.ui);
    ctx.setLineDash([12, 12]);
    ctx.strokeStyle = "rgba(20,7,7,0.5)";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-w / 2 + size + 48, -size / 2 - 24);
    ctx.lineTo(-w / 2 + size + 48, size / 2 + 24);
    ctx.stroke();
    ctx.setLineDash([]);
    const tx = -w / 2 + size + 80;
    ctx.fillStyle = "#140707";
    ctx.font = `700 30px ${c.a.fonts.ui}`;
    ctx.fillText("First song", tx, -60);
    const [num, month] = new Date(`${first.day}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long" }).split(" ");
    ctx.font = `800 110px ${c.a.fonts.ui}`;
    ctx.fillText(num, tx, 50);
    ctx.font = `700 42px ${c.a.fonts.ui}`;
    ctx.fillText(fit(ctx, month ?? "", w / 2 - tx - 20), tx, 110);
    ctx.restore();
    ctx.globalAlpha = arrive(c, 0.8);
    ctx.fillStyle = c.ink;
    ctx.font = `800 60px ${c.a.fonts.ui}`;
    ctx.fillText(fit(ctx, first.title ?? "Not available", w), CX + PAD, y + 680);
    label(c, first.act ?? "", CX + PAD, y + 740, 40);
    ctx.globalAlpha = 1;
  },
  TOP_SONG: (c, y) => {
    const song = c.wrap.stats.top_songs[0];
    const { ctx } = c;
    const size = 560;
    const k = arrive(c, 0.2, 0.8);
    // The record sliding out of its sleeve and turning at 33 1/3 rpm.
    vinylRecord(ctx, c.a.covers.get(song.track_id), CX + PAD + size * 0.5 + k * size * 0.36, y + 60 + size / 2, size * 0.47, c.local, c.world);
    cover(ctx, c.a.covers.get(song.track_id), CX + PAD, y + 60, size, song.title ?? "?", c.world, c.a.fonts.ui);
    sleeveGloss(ctx, CX + PAD, y + 60, size);
    const ty = y + 60 + size + 90;
    ctx.globalAlpha = arrive(c, 0.6);
    ctx.fillStyle = c.ink;
    ctx.font = `800 64px ${c.a.fonts.ui}`;
    ctx.fillText(fit(ctx, song.title ?? "Not available", CW - PAD * 2), CX + PAD, ty);
    label(c, song.act ?? "", CX + PAD, ty + 60, 42);
    label(c, `${formatCount(song.listens)} ${song.listens === 1 ? "listen" : "listens"} · ${formatCount(song.minutes)} minutes`, CX + PAD, ty + 120, 34);
    ctx.globalAlpha = 1;
  },
  TOP_SONGS: (c, y) => {
    const { ctx } = c;
    const songs = c.wrap.stats.top_songs;
    const top = songs.slice(0, 3);
    const order = top.length === 3 ? [1, 0, 2] : top.map((_, i) => i);
    const gap = 18;
    const w = (CW - PAD * 2 - gap * (order.length - 1)) / order.length;
    const floor = y + 560;
    order.forEach((i, col) => {
      const song = top[i];
      const k = arrive(c, 0.3 + (2 - i) * 0.28, 0.6);
      if (k <= 0) return;
      const step = [210, 140, 100][i] * k;
      const size = Math.min(w, i === 0 ? 250 : 205);
      const x = CX + PAD + col * (w + gap);
      ctx.save();
      const g = ctx.createLinearGradient(0, floor - step, 0, floor);
      g.addColorStop(0, c.scene.hot);
      g.addColorStop(1, "rgba(0,0,0,0.75)");
      ctx.fillStyle = g;
      ctx.fillRect(x, floor - step, w, step);
      ctx.fillStyle = "rgba(255,255,255,0.35)";
      ctx.fillRect(x, floor - step, w, 5);
      ctx.globalAlpha = k;
      cover(ctx, c.a.covers.get(song.track_id), x + (w - size) / 2, floor - step - size - (1 - k) * 90, size, song.title ?? "?", c.world, c.a.fonts.ui);
      ctx.textAlign = "center";
      ctx.fillStyle = c.world === "ember" ? c.accent : c.ink;
      ctx.font = `800 ${i === 0 ? 92 : 62}px ${c.a.fonts.ui}`;
      ctx.fillText(String(i + 1), x + w / 2, floor - step / 2 + (i === 0 ? 34 : 22));
      ctx.fillStyle = c.ink;
      ctx.font = `700 30px ${c.a.fonts.ui}`;
      ctx.fillText(fit(ctx, song.title ?? "Not available", w), x + w / 2, floor + 44);
      ctx.fillStyle = c.muted;
      ctx.font = `500 25px ${c.a.fonts.ui}`;
      ctx.fillText(fit(ctx, song.act ?? "", w), x + w / 2, floor + 80);
      ctx.restore();
    });
    songs.slice(3, 6).forEach((song, i) => {
      const k = arrive(c, 1.1 + i * 0.12);
      if (k <= 0) return;
      ctx.save();
      ctx.globalAlpha = k;
      songRow(c, i + 3, song, CX + PAD + (1 - k) * 60, floor + 130 + i * 118, CW - PAD * 2, 94);
      ctx.restore();
    });
  },
  TOP_ACTS: (c, y) => {
    const [first, ...rest] = c.wrap.stats.top_acts;
    const k = arrive(c, 0.2, 0.8);
    c.ctx.globalAlpha = k;
    circle(c, c.a.acts.get(first.act_id), first.name ?? "?", SHARE_W / 2, y + 250, 200 * (0.7 + 0.3 * k));
    c.ctx.fillStyle = c.ink;
    c.ctx.font = `800 62px ${c.a.fonts.ui}`;
    c.ctx.textAlign = "center";
    c.ctx.fillText(fit(c.ctx, first.name ?? "Not available", CW - PAD * 2), SHARE_W / 2, y + 540);
    c.ctx.fillStyle = c.muted;
    c.ctx.font = `500 36px ${c.a.fonts.ui}`;
    c.ctx.fillText(`${formatCount(first.listens)} listens · ${formatCount(first.songs)} songs`, SHARE_W / 2, y + 595);
    c.ctx.textAlign = "left";
    c.ctx.globalAlpha = 1;
    rest.slice(0, 4).forEach((act, i) => {
      const kk = arrive(c, 0.7 + i * 0.12);
      if (kk <= 0) return;
      c.ctx.globalAlpha = kk;
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = CX + PAD + col * ((CW - PAD * 2) / 2);
      const yy = y + 700 + row * 130;
      circle(c, c.a.acts.get(act.act_id), act.name ?? "?", x + 45, yy, 45);
      c.ctx.fillStyle = c.accent;
      c.ctx.font = `800 36px ${c.a.fonts.ui}`;
      c.ctx.fillText(String(i + 2), x + 110, yy + 12);
      c.ctx.fillStyle = c.ink;
      c.ctx.font = `700 34px ${c.a.fonts.ui}`;
      c.ctx.fillText(fit(c.ctx, act.name ?? "", (CW - PAD * 2) / 2 - 170), x + 150, yy + 12);
      c.ctx.globalAlpha = 1;
    });
  },
  FAN_RANK: (c, y) => {
    const r = c.wrap.stats.fan_rank!;
    const { ctx } = c;
    const fill = Math.max(0.06, 1 - (r.top_percent - 1) / 100) * easeOut((c.local - 0.3) / 1.2);
    const tx = CX + PAD;
    const th = 700;
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.fillRect(tx, y + 60, 120, th);
    const g = ctx.createLinearGradient(0, y + 60 + th, 0, y + 60);
    g.addColorStop(0, c.world === "ember" ? "#b21f24" : "#4f4789");
    g.addColorStop(1, c.accent);
    ctx.fillStyle = g;
    ctx.fillRect(tx, y + 60 + th * (1 - fill), 120, th * fill);
    ctx.beginPath();
    ctx.arc(tx + 60, y + 40, 34, 0, Math.PI * 2);
    ctx.fillStyle = fill > 0.9 ? "#ffffff" : c.accent;
    ctx.shadowColor = c.accent;
    ctx.shadowBlur = fill > 0.9 ? 60 : 20;
    ctx.fill();
    ctx.shadowBlur = 0;
    label(c, "TOP", tx + 180, y + 260, 52, c.ink);
    big(c, `${r.top_percent}%`, tx + 180, y + 470, 220);
    ctx.fillStyle = c.muted;
    ctx.font = `500 38px ${c.a.fonts.ui}`;
    wrapText(c, `of everyone who listened to ${r.act ?? "this act"}. Number ${formatCount(r.rank)} of ${formatCount(r.listeners)} listeners.`, tx + 180, y + 560, CW - PAD * 2 - 180, 52, 5);
  },
  CLOCK: (c, y) => {
    const s = c.wrap.stats;
    emblemAt(c, y + 360, 660, 0.3, hourLabel(s.peak_hour ?? 0), "your hour");
    if (s.day_part) {
      c.ctx.globalAlpha = arrive(c, 0.9);
      centred(c, DAY_PART_WORDS[s.day_part].name, y + 790, `800 64px ${c.a.fonts.ui}`, c.ink, 70, 1);
      centred(c, DAY_PART_WORDS[s.day_part].line, y + 850, `500 36px ${c.a.fonts.ui}`, c.muted, 46, 2);
      c.ctx.globalAlpha = 1;
    }
  },
  WEEK: (c, y) => {
    const peak = c.wrap.stats.week_peak;
    if (!peak) return;
    const { ctx } = c;
    const levels = weekLevels(c.wrap.stats.week ?? []);
    const x0 = CX + PAD + 44;
    const step = (CW - PAD * 2 - 44) / 24;
    const rowH = 66;
    ctx.fillStyle = "rgba(0,0,0,0.34)";
    ctx.fillRect(CX + PAD - 24, y + 40, CW - PAD * 2 + 48, rowH * 7 + 70);
    levels.forEach((row, d) => {
      const cy = y + 90 + d * rowH;
      label(c, weekdayName(d).slice(0, 1), CX + PAD, cy + 10, 28);
      row.forEach((level, h) => {
        const on = c.local > 0.35 + (h + d) * 0.034 ? level : 0;
        const top = d === peak.weekday && h === peak.hour;
        ctx.beginPath();
        ctx.arc(x0 + (h + 0.5) * step, cy, step * 0.38, 0, Math.PI * 2);
        ctx.fillStyle = on === 0 ? "rgba(255,255,255,0.09)" : on === 1 ? c.scene.hot : c.accent;
        ctx.globalAlpha = on === 2 ? 0.65 : 1;
        ctx.shadowColor = on >= 4 ? c.accent : "transparent";
        ctx.shadowBlur = on >= 4 ? 18 : 0;
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.globalAlpha = 1;
        if (top && on) {
          ctx.strokeStyle = c.ink;
          ctx.lineWidth = 4;
          ctx.stroke();
        }
      });
    });
    [0, 6, 12, 18].forEach((h) => label(c, hourLabel(h), x0 + h * step, y + 90 + 7 * rowH, 26));
    ctx.globalAlpha = arrive(c, 1.2);
    ctx.fillStyle = c.ink;
    ctx.font = `800 64px ${c.a.fonts.ui}`;
    ctx.fillText(`${weekdayName(peak.weekday)}s at ${hourLabel(peak.hour)}`, CX + PAD, y + 700);
    ctx.fillStyle = c.muted;
    ctx.font = `500 38px ${c.a.fonts.ui}`;
    wrapText(c, `Your fullest hour of the week, with ${formatCount(peak.listens)} ${peak.listens === 1 ? "listen" : "listens"}.`, CX + PAD, y + 766, CW - PAD * 2, 50, 2);
    ctx.globalAlpha = 1;
  },
  MONTHS: (c, y) => {
    const s = c.wrap.stats;
    const { ctx } = c;
    const w = CW - PAD * 2;
    const h = 600;
    const track = coaster(
      s.months.map((m) => m.listens),
      w,
      h,
      40,
      90,
    );
    const best = biggestMonth(s.months);
    ctx.save();
    ctx.translate(CX + PAD, y + 50);
    ctx.strokeStyle = "rgba(255,255,255,0.16)";
    ctx.lineWidth = 5;
    track.points.forEach(([px, py], i) => {
      if (i % 7) return;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px, h);
      ctx.stroke();
    });
    const laid = Math.max(2, Math.ceil(track.points.length * easeOut((c.local - 0.2) / 0.9)));
    for (const [color, width] of [["rgba(0,0,0,0.5)", 26], [c.accent, 10]] as const) {
      ctx.beginPath();
      track.points.slice(0, laid).forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke();
    }
    ctx.textAlign = "center";
    s.months.forEach((m, i) => {
      ctx.fillStyle = i === track.best ? c.accent : c.muted;
      ctx.font = `700 28px ${c.a.fonts.ui}`;
      ctx.fillText(monthLabel(m.month).slice(0, 1), track.stations[i][0], h + 44);
    });
    const at = alongTrack(track.points, easeOut((c.local - 0.7) / 1.7) * track.bestShare);
    ctx.translate(at.x, at.y);
    ctx.rotate(at.angle);
    ctx.scale(3.2, 3.2);
    ctx.fillStyle = c.world === "ember" ? c.scene.hot : c.accent;
    ctx.strokeStyle = c.ink;
    ctx.lineWidth = 1.4;
    const car = new Path2D("M-13 -15 L10 -15 Q15 -9 13 -3 L-13 -3 Z");
    ctx.fill(car);
    ctx.stroke(car);
    ctx.fillStyle = c.ink;
    for (const [px, py, r] of [[-7, -2, 2.6], [7, -2, 2.6], [-5, -19, 3.4], [4, -19, 3.4]]) {
      ctx.beginPath();
      ctx.arc(px, py, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    if (best) {
      const song = s.month_songs?.find((m) => m.month === best.month);
      ctx.globalAlpha = arrive(c, 1.3);
      ctx.fillStyle = c.muted;
      ctx.font = `500 40px ${c.a.fonts.ui}`;
      const by = song?.title ? ` Its song: ${song.title}${song.act ? ` by ${song.act}` : ""}.` : "";
      wrapText(c, `${monthLabel(best.month)} was your biggest month, with ${formatCount(best.listens)} ${best.listens === 1 ? "listen" : "listens"}.${by}`, CX + PAD, y + 780, w, 52, 4);
      ctx.globalAlpha = 1;
    }
  },
  STREAK: (c, y) => {
    const s = c.wrap.stats;
    const days = s.streak?.days ?? 0;
    const end = big(c, formatCount(countUp(days, c.local - 0.3)), CX + PAD, y + 240, 230);
    label(c, days === 1 ? "day" : "days", CX + PAD + end + 24, y + 240, 52);
    const f = festoon(days, 300, 7, 28);
    const { ctx } = c;
    ctx.save();
    ctx.translate(CX + PAD, y + 320);
    const k = (CW - PAD * 2) / 300;
    ctx.scale(k, k);
    ctx.strokeStyle = "rgba(255,255,255,0.4)";
    ctx.lineWidth = 1.5;
    f.wires.forEach((d) => ctx.stroke(new Path2D(d)));
    f.bulbs.forEach((b, i) => {
      const on = c.local > 0.5 + i * 0.06;
      ctx.beginPath();
      ctx.arc(b.x, b.y + 3, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = on ? c.accent : "rgba(255,255,255,0.14)";
      ctx.shadowColor = on ? c.accent : "transparent";
      ctx.shadowBlur = on ? 26 : 0;
      ctx.fill();
    });
    ctx.restore();
    if (s.busiest_day) {
      ctx.fillStyle = c.muted;
      ctx.font = `500 38px ${c.a.fonts.ui}`;
      const day = new Date(`${s.busiest_day.day}T00:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
      wrapText(c, `Your busiest day was ${day}, with ${formatCount(s.busiest_day.listens)} ${s.busiest_day.listens === 1 ? "listen" : "listens"}.`, CX + PAD, y + 360 + f.height * k, CW - PAD * 2, 52, 3);
    }
  },
  DISCOVERY: (c, y) => {
    const s = c.wrap.stats;
    big(c, formatCount(countUp(s.new_songs, c.local - 0.3)), CX + PAD, y + 240, 230);
    label(c, s.new_songs === 1 ? "new song" : "new songs", CX + PAD, y + 310, 48);
    if (s.new_acts) {
      c.ctx.globalAlpha = arrive(c, 0.8);
      c.ctx.fillStyle = c.muted;
      c.ctx.font = `500 40px ${c.a.fonts.ui}`;
      const like = s.new_act_names.length ? `, like ${s.new_act_names.join(", ")}` : "";
      wrapText(c, `and ${formatCount(s.new_acts)} ${s.new_acts === 1 ? "act" : "acts"} you heard for the first time${like}.`, CX + PAD, y + 420, CW - PAD * 2, 54, 5);
      c.ctx.globalAlpha = 1;
      balloons(c, s.new_act_names, y + 740);
    }
  },
  COLLECTION: (c, y) => {
    const b = c.wrap.stats.bought;
    const items: [string, string][] = [
      [formatCount(b.songs), b.songs === 1 ? "song" : "songs"],
      [formatCount(b.releases), b.releases === 1 ? "release" : "releases"],
    ];
    if (b.preorders) items.push([formatCount(b.preorders), "pre-orders"]);
    wells(c, items, CX + PAD, y + 80, CW - PAD * 2, 0.3);
    crate(c, b.songs + b.releases, y + 480);
    if (b.first?.title) {
      c.ctx.globalAlpha = arrive(c, 0.9);
      c.ctx.fillStyle = c.muted;
      c.ctx.font = `500 40px ${c.a.fonts.ui}`;
      wrapText(c, `It started with ${b.first.title}.`, CX + PAD, y + 360, CW - PAD * 2, 54, 3);
      c.ctx.globalAlpha = 1;
    }
  },
  EVENTS: (c, y) => {
    const e = c.wrap.stats.events;
    wells(
      c,
      [
        [formatCount(e.events), e.events === 1 ? "event" : "events"],
        [formatCount(e.attended), "went to"],
        [formatCount(e.tickets), e.tickets === 1 ? "ticket" : "tickets"],
      ],
      CX + PAD,
      y + 80,
      CW - PAD * 2,
      0.3,
    );
    e.list.slice(0, 4).forEach((ev, i) => {
      const k = arrive(c, 0.8 + i * 0.15);
      if (k <= 0) return;
      c.ctx.globalAlpha = k;
      c.ctx.fillStyle = c.ink;
      c.ctx.font = `700 42px ${c.a.fonts.ui}`;
      c.ctx.fillText(fit(c.ctx, ev.title, CW - PAD * 2), CX + PAD, y + 360 + i * 110);
      label(c, new Date(ev.starts_at).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "Asia/Dhaka" }), CX + PAD, y + 405 + i * 110, 30);
      c.ctx.globalAlpha = 1;
    });
  },
  GIFTS: (c, y) => {
    const g = c.wrap.stats.gifts;
    wells(
      c,
      [
        [formatCount(g.given), g.given === 1 ? "gift you gave" : "gifts you gave"],
        [formatCount(g.received), g.received === 1 ? "gift to you" : "gifts to you"],
      ],
      CX + PAD,
      y + 80,
      CW - PAD * 2,
      0.3,
    );
  },
  PERSONA: (c, y) => {
    const s = c.wrap.stats;
    const style = c.wrap.style;
    emblemAt(c, y + 530, 560, 1.1, emblemLetter(c.wrap.person.first_name));
    if (!style) {
      if (s.day_part) centred(c, DAY_PART_WORDS[s.day_part].name, y + 110, `400 92px ${c.a.fonts.display}`, c.accent, 92, 2);
      return;
    }
    // The names flick past, slower and slower, then theirs lands.
    const reel = actReel(style, 9);
    const ends = [0.07, 0.14, 0.22, 0.31, 0.43, 0.58, 0.77, 1.02, 1.35].map((n) => n * 0.85 + 0.2);
    const i = ends.findIndex((e) => c.local < e);
    const landed = i === -1;
    const name = landed ? actName(style) : reel[i];
    const font = `400 92px ${c.a.fonts.display}`;
    if (landed) centred(c, name, y + 114, font, c.scene.hot, 92, 2);
    centred(c, name, y + 110, font, landed ? c.accent : c.muted, 92, 2);
    c.ctx.globalAlpha = arrive(c, 1.4);
    const end = centred(c, RIDE_WORDS[style.ride].line, y + 890, `700 42px ${c.a.fonts.ui}`, c.ink, 52, 2);
    centred(c, actReason(style, s), end + 14, `500 34px ${c.a.fonts.ui}`, c.muted, 46, 2);
    c.ctx.globalAlpha = 1;
  },
  SUMMARY: (c, y) => {
    const s = c.wrap.stats;
    const tiles: [string, string][] = [
      [formatCount(s.minutes), "minutes"],
      [formatCount(s.songs), "songs"],
    ];
    if (c.wrap.style) {
      c.ctx.globalAlpha = arrive(c, 0.2);
      drawMixed(c.ctx, actName(c.wrap.style), CX + PAD, y + 60, CW - PAD * 2, 56, { display: c.a.fonts.display, ui: c.a.fonts.ui, world: c.world, ink: c.accent });
      c.ctx.globalAlpha = 1;
      y += 90;
    } else if (s.day_part) tiles.push([DAY_PART_WORDS[s.day_part].name, "listener"]);
    wells(c, tiles, CX + PAD, y + 30, CW - PAD * 2, 0.2);
    s.top_songs.slice(0, 5).forEach((song, i) => {
      const k = arrive(c, 0.6 + i * 0.12);
      if (k <= 0) return;
      c.ctx.save();
      c.ctx.globalAlpha = k;
      songRow(c, i, song, CX + PAD, y + 250 + i * 120, CW - PAD * 2, 96);
      c.ctx.restore();
    });
  },
};

function wrapText(c: Ctx, text: string, x: number, y: number, maxW: number, lh: number, lines: number): number {
  const { ctx } = c;
  const words = text.split(/\s+/);
  let line = "";
  let n = 0;
  let yy = y;
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > maxW && line) {
      ctx.fillText(line, x, yy);
      yy += lh;
      n += 1;
      line = w;
      if (n >= lines) return yy;
    } else line = next;
  }
  if (line) ctx.fillText(n === lines - 1 ? fit(ctx, line, maxW) : line, x, yy);
  return yy;
}

/** Where the card is while it rides in (`k` 0 outside, 1 in place), each entrance its own way. */
function ride(ctx: CanvasRenderingContext2D, way: Entrance, k: number): void {
  const off = 1 - k;
  if (off <= 0) return;
  const mx = SHARE_W / 2;
  const my = SHARE_H / 2;
  if (way === "SLIDE") ctx.translate(off * SHARE_W * 1.05, 0);
  else if (way === "DROP") ctx.translate(0, -off * SHARE_H);
  else if (way === "RISE") ctx.translate(0, off * SHARE_H);
  else if (way === "SWING") {
    ctx.translate(mx, -my);
    ctx.rotate(-off * 1.05);
    ctx.translate(-mx, my);
  } else {
    ctx.translate(mx, my);
    ctx.rotate(-off * 3.4);
    ctx.scale(Math.max(0.02, k), Math.max(0.02, k));
    ctx.translate(-mx, -my);
  }
}

/** One frame of the video at `t` seconds. */
export function drawWrapVideoFrame(ctx: CanvasRenderingContext2D, wrap: MyWrap, plan: WrapVideoPlan, a: VideoAssets, t: number, host: string | null): void {
  const { index, local } = segmentAt(plan.segments, t);
  const seg = plan.segments[index];
  const scene = plan.scenes[index];
  const world = scene.world;
  backdrop(ctx, scene, t, index === 0 ? scene : plan.scenes[index - 1], index === 0 ? 1 : Math.min(1, local / SWEEP_S));
  bulbs(ctx, world, Math.floor(t * 4) % 3);

  const ink = "#f6ece6";
  const muted = world === "ember" ? "#e9c9bd" : "#c9c4ec";
  const accent = scene.accent;
  const fill: FillContext = { firstName: wrap.person.first_name, name: wrap.person.name, year: wrap.season.year, stats: wrap.stats };
  const c: Ctx = { ctx, wrap, a, scene, seed: plan.seed, world, local, t, ink, muted, accent, fill };

  const logo = a.logos[world];
  if (logo) ctx.drawImage(logo, 90, 70, 132, 110);
  // Progress, like the story on the site.
  const bw = (SHARE_W - 260 - 90) / plan.segments.length;
  plan.segments.forEach((s, i) => {
    const x = 260 + i * bw;
    ctx.fillStyle = "rgba(255,255,255,0.25)";
    ctx.fillRect(x, 120, bw - 8, 8);
    const p = i < index ? 1 : i > index ? 0 : Math.min(1, local / (s.end - s.start));
    ctx.fillStyle = accent;
    ctx.fillRect(x, 120, (bw - 8) * p, 8);
  });
  ctx.fillStyle = muted;
  ctx.font = `700 30px ${a.fonts.ui}`;
  ctx.textAlign = "left";
  ctx.fillText(fit(ctx, shareTitle(wrap.person.first_name, wrap.season.year, wrap.season.sharing.show_name).toUpperCase(), SHARE_W - 350), 260, 176);

  // The card rides in, a little later than the light changes.
  ctx.save();
  ride(ctx, entranceFor(index, plan.seed), easeOut((local - 0.1) / 0.6));
  glass(ctx, CX, CY, CW, CH, world);
  ctx.save();
  cutRect(ctx, CX, CY, CW, CH, 44);
  ctx.clip();
  ctx.fillStyle = accent;
  ctx.font = `700 32px ${a.fonts.ui}`;
  ctx.fillText(CARD_WORDS[seg.key].name.toUpperCase(), CX + PAD, CY + 110);
  const card = wrap.cards.find((x) => x.key === seg.key);
  let headline = seg.key === "SUMMARY" ? shareTitle(wrap.person.first_name, wrap.season.year, wrap.season.sharing.show_name) : headlineFor(seg.key, card?.title ?? null, fill);
  if (seg.key === "INTRO") headline = openingWords(headline, fillIn(wrap.season.tagline, fill)).headline;
  const end = drawMixed(ctx, headline, CX + PAD, CY + 210, CW - PAD * 2, 80, {
    display: a.fonts.display,
    ui: a.fonts.ui,
    world,
    ink,
    shadow: world === "ember" ? "#b21f24" : "#4f4789",
    // The year flashes through its faces as each card arrives.
    t: local,
  });
  if (wrap.enough && wrap.cards.length) {
    // One card's drawing going wrong never stops the rest of the video.
    try {
      ctx.save();
      BODIES[seg.key](c, end + 20);
    } catch {
      /* this card shows its headline only */
    } finally {
      ctx.restore();
    }
  }
  ctx.restore();
  ctx.restore();

  // Pieces of the light coming loose on the big cards, snapped to the light's own cells.
  const kind = sparksFor(seg.key);
  if (kind) {
    const tones = [scene.tones[3], ink, scene.tones[2]];
    for (const s of sparksAt(kind, plan.seed + index, (local - 0.4) * 1000, SHARE_W / SHARE_H)) {
      const size = Math.max(1, Math.round(s.size * 1.6)) * 12;
      ctx.globalAlpha = s.alpha;
      ctx.fillStyle = tones[s.tone];
      ctx.fillRect(Math.round((s.x * SHARE_W) / 12) * 12, Math.round((s.y * SHARE_H) / 12) * 12, size, size);
    }
    ctx.globalAlpha = 1;
  }

  if (wrap.season.sharing.show_link && host) {
    ctx.textAlign = "center";
    ctx.fillStyle = ink;
    ctx.font = `700 38px ${a.fonts.ui}`;
    ctx.fillText(`${host}/wrap`, SHARE_W / 2, SHARE_H - 140);
    ctx.fillStyle = muted;
    ctx.font = `500 28px ${a.fonts.ui}`;
    ctx.fillText("Get your own Corner Room Wrap", SHARE_W / 2, SHARE_H - 96);
    ctx.textAlign = "left";
  }
}
