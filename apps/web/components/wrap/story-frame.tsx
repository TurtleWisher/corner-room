"use client";

/* The Wrap's story frame (owner, 2026-11-28, D-WRAP-01; shared with Corner Room's own Wrap,
 * 2026-11-29, D-WRAP-02): full screen, one glass card at a time over the dithered carnival light,
 * moving on by itself at staff's pace. Tap the left third to go back, anywhere else to go on; hold
 * to pause; arrow keys and Space work too. The clock lives in a ref and React renders only when the
 * card changes. Each kind of Wrap passes in its own cards and its own light (`sceneAt`): a
 * listener's is their own all the way through (owner, 2026-12-19, D-WRAP-03). Cards ride in a
 * different way each time, lean toward the mouse, and the big ones set off sparks. */

import { ChevronLeft, ChevronRight, Pause, Play, Share2, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Logo } from "@/components/brand/logo";
import { createWrapDither, type WrapDitherScene } from "@/components/wrap/wrap-dither";
import { Sparks } from "@/components/wrap/wrap-pieces";
import type { WrapDither } from "@/features/wraps/api";
import { entranceFor, sparksFor, type WrapScene } from "@/lib/wrap-style-view";
import { advance, progressBars, stepTo, tapStep, type StoryClock } from "@/lib/wrap-view";

const SPEED = { LIVELY: 1, CALM: 0.35, STILL: 0 } as const;
const HOLD_MS = 220;

export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** The card's own colours for everything drawn in CSS. */
export function sceneVars(scene: WrapScene): React.CSSProperties {
  return {
    "--wr-accent": scene.accent,
    "--wr-hot": scene.hot,
    "--wr-shadow": scene.shadow,
    "--wr-glow": `color-mix(in srgb, ${scene.accent} 55%, transparent)`,
  } as React.CSSProperties;
}

