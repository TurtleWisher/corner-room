"use client";

/*
 * Finance (redesigned 2026-11-27 with Commerce and Customers, D-CUSTOMERS-03; made to work with
 * real details 2026-12-06, D-INCOME-01): the workspace's ledger accounts and balances, journals
 * with their lines, payment checks, payouts, reconciliation and payout settings
 * (components/staff/finance-desk.tsx), with a way through to Corner Room income.
 */

import { FinanceDesk } from "@/components/staff/finance-desk";
import { Protected } from "@/components/staff/kit";

export default function StaffFinancePage() {
  return (
    <Protected>
      <FinanceDesk />
    </Protected>
  );
}
