/* The Wrap's story picture (owner, 2026-11-28, D-WRAP-01): 1080 x 1920, drawn on the device. The
 * carnival light is dithered into the world's four tones in big square cells (the same field as the
 * moving backdrop), marquee bulbs run round the edge, and one glass card carries the person's
 * music: their top songs with covers, or their numbers with their song of the year. Covers are
 * fetched as bytes so the canvas stays exportable. Sikat only for words, Archivo for numerals. */

import type { MyWrap } from "@/features/wraps/api";
import {
  DAY_PART_WORDS,
  YEAR_LANDED,
  bayerAt,
  hexToRgb,
  shareTitle,
  toneAt,
  yearFaceAt,
  yearFont,
  type WrapWorld,
  type YearFace,
} from "@/lib/wrap-view";
import { formatCount } from "@/lib/format/count";
import { RIDE_WORDS, actName, actReason, emblem, emblemLetter, sceneLight, seedOf, type Tones, type WrapScene } from "@/lib/wrap-style-view";

export const SHARE_W = 1080;
export const SHARE_H = 1920;
export type ShareDesign = "act" | "songs" | "numbers";

export type ShareAssets = {
  covers: Map<string, CanvasImageSource>;
  logos: Record<WrapWorld, CanvasImageSource | null>;
  fonts: { display: string; ui: string; bangla: string };
};

const CELL = 12;

let small: HTMLCanvasElement | null = null;
let smallImg: ImageData | null = null;
const toneBytes = new Map<Tones, number[][]>();
function bytesOf(tones: Tones): number[][] {
  let out = toneBytes.get(tones);
  if (!out) {
    out = tones.map(hexToRgb);
    toneBytes.set(tones, out);
  }
  return out;
}

/** The card's own dithered light at time `t` (the same fields as the story's backdrop). While
 * `sweep` is under 1 the card's light rises from the bottom over `previous`, each cell flipping on
 * its own threshold: every cell is one tone of one card. */
export function backdrop(ctx: CanvasRenderingContext2D, scene: WrapScene, t: number, previous: WrapScene = scene, sweep = 1): void {
  const cols = SHARE_W / CELL;
  const rows = SHARE_H / CELL;
  if (!small || !smallImg) {
    small = document.createElement("canvas");
    small.width = cols;
    small.height = rows;
    smallImg = small.getContext("2d")!.createImageData(cols, rows);
  }
  const data = smallImg.data;
  const pointer: [number, number] = [0.84 - 0.08 * Math.sin(t * 0.3), 0.12 + 0.05 * Math.cos(t * 0.23)];
  const now = bytesOf(scene.tones);
  const before = bytesOf(previous.tones);
  for (let y = 0; y < rows; y++) {
    const v = (y + 0.5) / rows;
    const reach = Math.max(0, Math.min(1, sweep * 1.6 - (1 - v) * 0.6));
    for (let x = 0; x < cols; x++) {
      const th = bayerAt(x, y);
      const here = reach > th;
      const light = sceneLight(here ? scene : previous, (x + 0.5) / cols, v, t, SHARE_W / SHARE_H, pointer);
      const c = (here ? now : before)[toneAt(light, th)];
      const o = (y * cols + x) * 4;
      data[o] = c[0];
      data[o + 1] = c[1];
      data[o + 2] = c[2];
      data[o + 3] = 255;
    }
  }
  small.getContext("2d")!.putImageData(smallImg, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, SHARE_W, SHARE_H);
  ctx.imageSmoothingEnabled = true;
  // Darker at the top and bottom, so the logo, title and link read over any light.
  const shade = ctx.createLinearGradient(0, 0, 0, SHARE_H);
  shade.addColorStop(0, "rgba(0,0,0,0.72)");
  shade.addColorStop(0.13, "rgba(0,0,0,0.5)");
  shade.addColorStop(0.2, "rgba(0,0,0,0)");
  shade.addColorStop(0.84, "rgba(0,0,0,0)");
  shade.addColorStop(0.9, "rgba(0,0,0,0.55)");
  shade.addColorStop(1, "rgba(0,0,0,0.75)");
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, SHARE_W, SHARE_H);
}

