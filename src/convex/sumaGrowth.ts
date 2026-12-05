/**
 * SUMAGROWTH AI — PREMIUM GROWTH WORKFORCE
 *
 * The product is deliberately a controlled growth system, not an autonomous spender.
 *
 * Flow:
 *   load real store/product/post/lead/payment rows
 *   → one Gemini call produces a seven-specialist campaign plan
 *   → pure policy rejects malformed JSON or forbidden health claims
 *   → run + campaign rows are saved with status `pending_approval`
 *   → complete $0 campaigns arm automatically; paid budgets wait for a human
 *   → nothing auto-spends or changes prices.
 *
 * Hands-free rule: every Premium seller's complete $0 campaign arms itself.
 * The guardrail is explicit: paid budgets always stop at human approval, so
 * this can never auto-spend.
 *
 * Why this lives in Convex instead of a second Next.js/PostgreSQL app:
 * the storefront, products, posts, leads, clicks, confirmed payments and auth
 * already live here. Adding another database would duplicate the customer
 * graph and make attribution less truthful, not more. Convex actions provide
 * the persistent execution, task log and scheduling the growth workforce
 * needs; no external agent runtime is required for this milestone.
 */
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { ConvexError } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { resolveTier } from "./miniAi";
import { storefrontProductIds } from "./storeAI";
import { publicAppUrl } from "./publicUrl";
import { resolveWhatsappDigits, whatsappChatUrl } from "./postCopyPolicy";
import {
  decidePostingWindow,
  postingLabel,
  postingSlotSummary,
  TARGET_CTR_PERCENT,
  type PostingDecision,
} from "./postingTimePolicy";
import {
  MINUTE_MS,
  applyPostingDecision,
  nairobiDayStartUtc,
  postingSamplesFromPosts,
  storePostingClock,
} from "./postingTimeStore";
import { buildStoreProductCaption, chooseDailyProduct } from "./growthDailyContent";
import { overrideFor } from "./storePricePolicy";
import { withBrandHashtagsLast } from "./brand";
import { connectedPlatforms } from "./postPlanner";
import {
  EAT_OFFSET_MS,
  buildHolidayPost,
  clampDiscountPercent,
  holidayPostKey,
  isEligibleHolidayProduct,
  nextHoliday,
  pickHolidayProduct,
} from "./holidayPolicy";
import {
  buildReferralLink,
  defaultReferralReward,
  referralCodeForStore,
} from "./referralPolicy";
import {
  buildGrowthLinks,
  buildGrowthPrompt,
  buildGrowthSteps,
  formatKes,
  friendlyGrowthError,
  growthCampaignCode,
  growthPlanValidator,
  growthStepValidator,
  parseGrowthPlan,
  shouldAutoApproveGrowthCampaign,
  type GrowthContext,
  type GrowthMetrics,
  type GrowthPlan,
  type GrowthProduct,
} from "./sumaGrowthPolicy";

const DAY = 24 * 60 * 60 * 1000;
const WINDOW_DAYS = 30;
const ACTIVE_RUN_GUARD_MS = 2 * 60 * 1000;

function toGrowthProduct(product: Doc<"products">): GrowthProduct {
  return {
    id: product._id,
    name: product.name,
    category: product.category,
    description: product.description,
    benefits: product.benefits ?? [],
    price: product.price,
    usage: product.usage,
  };
}

async function requirePremiumUser(ctx: any, userId: Id<"users">) {
  const user = await ctx.db.get(userId);
  if (!user) throw new ConvexError("Sign in to use SumaGrowth AI.");
  if (resolveTier(user) !== "premium") {
    throw new ConvexError(
      "SumaGrowth AI is a Premium growth workforce. Upgrade to Premium to run it.",
    );
  }
  return user;
}

type LoadedBusiness = {
  context: GrowthContext | null;
  setupRequired: boolean;
  storeRecord: Doc<"miniStores"> | null;
  productRows: Doc<"products">[];
  postRows: Doc<"posts">[];
  campaignTaps: Record<string, number>;
};

/**
 * Read the real business graph for one distributor. No external API is
 * called: SumaSales IS the store API for this first-party product, so the
 * dashboard reads the same rows the public storefront uses.
 */
async function loadBusiness(
  ctx: any,
  userId: Id<"users">,
  requestedProductId?: Id<"products">,
): Promise<LoadedBusiness> {
  const user = await ctx.db.get(userId);
  if (!user) throw new ConvexError("User not found.");

  const storeRecord = await ctx.db
    .query("miniStores")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .first();

  if (!storeRecord) {
    return {
      context: null,
      setupRequired: true,
      storeRecord: null,
      productRows: [],
      postRows: [],
      campaignTaps: {},
    };
  }

  const productIds = await storefrontProductIds(ctx, storeRecord);
  const productRows: Doc<"products">[] = [];
  for (const productId of productIds) {
    const product = await ctx.db.get(productId);
    if (product) productRows.push(product);
  }
  if (productRows.length === 0) {
    return {
      context: null,
      setupRequired: true,
      storeRecord,
      productRows: [],
      postRows: [],
      campaignTaps: {},
    };
  }

  const product = requestedProductId
    ? productRows.find((row) => row._id === requestedProductId)
    : productRows[0];
  if (!product) {
    throw new ConvexError("That product is not in this store's active rotation.");
  }

  const since = Date.now() - WINDOW_DAYS * DAY;
  const posts: Doc<"posts">[] = await ctx.db
    .query("posts")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .collect();
  const recentPosts = posts.filter(
    (post) => post.status === "published" && (post.publishedAt ?? 0) >= since,
  );

  const leads: Doc<"leads">[] = await ctx.db
    .query("leads")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .collect();
  const recentLeads = leads.filter((lead) => lead.createdAt >= since);

  const clicks: Doc<"miniStoreClicks">[] = await ctx.db
    .query("miniStoreClicks")
    .withIndex("by_store", (q: any) => q.eq("storeId", storeRecord._id))
    .collect();
  const recentClicks = clicks.filter((click) => click.clickedAt >= since);
  // Campaign order taps are all-time: the offer page is a durable selling
  // asset, so its attribution must not reset after 30 days. The general store
  // metrics above still use their labelled windows.
  const campaignTaps: Record<string, number> = {};
  for (const click of clicks) {
    const code = click.campaignCode?.trim();
    if (code) campaignTaps[code] = (campaignTaps[code] ?? 0) + 1;
  }

  const payments: Doc<"customerPayments">[] = await ctx.db
    .query("customerPayments")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .collect();
  const recentPayments = payments.filter(
    (payment) =>
      payment.status === "completed" &&
      (payment.completedAt ?? payment.createdAt) >= since,
  );

  const views = recentPosts.reduce((sum, post) => sum + (post.views ?? 0), 0);
  const engagement = recentPosts.reduce(
    (sum, post) => sum + (post.engagement ?? 0),
    0,
  );
  const linkTaps = recentPosts.reduce(
    (sum, post) => sum + (post.whatsappClicks ?? 0),
    0,
  );
  const convertedLeads = recentLeads.filter(
    (lead) =>
      lead.status === "converted" || lead.intentLevel === "converted",
  ).length;
  const revenueKes = recentPayments.reduce(
    (sum, payment) => sum + payment.amount,
    0,
  );

  const tapsByProduct = new Map<string, number>();
  for (const click of recentClicks) {
    tapsByProduct.set(
      click.productName,
      (tapsByProduct.get(click.productName) ?? 0) + 1,
    );
  }
  const topProducts = [...tapsByProduct.entries()]
    .map(([name, taps]) => ({ name, taps }))
    .sort((a, b) => b.taps - a.taps)
    .slice(0, 5);

  const metrics: GrowthMetrics = {
    windowDays: WINDOW_DAYS,
    posts: recentPosts.length,
    views,
    engagement,
    linkTaps,
    leads: recentLeads.length,
    convertedLeads,
    storeViews: storeRecord.totalViews,
    orderTaps: storeRecord.totalOrders,
    confirmedRevenueKes: revenueKes,
    confirmedPayments: recentPayments.length,
    topProducts,
  };

  const baseUrl = publicAppUrl();
  return {
    context: {
      businessName:
        user.businessName?.trim() ||
        storeRecord.storeName?.trim() ||
        user.name?.trim() ||
        "Your business",
      storeName: storeRecord.storeName,
      storeSlug: storeRecord.storeSlug,
      storeUrl: `${baseUrl}/store/${storeRecord.storeSlug}`,
      product: toGrowthProduct(product),
      products: productRows.map(toGrowthProduct),
      metrics,
    },
    setupRequired: false,
    storeRecord,
    productRows,
    postRows: posts,
    campaignTaps,
  };
}

