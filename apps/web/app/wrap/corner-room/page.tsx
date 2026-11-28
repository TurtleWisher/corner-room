"use client";

/* Corner Room's own Wrap (owner, 2026-11-29, D-WRAP-02): the one featured now, for everyone. Platform
 * staff open `?id=<wrap>` to see any generated one before it is featured. */

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { useAuth } from "@/components/auth-provider";
import { useAsync } from "@/components/use-async";
import { CornerRoomStory } from "@/components/wrap/corner-room-story";
import { WrapGate } from "@/components/wrap/wrap-gate";
import { fetchCrWrap, fetchFeaturedCrWrap } from "@/features/wraps/api";
import { friendlyError } from "@/lib/error-copy";

function Story() {
  const id = useSearchParams().get("id");
  const auth = useAuth();
  const ready = !id || auth.status !== "loading";
  const wrap = useAsync(async () => (!ready ? null : id ? fetchCrWrap(id, true) : fetchFeaturedCrWrap()), [id, ready]);
  if (!ready || wrap.status === "loading") return <WrapGate title="Opening Corner Room Wrap" busy />;
  if (wrap.status === "error") {
    return (
      <WrapGate title="This Wrap isn't on Corner Room" body={friendlyError(wrap.error, "It may have been taken down.")}>
        <Link href="/wrap" className="wr-pill">
          See Wraps
        </Link>
      </WrapGate>
    );
  }
  if (!wrap.data) {
    return (
      <WrapGate title="No Corner Room Wrap right now" body="When Corner Room looks back at a stretch of time, it shows up here. Your own Wrap is made from your listening.">
        <Link href="/wrap" className="wr-pill">
          Your Wrap
        </Link>
      </WrapGate>
    );
  }
  return <CornerRoomStory wrap={wrap.data} closeHref={id ? `/staff/wrap/corner-room/${id}` : "/"} />;
}

export default function Page() {
  return (
    <Suspense fallback={<WrapGate title="Opening Corner Room Wrap" busy />}>
      <Story />
    </Suspense>
  );
}
