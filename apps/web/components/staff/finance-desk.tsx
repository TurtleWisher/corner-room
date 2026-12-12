"use client";

/*
 * Finance (owner, 2026-12-06: "connect and properly activate the finance page with functioning
 * details"). For the chosen workspace: balances by account type, every ledger account with what was
 * debited, credited and its balance, the latest journals opening into their lines, payment checks
 * by state, payouts, reconciliation, and the payout settings filled in with what is saved. A link
 * to Income (how Corner Room earns, worked out from orders) and an honest note when the ledger has
 * not recorded every paid music sale. Every amount comes from the API (GET /staff/finance/desk);
 * nothing is added up here.
 */

import Link from "next/link";
import { type ComponentProps, FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowRight, BookOpen, ChevronDown, CircleAlert, Landmark, RefreshCw, Scale, Wallet } from "lucide-react";

import { DateTime, Field, Input, Money, StatusChip } from "@/components/ds";
import { useSpotlight } from "@/components/ds/spotlight";
import { StatTile } from "@/components/staff/customers-kit";
import { LedgerCatchUp } from "@/components/staff/ledger-catch-up";
import { LedgerCheckPanel } from "@/components/staff/ledger-check";
import { Button, EmptyState, ErrorState, LoadingState } from "@/components/staff/kit";
import { useWorkspace } from "@/components/workspace-provider";
import { fetchFinanceDesk, type DeskJournal, type FinanceDesk } from "@/features/staff-portal/api";
import { ApiError, fetchPayouts, fetchReconciliations, upsertFinanceConfig, type PayoutRecord, type ReconciliationRecord } from "@/lib/api";
import { formatCount } from "@/lib/format/count";
import {
  ACCOUNT_TYPE_ABOUT,
  ACCOUNT_TYPE_LABEL,
  ACCOUNT_TYPES,
  CHECK_LABEL,
  journalStatusLabel,
  journalWords,
  payoutChanges,
  payoutFormFrom,
  type PayoutForm,
} from "@/lib/finance-view";

const M = ({ v, c, className }: { v: number; c: string; className?: string }) => (
  <Money value={{ amount_minor: v, currency_code: c }} minorDigits="always" className={className} />
);

const TYPE_ICON = { ASSET: Wallet, LIABILITY: Scale, REVENUE: Landmark, EXPENSE: BookOpen } as const;

function Journal({ j, i }: { j: DeskJournal; i: number }) {
  const debits = j.lines.filter((l) => l.direction === "DEBIT");
  const credits = j.lines.filter((l) => l.direction === "CREDIT");
  return (
    <details className="fin-journal cx-rise" style={{ "--i": Math.min(i, 12) } as React.CSSProperties}>
      <summary className="cr-focus">
        <span className="fin-journal-what">
          <span className="font-semibold">{journalWords(j.type, j.source_type)}</span>
          <span className="cx-quiet">
            {j.source_module.toLowerCase()} · <span className="cx-mono">{j.id.slice(0, 8)}</span>
            {j.reversal_of_id ? " · reverses an earlier journal" : ""}
          </span>
        </span>
        <DateTime value={j.occurred_at} className="fin-journal-when" />
        <span className="fin-journal-status" data-status={j.status}>
          {journalStatusLabel(j.status)}
        </span>
        <M v={j.amount_minor} c={j.currency_code} className="fin-journal-amount" />
        <ChevronDown aria-hidden="true" className="fin-chev" />
      </summary>
      <div className="fin-t">
        <div>
          <p className="fin-t-head">Debit</p>
          {debits.map((l, n) => (
            <p key={n} className="fin-t-line">
              <span>
                <span className="cx-mono">{l.account_code}</span> {l.account_name}
              </span>
              <M v={l.amount_minor} c={l.currency_code} />
            </p>
          ))}
        </div>
        <div>
          <p className="fin-t-head">Credit</p>
          {credits.map((l, n) => (
            <p key={n} className="fin-t-line">
              <span>
                <span className="cx-mono">{l.account_code}</span> {l.account_name}
              </span>
              <M v={l.amount_minor} c={l.currency_code} />
            </p>
          ))}
        </div>
      </div>
    </details>
  );
}