/**
 * The dashboard's real numbers. A non-Premium account gets `premium: false`
 * instead of a thrown query, so the dashboard can show the upgrade card
 * gracefully; the action and approval mutations still fail closed.
 */
export const getWorkspace = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { premium: false as const };
    const user = await ctx.db.get(userId);
    if (!user) return { premium: false as const };
    if (resolveTier(user) !== "premium") return { premium: false as const };

    const business = await loadBusiness(ctx, userId);
    const runs = await ctx.db
      .query("growthRuns")
      .withIndex("by_user_created", (q: any) => q.eq("userId", userId))
      .order("desc")
      .take(8);
    const campaigns = await ctx.db
      .query("growthCampaigns")
      .withIndex("by_user_created", (q: any) => q.eq("userId", userId))
      .order("desc")
      .take(12);
    // Bounded read: campaign events are first-party, deduped page views and
    // taps. They never include a customer identity or payment amount.
    const events = await ctx.db
      .query("growthEvents")
      .withIndex("by_user_created", (q: any) => q.eq("userId", userId))
      .order("desc")
      .take(2000);
    const attributedCampaigns = await Promise.all(campaigns.map(async (campaign) => {
      const own = events.filter((event) => event.campaignId === campaign._id);
      const campaignPosts = await ctx.db
        .query("posts")
        .withIndex("by_growth_campaign", (q: any) =>
          q.eq("growthCampaignId", campaign._id),
        )
        .collect();
      return {
        ...campaign,
        attribution: {
          pageViews: own.filter((event) => event.event === "page_view").length,
          whatsappTaps: own.filter((event) => event.event === "whatsapp_tap").length,
          storeTaps: own.filter((event) => event.event === "store_tap").length,
          orderTaps: business.campaignTaps[campaign.campaignCode] ?? 0,
        },
        autopilotPosts: {
          scheduled: campaignPosts.filter((post) => post.status === "scheduled").length,
          published: campaignPosts.filter((post) => post.status === "published").length,
          failed: campaignPosts.filter((post) => post.status === "failed").length,
        },
      };
    }));

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .first();
    const referralEvents = business.storeRecord
      ? await ctx.db
          .query("referralEvents")
          .withIndex("by_user_created", (q: any) => q.eq("userId", userId))
          .order("desc")
          .take(1000)
      : [];
    const activeCampaign =
      attributedCampaigns.find((campaign) => campaign.status === "approved" && campaign.autoPosting) ??
      attributedCampaigns.find((campaign) => campaign.status === "approved") ??
      null;
    const upcomingHoliday = nextHoliday(Date.now(), profile?.country);
    const holidayReadyProducts = business.productRows
      .filter((product) =>
        isEligibleHolidayProduct({
          id: product._id,
          name: product.name,
          category: product.category,
        }),
      )
      .map((product) => ({ id: product._id, name: product.name }));
    const replyQueue = events
      .filter((event) => event.event === "whatsapp_tap" && event.createdAt >= Date.now() - 7 * DAY)
      .slice(0, 30)
      .map((event) => {
        const campaign = campaigns.find((row) => row._id === event.campaignId);
        return {
          eventId: event._id,
          campaignId: event.campaignId,
          campaignCode: event.campaignCode,
          productName: campaign?.productName ?? "Campaign offer",
          firstReply:
            campaign?.whatsappKit?.firstReply ??
            "Hi! Thanks for tapping my offer. What would you like to improve first?",
          createdAt: event.createdAt,
          replyStatus: event.replyStatus ?? "new",
          repliedAt: event.repliedAt,
        };
      });
    const referralCode = business.storeRecord
      ? referralCodeForStore(business.storeRecord)
      : null;
    const postingClock = business.storeRecord
      ? storePostingClock(business.storeRecord)
      : null;
    const postingStats = postingClock
      ? postingSlotSummary(
          postingSamplesFromPosts(business.postRows),
          postingClock.hourEat,
          postingClock.minuteEat,
          Date.now(),
        )
      : null;

    return {
      premium: true as const,
      autoApprove: true as const,
      setupRequired: business.setupRequired,
      businessName: business.context?.businessName ?? user.name ?? "Your business",
      store: business.storeRecord
        ? {
            slug: business.storeRecord.storeSlug,
            name: business.storeRecord.storeName,
            isActive: business.storeRecord.isActive,
          }
        : null,
      products:
        business.context?.products ?? business.productRows.map(toGrowthProduct),
      selectedProductId: business.context?.product.id ?? null,
      metrics: business.context?.metrics ?? null,
      storeUrl: business.context?.storeUrl ?? null,
      campaignTaps: business.campaignTaps,
      runs,
      campaigns: attributedCampaigns,
      autopilot: activeCampaign
        ? {
            campaignId: activeCampaign._id,
            campaignCode: activeCampaign.campaignCode,
            productName: activeCampaign.productName,
            autoPosting: activeCampaign.autoPosting === true,
            error: activeCampaign.autoPostingError ?? null,
            posts: activeCampaign.autopilotPosts,
          }
        : null,
      replyQueue,
      referral: business.storeRecord
        ? {
            code: referralCode,
            link: buildReferralLink({
              baseUrl: publicAppUrl(),
              storeSlug: business.storeRecord.storeSlug,
              code: referralCode!,
            }),
            reward:
              business.storeRecord.referralReward?.trim() || defaultReferralReward(),
            visits: referralEvents.filter((event) => event.event === "visit").length,
            orderTaps: referralEvents.filter((event) => event.event === "order_tap").length,
            last30Visits: referralEvents.filter(
              (event) => event.event === "visit" && event.createdAt >= Date.now() - 30 * DAY,
            ).length,
          }
        : null,
      holiday: business.storeRecord
        ? {
            next: upcomingHoliday
              ? {
                  name: upcomingHoliday.holiday.name,
                  dateKey: upcomingHoliday.dateKey,
                  daysUntil: upcomingHoliday.daysUntil,
                }
              : null,
            autoHolidayOffers: business.storeRecord.autoHolidayOffers === true,
            discountPercent: clampDiscountPercent(
              business.storeRecord.holidayDiscountPercent,
            ),
            readyProducts: holidayReadyProducts,
            scheduledPosts: business.postRows.filter((post) => !!post.holidayName).length,
          }
        : null,
      postingTime:
        business.storeRecord && postingClock
          ? {
              hour: postingClock.hourEat,
              minute: postingClock.minuteEat,
              label: postingLabel(postingClock.hourEat, postingClock.minuteEat),
              source: business.storeRecord.growthPostingSource ?? "default",
              reason:
                business.storeRecord.growthPostingReason ??
                "Learning from measured posts. The first review starts after enough views arrive.",
              status: business.storeRecord.growthPostingStable
                ? ("stable" as const)
                : (postingStats?.posts ?? 0) >= 3
                  ? ("testing" as const)
                  : ("learning" as const),
              samples: postingStats?.posts ?? 0,
              views: postingStats?.views ?? 0,
              taps: postingStats?.taps ?? 0,
              ctr: postingStats?.ctr ?? 0,
              targetCtr: TARGET_CTR_PERCENT,
              updatedAt: business.storeRecord.growthPostingUpdatedAt ?? null,
              nextReviewAt: business.storeRecord.growthPostingNextReviewAt ?? null,
              attempts: business.storeRecord.growthPostingAttempts ?? 0,
            }
          : null,
    };
  },
});

