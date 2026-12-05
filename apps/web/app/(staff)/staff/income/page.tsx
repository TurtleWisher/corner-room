"use client";

/*
 * Corner Room income (owner, 2026-12-06, D-INCOME-01; address /staff/income approved the same
 * day): how and what Corner Room earns from every source, down to each sale
 * (components/staff/income.tsx). Staff who may read finance; the API decides and answers 404 to
 * anyone else.
 */

import { useCallback, useEffect, useState } from "react";

import { IncomeView } from "@/components/staff/income";
import { ErrorState, LoadingState, Protected } from "@/components/staff/kit";
import { fetchIncome, type CornerRoomIncome } from "@/features/staff-portal/api";
import { ApiError } from "@/lib/api/client";

function Income() {
  const [data, setData] = useState<CornerRoomIncome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      setData(await fetchIncome());
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? "Income is for staff who may read finance."
          : err instanceof ApiError
            ? err.message
            : "Income could not be loaded.",
      );
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (error && !data) return <ErrorState title="Corner Room income" message={error} />;
  if (!data) return <LoadingState label="Working out Corner Room's income" />;
  return (
    <>
      {error ? <ErrorState title="Refresh failed" message={error} /> : null}
      <IncomeView data={data} onRefresh={() => void load()} refreshing={busy} />
    </>
  );
}

export default function StaffIncomePage() {
  return (
    <Protected>
      <Income />
    </Protected>
  );
}
