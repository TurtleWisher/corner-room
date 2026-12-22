"use client";

/* Corner Room's own Wrap as a story (owner, 2026-11-29, D-WRAP-02), in the shared story frame. Open
 * to everyone, signed in or not. Sharing is the link itself: the phone share sheet, or a copy. */

import { Copy, Share2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { CrWrapCardView } from "@/components/wrap/corner-room-cards";
import { StoryFrame } from "@/components/wrap/story-frame";
import { countCrWrap, type CrWrap } from "@/features/wraps/api";
import { crHeadline } from "@/lib/corner-room-wrap-view";
import { sceneFor, seedOf } from "@/lib/wrap-style-view";

export function CornerRoomStory({ wrap, closeHref }: { wrap: CrWrap; closeHref: string }) {
  const [note, setNote] = useState<string | null>(null);
  const counted = useRef(false);
  const preview = !!wrap.preview;
  const seed = seedOf(wrap.id);
  // A new light for every card, like walking past every ride, bent by everyone's hours.
  const sceneAt = useCallback((i: number) => sceneFor(i, { look: wrap.look, hours: wrap.stats.hours, seed }), [wrap.look, wrap.stats.hours, seed]);

  useEffect(() => {
    if (!preview && !counted.current) {
      counted.current = true;
      void countCrWrap(wrap.id, "OPENED");
    }
  }, [preview, wrap.id]);

  const onFinished = useCallback(() => void countCrWrap(wrap.id, "FINISHED"), [wrap.id]);

  const share = async () => {
    const url = `${window.location.origin}/wrap/corner-room`;
    const title = `${wrap.name}`;
    try {
      if (typeof navigator.share === "function") await navigator.share({ title, text: title, url });
      else {
        await navigator.clipboard.writeText(url);
        setNote("Link copied.");
      }
      if (!preview) void countCrWrap(wrap.id, "SHARED_LINK");
    } catch (err) {
      if (!(err instanceof DOMException && err.name === "AbortError")) setNote(`Copy this link: ${url}`);
    }
  };

  return (
    <StoryFrame
      name={wrap.name}
      sceneAt={sceneAt}
      seed={seed}
      cardKey={(i) => wrap.cards[i]?.key ?? null}
      dither={wrap.dither}
      slideSeconds={wrap.slide_seconds}
      count={wrap.cards.length}
      preview={preview}
      closeHref={closeHref}
      onFinished={onFinished}
      shareLabel="Share Corner Room Wrap"
      onShare={() => void share()}
      heading={(i) => crHeadline(wrap.cards[i].key, wrap.cards[i].title, wrap)}
      renderCard={(i) => <CrWrapCardView key={`${i}-${wrap.cards[i].key}`} card={wrap.cards[i]} wrap={wrap} />}
      cta={(i) =>
        wrap.cards[i]?.key === "SUMMARY" ? (
          <div className="wr-cta">
            <button type="button" className="wr-pill wr-pill-big" onClick={() => void share()}>
              <Share2 aria-hidden className="size-5" /> Share it
            </button>
            {note ? (
              <p className="wr-share-note" role="status">
                <Copy aria-hidden className="mr-1 inline size-4" />
                {note}
              </p>
            ) : null}
          </div>
        ) : null
      }
    />
  );
}
