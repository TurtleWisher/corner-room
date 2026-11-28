"use client";

/* Staff > Marketing > Corner Room Wrap > Corner Room's own Wrap (owner, 2026-11-29, D-WRAP-02): one
 * of Corner Room's own Wraps, end to end. The engine (on the server) builds the numbers; this page
 * asks it to, follows the build (asking again every few seconds while one runs), shows the checks
 * the numbers passed, features the Wrap on Corner Room (until removed or until a time), sets what
 * the engine does by itself, and edits the period, words, look and cards. A preview opens the real
 * story with the real numbers before anyone else sees it. The API decides every rule. */

import { ArrowDown, ArrowUp, CircleAlert, CircleCheck, CircleX, ExternalLink, Play, RefreshCw, Save, Sparkles, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ds/button";
import { Dialog } from "@/components/ds/dialog";
import { Field } from "@/components/ds/field";
import { Input, Select, Textarea } from "@/components/ds/input";
import { Tabs } from "@/components/ds/tabs";
import {
  deleteCrWrap,
  featureCrWrap,
  fetchStaffCrWrap,
  generateCrWrap,
  unfeatureCrWrap,
  updateCrWrap,
  type CrWrapOptions,
  type CrWrapSettings,
  type StaffCrWrap,
} from "@/features/wraps/api";
import { BUILD_WORDS, CR_CARD_WORDS, CR_FILL_INS, autoLine, buildRunning, buildTime, previewHref, standing } from "@/lib/corner-room-wrap-view";
import { friendlyError } from "@/lib/error-copy";
import { formatCount } from "@/lib/format/count";
import { LOOK_WORDS, dhakaInputToIso, moveCard } from "@/lib/wrap-view";

const POLL_MS = 3000;
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Dhaka" });

type Form = { name: string; starts_on: string; ends_on: string; settings: CrWrapSettings };
const formOf = (w: StaffCrWrap): Form => ({ name: w.name, starts_on: w.starts_on, ends_on: w.ends_on, settings: w.settings });

function Switch({ on, label, line, onChange, disabled }: { on: boolean; label: string; line: string; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <div className="wre-switch-row">
      <div>
        <p className="font-semibold">{label}</p>
        <p className="text-sm text-fg-muted">{line}</p>
      </div>
      <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className="wre-switch cr-focus">
        <span aria-hidden className="wre-switch-thumb" />
      </button>
    </div>
  );
}

export function CornerRoomWrapEditor({ initial, options }: { initial: StaffCrWrap; options: CrWrapOptions }) {
  const router = useRouter();
  const [wrap, setWrap] = useState(initial);
  const [form, setForm] = useState<Form>(() => formOf(initial));
  const [until, setUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [ask, setAsk] = useState<null | { title: string; body: string; label: string; danger?: boolean; run: () => Promise<void> }>(null);
  const saved = useMemo(() => JSON.stringify(formOf(wrap)), [wrap]);
  const dirty = JSON.stringify(form) !== saved;
  const s = form.settings;
  const set = (patch: Partial<CrWrapSettings>) => setForm((f) => ({ ...f, settings: { ...f.settings, ...patch } }));
  const running = buildRunning(wrap);

  // Follow a build while it runs; stop as soon as it is done (and only while the tab is visible).
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const next = await fetchStaffCrWrap(wrap.id);
        setWrap(next);
        if (!buildRunning(next)) {
          setForm((f) => (JSON.stringify(f) === saved ? formOf(next) : f));
          setNote(next.build_state === "FAILED" ? null : "The engine finished. The new numbers are in.");
        }
      } catch {
        /* the next tick tries again */
      }
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [running, wrap.id, saved]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function run(action: () => Promise<StaffCrWrap | void>, done?: string, keepForm = false) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const next = await action();
      if (next) {
        setWrap(next);
        // Switches save on their own; unsaved words and cards stay as they are.
        if (keepForm) setForm((f) => ({ ...f, settings: f.settings }));
        else setForm(formOf(next));
      }
      if (done) setNote(done);
    } catch (err) {
      setError(friendlyError(err, "That didn't work. Reload and try again."));
    } finally {
      setBusy(false);
    }
  }

  const save = () =>
    run(
      () => updateCrWrap(wrap.id, { version: wrap.version, name: form.name, starts_on: form.starts_on, ends_on: form.ends_on, settings: form.settings }),
      "Saved.",
    );

  const generate = () =>
    setAsk({
      title: wrap.built ? "Generate it again?" : "Generate it?",
      body: wrap.shown
        ? "The engine counts everything again for this period. Corner Room keeps showing the current numbers until the new ones are ready and have passed every check."
        : "The engine counts everything that happened on Corner Room in this period. It takes from a few seconds to a few minutes.",
      label: "Generate",
      run: () => run(() => generateCrWrap(wrap.id), "The engine has it. This page follows the build."),
    });

  const feature = () =>
    setAsk({
      title: "Feature it on Corner Room?",
      body: `Everyone sees it on the home page and at /wrap/corner-room${until ? `, until ${when(dhakaInputToIso(until) ?? "")}` : ", until you remove it"}. Any other featured Corner Room Wrap stops being featured.`,
      label: "Feature it",
      run: () => run(() => featureCrWrap(wrap.id, dhakaInputToIso(until)), "It's on Corner Room."),
    });

  const unfeature = () =>
    setAsk({
      title: "Remove it from Corner Room?",
      body: "It comes off the home page and /wrap/corner-room at once. It stays here, and you can feature it again later.",
      label: "Remove from Corner Room",
      run: () => run(() => unfeatureCrWrap(wrap.id), "Removed from Corner Room."),
    });

  const remove = () =>
    setAsk({
      title: "Delete this Wrap?",
      body: wrap.featured ? "It comes off Corner Room and is deleted. This can't be undone." : "It is deleted with its numbers. This can't be undone.",
      label: "Delete",
      danger: true,
      run: () =>
        run(async () => {
          await deleteCrWrap(wrap.id);
          router.push("/staff/wrap");
        }),
    });

  const setAuto = (patch: { auto_build?: boolean; auto_feature?: boolean }) => run(() => updateCrWrap(wrap.id, { version: wrap.version, ...patch }), undefined, true);

  const [cellLo, cellHi] = options.limits.cell;
  const [slideLo, slideHi] = options.limits.slide_seconds;
  const [topLo, topHi] = options.limits.top;
  const h = wrap.headline;

  const engine = (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className="wre-status" data-status={wrap.build_state === "FAILED" ? "ENDED" : running ? "DRAFT" : "LIVE"}>
          {running ? <RefreshCw aria-hidden className="mr-1 inline size-3.5 animate-spin motion-reduce:animate-none" /> : null}
          {BUILD_WORDS[wrap.build_state].name}
        </span>
        <span className="text-sm text-fg-muted" role="status">
          {BUILD_WORDS[wrap.build_state].line}
          {wrap.build_error ? ` (${wrap.build_error})` : ""}
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || running || !wrap.can_build} onClick={generate}>
          <Sparkles aria-hidden className="size-4" /> {wrap.built ? "Generate again" : "Generate"}
        </Button>
        {wrap.built ? (
          <Link href={previewHref(wrap.id)} className="cr-focus inline-flex items-center gap-1.5 px-3 text-sm font-semibold text-highlight hover:underline">
            <Play aria-hidden className="size-4" /> Preview the story
          </Link>
        ) : null}
      </div>
      {wrap.built ? (
        <dl className="wre-facts">
          <div>
            <dt>Numbers for</dt>
            <dd>
              {wrap.built_period?.starts_on} to {wrap.built_period?.ends_on}
              {wrap.built_period && (wrap.built_period.starts_on !== wrap.starts_on || wrap.built_period.ends_on !== wrap.ends_on) ? " (the old period: generate for the new one)" : ""}
            </dd>
          </div>
          <div>
            <dt>Built</dt>
            <dd>{wrap.built_at ? when(wrap.built_at) : "Not available"}</dd>
          </div>
          <div>
            <dt>Took</dt>
            <dd>{buildTime(wrap.build_ms)}</dd>
          </div>
          <div>
            <dt>Final</dt>
            <dd>{wrap.complete ? "Yes, the period was over" : "So far: the period was still running"}</dd>
          </div>
          {h ? (
            <>
              <div>
                <dt>Listens</dt>
                <dd className="tabular-nums">{formatCount(h.listens)}</dd>
              </div>
              <div>
                <dt>Listeners</dt>
                <dd className="tabular-nums">{formatCount(h.listeners)}</dd>
              </div>
              <div>
                <dt>Minutes</dt>
                <dd className="tabular-nums">{formatCount(h.minutes)}</dd>
              </div>
              <div>
                <dt>Song of the year</dt>
                <dd>{h.top_song?.title ? `${h.top_song.title}${h.top_song.act ? ` by ${h.top_song.act}` : ""}` : "None yet"}</dd>
              </div>
            </>
          ) : null}
        </dl>
      ) : null}
      {wrap.checks.length ? (
        <div>
          <h3 className="mb-2 text-sm font-semibold">
            The engine&apos;s checks: {wrap.checks.filter((c) => c.ok).length} of {wrap.checks.length} passed
          </h3>
          <ul className="grid gap-1 text-sm">
            {wrap.checks.map((c) => (
              <li key={c.key} className="flex items-center gap-2">
                {c.ok ? <CircleCheck aria-hidden className="size-4 text-success" /> : <CircleX aria-hidden className="size-4 text-danger" />}
                <span>{c.words}</span>
                <span className="sr-only">{c.ok ? "passed" : "failed"}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-fg-muted">
            Every number is counted in one snapshot of the database. Numbers that fail any check are never kept or shown.
          </p>
        </div>
      ) : null}
    </div>
  );

  const showing = (
    <div className="grid gap-6">
      <p className="text-sm">{standing(wrap, when)}</p>
      {wrap.featured ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" disabled={busy} onClick={unfeature}>
            Remove from Corner Room
          </Button>
          <Link href="/wrap/corner-room" className="cr-focus inline-flex items-center gap-1.5 px-3 text-sm font-semibold text-highlight hover:underline">
            <ExternalLink aria-hidden className="size-4" /> See it as everyone does
          </Link>
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-[minmax(0,18rem)_auto] sm:items-end">
        <Field label={wrap.featured ? "Change until when" : "Featured until"} hint="Dhaka time. Empty: until you remove it.">
          {(p) => <Input {...p} type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} />}
        </Field>
        <Button disabled={busy || !wrap.built || !wrap.checks_passed} onClick={feature}>
          {wrap.featured ? "Feature with this time" : "Feature on Corner Room"}
        </Button>
      </div>
      {!wrap.built ? <p className="text-sm text-fg-muted">Generate it first: there is nothing to show yet.</p> : null}
      <div className="grid gap-3">
        <Switch
          on={wrap.auto_build}
          disabled={busy}
          label="Build by itself when the period ends"
          line="The day after the last day, the engine counts the final numbers on its own."
          onChange={(on) => void setAuto({ auto_build: on })}
        />
        <Switch
          on={wrap.auto_feature}
          disabled={busy}
          label="Feature by itself once final"
          line="When the final numbers pass every check, it goes on Corner Room, replacing any other."
          onChange={(on) => void setAuto({ auto_feature: on })}
        />
        <p className="text-sm text-fg-muted">{autoLine(wrap, options.refresh_hours)}</p>
      </div>
      <dl className="wre-facts">
        <div>
          <dt>Opened</dt>
          <dd className="tabular-nums">{formatCount(wrap.numbers.opened)}</dd>
        </div>
        <div>
          <dt>Watched to the end</dt>
          <dd className="tabular-nums">{formatCount(wrap.numbers.finished)}</dd>
        </div>
        <div>
          <dt>Link shared</dt>
          <dd className="tabular-nums">{formatCount(wrap.numbers.shared_link)}</dd>
        </div>
      </dl>
    </div>
  );

  const details = (
    <div className="grid gap-5">
      <Field label="Name" hint="Shown at the top of the story and on the home page.">
        {(p) => <Input {...p} value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} />}
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="From" hint="Dhaka days. Everything from this day counts.">
          {(p) => <Input {...p} type="date" value={form.starts_on} onChange={(e) => setForm({ ...form, starts_on: e.target.value })} />}
        </Field>
        <Field label="Until" hint={`Up to ${options.limits.period_days} days in all.`}>
          {(p) => <Input {...p} type="date" value={form.ends_on} onChange={(e) => setForm({ ...form, ends_on: e.target.value })} />}
        </Field>
      </div>
      <p className="text-sm text-fg-muted">A new period asks the engine to build again. Until it is done, the numbers already shown stay, with their own dates.</p>
      <Field label="Tagline" hint={`The big line on the opening card. Fill-ins: ${CR_FILL_INS.join(" ")}`}>
        {(p) => <Input {...p} value={s.tagline} maxLength={options.limits.words} onChange={(e) => set({ tagline: e.target.value })} />}
      </Field>
      <Field label="Opening words" hint="Under the tagline. Optional.">
        {(p) => <Textarea {...p} rows={2} value={s.intro ?? ""} maxLength={options.limits.words * 2} onChange={(e) => set({ intro: e.target.value || null })} />}
      </Field>
      <Field label="Closing words" hint="On the last card. Optional.">
        {(p) => <Textarea {...p} rows={2} value={s.outro ?? ""} maxLength={options.limits.words * 2} onChange={(e) => set({ outro: e.target.value || null })} />}
      </Field>
    </div>
  );

  const look = (
    <div className="grid gap-5">
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-semibold">Look</legend>
        {options.looks.map((l) => (
          <label key={l} className="wre-card-row flex items-start gap-3" data-on={s.look === l || undefined}>
            <input type="radio" name="crw-look" checked={s.look === l} onChange={() => set({ look: l })} className="mt-1" />
            <span>
              <span className="block font-semibold">{LOOK_WORDS[l].name}</span>
              <span className="block text-sm text-fg-muted">{LOOK_WORDS[l].line}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Dither">
          {(p) => (
            <Select {...p} value={s.dither.style} onChange={(e) => set({ dither: { ...s.dither, style: e.target.value as CrWrapSettings["dither"]["style"] } })}>
              <option value="BAYER">Ordered pattern</option>
              <option value="GRAIN">Fine grain</option>
            </Select>
          )}
        </Field>
        <Field label={`Dither size: ${s.dither.cell}`}>
          {(p) => <input {...p} type="range" min={cellLo} max={cellHi} value={s.dither.cell} onChange={(e) => set({ dither: { ...s.dither, cell: Number(e.target.value) } })} className="wre-range" />}
        </Field>
        <Field label="Background motion">
          {(p) => (
            <Select {...p} value={s.dither.motion} onChange={(e) => set({ dither: { ...s.dither, motion: e.target.value as CrWrapSettings["dither"]["motion"] } })}>
              <option value="LIVELY">Lively</option>
              <option value="CALM">Calm</option>
              <option value="STILL">Still</option>
            </Select>
          )}
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={`Seconds per card: ${s.slide_seconds}`}>
          {(p) => <input {...p} type="range" min={slideLo} max={slideHi} value={s.slide_seconds} onChange={(e) => set({ slide_seconds: Number(e.target.value) })} className="wre-range" />}
        </Field>
        <Field label="Songs and acts in the top lists" hint={`${topLo} to ${topHi}. A change builds the numbers again.`}>
          {(p) => <Input {...p} type="number" min={topLo} max={topHi} value={s.top_count} onChange={(e) => set({ top_count: Math.round(Number(e.target.value) || topLo) })} />}
        </Field>
      </div>
    </div>
  );

  const cards = (
    <div className="grid gap-3">
      <p className="text-sm text-fg-muted">Cards show in this order. A card with nothing to say (no events in the period, say) is left out by itself. Leave a headline empty for Corner Room&apos;s words.</p>
      <ol className="grid gap-2">
        {s.cards.map((c, i) => (
          <li key={c.key} className="wre-card-row" data-on={c.on || undefined}>
            <div className="flex items-center gap-2">
              <span className="w-6 text-right text-sm font-semibold tabular-nums">{i + 1}</span>
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{CR_CARD_WORDS[c.key].name}</span>
                <span className="block text-sm text-fg-muted">{CR_CARD_WORDS[c.key].about}</span>
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={c.on}
                aria-label={`${CR_CARD_WORDS[c.key].name} card`}
                className="wre-switch cr-focus"
                onClick={() => set({ cards: s.cards.map((x) => (x.key === c.key ? { ...x, on: !x.on } : x)) })}
              >
                <span aria-hidden className="wre-switch-thumb" />
              </button>
              <Button size="sm" variant="ghost" aria-label={`Move ${CR_CARD_WORDS[c.key].name} up`} disabled={i === 0} onClick={() => set({ cards: moveCard(s.cards, i, -1) })}>
                <ArrowUp aria-hidden className="size-4" />
              </Button>
              <Button size="sm" variant="ghost" aria-label={`Move ${CR_CARD_WORDS[c.key].name} down`} disabled={i === s.cards.length - 1} onClick={() => set({ cards: moveCard(s.cards, i, 1) })}>
                <ArrowDown aria-hidden className="size-4" />
              </Button>
            </div>
            <Input
              aria-label={`${CR_CARD_WORDS[c.key].name} headline`}
              placeholder={CR_CARD_WORDS[c.key].headline}
              value={c.title ?? ""}
              maxLength={options.limits.title}
              onChange={(e) => set({ cards: s.cards.map((x) => (x.key === c.key ? { ...x, title: e.target.value || null } : x)) })}
              className="mt-2"
            />
          </li>
        ))}
      </ol>
    </div>
  );

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Link href="/staff/wrap" className="text-sm text-fg-muted hover:underline">
            Corner Room Wrap
          </Link>
          <h1 className="text-2xl font-bold">{wrap.name}</h1>
          <p className="text-sm text-fg-muted">
            Corner Room&apos;s own Wrap · {wrap.starts_on} to {wrap.ends_on}
          </p>
        </div>
        <Button variant="ghost" disabled={busy} onClick={remove}>
          <Trash2 aria-hidden className="size-4" /> Delete
        </Button>
      </div>
      {error ? (
        <p role="alert" className="flex items-start gap-2 text-sm text-danger">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      ) : null}
      {note ? (
        <p role="status" className="text-sm text-success">
          {note}
        </p>
      ) : null}
      <Tabs
        label="Corner Room Wrap"
        keepMounted
        items={[
          { id: "engine", label: "Engine", content: engine },
          { id: "showing", label: "On Corner Room", content: showing },
          { id: "details", label: "Period and words", content: details },
          { id: "look", label: "Look", content: look },
          { id: "cards", label: "Cards", content: cards },
        ]}
      />
      <div className="wre-savebar cr-bar" data-dirty={dirty || undefined}>
        <span className="text-sm">{dirty ? "Unsaved changes" : "All changes saved"}</span>
        <div className="flex gap-2">
          <Button variant="ghost" disabled={!dirty || busy} onClick={() => setForm(formOf(wrap))}>
            Undo changes
          </Button>
          <Button disabled={!dirty || busy} busy={busy} onClick={() => void save()}>
            <Save aria-hidden className="size-4" /> Save
          </Button>
        </div>
      </div>
      {ask ? (
        <Dialog
          open
          onClose={() => setAsk(null)}
          title={ask.title}
          description={ask.body}
          footer={
            <>
              <Button variant="ghost" onClick={() => setAsk(null)}>
                Cancel
              </Button>
              <Button
                variant={ask.danger ? "danger" : "primary"}
                onClick={() => {
                  const go = ask.run;
                  setAsk(null);
                  void go();
                }}
              >
                {ask.label}
              </Button>
            </>
          }
        />
      ) : null}
    </div>
  );
}
