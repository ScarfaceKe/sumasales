import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";
import {
  PLAN_MATRIX,
  publishAllowedForTier,
  slotsForTier,
  slotTimeUtc,
} from "../convex/postPlanner";

const modules = import.meta.glob("../convex/**/*.ts");
const DAY = 24 * 60 * 60 * 1000;

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");

/**
 * PLAN MATRIX CONTRACT (owner's spec):
 *   FREE    → 1 photo/day, Facebook only.
 *   BASIC   → 3 video slots (09:00/13:00/19:00), EVERY video slot is a REEL
 *             posted to FB AND IG → 3 videos a day per platform, 6 in total,
 *             PLUS 2 stories a day (FB + IG). No TikTok (Premium step up).
 *   PREMIUM → 16 posts/day, video-weighted: 8 videos + 5 photo posts +
 *             1 story each on FB, IG and TikTok. FB & IG reels share the same
 *             times (14:00 + 19:00). TikTok feed is videos-only.
 *
 * The publish gate must independently enforce the same rules so a stale
 * scheduled row can never deliver the wrong plan's post.
 */

const count = <T>(arr: T[], pred: (x: T) => boolean) => arr.filter(pred).length;

describe("PLAN_MATRIX composition", () => {
  it("free = 1 photo/day, Facebook only", () => {
    const slots = PLAN_MATRIX.free;
    expect(slots).toHaveLength(1);
    expect(slots[0]).toMatchObject({
      platform: "facebook",
      mediaType: "image",
      format: "feed",
    });
  });

  it("basic = 3 VIDEO REELS a day on each of Facebook and Instagram, plus 2 stories", () => {
    const slots = PLAN_MATRIX.basic;
    expect(slots).toHaveLength(8);
    // Owner's rule: videos, not photos — every basic video slot is a reel.
    expect(count(slots, (s) => s.mediaType === "video")).toBe(6);
    expect(count(slots, (s) => s.format === "reel")).toBe(6);
    expect(count(slots, (s) => s.format === "feed")).toBe(0);
    // The daily story pair is the one photo lane basic has (FB + IG).
    expect(count(slots, (s) => s.format === "story")).toBe(2);
    expect(count(slots, (s) => s.mediaType === "image")).toBe(2);
    expect(
      slots.filter((s) => s.format === "story").map((s) => s.platform).sort(),
    ).toEqual(["facebook", "instagram"]);
    // No TikTok — that stays the Premium step up.
    expect(slots.some((s) => s.platform === "tiktok")).toBe(false);
    // Each of the 3 specified times appears exactly twice: once FB, once IG.
    for (const hour of [9, 13, 19]) {
      const at = slots.filter((s) => s.hour === hour);
      expect(at).toHaveLength(2);
      expect(at.map((s) => s.platform).sort()).toEqual(["facebook", "instagram"]);
    }
    // 3 videos a day on EACH platform, 6 in total (+ one story each).
    expect(count(slots, (s) => s.platform === "facebook")).toBe(4);
    expect(count(slots, (s) => s.platform === "instagram")).toBe(4);
    expect(
      count(slots, (s) => s.platform === "facebook" && s.format === "reel"),
    ).toBe(3);
    expect(
      count(slots, (s) => s.platform === "instagram" && s.format === "reel"),
    ).toBe(3);
  });

  it("premium = 16 posts/day: 5 photo posts, 8 videos, 3 stories, video-weighted", () => {
    const slots = PLAN_MATRIX.premium;
    expect(slots).toHaveLength(16);
    expect(count(slots, (s) => s.mediaType === "image")).toBe(8); // 5 photo posts + 3 stories
    expect(count(slots, (s) => s.format === "feed" && s.mediaType === "image")).toBe(5);
    expect(count(slots, (s) => s.mediaType === "video")).toBe(8);
    // Still video-weighted: more videos than PHOTO POSTS (stories are a
    // separate lane, so 8 videos vs 8 image slots is the owner's own split).
    expect(count(slots, (s) => s.mediaType === "video")).toBeGreaterThan(
      count(slots, (s) => s.format === "feed" && s.mediaType === "image"),
    );
    // Exactly one story per platform, all three present.
    expect(slots.filter((s) => s.format === "story").map((s) => s.platform).sort())
      .toEqual(["facebook", "instagram", "tiktok"]);
    // Every story is a photo, never a video.
    expect(slots.filter((s) => s.format === "story").every((s) => s.mediaType === "image"))
      .toBe(true);
    // TikTok FEED is videos-only (the story is its one photo lane).
    expect(
      slots.filter((s) => s.platform === "tiktok" && s.format !== "story").every((s) => s.mediaType === "video"),
    ).toBe(true);
    // Reels are videos-only.
    expect(slots.filter((s) => s.format === "reel").every((s) => s.mediaType === "video"))
      .toBe(true);
    // FB and IG reels run at the SAME times: 14:00 and 19:00.
    for (const hour of [14, 19]) {
      const reels = slots.filter((s) => s.format === "reel" && s.hour === hour);
      expect(reels.map((s) => s.platform).sort()).toEqual(["facebook", "instagram"]);
    }
    // All three platforms are actually served.
    expect(new Set(slots.map((s) => s.platform))).toEqual(
      new Set(["facebook", "instagram", "tiktok"]),
    );
  });

  it("a basic reel slot with NO video ad in the catalogue still posts (honest photo fallback)", () => {
    // A video cannot be invented, so a basic subscriber whose chosen products
    // own no video ad would otherwise get NOTHING posted — a paying customer
    // worse off than the photo plan they had before. The slot becomes the
    // honest feed photo at the same time, decided from the LANES so the
    // idempotency key cannot drift between sweeps.
    const planner = read("../convex/postPlanner.ts");
    expect(planner).toContain('tier === "basic" && slot.mediaType === "video" && videoLane.length === 0');
    expect(planner).toContain('{ ...slot, mediaType: "image", format: "feed" }');
    // Slot identity is platform + time, so a plan change (basic reel → premium
    // feed video at the same minute) can never queue two posts at once.
    expect(planner).toContain('`${p.platform}:${p.scheduledAt ?? 0}`');
    expect(planner).toContain('existingKeys.has(`${effective.platform}:${when}`)');
  });

  it("slotsForTier falls back to free for an unknown tier", () => {
    expect(slotsForTier("unknown" as never)).toEqual(PLAN_MATRIX.free);
  });
});