/** The person's emblem (the same shapes as the story's), `size` across, centred on cx, cy. `grow`
 * 0..1 opens the petals one after another; `turn` turns the beads. */
export function drawEmblem(
  ctx: CanvasRenderingContext2D,
  o: { hours: readonly number[]; months: readonly number[]; seed: number; scene: Pick<WrapScene, "accent" | "hot" | "world">; cx: number; cy: number; size: number; grow?: number; turn?: number; text?: string; sub?: string; ui: string },
): void {
  const e = emblem(o.hours, o.months, o.seed);
  const k = o.size / 240;
  const grow = o.grow ?? 1;
  ctx.save();
  ctx.translate(o.cx, o.cy);
  ctx.scale(k, k);
  ctx.beginPath();
  ctx.arc(0, 0, e.outer, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.fill();
  ctx.save();
  ctx.rotate(o.turn ?? 0);
  for (const b of e.beads) {
    ctx.beginPath();
    ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
    ctx.fillStyle = b.on ? "#f6ece6" : "rgba(255,255,255,0.25)";
    ctx.fill();
  }
  ctx.restore();
  e.petals.forEach((p, i) => {
    const open = Math.max(0, Math.min(1, grow * 2.2 - (i / 24) * 1.2));
    if (open <= 0) return;
    const path = new Path2D(p.d);
    ctx.save();
    ctx.scale(open, open);
    ctx.fillStyle = o.scene.hot;
    if (p.peak) {
      ctx.shadowColor = o.scene.accent;
      ctx.shadowBlur = 14;
    }
    ctx.fill(path);
    ctx.shadowBlur = 0;
    ctx.globalAlpha *= p.peak ? 1 : 0.22 + p.height * 0.58;
    ctx.fillStyle = o.scene.accent;
    ctx.fill(path);
    ctx.restore();
  });
  ctx.beginPath();
  ctx.arc(0, 0, e.inner - 3, 0, Math.PI * 2);
  ctx.fillStyle = o.scene.world === "ember" ? "#140707" : "#120f26";
  ctx.fill();
  ctx.strokeStyle = o.scene.accent;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  if (o.text) {
    ctx.textAlign = "center";
    ctx.fillStyle = "#f6ece6";
    ctx.font = `800 ${o.sub ? 17 : 38}px ${o.ui}`;
    ctx.fillText(o.text, 0, o.sub ? 4 : 13);
    if (o.sub) {
      ctx.font = `600 9px ${o.ui}`;
      ctx.fillText(o.sub, 0, 17);
    }
  }
  ctx.restore();
}

/** Marquee bulbs round the edge; `phase` steps the chase (the video moves it, the picture doesn't). */
export function bulbs(ctx: CanvasRenderingContext2D, world: WrapWorld, phase = 0): void {
  const glow = world === "ember" ? "#fcf475" : "#bbedfe";
  const inset = 36;
  const gap = 60;
  const at: [number, number][] = [];
  for (let x = inset; x <= SHARE_W - inset; x += gap) at.push([x, inset]);
  for (let y = inset + gap; y < SHARE_H - inset; y += gap) at.push([SHARE_W - inset, y]);
  for (let x = SHARE_W - inset; x >= inset; x -= gap) at.push([x, SHARE_H - inset]);
  for (let y = SHARE_H - inset - gap; y > inset; y -= gap) at.push([inset, y]);
  at.forEach(([x, y], i) => {
    const on = (i + phase) % 3 !== 0;
    ctx.beginPath();
    ctx.arc(x, y, on ? 9 : 7, 0, Math.PI * 2);
    ctx.fillStyle = on ? glow : "rgba(255,255,255,0.18)";
    ctx.shadowColor = on ? glow : "transparent";
    ctx.shadowBlur = on ? 24 : 0;
    ctx.fill();
  });
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";
}

const YEAR_RE = /^(19|20)\d{2}$/;
const YEAR_ACCENT: Record<WrapWorld, string> = { ember: "#fcf475", sky: "#53c8ea" };

function setStretch(ctx: CanvasRenderingContext2D, stretch: CanvasFontStretch): void {
  // Canvas font stretch (Chrome, Edge, Safari 17+); elsewhere the digits are simply narrower.
  try {
    ctx.fontStretch = stretch;
  } catch {
    /* not supported */
  }
}

/** Archivo's width axis as the nearest canvas keyword. */
function stretchWord(percent: number): CanvasFontStretch {
  if (percent <= 66) return "extra-condensed";
  if (percent <= 82) return "condensed";
  if (percent <= 106) return "normal";
  if (percent <= 118) return "semi-expanded";
  return "expanded";
}

function setYearFace(ctx: CanvasRenderingContext2D, face: YearFace, size: number, ui: string): void {
  setStretch(ctx, face.family === "ui" ? stretchWord(face.stretch) : "normal");
  ctx.font = yearFont(face, size, ui);
}

/** The year (owner, 2026-11-29), the same as YearMark: minimal, one accent colour. `t` is seconds
 * since its card arrived: for YEAR_FLASH_MS it flicks through typefaces, faster and faster, then
 * lands in Archivo; with no `t` (a still picture) it is landed. Draws with its left edge at x on
 * the baseline y; returns the landed width, so the words around it never move. */
export function drawYear(ctx: CanvasRenderingContext2D, year: string, x: number, y: number, size: number, world: WrapWorld, ui: string, t?: number): number {
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  setYearFace(ctx, YEAR_LANDED, size, ui);
  const w = ctx.measureText(year).width;
  const face = t === undefined ? YEAR_LANDED : yearFaceAt(t * 1000);
  if (face !== YEAR_LANDED) setYearFace(ctx, face, size, ui);
  ctx.fillStyle = face === YEAR_LANDED ? YEAR_ACCENT[world] : "#f6ece6";
  ctx.fillText(year, x, y);
  ctx.restore();
  return w;
}

export type MixedStyle = { display: string; ui: string; world: WrapWorld; ink: string; shadow?: string; t?: number; lineGap?: number };

function isYear(w: string): boolean {
  return YEAR_RE.test(w);
}

/** Display words in Sikat, numbers in Archivo and a year as the lit mark, wrapped to `maxW`.
 * Returns the baseline of the last line. With `shadow` set, words get the misregistered print
 * shadow (brand print detail). */
export function drawMixed(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, size: number, o: MixedStyle): number {
  const space = size * 0.28;
  // The year stands on its own line, a little larger than the words (owner, 2026-11-29).
  const yearSize = size * 1.45;
  const words = text.split(/\s+/).filter(Boolean);
  const font = (w: string) => (/\d/.test(w) ? `800 ${size * 0.92}px ${o.ui}` : `400 ${size}px ${o.display}`);
  const measure = (w: string): number => {
    if (isYear(w)) {
      ctx.save();
      setYearFace(ctx, YEAR_LANDED, yearSize, o.ui);
      const m = ctx.measureText(w).width;
      ctx.restore();
      return m;
    }
    ctx.font = font(w);
    return ctx.measureText(w).width;
  };
  const lines: string[][] = [[]];
  let width = 0;
  for (const w of words) {
    const mw = measure(w);
    const line = lines[lines.length - 1];
    if (isYear(w)) {
      if (line.length) lines.push([w]);
      else line.push(w);
      lines.push([]);
      width = 0;
      continue;
    }
    if (line.length && width + space + mw > maxW) {
      lines.push([w]);
      width = mw;
    } else {
      width += (line.length ? space : 0) + mw;
      line.push(w);
    }
  }
  let base = y;
  const kept = lines.filter((l) => l.length);
  kept.forEach((line, li) => {
    const yearLine = line.length === 1 && isYear(line[0]);
    const prevYear = li > 0 && kept[li - 1].length === 1 && isYear(kept[li - 1][0]);
    if (li > 0) base += yearLine ? yearSize * 0.98 : prevYear ? size * 1.25 : size * (o.lineGap ?? 1.08);
    else if (yearLine) base += yearSize * 0.4;
    let cx = x;
    for (const w of line) {
      if (isYear(w)) {
        cx += drawYear(ctx, w, cx, base, yearSize, o.world, o.ui, o.t) + space;
        continue;
      }
      ctx.font = font(w);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      if (o.shadow) {
        ctx.fillStyle = o.shadow;
        ctx.fillText(w, cx + 3, base + 3);
      }
      ctx.fillStyle = o.ink;
      ctx.fillText(w, cx, base);
      cx += ctx.measureText(w).width + space;
    }
  });
  return base;
}

export function cutRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, cut: number): void {
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
}

