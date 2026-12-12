"use client";

/*
 * Past music sales for the ledger (owner, 2026-12-06, D-LEDGER-MUSIC-01, stage 3). Sales made
 * before the ledger booked music are reported first, worked out by the API with the same entries
 * it would book and written nowhere; staff who may post then add them, after a confirmation, a
 * batch at a time. Used by the Finance page and the sample board /theme-kit/income?view=finance.
 */

import { useState } from "react";
import { BookOpenCheck, CircleAlert, CircleCheck } from "lucide-react";

import { DateTime, Money } from "@/components/ds";
import { Dialog } from "@/components/ds/dialog";
import { StatTile } from "@/components/staff/customers-kit";
import { Button } from "@/components/staff/kit";
import { addPastSales, fetchCatchUp, type CatchUpReport, type CatchUpResult } from "@/features/staff-portal/api";
import { ApiError } from "@/lib/api/client";
import { catchUpMonth, catchUpNotes } from "@/lib/finance-view";
import { formatCount } from "@/lib/format/count";

const M = ({ v, c }: { v: number; c: string }) => <Money value={{ amount_minor: v, currency_code: c }} minorDigits="always" />;

const why = (err: unknown, fallback: string) => (err instanceof ApiError ? err.message : fallback);

export function LedgerCatchUp({
  recorded,
  total,
  onAdded,
  load = fetchCatchUp,
  add = addPastSales,
}: {
  recorded: number;
  total: number;
  onAdded?: () => void;
  load?: () => Promise<CatchUpReport>;
  add?: () => Promise<CatchUpResult>;
}) {
  const [report, setReport] = useState<CatchUpReport | null>(null);
  const [busy, setBusy] = useState<"report" | "adding" | null>(null);
  const [sure, setSure] = useState(false);
  const [progress, setProgress] = useState(0);
  const [done, setDone] = useState<{ added: number; failed: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function see() {
    setBusy("report");
    setProblem(null);
    setDone(null);
    try {
      setReport(await load());
    } catch (err) {
      setProblem(why(err, "The report could not be made."));
    } finally {
      setBusy(null);
    }
  }

  async function addAll() {
    setSure(false);
    setBusy("adding");
    setProblem(null);
    setProgress(0);
    let added = 0;
    let failed = 0;
    try {
      for (;;) {
        const step = await add();
        added += step.added;
        failed = step.failed;
        setProgress(added);
        if (step.remaining === 0 || step.added === 0) break;
      }
      setDone({ added, failed });
      setReport(null);
    } catch (err) {
      setProblem(`${why(err, "Adding stopped.")} ${formatCount(added)} orders were added; nothing is added twice, so it is safe to go on.`);
      setReport(null);
    } finally {
      setBusy(null);
      onAdded?.();
    }
  }

  return (
    <section className="cx-glass cr-cut cx-pad fin-past" aria-labelledby="fin-past" data-spot>
      <div className="cx-section-title">
        <h2 id="fin-past">Past music sales</h2>
        <span className="cx-quiet">
          {formatCount(recorded)} of {formatCount(total)} recorded in the ledger
        </span>
      </div>
      <p className="fin-past-lede">
        New music sales are recorded as they are paid. The earlier ones can be added with their own dates. See the report first: it writes nothing.
      </p>

      {done ? (
        <p className="fin-past-done" role="status">
          <CircleCheck aria-hidden="true" className="size-4" /> {formatCount(done.added)} {done.added === 1 ? "order" : "orders"} added to the ledger.
          {done.failed ? ` ${formatCount(done.failed)} could not be added and were left as they were.` : ""}
        </p>
      ) : null}
      {problem ? (
        <p className="fin-problem" role="alert">
          <CircleAlert aria-hidden="true" className="size-4" /> {problem}
        </p>
      ) : null}

      {busy === "adding" ? (
        <p className="cx-quiet" role="status">
          Adding past sales: {formatCount(progress)} orders so far. Keep this page open.
        </p>
      ) : report ? (
        report.orders === 0 ? (
          <>
            <p className="cx-quiet">This workspace has no past sales to add.</p>
            <Notes report={report} />
          </>
        ) : (
          <>
            {report.by_currency.map((c) => (
              <div key={c.currency_code} className="fin-past-currency">
                <div className="cx-tiles" style={{ "--cx-cols": 5 } as React.CSSProperties}>
                  <StatTile label="Fans paid" value={<M v={c.sales_minor} c={c.currency_code} />} hint={`${formatCount(c.sales)} sales`} />
                  <StatTile label="Refunded" value={<M v={c.refunds_minor} c={c.currency_code} />} hint="Given back" />
                  <StatTile label="Music revenue" value={<M v={c.revenue_minor} c={c.currency_code} />} hint="After refunds" />
                  <StatTile label="Held" value={<M v={c.held_minor} c={c.currency_code} />} hint="Until release day" />
                  <StatTile label="Owed to artists" value={<M v={c.owed_minor} c={c.currency_code} />} hint="At their rates" />
                </div>
                <div className="overflow-x-auto" role="region" aria-label={`Past sales by month, ${c.currency_code}`} tabIndex={0}>
                  <table className="inc-table fin-past-table">
                    <thead>
                      <tr>
                        <th>Month</th>
                        <th className="num">Sales</th>
                        <th className="num">Fans paid</th>
                        <th className="num">Refunded</th>
                        <th className="num">Out on release day</th>
                        <th className="num">Owed to artists</th>
                      </tr>
                    </thead>
                    <tbody>
                      {c.months.map((m) => (
                        <tr key={m.month}>
                          <td className="font-semibold">{catchUpMonth(m.month)}</td>
                          <td className="num">{formatCount(m.sales)}</td>
                          <td className="num">
                            <M v={m.sales_minor} c={c.currency_code} />
                          </td>
                          <td className="num">
                            <M v={m.refunds_minor} c={c.currency_code} />
                          </td>
                          <td className="num">
                            <M v={m.released_minor} c={c.currency_code} />
                          </td>
                          <td className="num">
                            <M v={m.owed_minor} c={c.currency_code} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
            <Notes report={report} />
            <div className="fin-past-act">
              {report.can_add ? (
                <Button type="button" onClick={() => setSure(true)}>
                  Add {formatCount(report.sales)} {report.sales === 1 ? "sale" : "sales"} to the ledger
                </Button>
              ) : (
                <p className="cx-quiet">Only staff who may post to the ledger can add these.</p>
              )}
              <span className="cx-quiet">
                {report.first_at && report.last_at ? (
                  <>
                    <DateTime value={report.first_at} format="date" /> to <DateTime value={report.last_at} format="date" /> ·{" "}
                  </>
                ) : null}
                {formatCount(report.entries)} entries
              </span>
            </div>
          </>
        )
      ) : recorded >= total ? (
        <p className="cx-quiet">Every paid music sale is in the ledger.</p>
      ) : (
        <button type="button" className="cx-ghost cr-cut cr-focus" onClick={() => void see()} disabled={busy === "report"}>
          <BookOpenCheck aria-hidden="true" className="size-4" /> {busy === "report" ? "Working out the report" : "See what would be added"}
        </button>
      )}

      <Dialog
        open={sure}
        onClose={() => setSure(false)}
        title="Add these past sales to the ledger?"
        description="Ledger entries can't be deleted afterwards, only corrected with new ones."
        footer={
          <>
            <button type="button" className="cx-ghost cr-cut cr-focus" onClick={() => setSure(false)}>
              Not now
            </button>
            <Button type="button" onClick={() => void addAll()}>
              Add them
            </Button>
          </>
        }
      >
        {report ? (
          <p>
            {formatCount(report.sales)} {report.sales === 1 ? "sale" : "sales"} in {formatCount(report.orders)} {report.orders === 1 ? "order" : "orders"}, with their
            refunds, release days and artists&apos; shares, each on its own date. No money moves and nobody is emailed.
          </p>
        ) : null}
      </Dialog>
    </section>
  );
}

function Notes({ report }: { report: CatchUpReport }) {
  const notes = catchUpNotes(report);
  if (!notes.length) return null;
  return (
    <ul className="fin-past-notes">
      {notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  );
}
