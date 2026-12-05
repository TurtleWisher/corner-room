"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";

import { railTarget, shouldAdvance } from "@/lib/release-rail-view";

/**
 * The New releases rail (owner, 2026-12-06): a row that moves on by itself one release at a time,
 * swipes like any scrolling row, and has a liquid glass arrow on each edge that wraps round. The
 * browser's own scrolling with snap points does the moving, so touch, trackpads and keyboards keep
 * working. It holds still while pointed at, touched, focused, out of the window, in a background
 * tab or under reduced motion (`shouldAdvance` in lib/release-rail-view.ts). Children are `<li>`s.
 */
export function ReleaseRail({ label, children }: { label: string; children: ReactNode }) {
  const trackId = useId();
  const trackRef = useRef<HTMLUListElement>(null);
  const [fits, setFits] = useState(true);
  const hold = useRef({ pointer: false, focus: false, away: false, reduced: false, fits: true });
  const lastMove = useRef(0);

  const go = useCallback((dir: 1 | -1) => {
    const el = trackRef.current;
    const first = el?.firstElementChild as HTMLElement | null | undefined;
    if (!el || !first) return;
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
    const step = first.getBoundingClientRect().width + gap;
    const left = railTarget(el.scrollLeft, el.scrollWidth - el.clientWidth, step, dir);
    el.scrollTo({ left, behavior: hold.current.reduced ? "auto" : "smooth" });
    lastMove.current = Date.now();
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    lastMove.current = Date.now();

    const measure = () => {
      const now = el.scrollWidth - el.clientWidth <= 2;
      hold.current.fits = now;
      setFits(now);
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(el);

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onMotion = () => {
      hold.current.reduced = motion.matches;
    };
    onMotion();
    motion.addEventListener("change", onMotion);

    let inView = true;
    const onAway = () => {
      hold.current.away = !inView || document.hidden;
    };
    const seen = new IntersectionObserver(([entry]) => {
      inView = entry?.isIntersecting ?? true;
      onAway();
    });
    seen.observe(el);
    document.addEventListener("visibilitychange", onAway);

    const tick = window.setInterval(() => {
      if (shouldAdvance(Date.now(), lastMove.current, hold.current)) go(1);
    }, 250);

    return () => {
      window.clearInterval(tick);
      resize.disconnect();
      seen.disconnect();
      motion.removeEventListener("change", onMotion);
      document.removeEventListener("visibilitychange", onAway);
    };
  }, [go]);

  // A swipe, a trackpad or the rail's own glide all count as moving, so the rest starts over.
  const onScroll = () => {
    lastMove.current = Date.now();
  };

  return (
    <div
      className="home-rail"
      data-fits={fits || undefined}
      onPointerEnter={() => (hold.current.pointer = true)}
      onPointerLeave={() => {
        hold.current.pointer = false;
        lastMove.current = Date.now();
      }}
      // Only keyboard focus holds it: a mouse press on an arrow leaves focus there, and the rail
      // should carry on once the pointer leaves.
      onFocus={(e) => (hold.current.focus = e.target.matches(":focus-visible"))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) hold.current.focus = false;
      }}
    >
      <ul id={trackId} ref={trackRef} aria-label={label} data-k className="home-rail-track home-tiles home-stagger" onScroll={onScroll}>
        {children}
      </ul>
      {fits ? null : (
        <>
          <button type="button" className="home-rail-arrow" data-side="prev" aria-controls={trackId} aria-label="Previous releases" onClick={() => go(-1)}>
            <ChevronLeft aria-hidden="true" strokeWidth={1.5} />
          </button>
          <button type="button" className="home-rail-arrow" data-side="next" aria-controls={trackId} aria-label="Next releases" onClick={() => go(1)}>
            <ChevronRight aria-hidden="true" strokeWidth={1.5} />
          </button>
        </>
      )}
    </div>
  );
}