export function glass(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, world: WrapWorld): void {
  ctx.save();
  // A lift under the card (offset down, so nothing shows at the cut corner).
  ctx.shadowColor = "rgba(0,0,0,0.55)";
  ctx.shadowBlur = 80;
  ctx.shadowOffsetY = 40;
  cutRect(ctx, x, y, w, h, 44);
  ctx.fillStyle = world === "ember" ? "rgba(20,7,7,0.8)" : "rgba(18,15,38,0.8)";
  ctx.fill();
  ctx.restore();
  // Liquid glass: a light from the top-left edge fading down, and a bright rim.
  ctx.save();
  cutRect(ctx, x, y, w, h, 44);
  ctx.clip();
  const sheen = ctx.createLinearGradient(x, y, x + w * 0.6, y + h * 0.5);
  sheen.addColorStop(0, "rgba(255,255,255,0.16)");
  sheen.addColorStop(0.45, "rgba(255,255,255,0.03)");
  sheen.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
  const rim = ctx.createLinearGradient(x, y, x + w, y + h);
  rim.addColorStop(0, "rgba(255,255,255,0.55)");
  rim.addColorStop(0.5, "rgba(255,255,255,0.12)");
  rim.addColorStop(1, "rgba(255,255,255,0.3)");
  cutRect(ctx, x + 1, y + 1, w - 2, h - 2, 44);
  ctx.strokeStyle = rim;
  ctx.lineWidth = 2;
  ctx.stroke();
}

