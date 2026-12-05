import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  classifyFreeHistory,
  countPostingDays,
  formatReportDay,
  TRIAL_DURATION_MS,
} from "@/lib/weeklyReportTiers";

// ─── Free-history classification ───────────────────────────────────────────
// The Monday report speaks to four tiers. Inside FREE it must still tell apart
// someone who never subscribed, someone whose trial ended, and a churned
// paying customer — the old report called every ex-trial user "a previous
// paid subscriber", which was false.

const WEEK = 7 * 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 19, 6, 0, 0); // Mon 19 Oct 2026, 06:00 UTC

describe("classifyFreeHistory", () => {
  it("calls a brand-new account never_subscribed", () => {
    expect(classifyFreeHistory({}, NOW)).toEqual({ kind: "never_subscribed" });
  });

  it("recognises an ended trial, using the real end date when stored", () => {
    const trialStartedAt = NOW - 10 * 24 * 60 * 60 * 1000;
    const trialEndedAt = trialStartedAt + TRIAL_DURATION_MS;
    expect(
      classifyFreeHistory({ trialStartedAt, trialEndedAt }, NOW),
    ).toEqual({ kind: "trial_ended", endedAt: trialEndedAt });
  });

  it("derives the trial end when the flag was never stamped", () => {
    const trialStartedAt = NOW - 10 * 24 * 60 * 60 * 1000;
    expect(classifyFreeHistory({ trialStartedAt }, NOW)).toEqual({
      kind: "trial_ended",
      endedAt: trialStartedAt + TRIAL_DURATION_MS,
    });
  });

  it("treats a lapsed Premium label as a former paying customer", () => {
    const history = classifyFreeHistory(
      {
        trialStartedAt: NOW - 40 * 24 * 60 * 60 * 1000,
        subscriptionPlan: "premium",
        subscriptionExpiresAt: NOW - 3 * 24 * 60 * 60 * 1000,
      },
      NOW,
    );
    expect(history).toEqual({
      kind: "lapsed_paid",
      plan: "premium",
      endedAt: NOW - 3 * 24 * 60 * 60 * 1000,
    });
  });

  it("still recognises a churned customer after the expiry cron resets the label", () => {
    // The expiry cron patches subscriptionPlan back to "free" and deletes the
    // subscription dates, so the completed payment row is the only evidence.
    const history = classifyFreeHistory(
      {
        trialStartedAt: NOW - 90 * 24 * 60 * 60 * 1000,
        subscriptionPlan: "free",
        lastCompletedPlan: "basic",
        lastCompletedEnd: NOW - 5 * 24 * 60 * 60 * 1000,
      },
      NOW,
    );
    expect(history.kind).toBe("lapsed_paid");
    if (history.kind === "lapsed_paid") {
      expect(history.plan).toBe("basic");
      expect(history.endedAt).toBe(NOW - 5 * 24 * 60 * 60 * 1000);
    }
  });

  it("prefers paid history over trial history when both exist", () => {
    const history = classifyFreeHistory(
      {
        trialStartedAt: NOW - 60 * 24 * 60 * 60 * 1000,
        lastCompletedPlan: "premium",
        lastCompletedEnd: NOW - WEEK,
      },
      NOW,
    );
    expect(history.kind).toBe("lapsed_paid");
  });

  it("still says lapsed_paid (without inventing a plan) when only dates survive", () => {
    const history = classifyFreeHistory(
      { subscriptionStartedAt: NOW - 40 * 24 * 60 * 60 * 1000 },
      NOW,
    );
    expect(history.kind).toBe("lapsed_paid");
    if (history.kind === "lapsed_paid") expect(history.plan).toBeNull();
  });
});

// ─── Real posting-day count ────────────────────────────────────────────────