/** Action-only context: premium is re-checked, and setup errors are explicit. */
export const gatherContext = internalQuery({
  args: {
    userId: v.id("users"),
    productId: v.optional(v.id("products")),
  },
  handler: async (ctx, args): Promise<GrowthContext> => {
    await requirePremiumUser(ctx, args.userId);
    const business = await loadBusiness(ctx, args.userId, args.productId);
    if (!business.context) {
      throw new ConvexError(
        "Set up your online storefront and choose at least one product before running SumaGrowth AI.",
      );
    }
    return business.context;
  },
});

/** Start a run before the model call so a failure is visible, never silent. */
export const startRun = internalMutation({
  args: {
    userId: v.id("users"),
    productId: v.optional(v.id("products")),
    productName: v.optional(v.string()),
    storeSlug: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const latest = await ctx.db
      .query("growthRuns")
      .withIndex("by_user_created", (q: any) => q.eq("userId", args.userId))
      .order("desc")
      .first();
    if (
      latest?.status === "running" &&
      Date.now() - latest.createdAt < ACTIVE_RUN_GUARD_MS
    ) {
      throw new ConvexError(
        "A growth cycle is already running. Give it a moment, then try again.",
      );
    }

    return await ctx.db.insert("growthRuns", {
      userId: args.userId,
      status: "running",
      productId: args.productId,
      productName: args.productName,
      storeSlug: args.storeSlug,
      steps: [],
      createdAt: Date.now(),
    });
  },
});

/** Remove unsent campaign posts so pausing really stops the lane. */
async function cancelScheduledCampaignPosts(
  ctx: any,
  campaignId: Id<"growthCampaigns">,
): Promise<number> {
  const posts: Doc<"posts">[] = await ctx.db
    .query("posts")
    .withIndex("by_growth_campaign", (q: any) => q.eq("growthCampaignId", campaignId))
    .collect();
  let cancelled = 0;
  for (const post of posts) {
    if (post.status === "scheduled") {
      await ctx.db.delete(post._id);
      cancelled += 1;
    }
  }
  return cancelled;
}

/**
 * Arm one campaign and pause every sibling. Superseded campaigns must lose
 * their queued posts too; otherwise a paused lane can still publish the rows it
 * created before the pause (the old live data had exactly that leak).
 */
async function armCampaign(
  ctx: any,
  args: {
    userId: Id<"users">;
    campaignId: Id<"growthCampaigns">;
    launchNow: boolean;
    markApproved: boolean;
  },
): Promise<void> {
  const campaign = await ctx.db.get(args.campaignId);
  if (!campaign) throw new ConvexError("Campaign not found.");
  const now = Date.now();
  const siblings = await ctx.db
    .query("growthCampaigns")
    .withIndex("by_user_status", (q: any) => q.eq("userId", args.userId))
    .collect();
  for (const sibling of siblings) {
    if (sibling._id === args.campaignId) continue;
    if (sibling.autoPosting) {
      await ctx.db.patch(sibling._id, { autoPosting: false });
    }
    await cancelScheduledCampaignPosts(ctx, sibling._id);
  }

  const patch: Record<string, unknown> = {
    autoPosting: true,
    autoPostingStartedAt: campaign.autoPostingStartedAt ?? now,
    autoPostingError: undefined,
  };
  if (args.markApproved) {
    patch.status = "approved";
    patch.decidedAt = now;
  }
  await ctx.db.patch(args.campaignId, patch);
  ctx.scheduler.runAfter(0, internal.sumaGrowth.scheduleCampaignPosts, {
    campaignId: args.campaignId,
    launchNow: args.launchNow,
  });
}

/** Save the complete plan + all seven employee outputs, atomically. */
export const completeRun = internalMutation({
  args: {
    runId: v.id("growthRuns"),
    userId: v.id("users"),
    plan: growthPlanValidator,
    steps: v.array(growthStepValidator),
    campaignCode: v.string(),
    landingUrl: v.string(),
    trackingUrl: v.string(),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.userId !== args.userId) {
      throw new ConvexError("Growth run not found.");
    }
    const { plan } = args;
    const campaignId = await ctx.db.insert("growthCampaigns", {
      userId: args.userId,
      runId: args.runId,
      productId: run.productId,
      productName: run.productName ?? "Product",
      platform: plan.platform,
      status: "pending_approval",
      campaignCode: args.campaignCode,
      objective: plan.objective,
      audience: plan.audience,
      marketBrief: plan.marketBrief,
      caption: plan.caption,
      hashtags: plan.hashtags,
      creativeBrief: plan.creativeBrief,
      seoRecommendation: plan.seoRecommendation,
      paidAdsRecommendation: plan.paidAdsRecommendation,
      salesFollowUp: plan.salesFollowUp,
      complianceNotes: plan.complianceNotes,
      budgetKes: plan.budgetKes,
      successMetric: plan.successMetric,
      whyThisWillWork: plan.whyThisWillWork,
      offerHeadline: plan.offerHeadline,
      offerSubheadline: plan.offerSubheadline,
      offerCta: plan.offerCta,
      landingBenefits: plan.landingBenefits,
      faq: plan.faq,
      seoKeywords: plan.seoKeywords,
      contentPlan: plan.contentPlan,
      whatsappKit: plan.whatsappKit,
      adAngles: plan.adAngles,
      landingUrl: args.landingUrl,
      trackingUrl: args.trackingUrl,
      createdAt: Date.now(),
    });

    await ctx.db.patch(args.runId, {
      status: "ready",
      steps: args.steps,
      summary: plan.marketBrief,
      finishedAt: Date.now(),
    });

    const autoApproved = shouldAutoApproveGrowthCampaign({
      budgetKes: plan.budgetKes,
      contentPlanLength: plan.contentPlan.length,
    });
    if (autoApproved) {
      await armCampaign(ctx, {
        userId: args.userId,
        campaignId,
        launchNow: true,
        markApproved: true,
      });
    }
    return { campaignId, autoApproved };
  },
});

