import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { premiumGrant, resolveTier } from "../convex/miniAi";

/**
 * REAL BACKEND TESTS (convex-test) — every rule below runs as actual Convex
 * code against an in-memory deployment with the real schema, not as a string
 * pin. This is the end-to-end seam the repo was missing: the trial auto-start
 * gate, the once-per-platform ledger, and the video-first welcome pick.
 */
const modules = import.meta.glob("../convex/**/*.ts");

type Seed = {
  userId: any;
  productId?: any;
  secondProductId?: any;
};

/** A registered newcomer with the given onboarding pieces in place. */
async function seedUser(
  t: ReturnType<typeof convexTest>,
  opts: {
    products?: number;
    social?: Array<"facebook" | "instagram" | "tiktok">;
    videoAd?: boolean;
    email?: string;
  } = {},
): Promise<Seed> {
  return t.run(async (ctx: any) => {
    const userId = await ctx.db.insert("users", {
      email: opts.email ?? "newcomer@example.com",
      name: "Newcomer",
      subscriptionPlan: "free",
    });

    const productIds: any[] = [];
    for (let i = 0; i < (opts.products ?? 0); i++) {
      const productId = await ctx.db.insert("products", {
        name: `Product ${i + 1}`,
        category: "Health & Wellness",
        description: "d",
        benefits: [],
        usage: "",
        keyIngredients: [],
        frequentlyAskedQuestions: [],
        ...(opts.videoAd === false
          ? { adImageUrls: [`https://cdn.example/photo-${i}.jpg`] }
          : { videoAdUrls: [`https://cdn.example/reel-${i}.mp4`] }),
      });
      productIds.push(productId);
      await ctx.db.insert("distributorProducts", {
        userId,
        productId,
        selectedAt: Date.now(),
        totalViews: 0,
        totalClicks: 0,
        totalEngagement: 0,
        postCount: 0,
        isActive: true,
        hashtagHistory: [],
      });
    }

    for (const platform of opts.social ?? []) {
      await ctx.db.insert("socialAccounts", {
        userId,
        platform,
        accountName: `${platform} page`,
        isConnected: true,
      });
    }

    return {
      userId,
      productId: productIds[0],
      secondProductId: productIds[1],
    };
  });
}

describe("trial auto-start — real backend", () => {
  it("starts the trial server-side once products and a social are both in place", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, { products: 1, social: ["facebook"] });

    const res = await t.mutation(internal.subscriptions._autoStartTrial, {
      userId,
    });
    expect(res).toEqual({ started: true });

    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(user.trialStartedAt).toBeTypeOf("number");
    expect(user.trialEndedAt).toBeUndefined();

    // Fraud ledger records the attempt even without client signals.
    const attempts = await t.run(async (ctx: any) =>
      ctx.db.query("trialAttempts").collect(),
    );
    expect(attempts).toHaveLength(1);
    expect(attempts[0].action).toBe("trial_started");
    expect(attempts[0].ipAddress).toBe("unknown");

    // One trial per account, forever — the safety net cannot double-start it.
    const again = await t.mutation(internal.subscriptions._autoStartTrial, {
      userId,
    });
    expect(again).toEqual({ started: false, reason: "already-trialed" });
    const attemptsAfter = await t.run(async (ctx: any) =>
      ctx.db.query("trialAttempts").collect(),
    );
    expect(attemptsAfter).toHaveLength(1);
  });

  it("refuses a brand-new account with no products and no socials", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, {});

    expect(
      await t.mutation(internal.subscriptions._autoStartTrial, { userId }),
    ).toEqual({ started: false, reason: "onboarding-incomplete" });
    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(user.trialStartedAt).toBeUndefined();
  });

  it("refuses products without a social, and a social without products", async () => {
    const t = convexTest(schema, modules);
    const productsOnly = await seedUser(t, {
      products: 2,
      email: "products@example.com",
    });
    const socialOnly = await seedUser(t, {
      social: ["instagram"],
      email: "social@example.com",
    });

    expect(
      await t.mutation(internal.subscriptions._autoStartTrial, {
        userId: productsOnly.userId,
      }),
    ).toEqual({ started: false, reason: "onboarding-incomplete" });
    expect(
      await t.mutation(internal.subscriptions._autoStartTrial, {
        userId: socialOnly.userId,
      }),
    ).toEqual({ started: false, reason: "onboarding-incomplete" });
  });

  it("refuses guest identities outright", async () => {
    const t = convexTest(schema, modules);
    const guestId = await t.run(async (ctx: any) =>
      ctx.db.insert("users", { isAnonymous: true }),
    );
    expect(
      await t.mutation(internal.subscriptions._autoStartTrial, {
        userId: guestId,
      }),
    ).toEqual({ started: false, reason: "anonymous" });
  });
});