function Settings({ desk, onSaved }: { desk: FinanceDesk; onSaved: () => void }) {
  const saved = useMemo(() => payoutFormFrom(desk.config), [desk.config]);
  const [form, setForm] = useState<PayoutForm>(saved);
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm(saved), [saved]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setDone(null);
    const { writes, problem: why } = payoutChanges(form, saved);
    setProblem(why);
    if (why) return;
    if (!writes.length) {
      setDone("Nothing changed.");
      return;
    }
    setBusy(true);
    try {
      for (const w of writes) await upsertFinanceConfig(w);
      setDone("Saved.");
      onSaved();
    } catch (err) {
      setProblem(err instanceof ApiError ? err.message : "Saving failed.");
    } finally {
      setBusy(false);
    }
  }

  const tax = desk.config.tax_rate_bps;
  return (
    <section className="cx-glass cr-cut cx-pad" aria-labelledby="fin-settings">
      <button type="button" className="cx-ghost cr-cut cr-focus" aria-expanded={open} aria-controls="fin-settings-body" onClick={() => setOpen(!open)}>
        <ChevronDown aria-hidden="true" className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} />
        <span id="fin-settings">Payout settings</span>
        <span className="cx-quiet">
          {saved.minimum ? `minimum ৳${saved.minimum}` : "minimum not set"} · {saved.schedule || "schedule not set"}
        </span>
      </button>
      <div id="fin-settings-body" className="cx-fold" data-open={open || undefined}>
        <div inert={!open}>
          <form className="mt-3 grid gap-3 md:grid-cols-3" onSubmit={(e) => void submit(e)}>
            <p className="cx-quiet md:col-span-3">
              Payouts stay blocked until these are set for this workspace. Amounts in taka. Only staff who may post to the ledger can save.
            </p>
            <Field label="Minimum payout (৳)">
              {(c) => <Input {...c} inputMode="decimal" value={form.minimum} onChange={(e) => setForm({ ...form, minimum: e.target.value })} placeholder="Not set" />}
            </Field>
            <Field label="Second approver from (৳)">
              {(c) => <Input {...c} inputMode="decimal" value={form.second} onChange={(e) => setForm({ ...form, second: e.target.value })} placeholder="Not set" />}
            </Field>
            <Field label="Schedule">
              {(c) => <Input {...c} value={form.schedule} onChange={(e) => setForm({ ...form, schedule: e.target.value })} placeholder="Not set" />}
            </Field>
            <p className="cx-quiet md:col-span-3">
              Tax rate: {tax && tax.int_value !== null ? `${tax.int_value} basis points` : "not set"} (an open decision; not changed here).
            </p>
            {problem ? (
              <p className="fin-problem md:col-span-3" role="alert">
                <CircleAlert aria-hidden="true" className="size-4" /> {problem}
              </p>
            ) : null}
            {done ? (
              <p className="cx-quiet md:col-span-3" role="status">
                {done}
              </p>
            ) : null}
            <div className="md:col-span-3">
              <Button type="submit" disabled={busy}>
                {busy ? "Saving" : "Save settings"}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}

