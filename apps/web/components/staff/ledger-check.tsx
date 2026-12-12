"use client";

/*
 * Does the ledger agree with Income? (owner, 2026-12-06, D-LEDGER-MUSIC-01, stage 4.) For music
 * across Corner Room: fans' money and what is owed to artists, Income beside the ledger, with every
 * known reason for a difference and the orders that have none; then the money held for music that
 * isn't out, by release. The API compares (GET /staff/finance/check); this only shows it. Asked
 * again whenever the Finance page refreshes.
 */

import Link from "next/link";
import { useEffect, useState } from "react";
import { CircleAlert, CircleCheck, Hourglass, Info } from "lucide-react";

import { DateTime, Money } from "@/components/ds";
import { fetchLedgerCheck, type LedgerCheck, type LedgerComparison } from "@/features/staff-portal/api";
import { ApiError } from "@/lib/api/client";
import { checkReason, checkSummary, orderReason, VERDICT_LABEL } from "@/lib/finance-view";
import { formatCount } from "@/lib/format/count";

const M = ({ v, c, className }: { v: number; c: string; className?: string }) => (
  <Money value={{ amount_minor: v, currency_code: c }} minorDigits="always" className={className} />
);

const ICON = { AGREES: CircleCheck, EXPLAINED: Info, DIFFERS: CircleAlert } as const;

function Side({ title, left, right, side, currency }: { title: string; left: string; right: string; side: LedgerComparison; currency: string }) {
  const Icon = ICON[side.verdict] ?? Info;
  return (
    <div className="fin-check-side" data-verdict={side.verdict}>
      <p className="fin-check-title">
        <span>{title}</span>
        <span className="fin-verdict" data-verdict={side.verdict}>
          <Icon aria-hidden="true" /> {VERDICT_LABEL[side.verdict] ?? side.verdict}
        </span>
      </p>
      <dl className="fin-check-pair">
        <div>
          <dt>{left}</dt>
          <dd>
            <M v={side.income_minor} c={currency} />
          </dd>
        </div>
        <div>
          <dt>{right}</dt>
          <dd>
            <M v={side.ledger_minor} c={currency} />
          </dd>
        </div>
      </dl>
      {side.reasons.length ? (
        <ul className="fin-check-reasons">
          {side.reasons.map((r) => (
            <li key={r.reason}>
              <span>{checkReason(r.reason)}</span>
              <M v={r.amount_minor} c={currency} />
            </li>
          ))}
        </ul>
      ) : null}
      {side.orders.length ? (
        <div>
          <p className="fin-check-look">
            {formatCount(side.orders_total)} {side.orders_total === 1 ? "order" : "orders"} to look at
            {side.orders_total > side.orders.length ? `, the largest ${formatCount(side.orders.length)} shown` : ""}
          </p>
          <ul className="fin-check-reasons">
            {side.orders.map((o) => (
              <li key={o.order_id}>
                <span>
                  <span className="cx-mono">{o.order_id.slice(0, 8)}</span> {orderReason(o.reason)}
                </span>
                <span>
                  <M v={o.income_minor} c={currency} /> and <M v={o.ledger_minor} c={currency} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

export function LedgerCheckPanel({ stamp, load = fetchLedgerCheck }: { stamp: string; load?: () => Promise<LedgerCheck> }) {
  const [check, setCheck] = useState<LedgerCheck | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    load()
      .then((c) => {
        if (!live) return;
        setCheck(c);
        setProblem(null);
      })
      .catch((err: unknown) => {
        if (live) setProblem(err instanceof ApiError ? err.message : "The check could not be made.");
      });
    return () => {
      live = false;
    };
    // `load` is a constant on the page and on the board; a new stamp means the page was refreshed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stamp]);

  const summary = check ? checkSummary(check) : null;
  const Icon = summary ? ICON[summary.verdict] : Info;

  return (
    <section className="cx-glass cr-cut cx-pad fin-check" aria-labelledby="fin-check" data-spot>
      <div className="cx-section-title">
        <h2 id="fin-check">Ledger and Income</h2>
        <span className="cx-quiet">Music across Corner Room</span>
      </div>
      {problem ? (
        <p className="fin-problem" role="alert">
          <CircleAlert aria-hidden="true" className="size-4" /> {problem}
        </p>
      ) : null}
      {!check || !summary ? (
        problem ? null : (
          <p className="cx-quiet" role="status">
            Comparing every music sale
          </p>
        )
      ) : (
        <>
          <p className="fin-check-sum" data-verdict={summary.verdict} role="status">
            <Icon aria-hidden="true" /> <span>{summary.text}</span>
          </p>
          {check.by_currency.length ? (
            check.by_currency.map((c) => (
              <div key={c.currency_code} className="fin-check-sides">
                <Side title="Fans' money, after refunds" left="Income" right="Ledger: revenue and held" side={c.money} currency={c.currency_code} />
                <Side title="Owed to artists" left="Income" right="Ledger: royalty owed" side={c.shares} currency={c.currency_code} />
              </div>
            ))
          ) : (
            <p className="cx-quiet">No music sales yet.</p>
          )}
          {check.held.length ? (
            <div>
              <p className="fin-check-look">
                <Hourglass aria-hidden="true" /> Held until the music is out
              </p>
              <ul className="fin-check-reasons">
                {check.held.map((h) => (
                  <li key={`${h.subject_id}-${h.currency_code}`}>
                    <span>
                      <Link href={h.subject_type === "RELEASE" ? `/releases/${h.subject_id}` : `/tracks/${h.subject_id}`} className="cr-focus font-semibold">
                        {h.title ?? "Untitled"}
                      </Link>{" "}
                      <span className="cx-quiet">
                        {h.act ? `${h.act} · ` : ""}
                        {formatCount(h.orders)} {h.orders === 1 ? "order" : "orders"} · {h.release_at ? <DateTime value={h.release_at} format="date" /> : "no release date yet"}
                      </span>
                    </span>
                    <M v={h.held_minor} c={h.currency_code} className="font-semibold" />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