describe("welcome rule — real backend", () => {
  it("schedules a VIDEO reel for an onboarded newcomer, exactly once", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, { products: 1, social: ["facebook"] });

    const first = await t.mutation(internal.welcomePosts._welcomeForPlatform, {
      userId,
      platform: "facebook",
    });
    expect(first.scheduled).toBeTruthy();

    const post = await t.run(async (ctx: any) => ctx.db.get(first.scheduled));
    expect(post).toMatchObject({
      mediaType: "video",
      format: "reel",
      isWelcomePost: true,
      imageUrl: "https://cdn.example/reel-0.mp4",
      platform: "facebook",
      status: "scheduled",
    });

    const second = await t.mutation(internal.welcomePosts._welcomeForPlatform, {
      userId,
      platform: "facebook",
    });
    expect(second.scheduled).toBeNull();
    expect(second.reason).toBe("already-lived");
  });

  it("falls back to the product's own photo when no video ad exists", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, {
      products: 1,
      social: ["instagram"],
      videoAd: false,
    });
    const res = await t.mutation(internal.welcomePosts._welcomeForPlatform, {
      userId,
      platform: "instagram",
    });
    const post = await t.run(async (ctx: any) => ctx.db.get(res.scheduled));
    expect(post).toMatchObject({
      mediaType: "image",
      format: "feed",
      isWelcomePost: true,
      imageUrl: "https://cdn.example/photo-0.jpg",
    });
  });

  it("gives Instagram a DIFFERENT product than Facebook when one is available", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, {
      products: 2,
      social: ["facebook", "instagram"],
    });

    const fb = await t.mutation(internal.welcomePosts._welcomeForPlatform, {
      userId,
      platform: "facebook",
    });
    const ig = await t.mutation(internal.welcomePosts._welcomeForPlatform, {
      userId,
      platform: "instagram",
    });

    const fbPost = await t.run(async (ctx: any) => ctx.db.get(fb.scheduled));
    const igPost = await t.run(async (ctx: any) => ctx.db.get(ig.scheduled));
    expect(fbPost.productId).not.toBe(igPost.productId);
    expect(igPost.mediaType).toBe("video");
  });

  it("refuses TikTok for a non-premium newcomer and never invents a post", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, { products: 1, social: ["tiktok"] });

    const res = await t.mutation(internal.welcomePosts._welcomeForPlatform, {
      userId,
      platform: "tiktok",
    });
    expect(res.scheduled).toBeNull();
    expect(res.reason).toBe("not-premium");

    const posts = await t.run(async (ctx: any) =>
      ctx.db.query("posts").collect(),
    );
    expect(posts).toHaveLength(0);
  });
});