/** Record a failed AI call honestly; no half-campaign is left behind. */
export const failRun = internalMutation({
  args: {
    runId: v.id("growthRuns"),
    error: v.string(),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return;
    await ctx.db.patch(args.runId, {
      status: "failed",
      error: args.error.slice(0, 600),
      finishedAt: Date.now(),
    });
  },
});

/**
 * PUBLIC ACTION: one real growth cycle for the signed-in Premium distributor.
 * The model receives only measured rows and supplied product facts. Every
 * Premium seller's complete $0 campaign arms itself; a campaign proposing a
 * paid budget waits for human review. Neither path can spend on ads.
 */
export const runGrowthCycle = action({
  args: { productId: v.optional(v.id("products")) },
  handler: async (
    ctx,
    args,
  ): Promise<{
    runId: Id<"growthRuns">;
    campaignId: Id<"growthCampaigns">;
    campaignCode: string;
    campaignUrl: string;
    productName: string;
    budgetKes: number;
    revenueBaseline: string;
    autoApproved: boolean;
  }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in to use SumaGrowth AI.");

    const context = (await ctx.runQuery(internal.sumaGrowth.gatherContext, {
      userId,
      productId: args.productId,
    })) as GrowthContext;

    const runId: Id<"growthRuns"> = await ctx.runMutation(
      internal.sumaGrowth.startRun,
      {
        userId,
        productId: context.product.id as Id<"products">,
        productName: context.product.name,
        storeSlug: context.storeSlug,
      },
    );

    try {
      const raw = await ctx.runAction(internal.ai.generateGrowthPlan, {
        userId,
        prompt: buildGrowthPrompt(context),
      });
      let plan: GrowthPlan;
      try {
        plan = parseGrowthPlan(raw);
      } catch (error) {
        // Do not persist a half campaign. Keep only the response length in the
        // server log; the copy itself is never dumped into production logs.
        console.warn("[SumaGrowth] campaign JSON unreadable", raw.length);
        throw error;
      }
      const campaignCode = growthCampaignCode(context.product.id);
      const links = buildGrowthLinks({
        baseUrl: publicAppUrl(),
        storeSlug: context.storeSlug,
        campaignCode,
        productId: context.product.id,
      });
      const steps = buildGrowthSteps(context, plan);
      const completed = (await ctx.runMutation(
        internal.sumaGrowth.completeRun,
        {
          runId,
          userId,
          plan,
          steps,
          campaignCode,
          landingUrl: links.landingUrl,
          trackingUrl: links.trackingUrl,
        },
      )) as { campaignId: Id<"growthCampaigns">; autoApproved: boolean };
      return {
        runId,
        campaignId: completed.campaignId,
        campaignCode,
        campaignUrl: links.landingUrl,
        productName: context.product.name,
        budgetKes: plan.budgetKes,
        revenueBaseline: formatKes(context.metrics.confirmedRevenueKes),
        autoApproved: completed.autoApproved,
      };
    } catch (error) {
      const message = friendlyGrowthError(error);
      await ctx.runMutation(internal.sumaGrowth.failRun, {
        runId,
        error: message,
      });
      throw new ConvexError(message);
    }
  },
});

async function requireCampaignOwner(ctx: any, campaignId: Id<"growthCampaigns">) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new ConvexError("Sign in to manage campaigns.");
  await requirePremiumUser(ctx, userId);
  const campaign = await ctx.db.get(campaignId);
  if (!campaign || campaign.userId !== userId) {
    throw new ConvexError("Campaign not found.");
  }
  return { userId, campaign };
}

/**
 * Manual approval/arming for a pending campaign. It arms the ORGANIC lane; it
 * does not spend money or change a storefront price. Complete $0 campaigns arm
 * themselves through `completeRun`, while paid budgets still reach this gate.
 */
export const approveCampaign = mutation({
  args: { campaignId: v.id("growthCampaigns") },
  handler: async (ctx, args) => {
    const { userId, campaign } = await requireCampaignOwner(ctx, args.campaignId);
    if (campaign.status !== "pending_approval") {
      throw new ConvexError("This campaign has already been decided.");
    }
    // ONE ACTIVE ORGANIC CAMPAIGN PER STORE. Arming a newer campaign pauses the
    // previous autopilot and removes its queued posts so two campaigns cannot
    // post over each other. The old offer page remains public and keeps its
    // history.
    await armCampaign(ctx, {
      userId,
      campaignId: args.campaignId,
      launchNow: true,
      markApproved: true,
    });
    return { status: "approved" as const, autoPosting: true as const };
  },
});

/** Owner can pause/resume the organic lane at any time. Never touches spend. */
export const setCampaignAutopilot = mutation({
  args: {
    campaignId: v.id("growthCampaigns"),
    enabled: v.boolean(),
  },
  handler: async (ctx, args) => {
    const { userId, campaign } = await requireCampaignOwner(ctx, args.campaignId);
    if (campaign.status !== "approved") {
      throw new ConvexError("Approve this campaign before turning its autopilot on.");
    }
    if (args.enabled) {
      await armCampaign(ctx, {
        userId,
        campaignId: args.campaignId,
        launchNow: false,
        markApproved: false,
      });
    } else {
      await ctx.db.patch(args.campaignId, { autoPosting: false });
      await cancelScheduledCampaignPosts(ctx, args.campaignId);
    }
    return { autoPosting: args.enabled };
  },
});

// ─── AUTOPILOT SCHEDULER ────────────────────────────────────────────────────

const LAUNCH_DELAY_MS = 2 * 60 * 1000;

function dayKey(dayStartUtc: number): string {
  return new Date(dayStartUtc + EAT_OFFSET_MS).toISOString().slice(0, 10);
}

function productPhoto(product: Doc<"products">): string | undefined {
  const active =
    product.activeOfficialPhoto === "2"
      ? product.officialPhotoUrl2
      : product.officialPhotoUrl;
  return active ?? product.imageUrl ?? product.adImageUrls?.[0] ?? undefined;
}