describe("countPostingDays", () => {
  it("counts distinct days, ignores the future and anything before the window", () => {
    const day = 24 * 60 * 60 * 1000;
    const since = NOW - WEEK;
    expect(
      countPostingDays(
        [since - day, since + 1000, since + day, since + day + 1000, since + 2 * day],
        since,
      ),
    ).toBe(3);
  });

  it("uses the Nairobi day, not the UTC day, around midnight", () => {
    const since = Date.UTC(2026, 9, 18, 0, 0, 0);
    // 22:00Z on the 18th is 01:00 EAT on the 19th.
    // 20:59Z on the 19th is 23:59 EAT on the 19th — the SAME Kenyan day.
    // 21:30Z on the 19th is 00:30 EAT on the 20th — a new day.
    expect(
      countPostingDays(
        [
          Date.UTC(2026, 9, 18, 22, 0, 0),
          Date.UTC(2026, 9, 19, 20, 59, 0),
          Date.UTC(2026, 9, 19, 21, 30, 0),
        ],
        since,
      ),
    ).toBe(2);
  });

  it("returns 0 when nothing was published", () => {
    expect(countPostingDays([undefined, undefined], NOW)).toBe(0);
  });
});

describe("formatReportDay", () => {
  it("renders a short readable date", () => {
    expect(formatReportDay(Date.UTC(2026, 9, 19, 6, 0, 0))).toContain("Oct");
  });
});

// ─── The four report branches themselves ───────────────────────────────────
// Source-level invariants for the parts that are not pure: the reports must
// never print a metric the system does not measure, must label the tier, and
// only the plans that can still upgrade may carry the Chamber CTA.

const SOURCE = readFileSync(
  resolve(process.cwd(), "src/convex/smartRecommendations.ts"),
  "utf8",
);

describe("weekly report tier wiring", () => {
  it("prints only measured metrics, and omits the unmeasurable click line", () => {
    expect(SOURCE).not.toContain("Total views:");
    expect(SOURCE).not.toContain("👀 Views so far:");
    expect(SOURCE).not.toContain("WhatsApp clicks from your posts");
    expect(SOURCE).not.toContain("• Engagement:");
    // Measured by postMetrics.cronSyncPostMetrics, never a fake zero.
    expect(SOURCE).toContain("Views on this week's posts");
    expect(SOURCE).toContain("Likes, comments & shares");
  });

  it("labels every tier in its own voice", () => {
    expect(SOURCE).toContain("*Your plan: FREE*");
    expect(SOURCE).toContain("*Your plan: BASIC*");
    expect(SOURCE).toContain("*Your plan: PREMIUM*");
    expect(SOURCE).toContain("YOUR 7-DAY TRIAL");
  });

  it("uses the shared history classifier instead of 'previously paid' for everyone", () => {
    expect(SOURCE).toContain("classifyFreeHistory(");
    expect(SOURCE).not.toContain("You previously had a paid subscription");
  });

  it("only sends the trial report to a trial that is not already paying", () => {
    expect(SOURCE).toContain("const isTrialOnly =");
    expect(SOURCE).toContain("if (isTrialOnly) {");
  });

  it("keeps the Premium CTA out of the Premium report", () => {
    expect(SOURCE).not.toContain("Manage or renew your plan in the Chamber");
    // Free + trial CTA and the Basic upgrade teaser are the only Chamber asks.
    expect(SOURCE).toContain("Choose your plan in the Chamber:");
    expect(SOURCE).toContain("Upgrade: ${process.env.SITE_URL");
  });

  it("numbers report sections from the sections that actually exist", () => {
    expect(SOURCE).toContain("const reportSections: Array<{ title: string; body: string }>");
    expect(SOURCE).not.toContain("*5) THIS WEEK'S STRATEGY*");
    expect(SOURCE).not.toContain('paidPlan === "basic" ? "4" : "5"');
  });

  it("gives Premium the like-to-lead evidence Basic never sees", () => {
    const likesBlock = SOURCE.slice(
      SOURCE.indexOf("PREMIUM-ONLY EVIDENCE"),
      SOURCE.indexOf("PLAN-AWARE REPORT SHAPE"),
    );
    expect(likesBlock).toContain('paidPlan === "premium"');
    expect(likesBlock).toContain("likeLeads");
    expect(likesBlock).toContain("New likes captured");
  });
});