describe("premium access by email — real backend", () => {
  it("grants premium to the account with that email and keeps it until removed", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, {
      products: 1,
      social: ["facebook"],
      email: "brenda@example.com",
    });

    const granted = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      // The owner may type it with capitals/spaces — the grant must still land.
      email: "  BRENDA@Example.com ",
      active: true,
    });
    expect(granted.ok).toBe(true);
    expect(granted.userId).toBe(userId);

    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(user.innerCircle.active).toBe(true);
    expect(user.innerCircle.masterKey).toBe(false);
    expect(premiumGrant(user)).toBe(true);
    expect(resolveTier(user)).toBe("premium");

    const logs = await t.run(async (ctx: any) =>
      ctx.db.query("subscriptionLogs").collect(),
    );
    expect(logs.some((l: any) => l.action === "premium_access_granted")).toBe(true);

    // Removing access takes premium away immediately.
    const removed = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "brenda@example.com",
      active: false,
    });
    expect(removed.ok).toBe(true);
    const after = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(after.innerCircle.active).toBe(false);
    expect(premiumGrant(after)).toBe(false);
    expect(resolveTier(after)).toBe("free");
  });

  it("still finds a legacy row whose stored email was not lowercased", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, { email: "legacy@example.com" });
    await t.run(async (ctx: any) => {
      await ctx.db.patch(userId, { email: "Legacy@Example.com" });
    });

    const res = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "Legacy@Example.com",
      active: true,
    });
    expect(res.ok).toBe(true);
    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(user.innerCircle.active).toBe(true);
  });

  it("refuses an email with no account and grants nobody", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { products: 1, social: ["facebook"], email: "real@example.com" });

    const res = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "nobody@example.com",
      active: true,
    });
    expect(res).toEqual({ ok: false, reason: "no_account" });

    const members = await t.run(async (ctx: any) =>
      ctx.db
        .query("users")
        .withIndex("by_inner_circle", (q: any) => q.eq("innerCircle.active", true))
        .collect(),
    );
    expect(members).toHaveLength(0);
  });

  it("the public grant is admin-password gated (the client cannot self-grant)", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, {
      products: 1,
      social: ["facebook"],
      email: "self@example.com",
    });

    await expect(
      t.mutation(api.innerCircle.setPremiumAccessByEmail, {
        adminPassword: "wrong-password",
        email: "self@example.com",
        active: true,
      } as any),
    ).rejects.toBeTruthy();

    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(user.innerCircle ?? null).toBeNull();
  });
});

describe("premium access is live — real backend", () => {
  it("the dashboard and store flip to Premium the moment the email is granted", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, {
      products: 1,
      social: ["facebook"],
      email: "live@example.com",
    });
    const as = t.withIdentity({ subject: userId });

    const before = await as.query(api.subscriptions.getCurrentPlan, {});
    expect(before.plan).toBe("free");
    expect(before.innerCircleActive).toBe(false);
    expect((await as.query(api.innerCircle.getMyMembership, {})).active).toBe(false);
    expect((await as.query(api.storeAI.getMyStoreAccess, {})).unlocked).toBe(false);

    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "live@example.com",
      active: true,
    });

    // Same session, same reactive reads — no reload, no re-login.
    const after = await as.query(api.subscriptions.getCurrentPlan, {});
    expect(after.plan).toBe("premium");
    expect(after.innerCircleActive).toBe(true);
    expect((await as.query(api.innerCircle.getMyMembership, {})).active).toBe(true);
    expect((await as.query(api.storeAI.getMyStoreAccess, {})).unlocked).toBe(true);

    // And removal is just as immediate.
    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "live@example.com",
      active: false,
    });
    expect((await as.query(api.subscriptions.getCurrentPlan, {})).plan).toBe("free");
    expect((await as.query(api.storeAI.getMyStoreAccess, {})).unlocked).toBe(false);
  });

  it("removing a grant during a live trial returns the account to Basic, not free", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, { email: "trialer@example.com" });
    await t.run(async (ctx: any) => {
      await ctx.db.patch(userId, {
        trialStartedAt: Date.now() - 24 * 60 * 60 * 1000,
        subscriptionPlan: "free",
      });
    });
    const as = t.withIdentity({ subject: userId });

    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "trialer@example.com",
      active: true,
    });
    expect((await as.query(api.subscriptions.getCurrentPlan, {})).plan).toBe("premium");

    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "trialer@example.com",
      active: false,
    });
    const back = await as.query(api.subscriptions.getCurrentPlan, {});
    expect(back.plan).toBe("basic");
    expect(back.isTrialActive).toBe(true);
  });

  it("granting a paid Basic customer upgrades them and removal restores Basic", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, { email: "basic@example.com" });
    await t.run(async (ctx: any) => {
      await ctx.db.patch(userId, {
        subscriptionPlan: "basic",
        subscriptionExpiresAt: Date.now() + 20 * 24 * 60 * 60 * 1000,
      });
    });
    const as = t.withIdentity({ subject: userId });

    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "basic@example.com",
      active: true,
    });
    expect((await as.query(api.subscriptions.getCurrentPlan, {})).plan).toBe("premium");

    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "basic@example.com",
      active: false,
    });
    expect((await as.query(api.subscriptions.getCurrentPlan, {})).plan).toBe("basic");
  });

  it("the admin overview reflects the grant immediately", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, { email: "listed@example.com" });
    // getAdminOverview is password-gated; verify the member directory shape
    // through the same index it reads (the UI gets it reactively).
    expect(
      (await t.run(async (ctx: any) =>
        ctx.db
          .query("users")
          .withIndex("by_inner_circle", (q: any) => q.eq("innerCircle.active", true))
          .collect(),
      )).length,
    ).toBe(0);

    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "listed@example.com",
      active: true,
    });
    const members = await t.run(async (ctx: any) =>
      ctx.db
        .query("users")
        .withIndex("by_inner_circle", (q: any) => q.eq("innerCircle.active", true))
        .collect(),
    );
    expect(members).toHaveLength(1);
    expect(members[0].email).toBe("listed@example.com");
  });
});