function storeTrackingUrl(
  store: Doc<"miniStores">,
  campaignCode: string,
  productId: Id<"products">,
): string {
  const url = new URL(`${publicAppUrl()}/store/${encodeURIComponent(store.storeSlug)}`);
  url.searchParams.set("utm_source", "sumagrowth");
  url.searchParams.set("utm_medium", "organic");
  url.searchParams.set("utm_campaign", campaignCode);
  url.searchParams.set("utm_content", productId);
  url.searchParams.set("ref", referralCodeForStore(store));
  return url.toString();
}

async function reviewPostingForStore(
  ctx: any,
  store: Doc<"miniStores">,
  now: number,
  force: boolean,
): Promise<{ decision: PostingDecision; moved: number }> {
  const posts: Doc<"posts">[] = await ctx.db
    .query("posts")
    .withIndex("by_user", (q: any) => q.eq("userId", store.userId))
    .collect();
  const clock = storePostingClock(store);
  const decision = decidePostingWindow({
    now,
    currentHour: clock.hourEat,
    currentMinute: clock.minuteEat,
    samples: postingSamplesFromPosts(posts),
    lastShiftedAt: store.growthPostingShiftedAt,
    lastEvaluatedAt: store.growthPostingEvaluatedAt,
    stable: store.growthPostingStable,
    force,
  });
  const moved = await applyPostingDecision(ctx, store, posts, decision, now);
  return { decision, moved };
}

function chooseCampaignPlatform(
  requested: "facebook" | "instagram" | "whatsapp_status",
  connected: Set<string>,
): "facebook" | "instagram" | null {
  if (requested === "instagram" && connected.has("instagram")) return "instagram";
  if (requested === "facebook" && connected.has("facebook")) return "facebook";
  if (connected.has("facebook")) return "facebook";
  if (connected.has("instagram")) return "instagram";
  return null;
}

/**
 * The organic lane. One campaign post per Nairobi day using the store's
 * learned best-time slot and the products that store actually sells. The
 * campaign product is featured on even days; the store's other sellable
 * products rotate on odd days. `growthKey` is campaign + date, so retries and
 * daily sweeps cannot double-post.
 *
 * `launchNow` is set by a manual approval or a hands-free $0 campaign. It
 * creates today's post at the next safe minute instead of waiting for the
 * learned slot, so the launch is visible immediately.
 */
export const scheduleCampaignPosts = internalMutation({
  args: {
    campaignId: v.id("growthCampaigns"),
    launchNow: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const campaign = await ctx.db.get(args.campaignId);
    if (!campaign || campaign.status !== "approved" || campaign.autoPosting !== true) {
      return { scheduled: 0, reason: "not_armed" as const };
    }
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", campaign.userId))
      .first();
    if (!store || !store.isActive) {
      await ctx.db.patch(campaign._id, { autoPostingError: "Your storefront is not active, so campaign posts were paused." });
      return { scheduled: 0, reason: "store_closed" as const };
    }
    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, {
      userId: campaign.userId,
    });
    if (!access.unlocked) {
      await ctx.db.patch(campaign._id, { autoPostingError: "Your storefront is locked on this plan, so campaign posts were paused." });
      return { scheduled: 0, reason: "store_locked" as const };
    }
    const campaignProduct = campaign.productId ? await ctx.db.get(campaign.productId) : null;
    if (!campaignProduct) {
      await ctx.db.patch(campaign._id, { autoPostingError: "The campaign product is no longer in your store." });
      return { scheduled: 0, reason: "no_product" as const };
    }
    if (!productPhoto(campaignProduct)) {
      await ctx.db.patch(campaign._id, { autoPostingError: "Add a product photo before the campaign can auto-post." });
      return { scheduled: 0, reason: "no_image" as const };
    }
    const contentPlan = campaign.contentPlan ?? [];
    if (contentPlan.length < 7) {
      await ctx.db.patch(campaign._id, { autoPostingError: "This campaign has no complete seven-day content plan." });
      return { scheduled: 0, reason: "no_plan" as const };
    }

    // The campaign is one product; the store is the catalogue. Only products
    // with a usable photo enter the rotation, so the publisher never creates a
    // post it cannot send.
    const storeProducts: Doc<"products">[] = [];
    for (const productId of await storefrontProductIds(ctx, store)) {
      const product = await ctx.db.get(productId);
      if (product && productPhoto(product)) storeProducts.push(product);
    }
    if (!storeProducts.some((product) => product._id === campaignProduct._id)) {
      storeProducts.unshift(campaignProduct);
    }
    const rotation = storeProducts.map((product) => ({
      id: product._id,
      name: product.name,
      description: product.description,
      benefits: product.benefits,
      hasImage: !!productPhoto(product),
    }));
    const connected = await connectedPlatforms(ctx, campaign.userId);
    const now = Date.now();
    const today = nairobiDayStartUtc(now);
    const clock = storePostingClock(store);
    const slotMs = clock.hourEat * 60 * 60 * 1000 + clock.minuteEat * MINUTE_MS;
    let scheduled = 0;

    const createPost = async (input: {
      product: Doc<"products">;
      isCampaignProduct: boolean;
      postAt: number;
      key: string;
      dayStart: number;
    }): Promise<"ok" | "no_platform"> => {
      const weekday = new Date(input.dayStart + EAT_OFFSET_MS).getUTCDay(); // 0=Sun, 1=Mon
      const item = contentPlan[(weekday + 6) % 7] ?? contentPlan[0];
      const platform = chooseCampaignPlatform(item.channel, connected);
      if (!platform) return "no_platform";
      const link = input.isCampaignProduct
        ? campaign.trackingUrl
        : storeTrackingUrl(store, campaign.campaignCode, input.product._id);
      const body = input.isCampaignProduct
        ? [item.hook, item.caption, item.cta]
        : [
            buildStoreProductCaption({
              productName: input.product.name,
              storeName: store.storeName,
              description: input.product.description,
              benefits: input.product.benefits,
            }),
          ];
      const caption = [...body, link]
        .map((line) => line.trim())
        .filter(Boolean)
        .join("\n\n")
        .slice(0, 2200);
      await ctx.db.insert("posts", {
        userId: campaign.userId,
        productId: input.product._id,
        platform,
        content: caption,
        caption,
        hashtags: withBrandHashtagsLast(campaign.hashtags),
        imageUrl: productPhoto(input.product)!,
        mediaType: "image",
        format: item.format === "story" ? "story" : "feed",
        status: "scheduled",
        scheduledAt: input.postAt,
        postType: "promotion",
        creator: "sumasales",
        growthCampaignId: campaign._id,
        growthKey: input.key,
        growthDay: (weekday + 6) % 7 + 1,
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      });
      scheduled += 1;
      return "ok";
    };

    if (args.launchNow) {
      const launchAt = now + LAUNCH_DELAY_MS;
      const launchDay = nairobiDayStartUtc(launchAt);
      const date = dayKey(launchDay);
      const key = `${campaign._id}:${date}`;
      const already = await ctx.db
        .query("posts")
        .withIndex("by_growth_key", (q) => q.eq("growthKey", key))
        .first();
      if (!already) {
        const result = await createPost({
          product: campaignProduct,
          isCampaignProduct: true,
          postAt: launchAt,
          key,
          dayStart: launchDay,
        });
        if (result === "no_platform") {
          await ctx.db.patch(campaign._id, {
            autoPostingError: "Connect Facebook or Instagram so SumaGrowth can publish the campaign.",
          });
          return { scheduled, reason: "no_platform" as const };
        }
      }
    }

    for (let offset = 0; offset < 7; offset += 1) {
      const dayStart = today + offset * DAY;
      const postAt = dayStart + slotMs;
      if (postAt <= now + MINUTE_MS) continue;
      const date = dayKey(dayStart);
      const key = `${campaign._id}:${date}`;
      const already = await ctx.db
        .query("posts")
        .withIndex("by_growth_key", (q) => q.eq("growthKey", key))
        .first();
      if (already) continue;
      const choice = chooseDailyProduct(
        rotation,
        campaign.productId ?? null,
        offset,
      );
      if (!choice) continue;
      const product = storeProducts.find((row) => row._id === choice.product.id);
      if (!product) continue;
      const result = await createPost({
        product,
        isCampaignProduct: choice.isCampaignProduct,
        postAt,
        key,
        dayStart,
      });
      if (result === "no_platform") {
        await ctx.db.patch(campaign._id, {
          autoPostingError: "Connect Facebook or Instagram so SumaGrowth can publish the campaign.",
        });
        return { scheduled, reason: "no_platform" as const };
      }
    }
    await ctx.db.patch(campaign._id, {
      autoPostingStartedAt: campaign.autoPostingStartedAt ?? now,
      autoPostingError: scheduled === 0 && connected.size === 0
        ? "Connect Facebook or Instagram so SumaGrowth can publish the campaign."
        : undefined,
    });
    return { scheduled, reason: "ok" as const };
  },
});

