import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";

/**
 * Regression test for the guest/password sign-in root cause:
 * the self-issued Convex Auth provider validates tokens via OIDC discovery
 * at `${domain}/.well-known/openid-configuration`. That route is only served
 * on the *.convex.site host — the *.convex.cloud host returns 404, which made
 * EVERY token validation fail (guest button broken on all devices).
 */
describe("auth.config self-issued provider domain", () => {
  const ORIGINAL_ENV = { ...process.env };

  beforeEach(() => {
    delete process.env.CONVEX_SITE_URL;
    delete process.env.SITE_URL;
    delete process.env.CONVEX_CLOUD_URL;
  });

  afterEach(() => {
    process.env.CONVEX_SITE_URL = ORIGINAL_ENV.CONVEX_SITE_URL;
    process.env.SITE_URL = ORIGINAL_ENV.SITE_URL;
    process.env.CONVEX_CLOUD_URL = ORIGINAL_ENV.CONVEX_CLOUD_URL;
    // Reset module cache so each test re-evaluates the config with fresh env.
    vi.resetModules();
  });

  it("never uses a .convex.cloud domain when CONVEX_SITE_URL is unset", async () => {
    process.env.CONVEX_CLOUD_URL = "https://calculating-caiman-257.convex.cloud";
    const mod = await import("../convex/auth.config");
    const domain = (mod.default as { providers: { domain: string }[] }).providers[0].domain;
    expect(domain).not.toContain(".convex.cloud");
  });

  it("derives the .convex.site host from CONVEX_CLOUD_URL", async () => {
    process.env.CONVEX_CLOUD_URL = "https://calculating-caiman-257.convex.cloud";
    const mod = await import("../convex/auth.config");
    const domain = (mod.default as { providers: { domain: string }[] }).providers[0].domain;
    expect(domain).toBe("https://calculating-caiman-257.convex.site");
  });

  it("prefers CONVEX_SITE_URL when set", async () => {
    process.env.CONVEX_SITE_URL = "https://example.convex.site";
    const mod = await import("../convex/auth.config");
    const domain = (mod.default as { providers: { domain: string }[] }).providers[0].domain;
    expect(domain).toBe("https://example.convex.site");
  });

  it("falls back to the known deployment's .convex.site host", async () => {
    const mod = await import("../convex/auth.config");
    const domain = (mod.default as { providers: { domain: string }[] }).providers[0].domain;
    expect(domain).toMatch(/\.convex\.site$/);
  });
});