describe("trial-end report — real backend", () => {
  const DAY = 24 * 60 * 60 * 1000;

  /** A user whose trial started 8 days ago, with one live post and one lead. */
  async function seedFinishedTrial(t: ReturnType<typeof convexTest>) {
    const seed = await seedUser(t, {
      products: 1,
      social: ["facebook"],
      email: "trialer@example.com",
    });
    const now = Date.now();
    const start = now - 8 * DAY;
    await t.run(async (ctx: any) => {
      await ctx.db.patch(seed.userId, {
        name: "Brenda Atieno",
        trialStartedAt: start,
        subscriptionPlan: "free",
        whatsappNumber: "254712345678",
      });
      await ctx.db.insert("posts", {
        userId: seed.userId,
        productId: seed.productId,
        platform: "facebook",
        content: "Real post",
        caption: "Real post",
        hashtags: ["#bfsuma"],
        mediaType: "video",
        format: "reel",
        status: "published",
        publishedAt: start + DAY,
        postType: "product",
        whatsappClicks: 4,
        views: 500,
        engagement: 20,
      });
      // Outside the window — must never be counted.
      await ctx.db.insert("posts", {
        userId: seed.userId,
        platform: "facebook",
        content: "Old post",
        caption: "Old post",
        hashtags: [],
        mediaType: "image",
        format: "feed",
        status: "published",
        publishedAt: start - DAY,
        postType: "product",
        whatsappClicks: 99,
        views: 9999,
        engagement: 999,
      });
      await ctx.db.insert("leads", {
        userId: seed.userId,
        name: "Customer",
        platform: "facebook",
        message: "How much is it?",
        interestedProducts: ["Product 1"],
        status: "new",
        whatsappRedirected: true,
        createdAt: start + 2 * DAY,
        updatedAt: start + 2 * DAY,
        intentLevel: "interested",
      });
    });
    return { ...seed, start };
  }

  it("the daily sweep never marks an ACTIVE trial as reported", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedUser(t, { products: 1, social: ["facebook"] });
    const now = Date.now();
    // Day 3 of 7 — the trial is running, so nothing has ended.
    await t.run(async (ctx: any) => {
      await ctx.db.patch(seed.userId, {
        trialStartedAt: now - 3 * DAY,
        subscriptionPlan: "free",
      });
    });

    const res = await t.mutation(internal.subscriptions.cronCheckTrialEnds, {});
    expect(res.reportsSent).toBe(0);

    const user = await t.run(async (ctx: any) => ctx.db.get(seed.userId));
    // Regression: the paid-plan guard used to run BEFORE the end-of-trial
    // check, so an active trial (tier "basic") was stamped on day 3 and the
    // real report never went out at all.
    expect(user.trialReportSent).toBeUndefined();
  });

  it("an early daily sweep does not suppress the report the trial actually earns", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedUser(t, {
      products: 1,
      social: ["facebook"],
      email: "later@example.com",
    });
    const now = Date.now();
    await t.run(async (ctx: any) => {
      await ctx.db.patch(seed.userId, {
        name: "Later Larry",
        trialStartedAt: now - 2 * DAY,
        subscriptionPlan: "free",
        whatsappNumber: "254712345678",
      });
    });

    // Day 2 sweep: nothing to report, nothing stamped.
    expect(
      (await t.mutation(internal.subscriptions.cronCheckTrialEnds, {})).reportsSent,
    ).toBe(0);

    // The trial later ends; the same daily sweep must now deliver the report.
    await t.run(async (ctx: any) => {
      await ctx.db.patch(seed.userId, { trialStartedAt: now - 8 * DAY });
    });
    expect(
      (await t.mutation(internal.subscriptions.cronCheckTrialEnds, {})).reportsSent,
    ).toBe(1);

    const user = await t.run(async (ctx: any) => ctx.db.get(seed.userId));
    expect(user.trialReportSent).toBe(true);
    expect(user.subscriptionPlan).toBe("free");
  });

  it("sends ONE report with the trial's real numbers, then drops to free", async () => {
    const t = convexTest(schema, modules);
    const { userId, start } = await seedFinishedTrial(t);

    const res = await t.mutation(internal.subscriptions.cronCheckTrialEnds, {});
    expect(res.reportsSent).toBe(1);

    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(user.trialReportSent).toBe(true);
    expect(user.subscriptionPlan).toBe("free");
    expect(user.trialEndedAt).toBe(start + 7 * DAY);

    const reports = await t.run(async (ctx: any) =>
      ctx.db.query("weeklyReports").collect(),
    );
    expect(reports).toHaveLength(1);
    expect(reports[0].reportText).toContain("Hi Brenda");
    expect(reports[0].reportText).toContain("Views: 500");
    expect(reports[0].reportText).toContain("Likes & comments: 20");
    expect(reports[0].reportText).toContain("WhatsApp link taps: 4");
    expect(reports[0].reportText).toContain(
      "a tap opens your chat; a customer counts when they send you a message",
    );
    expect(reports[0].reportText).toContain("New customer conversations: 1");
    expect(reports[0].reportText).toContain("KES 999");
    expect(reports[0].reportText).toContain("/chamber");
    // The out-of-window post is not part of the story.
    expect(reports[0].reportText).not.toContain("9,999");

    // Exactly once: a second sweep finds the stamp and sends nothing.
    const again = await t.mutation(internal.subscriptions.cronCheckTrialEnds, {});
    expect(again.reportsSent).toBe(0);
    const after = await t.run(async (ctx: any) =>
      ctx.db.query("weeklyReports").collect(),
    );
    expect(after).toHaveLength(1);
  });

  it("never pitches the trial-ended message to a customer who upgraded", async () => {
    const t = convexTest(schema, modules);
    const { userId, start } = await seedFinishedTrial(t);
    await t.run(async (ctx: any) => {
      await ctx.db.patch(userId, {
        subscriptionPlan: "basic",
        subscriptionExpiresAt: Date.now() + 20 * DAY,
      });
    });

    const res = await t.mutation(internal.subscriptions.cronCheckTrialEnds, {});
    expect(res.reportsSent).toBe(0);

    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(user.subscriptionPlan).toBe("basic");
    expect(user.trialReportSent).toBe(true);
    const reports = await t.run(async (ctx: any) =>
      ctx.db.query("weeklyReports").collect(),
    );
    expect(reports).toHaveLength(0);
    expect(user.trialStartedAt).toBe(start);
  });

  it("the hourly guardian sends the same real report the hour the trial ends", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedFinishedTrial(t);

    await t.mutation(internal.subscriptionGuardian.cronEnforceSubscriptions, {});

    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(user.subscriptionPlan).toBe("free");
    expect(user.trialReportSent).toBe(true);

    const reports = await t.run(async (ctx: any) =>
      ctx.db.query("weeklyReports").collect(),
    );
    expect(reports).toHaveLength(1);
    expect(reports[0].reportText).toContain("Views: 500");
    expect(reports[0].reportText).toContain("New customer conversations: 1");
    expect(reports[0].reportText).toContain("Magic Chamber");

    const logs = await t.run(async (ctx: any) =>
      ctx.db.query("agentActionLog").collect(),
    );
    expect(logs.some((l: any) => l.kind === "trial_end_report")).toBe(true);
  });

  it("the hourly sweep can never take a paid plan away at trial end", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedFinishedTrial(t);
    await t.run(async (ctx: any) => {
      await ctx.db.patch(userId, {
        subscriptionPlan: "basic",
        subscriptionExpiresAt: Date.now() + 20 * DAY,
      });
    });

    await t.mutation(internal.subscriptionGuardian.cronEnforceSubscriptions, {});

    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(user.subscriptionPlan).toBe("basic");
    expect(user.subscriptionExpiresAt).toBeGreaterThan(Date.now());
    expect(user.trialEndedAt).toBeTypeOf("number");
    const reports = await t.run(async (ctx: any) =>
      ctx.db.query("weeklyReports").collect(),
    );
    expect(reports).toHaveLength(0);
  });
});

