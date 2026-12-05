import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { IncomeBoard } from "./board";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Income and finance · Corner Room", robots: { index: false, follow: false } };

/* Money > Income and Finance (D-INCOME-01) in the staff world. Developer reference only (hidden in
 * production unless CR_THEME_KIT=1). Every value is SAMPLE CONTENT. ?view=finance shows Finance. */
export default async function IncomeKitPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  if (process.env.NODE_ENV === "production" && process.env.CR_THEME_KIT !== "1") notFound();
  const { view } = await searchParams;
  return (
    <main id="main" data-theme="staff" className="cr-scope min-h-dvh">
      <div className="st-page mx-auto max-w-[88rem] px-4 py-6 md:px-8 md:py-8">
        <IncomeBoard view={view === "finance" ? "finance" : "income"} />
      </div>
    </main>
  );
}