describe("publishAllowedForTier (publish-time gate)", () => {
  const fbPhoto = { platform: "facebook" as const, mediaType: "image" as const, format: "feed" as const };
  const igPhoto = { platform: "instagram" as const, mediaType: "image" as const, format: "feed" as const };
  const ttVideo = { platform: "tiktok" as const, mediaType: "video" as const, format: "feed" as const };
  const fbReel = { platform: "facebook" as const, mediaType: "video" as const, format: "reel" as const };
  const fbStory = { platform: "facebook" as const, mediaType: "image" as const, format: "story" as const };

  it("free: Facebook photo yes, everything else no (free stays photo-only)", () => {
    expect(publishAllowedForTier("free", fbPhoto).allowed).toBe(true);
    expect(publishAllowedForTier("free", igPhoto).allowed).toBe(false);
    expect(publishAllowedForTier("free", ttVideo).allowed).toBe(false);
    expect(publishAllowedForTier("free", fbReel).allowed).toBe(false);
    expect(publishAllowedForTier("free", fbStory).allowed).toBe(false);
    expect(
      publishAllowedForTier("free", { platform: "facebook", mediaType: "video", format: "feed" }).allowed,
    ).toBe(false);
  });

  it("basic: FB/IG videos + reels YES (that is the basic plan); TikTok blocked, FB/IG stories allowed", () => {
    // Owner's rule: "the basic user should get 3 videos a day on instagram and
    // facebook on the specified time". The gate must let every basic matrix
    // slot out — and still block the two Premium-only lanes.
    for (const slot of PLAN_MATRIX.basic) {
      const gate = publishAllowedForTier("basic", {
        platform: slot.platform,
        mediaType: slot.mediaType,
        format: slot.format,
      });
      expect(gate.allowed, `${slot.platform} ${slot.format} ${slot.hour}:${slot.minute}`).toBe(true);
    }
    expect(publishAllowedForTier("basic", { platform: "facebook", mediaType: "video", format: "feed" }).allowed).toBe(true);
    expect(publishAllowedForTier("basic", { platform: "instagram", mediaType: "video", format: "reel" }).allowed).toBe(true);
    // Photos are still perfectly legal on basic (the honest fallback when the
    // catalogue owns no video ad).
    expect(publishAllowedForTier("basic", fbPhoto).allowed).toBe(true);
    expect(publishAllowedForTier("basic", igPhoto).allowed).toBe(true);
    // The daily FB + IG story pair is part of basic now.
    expect(publishAllowedForTier("basic", fbStory).allowed).toBe(true);
    expect(
      publishAllowedForTier("basic", {
        platform: "instagram",
        mediaType: "image",
        format: "story",
      }).allowed,
    ).toBe(true);
    // TikTok stays closed on every plan below premium — stories included.
    expect(publishAllowedForTier("basic", ttVideo).allowed).toBe(false);
    expect(
      publishAllowedForTier("basic", {
        platform: "tiktok",
        mediaType: "image",
        format: "story",
      }).allowed,
    ).toBe(false);
  });

  it("premium: everything the matrix schedules is allowed", () => {
    for (const slot of PLAN_MATRIX.premium) {
      const gate = publishAllowedForTier("premium", {
        platform: slot.platform,
        mediaType: slot.mediaType,
        format: slot.format,
      });
      expect(gate.allowed, `${slot.platform} ${slot.format} ${slot.hour}:${slot.minute}`).toBe(true);
    }
  });

  it("platform honesty: TikTok FEED photo and photo-reel are blocked for ANY tier", () => {
    expect(publishAllowedForTier("premium", { ...ttVideo, mediaType: "image" }).allowed).toBe(false);
    expect(publishAllowedForTier("premium", { ...fbReel, mediaType: "image" }).allowed).toBe(false);
  });

  it("stories never go out as a video, and TikTok stories stay premium", () => {
    expect(publishAllowedForTier("premium", fbStory).allowed).toBe(true);
    // Free has no story slot at all (one Facebook photo a day).
    expect(publishAllowedForTier("free", fbStory).allowed).toBe(false);
    expect(
      publishAllowedForTier("premium", { platform: "tiktok", mediaType: "image", format: "story" })
        .allowed,
    ).toBe(true);
    // A video never goes out as a story on any platform.
    expect(
      publishAllowedForTier("premium", { platform: "instagram", mediaType: "video", format: "story" })
        .allowed,
    ).toBe(false);
    expect(
      publishAllowedForTier("premium", { platform: "tiktok", mediaType: "video", format: "story" })
        .allowed,
    ).toBe(false);
  });
});

