import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildTrialEndHeadline,
  buildTrialEndMessage,
  buildTrialStats,
  chamberUrl,
  platformLabel,
  TRIAL_REPORT_WINDOW_MS,
} from "../convex/trialReport";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");
const DAY = 24 * 60 * 60 * 1000;
const START = Date.UTC(2026, 9, 12, 9, 0, 0);
const END = START + TRIAL_REPORT_WINDOW_MS;

const post = (over: Partial<Parameters<typeof buildTrialStats>[0][number]> = {}) => ({
  platform: "facebook",
  mediaType: "video" as const,
  publishedAt: START + DAY,
  views: 100,
  engagement: 10,
  whatsappClicks: 2,
  ...over,
});

/**
 * THE TRIAL-END MESSAGE (owner's rule): when the seven days are over the
 * distributor gets a REAL message — their own numbers, their own customer
 * conversations — and one CTA that pays immediately in the Chamber.
 *
 * These are the scorecard rules, pinned: only posts PUBLISHED inside the
 * window count, only conversations STARTED inside it count, and a trial that
 * produced nothing says so instead of dressing zero up as success.
 */
describe("buildTrialStats — the trial's real scorecard", () => {
  it("counts only posts published inside the trial window", () => {
    const stats = buildTrialStats(
      [
        post({ publishedAt: START - 1 }), // before the trial
        post({ publishedAt: START }), // first minute of the trial
        post({ publishedAt: END }),
        post({ publishedAt: END + 1 }), // after it ended
        post({ publishedAt: undefined }), // scheduled/failed, never live
      ],
      [],
      { start: START, end: END },
    );
    expect(stats.posts).toBe(2);
  });

  it("sums views, likes & comments and WhatsApp clicks from those posts only", () => {
    const stats = buildTrialStats(
      [
        post({ views: 120, engagement: 7, whatsappClicks: 3 }),
        post({ views: 80, engagement: 5, whatsappClicks: 1 }),
        post({ publishedAt: END + DAY, views: 9999, engagement: 999, whatsappClicks: 99 }),
      ],
      [],
      { start: START, end: END },
    );
    expect(stats.views).toBe(200);
    expect(stats.engagement).toBe(12);
    expect(stats.whatsappClicks).toBe(4);
  });

  it("splits videos and photos and names the platforms that actually went live", () => {
    const stats = buildTrialStats(
      [
        post({ platform: "facebook", mediaType: "video" }),
        post({ platform: "instagram", mediaType: "video" }),
        post({ platform: "instagram", mediaType: "image" }),
      ],
      [],
      { start: START, end: END },
    );
    expect(stats.videos).toBe(2);
    expect(stats.photos).toBe(1);
    expect(stats.platforms).toEqual(["Facebook", "Instagram"]);
    // Two Instagram posts × 100 views beats one Facebook post × 100.
    expect(stats.topPlatform).toBe("Instagram");
  });

  it("counts real customer conversations started during the trial", () => {
    const stats = buildTrialStats(
      [post()],
      [
        { createdAt: START + DAY, status: "new", intentLevel: "curious" },
        { createdAt: START + 2 * DAY, status: "new", intentLevel: "ready" },
        { createdAt: START + 3 * DAY, status: "converted", intentLevel: "converted" },
        { createdAt: START - DAY, status: "new", intentLevel: "ready" }, // pre-trial
      ],
      { start: START, end: END },
    );
    expect(stats.leads).toBe(3);
    expect(stats.hotLeads).toBe(2);
    expect(stats.convertedLeads).toBe(1);
  });

  it("keeps the best post when there is one worth naming", () => {
    const stats = buildTrialStats(
      [
        post({ platform: "facebook", views: 50, engagement: 2 }),
        post({ platform: "instagram", views: 400, engagement: 30 }),
      ],
      [],
      { start: START, end: END },
    );
    expect(stats.bestPost?.platform).toBe("Instagram");
    expect(stats.bestPost?.views).toBe(400);
  });

  it("returns an honest empty scorecard for a trial that produced nothing", () => {
    const stats = buildTrialStats([], [], { start: START, end: END });
    expect(stats).toMatchObject({
      posts: 0,
      videos: 0,
      photos: 0,
      views: 0,
      engagement: 0,
      whatsappClicks: 0,
      leads: 0,
      platforms: [],
      bestPost: null,
    });
  });
});

