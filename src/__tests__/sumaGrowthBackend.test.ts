import { describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

const modules = import.meta.glob("../convex/**/*.ts");
const DAY = 24 * 60 * 60 * 1000;
const EAT_OFFSET = 3 * 60 * 60 * 1000;

function eatHour(timestamp: number): number {
  return new Date(timestamp + EAT_OFFSET).getUTCHours();
}

async function seedBusiness(
  t: ReturnType<typeof convexTest>,
  opts: { plan?: "free" | "premium"; suffix?: string } = {},
) {
  return await t.run(async (ctx: any) => {
    const suffix = opts.suffix ?? "tom";
    const userId = await ctx.db.insert("users", {
      email: `${suffix}@example.com`,
      name: "Tom Daktari",
      username: suffix,
      subscriptionPlan: opts.plan ?? "premium",
      subscriptionExpiresAt: Date.now() + 30 * DAY,
      whatsappNumber: "+254712345678",
    });
    const productId = await ctx.db.insert("products", {
      name: "GymEffect Tablets",
      category: "BF Suma",
      description: "A BF Suma supplement.",
      benefits: ["Supports an active lifestyle"],
      usage: "As directed on the pack.",
      keyIngredients: ["GymEffect"],
      frequentlyAskedQuestions: [],
      price: "K.sh 2,500.00",
    });
    const storeId = await ctx.db.insert("miniStores", {
      userId,
      storeSlug: `store-${suffix}`,
      storeName: `Store ${suffix}`,
      whatsappNumber: "+254712345678",
      selectedProducts: [productId],
      isActive: true,
      totalViews: 8,
      totalOrders: 3,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    const postId = await ctx.db.insert("posts", {
      userId,
      productId,
      platform: "facebook",
      content: "Post",
      caption: "Post",
      hashtags: [],
      status: "published",
      postType: "product",
      publishedAt: Date.now() - DAY,
      views: 120,
      engagement: 9,
      whatsappClicks: 4,
    });
    await ctx.db.insert("leads", {
      userId,
      postId,
      name: "Customer",
      platform: "facebook",
      message: "I want this",
      interestedProducts: ["GymEffect Tablets"],
      status: "converted",
      intentLevel: "converted",
      whatsappRedirected: true,
      createdAt: Date.now() - DAY,
      updatedAt: Date.now() - DAY,
    });
    await ctx.db.insert("customerPayments", {
      userId,
      phone: "254712345678",
      amount: 2500,
      referenceCode: `CUST-${suffix}`,
      status: "completed",
      completedAt: Date.now() - DAY,
      createdAt: Date.now() - 2 * DAY,
      updatedAt: Date.now() - DAY,
    });
    await ctx.db.insert("miniStoreClicks", {
      storeId,
      userId,
      productId,
      productName: "GymEffect Tablets",
      clickedAt: Date.now() - DAY,
      referrer: "order_now",
      campaignCode: "sg_test",
    });
    return { userId, productId, storeId };
  });
}

async function seedCampaign(
  t: ReturnType<typeof convexTest>,
  userId: any,
  productId?: any,
) {
  return await t.run(async (ctx: any) => {
    const runId = await ctx.db.insert("growthRuns", {
      userId,
      status: "ready",
      productName: "GymEffect Tablets",
      storeSlug: "store-tom",
      steps: [],
      summary: "Brief",
      createdAt: Date.now(),
    });
    const campaignId = await ctx.db.insert("growthCampaigns", {
      userId,
      runId,
      productId,
      productName: "GymEffect Tablets",
      platform: "facebook",
      status: "pending_approval",
      campaignCode: "sg_test",
      objective: "Generate qualified WhatsApp enquiries.",
      audience: "Nairobi adults",
      marketBrief: "A measured market brief with enough useful detail.",
      caption: "A ready caption that invites the customer to chat on WhatsApp.",
      hashtags: ["#SumaSales"],
      creativeBrief: "Use a clean desk scene and natural morning light.",
      seoRecommendation: "Add the product name and category to the page title.",
      paidAdsRecommendation: "Start organic and test a small budget only after approval.",
      salesFollowUp: "Ask what the customer wants to improve before recommending.",
      complianceNotes: "Use supplied facts only and avoid cure claims.",
      budgetKes: 0,
      successMetric: "Five qualified WhatsApp conversations.",
      whyThisWillWork: "It uses a real product and one clear WhatsApp action.",
      landingUrl: "https://sumasales.co.ke/store/store-tom",
      trackingUrl: "https://sumasales.co.ke/store/store-tom?utm_source=sumagrowth",
      offerHeadline: "A simpler daily routine for busy professionals",
      offerSubheadline: "Explore GymEffect Tablets and ask us the questions that matter before you order.",
      offerCta: "Chat with us on WhatsApp",
      landingBenefits: [
        "A simple addition to a busy desk routine",
        "Made for adults who want to stay consistent with their goals",
      ],
      faq: [
        {
          question: "How do I order?",
          answer: "Tap the WhatsApp button and we will confirm the product details with you before you order.",
        },
      ],
      contentPlan: Array.from({ length: 7 }, (_, index) => ({
        day: index + 1,
        channel: "facebook" as const,
        format: "feed" as const,
        hook: `A practical reason to start on day ${index + 1}`,
        caption: "Your routine does not need to be complicated. Tap the offer link and chat with a real distributor on WhatsApp.",
        cta: "Tap the offer link and chat with us on WhatsApp.",
      })),
      whatsappKit: {
        firstReply: "Hi! Thanks for reaching out. What would you like to improve first?",
        qualify: "Have you used a similar supplement before, and what are you hoping to support?",
        offer: "The product and price are on the offer page. I can confirm the supplied facts before you decide.",
        objections: [
          { objection: "I want to think about it", response: "No pressure. I can send the details so you have everything in one place." },
          { objection: "How does delivery work?", response: "Send me your location and I will confirm the available delivery options first." },
          { objection: "Is it right for me?", response: "Tell me what you are looking for and I will share only the supplied product facts." },
        ],
        followUp: "Just checking in. Would it help if I answered one concern before you decide?",
        close: "I will confirm the product, price and delivery first, then share the payment step. Does that work?",
      },
      adAngles: [
        { angle: "The desk-day reset", audience: "Busy professionals", hook: "Long desk days should not derail your routine." },
        { angle: "Ask first", audience: "First-time buyers", hook: "Get the facts before you decide." },
        { angle: "A real conversation", audience: "WhatsApp-first buyers", hook: "Chat with the person selling the product." },
      ],
      createdAt: Date.now(),
    });
    return campaignId;
  });
}

describe("SumaGrowth premium workspace", () => {
  it("returns real store, product and revenue numbers for a Premium user", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedBusiness(t);

    const workspace = await t
      .withIdentity({ subject: userId })
      .query(api.sumaGrowth.getWorkspace, {});

    expect(workspace.premium).toBe(true);
    if (!workspace.premium) return;
    expect(workspace.autoApprove).toBe(true);
    expect(workspace.setupRequired).toBe(false);
    expect(workspace.products[0].name).toBe("GymEffect Tablets");
    expect(workspace.metrics?.linkTaps).toBe(4);
    expect(workspace.metrics?.orderTaps).toBe(3);
    expect(workspace.metrics?.convertedLeads).toBe(1);
    expect(workspace.metrics?.confirmedRevenueKes).toBe(2500);
    expect(workspace.metrics?.confirmedPayments).toBe(1);
    expect(workspace.campaignTaps.sg_test).toBe(1);
  });

  it("returns a soft premium=false for a Free user", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedBusiness(t, { plan: "free", suffix: "free" });

    const workspace = await t
      .withIdentity({ subject: userId })
      .query(api.sumaGrowth.getWorkspace, {});
    expect(workspace.premium).toBe(false);
  });

  it("keeps every SumaGrowth management path behind Premium", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedBusiness(t, { plan: "free", suffix: "freegate" });
    const campaignId = await seedCampaign(t, userId);
    const eventId = await t.run(async (ctx: any) =>
      ctx.db.insert("growthEvents", {
        userId,
        campaignId,
        campaignCode: "sg_test",
        event: "whatsapp_tap",
        visitorId: "free-gate-test",
        createdAt: Date.now(),
      }),
    );
    const as = t.withIdentity({ subject: userId });

    await expect(
      as.mutation(api.sumaGrowth.approveCampaign, { campaignId }),
    ).rejects.toThrow(/Premium/i);
    await expect(
      as.mutation(api.sumaGrowth.rejectCampaign, { campaignId }),
    ).rejects.toThrow(/Premium/i);
    await expect(
      as.mutation(api.sumaGrowth.setCampaignAutopilot, {
        campaignId,
        enabled: false,
      }),
    ).rejects.toThrow(/Premium/i);
    await expect(
      as.mutation(api.sumaGrowth.reviewMyPostingTime, {}),
    ).rejects.toThrow(/Premium/i);
    await expect(
      as.mutation(api.sumaGrowth.updateHolidaySettings, {
        autoHolidayOffers: true,
        holidayDiscountPercent: 10,
      }),
    ).rejects.toThrow(/Premium/i);
    await expect(
      as.mutation(api.sumaGrowth.markCampaignTapHandled, {
        eventId,
        status: "contacted",
      }),
    ).rejects.toThrow(/Premium/i);
    await expect(
      as.action(api.sumaGrowth.runGrowthCycle, {}),
    ).rejects.toThrow(/Premium/i);
  });

  it("builds the internal context only for Premium", async () => {
    const t = convexTest(schema, modules);
    const premium = await seedBusiness(t);
    const context = await t.query(internal.sumaGrowth.gatherContext, {
      userId: premium.userId,
    });
    expect(context.product.name).toBe("GymEffect Tablets");
    expect(context.metrics.confirmedRevenueKes).toBe(2500);

    const free = await seedBusiness(t, { plan: "free", suffix: "free2" });
    await expect(
      t.query(internal.sumaGrowth.gatherContext, { userId: free.userId }),
    ).rejects.toThrow(/Premium/i);
  });

  it("allows only one human decision per campaign", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedBusiness(t);
    const campaignId = await seedCampaign(t, userId);
    const as = t.withIdentity({ subject: userId });

    await expect(
      as.mutation(api.sumaGrowth.approveCampaign, { campaignId }),
    ).resolves.toMatchObject({ status: "approved", autoPosting: true });
    await expect(
      as.mutation(api.sumaGrowth.rejectCampaign, { campaignId }),
    ).rejects.toThrow(/already been decided/i);
  });

  it("pausing removes queued posts and the cleanup sweep catches old rows", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedBusiness(t);
    const campaignId = await seedCampaign(t, userId);
    const as = t.withIdentity({ subject: userId });
    await as.mutation(api.sumaGrowth.approveCampaign, { campaignId });

    const seedScheduled = () =>
      t.run(async (ctx: any) => {
        await ctx.db.insert("posts", {
          userId,
          platform: "facebook",
          content: "Queued campaign post",
          caption: "Queued campaign post",
          hashtags: [],
          status: "scheduled",
          scheduledAt: Date.now() + DAY,
          postType: "promotion",
          growthCampaignId: campaignId,
          growthKey: `${campaignId}:queued`,
          whatsappClicks: 0,
          views: 0,
          engagement: 0,
        });
      });
    const queued = () =>
      t.run(async (ctx: any) =>
        ctx.db
          .query("posts")
          .withIndex("by_growth_campaign", (q: any) =>
            q.eq("growthCampaignId", campaignId),
          )
          .collect(),
      );

    await seedScheduled();
    await as.mutation(api.sumaGrowth.setCampaignAutopilot, {
      campaignId,
      enabled: false,
    });
    expect(await queued()).toHaveLength(0);

    await seedScheduled();
    const cleaned = await t.mutation(
      internal.sumaGrowth.cronCleanupPausedCampaignPosts,
      {},
    );
    expect(cleaned.cancelled).toBe(1);
    expect(await queued()).toHaveLength(0);

    // Legacy approved rows may predate `autoPosting`; they are not armed and
    // must still lose their stale queued posts.
    const legacyId = await seedCampaign(t, userId);
    await t.run(async (ctx: any) => {
      await ctx.db.patch(legacyId, { status: "approved" });
      await ctx.db.insert("posts", {
        userId,
        platform: "facebook",
        content: "Legacy queued post",
        caption: "Legacy queued post",
        hashtags: [],
        status: "scheduled",
        scheduledAt: Date.now() + DAY,
        postType: "promotion",
        growthCampaignId: legacyId,
        growthKey: `${legacyId}:legacy`,
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      });
    });
    const legacyClean = await t.mutation(
      internal.sumaGrowth.cronCleanupPausedCampaignPosts,
      {},
    );
    expect(legacyClean.cancelled).toBe(1);
    const legacyPosts = await t.run(async (ctx: any) =>
      ctx.db
        .query("posts")
        .withIndex("by_growth_campaign", (q: any) =>
          q.eq("growthCampaignId", legacyId),
        )
        .collect(),
    );
    expect(legacyPosts).toHaveLength(0);
  });

  it("superseding a campaign cancels the older campaign's queued posts", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedBusiness(t);
    const firstId = await seedCampaign(t, userId);
    const as = t.withIdentity({ subject: userId });
    await as.mutation(api.sumaGrowth.approveCampaign, { campaignId: firstId });
    await t.run(async (ctx: any) => {
      await ctx.db.insert("posts", {
        userId,
        platform: "facebook",
        content: "Old campaign queue",
        caption: "Old campaign queue",
        hashtags: [],
        status: "scheduled",
        scheduledAt: Date.now() + DAY,
        postType: "promotion",
        growthCampaignId: firstId,
        growthKey: `${firstId}:queued`,
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      });
    });

    const secondId = await seedCampaign(t, userId);
    await as.mutation(api.sumaGrowth.approveCampaign, { campaignId: secondId });

    const oldPosts = await t.run(async (ctx: any) =>
      ctx.db
        .query("posts")
        .withIndex("by_growth_campaign", (q: any) =>
          q.eq("growthCampaignId", firstId),
        )
        .collect(),
    );
    const oldCampaign = await t.run(async (ctx: any) => ctx.db.get(firstId));
    expect(oldPosts).toHaveLength(0);
    expect(oldCampaign.autoPosting).toBe(false);
  });

  it("auto-approves a complete $0 campaign but leaves paid budgets pending", async () => {
    const t = convexTest(schema, modules);
    const { userId, productId } = await seedBusiness(t);
    const runId = await t.run(async (ctx: any) =>
      ctx.db.insert("growthRuns", {
        userId,
        status: "running",
        productId,
        productName: "GymEffect Tablets",
        storeSlug: "store-tom",
        steps: [],
        createdAt: Date.now(),
      }),
    );
    const plan = {
      marketBrief: "A measured market brief with enough useful detail.",
      objective: "Generate qualified WhatsApp enquiries.",
      audience: "Nairobi adults",
      platform: "facebook" as const,
      caption: "A ready caption that invites the customer to chat on WhatsApp.",
      hashtags: ["#SumaSales"],
      creativeBrief: "Use a clean desk scene and natural morning light.",
      seoRecommendation: "Add the product name and category to the page title.",
      paidAdsRecommendation: "Stay organic until the owner approves a budget.",
      salesFollowUp: "Ask what the customer wants to improve first.",
      complianceNotes: "Use supplied facts only and avoid cure claims.",
      budgetKes: 0,
      successMetric: "Five qualified WhatsApp conversations.",
      whyThisWillWork: "It uses a real product and one clear WhatsApp action.",
      offerHeadline: "A simpler daily routine",
      offerSubheadline: "Ask us the questions that matter before you order.",
      offerCta: "Chat with us on WhatsApp",
      landingBenefits: ["A simple addition to a busy routine"],
      faq: [{ question: "How do I order?", answer: "Chat with us on WhatsApp." }],
      seoKeywords: ["GymEffect Tablets Kenya"],
      contentPlan: Array.from({ length: 7 }, (_, index) => ({
        day: index + 1,
        channel: "facebook" as const,
        format: "feed" as const,
        hook: `Day ${index + 1} reason`,
        caption: "Ask us the supplied product facts before you order.",
        cta: "Chat with us on WhatsApp.",
      })),
      whatsappKit: {
        firstReply: "Hi! What would you like to improve first?",
        qualify: "Have you used a similar supplement before?",
        offer: "The supplied facts and price are on the offer page.",
        objections: [{ objection: "I want to think", response: "No pressure." }],
        followUp: "Would one more fact help?",
        close: "I will confirm the product and delivery first.",
      },
      adAngles: [{ angle: "Ask first", audience: "First-time buyers", hook: "Get the facts." }],
    };

    const result = await t.mutation(internal.sumaGrowth.completeRun, {
      runId,
      userId,
      plan,
      steps: [{ agent: "director", title: "Plan", output: "Ready", status: "done" }],
      campaignCode: "sg_pilot",
      landingUrl: "https://sumasales.co.ke/g/sg_pilot",
      trackingUrl: "https://sumasales.co.ke/g/sg_pilot?utm_source=sumagrowth",
    });
    expect(result.autoApproved).toBe(true);
    const campaign = await t.run(async (ctx: any) => ctx.db.get(result.campaignId));
    expect(campaign.status).toBe("approved");
    expect(campaign.autoPosting).toBe(true);

    const paidRunId = await t.run(async (ctx: any) =>
      ctx.db.insert("growthRuns", {
        userId,
        status: "running",
        productId,
        productName: "GymEffect Tablets",
        storeSlug: "store-tom",
        steps: [],
        createdAt: Date.now(),
      }),
    );
    const paid = await t.mutation(internal.sumaGrowth.completeRun, {
      runId: paidRunId,
      userId,
      plan: { ...plan, budgetKes: 2500 },
      steps: [{ agent: "director", title: "Plan", output: "Ready", status: "done" }],
      campaignCode: "sg_paid",
      landingUrl: "https://sumasales.co.ke/g/sg_paid",
      trackingUrl: "https://sumasales.co.ke/g/sg_paid?utm_source=sumagrowth",
    });
    expect(paid.autoApproved).toBe(false);
    const paidCampaign = await t.run(async (ctx: any) => ctx.db.get(paid.campaignId));
    expect(paidCampaign.status).toBe("pending_approval");
    expect(paidCampaign.autoPosting).not.toBe(true);
  });

  it("rejects a campaign without changing it to approved", async () => {
    const t = convexTest(schema, modules);
    const { userId } = await seedBusiness(t);
    const campaignId = await seedCampaign(t, userId);
    const as = t.withIdentity({ subject: userId });

    await expect(
      as.mutation(api.sumaGrowth.rejectCampaign, { campaignId }),
    ).resolves.toEqual({ status: "rejected" });
    const campaign = await t.run(async (ctx: any) => ctx.db.get(campaignId));
    expect(campaign.status).toBe("rejected");
  });

  it("keeps a pending offer private and exposes it after approval", async () => {
    const t = convexTest(schema, modules);
    const { userId, productId } = await seedBusiness(t);
    const campaignId = await seedCampaign(t, userId, productId);
    const as = t.withIdentity({ subject: userId });

    await expect(
      t.query(api.sumaGrowth.getPublicCampaign, { code: "sg_test" }),
    ).resolves.toBeNull();
    const preview = await as.query(api.sumaGrowth.getPublicCampaign, { code: "sg_test" });
    expect(preview?.preview).toBe(true);
    expect(preview?.product.name).toBe("GymEffect Tablets");
    expect(preview?.whatsappUrl).toContain("wa.me/254712345678");

    await as.mutation(api.sumaGrowth.approveCampaign, { campaignId });
    const live = await t.query(api.sumaGrowth.getPublicCampaign, { code: "sg_test" });
    expect(live?.preview).toBe(false);
    expect(live?.headline).toContain("simpler daily routine");
    expect(live?.storePath).toContain("utm_campaign=sg_test");
  });

  it("schedules a seven-day campaign lane idempotently on a connected account", async () => {
    const t = convexTest(schema, modules);
    const { userId, productId } = await seedBusiness(t);
    await t.run(async (ctx: any) => {
      await ctx.db.patch(productId, {
        officialPhotoUrl: "https://example.com/gymeffect.jpg",
      });
      await ctx.db.insert("connectedAccounts", {
        userId,
        platform: "facebook",
        platformUserId: "fb-test",
        accountName: "Tom's Facebook",
        accessToken: "test-token",
        isActive: true,
        connectedAt: Date.now(),
      });
    });
    const campaignId = await seedCampaign(t, userId, productId);
    const as = t.withIdentity({ subject: userId });
    await as.mutation(api.sumaGrowth.approveCampaign, { campaignId });

    const first = await t.mutation(internal.sumaGrowth.scheduleCampaignPosts, { campaignId });
    expect(first.scheduled).toBeGreaterThanOrEqual(6);
    const scheduled = await t.run(async (ctx: any) =>
      ctx.db
        .query("posts")
        .withIndex("by_user", (q: any) => q.eq("userId", userId))
        .collect(),
    );
    const campaignPosts = scheduled.filter((post: any) => post.growthCampaignId === campaignId);
    expect(campaignPosts).toHaveLength(first.scheduled);
    expect(campaignPosts.every((post: any) => post.status === "scheduled")).toBe(true);
    expect(campaignPosts.every((post: any) => post.platform === "facebook")).toBe(true);
    expect(campaignPosts.every((post: any) => post.caption.includes("utm_source=sumagrowth"))).toBe(true);

    const second = await t.mutation(internal.sumaGrowth.scheduleCampaignPosts, { campaignId });
    expect(second.scheduled).toBe(0);
  });

  it("schedules the next holiday at 10:30 EAT and is idempotent", async () => {
    const t = convexTest(schema, modules);
    const nowSpy = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.UTC(2026, 11, 8, 9, 0, 0));
    try {
      const { userId, productId, storeId } = await seedBusiness(t);
      await t.run(async (ctx: any) => {
        await ctx.db.patch(productId, {
          name: "Quad-Reishi",
          category: "Immune Booster",
          officialPhotoUrl: "https://example.com/quad-reishi.jpg",
        });
        await ctx.db.patch(storeId, {
          autoHolidayOffers: true,
          holidayDiscountPercent: 10,
        });
        await ctx.db.insert("profiles", {
          userId,
          country: "Kenya",
          createdAt: Date.now(),
          updatedAt: Date.now(),
        });
        await ctx.db.insert("connectedAccounts", {
          userId,
          platform: "facebook",
          platformUserId: "fb-holiday",
          accountName: "Tom's Facebook",
          accessToken: "test-token",
          isActive: true,
          connectedAt: Date.now(),
        });
      });

      const first = await t.mutation(internal.sumaGrowth.cronHolidayPosts, {});
      expect(first).toMatchObject({ scheduled: 1, skipped: 0, done: true });

      const posts = await t.run(async (ctx: any) =>
        ctx.db
          .query("posts")
          .withIndex("by_user", (q: any) => q.eq("userId", userId))
          .collect(),
      );
      const holiday = posts.filter(
        (post: any) => post.growthKey === `holiday:${storeId}:2026-12-12`,
      );
      expect(holiday).toHaveLength(1);
      expect(holiday[0].scheduledAt).toBe(Date.UTC(2026, 11, 12, 7, 30, 0));
      expect(holiday[0].platform).toBe("facebook");
      expect(holiday[0].holidayName).toBe("Jamhuri Day");

      const second = await t.mutation(internal.sumaGrowth.cronHolidayPosts, {});
      expect(second).toMatchObject({ scheduled: 0, done: true });
    } finally {
      nowSpy.mockRestore();
    }
  });

  it(
    "pages campaign renewal past the old 100-campaign cap",
    async () => {
      const t = convexTest(schema, modules);
      const { userId } = await seedBusiness(t);
      for (let index = 0; index < 101; index += 1) {
        await seedCampaign(t, userId);
      }
      await t.run(async (ctx: any) => {
        const campaigns = await ctx.db.query("growthCampaigns").collect();
        for (const campaign of campaigns) {
          await ctx.db.patch(campaign._id, {
            status: "approved",
            autoPosting: true,
          });
        }
      });

      const first = await t.mutation(
        internal.sumaGrowth.cronScheduleCampaignPosts,
        {},
      );
      expect(first).toMatchObject({ queued: 100, done: false });
      expect(first.nextCursor).toBeTruthy();

      const second = await t.mutation(
        internal.sumaGrowth.cronScheduleCampaignPosts,
        { cursor: first.nextCursor ?? undefined },
      );
      expect(second).toMatchObject({ queued: 1, done: true });
    },
    15_000,
  );

  it(
    "pages holiday offers past the old 200-store cap",
    async () => {
      const t = convexTest(schema, modules);
      const { userId } = await seedBusiness(t);
      await t.run(async (ctx: any) => {
        for (let index = 0; index < 201; index += 1) {
          await ctx.db.insert("miniStores", {
            userId,
            storeSlug: `holiday-page-${index}`,
            storeName: `Holiday store ${index}`,
            whatsappNumber: "+254712345678",
            selectedProducts: [],
            isActive: false,
            totalViews: 0,
            totalOrders: 0,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        }
      });

      let cursor: string | undefined;
      let scanned = 0;
      let pages = 0;
      let last: any;
      do {
        last = await t.mutation(internal.sumaGrowth.cronHolidayPosts, {
          cursor,
        });
        scanned += last.scanned;
        pages += 1;
        cursor = last.nextCursor ?? undefined;
      } while (!last.done && pages < 10);

      // seedBusiness already created one store; the 201 inactive rows push
      // the total to 202, so the 50-row pages are 50 + 50 + 50 + 50 + 2.
      expect(scanned).toBe(202);
      expect(pages).toBe(5);
      expect(last.nextCursor).toBeNull();
    },
    15_000,
  );

  it("pushes a launch post and rotates the store's other products into the daily lane", async () => {
    const t = convexTest(schema, modules);
    const { userId, productId, storeId } = await seedBusiness(t);
    const secondProductId = await t.run(async (ctx: any) => {
      const id = await ctx.db.insert("products", {
        name: "4 in 1 Ginseng Coffee",
        category: "BF Suma Coffee",
        description: "A BF Suma coffee for a daily routine.",
        benefits: ["A convenient coffee format"],
        usage: "As directed on the pack.",
        keyIngredients: ["Ginseng"],
        frequentlyAskedQuestions: [],
        price: "K.sh 1,800.00",
        officialPhotoUrl: "https://example.com/ginseng.jpg",
      });
      await ctx.db.patch(productId, {
        officialPhotoUrl: "https://example.com/gymeffect.jpg",
      });
      await ctx.db.patch(storeId, { selectedProducts: [productId, id] });
      await ctx.db.insert("connectedAccounts", {
        userId,
        platform: "facebook",
        platformUserId: "fb-test",
        accountName: "Tom's Facebook",
        accessToken: "test-token",
        isActive: true,
        connectedAt: Date.now(),
      });
      return id;
    });
    const campaignId = await seedCampaign(t, userId, productId);
    const as = t.withIdentity({ subject: userId });
    await as.mutation(api.sumaGrowth.approveCampaign, { campaignId });
    await t.mutation(internal.sumaGrowth.scheduleCampaignPosts, {
      campaignId,
      launchNow: true,
    });

    const posts = await t.run(async (ctx: any) =>
      ctx.db
        .query("posts")
        .withIndex("by_growth_campaign", (q: any) =>
          q.eq("growthCampaignId", campaignId),
        )
        .collect(),
    );
    expect(posts.length).toBeGreaterThanOrEqual(7);
    expect(posts.some((post: any) => post.productId === secondProductId)).toBe(true);
    const ginsengPost = posts.find((post: any) => post.productId === secondProductId);
    expect(ginsengPost.caption).toContain("4 in 1 Ginseng Coffee");
    expect(ginsengPost.caption).toContain("utm_campaign=sg_test");
    const launch = posts.find((post: any) => post.scheduledAt < Date.now() + 5 * 60 * 1000);
    expect(launch).toBeTruthy();
    expect(posts.some((post: any) => eatHour(post.scheduledAt) === 19)).toBe(true);
  });

  it("moves the posting slot from measured WhatsApp performance and saves it", async () => {
    const t = convexTest(schema, modules);
    const { userId, productId, storeId } = await seedBusiness(t);
    await t.run(async (ctx: any) => {
      await ctx.db.patch(storeId, { growthPostingHour: 9, growthPostingMinute: 0 });
      const dayStart =
        Math.floor((Date.now() + EAT_OFFSET) / DAY) * DAY - EAT_OFFSET;
      for (let index = 0; index < 3; index += 1) {
        const day = dayStart - (index + 1) * DAY;
        await ctx.db.insert("posts", {
          userId,
          productId,
          platform: "facebook",
          content: "Morning post",
          caption: "Morning post",
          hashtags: [],
          status: "published",
          postType: "product",
          publishedAt: day + 9 * 60 * 60 * 1000,
          scheduledAt: day + 9 * 60 * 60 * 1000,
          views: 100,
          whatsappClicks: 1,
          engagement: 1,
        });
        await ctx.db.insert("posts", {
          userId,
          productId,
          platform: "facebook",
          content: "Evening post",
          caption: "Evening post",
          hashtags: [],
          status: "published",
          postType: "product",
          publishedAt: day + 19 * 60 * 60 * 1000,
          scheduledAt: day + 19 * 60 * 60 * 1000,
          views: 100,
          whatsappClicks: 5,
          engagement: 1,
        });
      }
    });

    const result = await t
      .withIdentity({ subject: userId })
      .mutation(api.sumaGrowth.reviewMyPostingTime, {});
    expect(result.hourEat).toBe(19);
    expect(result.changed).toBe(true);
    const store = await t.run(async (ctx: any) => ctx.db.get(storeId));
    expect(store.growthPostingHour).toBe(19);
    expect(store.growthPostingSource).toBe("performance");
  });

  it("keeps the Paperclip bridge dormant until its env is configured", async () => {
    const t = convexTest(schema, modules);
    const { storeId } = await seedBusiness(t);
    const result = await t.action(internal.paperclipBridge.pushBestTimeReview, {
      storeId,
    });
    expect(result).toEqual({ sent: false, reason: "not_configured" });
  });

  it("applies a Paperclip callback only to the store clock and is idempotent", async () => {
    const t = convexTest(schema, modules);
    const { userId, storeId } = await seedBusiness(t);
    const taskId = await t.mutation(internal.paperclipStore.createReviewTask, {
      storeId,
      dateKey: "2026-11-03",
      currentHour: 19,
      currentMinute: 0,
      nativeHour: 19,
      nativeMinute: 0,
      samples: 3,
      views: 300,
      taps: 4,
      ctr: 1.3,
      nativeReason: "Keep learning.",
    });

    const first = await t.mutation(internal.paperclipStore.applyDecision, {
      taskId: taskId.taskId,
      hourEat: 20,
      minuteEat: 30,
      reason: "Evening buyers engaged more.",
    });
    expect(first).toMatchObject({
      applied: true,
      hourEat: 20,
      minuteEat: 30,
      label: "20:30 EAT",
    });

    const store = await t.run(async (ctx: any) => ctx.db.get(storeId));
    expect(store.growthPostingHour).toBe(20);
    expect(store.growthPostingMinute).toBe(30);
    expect(store.growthPostingSource).toBe("paperclip");
    expect(store.growthPostingReason).toContain("Paperclip");

    const again = await t.mutation(internal.paperclipStore.applyDecision, {
      taskId: taskId.taskId,
      hourEat: 7,
      minuteEat: 30,
      reason: "A duplicate callback must not move the clock again.",
    });
    expect(again).toMatchObject({
      applied: false,
      alreadyApplied: true,
      hourEat: 20,
      minuteEat: 30,
    });
    const unchanged = await t.run(async (ctx: any) => ctx.db.get(storeId));
    expect(unchanged.growthPostingHour).toBe(20);
    expect(unchanged.growthPostingMinute).toBe(30);
    expect(unchanged.userId).toBe(userId);
  });

  it("records a valid referral visit and order tap without customer identity", async () => {
    const t = convexTest(schema, modules);
    const { userId, storeId, productId } = await seedBusiness(t);
    const store = await t.query(api.storeAI.getPublicStoreBySlug, { slug: "store-tom" });
    expect(store && "referralCode" in store ? store.referralCode : null).toBeTruthy();
    const code = (store as any).referralCode as string;

    await expect(
      t.mutation(api.miniStore.recordReferralVisit, {
        storeId,
        code,
        visitorId: "ref-visitor",
      }),
    ).resolves.toMatchObject({ recorded: true });
    await expect(
      t.mutation(api.miniStore.recordReferralVisit, {
        storeId,
        code,
        visitorId: "ref-visitor",
      }),
    ).resolves.toEqual({ recorded: false });
    await expect(
      t.mutation(api.miniStore.recordReferralVisit, {
        storeId,
        code: "WRONGCODE",
        visitorId: "ref-visitor-2",
      }),
    ).resolves.toEqual({ recorded: false });

    await t.mutation(api.miniStore.trackProductClick, {
      storeId,
      productId,
      productName: "GymEffect Tablets",
      referralCode: code,
      visitorId: "ref-visitor",
    });
    const workspace = await t
      .withIdentity({ subject: userId })
      .query(api.sumaGrowth.getWorkspace, {});
    expect(workspace.premium).toBe(true);
    if (!workspace.premium) return;
    expect(workspace.referral?.visits).toBe(1);
    expect(workspace.referral?.orderTaps).toBe(1);
  });

  it("records views and taps only for a published offer, deduping views", async () => {
    const t = convexTest(schema, modules);
    const { userId, productId } = await seedBusiness(t);
    const campaignId = await seedCampaign(t, userId, productId);
    const as = t.withIdentity({ subject: userId });
    await as.mutation(api.sumaGrowth.approveCampaign, { campaignId });

    await expect(
      t.mutation(api.sumaGrowth.recordCampaignEvent, {
        campaignCode: "sg_test",
        event: "page_view",
        visitorId: "visitor-a",
      }),
    ).resolves.toMatchObject({ recorded: true });
    await expect(
      t.mutation(api.sumaGrowth.recordCampaignEvent, {
        campaignCode: "sg_test",
        event: "page_view",
        visitorId: "visitor-a",
      }),
    ).resolves.toEqual({ recorded: false });
    await expect(
      t.mutation(api.sumaGrowth.recordCampaignEvent, {
        campaignCode: "sg_test",
        event: "whatsapp_tap",
        visitorId: "visitor-a",
      }),
    ).resolves.toMatchObject({ recorded: true });

    const workspace = await as.query(api.sumaGrowth.getWorkspace, {});
    expect(workspace.premium).toBe(true);
    if (!workspace.premium) return;
    expect(workspace.campaigns[0].attribution?.pageViews).toBe(1);
    expect(workspace.campaigns[0].attribution?.whatsappTaps).toBe(1);
    expect(workspace.campaigns[0].attribution?.orderTaps).toBe(1);
    expect(workspace.campaigns[0].launchedAt).toBeTypeOf("number");
  });

  it("refuses campaign events for a pending or rejected offer", async () => {
    const t = convexTest(schema, modules);
    const { userId, productId } = await seedBusiness(t);
    const campaignId = await seedCampaign(t, userId, productId);
    const as = t.withIdentity({ subject: userId });

    await expect(
      t.mutation(api.sumaGrowth.recordCampaignEvent, {
        campaignCode: "sg_test",
        event: "page_view",
        visitorId: "visitor-b",
      }),
    ).resolves.toEqual({ recorded: false });

    await as.mutation(api.sumaGrowth.rejectCampaign, { campaignId });
    await expect(
      t.query(api.sumaGrowth.getPublicCampaign, { code: "sg_test" }),
    ).resolves.toBeNull();
  });
});