/**
 * AUTO-POST CADENCE (owner's spec — final form):
 *   "if they joined at 10.00am they get their first auto post at the next
 *    scheduled time by the system, not tomorrow … if they joined at night
 *    they get their morning post."
 *
 * Three mechanisms pin that promise:
 *   1. INSTANT single-user runs fired by every event that changes what someone
 *      may post — picking products, connecting an account, the trial grant
 *      and every payment (see `adaptiveCtas.test.ts` for the same-day slot
 *      math: today's 13:00 wins over tomorrow's at a 10:00 join);
 *   2. a DAILY top-up cron that re-runs the same idempotent planner as a
 *      backstop, so tomorrow is always covered (the Sunday run alone left
 *      mid-week joiners with nothing until the weekend);
 *   3. idempotent keys so a re-run never duplicates a slot.
 */
describe("auto-posting is DAILY + instant, never weekly-only", () => {
  const crons = read("../convex/crons.ts");
  const planner = read("../convex/postPlanner.ts");
  const distributor = read("../convex/distributorProducts.ts");
  const social = read("../convex/socialConnections.ts");
  const zernio = read("../convex/zernioConnect.ts");

  it("a daily top-up cron re-runs the planner at 21:00 Nairobi", () => {
    expect(crons).toMatch(
      /"daily-post-topup"[\s\S]*?"0 18 \* \* \*"[\s\S]*?internal\.postPlanner\.cronScheduleWeeklyPosts/,
    );
    // The weekly 7-day fill still exists — it is no longer the ONLY trigger.
    expect(crons).toContain('"weekly-post-scheduler"');
  });

  it("the planner can schedule ONE user instantly (and never chains pages)", () => {
    expect(planner).toContain('onlyUserId: v.optional(v.id("users"))');
    expect(planner).toContain("A single-user run never chains");
    // Tomorrow is day 0 — day 1 of the rolling window (today's own slot is
    // offered separately by the IMMEDIATE EFFECT branch, pinned in
    // adaptiveCtas.test.ts).
    expect(slotTimeUtc(0, 9, 0, Date.UTC(2026, 0, 14, 10, 0, 0))).toBe(
      Date.UTC(2026, 0, 15, 6, 0, 0),
    );
  });

  it("selecting products OR connecting an account fires that instant run", () => {
    for (const [name, src] of [
      ["product selection", distributor],
      ["native connect", social],
      ["zernio connect", zernio],
    ] as const) {
      expect(src, name).toContain("internal.postPlanner.planPage");
      expect(src, name).toContain("onlyUserId");
    }
    expect(distributor).toContain("INSTANT SCHEDULE");
    expect(social).toContain("INSTANT SCHEDULE");
  });

  it("a trial grant AND a payment both re-run that user's scheduler immediately", () => {
    const subs = read("../convex/subscriptions.ts");
    // Trial grant: tier becomes Basic → the missing FB+IG slots fill now.
    const trialBlock = subs.slice(
      subs.indexOf("export const startTrial"),
      subs.indexOf("export const checkTrialEnd"),
    );
    expect(trialBlock).toContain("internal.postPlanner.planPage");
    expect(trialBlock).toContain("onlyUserId: userId");
    // Payment activation: tier becomes basic/premium → premium's video,
    // reel, story and TikTok slots queue today instead of at the next sweep.
    const activationBlock = subs.slice(
      subs.indexOf("async function activateSubscription"),
      subs.indexOf("function nowMs"),
    );
    expect(activationBlock).toContain("internal.postPlanner.planPage");
    expect(activationBlock).toContain("onlyUserId: subscription.userId");
  });

  it("every trigger is guarded — scheduling can never fail the action that fired it", () => {
    for (const [name, src] of [
      ["product selection", distributor],
      ["native connect", social],
      ["zernio connect", zernio],
      ["trial + payment", read("../convex/subscriptions.ts")],
    ] as const) {
      expect(src, name).toMatch(/try \{[\s\S]{0,300}internal\.postPlanner\.planPage/);
    }
  });

  it("the daily walk is idempotent — already-scheduled slots are skipped, not duplicated", () => {
    expect(planner).toContain("existingKeys");
    expect(planner).toContain('q.eq("userId", user._id).eq("status", "scheduled")');
  });
});

describe("slotTimeUtc (Nairobi UTC+3)", () => {
  it("schedules 09:00 Nairobi = 06:00 UTC the NEXT day for day 0", () => {
    // Wed 2026-01-14 10:00 UTC.
    const now = Date.UTC(2026, 0, 14, 10, 0, 0);
    expect(slotTimeUtc(0, 9, 0, now)).toBe(Date.UTC(2026, 0, 15, 6, 0, 0));
  });

  it("day 1 is exactly 24h after day 0 for the same slot", () => {
    const now = Date.UTC(2026, 0, 14, 10, 0, 0);
    expect(slotTimeUtc(1, 9, 0, now) - slotTimeUtc(0, 9, 0, now)).toBe(24 * 60 * 60 * 1000);
  });

  it("keeps the slot on Nairobi wall-clock across a month boundary", () => {
    // 2026-01-31 10:00 UTC → day 0 (tomorrow) is already Feb in Nairobi terms:
    // 09:00 Nairobi = 06:00 UTC on 2026-02-01, and Date.UTC must roll over
    // cleanly instead of producing an invalid date.
    const now = Date.UTC(2026, 0, 31, 10, 0, 0);
    expect(slotTimeUtc(0, 9, 0, now)).toBe(Date.UTC(2026, 1, 1, 6, 0, 0));
    expect(slotTimeUtc(1, 9, 0, now)).toBe(Date.UTC(2026, 1, 2, 6, 0, 0));
  });
});

/**
 * NO VIDEO AD → STILL A REAL POST (owner's report, 24 Oct 2026: "some of
 * their connected accounts are not being posted as they should and the system
 * is not as active as it should be").
 *
 * Premium's matrix is video-weighted, but a video cannot be invented. When
 * the distributor's products own only photos, every reel slot used to die
 * silently — Instagram and Facebook went quiet at 14:00/19:00 and TikTok got
 * only its evening story. The slot now becomes the honest FEED PHOTO at the
 * same minute (except TikTok, whose feed is video-only).
 */
describe("premium without video ads still posts at every reel time", () => {
  it("turns dry video slots into feed photos on FB/IG and never invents a TikTok video", async () => {
    const t = convexTest(schema, modules);
    const seeded = await t.run(async (ctx: any) => {
      const userId = await ctx.db.insert("users", {
        email: "premium-photos@example.com",
        name: "Photo Only Premium",
        username: "photo_premium",
        whatsappNumber: "+254712345678",
        subscriptionPlan: "premium",
        subscriptionExpiresAt: Date.now() + 30 * DAY,
      });
      for (const platform of ["facebook", "instagram", "tiktok"] as const) {
        await ctx.db.insert("connectedAccounts", {
          userId,
          platform,
          platformUserId: `${platform}-page`,
          accountName: platform,
          accessToken: "token",
          isActive: true,
          connectedAt: Date.now(),
        });
      }
      // 12 products, ALL photo-only. Enough room for a full day under the
      // "no product twice in a day" rule.
      for (let i = 1; i <= 12; i++) {
        const productId = await ctx.db.insert("products", {
          name: `Photo Product ${i}`,
          category: "BF Suma",
          description: "desc",
          benefits: ["benefit"],
          usage: "as directed",
          keyIngredients: ["ingredient"],
          frequentlyAskedQuestions: [],
          price: "KES 1000",
          adImageUrls: [`https://cdn.example/${i}.jpg`],
        });
        await ctx.db.insert("distributorProducts", {
          userId,
          productId,
          selectedAt: Date.now() - 60 * DAY,
          lockedUntil: Date.now() - 30 * DAY,
          totalViews: 0,
          totalClicks: 0,
          totalEngagement: 0,
          postCount: 0,
          isActive: true,
          hashtagHistory: [],
        });
      }
      return { userId };
    });

    await t.mutation(internal.postPlanner.planPage, { onlyUserId: seeded.userId });
    const posts = await t.run(async (ctx: any) =>
      ctx.db
        .query("posts")
        .withIndex("by_user", (q: any) => q.eq("userId", seeded.userId))
        .collect(),
    );
    expect(posts.length).toBeGreaterThan(0);

    const nairobiHour = (ts: number) => new Date(ts + 3 * 60 * 60 * 1000).getUTCHours();

    // The reel slot on Instagram was filled with an honest feed photo…
    expect(
      posts.some(
        (p: any) =>
          p.platform === "instagram" &&
          p.format === "feed" &&
          p.mediaType === "image" &&
          nairobiHour(p.scheduledAt) === 14,
      ),
    ).toBe(true);
    // …and the Facebook reel slot at 19:00 too.
    expect(
      posts.some(
        (p: any) =>
          p.platform === "facebook" &&
          p.format === "feed" &&
          p.mediaType === "image" &&
          nairobiHour(p.scheduledAt) === 19,
      ),
    ).toBe(true);

    // NEVER a lie: no reel without a video, no TikTok feed post without one.
    expect(posts.some((p: any) => p.format === "reel")).toBe(false);
    expect(posts.some((p: any) => p.platform === "tiktok" && p.format === "feed")).toBe(
      false,
    );
    // TikTok's photo story lane still runs.
    expect(
      posts.some((p: any) => p.platform === "tiktok" && p.format === "story"),
    ).toBe(true);
  });
});

describe("an owner-granted Premium gets the same TikTok plan as a paid one", () => {
  it("schedules TikTok feed + story for an admin grant with no subscription expiry", async () => {
    // THE OWNER'S RULE (2 Nov 2026): premium means premium whether the owner
    // granted it from the admin panel or the distributor paid through M-Pesa.
    // A grant is `innerCircle.active` with no subscription expiry; the planner
    // must read it through resolveTier, not a raw expiry check.
    const t = convexTest(schema, modules);
    const seeded = await t.run(async (ctx: any) => {
      const userId = await ctx.db.insert("users", {
        email: "granted-premium@example.com",
        name: "Granted Premium",
        username: "granted_premium",
        whatsappNumber: "+254712345678",
        subscriptionPlan: "free",
        innerCircle: {
          memberIdSince: Date.now() - 30 * DAY,
          active: true,
          suspendedByOwner: false,
          masterKey: false,
        },
      });
      for (const platform of ["facebook", "instagram", "tiktok"] as const) {
        await ctx.db.insert("connectedAccounts", {
          userId,
          platform,
          platformUserId: `${platform}-page`,
          accountName: platform,
          accessToken: "token",
          isActive: true,
          connectedAt: Date.now(),
        });
      }
      for (let i = 1; i <= 6; i++) {
        const productId = await ctx.db.insert("products", {
          name: `Granted Product ${i}`,
          category: "BF Suma",
          description: "desc",
          benefits: ["benefit"],
          usage: "as directed",
          keyIngredients: ["ingredient"],
          frequentlyAskedQuestions: [],
          price: "KES 1000",
          adImageUrls: [`https://cdn.example/${i}.jpg`],
          videoAdUrls: [`https://cdn.example/${i}.mp4`],
        });
        await ctx.db.insert("distributorProducts", {
          userId,
          productId,
          selectedAt: Date.now() - 60 * DAY,
          lockedUntil: Date.now() - 30 * DAY,
          totalViews: 0,
          totalClicks: 0,
          totalEngagement: 0,
          postCount: 0,
          isActive: true,
          hashtagHistory: [],
        });
      }
      return { userId };
    });

    await t.mutation(internal.postPlanner.planPage, { onlyUserId: seeded.userId });
    const posts = await t.run(async (ctx: any) =>
      ctx.db
        .query("posts")
        .withIndex("by_user", (q: any) => q.eq("userId", seeded.userId))
        .collect(),
    );

    expect(
      posts.some((p: any) => p.platform === "tiktok" && p.format === "feed"),
    ).toBe(true);
    expect(
      posts.some((p: any) => p.platform === "tiktok" && p.format === "story"),
    ).toBe(true);
  });
});

describe("a large selected catalogue rotates fully", () => {
  it("serves all 39 selected products with media in one weekly plan", async () => {
    const t = convexTest(schema, modules);
    const seeded = await t.run(async (ctx: any) => {
      const userId = await ctx.db.insert("users", {
        email: "large-catalogue@example.com",
        name: "Large Catalogue",
        username: "large_catalogue",
        whatsappNumber: "+254712345678",
        subscriptionPlan: "premium",
        subscriptionExpiresAt: Date.now() + 30 * DAY,
      });
      for (const platform of ["facebook", "instagram", "tiktok"] as const) {
        await ctx.db.insert("connectedAccounts", {
          userId,
          platform,
          platformUserId: `${platform}-page`,
          accountName: platform,
          accessToken: "token",
          isActive: true,
          connectedAt: Date.now(),
        });
      }
      for (let i = 1; i <= 39; i++) {
        const productId = await ctx.db.insert("products", {
          name: `Catalogue Product ${i}`,
          category: "BF Suma",
          description: "desc",
          benefits: ["benefit"],
          usage: "as directed",
          keyIngredients: ["ingredient"],
          frequentlyAskedQuestions: [],
          price: "KES 1000",
          adImageUrls: [`https://cdn.example/catalogue-${i}.jpg`],
          videoAdUrls: [`https://cdn.example/catalogue-${i}.mp4`],
        });
        await ctx.db.insert("distributorProducts", {
          userId,
          productId,
          selectedAt: Date.now() - 60 * DAY,
          lockedUntil: Date.now() - 30 * DAY,
          totalViews: 0,
          totalClicks: 0,
          totalEngagement: 0,
          postCount: 0,
          isActive: true,
          hashtagHistory: [],
        });
      }
      return { userId };
    });

    await t.mutation(internal.postPlanner.planPage, { onlyUserId: seeded.userId });
    const posts = await t.run(async (ctx: any) =>
      ctx.db
        .query("posts")
        .withIndex("by_user", (q: any) => q.eq("userId", seeded.userId))
        .collect(),
    );
    const scheduledProductIds = new Set(
      posts.map((post: any) => post.productId).filter(Boolean),
    );
    expect(scheduledProductIds.size).toBe(39);
  });
});

describe("repairDuplicateScheduledPosts", () => {
  it("repairs future auto media duplicates without touching published, welcome, campaign, or past rows", async () => {
    const t = convexTest(schema, modules);
    const seeded = await t.run(async (ctx: any) => {
      const userId = await ctx.db.insert("users", {
        email: "repair-rotation@example.com",
        name: "Repair Rotation",
        username: "repair_rotation",
        whatsappNumber: "+254712345678",
        subscriptionPlan: "free",
      });
      const productId = await ctx.db.insert("products", {
        name: "Repair Product",
        category: "BF Suma",
        description: "desc",
        benefits: ["benefit"],
        usage: "as directed",
        keyIngredients: ["ingredient"],
        frequentlyAskedQuestions: [],
        price: "KES 1000",
      });
      const now = Date.now();
      const base = {
        userId,
        productId,
        platform: "facebook" as const,
        content: "",
        caption: "repair test",
        hashtags: [],
        mediaType: "video" as const,
        format: "reel" as const,
        postType: "product" as const,
        creator: "sumasales" as const,
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      };
      const publishedId = await ctx.db.insert("posts", {
        ...base,
        status: "published",
        imageUrl: "https://cdn.example/repeat.mp4",
        scheduledAt: now - DAY,
        publishedAt: now - DAY / 2,
      });
      const keepId = await ctx.db.insert("posts", {
        ...base,
        status: "scheduled",
        imageUrl: "https://cdn.example/unique.mp4",
        scheduledAt: now + DAY,
      });
      const publishedRepeatId = await ctx.db.insert("posts", {
        ...base,
        status: "scheduled",
        imageUrl: "https://cdn.example/repeat.mp4",
        scheduledAt: now + 2 * DAY,
      });
      const queuedRepeatId = await ctx.db.insert("posts", {
        ...base,
        status: "scheduled",
        imageUrl: "https://cdn.example/unique.mp4",
        scheduledAt: now + 3 * DAY,
      });
      const welcomeId = await ctx.db.insert("posts", {
        ...base,
        isWelcomePost: true,
        status: "scheduled",
        imageUrl: "https://cdn.example/repeat.mp4",
        scheduledAt: now + 4 * DAY,
      });
      const campaignId = await ctx.db.insert("posts", {
        ...base,
        growthKey: "repair-campaign-test",
        status: "scheduled",
        imageUrl: "https://cdn.example/repeat.mp4",
        scheduledAt: now + 5 * DAY,
      });
      const pastId = await ctx.db.insert("posts", {
        ...base,
        status: "scheduled",
        imageUrl: "https://cdn.example/repeat.mp4",
        scheduledAt: now - 2 * DAY,
      });
      return { userId, publishedId, keepId, publishedRepeatId, queuedRepeatId, welcomeId, campaignId, pastId };
    });

    const dry = await t.mutation(internal.postPlanner.repairDuplicateScheduledPosts, {
      dryRun: true,
      onlyUserId: seeded.userId,
      onlyMediaType: "video",
    });
    expect(dry).toMatchObject({ dryRun: true, deleted: 0, duplicates: 2, users: 1 });

    const repaired = await t.mutation(internal.postPlanner.repairDuplicateScheduledPosts, {
      onlyUserId: seeded.userId,
      onlyMediaType: "video",
    });
    expect(repaired.deleted).toBe(2);

    const remaining = await t.run(async (ctx: any) =>
      ctx.db
        .query("posts")
        .withIndex("by_user", (q: any) => q.eq("userId", seeded.userId))
        .collect(),
    );
    const ids = new Set(remaining.map((post: any) => post._id));
    expect(ids.has(seeded.publishedId)).toBe(true);
    expect(ids.has(seeded.keepId)).toBe(true);
    expect(ids.has(seeded.welcomeId)).toBe(true);
    expect(ids.has(seeded.campaignId)).toBe(true);
    expect(ids.has(seeded.pastId)).toBe(true);
    expect(ids.has(seeded.publishedRepeatId)).toBe(false);
    expect(ids.has(seeded.queuedRepeatId)).toBe(false);
  });
});

describe("ad rotation seed cost guards", () => {
  // The seed only decides which ad runs next; the window is at most 13 picks,
  // so anything older than a couple of days can never change the outcome. An
  // unbounded read here runs for EVERY user on EVERY planning run, and a
  // long-tenured distributor has thousands of published posts. Scheduled rows
  // are different: the idempotency query already fetched every one, so reusing
  // that array costs no extra read and must include the soonest rows.
  const src = read("../../src/convex/postPlanner.ts");

  it("reads published history newest-first with a .take(...) bound", () => {
    expect(src).toMatch(
      /withIndex\("by_user_status"[\s\S]{0,120}?eq\("status", "published"\)[\s\S]{0,120}?\.order\("desc"\)[\s\S]{0,60}?\.take\(ROTATION_SEED_LIMIT\)/,
    );
  });

  it("never collects the published history unbounded", () => {
    const block = src.slice(
      src.indexOf('eq("status", "published")'),
      src.indexOf('eq("status", "published")') + 400,
    );
    expect(block).not.toMatch(/\.collect\(\)/);
  });

  it("seeds every scheduled row, soonest first, without a second read", () => {
    // The old code sorted newest-first and kept only the farthest-away 60,
    // which dropped the rows publishing next from rotation memory.
    expect(src).toContain("let rotationPosts: Doc<\"posts\">[] = soonestFirst;");
    expect(src).not.toContain("soonestFirst.slice(0, ROTATION_SEED_LIMIT)");
    expect(src).toMatch(
      /soonestFirst = \[\.\.\.existingScheduled\]\.sort\(\s*\(a, b\) => \(a\.scheduledAt \?\? 0\) - \(b\.scheduledAt \?\? 0\),\s*\)/,
    );
    expect(src).not.toContain("existingScheduled.slice(-ROTATION_SEED_LIMIT)");
  });
});
