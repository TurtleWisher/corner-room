"use client";

/*
 * Royalties > Artist rates (owner, 2026-11-28, D-ROYALTY-RATE-01; 2026-11-29, D-ROYALTY-RATE-02).
 * Staff set each act's royalty percentage as agreed with them, a share of what the fan paid on every
 * sale, for all its music or for one release or song (a song uses its own setting, else its
 * release's, else the act's). Each setting may carry a collectible cost that comes off the earning
 * of sales that earn the act's collectible, never below ৳0. The server works out every amount; this
 * page formats what it sends.
 *
 * Owner, 2026-11-29: one compact dashboard with real pictures. The acts on the left; the chosen act
 * on the right: who they are and their all-music rate, four number tiles, the settings with an
 * inline editor, then Sales and History as tabs. Nothing is wider than its column. Styles: `.rr-*`
 * in app/styles/modules/staff-portal.css.
 */

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CircleSlash, Pencil, Percent, Plus, Save, Search } from "lucide-react";

import { Button, Input } from "@/components/ds";
import { Dialog } from "@/components/ds/dialog";
import { Money } from "@/components/ds/money";
import { Tabs } from "@/components/ds/tabs";
import { PersonMark, StatTile } from "@/components/staff/customers-kit";
import { ErrorState, LoadingState } from "@/components/staff/kit";
import {
  endArtistRate,
  fetchArtistRate,
  fetchArtistRates,
  setArtistRate,
  type ArtistRateDetail,
  type ArtistRateRow,
  type RateMoney,
  type RateSetting,
} from "@/features/staff-portal/api";
import { ApiError } from "@/lib/api/client";
import { formatDate } from "@/lib/format/date";
import {
  RATE_FILTERS,
  bpsToPercent,
  costAsTyped,
  coverEarlierWords,
  howWords,
  matchesRateFilter,
  parseScope,
  percentProblem,
  percentToBps,
  rateMeaning,
  readCost,
  scopeKindWord,
  scopeOptions,
  spanWords,
  type RateFilter,
} from "@/lib/royalty-rate-view";

function kindWord(kind: string): string {
  return kind === "BAND" ? "Band" : "Solo artist";
}

/** A rate as a pill: lit when set, amber "No rate yet" when not. */
function RatePill({ bps, size = "md" }: { bps: number | null; size?: "md" | "lg" }) {
  if (bps === null) {
    return (
      <span className="rr-pill cr-cut" data-none data-size={size}>
        No rate yet
      </span>
    );
  }
  return (
    <span className="rr-pill cr-cut" data-size={size}>
      <span className="cr-num">{bpsToPercent(bps)}</span>
      <span className="rr-pill-unit">%</span>
    </span>
  );
}

function money(amount: number, currency: string) {
  return <Money value={{ amount_minor: amount, currency_code: currency }} minorDigits="always" />;
}

function errorWords(err: unknown, fallback: string): string {
  if (err instanceof ApiError) return err.status ? `${err.message} (${err.status})` : err.message;
  return fallback;
}

