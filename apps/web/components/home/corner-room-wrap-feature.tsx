"use client";

/* Corner Room Wrap on the home page (owner, 2026-11-29, D-WRAP-02): while an admin features
 * Corner Room's own Wrap, one glass ticket near the top of the page opens it. Hidden when none is
 * featured or it can't be loaded, so the page never shows an empty box. Numbers are the engine's
 * own; no money, no fan named. */

import { ArrowRight } from "lucide-react";
import Link from "next/link";

import { SongCover } from "@/components/wrap/wrap-cards";
import { YearMark } from "@/components/wrap/year-mark";
import { useAsync } from "@/components/use-async";
import { fetchFeaturedCrWrap } from "@/features/wraps/api";
import { formatCount } from "@/lib/format/count";

export function CornerRoomWrapFeature() {
  const state = useAsync(() => fetchFeaturedCrWrap(), []);
  if (state.status !== "ok" || !state.data) return null;
  const w = state.data;
  const s = w.stats;
  const top = s.top_songs[0];
  return (
    <section aria-labelledby="home-cr-wrap" className="crw-feature-wrap">
      <Link href="/wrap/corner-room" data-lean="6" className="crw-feature cr-cut cr-glass-card cr-focus">
        <span className="crw-feature-ticket" aria-hidden>
          <span>Admit everyone</span>
        </span>
        <span className="crw-feature-main">
          <span className="crw-feature-eyebrow">Corner Room Wrap</span>
          <h2 id="home-cr-wrap" className="crw-feature-title">
            <span>{w.name.replace(/\b(19|20)\d{2}\b/, "").trim() || "Corner Room Wrap"}</span>
            <YearMark year={String(w.year)} />
          </h2>
          <span className="crw-feature-numbers">
            <span>
              <b>{formatCount(s.minutes)}</b> minutes
            </span>
            <span>
              <b>{formatCount(s.listeners)}</b> listeners
            </span>
            <span>
              <b>{formatCount(s.songs)}</b> songs
            </span>
          </span>
        </span>
        {top ? (
          <span className="crw-feature-song">
            <SongCover song={top} size={160} className="wr-cover crw-feature-cover" />
            <span className="crw-feature-song-text">
              <span className="crw-feature-song-label">Song of the year</span>
              <span className="crw-feature-song-title">{top.title ?? "Not available"}</span>
              <span className="crw-feature-song-act">{top.act ?? ""}</span>
            </span>
          </span>
        ) : null}
        <span className="crw-feature-go">
          Open it <ArrowRight aria-hidden className="size-4" />
        </span>
      </Link>
    </section>
  );
}
