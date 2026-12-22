"use client";

/* The listener's Wrap as a story (owner, 2026-11-28, D-WRAP-01), in the shared story frame. The top
 * songs play through the site's one player, so the music carries on after the Wrap. Its light,
 * colours and emblem are the listener's own (2026-12-19, D-WRAP-03). */

import { Play, Share2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";

import { useOptionalPlayer } from "@/components/music/player";
import { StoryFrame } from "@/components/wrap/story-frame";
import { WrapCardView, Words } from "@/components/wrap/wrap-cards";
import { WrapShare } from "@/components/wrap/wrap-share";
import { countWrap, type MyWrap, type WrapCard } from "@/features/wraps/api";
import { sceneFor, seedOf } from "@/lib/wrap-style-view";
import { headlineFor, type FillContext } from "@/lib/wrap-view";

export function WrapStory({ wrap, closeHref = "/wrap" }: { wrap: MyWrap; closeHref?: string }) {
  const cards: WrapCard[] = useMemo(() => (wrap.enough ? wrap.cards : []), [wrap]);
  const [sharing, setSharing] = useState(false);
  const player = useOptionalPlayer();
  const ctx: FillContext = { firstName: wrap.person.first_name, name: wrap.person.name, year: wrap.season.year, stats: wrap.stats };
  const songs = wrap.stats.top_songs;
  const seed = wrap.style?.seed ?? seedOf(wrap.season.id);
  const sceneAt = useCallback(
    (i: number) => sceneFor(i, { look: wrap.season.look, hours: wrap.stats.hours ?? [], style: wrap.style, seed }),
    [wrap.season.look, wrap.stats.hours, wrap.style, seed],
  );
  const canShare = wrap.season.sharing.on && wrap.enough;

  const playFrom = (from: number) => {
    if (!player || !songs.length) return;
    const queue = songs.map((s) => ({ id: s.track_id, title: s.title ?? "Song", artist: s.act }));
    void player.play(queue[from] ?? queue[0], { queue, source: wrap.season.name });
    if (!wrap.preview) void countWrap(wrap.season.id, "PLAYED");
  };
  const onFinished = useCallback(() => void countWrap(wrap.season.id, "FINISHED"), [wrap.season.id]);

  return (
    <StoryFrame
      name={wrap.season.name}
      sceneAt={sceneAt}
      seed={seed}
      cardKey={(i) => cards[i]?.key ?? null}
      dither={wrap.season.dither}
      slideSeconds={wrap.season.slide_seconds}
      count={cards.length}
      preview={wrap.preview}
      closeHref={closeHref}
      hold={sharing}
      onFinished={onFinished}
      shareLabel="Share your Wrap"
      onShare={canShare ? () => setSharing(true) : undefined}
      heading={(i) => headlineFor(cards[i].key, cards[i].title, ctx)}
      renderCard={(i) => <WrapCardView key={`${i}-${cards[i].key}`} card={cards[i]} wrap={wrap} ctx={ctx} onPlay={playFrom} />}
      cta={(i) =>
        cards[i]?.key === "SUMMARY" && wrap.season.sharing.on ? (
          <div className="wr-cta">
            <button type="button" className="wr-pill wr-pill-big" onClick={() => setSharing(true)}>
              <Share2 aria-hidden className="size-5" /> Share my Wrap
            </button>
            {songs.length ? (
              <button type="button" className="wr-pill wr-pill-quiet" onClick={() => playFrom(0)}>
                <Play aria-hidden className="size-4" /> Play my top songs
              </button>
            ) : null}
          </div>
        ) : null
      }
      empty={
        <article className="wr-card cr-cut" data-card="EMPTY">
          <span className="wr-sheen" aria-hidden />
          <p className="wr-eyebrow">
            <span>{wrap.season.name}</span>
            <span className="wr-eyebrow-year">{wrap.season.year}</span>
          </p>
          <h2 className="wr-headline">
            <Words text="Your Wrap is still warming up" />
          </h2>
          <div className="wr-body wr-stack">
            <p className="wr-lede">
              A Wrap is made from the music you play on Corner Room
              {wrap.min_listens > 1 ? `: it needs at least ${wrap.min_listens} counted listens in this Wrap's time` : ""}. Play some songs and come back.
            </p>
            <Link href="/listen" className="wr-pill">
              <Play aria-hidden className="size-4" /> Start listening
            </Link>
          </div>
        </article>
      }
    >
      {sharing ? <WrapShare wrap={wrap} onClose={() => setSharing(false)} /> : null}
    </StoryFrame>
  );
}