/**
 * Daily renewal: never leave an approved campaign without the next seven days
 * of organic content. This is $0 distribution — no ad spend is authorised.
 *
 * Paginated: 100 campaigns per mutation, then the next page schedules itself.
 * A `.take(100)` cap silently left campaign 101+ without content forever.
 */
const CAMPAIGN_PAGE_SIZE = 100;

export const cronScheduleCampaignPosts = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("growthCampaigns")
      .withIndex("by_status_auto", (q) =>
        q.eq("status", "approved").eq("autoPosting", true),
      )
      .paginate({ cursor: args.cursor ?? null, numItems: CAMPAIGN_PAGE_SIZE });
    for (const campaign of result.page) {
      ctx.scheduler.runAfter(0, internal.sumaGrowth.scheduleCampaignPosts, {
        campaignId: campaign._id,
      });
    }
    if (!result.isDone) {
      ctx.scheduler.runAfter(0, internal.sumaGrowth.cronScheduleCampaignPosts, {
        cursor: result.continueCursor,
      });
    }
    return {
      queued: result.page.length,
      done: result.isDone,
      nextCursor: result.isDone ? null : result.continueCursor,
    };
  },
});

/**
 * Safety net for the pause path: a campaign that is no longer armed must not
 * keep publishing rows it queued before the pause. This also cleans old rows
 * created before the pause helper existed.
 */
export const cronCleanupPausedCampaignPosts = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // Include legacy approved rows where `autoPosting` was never written. They
    // are not armed, so any surviving scheduled posts are stale.
    const result = await ctx.db
      .query("growthCampaigns")
      .withIndex("by_status_auto", (q) => q.eq("status", "approved"))
      .paginate({ cursor: args.cursor ?? null, numItems: CAMPAIGN_PAGE_SIZE });
    let cancelled = 0;
    for (const campaign of result.page) {
      if (campaign.autoPosting === true) continue;
      cancelled += await cancelScheduledCampaignPosts(ctx, campaign._id);
    }
    if (!result.isDone) {
      ctx.scheduler.runAfter(0, internal.sumaGrowth.cronCleanupPausedCampaignPosts, {
        cursor: result.continueCursor,
      });
    }
    return { cancelled, done: result.isDone };
  },
});

/**
 * BEST-TIME EMPLOYEE — daily review for every armed campaign.
 *
 * The owner's request was explicit: find the best time for EACH Premium
 * seller, and move it when the current slot is not producing WhatsApp clicks.
 * This routine reads only that seller's measured posts, applies the pure
 * policy, updates the store's slot, and moves future campaign posts to the new
 * time. It is deterministic; no model can invent a number.
 *
 * Paginated for the same reason as the top-up: the 101st seller must still be
 * reviewed. Each page schedules the next one after its per-campaign work.
 */
export const cronTunePostingTimes = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("growthCampaigns")
      .withIndex("by_status_auto", (q) =>
        q.eq("status", "approved").eq("autoPosting", true),
      )
      .paginate({ cursor: args.cursor ?? null, numItems: CAMPAIGN_PAGE_SIZE });
    let reviewed = 0;
    let shifted = 0;
    for (const campaign of result.page) {
      const user = await ctx.db.get(campaign.userId);
      if (!user || resolveTier(user) !== "premium") continue;
      const store = await ctx.db
        .query("miniStores")
        .withIndex("by_user", (q) => q.eq("userId", campaign.userId))
        .first();
      if (!store || !store.isActive) continue;
      const review = await reviewPostingForStore(ctx, store, Date.now(), false);
      reviewed += 1;
      if (review.decision.changed) shifted += 1;
      ctx.scheduler.runAfter(0, internal.sumaGrowth.scheduleCampaignPosts, {
        campaignId: campaign._id,
      });
      // Optional enrichment: the native decision is already applied above.
      // No-op unless the Paperclip env is configured.
      ctx.scheduler.runAfter(0, internal.paperclipBridge.pushBestTimeReview, {
        storeId: store._id,
        campaignId: campaign._id,
      });
    }
    if (!result.isDone) {
      ctx.scheduler.runAfter(0, internal.sumaGrowth.cronTunePostingTimes, {
        cursor: result.continueCursor,
      });
    }
    return { reviewed, shifted, done: result.isDone };
  },
});

/** Owner-triggered review. The daily cron does this automatically; this is the
 * transparent "show me the employee's decision now" button in the dashboard. */
export const reviewMyPostingTime = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in to review your posting time.");
    await requirePremiumUser(ctx, userId);
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!store) throw new ConvexError("Set up your online storefront first.");
    const result = await reviewPostingForStore(ctx, store, Date.now(), true);
    const campaign = await ctx.db
      .query("growthCampaigns")
      .withIndex("by_user_status", (q) =>
        q.eq("userId", userId).eq("status", "approved"),
      )
      .order("desc")
      .first();
    if (campaign?.autoPosting) {
      ctx.scheduler.runAfter(0, internal.sumaGrowth.scheduleCampaignPosts, {
        campaignId: campaign._id,
      });
      ctx.scheduler.runAfter(0, internal.paperclipBridge.pushBestTimeReview, {
        storeId: store._id,
        campaignId: campaign._id,
      });
    }
    return {
      ...result.decision,
      moved: result.moved,
    };
  },
});

