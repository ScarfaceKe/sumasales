import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveSignupStage } from "../convex/adminScale";

const adminScale = readFileSync(resolve(__dirname, "../convex/adminScale.ts"), "utf8");
const admin = readFileSync(resolve(__dirname, "../pages/Admin.tsx"), "utf8");

const DONE = {
  isAnonymous: false,
  subscribed: false,
  trialActive: true,
  emailVerified: true,
  hasProfile: true,
  productCount: 12,
  platformCount: 2,
};

describe("recent signups — where each new account actually is", () => {
  it("names the step the newcomer stopped on, in walk order", () => {
    expect(resolveSignupStage({ ...DONE, emailVerified: false })).toBe("verify-email");
    expect(resolveSignupStage({ ...DONE, hasProfile: false })).toBe("profile");
    expect(resolveSignupStage({ ...DONE, productCount: 0 })).toBe("choose-products");
    expect(resolveSignupStage({ ...DONE, platformCount: 0 })).toBe("connect-social");
  });

  it("guest identity outranks everything — a guest is not a signup", () => {
    expect(
      resolveSignupStage({ ...DONE, isAnonymous: true, productCount: 0, platformCount: 0 }),
    ).toBe("guest");
  });

  it("paid and trial accounts read as served, not as funnel drop-off", () => {
    expect(
      resolveSignupStage({ ...DONE, subscribed: true, trialActive: false }),
    ).toBe("subscribed");
    expect(resolveSignupStage({ ...DONE, trialActive: true })).toBe("trial");
  });

  it("onboarded but no trial is a bug state, never hidden as 'done'", () => {
    expect(resolveSignupStage({ ...DONE, trialActive: false })).toBe("needs-trial");
  });
});

describe("recent signups — the panel behind it", () => {
  it("is admin-password gated server-side", () => {
    const block = adminScale.slice(adminScale.indexOf("getRecentSignups"));
    expect(block).toContain("requireAdminPassword(args.adminPassword)");
  });

  it("reports the facts the owner asked to see", () => {
    const block = adminScale.slice(adminScale.indexOf("getRecentSignups"));
    expect(block).toContain("joinedAt: u._creationTime");
    expect(block).toContain("productCount");
    expect(block).toContain("platforms");
    expect(block).toContain("trialDaysLeft");
    expect(block).toContain("publishedPosts");
    expect(block).toContain("scheduledPosts");
  });

  it("the Distributors tab renders it with today's count", () => {
    expect(admin).toContain("api.adminScale.getRecentSignups");
    expect(admin).toContain("joined today");
    expect(admin).toContain("<AdminUsersTab adminPassword={adminPassword} />");
    // Every stage has a visible label — none silently collapse to 'Trial'.
    for (const label of [
      "Guest — not signed up",
      "Stopped at email verify",
      "Stopped at profile",
      "Stopped at products",
      "Stopped at social",
      "Onboarded — trial missing",
    ]) {
      expect(admin).toContain(label);
    }
  });
});