function Numbers({ totals }: { totals: RateMoney[] }) {
  if (totals.length === 0) {
    return (
      <div className="rr-empty cr-cut">
        <p className="font-semibold text-fg">No sales yet</p>
        <p className="text-sm text-fg-muted">Earnings appear here from the first paid sale.</p>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {totals.map((m) => (
        <div key={m.currency_code} className="rr-stats">
          <StatTile label="Sales" value={<span className="cr-num">{m.sales}</span>} hint={m.collectible_sales > 0 ? `${m.collectible_sales} with a collectible` : "None with a collectible"} />
          <StatTile label="Fans paid" value={money(m.paid_minor, m.currency_code)} hint={m.refunded_minor > 0 ? <>Refunded {money(m.refunded_minor, m.currency_code)}</> : "No refunds"} />
          <StatTile
            label="Artist earned"
            tone="positive"
            value={money(m.earned_minor, m.currency_code)}
            hint={m.cost_minor > 0 ? <>After {money(m.cost_minor, m.currency_code)} collectible costs</> : "At each sale's own rate"}
          />
          <StatTile
            label="Waiting for a rate"
            tone={m.no_rate_sales > 0 ? "warning" : undefined}
            value={<span className="cr-num">{m.no_rate_sales}</span>}
            hint={m.no_rate_sales > 0 ? <>{money(m.no_rate_paid_minor, m.currency_code)} kept paid</> : "Every sale has a rate"}
          />
        </div>
      ))}
    </div>
  );
}

type Editing = { mode: "new" } | { mode: "first" } | { mode: "edit"; setting: RateSetting };

function SettingEditor({
  detail,
  editing,
  onCancel,
  onSaved,
}: {
  detail: ArtistRateDetail;
  editing: Editing;
  onCancel: () => void;
  onSaved: (d: ArtistRateDetail, message: string) => void;
}) {
  const existing = editing.mode === "edit" ? editing.setting : null;
  const options = React.useMemo(() => scopeOptions(detail.music), [detail.music]);
  const taken = new Set(detail.settings.map((s) => s.scope));
  const firstFree = editing.mode === "first" ? "ALL" : (options.find((o) => o.value !== "ALL" && !taken.has(o.value))?.value ?? "ALL");
  const [scope, setScope] = React.useState(existing?.scope ?? firstFree);
  const [text, setText] = React.useState(existing ? bpsToPercent(existing.share_bps) : "");
  const [costText, setCostText] = React.useState(costAsTyped(existing?.collectible_cost_minor));
  const [note, setNote] = React.useState("");
  const [cover, setCover] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const ids = React.useId();
  const bps = percentToBps(text);
  const problem = percentProblem(text);
  const cost = readCost(costText);
  const current = detail.settings.find((s) => s.scope === scope) ?? null;
  const earlier = detail.no_rate_by_scope[scope] ?? 0;
  const coverText = coverEarlierWords(earlier);
  const same = Boolean(current && bps === current.share_bps && (cost.minor ?? null) === (current.collectible_cost_minor ?? null) && !(cover && earlier > 0));
  const scopeLabel = options.find((o) => o.value === scope)?.label ?? existing?.scope_name ?? "This music";
  const blocked = Boolean(problem) || Boolean(cost.problem) || same;
  const heading = existing ? `Change ${existing.scope_name}` : editing.mode === "first" ? "Rate for all music" : "A setting for a song or release";

  async function save() {
    if (bps === null || cost.problem) return;
    setBusy(true);
    setError(null);
    try {
      const next = await setArtistRate(detail.artist_id, {
        share_bps: bps,
        note: note.trim() || undefined,
        cover_earlier: cover && earlier > 0,
        collectible_cost_minor: cost.minor,
        ...parseScope(scope),
      });
      setConfirm(false);
      onSaved(next, `${scopeLabel}: ${bpsToPercent(bps)}%${cost.minor ? " with a collectible cost" : ""} saved.`);
    } catch (err) {
      setError(errorWords(err, "The setting couldn't be saved. Check your connection and try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="rr-editor cr-cut space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!blocked) {
          setError(null);
          setConfirm(true);
        }
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-bold text-fg">{heading}</h4>
        <button type="button" className="st-ghost cr-focus" onClick={onCancel}>
          Cancel
        </button>
      </div>
      {editing.mode === "new" ? (
        <div className="rr-field">
          <label htmlFor={`${ids}-scope`} className="rr-label">
            For which music
          </label>
          <select id={`${ids}-scope`} className="rr-select" value={scope} onChange={(e) => setScope(e.target.value)}>
            {Array.from(new Set(options.map((o) => o.group))).map((group) => (
              <optgroup key={group} label={group}>
                {options
                  .filter((o) => o.group === group)
                  .map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                      {taken.has(o.value) ? " (has a setting)" : ""}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
          <p className="text-xs text-fg-muted">A song uses its own setting, else its release&rsquo;s, else the artist&rsquo;s all-music rate.</p>
        </div>
      ) : null}
      <div className="rr-form-row">
        <div className="rr-field">
          <label htmlFor={`${ids}-pct`} className="rr-label">
            Royalty
          </label>
          <div className="rr-affix">
            <Input
              id={`${ids}-pct`}
              inputMode="decimal"
              autoComplete="off"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="70"
              aria-invalid={Boolean(text.trim() && problem) || undefined}
            />
            <Percent aria-hidden="true" className="rr-affix-after" />
          </div>
        </div>
        <div className="rr-field">
          <label htmlFor={`${ids}-cost`} className="rr-label">
            Collectible cost <span className="rr-label-soft">(optional)</span>
          </label>
          <div className="rr-affix" data-before>
            <span aria-hidden="true" className="rr-affix-before">
              ৳
            </span>
            <Input
              id={`${ids}-cost`}
              inputMode="decimal"
              autoComplete="off"
              value={costText}
              onChange={(e) => setCostText(e.target.value)}
              placeholder="0"
              aria-invalid={Boolean(cost.problem) || undefined}
            />
          </div>
        </div>
        <div className="rr-field min-w-0 flex-1">
          <label htmlFor={`${ids}-note`} className="rr-label">
            What was agreed <span className="rr-label-soft">(optional)</span>
          </label>
          <Input id={`${ids}-note`} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="Agreed with the artist on a call, 28 Nov" />
        </div>
      </div>
      <div className="space-y-1 text-sm">
        {text.trim() && problem ? <p className="text-danger">{problem}</p> : <p className="text-fg-muted">{rateMeaning(bps)}</p>}
        {cost.problem ? (
          <p className="text-danger">{cost.problem}</p>
        ) : cost.minor ? (
          <p className="text-fg-muted">
            {money(cost.minor, detail.cost_currency)} comes off the artist&rsquo;s earning on each sale that earns a collectible, never below ৳0.
          </p>
        ) : null}
      </div>
      {coverText ? (
        <label className="rr-toggle cr-cut" data-on={cover || undefined}>
          <input type="checkbox" className="sa-check" checked={cover} onChange={(e) => setCover(e.target.checked)} />
          <span className="min-w-0">
            <span className="block font-semibold text-fg">{coverText}</span>
            <span className="block text-xs text-fg-muted">Unticked, it starts now and those sales stay at No rate yet. Sales that already have a rate never change.</span>
          </span>
        </label>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-3">
        {same ? <p className="mr-auto text-xs text-fg-muted">That is already the setting.</p> : null}
        <Button type="submit" disabled={blocked}>
          <Save aria-hidden="true" /> Save setting
        </Button>
      </div>
      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`${scopeLabel}: ${bps === null ? "" : bpsToPercent(bps)}%${cost.minor ? " and a collectible cost" : ""}?`}
        description={
          cover && earlier > 0
            ? `It applies to every sale of this music from now on, and to the ${earlier} earlier ${earlier === 1 ? "sale" : "sales"} with no rate yet.`
            : "It applies to every sale of this music from now on. Earlier sales keep the setting they were made at."
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button onClick={() => void save()} busy={busy}>
              Save setting
            </Button>
          </>
        }
      >
        {error ? (
          <p role="alert" className="rr-alert">
            {error}
          </p>
        ) : null}
      </Dialog>
    </form>
  );
}

function StopSetting({ detail, setting, onSaved }: { detail: ArtistRateDetail; setting: RateSetting; onSaved: (d: ArtistRateDetail, message: string) => void }) {
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function stop() {
    setBusy(true);
    setError(null);
    try {
      const next = await endArtistRate(detail.artist_id, { scope_type: setting.scope_type, scope_id: setting.scope_id });
      setOpen(false);
      onSaved(next, `${setting.scope_name}: setting stopped.`);
    } catch (err) {
      setError(errorWords(err, "The setting couldn't be stopped."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button type="button" className="rr-icon-btn cr-focus" onClick={() => setOpen(true)} aria-label={`Stop the setting for ${setting.scope_name}`} title="Stop">
        <CircleSlash aria-hidden="true" className="size-4" />
      </button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`Stop the setting for ${setting.scope_name}?`}
        description={
          setting.scope_type === "ALL"
            ? "Sales from now on use a song or release setting if there is one, else show No rate yet. Earlier sales keep their setting."
            : "Sales of this music from now on use the release's or the artist's setting instead. Earlier sales keep theirs."
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Keep it
            </Button>
            <Button variant="danger" onClick={() => void stop()} busy={busy}>
              Stop setting
            </Button>
          </>
        }
      >
        {error ? (
          <p role="alert" className="rr-alert">
            {error}
          </p>
        ) : null}
      </Dialog>
    </>
  );
}

function SettingRow({
  detail,
  setting,
  onEdit,
  onSaved,
}: {
  detail: ArtistRateDetail;
  setting: RateSetting;
  onEdit: () => void;
  onSaved: (d: ArtistRateDetail, message: string) => void;
}) {
  return (
    <li className="rr-setting">
      <span className="rr-chip">{scopeKindWord(setting.scope)}</span>
      <div className="min-w-0">
        <p className="truncate text-sm font-semibold text-fg">{setting.scope_name}</p>
        <p className="truncate text-xs text-fg-muted">
          {spanWords(setting.effective_from, null)}
          {setting.collectible_cost_minor ? (
            <>
              {" · collectible cost "}
              {money(setting.collectible_cost_minor, setting.cost_currency ?? detail.cost_currency)}
            </>
          ) : (
            " · no collectible cost"
          )}
        </p>
      </div>
      <RatePill bps={setting.share_bps} />
      {detail.can_set ? (
        <span className="flex gap-1">
          <button type="button" className="rr-icon-btn cr-focus" onClick={onEdit} aria-label={`Change the setting for ${setting.scope_name}`} title="Change">
            <Pencil aria-hidden="true" className="size-4" />
          </button>
          <StopSetting detail={detail} setting={setting} onSaved={onSaved} />
        </span>
      ) : null}
    </li>
  );
}

function Settings({ detail, onSaved }: { detail: ArtistRateDetail; onSaved: (d: ArtistRateDetail, message: string) => void }) {
  const [editing, setEditing] = React.useState<Editing | null>(null);
  const all = detail.settings.find((s) => s.scope === "ALL") ?? null;
  const specific = detail.settings.filter((s) => s.scope !== "ALL");
  function saved(d: ArtistRateDetail, message: string) {
    setEditing(null);
    onSaved(d, message);
  }
  return (
    <section aria-labelledby="rr-settings" className="rr-card cr-cut space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 id="rr-settings" className="text-base font-bold text-fg">
            Rates and collectible costs
          </h3>
          <p className="text-xs text-fg-muted">The artist&rsquo;s all-music rate, and any song or release with its own.</p>
        </div>
        {detail.can_set && !editing ? (
          <Button size="sm" variant="secondary" onClick={() => setEditing({ mode: "new" })}>
            <Plus aria-hidden="true" /> For a song or release
          </Button>
        ) : null}
      </div>
      <ul className="rr-settings">
        {all ? (
          <SettingRow detail={detail} setting={all} onEdit={() => setEditing({ mode: "edit", setting: all })} onSaved={saved} />
        ) : (
          <li className="rr-setting" data-empty>
            <span className="rr-chip">All music</span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-fg">All music</p>
              <p className="truncate text-xs text-fg-muted">Sales without a song or release setting wait for this.</p>
            </div>
            <RatePill bps={null} />
            {detail.can_set ? (
              <button type="button" className="rr-icon-btn cr-focus" onClick={() => setEditing({ mode: "first" })} aria-label="Set the rate for all music" title="Set">
                <Pencil aria-hidden="true" className="size-4" />
              </button>
            ) : null}
          </li>
        )}
        {specific.map((s) => (
          <SettingRow key={s.id} detail={detail} setting={s} onEdit={() => setEditing({ mode: "edit", setting: s })} onSaved={saved} />
        ))}
      </ul>
      {editing ? (
        <SettingEditor
          key={editing.mode === "edit" ? editing.setting.id : editing.mode}
          detail={detail}
          editing={editing}
          onCancel={() => setEditing(null)}
          onSaved={saved}
        />
      ) : null}
      {!detail.can_set ? <p className="text-xs text-fg-muted">Only staff with the royalty rights can change settings.</p> : null}
    </section>
  );
}

function SalesList({ detail }: { detail: ArtistRateDetail }) {
  if (detail.sales.length === 0) return <p className="st-sub py-4">No sales yet.</p>;
  return (
    <ul className="rr-sales">
      {detail.sales.map((s) => (
        <li key={s.id} className="rr-sale">
          <div className="min-w-0">
            <p className="truncate font-semibold text-fg">{s.title ?? (s.kind === "TRACK" ? "A song" : "A release")}</p>
            <p className="truncate text-xs text-fg-muted">
              {formatDate(s.made_at)}
              {" · "}
              {s.kind === "TRACK" ? "Song" : "Release"}
              {howWords(s.how) ? ` · ${howWords(s.how)}` : ""}
              {s.setting ? ` · ${s.setting} rate` : ""}
              {s.refunded_minor > 0 ? (
                <>
                  {" · refunded "}
                  {money(s.refunded_minor, s.currency_code)}
                </>
              ) : null}
              {s.cost_minor > 0 ? (
                <>
                  {" · collectible "}
                  {money(s.cost_minor, s.currency_code)}
                </>
              ) : null}
            </p>
          </div>
          <div className="rr-sale-side">
            <span className="rr-sale-paid">{money(s.paid_minor, s.currency_code)}</span>
            <span className="rr-chip" data-none={s.share_bps === null || undefined}>
              {s.share_bps === null ? "No rate" : `${bpsToPercent(s.share_bps)}%`}
            </span>
            <span className="rr-sale-earned">{s.earned_minor === null ? <span className="text-fg-muted">Not available</span> : money(s.earned_minor, s.currency_code)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function History({ detail }: { detail: ArtistRateDetail }) {
  if (detail.history.length === 0) return <p className="st-sub py-4">No setting has been saved yet.</p>;
  return (
    <ol className="rr-history">
      {detail.history.map((h) => (
        <li key={h.id} data-current={h.effective_to === null || undefined}>
          <span className="rr-dot" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-sm text-fg">
              <span className="font-semibold">{bpsToPercent(h.share_bps)}%</span>
              <span className="text-fg-muted"> · {h.scope_name}</span>
              {h.collectible_cost_minor ? (
                <span className="text-fg-muted">
                  {" · cost "}
                  {money(h.collectible_cost_minor, h.cost_currency ?? detail.cost_currency)}
                </span>
              ) : null}
              {h.effective_to === null ? (
                <span className="rr-chip ml-2" data-live>
                  In use
                </span>
              ) : null}
              {h.covers_earlier ? <span className="rr-chip ml-2">Given to earlier sales</span> : null}
            </p>
            <p className="text-xs text-fg-muted">
              {spanWords(h.effective_from, h.effective_to)} · set {formatDate(h.set_at)}
              {h.set_by ? ` by ${h.set_by}` : ""}
              {h.ended_by ? ` · ended by ${h.ended_by}` : ""}
            </p>
            {h.note ? <p className="rr-note">“{h.note}”</p> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function Detail({ artistId, onChanged }: { artistId: string; onChanged: () => void }) {
  const [detail, setDetail] = React.useState<ArtistRateDetail | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    let live = true;
    setDetail(null);
    setError(null);
    setNotice(null);
    fetchArtistRate(artistId).then(
      (d) => live && setDetail(d),
      (err) => live && setError(errorWords(err, "This artist couldn't be loaded.")),
    );
    return () => {
      live = false;
    };
  }, [artistId]);

  if (error) return <ErrorState message={error} />;
  if (!detail) return <LoadingState label="Loading the artist's rate" />;

  function saved(next: ArtistRateDetail, message: string) {
    setDetail(next);
    setNotice(message);
    onChanged();
  }

  const specific = detail.settings.filter((s) => s.scope !== "ALL").length;
  return (
    <div className="space-y-4">
      <header className="rr-hero cr-cut">
        <PersonMark name={detail.name} seed={detail.artist_id} src={detail.picture_url} size="3.5rem" />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-xl font-bold text-fg">{detail.name}</h2>
          <p className="truncate text-sm text-fg-muted">
            {kindWord(detail.kind)}
            {" · "}
            {detail.share_bps === null ? "No all-music rate yet" : `All music, ${spanWords(detail.rate_since, null).replace(/^S/, "s")}`}
            {specific > 0 ? ` · ${specific} song or release ${specific === 1 ? "setting" : "settings"}` : ""}
          </p>
        </div>
        <RatePill bps={detail.share_bps} size="lg" />
      </header>

      {notice ? (
        <p role="status" className="st-callout text-sm">
          {notice}
        </p>
      ) : null}

      <Numbers totals={detail.totals.by_currency} />
      <Settings detail={detail} onSaved={saved} />

      <div className="rr-card cr-cut">
        <Tabs
          label="Sales and history"
          size="sm"
          items={[
            { id: "sales", label: `Sales (${detail.totals.sales})`, content: <SalesList detail={detail} /> },
            { id: "history", label: `History (${detail.history.length})`, content: <History detail={detail} /> },
          ]}
        />
        <p className="mt-3 text-xs text-fg-muted">
          Earned is each sale&rsquo;s rate times what the fan paid and kept paid, minus the collectible cost when the buyer earns one (never below ৳0), rounded down. Payouts still go
          through statements.
        </p>
      </div>
    </div>
  );
}

function ArtistItem({ row, current, onPick }: { row: ArtistRateRow; current: boolean; onPick: () => void }) {
  const first = row.by_currency[0];
  return (
    <li>
      <button type="button" className="rr-item cr-focus" aria-current={current || undefined} onClick={onPick}>
        <PersonMark name={row.name} seed={row.artist_id} src={row.picture_url} size="2.5rem" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-fg">{row.name}</span>
          <span className="block truncate text-xs text-fg-muted">
            {kindWord(row.kind)} · {row.sales} {row.sales === 1 ? "sale" : "sales"}
            {row.specific_settings > 0 ? ` · +${row.specific_settings} music` : ""}
            {first && first.earned_minor > 0 ? (
              <>
                {" · "}
                <Money value={{ amount_minor: first.earned_minor, currency_code: first.currency_code }} />
              </>
            ) : null}
          </span>
        </span>
        <RatePill bps={row.share_bps} />
      </button>
    </li>
  );
}

export function ArtistRates() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname() ?? "/staff/royalties";
  const picked = params.get("artist");
  const [rows, setRows] = React.useState<ArtistRateRow[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [typed, setTyped] = React.useState("");
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<RateFilter>("all");

  React.useEffect(() => {
    const t = setTimeout(() => setQuery(typed), 250);
    return () => clearTimeout(t);
  }, [typed]);

  const load = React.useCallback(async () => {
    try {
      setRows((await fetchArtistRates(query)).items);
      setError(null);
    } catch (err) {
      setError(errorWords(err, "Artist rates couldn't be loaded."));
    }
  }, [query]);

  React.useEffect(() => {
    void load();
  }, [load]);

  function pick(id: string) {
    router.replace(`${pathname}?artist=${encodeURIComponent(id)}`, { scroll: false });
  }

  if (error && !rows) return <ErrorState message={error} />;
  if (!rows) return <LoadingState label="Loading artist rates" />;

  const shown = rows.filter((r) => matchesRateFilter(r, filter));
  const withRate = rows.filter((r) => r.share_bps !== null).length;
  const needs = rows.filter((r) => matchesRateFilter(r, "no-rate") && r.sales > 0).length;
  const waitingSales = rows.reduce((n, r) => n + r.no_rate_sales, 0);
  const selected = picked ?? shown[0]?.artist_id ?? null;

  return (
    <div className="cx space-y-4">
      <div className="cx-tiles" style={{ "--cx-cols": 3 } as React.CSSProperties}>
        <StatTile label="Artists with a rate" value={<span className="cr-num">{withRate}</span>} hint="Solo artists and bands" tone="positive" pressed={filter === "with-rate"} onPress={() => setFilter(filter === "with-rate" ? "all" : "with-rate")} />
        <StatTile label="Selling, needs a rate" value={<span className="cr-num">{needs}</span>} hint="Sales no setting covers" tone={needs > 0 ? "warning" : undefined} pressed={filter === "no-rate"} onPress={() => setFilter(filter === "no-rate" ? "all" : "no-rate")} />
        <StatTile label="Sales waiting for a rate" value={<span className="cr-num">{waitingSales}</span>} hint="They earn once a setting covers them" />
      </div>
      <div className="rr-layout">
        <aside className="rr-side cr-cut" aria-labelledby="rr-artists">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="rr-artists" className="text-base font-bold text-fg">
              Artists and bands
            </h2>
            <span className="text-xs text-fg-muted">{shown.length} shown</span>
          </div>
          <label className="cx-search cr-cut">
            <Search aria-hidden="true" />
            <span className="sr-only">Search artists and bands</span>
            <input type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search by name" />
          </label>
          <div className="rr-seg" role="group" aria-label="Show">
            {RATE_FILTERS.map((f) => (
              <button key={f.id} type="button" className="cr-focus" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label}
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="st-sub py-6 text-center">Nobody matches.</p>
          ) : (
            <ul className="rr-list">
              {shown.map((row) => (
                <ArtistItem key={row.artist_id} row={row} current={row.artist_id === selected} onPick={() => pick(row.artist_id)} />
              ))}
            </ul>
          )}
        </aside>
        <section className="rr-main" aria-label="Chosen artist's settings">
          {selected ? <Detail artistId={selected} onChanged={() => void load()} /> : <p className="st-sub">Pick an artist or band.</p>}
        </section>
      </div>
    </div>
  );
}
