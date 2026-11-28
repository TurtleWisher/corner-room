"use client";

/* Staff > Marketing > Corner Room Wrap: Corner Room's own Wraps (owner, 2026-11-29, D-WRAP-02).
 * Pick a start and end date and the engine generates Corner Room's look back at it; feature it on
 * Corner Room until you remove it, then make the next one. Platform admins only (404 otherwise). */

import { Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ds/button";
import { Field } from "@/components/ds/field";
import { Input } from "@/components/ds/input";
import { Card, EmptyState, ErrorState, LoadingState } from "@/components/staff/kit";
import { useAsync } from "@/components/use-async";
import { createCrWrap, fetchStaffCrWraps } from "@/features/wraps/api";
import { BUILD_WORDS, buildRunning } from "@/lib/corner-room-wrap-view";
import { friendlyError } from "@/lib/error-copy";
import { formatCount } from "@/lib/format/count";

function NewCornerRoomWrap() {
  const router = useRouter();
  const year = new Date().getFullYear();
  const [name, setName] = useState(`Corner Room Wrap ${year}`);
  const [start, setStart] = useState(`${year}-01-01`);
  const [end, setEnd] = useState(`${year}-12-31`);
  const [autoFeature, setAutoFeature] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const made = await createCrWrap({ name, starts_on: start, ends_on: end, auto_build: true, auto_feature: autoFeature, generate: true });
      router.push(`/staff/wrap/corner-room/${made.id}`);
    } catch (err) {
      setError(friendlyError(err, "The Wrap couldn't be made."));
      setBusy(false);
    }
  };
  return (
    <Card className="p-5">
      <h3 className="text-lg font-semibold">Generate a Corner Room Wrap</h3>
      <p className="mt-1 text-sm text-fg-muted">
        The engine counts everything that happened on Corner Room between these days. Nobody else sees it until you feature it. It builds its final numbers by itself when the period ends.
      </p>
      <form
        className="mt-4 grid gap-4 md:grid-cols-[2fr_1fr_1fr_auto] md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          void make();
        }}
      >
        <Field label="Name">{(p) => <Input {...p} value={name} maxLength={80} required onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="From">{(p) => <Input {...p} type="date" value={start} required onChange={(e) => setStart(e.target.value)} />}</Field>
        <Field label="Until">{(p) => <Input {...p} type="date" value={end} required onChange={(e) => setEnd(e.target.value)} />}</Field>
        <Button type="submit" busy={busy} disabled={busy}>
          <Sparkles aria-hidden className="size-4" /> Generate
        </Button>
      </form>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={autoFeature} onChange={(e) => setAutoFeature(e.target.checked)} />
        Feature it on Corner Room by itself once its final numbers are in
      </label>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
    </Card>
  );
}

export function CornerRoomWraps() {
  const list = useAsync(() => fetchStaffCrWraps(), []);
  return (
    <section aria-labelledby="crw-own" className="grid gap-4">
      <div>
        <h2 id="crw-own" className="text-xl font-bold">
          Corner Room&apos;s own Wrap
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-fg-muted">
          Corner Room&apos;s look back at a stretch of time, for everyone: what we all played, the songs and acts of the year, new music, nights out and gifts. Counts only, never money, never a fan named.
        </p>
      </div>
      <NewCornerRoomWrap />
      {list.status === "loading" ? <LoadingState /> : null}
      {list.status === "error" ? <ErrorState message={friendlyError(list.error, "Corner Room Wraps couldn't be loaded. They are for platform admins.")} /> : null}
      {list.status === "ok" && !list.data.items.length ? <EmptyState message="No Corner Room Wrap yet. Generate the first one above." /> : null}
      {list.status === "ok" && list.data.items.length ? (
        <Card className="p-0">
          <ul className="divide-y divide-line">
            {list.data.items.map((w) => (
              <li key={w.id}>
                <Link href={`/staff/wrap/corner-room/${w.id}`} className="wre-list-row cr-focus">
                  <span className="wre-status" data-status={w.shown ? "LIVE" : w.build_state === "FAILED" ? "ENDED" : "DRAFT"}>
                    {w.shown ? "On Corner Room" : buildRunning(w) || w.build_state === "FAILED" ? BUILD_WORDS[w.build_state].name : w.built ? "Generated" : "Not built"}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{w.name}</span>
                    <span className="block text-sm text-fg-muted">
                      {w.starts_on} to {w.ends_on}
                      {w.headline ? ` · ${formatCount(w.headline.listens)} listens, ${formatCount(w.headline.listeners)} listeners` : ""}
                    </span>
                  </span>
                  <span className="text-right text-sm tabular-nums text-fg-muted">
                    {formatCount(w.numbers.opened)} opened
                    <br />
                    {formatCount(w.numbers.shared_link)} shared
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </section>
  );
}