describe("WhatsApp click redirect — real backend", () => {
  /** A user with a store number and one post in the given status. */
  async function seedClickPost(
    t: ReturnType<typeof convexTest>,
    opts: {
      status: "published" | "scheduled";
      number?: string | null;
      /** When the post went live. Defaults to now (inside the settle window). */
      publishedAt?: number;
    },
  ) {
    const seed = await seedUser(t, { products: 1, social: ["facebook"] });
    return t.run(async (ctx: any) => {
      if (opts.number !== null) {
        await ctx.db.insert("miniStores", {
          userId: seed.userId,
          storeSlug: "click-store",
          storeName: "Click Store",
          whatsappNumber: opts.number ?? "254712345678",
          selectedProducts: [seed.productId],
          isActive: true,
          totalViews: 0,
          totalOrders: 0,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
      }
      const postId = await ctx.db.insert("posts", {
        userId: seed.userId,
        productId: seed.productId,
        platform: "facebook",
        content: "Real post",
        caption: "Real post",
        hashtags: [],
        mediaType: "image",
        format: "feed",
        status: opts.status,
        ...(opts.status === "published"
          ? { publishedAt: opts.publishedAt ?? Date.now() }
          : {}),
        postType: "product",
        whatsappClicks: 2,
        views: 0,
        engagement: 0,
      });
      return { userId: seed.userId, postId };
    });
  }

  it("counts a real click and forwards to the distributor's own number", async () => {
    const t = convexTest(schema, modules);
    // Published 10 minutes ago — past the unfurl settle window.
    const { postId } = await seedClickPost(t, {
      status: "published",
      publishedAt: Date.now() - 10 * 60 * 1000,
    });

    const res = await t.mutation(api.postMetrics.recordWhatsAppClick, {
      postId,
      count: true,
    });
    // The SAME distributor chat, with the first message already typed — new
    // here, but `wa.me/<their number>` is still exactly where the tap lands.
    expect(res.url).toMatch(/^https:\/\/wa\.me\/254712345678\?text=/);
    expect(res.digits).toBe("254712345678");
    expect(res.webUrl).toContain("web.whatsapp.com/send?phone=254712345678");

    const post = await t.run(async (ctx: any) => ctx.db.get(postId));
    expect(post.whatsappClicks).toBe(3);
  });

  it("an unconfirmed page load never counts", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedClickPost(t, {
      status: "published",
      publishedAt: Date.now() - 10 * 60 * 1000,
    });

    // Resolving the destination (or an old cached bundle) does not confirm a
    // deliberate tap. Fail closed: omitted is not a click.
    const res = await t.mutation(api.postMetrics.recordWhatsAppClick, { postId });
    expect(res.counted).toBe(false);
    const post = await t.run(async (ctx: any) => ctx.db.get(postId));
    expect(post.whatsappClicks).toBe(2);
  });

  it("does not count the distributor's own test click", async () => {
    const t = convexTest(schema, modules);
    const { userId, postId } = await seedClickPost(t, {
      status: "published",
      publishedAt: Date.now() - 10 * 60 * 1000,
    });

    const res = await t
      .withIdentity({ subject: userId })
      .mutation(api.postMetrics.recordWhatsAppClick, {
        postId,
        count: true,
      });

    // The seller is still forwarded to their own chat…
    expect(res.url).toMatch(/^https:\/\/wa\.me\/254712345678\?text=/);
    expect(res.counted).toBe(false);
    // …but their test open never becomes a customer click.
    const post = await t.run(async (ctx: any) => ctx.db.get(postId));
    expect(post.whatsappClicks).toBe(2);
  });

  it("an unfurl burst right after publishing is forwarded but never counted", async () => {
    const t = convexTest(schema, modules);
    // Just published: every link preview fetches this within seconds.
    const { postId } = await seedClickPost(t, { status: "published" });
    const res = await t.mutation(api.postMetrics.recordWhatsAppClick, {
      postId,
      count: true,
    });
    // The visitor (or crawler) is still sent to the right chat…
    expect(res.url).toMatch(/^https:\/\/wa\.me\/254712345678/);
    expect(res.counted).toBe(false);
    // …but the distributor's number does not move.
    const post = await t.run(async (ctx: any) => ctx.db.get(postId));
    expect(post.whatsappClicks).toBe(2);
  });

  it("an automated visitor never counts, even on an old post", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedClickPost(t, {
      status: "published",
      publishedAt: Date.now() - 10 * 60 * 1000,
    });
    const res = await t.mutation(api.postMetrics.recordWhatsAppClick, {
      postId,
      count: false,
    });
    expect(res.url).toMatch(/^https:\/\/wa\.me\/254712345678/);
    expect(res.counted).toBe(false);
    const post = await t.run(async (ctx: any) => ctx.db.get(postId));
    expect(post.whatsappClicks).toBe(2);
  });

  it("never counts a draft — it was never published, so nobody saw it", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedClickPost(t, { status: "scheduled" });

    const res = await t.mutation(api.postMetrics.recordWhatsAppClick, {
      postId,
      count: true,
    });
    expect(res.url).toMatch(/^https:\/\/wa\.me\/254712345678/);

    const post = await t.run(async (ctx: any) => ctx.db.get(postId));
    expect(post.whatsappClicks).toBe(2);
  });

  it("falls back to the SIGNUP number when the store row carries no usable one", async () => {
    // THE "NO WHATSAPP CTA" BUG: a store row existed without a number (older
    // accounts), so every post shipped link-less. The user row is the number
    // they gave at signup and must be the fallback — for the link AND for the
    // redirect, so the two can never disagree.
    const t = convexTest(schema, modules);
    const { userId, postId } = await seedClickPost(t, { status: "published" });
    await t.run(async (ctx: any) => {
      const store = await ctx.db.query("miniStores").first();
      await ctx.db.patch(store._id, { whatsappNumber: "call us" });
      await ctx.db.patch(userId, { whatsappNumber: "0712 345 678" });
    });

    const res = await t.mutation(api.postMetrics.recordWhatsAppClick, {
      postId,
      count: true,
    });
    // Local format normalised to the international one wa.me requires.
    expect(res.digits).toBe("254712345678");
    expect(res.url).toMatch(/^https:\/\/wa\.me\/254712345678\?text=/);
  });

  it("the stable /wa/<handle> link opens the same distributor chat", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedClickPost(t, { status: "published" });
    await t.run(async (ctx: any) => ctx.db.patch(userId, { username: "click-store" }));

    const byStore = await t.query(api.postMetrics.whatsappDestination, {
      handle: "click-store",
    });
    expect(byStore.digits).toBe("254712345678");
    expect(byStore.url).toMatch(/^https:\/\/wa\.me\/254712345678\?text=/);
    expect(byStore.webUrl).toContain("web.whatsapp.com/send?phone=254712345678");

    // Case / @ tolerance, and an unknown handle stays honestly empty.
    expect(
      (await t.query(api.postMetrics.whatsappDestination, { handle: " @Click-Store " })).digits,
    ).toBe("254712345678");
    const missing = await t.query(api.postMetrics.whatsappDestination, {
      handle: "nobody-here",
    });
    expect(missing.url).toBeNull();
  });

  it("no store number → no destination and no invented count", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedClickPost(t, { status: "published", number: null });

    const res = await t.mutation(api.postMetrics.recordWhatsAppClick, {
      postId,
      count: true,
    });
    expect(res.url).toBeNull();

    const post = await t.run(async (ctx: any) => ctx.db.get(postId));
    expect(post.whatsappClicks).toBe(2);
  });
});