describe("buildTrialEndMessage — real numbers + the pay-now CTA", () => {
  const prices = { basic: 999, premium: 2999 };

  it("prints the distributor's own numbers and both plans", () => {
    const stats = buildTrialStats(
      [post({ views: 1234, engagement: 56, whatsappClicks: 7 })],
      [{ createdAt: START + DAY, status: "new", intentLevel: "interested" }],
      { start: START, end: END },
    );
    const message = buildTrialEndMessage({
      name: "Brenda Atieno",
      trialStartedAt: START,
      trialEndedAt: END,
      stats,
      prices,
      chamberUrl: chamberUrl("https://sumasales.co.ke"),
    });

    expect(message).toContain("Hi Brenda");
    expect(message).toContain("Posts published: 1");
    expect(message).toContain("Views: 1,234");
    expect(message).toContain("Likes & comments: 56");
    expect(message).toContain("WhatsApp link taps: 7");
    expect(message).toContain(
      "a tap opens your chat; a customer counts when they send you a message",
    );
    expect(message).toContain("New customer conversations: 1");
    expect(message).toContain("Facebook");
    expect(message).toContain("KES 999");
    expect(message).toContain("KES 2,999");
    expect(message).toContain("https://sumasales.co.ke/chamber");
    expect(message).toContain("Magic Chamber");
    expect(message).toContain("M-Pesa");
  });

  it("never dresses up a week with nothing posted as a success", () => {
    const message = buildTrialEndMessage({
      name: null,
      trialStartedAt: START,
      trialEndedAt: END,
      stats: buildTrialStats([], [], { start: START, end: END }),
      prices,
      chamberUrl: "https://sumasales.co.ke/chamber",
    });
    expect(message).toContain("Nothing was published during your trial");
    expect(message).toContain("it had nowhere to post");
    expect(message).toContain("https://sumasales.co.ke/chamber");
    // No invented reach, no fake "great week".
    expect(message).not.toContain("9999");
    expect(message).not.toContain("great week");
  });

  it("never prints unmeasured engagement as a zero", () => {
    // Post-level views/likes/clicks are only written by the platform-insights
    // sync; a stored 0 means "not measured". Presenting it as "0 views" would
    // be an invented statistic.
    const stats = buildTrialStats(
      [post({ views: 0, engagement: 0, whatsappClicks: 0 })],
      [],
      { start: START, end: END },
    );
    const message = buildTrialEndMessage({
      name: "Kelvin",
      trialStartedAt: START,
      trialEndedAt: END,
      stats,
      prices,
      chamberUrl: "https://sumasales.co.ke/chamber",
    });
    expect(message).toContain("Posts published: 1");
    expect(message).toContain("New customer conversations: 0");
    expect(message).not.toContain("Views: 0");
    expect(message).not.toContain("Likes & comments: 0");
    expect(message).not.toContain("WhatsApp link taps: 0");
  });

  it("says what has stopped on the free plan", () => {
    const message = buildTrialEndMessage({
      trialStartedAt: START,
      trialEndedAt: END,
      stats: buildTrialStats([post()], [], { start: START, end: END }),
      prices,
      chamberUrl: "https://sumasales.co.ke/chamber",
    });
    expect(message).toContain("1 photo per day on Facebook only");
    expect(message).toContain("have stopped");
  });

  it("appends the Growth Meter invite when one is provided", () => {
    const message = buildTrialEndMessage({
      trialStartedAt: START,
      trialEndedAt: END,
      stats: buildTrialStats([post()], [], { start: START, end: END }),
      prices,
      chamberUrl: "https://sumasales.co.ke/chamber",
      extraNote: "https://sumasales.co.ke/rate 🌱",
    });
    expect(message).toContain("https://sumasales.co.ke/rate 🌱");
  });

  it("builds a compact in-app headline from the same numbers", () => {
    const stats = buildTrialStats(
      [post(), post()],
      [{ createdAt: START + DAY }],
      { start: START, end: END },
    );
    expect(buildTrialEndHeadline(stats)).toContain("2 posts");
    expect(buildTrialEndHeadline(stats)).toContain("1 customer conversation");
    expect(
      buildTrialEndHeadline(buildTrialStats([], [], { start: START, end: END })),
    ).toContain("nothing published");
  });
});

describe("delivery wiring — one report, both lanes", () => {
  const subs = read("../convex/subscriptions.ts");
  const guardian = read("../convex/subscriptionGuardian.ts");
  const dashboard = read("../pages/Dashboard.tsx");
  const notice = read("../components/dashboard/TrialEndNotice.tsx");

  it("the daily backfill uses the shared builder and keeps the exactly-once stamp", () => {
    const block = subs.slice(subs.indexOf("export const cronCheckTrialEnds"));
    expect(block).toContain("buildTrialStats");
    expect(block).toContain("buildTrialEndMessage");
    expect(block).toContain("trialReportSent");
    expect(block).toContain("sendWhatsApp");
    expect(block).toContain('subscriptionPlan: "free"');
    expect(block).toContain("syncOpenReplyCampaigns");
    expect(block).toContain("/chamber");
    expect(block).toContain("trialEndedAt: trialEnd");
  });

  it("the hourly guardian sends the REAL report the hour the trial ends", () => {
    expect(guardian).toContain("buildTrialStats");
    expect(guardian).toContain("buildTrialEndMessage");
    expect(guardian).toContain('kind: "trial_end_report"');
    expect(guardian).toContain("trialReportSent: true");
    // The old generic promise of a report "arriving later" is gone.
    expect(guardian).not.toContain("arrives in your trial report");
    // Store + campaigns still lock when the trial ends.
    expect(guardian).toContain("syncOpenReplyCampaigns");
    // A customer who PAID during the trial is never downgraded by the clock.
    expect(guardian).toContain('resolveTier(user, now) !== "free"');
    // The Growth Meter invitation survives the rewrite.
    expect(guardian).toContain("Growth Meter is unlocked");
  });

  it("the in-app report is auth-gated and only for a finished free plan", () => {
    const block = subs.slice(
      subs.indexOf("export const getMyTrialEndReport"),
      subs.indexOf("export const cronCheckTrialEnds"),
    );
    expect(block.length).toBeGreaterThan(0);
    expect(block).toContain("getAuthUserId");
    expect(block).toContain('resolveTier(user) !== "free"');
    expect(block).toContain("buildTrialStats");
    expect(block).toContain("chamberUrl");
  });

  it("the dashboard renders the in-app report with a pay button into /chamber", () => {
    expect(dashboard).toContain("TrialEndNotice");
    expect(notice).toContain("getMyTrialEndReport");
    expect(notice).toContain('navigate("/chamber")');
    expect(notice).toContain("Magic Chamber");
  });

  it("platform labels are human, never raw enum values", () => {
    expect(platformLabel("facebook")).toBe("Facebook");
    expect(platformLabel("instagram")).toBe("Instagram");
    expect(platformLabel("tiktok")).toBe("TikTok");
  });
});
