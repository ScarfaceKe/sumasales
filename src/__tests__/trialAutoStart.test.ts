import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  shouldAutoStartTrial,
  TRIAL_AUTO_START_CUTOVER_MS,
} from "../lib/trialAutoStart";
import { resolveTier } from "../convex/miniAi";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");

/**
 * TRIAL AUTO-START eligibility — the owner's rule, pinned.
 *
 * JOINING DOES NOT START THE CLOCK. The 7-day trial starts only once the
 * newcomer has chosen their products AND connected a social account. Anything
 * that is not a freshly-registered, never-trialed, never-subscribed,
 * non-guest, non-Inner-Circle, fully-onboarded account must be refused
 * (fail-closed).
 */
const AFTER_CUTOVER = TRIAL_AUTO_START_CUTOVER_MS + 60_000;
const BEFORE_CUTOVER = TRIAL_AUTO_START_CUTOVER_MS - 60_000;

const ELIGIBLE = {
  isAnonymous: false,
  accountCreatedAt: AFTER_CUTOVER,
  hasChosenProducts: true,
  hasConnectedSocial: true,
};

describe("shouldAutoStartTrial", () => {
  it("auto-starts for a legit fresh registered account that FINISHED onboarding", () => {
    expect(shouldAutoStartTrial(ELIGIBLE)).toBe(true);
  });

  it("does NOT start for someone who just joined — no products chosen", () => {
    // The owner's rule, verbatim: a new person who has chosen nothing has not
    // started their trial. The free plan runs; the clock waits.
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, hasChosenProducts: false }),
    ).toBe(false);
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, hasChosenProducts: undefined }),
    ).toBe(false);
  });

  it("does NOT start before a social account is connected", () => {
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, hasConnectedSocial: false }),
    ).toBe(false);
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, hasConnectedSocial: undefined }),
    ).toBe(false);
  });

  it("starts at the EXACT moment both onboarding steps are done", () => {
    // Sequential onboarding: products first, then connect — the trial begins
    // on the second step, not the first.
    expect(shouldAutoStartTrial({ ...ELIGIBLE, hasConnectedSocial: false })).toBe(false);
    expect(shouldAutoStartTrial({ ...ELIGIBLE, hasChosenProducts: false })).toBe(false);
    expect(shouldAutoStartTrial(ELIGIBLE)).toBe(true);
  });

  it("NEVER auto-starts for a guest (anonymous) identity", () => {
    expect(shouldAutoStartTrial({ ...ELIGIBLE, isAnonymous: true })).toBe(false);
  });

  it("refuses accounts created before the signup-flow cutover (legacy)", () => {
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, accountCreatedAt: BEFORE_CUTOVER }),
    ).toBe(false);
  });

  it("fails closed when the account age is unknown", () => {
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, accountCreatedAt: undefined }),
    ).toBe(false);
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, accountCreatedAt: null }),
    ).toBe(false);
  });

  it("refuses an account that is already trialing", () => {
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, isTrialActive: true }),
    ).toBe(false);
  });

  it("refuses a paying subscriber", () => {
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, isSubscriptionActive: true }),
    ).toBe(false);
  });

  it("refuses an account that has EVER trialed (one trial per account, ever)", () => {
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, trialStartedAt: BEFORE_CUTOVER }),
    ).toBe(false);
  });

  it("refuses Inner Circle members (premium by default)", () => {
    expect(
      shouldAutoStartTrial({ ...ELIGIBLE, innerCircleActive: true }),
    ).toBe(false);
  });

  it("allows an account whose trial ENDED long ago only via trialStartedAt=false — but the one-trial rule still blocks", () => {
    // trialStartedAt present ⇒ they already used their one trial, even if
    // the trial itself is long over. No re-trial through auto-start.
    expect(
      shouldAutoStartTrial({
        ...ELIGIBLE,
        isTrialActive: false,
        trialStartedAt: TRIAL_AUTO_START_CUTOVER_MS - 30 * 24 * 60 * 60_000,
      }),
    ).toBe(false);
  });
});

/**
 * PAYMENT DURING / AFTER THE TRIAL (owner's rule):
 *   "one can decide to pay either basic or premium even before the trial
 *    ends but after it ends they must upgrade."
 *
 * Three pins make that true end-to-end:
 *   1. the Chamber sells BOTH plans to a trialing customer (the Basic card
 *      used to render only for free users — exactly hiding it from the
 *      person still deciding);
 *   2. `initiatePayment` has no trial gate — paying is always allowed;
 *   3. activation stops the trial clock and grants the paid plan, and once
 *      the trial is over the tier ladder falls to "free", so the account
 *      MUST upgrade to get auto-replies/video back.
 */
