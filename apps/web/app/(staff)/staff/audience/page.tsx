"use client";

/*
 * Music audience (owner, 2026-11-29, D-AUDIENCE-01, URL-17): pick a song or release and see
 * everyone who touched it, ranked and filtered (components/staff/music-audience.tsx). The choice
 * lives in the address (?music=track:<id> or release:<id>) so a view can be shared with staff.
 * Same access as Customers and users; the server decides and audits every view.
 */

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";

import { MusicAudienceView } from "@/components/staff/music-audience";
import { MusicPicker } from "@/components/staff/music-picker";
import { EmptyState, ErrorState, LoadingState, Protected } from "@/components/staff/kit";
import { useAsync } from "@/components/use-async";
import { useCredits } from "@/components/music/credits";
import { fetchMusicAudience } from "@/features/commerce/api";
import { fetchPlayableCatalog, fetchReleases } from "@/lib/api";
import { ApiError } from "@/lib/api/client";
import { musicParam, readMusicParam, type PickItem } from "@/lib/music-audience-view";
import { creditName } from "@/lib/music-view";

function Audience() {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const chosen = readMusicParam(params.get("music"));
  const credits = useCredits();
  const catalog = useAsync(async () => {
    const [releases, tracks] = await Promise.all([fetchReleases(), fetchPlayableCatalog()]);
    return { releases: releases.items, tracks: tracks.items };
  }, []);
  const items = useMemo<PickItem[]>(() => {
    if (catalog.status !== "ok") return [];
    return [
      ...catalog.data.releases.map((r) => ({ kind: "release" as const, id: r.id, title: r.title, act: creditName(r, credits.artists, credits.bands) || null })),
      ...catalog.data.tracks.map((t) => ({ kind: "track" as const, id: t.id, title: t.title, act: creditName(t, credits.artists, credits.bands) || null })),
    ];
  }, [catalog, credits]);
  const audience = useAsync(() => (chosen ? fetchMusicAudience(chosen.kind, chosen.id) : Promise.resolve(null)), [chosen?.kind, chosen?.id]);
  const current = chosen ? (items.find((i) => i.kind === chosen.kind && i.id === chosen.id) ?? null) : null;
  const picker = (
    <MusicPicker
      items={items}
      loading={catalog.status === "loading"}
      current={current}
      onPick={(it) => router.replace(`${path}?music=${musicParam(it.kind, it.id)}`, { scroll: false })}
    />
  );

  if (!chosen) {
    return (
      <div className="cx" data-module="audience">
        <header className="cx-head">
          <div>
            <p className="cx-eyebrow">Money · Music audience</p>
            <h1 className="cx-title">Music audience</h1>
            <p className="cx-lede">
              Pick a song or release to see everyone who has touched it, ranked by listens, listening time, money spent on it, gifts or touchpoints,
              and filter to the people you need.
            </p>
          </div>
        </header>
        {picker}
        <EmptyState message="Choose a song or release above." />
      </div>
    );
  }
  if (audience.status === "loading") {
    return (
      <div className="cx" data-module="audience">
        {picker}
        <LoadingState label="Loading this music's audience" />
      </div>
    );
  }
  if (audience.status === "error" || !audience.data) {
    const notFound = audience.status === "error" && audience.error instanceof ApiError && audience.error.status === 404;
    return (
      <div className="cx" data-module="audience">
        {picker}
        <ErrorState
          title="Music audience"
          message={
            notFound
              ? "That music isn't here, or you can't see audiences in this workspace."
              : audience.status === "error" && audience.error instanceof ApiError
                ? audience.error.message
                : "The audience could not be loaded."
          }
        />
      </div>
    );
  }
  return <MusicAudienceView data={audience.data} picker={picker} />;
}

export default function StaffAudiencePage() {
  return (
    <Protected>
      <Suspense fallback={<LoadingState label="Loading" />}>
        <Audience />
      </Suspense>
    </Protected>
  );
}
