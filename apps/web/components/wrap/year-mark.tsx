"use client";

/* The Wrap's year (owner, 2026-11-29, replacing the lit fairground sign): minimal. When its card
 * arrives the year flicks through typefaces at lightning speed, each change quicker than the last,
 * then lands still in Archivo in the world's one accent colour. Pointing at it flashes it again.
 * The timing is `yearFaceAt` in lib/wrap-view.ts (the video draws the same faces). A hidden copy in
 * the landed face holds the space, so nothing around it moves while the faces change. Still under
 * reduced motion. */

import { useCallback, useEffect, useRef } from "react";

import { YEAR_FLASH_MS, YEAR_LANDED, yearFamily, yearFaceAt, type YearFace } from "@/lib/wrap-view";

export const YEAR_PATTERN = /^(19|20)\d{2}$/;

const UI = "var(--font-ui)";

function apply(el: HTMLElement, face: YearFace): void {
  el.style.fontFamily = yearFamily(face.family, UI);
  el.style.fontWeight = String(face.weight);
  el.style.fontStretch = `${face.stretch}%`;
  el.style.fontStyle = face.italic ? "italic" : "normal";
  el.dataset.landed = face === YEAR_LANDED ? "true" : "false";
}

export function YearMark({ year }: { year: string }) {
  const live = useRef<HTMLSpanElement>(null);
  const raf = useRef(0);
  const land = useRef(0);

  const flash = useCallback(() => {
    const el = live.current;
    if (!el || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    cancelAnimationFrame(raf.current);
    window.clearTimeout(land.current);
    // Frames stop in a hidden tab: the year still lands.
    land.current = window.setTimeout(() => {
      cancelAnimationFrame(raf.current);
      apply(el, YEAR_LANDED);
    }, YEAR_FLASH_MS + 40);
    const start = performance.now();
    let shown: YearFace | null = null;
    const tick = (now: number) => {
      const face = yearFaceAt(now - start);
      if (face !== shown) {
        apply(el, face);
        shown = face;
      }
      if (now - start < YEAR_FLASH_MS) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    if (live.current) apply(live.current, YEAR_LANDED);
    flash();
    return () => {
      cancelAnimationFrame(raf.current);
      window.clearTimeout(land.current);
    };
  }, [flash]);

  return (
    <span className="wr-year" onPointerEnter={flash}>
      <span className="wr-year-hold" aria-hidden>
        {year}
      </span>
      <span ref={live} className="wr-year-live" aria-hidden>
        {year}
      </span>
      <span className="sr-only">{year}</span>
    </span>
  );
}