// ─── HOLIDAY OFFER LANE ─────────────────────────────────────────────────────

/** Owner opt-in + discount. No storefront price is changed by this mutation. */
export const updateHolidaySettings = mutation({
  args: {
    autoHolidayOffers: v.boolean(),
    holidayDiscountPercent: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in to change holiday offers.");
    await requirePremiumUser(ctx, userId);
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!store) throw new ConvexError("Your online store is not set up yet.");
    const discount = clampDiscountPercent(args.holidayDiscountPercent);
    if (args.autoHolidayOffers && discount <= 0) {
      throw new ConvexError("Choose a discount between 1% and 50% for holiday offers.");
    }
    await ctx.db.patch(store._id, {
      autoHolidayOffers: args.autoHolidayOffers,
      holidayDiscountPercent: args.autoHolidayOffers ? discount : 0,
      updatedAt: Date.now(),
    });
    return { autoHolidayOffers: args.autoHolidayOffers, holidayDiscountPercent: discount };
  },
});

/**
 * Holiday lane. For every opted-in store, find the next holiday in its country
 * and schedule one post on the holiday at 10:30 Nairobi. The product MUST be a
 * verified immune-boosting product or one of the three coffees, and different
 * from the active campaign product where possible. No price is changed; the
 * seller confirms the discount in WhatsApp.
 *
 * Paginated: 50 stores per mutation, then the next page schedules itself. The
 * old `.take(200)` meant store 201+ never received a holiday offer.
 */
const HOLIDAY_STORE_PAGE_SIZE = 50;

export const cronHolidayPosts = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("miniStores")
      .paginate({ cursor: args.cursor ?? null, numItems: HOLIDAY_STORE_PAGE_SIZE });
    const now = Date.now();
    let scheduled = 0;
    let skipped = 0;
    for (const store of result.page) {
      if (!store.isActive || !store.autoHolidayOffers) continue;
      const discount = clampDiscountPercent(store.holidayDiscountPercent);
      if (discount <= 0) continue;
      const access = await ctx.runQuery(internal.storeAI.getStoreAccess, {
        userId: store.userId,
      });
      if (!access.unlocked) continue;
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", store.userId))
        .first();
      const upcoming = nextHoliday(now, profile?.country);
      if (!upcoming) continue;
      if (upcoming.scheduledAt <= now + 60_000) continue;
      if (upcoming.scheduledAt > now + 8 * DAY) continue;
      // The policy returns the documented 10:30 EAT holiday slot. Do not
      // replace it with the store's ordinary best-time clock: the holiday
      // offer is a fixed morning event, and the policy test pins this time.
      const holidayAt = upcoming.scheduledAt;
      if (holidayAt <= now + 60_000) continue;
      const key = holidayPostKey(store._id, upcoming.dateKey);
      const already = await ctx.db
        .query("posts")
        .withIndex("by_growth_key", (q) => q.eq("growthKey", key))
        .first();
      if (already) continue;

      const products: Doc<"products">[] = [];
      for (const productId of await storefrontProductIds(ctx, store)) {
        const product = await ctx.db.get(productId);
        if (product) products.push(product);
      }
      const activeCampaign = await ctx.db
        .query("growthCampaigns")
        .withIndex("by_user_status", (q) =>
          q.eq("userId", store.userId).eq("status", "approved"),
        )
        .order("desc")
        .first();
      const product = pickHolidayProduct(
        products.map((row) => ({
          id: row._id,
          name: row.name,
          category: row.category,
          price: row.price,
          benefits: row.benefits,
        })),
        activeCampaign?.productId ?? null,
      );
      if (!product) {
        skipped += 1;
        continue;
      }
      const imageUrl = productPhoto(products.find((row) => row._id === product.id)!);
      if (!imageUrl) {
        skipped += 1;
        continue;
      }
      const connected = await connectedPlatforms(ctx, store.userId);
      const platform = chooseCampaignPlatform("facebook", connected);
      if (!platform) {
        skipped += 1;
        continue;
      }
      const referralCode = referralCodeForStore(store);
      const post = buildHolidayPost({
        storeName: store.storeName,
        holiday: upcoming.holiday,
        dateKey: upcoming.dateKey,
        product,
        discountPercent: discount,
        storeUrl: `${publicAppUrl()}/store/${encodeURIComponent(store.storeSlug)}`,
        referralCode,
      });
      await ctx.db.insert("posts", {
        userId: store.userId,
        productId: product.id as Id<"products">,
        platform,
        content: post.caption,
        caption: post.caption,
        hashtags: withBrandHashtagsLast(post.hashtags),
        imageUrl,
        mediaType: "image",
        format: "feed",
        status: "scheduled",
        scheduledAt: holidayAt,
        postType: "promotion",
        creator: "sumasales",
        growthKey: key,
        holidayName: upcoming.holiday.name,
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      });
      scheduled += 1;
    }
    if (!result.isDone) {
      ctx.scheduler.runAfter(0, internal.sumaGrowth.cronHolidayPosts, {
        cursor: result.continueCursor,
      });
    }
    return {
      scanned: result.page.length,
      scheduled,
      skipped,
      done: result.isDone,
      nextCursor: result.isDone ? null : result.continueCursor,
    };
  },
});

export const rejectCampaign = mutation({
  args: { campaignId: v.id("growthCampaigns") },
  handler: async (ctx, args) => {
    const { campaign } = await requireCampaignOwner(ctx, args.campaignId);
    if (campaign.status !== "pending_approval") {
      throw new ConvexError("This campaign has already been decided.");
    }
    await ctx.db.patch(args.campaignId, {
      status: "rejected",
      decidedAt: Date.now(),
    });
    return { status: "rejected" as const };
  },
});

/**
 * PUBLIC OFFER PAGE. Approved campaigns are readable by anyone holding the
 * link; a pending campaign is readable only by its owner so they can preview
 * the exact page before approving it. No buyer or campaign-wide internal data
 * is exposed here.
 */
