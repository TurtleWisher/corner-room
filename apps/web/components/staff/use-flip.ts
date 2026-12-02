"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * Rows glide to their new place when a list re-sorts or filters (FLIP: First, Last, Invert,
 * Play), and newcomers fade up (owner, 2026-11-29: "smooth transition and animation"). Children
 * that should move carry `data-flip="<stable key>"`. Transform and opacity only; nothing moves
 * under reduced motion. `signal` changes whenever the order may have changed.
 */
export function useFlip<T extends HTMLElement>(signal: unknown) {
  const ref = useRef<T>(null);
  const last = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) return;
    const still = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rows = Array.from(root.querySelectorAll<HTMLElement>("[data-flip]"));
    // Stop any glide still running, so each row is measured where it really sits.
    for (const row of rows) row.getAnimations?.().forEach((a) => a.cancel());
    // Measured from the list's own top, so scrolling the page between renders moves nothing.
    const top = root.getBoundingClientRect().top;
    const next = new Map<string, number>();
    for (const row of rows) next.set(row.dataset.flip ?? "", row.getBoundingClientRect().top - top);
    if (!still && last.current.size) {
      for (const row of rows) {
        const key = row.dataset.flip ?? "";
        const before = last.current.get(key);
        const now = next.get(key) ?? 0;
        if (before === undefined) {
          row.animate?.([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], {
            duration: 320,
            easing: "cubic-bezier(0.2, 0.7, 0.2, 1)",
          });
        } else if (Math.abs(before - now) > 1) {
          row.animate?.([{ transform: `translateY(${before - now}px)` }, { transform: "none" }], {
            duration: 420,
            easing: "cubic-bezier(0.2, 0.7, 0.2, 1)",
          });
        }
      }
    }
    last.current = next;
  }, [signal]);

  return ref;
}
