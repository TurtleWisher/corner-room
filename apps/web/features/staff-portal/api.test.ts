import { afterEach, describe, expect, it, vi } from "vitest";

import { addStaffAccount, changeStaffAccount, endArtistRate, setArtistRate } from "./api";

/*
 * Live, 2026-12-02: saving a royalty rate failed with a 500 because these calls sent their JSON
 * without saying so, and the API could not read the body. Every call that sends a body must name
 * it as JSON.
 */

function sentHeaders(): Record<string, string>[] {
  const calls = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls;
  return calls.map(([, init]) => (init as RequestInit).headers as Record<string, string>);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("staff portal calls that send a body", () => {
  it("say the body is JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } })),
    );
    await setArtistRate("a1", { share_bps: 7000, cover_earlier: true, scope_type: "RELEASE", scope_id: "r1", collectible_cost_minor: 15000 });
    await endArtistRate("a1", { scope_type: "ALL", scope_id: null }, "ended");
    await addStaffAccount({ email: "staff@example.com", level: "STAFF", areas: ["catalog"] });
    await changeStaffAccount("u1", { level: "ADMIN", areas: [] });

    const headers = sentHeaders();
    expect(headers).toHaveLength(4);
    for (const h of headers) expect(h["Content-Type"]).toBe("application/json");
  });
});