describe("the onboarding gate is wired on both lanes, not just in the pure check", () => {
  const hook = read("../hooks/useAutoStartTrial.ts");
  const subs = read("../convex/subscriptions.ts");
  const chamber = read("../pages/Chamber.tsx");

  it("the dashboard hook reads BOTH signals reactively and passes them in", () => {
    expect(hook).toContain("api.distributorProducts.selectedCount");
    expect(hook).toContain("api.socialConnections.getConnectionStatus");
    expect(hook).toContain("hasChosenProducts: (selectedProducts ?? 0) > 0");
    expect(hook).toContain("hasConnectedSocial");
    // The second condition to land must re-run the effect (no refresh).
    expect(hook).toContain("selectedProducts,");
    expect(hook).toContain("connectionStatus?.instagram,");
  });

  it("starts the instant onboarding finishes, on whichever page completes it", () => {
    // Connect-first order → confirming products completes onboarding.
    expect(read("../pages/ProductSelection.tsx")).toContain("useAutoStartTrial();");
    // Products-first order → connecting the first account completes it.
    expect(read("../components/SocialConnectionsPage.tsx")).toContain("useAutoStartTrial();");
    // The dashboard remains the catch-all (returning visitor who closed the tab).
    expect(read("../pages/Dashboard.tsx")).toContain("useAutoStartTrial();");
  });

  it("a duplicate start (page race) is treated as success, never as an error toast", () => {
    // Finishing onboarding and navigating can mount the hook twice before the
    // plan query catches up. The second call hits the one-trial rule — which
    // proves the trial started, so it must not surface an error.
    expect(hook).toMatch(/already used your free trial/);
    expect(hook).toMatch(/if \(\/already used your free trial/);
  });

  it("the SERVER starts it too, so a closed tab cannot defer the trial", () => {
    // Every action that can finish onboarding schedules the internal
    // auto-start. The client hook wins normally (real IP/device signals);
    // this delayed call is the closed-tab safety net.
    for (const file of [
      "../convex/distributorProducts.ts",
      "../convex/zernioConnect.ts",
      "../convex/socialConnections.ts",
    ]) {
      expect(read(file)).toContain("internal.subscriptions._autoStartTrial");
    }
    expect(subs).toContain("export const _autoStartTrial");
    expect(subs).toContain("attemptTrialStart");
  });

  it("the Chamber fallback applies the same rule", () => {
    expect(chamber).toContain("api.distributorProducts.selectedCount");
    expect(chamber).toContain("api.socialConnections.getConnectionStatus");
    expect(chamber).toContain("hasChosenProducts: (selectedProducts ?? 0) > 0");
  });

  it("the SERVER refuses to start the trial before onboarding — client cannot bypass it", () => {
    const block = subs.slice(
      subs.indexOf("export const startTrial"),
      subs.indexOf("export const checkTrialEnd"),
    );
    expect(block).toContain("onboardingComplete(ctx, userId)");
    expect(block).toContain("!onboarding.products || !onboarding.social");
    // The refusal explains what is missing and that it is automatic.
    expect(block).toContain("begins automatically");
    // And the gate comes BEFORE any trial attempt is recorded / scored.
    expect(block.indexOf("!onboarding.products || !onboarding.social")).toBeLessThan(
      block.indexOf('insert("trialAttempts"'),
    );
  });

  it("the server-side check counts every connection lane, like the dashboard does", () => {
    const helper = subs.slice(
      subs.indexOf("async function onboardingComplete"),
      subs.indexOf("export const startTrial"),
    );
    expect(helper).toContain('query("distributorProducts")');
    expect(helper).toContain('query("connectedAccounts")');
    expect(helper).toContain('query("zernioAccounts")');
    expect(helper).toContain('query("socialAccounts")');
  });
});

describe("pay during the trial, upgrade after it", () => {
  const chamber = read("../pages/Chamber.tsx");
  const subs = read("../convex/subscriptions.ts");

  it("the Chamber offers Basic to anyone without a paid plan — trial included", () => {
    // The card condition: NOT `isFreeUser` (that excluded trialers).
    expect(chamber).toContain("{!isSubscribed && (");
    expect(chamber).toContain("Choose Basic — Pay KES 999");
    // Trial copy explicitly says they can commit now.
    expect(chamber).toContain("choose Basic or Premium below now");
  });

  it("paying is never blocked by an active trial", () => {
    // Bounded to initiatePayment's OWN body — a slice-to-EOF would drag the
    // later trial-lifecycle crons into the assertion.
    const start = subs.indexOf("export const initiatePayment");
    const end = subs.indexOf("export const getMyPayments", start);
    const block = subs.slice(start, end);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    expect(block).not.toContain("isTrialActive");
    expect(block).not.toContain("trialEndedAt");
  });

  it("a successful payment STOPS the trial and grants the paid plan", () => {
    const block = subs.slice(subs.indexOf("async function activateSubscription"));
    expect(block).toContain("trialEndedAt: user?.trialEndedAt ?? now");
    expect(block).toContain("subscriptionPlan: subscription.plan");
  });

  it("after the trial the account drops to free — no trial, no re-trial", () => {
    const now = Date.now();
    const TRIAL_MS = 7 * 24 * 60 * 60 * 1000;
    expect(resolveTier({ trialStartedAt: now - (TRIAL_MS - 1000) }, now)).toBe("basic");
    expect(resolveTier({ trialStartedAt: now - (TRIAL_MS + 1000) }, now)).toBe("free");
  });
});