export function FinanceDeskView({
  desk,
  payouts,
  mismatches,
  workspace,
  onRefresh,
  refreshing,
  catchUp,
  check,
}: {
  desk: FinanceDesk;
  payouts: PayoutRecord[];
  mismatches: ReconciliationRecord[];
  workspace: string;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** The sample board's own report; the page itself asks the API. */
  catchUp?: Pick<ComponentProps<typeof LedgerCatchUp>, "load" | "add">;
  check?: ComponentProps<typeof LedgerCheckPanel>["load"];
}) {
  const spotRef = useSpotlight<HTMLDivElement>();
  const [showEmpty, setShowEmpty] = useState(false);
  const gap = desk.ledger_gap;
  // Stays up after the last past sale is added, so its result can be read.
  const [hadPast] = useState(gap.music_sales > gap.recorded);
  const waiting = desk.payment_checks.find((c) => c.status === "SUBMITTED")?.count ?? 0;
  const accounts = desk.accounts.filter((a) => showEmpty || a.by_currency.length);
  const unmatched = mismatches.filter((m) => m.status !== "MATCHED").length;

  return (
    <div className="cx fin" data-module="finance" ref={spotRef}>
      <header className="cx-head">
        <div>
          <p className="cx-eyebrow">Money · Finance</p>
          <h1 className="cx-title">Finance</h1>
          <p className="cx-lede">
            The ledger for {workspace}: what each account holds, every journal with its debits and credits, payouts and reconciliation. Every amount comes from
            the ledger.
          </p>
        </div>
        <div className="inc-head-side">
          {onRefresh ? (
            <button type="button" className="cx-ghost cr-cut cr-focus" onClick={onRefresh} disabled={refreshing}>
              <RefreshCw aria-hidden="true" className={`size-4 ${refreshing ? "animate-spin" : ""}`} /> Refresh
            </button>
          ) : null}
          <span className="cx-quiet">
            Read <DateTime value={desk.generated_at} />
          </span>
        </div>
      </header>

      <Link href="/staff/income" className="fin-income cx-glass cr-cut cr-focus" data-spot>
        <span className="fin-income-mark" aria-hidden="true">
          <Landmark />
        </span>
        <span>
          <span className="font-semibold">Corner Room income</span>
          <span className="cx-quiet block">How and what Corner Room earns from every source, sale by sale, with milestones.</span>
        </span>
        <ArrowRight aria-hidden="true" className="fin-income-go" />
      </Link>

      {hadPast || gap.music_sales > gap.recorded ? <LedgerCatchUp recorded={gap.recorded} total={gap.music_sales} onAdded={onRefresh} {...catchUp} /> : null}

      <div className="cx-tiles" style={{ "--cx-cols": 4 } as React.CSSProperties}>
        {ACCOUNT_TYPES.map((t, i) => {
          const Icon = TYPE_ICON[t];
          const rows = desk.type_totals[t] ?? [];
          return (
            <StatTile
              key={t}
              label={ACCOUNT_TYPE_LABEL[t]}
              value={
                rows.length ? (
                  <span className="grid">
                    {rows.map((r) => (
                      <M key={r.currency_code} v={r.balance_minor} c={r.currency_code} />
                    ))}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-2">
                    <Icon aria-hidden="true" className="size-4 opacity-60" /> Nothing yet
                  </span>
                )
              }
              hint={ACCOUNT_TYPE_ABOUT[t]}
              style={{ "--i": i } as React.CSSProperties}
            />
          );
        })}
      </div>

      <LedgerCheckPanel stamp={desk.generated_at} load={check} />

      <section className="cx-glass cr-cut cx-pad" aria-labelledby="fin-accounts" data-spot>
        <div className="cx-section-title">
          <h2 id="fin-accounts">Accounts</h2>
          <label className="fin-toggle">
            <input type="checkbox" checked={showEmpty} onChange={(e) => setShowEmpty(e.target.checked)} /> Show accounts with nothing in them
          </label>
        </div>
        {accounts.length ? (
          <div className="overflow-x-auto" role="region" aria-label="Accounts" tabIndex={0}>
            <table className="inc-table fin-accounts">
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Type</th>
                  <th className="num">Debited</th>
                  <th className="num">Credited</th>
                  <th className="num">Balance</th>
                  <th className="num">Entries</th>
                </tr>
              </thead>
              <tbody>
                {accounts.flatMap((a) =>
                  (a.by_currency.length ? a.by_currency : [null]).map((c, n) => (
                    <tr key={`${a.id}-${c?.currency_code ?? "none"}`} data-empty={!c || undefined}>
                      <td>
                        {n === 0 ? (
                          <>
                            <span className="cx-mono">{a.code}</span> <span className="font-semibold">{a.name}</span>
                            {a.provisional ? <span className="cx-quiet block">Provisional name</span> : null}
                          </>
                        ) : null}
                      </td>
                      <td>{n === 0 ? ACCOUNT_TYPE_LABEL[a.type] ?? a.type : null}</td>
                      <td className="num">{c ? <M v={c.debit_minor} c={c.currency_code} /> : <span className="cx-quiet">None</span>}</td>
                      <td className="num">{c ? <M v={c.credit_minor} c={c.currency_code} /> : <span className="cx-quiet">None</span>}</td>
                      <td className="num font-semibold">{c ? <M v={c.balance_minor} c={c.currency_code} /> : <span className="cx-quiet">None</span>}</td>
                      <td className="num">{c ? formatCount(c.entries) : "0"}</td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState message="Nothing has been posted to this workspace's ledger yet" />
        )}
      </section>

      <section className="cx-glass cr-cut cx-pad" aria-labelledby="fin-journals" data-spot>
        <div className="cx-section-title">
          <h2 id="fin-journals">Journals</h2>
          <span className="cx-quiet">
            {formatCount(desk.journal_counts.total)} in all · {formatCount(desk.journal_counts.posted)} posted
            {desk.journal_counts.total > desk.journals.length ? ` · the newest ${formatCount(desk.journals.length)} shown` : ""}
          </span>
        </div>
        {Object.keys(desk.journal_counts.by_type).length ? (
          <p className="cx-chips !px-0">
            {Object.entries(desk.journal_counts.by_type).map(([kind, n]) => (
              <span key={kind} className="cx-chip cr-cut">
                {journalWords(kind)} <span className="cx-chip-count">{formatCount(n)}</span>
              </span>
            ))}
          </p>
        ) : null}
        {desk.journals.length ? (
          <div className="fin-journals">
            {desk.journals.map((j, i) => (
              <Journal key={j.id} j={j} i={i} />
            ))}
          </div>
        ) : (
          <EmptyState message="No journals yet" />
        )}
      </section>

      <div className="cx-grid-2">
        <section className="cx-glass cr-cut cx-pad" aria-labelledby="fin-checks" data-spot>
          <h2 id="fin-checks" className="cx-section-title">
            Payment checks <span className="cx-quiet">across Corner Room</span>
          </h2>
          <ul className="cx-mini">
            {(["SUBMITTED", "CONFIRMED", "REJECTED"] as const).map((s) => (
              <li key={s}>
                <span>{CHECK_LABEL[s]}</span>
                <span className="font-semibold">{formatCount(desk.payment_checks.find((c) => c.status === s)?.count ?? 0)}</span>
              </li>
            ))}
          </ul>
          <Link href="/staff/commerce" className="cx-ghost cr-cut cr-focus mt-3 inline-flex">
            {waiting ? `Check the ${formatCount(waiting)} waiting` : "Open Commerce"} <ArrowRight aria-hidden="true" className="size-4" />
          </Link>
        </section>
        <section className="cx-glass cr-cut cx-pad" aria-labelledby="fin-payouts" data-spot>
          <h2 id="fin-payouts" className="cx-section-title">
            Payouts <span className="cx-quiet">{formatCount(payouts.length)}</span>
          </h2>
          {payouts.length === 0 ? (
            <EmptyState message="No payouts yet" />
          ) : (
            <ul className="cx-mini">
              {payouts.map((row) => (
                <li key={row.id}>
                  <span className="flex items-center gap-2">
                    <StatusChip value={row.status} />
                    <span className="cx-quiet">{row.provider}</span>
                  </span>
                  <M v={row.amount_minor} c={row.currency_code} className="font-semibold" />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="cx-glass cr-cut cx-pad" aria-labelledby="fin-recon" data-spot>
        <h2 id="fin-recon" className="cx-section-title">
          Reconciliation{" "}
          <span className="cx-quiet">
            {mismatches.length ? `${formatCount(unmatched)} not matched · ` : ""}mismatches are shown, never fixed by themselves
          </span>
        </h2>
        {mismatches.length === 0 ? (
          <EmptyState message="No reconciliation rows" />
        ) : (
          <ul className="cx-mini">
            {mismatches.map((row) => (
              <li key={row.id} className="flex-wrap">
                <span className="grid gap-1">
                  <StatusChip value={row.status} />
                  {row.notes ? <span className="cx-quiet">{row.notes}</span> : null}
                </span>
                <span className="grid justify-items-end text-right text-xs">
                  <span>
                    Expected <M v={row.expected_amount_minor} c={row.currency_code} className="font-semibold" />
                  </span>
                  <span className="text-fg-muted">
                    Actual {row.actual_amount_minor !== null ? <M v={row.actual_amount_minor} c={row.currency_code} /> : "Not received yet"}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Settings desk={desk} onSaved={onRefresh ?? (() => undefined)} />
    </div>
  );
}

/** Loads everything the Finance page shows for the chosen workspace. */
export function FinanceDesk() {
  const { currentOrg } = useWorkspace();
  const [desk, setDesk] = useState<FinanceDesk | null>(null);
  const [payouts, setPayouts] = useState<PayoutRecord[]>([]);
  const [mismatches, setMismatches] = useState<ReconciliationRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!currentOrg) return;
    setBusy(true);
    setError(null);
    try {
      const [d, p, r] = await Promise.all([fetchFinanceDesk(), fetchPayouts(), fetchReconciliations()]);
      setDesk(d);
      setPayouts(p);
      setMismatches(r);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? "Finance is for staff who may read finance in this workspace."
          : err instanceof ApiError
            ? err.message
            : "Finance could not be loaded.",
      );
    } finally {
      setBusy(false);
    }
  }, [currentOrg]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!currentOrg) return <EmptyState message="Select a workspace" />;
  if (error && !desk) return <ErrorState title="Finance" message={error} />;
  if (!desk) return <LoadingState label="Loading finance" />;
  return (
    <>
      {error ? <ErrorState title="Refresh failed" message={error} /> : null}
      <FinanceDeskView desk={desk} payouts={payouts} mismatches={mismatches} workspace={currentOrg.name} onRefresh={() => void load()} refreshing={busy} />
    </>
  );
}
