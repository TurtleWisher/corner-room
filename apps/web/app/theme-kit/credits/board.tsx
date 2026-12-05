"use client";

/* Developer board for a song's credits (D-CREDITS-07), in the staff console and the Artist Studio.
 * SAMPLE CONTENT shaped like the /studio/releases/{id} answer; Save here would call the real API and
 * is not meant to be pressed. Type "Sam" in a Name field to see the suggestions. */

import type { Credits } from "@/components/music/credits";
import { CreditsEditor } from "@/components/studio/release-editor";
import type { StudioCredit, StudioTrack, Taxonomy } from "@/features/studio/api";

const TAXONOMY: Taxonomy = {
  credit_roles: [
    { key: "songwriter", label_en: "Songwriter", performer: false, allows_instrument: false },
    { key: "producer", label_en: "Producer", performer: false, allows_instrument: false },
    { key: "composer", label_en: "Composer", performer: false, allows_instrument: false },
    { key: "musician", label_en: "Musician", performer: true, allows_instrument: true },
    { key: "custom", label_en: "Something else", performer: false, allows_instrument: true },
  ],
  genres: [],
  languages: [],
  release_types: [],
};

const PEOPLE: Credits = {
  artists: [
    { id: "a1", kind: "SOLO", stage_name: "Sample Artist", bio: null, status: "ACTIVE" },
    { id: "a2", kind: "SOLO", stage_name: "Sample Singer", bio: null, status: "ACTIVE" },
    { id: "a3", kind: "BAND", stage_name: "Sample Band", bio: null, status: "ACTIVE" },
  ],
  bands: [],
};

const CREDITS: StudioCredit[] = [
  { id: "c1", role_key: "songwriter", display_name: "Sample Writer, Second Writer" },
  { id: "c2", role_key: "producer", display_name: "Sample Producer" },
  { id: "c3", role_key: "composer", artist_id: "a1", artist_name: "Sample Artist" },
  { id: "c4", role_key: "musician", artist_id: "a2", artist_name: "Sample Singer", instrument: "Vocals" },
];

const TRACK = { id: "t", position: 1, title: "Sample Song", status: "SUBMITTED", explicit: false, version: 1, audio: [], credits: CREDITS } as StudioTrack;

function Panel({ title }: { title: string }) {
  return (
    <section className="mx-auto max-w-5xl px-4 py-8">
      <h2 className="mb-4 font-ui text-sm font-bold uppercase tracking-wider text-fg-muted">{title}</h2>
      <CreditsEditor track={TRACK} ownAct={{ id: "a3", name: "Sample Band" }} live={CREDITS} taxonomy={TAXONOMY} editable reload={() => undefined} sample={PEOPLE} />
    </section>
  );
}

export function CreditsBoard() {
  return (
    <>
      <main id="main" data-theme="staff" className="cr-scope min-h-0">
        <Panel title="Staff console" />
      </main>
      <div data-theme="artist-studio" className="cr-scope">
        <Panel title="Artist Studio" />
      </div>
    </>
  );
}