describe("publish outcomes reach the dashboard — real backend", () => {
  /** A scheduled row still carrying the planner's placeholder caption. */
  async function seedPlannedPost(
    t: ReturnType<typeof convexTest>,
    opts: { platform?: "facebook" | "instagram" | "tiktok"; status?: "scheduled" | "failed" } = {},
  ) {
    const seed = await seedUser(t, { products: 1, social: ["facebook"] });
    const postId = await t.run(async (ctx: any) =>
      ctx.db.insert("posts", {
        userId: seed.userId,
        productId: seed.productId,
        platform: opts.platform ?? "instagram",
        content: "",
        caption: "Scheduled reel for Product 1",
        hashtags: ["#bfsuma"],
        mediaType: "video",
        format: "reel",
        status: opts.status ?? "scheduled",
        scheduledAt: Date.now() - 60_000,
        postType: "product",
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      }),
    );
    return { userId: seed.userId, postId };
  }

  it("markPublished stores the copy that actually went out, not the placeholder", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPlannedPost(t);
    const real =
      "Your hormones do not need another quick fix. Feminergy works with your body.";

    await t.mutation(internal.posts.markPublished, {
      postId,
      instagramPostId: "6ad8baa549241cddf98f0c1f",
      platformPostUrl: "https://www.instagram.com/reel/DewfYhfks8b/",
      caption: real,
    });

    const post = await t.run(async (ctx: any) => ctx.db.get(postId));
    expect(post.status).toBe("published");
    expect(post.caption).toBe(real);
    expect(post.publishedAt).toBeTypeOf("number");
    // The platform id AND the live URL's path segment are both watch-tokens.
    expect(post.platformPostIds).toContain("6ad8baa549241cddf98f0c1f");
    expect(post.platformPostIds).toContain("DewfYhfks8b");
  });

  it("markPublished never blanks a caption when the caller omits one", async () => {
    const t = convexTest(schema, modules);
    const { postId } = await seedPlannedPost(t);
    await t.mutation(internal.posts.markPublished, { postId });
    const post = await t.run(async (ctx: any) => ctx.db.get(postId));
    expect(post.caption).toBe("Scheduled reel for Product 1");
  });

  it("failedPosts returns the owner's newest failures with their reason", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedUser(t, { products: 1, social: ["facebook"] });
    const other = await seedUser(t, { products: 1, social: ["facebook"], email: "other@example.com" });

    const older = await t.run(async (ctx: any) =>
      ctx.db.insert("posts", {
        userId: seed.userId,
        productId: seed.productId,
        platform: "instagram",
        content: "",
        caption: "old slot",
        hashtags: [],
        mediaType: "image",
        format: "feed",
        status: "failed",
        scheduledAt: Date.now() - 3 * 60 * 60 * 1000,
        publishError: "Instagram: the media was rejected as too small",
        postType: "product",
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      }),
    );
    const newer = await t.run(async (ctx: any) =>
      ctx.db.insert("posts", {
        userId: seed.userId,
        productId: seed.productId,
        platform: "tiktok",
        content: "",
        caption: "new slot",
        hashtags: [],
        mediaType: "video",
        format: "reel",
        status: "failed",
        scheduledAt: Date.now() - 60_000,
        publishError: "TikTok is a Premium feature",
        postType: "product",
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      }),
    );
    // Another distributor's failure must never appear on this dashboard.
    await t.run(async (ctx: any) =>
      ctx.db.insert("posts", {
        userId: other.userId,
        productId: other.productId,
        platform: "facebook",
        content: "",
        caption: "someone else",
        hashtags: [],
        mediaType: "image",
        format: "feed",
        status: "failed",
        scheduledAt: Date.now(),
        publishError: "Facebook: page token expired",
        postType: "product",
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      }),
    );

    const as = t.withIdentity({ subject: seed.userId });
    const rows = await as.query(api.posts.failedPosts, { limit: 5 });
    // Newest failure first, and only this distributor's rows.
    expect(rows.map((r: any) => r.id)).toEqual([newer, older]);
    expect(rows[0].reason).toBe("TikTok is a Premium feature");
    expect(rows[0].failedAt).toBeGreaterThan(rows[1].failedAt);

    // Signed out: nothing, rather than everyone's failures.
    expect(await t.query(api.posts.failedPosts, {})).toEqual([]);
  });

  it("the publisher's connection truth counts every lane, like the planner", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedUser(t, {
      products: 1,
      social: ["facebook", "instagram"],
    });

    const connected = async (platform: "facebook" | "instagram" | "tiktok") =>
      t.query(internal.postPlanner.isPlatformConnected, { userId, platform });

    expect(await connected("facebook")).toBe(true);
    expect(await connected("instagram")).toBe(true);
    expect(await connected("tiktok")).toBe(false);
  });
});