export const getPublicCampaign = query({
  args: { code: v.string() },
  handler: async (ctx, args) => {
    const code = args.code.trim().slice(0, 80);
    if (!code) return null;
    const campaign = await ctx.db
      .query("growthCampaigns")
      .withIndex("by_code", (q) => q.eq("campaignCode", code))
      .first();
    if (!campaign) return null;

    const viewerId = await getAuthUserId(ctx);
    const isOwner = viewerId === campaign.userId;
    if (campaign.status === "rejected") return null;
    if (campaign.status !== "approved" && !isOwner) return null;

    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", campaign.userId))
      .first();
    if (!store || !store.isActive) return null;
    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, {
      userId: store.userId,
    });
    if (!access.unlocked) return null;

    const product = campaign.productId
      ? await ctx.db.get(campaign.productId)
      : null;
    if (!product) return null;
    const owner = await ctx.db.get(campaign.userId);
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q: any) => q.eq("userId", campaign.userId))
      .first();
    const storeLocation = [profile?.city?.trim(), profile?.country?.trim()]
      .filter(Boolean)
      .join(", ");
    const storeBusinessName =
      store.businessName?.trim() || profile?.businessName?.trim() || store.storeName;
    const price = overrideFor(store.priceOverrides, product._id) ?? product.price ?? null;
    const digits = resolveWhatsappDigits(
      store.whatsappNumber,
      owner?.whatsappNumber,
    );
    const whatsappUrl = digits
      ? whatsappChatUrl(
          digits,
          `Hi! I'm interested in ${product.name} from ${store.storeName}. I saw your offer and would like to know more.`,
        )
      : null;
    const imageUrl =
      (product.activeOfficialPhoto === "2"
        ? product.officialPhotoUrl2
        : product.officialPhotoUrl) ?? product.imageUrl ?? null;
    const faq =
      campaign.faq && campaign.faq.length > 0
        ? campaign.faq
        : product.frequentlyAskedQuestions.slice(0, 4);

    const referralCode = referralCodeForStore(store);
    return {
      code: campaign.campaignCode,
      preview: campaign.status !== "approved",
      storeName: store.storeName,
      storeBusinessName,
      storeLocation: storeLocation || null,
      storeSlug: store.storeSlug,
      storePath: `/store/${encodeURIComponent(store.storeSlug)}?utm_source=sumagrowth&utm_medium=offer&utm_campaign=${encodeURIComponent(campaign.campaignCode)}&ref=${encodeURIComponent(referralCode)}`,
      referralCode,
      discountPercent: campaign.discountPercent ?? null,
      holidayName: campaign.holidayName ?? null,
      ownerName: owner?.name?.trim() || store.storeName,
      headline: campaign.offerHeadline ?? campaign.objective,
      subheadline: campaign.offerSubheadline ?? campaign.audience,
      cta: campaign.offerCta ?? "Chat with us on WhatsApp",
      landingBenefits:
        campaign.landingBenefits && campaign.landingBenefits.length > 0
          ? campaign.landingBenefits
          : product.benefits.slice(0, 3),
      faq,
      product: {
        name: product.name,
        category: product.category,
        description: product.description,
        price,
        imageUrl,
      },
      whatsappUrl,
    };
  },
});

/**
 * BUILD-TIME SEO: the public, approved campaign URLs that deserve their own
 * social/search metadata. Only the code leaves the database — the build then
 * calls getPublicCampaign, which enforces approval + an open, unlocked store.
 */
export const listApprovedCampaignCodes = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("growthCampaigns").take(500);
    return rows
      .filter((campaign) => campaign.status === "approved")
      .map((campaign) => campaign.campaignCode);
  },
});

/**
 * First-party campaign event capture. It only records for approved campaigns
 * on an OPEN storefront. Page views are deduped per browser, so refreshing the
 * page cannot inflate the owner's numbers. These are intent signals — never
 * orders, customers or revenue.
 */
export const recordCampaignEvent = mutation({
  args: {
    campaignCode: v.string(),
    event: v.union(
      v.literal("page_view"),
      v.literal("whatsapp_tap"),
      v.literal("store_tap"),
    ),
    visitorId: v.string(),
  },
  handler: async (ctx, args) => {
    const code = args.campaignCode.trim().slice(0, 80);
    const visitorId = args.visitorId.trim().slice(0, 100);
    if (!code || !visitorId) return { recorded: false as const };

    const campaign = await ctx.db
      .query("growthCampaigns")
      .withIndex("by_code", (q) => q.eq("campaignCode", code))
      .first();
    if (!campaign || campaign.status !== "approved") {
      return { recorded: false as const };
    }

    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", campaign.userId))
      .first();
    if (!store || !store.isActive) return { recorded: false as const };
    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, {
      userId: store.userId,
    });
    if (!access.unlocked) return { recorded: false as const };

    if (args.event === "page_view") {
      const alreadySeen = await ctx.db
        .query("growthEvents")
        .withIndex("by_campaign_visitor_event", (q) =>
          q
            .eq("campaignId", campaign._id)
            .eq("visitorId", visitorId)
            .eq("event", "page_view"),
        )
        .first();
      if (alreadySeen) return { recorded: false as const };
    }

    const eventId = await ctx.db.insert("growthEvents", {
      userId: campaign.userId,
      campaignId: campaign._id,
      campaignCode: campaign.campaignCode,
      event: args.event,
      visitorId,
      ...(args.event === "whatsapp_tap"
        ? { replyStatus: "new" as const }
        : {}),
      createdAt: Date.now(),
    });
    if (!campaign.launchedAt) {
      await ctx.db.patch(campaign._id, { launchedAt: Date.now() });
    }

    // FAST-REPLY ALERT — a tap is not a chat, but the seller can be ready for
    // the incoming message. This goes to the distributor's own registered
    // number through the existing bridge; it is transactional, not marketing.
    // ONE alert per campaign per day: visitorId comes from the browser, so
    // keying on it would let an unauthenticated caller spam the seller.
    if (args.event === "whatsapp_tap") {
      const owner = await ctx.db.get(campaign.userId);
      const digits = resolveWhatsappDigits(
        store.whatsappNumber,
        (owner as { whatsappNumber?: string } | null)?.whatsappNumber,
      );
      if (digits) {
        const body =
          `⚡ *New WhatsApp tap* on your SumaGrowth offer\n\n` +
          `Product: ${campaign.productName}\n` +
          `Campaign: ${campaign.campaignCode}\n\n` +
          `Someone just opened your offer page and tapped WhatsApp. ` +
          `Reply within 10 minutes while the interest is fresh.\n\n` +
          `Keep your WhatsApp open — the customer still has to press Send.`;
        const today = new Date(Date.now() + EAT_OFFSET_MS).toISOString().slice(0, 10);
        ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp, {
          to: digits,
          body: body.slice(0, 1000),
          kind: "growth_tap",
          idempotencyKey: `${digits}:growth_tap:${campaign._id}:${today}`,
        });
      }
    }

    return { recorded: true as const, eventId };
  },
});

/**
 * Mark a tap handled from the dashboard. This is the human side of "a click is
 * not a conversation": the queue clears only when a person confirms they
 * opened the chat, not when the browser fired the tap event.
 */
export const markCampaignTapHandled = mutation({
  args: {
    eventId: v.id("growthEvents"),
    status: v.union(v.literal("contacted"), v.literal("closed")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in to update your reply queue.");
    await requirePremiumUser(ctx, userId);
    const event = await ctx.db.get(args.eventId);
    if (!event || event.userId !== userId || event.event !== "whatsapp_tap") {
      throw new ConvexError("That reply alert was not found.");
    }
    await ctx.db.patch(args.eventId, {
      replyStatus: args.status,
      repliedAt: Date.now(),
    });
    return { status: args.status };
  },
});