export function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

export function wrapLines(ctx: CanvasRenderingContext2D, text: string, max: number, lines: number): string[] {
  const words = text.split(/\s+/);
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width <= max || !line) line = next;
    else {
      out.push(line);
      line = w;
    }
  }
  if (line) out.push(line);
  if (out.length > lines) {
    const kept = out.slice(0, lines);
    kept[lines - 1] = fit(ctx, `${kept[lines - 1]} ${out.slice(lines).join(" ")}`, max);
    return kept;
  }
  return out;
}

export function cover(ctx: CanvasRenderingContext2D, img: CanvasImageSource | undefined, x: number, y: number, s: number, label: string, world: WrapWorld, font: string): void {
  ctx.save();
  cutRect(ctx, x, y, s, s, Math.round(s * 0.09));
  ctx.clip();
  if (img) ctx.drawImage(img, x, y, s, s);
  else {
    ctx.fillStyle = world === "ember" ? "#831515" : "#4f4789";
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = "#f6ece6";
    ctx.font = `700 ${Math.round(s * 0.36)}px ${font}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label.slice(0, 2).toUpperCase(), x + s / 2, y + s / 2);
  }
  ctx.restore();
}

/** A glossy black record (owner, 2026-11-29): fine grooves with the quiet bands between songs, a
 * still light catching the grooves in two opposite wedges (the light stays put while the record
 * turns, as on a real turntable), the cover as its centre label and a spindle hole. Turns at
 * 33 1/3 rpm with `t` in seconds. */
export function vinylRecord(ctx: CanvasRenderingContext2D, label: CanvasImageSource | undefined, cx: number, cy: number, r: number, t: number, world: WrapWorld): void {
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,0.7)";
  ctx.shadowBlur = r * 0.14;
  ctx.shadowOffsetY = r * 0.05;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = "#0b0b0d";
  ctx.fill();
  ctx.restore();
  ctx.save();
  // Grooves: thin rings, a little lighter and darker in turn; the bands between songs are smooth.
  const gaps = [0.52, 0.67, 0.82];
  for (let rr = r * 0.36; rr < r * 0.97; rr += Math.max(1.5, r * 0.006)) {
    const share = rr / r;
    const inGap = gaps.some((g) => Math.abs(share - g) < 0.012);
    ctx.beginPath();
    ctx.arc(cx, cy, rr, 0, Math.PI * 2);
    ctx.strokeStyle = inGap ? "rgba(40,40,46,0.9)" : Math.round(rr) % 2 ? "rgba(30,30,36,0.9)" : "rgba(12,12,15,0.9)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  // The light on the grooves, still while the record turns.
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.97, 0, Math.PI * 2);
  ctx.arc(cx, cy, r * 0.36, 0, Math.PI * 2, true);
  ctx.clip("evenodd");
  const tint = world === "ember" ? "255,214,190" : "200,230,255";
  const light = ctx.createConicGradient(-Math.PI / 3, cx, cy);
  light.addColorStop(0, `rgba(${tint},0)`);
  light.addColorStop(0.06, `rgba(${tint},0.34)`);
  light.addColorStop(0.12, `rgba(${tint},0)`);
  light.addColorStop(0.5, `rgba(${tint},0)`);
  light.addColorStop(0.56, `rgba(${tint},0.24)`);
  light.addColorStop(0.62, `rgba(${tint},0)`);
  light.addColorStop(1, `rgba(${tint},0)`);
  ctx.fillStyle = light;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.restore();
  // The rim.
  ctx.beginPath();
  ctx.arc(cx, cy, r - 1.5, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255,255,255,0.16)";
  ctx.lineWidth = 2;
  ctx.stroke();
  // The label turns with the record.
  const lr = r * 0.33;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(((t * 100) / 3 / 60) * Math.PI * 2);
  ctx.beginPath();
  ctx.arc(0, 0, lr, 0, Math.PI * 2);
  ctx.clip();
  if (label) ctx.drawImage(label, -lr, -lr, lr * 2, lr * 2);
  else {
    ctx.fillStyle = world === "ember" ? "#b21f24" : "#4f4789";
    ctx.fillRect(-lr, -lr, lr * 2, lr * 2);
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, lr, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(0,0,0,0.5)";
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.025, 0, Math.PI * 2);
  ctx.fillStyle = "#050506";
  ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

/** The sleeve's gloss over a cover drawn at x, y, size s: a soft light across the top corner, a
 * faint ring worn by the record inside. */
export function sleeveGloss(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.save();
  cutRect(ctx, x, y, s, s, Math.round(s * 0.09));
  ctx.clip();
  const gloss = ctx.createLinearGradient(x, y, x + s, y + s);
  gloss.addColorStop(0, "rgba(255,255,255,0.32)");
  gloss.addColorStop(0.28, "rgba(255,255,255,0.06)");
  gloss.addColorStop(0.5, "rgba(255,255,255,0)");
  gloss.addColorStop(1, "rgba(0,0,0,0.18)");
  ctx.fillStyle = gloss;
  ctx.fillRect(x, y, s, s);
  ctx.beginPath();
  ctx.arc(x + s / 2, y + s / 2, s * 0.43, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  ctx.lineWidth = s * 0.02;
  ctx.stroke();
  ctx.restore();
}

/** Draws the whole picture over the person's own light (one world only). */
export function drawWrapShare(ctx: CanvasRenderingContext2D, wrap: MyWrap, design: ShareDesign, scene: WrapScene, a: ShareAssets, host: string | null): void {
  const s = wrap.stats;
  const world = scene.world;
  const { display, ui } = a.fonts;
  const ink = "#f6ece6";
  const muted = world === "ember" ? "#e9c9bd" : "#c9c4ec";
  const accent = scene.accent;
  backdrop(ctx, scene, design === "act" ? 3.4 : design === "songs" ? 2.1 : 5.3);
  bulbs(ctx, world);

  const logo = a.logos[world];
  if (logo) ctx.drawImage(logo, 90, 78, 144, 120);

  const cx = 90;
  const cy = 260;
  const cw = SHARE_W - 180;
  const ch = SHARE_H - 260 - 250;
  glass(ctx, cx, cy, cw, ch, world);

  const pad = 70;
  let y = cy + 120;
  ctx.textAlign = "left";
  ctx.fillStyle = accent;
  ctx.font = `700 32px ${ui}`;
  ctx.fillText(design === "act" ? "MY ACT" : design === "songs" ? "MY TOP SONGS" : "MY YEAR IN MUSIC", cx + pad, y);
  y += 30;
  // "Samiul's 2026 Corner Room Wrap": the person's own name, the year as the lit mark.
  const title = shareTitle(wrap.person.first_name, wrap.season.year, wrap.season.sharing.show_name);
  y = drawMixed(ctx, title, cx + pad, y + 96, cw - pad * 2, 72, {
    display,
    ui,
    world,
    ink,
    shadow: world === "ember" ? "#b21f24" : "#4f4789",
  });
  y += 56;

  if (design === "act") {
    // The emblem, the act and why, then the top song and act in one line each.
    const mid = cx + cw / 2;
    drawEmblem(ctx, {
      hours: s.hours,
      months: s.months.map((m) => m.listens),
      seed: wrap.style?.seed ?? seedOf(wrap.season.id),
      scene,
      cx: mid,
      cy: y + 270,
      size: 560,
      text: emblemLetter(wrap.person.first_name),
      ui,
    });
    ctx.textAlign = "center";
    const name = wrap.style ? actName(wrap.style) : s.day_part ? DAY_PART_WORDS[s.day_part].name : "";
    const line = wrap.style ? RIDE_WORDS[wrap.style.ride].line : s.day_part ? DAY_PART_WORDS[s.day_part].line : "";
    let ny = y + 660;
    ctx.font = `400 92px ${display}`;
    for (const part of wrapLines(ctx, name, cw - pad * 2, 2)) {
      ctx.fillStyle = scene.hot;
      ctx.fillText(part, mid + 4, ny + 4);
      ctx.fillStyle = accent;
      ctx.fillText(part, mid, ny);
      ny += 92;
    }
    ctx.fillStyle = ink;
    ctx.font = `700 40px ${ui}`;
    for (const part of wrapLines(ctx, line, cw - pad * 2, 2)) {
      ctx.fillText(part, mid, ny);
      ny += 50;
    }
    if (wrap.style) {
      ctx.fillStyle = muted;
      ctx.font = `500 34px ${ui}`;
      for (const part of wrapLines(ctx, actReason(wrap.style, s), cw - pad * 2, 2)) {
        ctx.fillText(part, mid, ny + 10);
        ny += 44;
      }
    }
    ctx.textAlign = "left";
  } else if (design === "songs") {
    const rows = s.top_songs.slice(0, 5);
    const size = 128;
    for (const [i, song] of rows.entries()) {
      const top = y + i * (size + 40);
      ctx.fillStyle = accent;
      ctx.font = `800 64px ${ui}`;
      ctx.textAlign = "left";
      ctx.fillText(String(i + 1), cx + pad, top + size / 2 + 22);
      cover(ctx, a.covers.get(song.track_id), cx + pad + 70, top, size, song.title ?? "?", world, ui);
      const tx = cx + pad + 70 + size + 34;
      const tw = cx + cw - pad - tx;
      ctx.fillStyle = ink;
      ctx.font = `700 46px ${ui}`;
      ctx.fillText(fit(ctx, song.title ?? "Not available", tw), tx, top + 58);
      ctx.fillStyle = muted;
      ctx.font = `500 34px ${ui}`;
      ctx.fillText(fit(ctx, song.act ?? "", tw), tx, top + 104);
    }
    if (!rows.length) {
      ctx.fillStyle = muted;
      ctx.font = `500 40px ${ui}`;
      ctx.fillText("No songs heard yet", cx + pad, y + 60);
    }
  } else {
    ctx.fillStyle = ink;
    ctx.font = `800 200px ${ui}`;
    ctx.fillText(formatCount(s.minutes), cx + pad, y + 170);
    ctx.fillStyle = muted;
    ctx.font = `600 44px ${ui}`;
    ctx.fillText("minutes of music", cx + pad, y + 236);
    const tiles: [string, string][] = [
      [formatCount(s.songs), s.songs === 1 ? "song" : "songs"],
      [formatCount(s.acts), s.acts === 1 ? "act" : "acts"],
    ];
    if (s.day_part) tiles.push([DAY_PART_WORDS[s.day_part].name, "listener"]);
    const tw = (cw - pad * 2 - 30 * (tiles.length - 1)) / tiles.length;
    tiles.forEach(([v, l], i) => {
      const tx = cx + pad + i * (tw + 30);
      const ty = y + 300;
      // A sunken well.
      ctx.fillStyle = "rgba(0,0,0,0.28)";
      ctx.fillRect(tx, ty, tw, 170);
      ctx.strokeStyle = "rgba(255,255,255,0.12)";
      ctx.lineWidth = 2;
      ctx.strokeRect(tx + 1, ty + 1, tw - 2, 168);
      ctx.fillStyle = ink;
      ctx.font = `800 ${v.length > 8 ? 40 : 64}px ${ui}`;
      ctx.fillText(fit(ctx, v, tw - 40), tx + 22, ty + 90);
      ctx.fillStyle = muted;
      ctx.font = `600 30px ${ui}`;
      ctx.fillText(l, tx + 22, ty + 140);
    });
    const top = s.top_songs[0];
    if (top) {
      const size = 300;
      const ty = y + 540;
      cover(ctx, a.covers.get(top.track_id), cx + pad, ty, size, top.title ?? "?", world, ui);
      const tx = cx + pad + size + 40;
      const tww = cx + cw - pad - tx;
      ctx.fillStyle = accent;
      ctx.font = `700 30px ${ui}`;
      ctx.fillText("SONG OF THE YEAR", tx, ty + 60);
      ctx.fillStyle = ink;
      ctx.font = `700 50px ${ui}`;
      wrapLines(ctx, top.title ?? "Not available", tww, 2).forEach((line, i) => ctx.fillText(line, tx, ty + 130 + i * 58));
      ctx.fillStyle = muted;
      ctx.font = `500 36px ${ui}`;
      ctx.fillText(fit(ctx, top.act ?? "", tww), tx, ty + 270);
    }
  }

  if (wrap.season.sharing.show_link && host) {
    ctx.textAlign = "center";
    ctx.fillStyle = ink;
    ctx.font = `700 38px ${ui}`;
    ctx.fillText(`${host}/wrap`, SHARE_W / 2, SHARE_H - 150);
    ctx.fillStyle = muted;
    ctx.font = `500 28px ${ui}`;
    ctx.fillText("Get your own Corner Room Wrap", SHARE_W / 2, SHARE_H - 104);
  }
}

/** The covers the picture needs, as pixels the canvas may export. */
export async function loadShareCovers(trackIds: string[], url: (id: string) => string | null): Promise<Map<string, CanvasImageSource>> {
  const out = new Map<string, CanvasImageSource>();
  await Promise.all(
    trackIds.map(async (id) => {
      const src = url(id);
      if (!src) return;
      try {
        const res = await fetch(src);
        if (res.ok) out.set(id, await createImageBitmap(await res.blob()));
      } catch {
        /* the letter tile stands in */
      }
    }),
  );
  return out;
}
