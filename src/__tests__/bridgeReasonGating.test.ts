/**
 * BRIDGE DIAGNOSIS GATING
 *
 * The bridge's reason text names deployment env vars and Render service state
 * ("Render has suspended the bridge service…", "WA_SHARED_SECRET not set…").
 * `bridgeHealth` is a PUBLIC action — no auth — so that text must never ride
 * along with it. Only the password-gated `getBridgeStatus` may return it.
 *
 * The public side runs the real handler. The gated side cannot be executed
 * end-to-end here: `requireAdminPassword` compares against a hardcoded SHA-256
 * hash, so a test cannot mint a valid password, and mocking the gate would
 * stop testing the gate. Those assertions read the source instead, which is
 * how the rest of the waRouter contracts are pinned.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as waRouter from "../convex/waRouter";

/** action() keeps the raw function on `_handler` — same seam the HTTP router uses. */
function rawHandler(fn: unknown): (ctx: unknown, args: unknown) => Promise<any> {
  return ((fn as any)?._handler ?? fn) as (ctx: unknown, args: unknown) => Promise<any>;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("public bridgeHealth never leaks the reason text", () => {
  it("a suspended bridge reports reachability only — 4 fields, no reason", async () => {
    vi.stubEnv("WA_BRIDGE_URL", "https://bridge.test");
    vi.stubEnv("WA_SHARED_SECRET", "shared");
    vi.stubGlobal(
      "fetch",
      async () =>
        new Response("<html><title>Service Suspended</title></html>", {
          status: 503,
          headers: { "content-type": "text/html" },
        }),
    );

    const out = await rawHandler(waRouter.bridgeHealth)({}, {});

    // This is the exact payload that WOULD carry "Render has suspended the
    // bridge service…" if the gating ever regressed.
    expect(out).toEqual({
      configured: true,
      paired: false,
      queue: 0,
      dedupeSupported: false,
    });
    expect("reason" in out).toBe(false);
  });
});

describe("getBridgeStatus keeps the diagnosis behind the admin password", () => {
  it("refuses a caller without the password", async () => {
    await expect(
      rawHandler(waRouter.getBridgeStatus)({}, { adminPassword: "not-the-password" }),
    ).rejects.toThrow(/Unauthorized/);
  });

  it("returns the probe verbatim, so reason rides along with the admin answer", () => {
    const src = readFileSync(resolve(__dirname, "../convex/waRouter.ts"), "utf8");

    const probe = src.slice(src.indexOf("async function bridgeHealthHandler"));
    expect(probe.slice(0, 1_000)).toContain("reason: string;");

    const gated = src.slice(src.indexOf("export const getBridgeStatus"));
    expect(gated).toContain("...h");
  });
});