/** The backdrop canvas; the CSS light under it shows where WebGL can't draw. */
export function DitherBackdrop({ dither, light, sceneRef }: { dither: WrapDither; light: WrapScene; sceneRef: React.MutableRefObject<WrapDitherScene | null> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const reduced = useReducedMotion();
  const { cell, style, motion } = dither;
  const speed = reduced ? 0 : SPEED[motion];
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const scene = createWrapDither(el, light, { cell, style, speed });
    if (!scene) setFailed(true);
    sceneRef.current = scene;
    return () => {
      scene?.destroy();
      sceneRef.current = null;
    };
    // The light and options are passed on below without starting a new scene.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => sceneRef.current?.setScene(light), [light, sceneRef]);
  useEffect(() => sceneRef.current?.setOptions({ cell, style, speed }), [cell, style, speed, sceneRef]);

  return <canvas ref={canvas} className="wr-dither" aria-hidden data-failed={failed || undefined} />;
}

export type StoryFrameProps = {
  name: string;
  /** The light behind card `index`. Must be steady for the same index (it is remembered per card). */
  sceneAt: (index: number) => WrapScene;
  /** Turns the small details: how cards ride in and where sparks fly. */
  seed: number;
  /** What kind of card is at `index`; the big ones set off sparks. */
  cardKey: (index: number) => string | null;
  dither: WrapDither;
  slideSeconds: number;
  /** How many cards; 0 shows `empty`. */
  count: number;
  preview: boolean;
  closeHref: string;
  /** The card at `index`, already keyed so it remounts on change. */
  renderCard: (index: number) => React.ReactNode;
  heading: (index: number) => string;
  empty?: React.ReactNode;
  /** Shown under the card, e.g. share buttons on the last card. */
  cta?: (index: number) => React.ReactNode;
  shareLabel?: string;
  onShare?: () => void;
  /** Pauses the story (a dialog is open). */
  hold?: boolean;
  onFinished?: () => void;
  children?: React.ReactNode;
};

export function StoryFrame({
  name,
  sceneAt,
  seed,
  cardKey,
  dither,
  slideSeconds,
  count: cardCount,
  preview,
  closeHref,
  renderCard,
  heading,
  empty,
  cta,
  shareLabel = "Share",
  onShare,
  hold = false,
  onFinished,
  children,
}: StoryFrameProps) {
  const count = Math.max(1, cardCount);
  const slideMs = slideSeconds * 1000;
  const clockRef = useRef<StoryClock>({ index: 0, elapsedMs: 0 });
  const [index, setIndex] = useState(0);
  const barsRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState(false);
  const scene = useRef<WrapDitherScene | null>(null);
  const press = useRef<{ at: number; x: number } | null>(null);
  const finished = useRef(false);
  const light = useMemo(() => sceneAt(index), [sceneAt, index]);
  const world = light.world;
  const key = cardCount ? cardKey(index) : null;
  const sparks = key ? sparksFor(key) : null;
  const stage = useRef<HTMLDivElement>(null);
  const atEnd = index >= count - 1;
  const running = !paused && !held && !hold && cardCount > 0;

  const paint = useCallback(() => {
    const fills = barsRef.current?.querySelectorAll<HTMLElement>(".wr-bar-fill");
    if (!fills) return;
    progressBars(clockRef.current, slideMs, count).forEach((b, i) => {
      if (fills[i]) fills[i].style.transform = `scaleX(${b})`;
    });
  }, [slideMs, count]);

  // One clock: moves only while the story runs and the tab is visible.
  useEffect(() => {
    paint();
    if (!running) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = document.hidden ? 0 : now - last;
      last = now;
      const next = advance(clockRef.current, dt, slideMs, count);
      if (next.index !== clockRef.current.index) setIndex(next.index);
      clockRef.current = next;
      paint();
      if (next.index < count - 1 || next.elapsedMs < slideMs) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // `index` restarts the loop after it stopped on the last card and someone stepped back.
  }, [running, slideMs, count, paint, index]);

  useEffect(() => {
    if (atEnd && cardCount > 1 && !finished.current && !preview) {
      finished.current = true;
      onFinished?.();
    }
  }, [atEnd, cardCount, preview, onFinished]);

  const go = useCallback(
    (step: number) => {
      const next = stepTo(clockRef.current.index, step, count);
      clockRef.current = { index: next, elapsedMs: 0 };
      setIndex(next);
      paint();
    },
    [count, paint],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (hold || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
      else if (e.key === " " && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        setPaused((p) => !p);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, hold]);

  const interactive = (t: EventTarget | null) => t instanceof Element && !!t.closest("button, a, input, label, [role='dialog']");

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (interactive(e.target)) return;
    press.current = { at: performance.now(), x: e.clientX };
    setHeld(true);
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    setHeld(false);
    if (!p || interactive(e.target)) return;
    if (performance.now() - p.at < HOLD_MS) {
      const box = e.currentTarget.getBoundingClientRect();
      go(tapStep(p.x - box.left, box.width));
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    scene.current?.pointer(e.clientX / window.innerWidth, e.clientY / window.innerHeight);
    const box = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--mx", `${((e.clientX - box.left) / box.width) * 100}%`);
    e.currentTarget.style.setProperty("--my", `${((e.clientY - box.top) / box.height) * 100}%`);
    // The card leans toward a mouse; a finger never tilts it.
    if (e.pointerType === "mouse") {
      const lean = (v: number) => Math.max(-1, Math.min(1, v)).toFixed(3);
      e.currentTarget.style.setProperty("--lx", lean(((e.clientX - box.left) / box.width) * 2 - 1));
      e.currentTarget.style.setProperty("--ly", lean(((e.clientY - box.top) / box.height) * 2 - 1));
    }
  };

  const label = cardCount ? heading(index) : name;

  return (
    <div className="wr-root" data-world={world} data-enter={entranceFor(index, seed)} data-running={running || undefined} style={sceneVars(light)}>
      <DitherBackdrop dither={dither} light={light} sceneRef={scene} />
      <div className="wr-vignette" aria-hidden />
      <div
        ref={stage}
        className="wr-stage"
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={() => {
          press.current = null;
          setHeld(false);
        }}
        onPointerMove={onPointerMove}
        onPointerLeave={() => {
          stage.current?.style.setProperty("--lx", "0");
          stage.current?.style.setProperty("--ly", "0");
        }}
      >
        <div className="wr-marquee" aria-hidden>
          <span />
          <span />
          <span />
          <span />
        </div>
        {cardCount > 1 ? (
          <div className="wr-bars" aria-hidden ref={barsRef}>
            {Array.from({ length: cardCount }, (_, i) => (
              <span key={i} className="wr-bar">
                <span className="wr-bar-fill" />
              </span>
            ))}
          </div>
        ) : null}
        <header className="wr-top">
          <Link href="/" className="wr-logo" aria-label="Corner Room home">
            <Logo variant={world === "sky" ? "indigo" : "ember"} height={40} alt="" />
          </Link>
          <div className="wr-top-title">
            <span className="wr-top-name">{name}</span>
            {preview ? <span className="wr-badge">Preview</span> : null}
          </div>
          <div className="wr-top-actions">
            {cardCount > 1 ? (
              <button type="button" className="wr-icon" onClick={() => setPaused((p) => !p)} aria-label={paused ? "Play the story" : "Pause the story"} aria-pressed={paused}>
                {paused ? <Play aria-hidden className="size-4" /> : <Pause aria-hidden className="size-4" />}
              </button>
            ) : null}
            {onShare ? (
              <button type="button" className="wr-icon" onClick={onShare} aria-label={shareLabel}>
                <Share2 aria-hidden className="size-4" />
              </button>
            ) : null}
            <Link href={closeHref} className="wr-icon" aria-label="Close the Wrap">
              <X aria-hidden className="size-4" />
            </Link>
          </div>
        </header>

        <section className="wr-slot" aria-live="polite" aria-label={label}>
          {cardCount ? renderCard(index) : empty}
        </section>

        {cta ? cta(index) : null}

        {cardCount > 1 ? (
          <>
            <button type="button" className="wr-step wr-step-back" onClick={() => go(-1)} disabled={index === 0} aria-label="Previous card">
              <ChevronLeft aria-hidden className="size-6" />
            </button>
            <button type="button" className="wr-step wr-step-next" onClick={() => go(1)} disabled={atEnd} aria-label="Next card">
              <ChevronRight aria-hidden className="size-6" />
            </button>
          </>
        ) : null}
        <p className="sr-only">
          Card {index + 1} of {count}. Use the arrow keys to move and Space to pause.
        </p>
      </div>
      {sparks ? <Sparks key={`${index}-${key}`} kind={sparks} seed={seed + index} scene={light} /> : null}
      {children}
    </div>
  );
}
