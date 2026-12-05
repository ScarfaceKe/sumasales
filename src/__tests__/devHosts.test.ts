import { describe, expect, it } from "vitest";
import { isDevSandboxHost } from "@/lib/devHosts";

/**
 * The dev/sandbox host list is the gate that keeps dev noise out of the
 * production Sentry project. A FALSE NEGATIVE (prod host classified as dev)
 * would silence real user errors; a FALSE POSITIVE (dev host classified as
 * prod) is what caused the dev-proxy errors in the owner's Sentry inbox.
 * Both directions are pinned here.
 */
describe("isDevSandboxHost", () => {
  it("classifies dev/sandbox hosts as dev", () => {
    // The exact host from the Sentry incident email.
    expect(isDevSandboxHost("5173-c6fb93c7-2712-41c6-8a19-10bebed549e4.daytonaproxy01.net")).toBe(true);
    expect(isDevSandboxHost("daytonaproxy01.net")).toBe(true);
    expect(isDevSandboxHost("daytonaproxy07.net")).toBe(true);
    expect(isDevSandboxHost("sub.daytonaproxy12.net")).toBe(true);

    expect(isDevSandboxHost("myproject.vly.sh")).toBe(true);
    expect(isDevSandboxHost("vly.sh")).toBe(true);

    expect(isDevSandboxHost("app.daytona.io")).toBe(true);
    expect(isDevSandboxHost("daytona.io")).toBe(true);

    expect(isDevSandboxHost("localhost")).toBe(true);
    expect(isDevSandboxHost("sub.localhost")).toBe(true);
    expect(isDevSandboxHost("127.0.0.1")).toBe(true);
    expect(isDevSandboxHost("::1")).toBe(true);

    expect(isDevSandboxHost("192.168.1.50")).toBe(true);
    expect(isDevSandboxHost("10.0.0.2")).toBe(true);
    expect(isDevSandboxHost("172.16.0.1")).toBe(true);
    expect(isDevSandboxHost("172.31.255.255")).toBe(true);
  });

  it("classifies real product hosts as production (never silenced)", () => {
    expect(isDevSandboxHost("sumasales.co.ke")).toBe(false);
    expect(isDevSandboxHost("www.sumasales.co.ke")).toBe(false);
    expect(isDevSandboxHost("sumasales.com")).toBe(false);
    expect(isDevSandboxHost("calculating-caiman-257.convex.site")).toBe(false);
    expect(isDevSandboxHost("calculating-caiman-257.convex.cloud")).toBe(false);
    // Look-alike traps: a host that merely CONTAINS a dev token is still prod.
    expect(isDevSandboxHost("daytonaproxy01.net.evil.com")).toBe(false);
    expect(isDevSandboxHost("vly.sh.evil.com")).toBe(false);
    expect(isDevSandboxHost("myvly.shackling.com")).toBe(false);
    // The 172.x private range is only 16–31; 172.32+ is public.
    expect(isDevSandboxHost("172.32.0.1")).toBe(false);
    expect(isDevSandboxHost("172.15.0.1")).toBe(false);
    expect(isDevSandboxHost("8.8.8.8")).toBe(false);
  });
});
