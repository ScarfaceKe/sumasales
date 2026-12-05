import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * SCALE PULSE + BRIDGE LAG CONTRACTS (owner's rules).
 *
 *  1. The admin dashboard shows a growth pin: paid users (basic + premium +
 *     trials + Inner Circle) against the 50 and 100 milestones. Free users
 *     never count — they don't ride the bridge.
 *  2. Queue lag is alarmed: digests must never fall behind the 3-hour
 *     promise. Warn at 50 pending, critical at 200 (bridge sheds at 500).
 *  3. The bridge status pin requires the admin password server-side.
 */
const adminScale = readFileSync(resolve(__dirname, "../convex/adminScale.ts"), "utf8");
const waRouter = readFileSync(resolve(__dirname, "../convex/waRouter.ts"), "utf8");
const admin = readFileSync(resolve(__dirname, "../pages/Admin.tsx"), "utf8");

describe("scale pulse — the 50/100 milestone pin", () => {
  it("counts paid users at the 50 and 100 milestones", () => {
    expect(adminScale).toContain("[50, 100]");
    expect(adminScale).toContain("reached");
    expect(adminScale).toContain("remaining");
  });

  it("free users NEVER count as monthly users (they don't ride the bridge)", () => {
    // The paid counter is exactly basic + premium + innerCircleOnly — no `free`.
    expect(adminScale).toMatch(
      /const paid = basic \+ premium \+ innerCircleOnly;/,
    );
    // Free users are only ever returned as their own separate field.
    expect(adminScale).toContain("free,");
  });

  it("tracks basic vs premium separately — the owner asked for both", () => {
    expect(adminScale).toContain('subscriptionPlan === "basic"');
    expect(adminScale).toContain('subscriptionPlan === "premium"');
  });

  it("counts active trials and Inner Circle as paid (they use the system)", () => {
    expect(adminScale).toContain("hasTrial");
    expect(adminScale).toContain("innerCircle?.active === true");
  });

  it("gives actionable capacity guidance at each stage", () => {
    expect(adminScale).toContain("add_bridge");
    expect(adminScale).toContain("plan_bridge");
    expect(adminScale).toContain("healthy");
    expect(adminScale).toContain("BRIDGE_CAPACITY = 100");
  });

  it("is admin-password gated server-side", () => {
    expect(adminScale).toContain("requireAdminPassword");
  });

  it("the Overview tab renders the pin with milestone progress bars", () => {
    expect(admin).toContain("ScalePulsePin");
    expect(admin).toContain("getScalePulse");
    // Milestone labels are rendered dynamically: `{m.target} users ...`
    expect(admin).toContain("{m.target} users");
    expect(admin).toContain("bridgeLoadPct");
  });
});

describe("bridge lag alarm — the 3-hour promise", () => {
  it("warns at 50 queued, critical at 200 (bridge sheds at 500)", () => {
    expect(waRouter).toContain("QUEUE_LAG_WARN = 50");
    expect(waRouter).toContain("QUEUE_LAG_CRITICAL = 200");
  });

  it("getBridgeStatus is admin-gated and returns a plain-language verdict", () => {
    expect(waRouter).toContain("getBridgeStatus");
    const statusBlock = waRouter.slice(waRouter.indexOf("getBridgeStatus"));
    expect(statusBlock).toContain("requireAdminPassword");
    expect(statusBlock).toContain('"ready"');
    expect(statusBlock).toContain('"lagging"');
    expect(statusBlock).toContain('"critical"');
    expect(statusBlock).toContain('"not_connected"');
    expect(statusBlock).toContain('"not_configured"');
  });

  it("reuses the same health probe as the router (one source of truth)", () => {
    expect(waRouter).toContain("bridgeHealthHandler()");
    expect(waRouter.match(/async function bridgeHealthHandler/g)?.length).toBe(1);
  });
});
