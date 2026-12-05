import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { CreditsBoard } from "./board";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Song credits · Corner Room", robots: { index: false, follow: false } };

/* A song's credits editor in both portals (D-CREDITS-07). Developer reference only (hidden in
 * production unless CR_THEME_KIT=1). Every value is SAMPLE CONTENT. */
export default function CreditsKitPage() {
  if (process.env.NODE_ENV === "production" && process.env.CR_THEME_KIT !== "1") notFound();
  return <CreditsBoard />;
}
