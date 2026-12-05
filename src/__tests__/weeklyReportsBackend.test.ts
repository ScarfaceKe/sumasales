import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";

/**
 * REAL BACKEND TEST — generate the Monday report for all four tiers in one
 * run and read back exactly what would be sent on WhatsApp.
 *
 * This is the seam the report source-pins cannot cover: which branch each
 * account actually takes (free history included), whether the numbers come
 * from seeded rows, and which tiers carry the Chamber CTA.
 */
const modules = import.meta.glob("../convex/**/*.ts");

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Monday 19 Oct 2026, 06:00 UTC — the cron's real slot.
const NOW = Date.UTC(2026, 9, 19, 6, 0, 0);

describe("weekly reports — four tiers, real backend", () => {
  it("writes a different, accurate report for free / trial / basic / premium", async () => {
    const t = convexTest(schema, modules);

    const ids = await t.run(async (ctx: any) => {
      const productId = await ctx.db.insert("products", {
        name: "Immune Boost",
        category: "Health & Wellness",
        description: "d",
        benefits: [],
        usage: "",
        keyIngredients: [],
        frequentlyAskedQuestions: [],
      });

      const makeUser = async (email: string, patch: any = {}) => {
        const userId = await ctx.db.insert("users", {
          email,
          name: email.split("@")[0],
          subscriptionPlan: "free",
          ...patch,
        });
        await ctx.db.insert("distributorProducts", {
          userId,
          productId,
          selectedAt: NOW - 30 * DAY,
          totalViews: 0,
          totalClicks: 0,
          totalEngagement: 0,
          postCount: 0,
          isActive: true,
          hashtagHistory: [],
        });
        await ctx.db.insert("socialAccounts", {
          userId,
          platform: "facebook",
          accountName: "page",
          isConnected: true,
        });
        return userId;
      };

      const makePost = async (
        userId: any,
        opts: {
          publishedAt: number;
          mediaType?: "image" | "video";
          platform?: string;
          views?: number;
          engagement?: number;
        },
      ) =>
        ctx.db.insert("posts", {
          userId,
          platform: opts.platform ?? "facebook",
          content: "c",
          caption: "c",
          hashtags: [],
          mediaType: opts.mediaType ?? "image",
          status: "published",
          publishedAt: opts.publishedAt,
          postType: "product",
          whatsappClicks: 0,
          views: opts.views ?? 0,
          engagement: opts.engagement ?? 0,
          metricsUpdatedAt: opts.views !== undefined ? NOW - HOUR : undefined,
        });

      // 1. Free, never subscribed.
      const freeNew = await makeUser("new@example.com");
      await makePost(freeNew, {
        publishedAt: NOW - 2 * HOUR,
        views: 120,
        engagement: 9,
      });

      // 2. Free, trial ended (the common ex-trial case).
      const freeTrial = await makeUser("trialfell@example.com", {
        trialStartedAt: NOW - 10 * DAY,
        trialEndedAt: NOW - 3 * DAY,
      });
      await makePost(freeTrial, { publishedAt: NOW - 2 * HOUR });
      await makePost(freeTrial, { publishedAt: NOW - 3 * HOUR, mediaType: "video" });

      // 3. Free, paid Premium lapsed — only the payment row survives the
      // expiry cron's reset of the user row.
      const freeLapsed = await makeUser("lapsed@example.com", {
        trialStartedAt: NOW - 90 * DAY,
        trialEndedAt: NOW - 83 * DAY,
      });
      await ctx.db.insert("subscriptions", {
        userId: freeLapsed,
        plan: "premium",
        amount: 2999,
        currency: "KES",
        paymentStatus: "completed",
        subscriptionStart: NOW - 34 * DAY,
        subscriptionEnd: NOW - 4 * DAY,
        createdAt: NOW - 34 * DAY,
        completedAt: NOW - 34 * DAY,
      });

      // 4. Live trial.
      const trial = await makeUser("trial@example.com", {
        trialStartedAt: NOW - 2 * DAY,
      });
      await makePost(trial, {
        publishedAt: NOW - 3 * HOUR,
        mediaType: "video",
        views: 200,
        engagement: 5,
      });
      await makePost(trial, {
        publishedAt: NOW - 2 * HOUR,
        mediaType: "video",
        views: 100,
        engagement: 4,
      });
      await ctx.db.insert("igInterestThreads", {
        userId: trial,
        platform: "instagram",
        commenterId: "c-1",
        commenterName: "Customer",
        stage: "phone_shared",
        interestScore: 85,
        messages: [],
        phone: "254700000001",
        status: "active",
        updatedAt: NOW - HOUR,
      });

      // 5. Paying Basic.
      const basic = await makeUser("basic@example.com", {
        subscriptionPlan: "basic",
        subscriptionStartedAt: NOW - 20 * DAY,
        subscriptionExpiresAt: NOW + 10 * DAY,
        trialStartedAt: NOW - 40 * DAY,
        trialEndedAt: NOW - 33 * DAY,
      });
      await makePost(basic, { publishedAt: NOW - 2 * HOUR, mediaType: "video" });
      await makePost(basic, {
        publishedAt: NOW - 2 * HOUR,
        mediaType: "video",
        platform: "instagram",
      });

      // 6. Paying Premium with real like-to-lead work.
      const premium = await makeUser("premium@example.com", {
        subscriptionPlan: "premium",
        subscriptionStartedAt: NOW - 20 * DAY,
        subscriptionExpiresAt: NOW + 10 * DAY,
        trialStartedAt: NOW - 40 * DAY,
        trialEndedAt: NOW - 33 * DAY,
      });
      await makePost(premium, { publishedAt: NOW - 2 * HOUR });
      await ctx.db.insert("likeLeads", {
        userId: premium,
        likerId: "liker-1",
        platform: "facebook",
        status: "replied",
        dmedAt: NOW - 30 * 60 * 1000,
        phone: "254700000002",
        messages: [],
        createdAt: NOW - HOUR,
        updatedAt: NOW - HOUR,
      });

      // 7. Comped Premium member who is ALSO inside their trial window.
      // The trial must not steal the report — Premium is their live tier.
      const grant = await makeUser("grant@example.com", {
        trialStartedAt: NOW - 2 * DAY,
        innerCircle: { memberIdSince: NOW - 5 * DAY, active: true, masterKey: false },
      });
      await makePost(grant, { publishedAt: NOW - 2 * HOUR });

      return { freeNew, freeTrial, freeLapsed, trial, basic, premium, grant };
    });

    const result = await t.mutation(
      internal.smartRecommendations.weeklyReportsPage,
      { nowMs: NOW },
    );
    expect(result.reportsGenerated).toBe(7);

    const reports = await t.run(async (ctx: any) =>
      ctx.db.query("weeklyReports").collect(),
    );
    const byUser = new Map(reports.map((r: any) => [r.userId, r.reportText as string]));
    const text = (id: any) => byUser.get(id) ?? "";

    // ─── FREE: real stats, correct history, one upgrade CTA ───
    const free = text(ids.freeNew);
    expect(free).toContain("Your plan: FREE");
    expect(free).toContain("Posts published for you: 1");
    expect(free).toContain("Views on this week's posts: 120");
    expect(free).toContain("Likes, comments & shares: 9");
    expect(free).toContain("You're on the Free plan:");
    expect(free).toContain("OFF on Free right now");
    expect(free).toContain("Choose your plan in the Chamber");
    expect(free).not.toContain("Total views");
    expect(free).not.toContain("Views so far");

    // A trial that ended is NOT a former paying customer.
    const trialFell = text(ids.freeTrial);
    expect(trialFell).toContain("Your 7-day free trial ended");
    expect(trialFell).toContain("Posts published for you: 2 (1 videos)");
    expect(trialFell).not.toContain("You were on Premium");

    // A churned Premium customer is spoken to as one, even after the cron
    // scrubbed their plan label and dates.
    const lapsed = text(ids.freeLapsed);
    expect(lapsed).toContain("You were on Premium — and it ended");
    expect(lapsed).toContain("Posts published for you: 0");
    expect(lapsed).not.toContain("free trial ended");

    // ─── TRIAL: real activity, days left, what stops, CTA ───
    const trial = text(ids.trial);
    expect(trial).toContain("YOUR 7-DAY TRIAL — 5 DAYS LEFT");
    expect(trial).toContain("Posts published for you: 2");
    expect(trial).toContain("Views on this week's posts: 300");
    expect(trial).toContain("Likes, comments & shares: 9");
    expect(trial).toContain("Customer chats handled: 1");
    expect(trial).toContain("Phone numbers collected: 1");
    expect(trial).toContain("When the trial ends, these stop");
    expect(trial).toContain("choose your plan in the Chamber");
    expect(trial).not.toContain("Views so far");

    // ─── BASIC: evidence + Premium teaser + Chamber CTA ───
    const basic = text(ids.basic);
    expect(basic).toContain("Your plan: BASIC");
    expect(basic).toContain("WHY STOP AT BASIC?");
    expect(basic).toContain("/chamber");
    // The teaser MENTIONS the Premium perk; the section itself is Premium-only.
    expect(basic).not.toContain("LIKES TURNED INTO CUSTOMERS*\n");
    expect(basic).not.toContain("New likes captured");

    // ─── PREMIUM: deepest report, real like numbers, NO upgrade CTA ───
    const premium = text(ids.premium);
    expect(premium).toContain("Your plan: PREMIUM");
    expect(premium).toContain("LIKES TURNED INTO CUSTOMERS*\n");
    expect(premium).toContain("New likes captured: 1");
    expect(premium).toContain("Likers who wrote back: 1");
    expect(premium).toContain("Numbers captured from likes: 1");
    expect(premium).not.toContain("WHY STOP AT BASIC?");
    expect(premium).not.toContain("/chamber");

    // ─── COMPED PREMIUM INSIDE A TRIAL: Premium wins, no trial pitch ───
    const grant = text(ids.grant);
    expect(grant).toContain("Your plan: PREMIUM");
    expect(grant).not.toContain("YOUR 7-DAY TRIAL");
    expect(grant).not.toContain("/chamber");
  });
});
