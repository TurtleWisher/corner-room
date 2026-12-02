import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { RoyaltyRatesBoard } from "./board";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Royalty rates · Corner Room", robots: { index: false, follow: false } };

/* Royalties > Artist rates (D-ROYALTY-RATE-01, -02) in the staff world. Developer reference only
 * (hidden in production unless CR_THEME_KIT=1). Every value is SAMPLE CONTENT. */
export default function RoyaltyRatesKitPage() {
  if (process.env.NODE_ENV === "production" && process.env.CR_THEME_KIT !== "1") notFound();
  return (
    <main id="main" data-theme="staff" className="cr-scope min-h-dvh">
      <div className="st-page mx-auto max-w-[88rem] px-4 py-6 md:px-8 md:py-8">
        <RoyaltyRatesBoard />
      </div>
    </main>
  );
}
