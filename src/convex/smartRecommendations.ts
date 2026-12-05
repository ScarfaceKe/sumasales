/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { brandMorningHeader, brandFooter } from "./brand";
import { resolveTier } from "./miniAi";
import {
  classifyFreeHistory,
  countPostingDays,
  formatReportDay,
  TRIAL_DURATION_MS,
} from "../lib/weeklyReportTiers";
import { WHATSAPP_TAP_NOTE } from "../lib/visitorPolicy";

/**
 * Get the latest recommendation for the current distributor.
 */
export const getLatest = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const latest = await ctx.db
      .query("smartRecommendations")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .first();

    return latest;
  },
});

/**
 * Get all recommendations for the current distributor.
 */
export const listAll = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    return await ctx.db
      .query("smartRecommendations")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(args.limit ?? 10);
  },
});

/**
 * Get the latest weekly report for the current distributor.
 */
export const getLatestReport = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    return await ctx.db
      .query("weeklyReports")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .first();
  },
});

/**
 * Cron-compatible: Generate recommendations for ALL distributors.
 * Analyzes posts, leads, hashtag performance, and generates AI recommendations.
 *
 * 300K-USER SCALE: walks the users table in PAGES and self-schedules the
 * next page — no full-table scan of distributorProducts. Each page's work
 * is bounded; the chain continues until every user is processed.
 */
const REC_PAGE = 100; // users per page (analysis is heavier than digests)
const REC_MAX_PAGES = 6000; // rail: covers 600k users (300k target × 2 headroom)

export const cronGenerateAllRecommendations = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ generated: number }> => {
    const now = Date.now();
    const first = await ctx.runMutation(internal.smartRecommendations.recPage, { now });
    if (first.nextCursor) {
      ctx.scheduler.runAfter(0, internal.smartRecommendations.recPage, {
        now: first.now,
        cursor: first.nextCursor,
        generated: first.generated,
        pageCount: 1,
      });
    }
    return { generated: first.generated };
  },
});

export const recPage = internalMutation({
  args: {
    now: v.number(),
    cursor: v.optional(v.id("users")),
    generated: v.optional(v.number()),
    pageCount: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ generated: number; nextCursor?: any; now: number }> => {
    const now = new Date(args.now);
    let generated = args.generated ?? 0;

    const users = args.cursor
      ? await ctx.db
          .query("users")
          .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
          .order("asc")
          .take(REC_PAGE)
      : await ctx.db.query("users").order("asc").take(REC_PAGE);

    // Get start of current week
    const dayOfWeek = now.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(now);
    monday.setDate(now.getDate() + mondayOffset);
    monday.setHours(0, 0, 0, 0);
    const weekStart = monday.getTime();
    const nextWeek = weekStart + 7 * 24 * 60 * 60 * 1000;

    for (const user of users) {
      const userId = user._id as any;

      // MINI AI: every analysis pass runs for the user's own agent.
      await ctx.runMutation(internal.miniAi.ensureAgent, { userId: user._id });

      // Only distributors with active products are analyzed.
      const selected = await ctx.db
        .query("distributorProducts")
        .withIndex("by_user_active", (q) => q.eq("userId", userId).eq("isActive", true))
        .collect();
      if (selected.length === 0) continue;

      // Check if recommendation already exists for this week
      const existing = await ctx.db
        .query("smartRecommendations")
        .withIndex("by_user_week", (q) =>
          q.eq("userId", userId).eq("weekStart", weekStart),
        )
        .first();

      if (existing) continue;

      // Gather data for analysis
      const posts = await ctx.db
        .query("posts")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();

      const leads = await ctx.db
        .query("leads")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();

      const hashtags = await ctx.db
        .query("hashtagPerformance")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();

      const products = await ctx.db.query("products").collect();
      const productMap = new Map(products.map((p) => [p._id, p]));

      // Analyze product performance
      const productStats = new Map<string, {
        name: string;
        category: string;
        totalViews: number;
        totalClicks: number;
        totalEngagement: number;
        postCount: number;
        leadCount: number;
        conversionRate: number;
        platforms: Map<string, { views: number; clicks: number; engagement: number }>;
      }>();

      for (const dp of selected) {
        const doc = productMap.get(dp.productId);
        if (!doc) continue;
        productStats.set(dp.productId, {
          name: doc.name,
          category: doc.category,
          totalViews: dp.totalViews,
          totalClicks: dp.totalClicks,
          totalEngagement: dp.totalEngagement,
          postCount: dp.postCount,
          leadCount: 0,
          conversionRate: 0,
          platforms: new Map(),
        });
      }

      // Add lead data per product
      for (const lead of leads) {
        for (const productName of lead.interestedProducts) {
          for (const [_pid, stats] of productStats) {
            if (stats.name.toLowerCase() === productName.toLowerCase()) {
              stats.leadCount++;
            }
          }
        }
      }

      // Analyze posts by platform
      for (const post of posts) {
        if (!post.productId) continue;
        const stats = productStats.get(post.productId);
        if (!stats) continue;

        const platformStats = stats.platforms.get(post.platform) || { views: 0, clicks: 0, engagement: 0 };
        platformStats.views += post.views;
        platformStats.clicks += post.whatsappClicks;
        platformStats.engagement += post.engagement;
        stats.platforms.set(post.platform, platformStats);
      }

      // Compute scores and rank products
      const ranked = Array.from(productStats.entries()).map(([pid, stats]) => {
        const score = stats.totalViews + stats.totalClicks * 5 + stats.totalEngagement * 3 + stats.leadCount * 10;
        const conversionRate = stats.totalClicks > 0 ? (stats.leadCount / stats.totalClicks) * 100 : 0;
        return { productId: pid, ...stats, score, conversionRate };
      }).sort((a, b) => b.score - a.score);

      // Top 5 and bottom 5
      const topProducts = ranked.slice(0, 5);
      const bottomProducts = ranked.slice(-5).reverse();

      // Analyze platform performance
      const platformTotals = new Map<string, { views: number; clicks: number; engagement: number; posts: number }>();
      for (const post of posts) {
        const pt = platformTotals.get(post.platform) || { views: 0, clicks: 0, engagement: 0, posts: 0 };
        pt.views += post.views;
        pt.clicks += post.whatsappClicks;
        pt.engagement += post.engagement;
        pt.posts++;
        platformTotals.set(post.platform, pt);
      }

      // Analyze hashtag performance
      const topHashtags = hashtags.sort((a, b) => b.score - a.score).slice(0, 10);
      const bottomHashtags = hashtags.filter((h) => h.postCount >= 3).sort((a, b) => a.score - b.score).slice(0, 5);

      // Generate prioritization recommendations
      const prioritizeProducts = topProducts.filter((p) => p.score > 0).slice(0, 5).map((p) => ({
        productId: p.productId as any,
        productName: p.name,
        category: p.category,
        reason: p.totalClicks > 0
          ? `${p.name} has the highest engagement with ${p.totalClicks} WhatsApp taps and ${p.leadCount} leads.`
          : `${p.name} shows strong potential with ${p.totalViews} views and ${p.totalEngagement} engagement.`,
        boostLevel: (p.score > 100 ? "high" : p.score > 30 ? "medium" : "low") as "high" | "medium" | "low",
      }));

      const deprioritizeProducts = bottomProducts.filter((p) => p.postCount > 0).slice(0, 3).map((p) => ({
        productId: p.productId as any,
        productName: p.name,
        reason: `Low engagement: ${p.totalViews} views, ${p.totalClicks} clicks across ${p.postCount} posts. Consider replacing with higher-performing products.`,
      }));

      // Generate hashtag adjustments
      const hashtagAdjustments = [
        ...topHashtags.slice(0, 5).map((h) => ({
          hashtag: h.hashtag,
          action: "prioritize" as const,
          reason: `High performer: score ${Math.round(h.score)}, ${h.whatsappClicks} WA taps.`,
          category: h.category,
        })),
        ...bottomHashtags.map((h) => ({
          hashtag: h.hashtag,
          action: "replace" as const,
          reason: `Underperforming: score ${Math.round(h.score)} after ${h.postCount} uses.`,
          category: h.category,
        })),
      ];

      // Generate platform focus recommendations
      const platformFocus: Array<{
        platform: "facebook" | "instagram" | "tiktok";
        category: string;
        recommendation: string;
        confidence: number;
      }> = [];

      for (const [platform, pt] of platformTotals) {
        if (pt.posts === 0) continue;
        // Find which categories perform best on this platform
        const categoryPerformance = new Map<string, { clicks: number; views: number }>();
        for (const post of posts.filter((p) => p.platform === platform)) {
          if (!post.productId) continue;
          const stats = productStats.get(post.productId);
          if (!stats) continue;
          const cp = categoryPerformance.get(stats.category) || { clicks: 0, views: 0 };
          cp.clicks += post.whatsappClicks;
          cp.views += post.views;
          categoryPerformance.set(stats.category, cp);
        }

        const topCategory = Array.from(categoryPerformance.entries())
          .sort((a, b) => (b[1].clicks * 5 + b[1].views) - (a[1].clicks * 5 + a[1].views))[0];

        if (topCategory) {
          platformFocus.push({
            platform: platform as "facebook" | "instagram" | "tiktok",
            category: topCategory[0],
            recommendation: `${topCategory[0]} products perform best on ${platform} with ${topCategory[1].clicks} WhatsApp taps. Focus content here.`,
            confidence: Math.min(0.9, 0.5 + (topCategory[1].clicks * 0.1)),
          });
        }
      }

      // Generate summary
      const totalPosts = posts.length;
      const totalLeads = leads.length;
      const totalConversions = leads.filter((l) => l.status === "converted").length;
      const totalClicks = posts.reduce((sum, p) => sum + p.whatsappClicks, 0);

      const highlights: string[] = [];
      if (topProducts.length > 0) {
        highlights.push(`Top product: ${topProducts[0].name} with ${topProducts[0].totalClicks} WhatsApp taps.`);
      }
      if (totalConversions > 0) {
        highlights.push(`${totalConversions} leads converted to sales this period.`);
      }
      if (topHashtags.length > 0) {
        highlights.push(`Best hashtag: ${topHashtags[0].hashtag} (score: ${Math.round(topHashtags[0].score)}).`);
      }

      const summary = `Analyzed ${totalPosts} posts, ${totalLeads} leads, and ${hashtags.length} hashtags. ` +
        (topProducts.length > 0 ? `Leading product: ${topProducts[0].name}. ` : "") +
        (totalClicks > 0 ? `${totalClicks} total WhatsApp taps across all platforms. ` : "") +
        `${platformFocus.length} platform-category optimizations identified.`;

      await ctx.db.insert("smartRecommendations", {
        userId,
        weekStart,
        prioritizeProducts,
        deprioritizeProducts,
        hashtagAdjustments,
        platformFocus,
        summary,
        weeklyHighlights: highlights,
        analyzedPosts: totalPosts,
        analyzedLeads: totalLeads,
        analyzedHashtags: hashtags.length,
        generatedAt: Date.now(),
        expiresAt: nextWeek,
      });

      generated++;
    }

    // Chain the next page while users remain (strictly forward cursor).
    const nextCursor =
      users.length === REC_PAGE && (args.pageCount ?? 0) + 1 < REC_MAX_PAGES
        ? users[users.length - 1]._id
        : undefined;

    return { generated, nextCursor, now: now.getTime() };
  },
});

/**
 * Cron-compatible: Generate and store weekly WhatsApp summary reports.
 * Runs every Monday at 6:00 AM UTC.
 *
 * FOUR TIERS, FOUR REPORTS (one Monday run):
 * - FREE: what actually got posted, why they are free (never subscribed /
 *   trial ended / paid plan lapsed), what is OFF, one Chamber upgrade CTA.
 * - TRIAL: real trial output, days left, exactly what stops, Chamber CTA.
 * - BASIC: full evidence-of-work report + what Premium adds + Chamber CTA.
 * - PREMIUM: deepest report (incl. like-to-lead numbers), no upgrade pitch.
 * All four are built from tables the system actually writes — no invented
 * view/click metrics.
 *
 * 300K-USER SCALE: user-paginated like every other WhatsApp cron — pages of
 * users, per-user indexed lookups, self-scheduled continuation. No full scans.
 */
const REPORT_PAGE = 100;
const REPORT_MAX_PAGES = 6000; // rail: covers 600k users (300k target × 2 headroom)

/**
 * THE GROWTH METER P.S. — the smart way Sumasales asks for a rating.
 *
 * Rules (enforced here AND in appRatings, pinned by tests):
 *   • only accounts older than 7 days are invited (a fresh signup never
 *     sees an ask — ratings must reflect real use);
 *   • only accounts that have NOT rated yet (the meter is one-per-account);
 *   • one gentle line at the END of the Monday report — after the evidence
 *     of work, when the boss is thinking about what the AI did all week.
 *     That is the moment asking costs nothing and means something.
 *
 * Returns "" for everyone else — no line, no nagging.
 */
async function growthMeterPsLine(
  ctx: { runQuery: (ref: any, args: any) => Promise<any> },
  userId: any,
  _nowMs: number,
): Promise<string> {
  try {
    const mine = await ctx.runQuery(internal.appRatings.ratingStatusFor, { userId });
    if (!mine?.signedIn || !mine?.eligible || mine?.rated) return "";
    return (
      `\n\n_P.S. One small thing, boss — your Growth Meter is waiting. After your first week with Sumasales, you get ONE rating — your honest score of what this AI has done for your business. It takes 20 seconds:_\n${process.env.SITE_URL || "https://sumasales.co.ke"}/rate 🌱`
    );
  } catch {
    return "";
  }
}

/**
 * QUESTIONS I COULD NOT ANSWER — the escalation report that used to go out as
 * its OWN Monday WhatsApp at 11:00 Nairobi.
 *
 * Owner's rule (21 Oct): "the Monday report should come as only one message
 * not two or three messages saying the same thing". One Monday report per
 * distributor, so the still-open customer questions ride INSIDE it instead of
 * arriving as a second message an hour later. Only OPEN questions are listed
 * (the ones the digest already shipped are marked notified and were answered
 * by the distributor's own follow-up).
 */
async function openQuestionsBlock(
  ctx: { db: { query: (table: "customerEscalations") => any } },
  userId: any,
  limit = 8,
): Promise<{ count: number; block: string }> {
  const rows: any[] = await ctx.db
    .query("customerEscalations")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .take(100);
  const open = rows.filter((e) => e.status === "open");
  if (open.length === 0) return { count: 0, block: "" };
  const lines = open.slice(0, limit).map((e) => {
    const who = e.customerName || "A customer";
    const product = e.productName ? ` — ${e.productName}` : "";
    const question = String(e.question ?? "").slice(0, 140);
    return `• ${who}${product}: "${question}"`;
  });
  const more =
    open.length > limit ? `\n• …and ${open.length - limit} more on your dashboard` : "";
  return {
    count: open.length,
    block:
      `${open.length} customer${open.length === 1 ? "" : "s"} asked something I could not answer from the catalogue:\n` +
      `${lines.join("\n")}${more}\n` +
      `Tick "Bought" or "Follow up" for each one on your dashboard so I learn the answer.`,
  };
}

export const cronGenerateWeeklyReports = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ reportsGenerated: number }> => {
    const nowMs = Date.now();
    const first = await ctx.runMutation(internal.smartRecommendations.weeklyReportsPage, { nowMs });
    if (first.nextCursor) {
      ctx.scheduler.runAfter(0, internal.smartRecommendations.weeklyReportsPage, {
        nowMs: first.nowMs,
        cursor: first.nextCursor,
        reportsGenerated: first.reportsGenerated,
        pageCount: 1,
      });
    }
    return { reportsGenerated: first.reportsGenerated };
  },
});

export const weeklyReportsPage = internalMutation({
  args: {
    nowMs: v.number(),
    cursor: v.optional(v.id("users")),
    reportsGenerated: v.optional(v.number()),
    pageCount: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{
    reportsGenerated: number;
    nextCursor?: any;
    nowMs: number;
  }> => {
    const nowMs = args.nowMs;
    const now = new Date(nowMs);
    const dayOfWeek = now.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(now);
    monday.setDate(now.getDate() + mondayOffset);
    monday.setHours(0, 0, 0, 0);
    const weekStart = monday.getTime();

    let reportsGenerated = args.reportsGenerated ?? 0;

    const users = args.cursor
      ? await ctx.db
          .query("users")
          .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
          .order("asc")
          .take(REPORT_PAGE)
      : await ctx.db.query("users").order("asc").take(REPORT_PAGE);

    for (const user of users) {
      const userId = user._id as any;

      // Only users with at least one ACTIVE selected product get a report
      // (subscribers + free users with products — same set the old full scan
      // produced, now through a per-user index).
      const activeDP = await ctx.db
        .query("distributorProducts")
        .withIndex("by_user_active", (q) => q.eq("userId", userId).eq("isActive", true))
        .first();
      if (!activeDP) continue;

      // Check if report already exists for this week
      const existingReport = await ctx.db
        .query("weeklyReports")
        .withIndex("by_user_week", (q) =>
          q.eq("userId", userId).eq("weekStart", weekStart),
        )
        .first();

      if (existingReport) continue;

      // ─── PLAN TRUTH — ONE RESOLVER DECIDES THE TIER (owner: "the report
      // should be accurate with accurate info"). resolveTier is the same
      // ladder the planner, publish gate and Mini AI guard use, so the report
      // can never contradict what the product actually did.
      const planTier = resolveTier(user as any, nowMs);
      const isFree = planTier === "free";
      const hasActiveSub =
        !!user.subscriptionExpiresAt && nowMs < user.subscriptionExpiresAt;

      // TRIAL means "on the trial AND not paying" — not merely "has a trial
      // stamp". A paying Basic customer keeps their trialStart stamp, and a
      // comped Premium/Inner Circle member has one too; both used to receive
      // the trial report with an upgrade pitch. The resolver plus the live
      // payment record separates them.
      const isTrialOnly =
        planTier === "basic" &&
        !!user.trialStartedAt &&
        !user.trialEndedAt &&
        nowMs < user.trialStartedAt + TRIAL_DURATION_MS &&
        !(
          hasActiveSub &&
          (user.subscriptionPlan === "basic" || user.subscriptionPlan === "premium")
        );

      // ─── TRIAL DISTRIBUTORS HEAR FROM THE AI ON MONDAY TOO (owner's rule:
      // the Monday report is for EVERY tier — free/freemium, trial, basic and
      // premium — each in its own voice, never one message for everybody).
      // The trial branch used to be a bare skip, so a distributor could run
      // their entire 7-day trial without a single weekly report, and after it
      // ended they dropped to free and only ever saw the upgrade pitch. The
      // trial Monday message is the evidence of what the AI already did plus
      // exactly what stops when the trial ends, with the Chamber link to lock
      // in a plan. The day-7 trial-end report (cronCheckTrialEnds) is a
      // SEPARATE, later message — this one fires on its own Monday.
      if (isTrialOnly) {
        const trialEndsAt = user.trialStartedAt! + TRIAL_DURATION_MS;
        const daysLeft = Math.max(
          0,
          Math.ceil((trialEndsAt - nowMs) / (24 * 60 * 60 * 1000)),
        );
        const chamberUrl = `${process.env.SITE_URL || "https://sumasales.co.ke"}/chamber`;

        // Real numbers only — same posts-table source as the paid report.
        const trialPublished = await ctx.db
          .query("posts")
          .withIndex("by_user_status", (q) =>
            q.eq("userId", userId).eq("status", "published"),
          )
          .collect();
        const trialWeekPosts = trialPublished.filter(
          (p) => (p.publishedAt ?? 0) >= weekStart,
        );
        const trialVideos = trialWeekPosts.filter((p) => p.mediaType === "video").length;
        // Measured by the daily Meta insights sync. 0 without a
        // metricsUpdatedAt stamp means unmeasured, so the line is omitted.
        const trialWeekViews = trialWeekPosts.reduce((sum, p) => sum + (p.views ?? 0), 0);
        const trialWeekEngagement = trialWeekPosts.reduce(
          (sum, p) => sum + (p.engagement ?? 0),
          0,
        );
        const trialDaysPosted = countPostingDays(
          trialWeekPosts.map((p) => p.publishedAt),
          weekStart,
        );

        // REAL, MEASURED NUMBERS ONLY. Post-level view/click fields exist in
        // the schema but nothing in the system ever writes them, so the old
        // "Views so far: 0 / WhatsApp clicks: 0" lines reported unmeasured
        // numbers as facts. Conversations and phone numbers ARE written by
        // the auto-reply engine, so those are safe to count.
        const trialThreads = await ctx.db
          .query("igInterestThreads")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect();
        const trialWeekThreads = trialThreads.filter(
          (t) => t.updatedAt >= weekStart,
        );
        const trialPhones = trialWeekThreads.filter((t) => !!t.phone).length;
        // ONE MONDAY MESSAGE (owner's rule): the questions that used to ride a
        // second 11:00 WhatsApp are a line in this report now.
        const trialQuestions = await openQuestionsBlock(ctx, userId);

        const trialReport =
          brandMorningHeader(user.name, nowMs) +
          `⏳ *YOUR 7-DAY TRIAL — ${daysLeft} DAY${daysLeft === 1 ? "" : "S"} LEFT*\n` +
          `━━━━━━━━━━━━━━━━━━━━\n\n` +
          `*What your AI actually did this week:*\n` +
          `• 📣 Posts published for you: ${trialWeekPosts.length}${trialVideos > 0 ? ` (${trialVideos} of them videos)` : ""}\n` +
          (trialWeekViews > 0
            ? `• 👀 Views on this week's posts: ${trialWeekViews.toLocaleString()}\n`
            : "") +
          (trialWeekEngagement > 0
            ? `• ❤️ Likes, comments & shares: ${trialWeekEngagement.toLocaleString()}\n`
            : "") +
          `• 📅 Days your page got a post: ${trialDaysPosted}\n` +
          (trialWeekThreads.length > 0
            ? `• 💬 Customer chats handled: ${trialWeekThreads.length}\n` +
              (trialPhones > 0
                ? `• 📱 Phone numbers collected: ${trialPhones} — these people are waiting for your call\n`
                : "")
            : "") +
          (trialQuestions.count > 0
            ? `• ❓ Questions I could not answer: ${trialQuestions.count} — they are listed on your dashboard\n`
            : "") +
          `\n` +
          (trialWeekPosts.length === 0
            ? `Nothing has gone out yet. If you have already connected Facebook or Instagram and picked your products, your posts start at the next 9AM, 1PM or 7PM slot. If not, connect a page from your dashboard and they begin immediately.\n\n`
            : "") +
          `*When the trial ends, these stop:*\n` +
          `• 🎬 3 video reels a day on Facebook AND Instagram\n` +
          `• 🤖 Automatic replies to every comment\n` +
          `• 📱 Phone-number capture from customers\n` +
          `• 📊 Your daily customer reports\n\n` +
          `You keep your account and your page — but posting drops to 1 photo a day on Facebook only (Free plan). Your Monday summary keeps coming once a week as an upgrade reminder, not a customer report.\n\n` +
          `*📱 Basic — KES 999/month*\n` +
          `3 video reels a day at 9AM, 1PM and 7PM, each posted to Facebook AND Instagram, plus AI replies to every comment.\n\n` +
          `*🎬 Premium — KES 2,999/month*\n` +
          `14 posts a day on all 3 platforms — TikTok, daily stories, 8 videos a day and every LIKE turned into a customer.\n\n` +
          `Keep it running — choose your plan in the Chamber:\n${chamberUrl}\n` +
          brandFooter();

        await ctx.db.insert("weeklyReports", {
          userId,
          weekStart,
          reportText: trialReport,
          sentViaWhatsApp: !!user.whatsappNumber,
        });

        if (user.whatsappNumber) {
          try {
            await ctx.runMutation(internal.miniAi.ensureAgent, { userId });
            await ctx.runMutation(internal.miniAi.sendForAgent, {
              userId,
              kind: "trial_weekly_report",
              // isTrialOnly is resolved from resolveTier (trial === basic), so
              // this passes the guard and can never reach a free user.
              audience: "basic",
              to: user.whatsappNumber,
              body: trialReport,
            });
          } catch (sendErr) {
            console.error(
              `[weekly-report] trial report send failed for user ${userId}:`,
              sendErr instanceof Error ? sendErr.message : sendErr,
            );
          }
        }

        reportsGenerated++;
        continue;
      }

      // FREE USER: evidence of what Free actually did, WHY they are free,
      // what is off now, and the ONE upgrade CTA. No invented metrics.
      if (isFree) {
        const [published, connectedAccounts, paidRows] = await Promise.all([
          ctx.db
            .query("posts")
            .withIndex("by_user_status", (q) =>
              q.eq("userId", userId).eq("status", "published"),
            )
            .collect(),
          ctx.db
            .query("socialAccounts")
            .withIndex("by_user", (q) => q.eq("userId", userId))
            .collect(),
          // The user row's plan label is reset to "free" when a subscription
          // expires, so the ONLY durable evidence of a former paying customer
          // is their completed subscription rows.
          ctx.db
            .query("subscriptions")
            .withIndex("by_user_status", (q) =>
              q.eq("userId", userId).eq("paymentStatus", "completed"),
            )
            .collect(),
        ]);

        const weekPosts = published.filter(
          (p) => (p.publishedAt ?? 0) >= weekStart,
        );
        const weekVideos = weekPosts.filter((p) => p.mediaType === "video").length;
        const weekViews = weekPosts.reduce((sum, p) => sum + (p.views ?? 0), 0);
        const weekEngagement = weekPosts.reduce(
          (sum, p) => sum + (p.engagement ?? 0),
          0,
        );
        const daysPosted = countPostingDays(
          weekPosts.map((p) => p.publishedAt),
          weekStart,
        );
        // Free posts ONLY to Facebook. Saying "Platforms: Facebook &
        // Instagram" just because Instagram is connected would claim posts
        // that the Free plan cannot make.
        const hasFacebook = connectedAccounts.some(
          (a) => a.isConnected && a.platform === "facebook",
        );
        const platformLabel = hasFacebook
          ? "Facebook (Free posts there only)"
          : "no Facebook page connected yet";

        const lastPaid = paidRows
          .slice()
          .sort((a, b) => b.subscriptionEnd - a.subscriptionEnd)[0];
        const history = classifyFreeHistory(
          {
            trialStartedAt: user.trialStartedAt,
            trialEndedAt: user.trialEndedAt,
            subscriptionPlan: user.subscriptionPlan,
            subscriptionStartedAt: user.subscriptionStartedAt,
            subscriptionExpiresAt: user.subscriptionExpiresAt,
            lastCompletedPlan: lastPaid?.plan ?? null,
            lastCompletedEnd: lastPaid?.subscriptionEnd ?? null,
          },
          nowMs,
        );

        // Four honest histories, four different sentences. The old report
        // told EVERY ex-trial user they had "previously had a paid
        // subscription" — false — and could not tell a churned Premium
        // customer from someone who never paid at all.
        const historyLine =
          history.kind === "lapsed_paid"
            ? history.plan === "premium"
              ? `*You were on Premium — and it ended ${formatReportDay(history.endedAt)}.*\n` +
                `Premium posted 14 times a day across Facebook, Instagram and TikTok, ran your store and turned every LIKE into a customer. That work stopped when the plan ended.\n\n`
              : history.plan === "basic"
                ? `*You were on Basic — and it ended ${formatReportDay(history.endedAt)}.*\n` +
                  `Basic posted 3 video reels a day to Facebook and Instagram and replied to every comment. Since it ended you're limited to 1 photo a day on Facebook only.\n\n`
                : `*Your paid plan ended ${formatReportDay(history.endedAt)}.*\n` +
                  `The video reels, automatic replies and daily reports that came with it have stopped.\n\n`
            : history.kind === "trial_ended"
              ? `*Your 7-day free trial ended ${formatReportDay(history.endedAt)}.*\n` +
                `During the trial your AI posted up to 3 video reels a day to Facebook and Instagram, replied to comments and sent you reports. You are now on Free: 1 photo a day on Facebook only.\n\n`
              : `*You're on the Free plan:* your AI posts 1 photo a day to Facebook. That keeps the page alive — but on Free your AI cannot reply to customers or post anywhere else.\n\n`;

        const reportText =
          `📊 *YOUR WEEKLY REPORT — ${formatReportDay(weekStart)} to ${formatReportDay(nowMs)}*\n` +
          `━━━━━━━━━━━━━━━━━━━━\n\n` +
          `📋 *Your plan: FREE*\n\n` +
          `*What actually happened this week:*\n` +
          `• Posts published for you: ${weekPosts.length}${weekVideos > 0 ? ` (${weekVideos} videos)` : ""}\n` +
          (weekViews > 0
            ? `• 👀 Views on this week's posts: ${weekViews.toLocaleString()}\n`
            : "") +
          (weekEngagement > 0
            ? `• ❤️ Likes, comments & shares: ${weekEngagement.toLocaleString()}\n`
            : "") +
          `• Days your page got a post: ${daysPosted}\n` +
          `• Posting on: ${platformLabel}\n\n` +
          (weekPosts.length === 0
            ? `Nothing has gone out yet. If you have connected Facebook and picked your products, the next post goes out at 9AM; if not, connect your page in the dashboard and posting starts immediately.\n\n`
            : "") +
          historyLine +
          `*OFF on Free right now:*\n` +
          `• 🤖 Replies to comments — when a customer asks "price?" nobody answers\n` +
          `• 📱 Instagram & TikTok posting\n` +
          `• 🎬 Video reels and AI-generated video posts\n` +
          `• 💬 Phone-number capture and customer follow-ups\n` +
          `• 📊 Daily customer reports\n\n` +
          `*📱 Basic — KES 999/month*\n` +
          `3 video reels a day (Facebook + Instagram) • AI replies to every comment • daily customer reports\n\n` +
          `*🎬 Premium — KES 2,999/month*\n` +
          `14 posts a day on Facebook, Instagram & TikTok • stories • 8 videos a day • every LIKE turned into a customer • your online store\n\n` +
          `Choose your plan in the Chamber:\n${process.env.SITE_URL || "https://sumasales.co.ke"}/chamber\n`;

        // FREE USERS GET EXACTLY ONE WHATSAPP PER WEEK (owner's rule): the
        // Monday-morning report. No digests, no lead messages all week.
        // GROWTH METER P.S. (free-user report): same honest-invite rule —
        // only accounts past their first week that haven't rated yet.
        const growthPsFree = await growthMeterPsLine(ctx, userId, nowMs);

        const pitchText =
          brandMorningHeader(user.name, nowMs) +
          reportText +
          growthPsFree +
          brandFooter();
        await ctx.db.insert("weeklyReports", {
          userId,
          weekStart,
          reportText: pitchText,
          sentViaWhatsApp: !!user.whatsappNumber,
        });

        if (user.whatsappNumber) {
          // Mini AI: provision the agent, then send through the tier guard
          // (built for "free" — a paid user must never receive this pitch).
          // Contained like the paid send below: a free user whose agent could
          // not be provisioned must not abort the page walk for the paid
          // distributors queued behind them.
          try {
            await ctx.runMutation(internal.miniAi.ensureAgent, { userId });
            await ctx.runMutation(internal.miniAi.sendForAgent, {
              userId,
              kind: "upgrade_pitch",
              audience: "free",
              to: user.whatsappNumber,
              body: pitchText,
            });
          } catch (sendErr) {
            console.error(
              `[weekly-report] free pitch send failed for user ${userId}:`,
              sendErr instanceof Error ? sendErr.message : sendErr,
            );
          }
        }

        reportsGenerated++;
        continue;
      }

      // PAID USER: Find recommendation for this week (per-user, indexed —
      // never a full-table scan).
      const rec = await ctx.db
        .query("smartRecommendations")
        .withIndex("by_user_week", (q) =>
          q.eq("userId", userId).eq("weekStart", weekStart),
        )
        .first();

      // ─── THE REPORT MUST NOT DEPEND ON THE RECOMMENDER (owner: "they are
      // to receive WhatsApp reports and it's not happening at all"). ───
      // The Monday report used to be skipped outright when this week's
      // smartRecommendations row was missing — an early `continue` on `!rec`.
      // That row is written by a SEPARATE cron three hours earlier, so any
      // run of the recommender that was late, broken, mid-chain, or that
      // simply skipped the distributor (their products went active after
      // 02:00 UTC) silently deleted that distributor's report for the whole
      // week. The report is
      // EVIDENCE OF WORK — it is built from the posts, threads and follow-ups
      // themselves — so it now always goes out, and the strategy section
      // (the only rec-derived part) is simply omitted when there is no
      // recommendation yet.
      // Typed as a USER id (not `any`): db.get() is overloaded per table, so
      // an untyped id widens the result to the union of every table's doc.
      const reportUserId = (rec?.userId ?? userId) as Id<"users">;

      // ─── PLATFORM AWARENESS (owner's rule): the report mentions ONLY the
      // platforms this distributor actually connected — a Facebook + TikTok
      // distributor must never read Instagram wording. Falls back to the
      // platforms the AI actually worked this week, then Facebook.
      const accounts = await ctx.db
        .query("socialAccounts")
        .withIndex("by_user", (q) => q.eq("userId", reportUserId))
        .collect();
      const connectedPlatforms = [
        ...new Set(accounts.filter((a) => a.isConnected).map((a) => a.platform)),
      ];

      // ─── AI ACTIVITY (owner's rule: the Monday report carries NO leads —
      // just evidence of what the AI did all week). ───
      const userThreads = await ctx.db
        .query("igInterestThreads")
        .withIndex("by_user", (q) => q.eq("userId", reportUserId))
        .collect();
      const weekThreads = userThreads.filter((t) => t.updatedAt >= weekStart);
      const hotThreads = weekThreads.filter((t) => t.interestScore >= 70);
      const phonesCaptured = weekThreads.filter((t) => !!t.phone).length;
      const workedPlatforms = [
        ...new Set(
          weekThreads
            .map((t) => t.platform)
            .filter((p): p is NonNullable<typeof p> => !!p),
        ),
      ];
      const reportOnPlatforms =
        connectedPlatforms.length > 0
          ? connectedPlatforms
          : workedPlatforms.length > 0
            ? workedPlatforms
            : ["facebook"];
      const platformNames = reportOnPlatforms
        .map((p) => (p === "facebook" ? "Facebook" : p === "tiktok" ? "TikTok" : "Instagram"))
        .join(" & ");

      const userFollowUps = await ctx.db
        .query("followUps")
        .withIndex("by_user", (q) => q.eq("userId", reportUserId))
        .collect();
      const followUpsSent = userFollowUps.filter(
        (f) => f.sentAt && f.sentAt >= weekStart,
      ).length;

      // ─── ACCURACY (owner: "the report should be accurate with accurate
      // info"). ───
      // The old line read `reportOnPlatforms.length > 0 ? "yes, on …" :
      // "no posts this week"`. `reportOnPlatforms` ALWAYS holds at least one
      // entry (it falls back to facebook), so the condition was permanently
      // true: every distributor was told "Posts published for you: yes, on
      // Facebook & Instagram" even in a week where the AI published NOTHING.
      // A report that invents work is worse than no report. The count now
      // comes from the posts table itself — real published posts, per
      // platform, with the videos counted separately because that is the
      // number the owner reads first.
      const publishedPosts = await ctx.db
        .query("posts")
        .withIndex("by_user_status", (q) =>
          q.eq("userId", reportUserId).eq("status", "published"),
        )
        .collect();
      const weekPublished = publishedPosts.filter(
        (p) => (p.publishedAt ?? 0) >= weekStart,
      );
      const weekVideos = weekPublished.filter((p) => p.mediaType === "video").length;
      const perPlatformCounts = reportOnPlatforms
        .map((p) => ({
          label: p === "facebook" ? "Facebook" : p === "tiktok" ? "TikTok" : "Instagram",
          n: weekPublished.filter((post) => post.platform === p).length,
        }));
      const postsLine =
        weekPublished.length === 0
          ? `• 📣 Posts published for you: 0 this week — nothing has gone out yet. If you expected posts, open the dashboard and check that your platforms show as connected.`
          : `• 📣 Posts published for you: ${weekPublished.length}${weekVideos > 0 ? ` (${weekVideos} of them videos)` : ""} — ${perPlatformCounts
              .map((c) => `${c.label} ${c.n}`)
              .join(", ")}`;
      const daysPosted = countPostingDays(
        weekPublished.map((p) => p.publishedAt),
        weekStart,
      );
      // Measured by postMetrics.cronSyncPostMetrics; 0 without a stamp means
      // not measured, so the lines are omitted instead of reported as facts.
      const weekViews = weekPublished.reduce((sum, p) => sum + (p.views ?? 0), 0);
      const weekEngagement = weekPublished.reduce(
        (sum, p) => sum + (p.engagement ?? 0),
        0,
      );
      const weekTaps = weekPublished.reduce(
        (sum, p) => sum + (p.whatsappClicks ?? 0),
        0,
      );

      const weekActivityBody =
        `• 💬 Customer chats handled: ${weekThreads.length}\n` +
        `• 🔥 Ready to buy right now: ${hotThreads.length}${hotThreads.length > 0 ? " — call them first!" : ""}\n` +
        `• 📱 Phone numbers collected: ${phonesCaptured}${phonesCaptured > 0 ? " — these people are waiting for your call" : ""}\n` +
        postsLine +
        `\n` +
        (weekViews > 0
          ? `• 👀 Views on this week's posts: ${weekViews.toLocaleString()}\n`
          : "") +
        (weekEngagement > 0
          ? `• ❤️ Likes, comments & shares: ${weekEngagement.toLocaleString()}\n`
          : "") +
        (weekTaps > 0
          ? `• 📲 WhatsApp link taps: ${weekTaps.toLocaleString()} — ${WHATSAPP_TAP_NOTE}\n`
          : "") +
        `• 📅 Days your page got a post: ${daysPosted}`;

      // NO RECOMMENDATION YET ⇒ NO STRATEGY SECTION, NEVER NO REPORT.
      // Every rec-derived line below degrades to empty instead of throwing.
      const productLines = (rec?.prioritizeProducts ?? [])
        .slice(0, 3)
        .map((p) => `• ${p.productName} — ${p.reason}`)
        .join("\n");

      const hashtagLines = (rec?.hashtagAdjustments ?? [])
        .filter((h) => h.action === "prioritize")
        .slice(0, 3)
        .map((h) => `• ${h.hashtag}`)
        .join(", ");

      // Only recommend platform focus on platforms the distributor is on.
      const platformLines = (rec?.platformFocus ?? [])
        .filter((p) => reportOnPlatforms.includes(p.platform))
        .map((p) => `• ${p.platform}: Focus on ${p.category}`)
        .join("\n");

      // Get nurturing stats for this user
      const nurturingSchedules = await ctx.db
        .query("nurturingSchedules")
        .withIndex("by_user", (q) => q.eq("userId", reportUserId))
        .collect();

      const activeNurtures = nurturingSchedules.filter((s) => s.isEnabled).length;
      const escalatedNurtures = nurturingSchedules.filter((s) => s.escalationLevel === "escalated").length;
      const totalTouches = nurturingSchedules.reduce((sum, s) => sum + s.touchCount, 0);

      const nurturingBody = activeNurtures > 0
        ? `• ${activeNurtures} interested customers are being kept warm\n• ${escalatedNurtures} moved closer to buying this week\n• ${totalTouches} helpful messages sent to them`
        : "";

      // Get lifecycle stats
      const lifecycleEvents = await ctx.db
        .query("lifecycleEvents")
        .withIndex("by_user", (q) => q.eq("userId", reportUserId))
        .collect();

      const recentTransitions = lifecycleEvents.filter(
        (e) => e.createdAt > weekStart,
      );
      const upgrades = recentTransitions.filter((e) => {
        const stageOrder = ["curious", "interested", "ready", "converted"];
        return stageOrder.indexOf(e.toStage) > stageOrder.indexOf(e.fromStage);
      });
      const downgrades = recentTransitions.filter((e) => {
        const stageOrder = ["curious", "interested", "ready", "converted"];
        return stageOrder.indexOf(e.toStage) < stageOrder.indexOf(e.fromStage);
      });

      const lifecycleBody = recentTransitions.length > 0
        ? `Your AI doesn't forget anyone. Here's how it follows up:\n` +
          `• Day 1 — it answers every comment and question instantly\n` +
          `• Day 2–3 — it gently reminds people who showed interest\n` +
          `• Day 7 — it checks in one last time with a friendly note\n` +
          `• After that it stops — nobody gets pestered\n\n` +
          `This week alone it sent *${followUpsSent} follow-up messages* for you\n` +
          `and moved *${upgrades.length} customers closer to buying*.`
        : "";

      // Get competitor awareness stats — leads who mentioned past dissatisfaction
      const allLeads = await ctx.db
        .query("leads")
        .withIndex("by_user", (q) => q.eq("userId", reportUserId))
        .collect();

      const dissatisfactionKeywords = ["didn't work", "no results", "tried before", "used before", "not effective", "waste", "fake", "scam", "disappointed", "waste of money", "hakunifanyia kazi", "sikuona matokeo", "nilijaribu", "si ya kweli"];

      const reengagedLeads = allLeads.filter((lead) => {
        const messages = lead.conversationHistory || [];
        return messages.some((m) =>
          m.role === "customer" &&
          dissatisfactionKeywords.some((kw) => m.message.toLowerCase().includes(kw))
        );
      });

      const recentReengaged = reengagedLeads.filter((l) => l.createdAt > weekStart);
      const convertedReengaged = recentReengaged.filter((l) => l.status === "converted" || l.status === "interested");

      const competitorBody = recentReengaged.length > 0
        ? `• ${recentReengaged.length} people who said products didn't work before were re-engaged\n• ${convertedReengaged.length} of them are now buying after proper guidance`
        : "";

      // Get compliance stats
      const complianceRecords = await ctx.db
        .query("dosageCompliance")
        .withIndex("by_user", (q) => q.eq("userId", reportUserId))
        .collect();

      const onTrackCount = complianceRecords.filter((r) => r.status === "on_track").length;
      const completedCount = complianceRecords.filter((r) => r.status === "completed").length;
      const delayedCount = complianceRecords.filter((r) => r.status === "delayed").length;

      const complianceBody = complianceRecords.length > 0
        ? `• ${onTrackCount} are on track with their daily routine\n• ${completedCount} finished the full program\n• ${delayedCount} need a friendly reminder call`
        : "";

      // (Generic regional trends/sentiment were dropped from the report —
      // the owner wants SIMPLE, evidence-of-work content only.)



      // Brand voice: the weekly report opens with the motto + good morning
      // (addressed to the distributor's signup name — the AI is reporting to
      // its boss) and closes with the italic motto.
      const paidUser = await ctx.db.get(reportUserId);
      // LIVE TIER (Mini AI rule): the plan the report is written for comes
      // from the tier resolver — subscription validity, active trials and
      // Inner Circle all count — never from the raw subscriptionPlan label,
      // which can say "basic" after the subscription has lapsed.
      const paidPlan = paidUser
        ? resolveTier(paidUser, nowMs)
        : ("free" as "free" | "basic" | "premium");
      // The tier was resolved once before the branch; if the account lapsed
      // between the two reads, do not send a paid-labelled report. It will go
      // out correctly on the next run (the free branch on the next page walk).
      if (paidPlan === "free") continue;

      // PREMIUM TEASER (owner's rule, BASIC reports only): close with A–F —
      // the premium perks they're missing — so upgrading feels exciting,
      // never nagging. Premium / Inner Circle reports carry no pitch.
      // PLAN-AWARE VOICE (owner's rule): the report speaks differently to a
      // basic boss (here's what your AI did + what Premium adds) than to a
      // premium boss (here's everything your full-power AI did).
      const planLine =
        paidPlan === "basic"
          ? `📋 *Your plan: BASIC* — your AI watched your pages, chatted with customers and delivered your reports 3 times a day.\n\n`
          : `📋 *Your plan: PREMIUM* — your AI ran at FULL POWER all week: videos, chats, follow-ups and daily reports.\n\n`;

      const premiumTeaser = paidPlan === "basic"
        ? `⭐ *WHY STOP AT BASIC?*\n` +
          `Your AI is already selling for you — Premium turns the volume up:\n` +
          `• A) *8 VIDEOS every day* on Facebook, Instagram AND TikTok (Basic posts 3 reels a day)\n` +
          `• B) *Your own video salesperson* fronting your brand\n` +
          `• C) *The Store AI everywhere* — WhatsApp AND your online storefront\n` +
          `• D) *LIKES TURNED INTO CUSTOMERS* — every person who likes your posts gets a personal DM with your WhatsApp and shop links, the AI chats them to the close, and hot ones land on your WhatsApp with their number\n` +
          `• E) *Unlimited capacity* — Basic caps the AI's daily workload\n` +
          `• F) *Every new feature lands on Premium first*\n\n` +
          `Here's the part that costs you money: likes are the biggest crowd on your page, and on Basic they stay likes. ` +
          `If you had upgraded to Premium this week, every one of those likes would have been dealt with — DMed, chatted and turned into customers.\n\n` +
          `Same number, same AI — just more firepower. ` +
          `Upgrade: ${process.env.SITE_URL || "https://sumasales.co.ke"}/chamber\n\n`
        : "";

      // ─── PREMIUM-ONLY EVIDENCE ───
      // The like-to-lead engine is Premium-exclusive. Counting it is what
      // makes the Premium report materially different from Basic: not louder
      // wording, but work Basic did not do at all.
      let weekLikesBody = "";
      if (paidPlan === "premium") {
        const likeRows = await ctx.db
          .query("likeLeads")
          .withIndex("by_liker", (q) => q.eq("userId", reportUserId))
          .collect();
        const weekLikeRows = likeRows.filter((l) => l.createdAt >= weekStart);
        const dmsSent = weekLikeRows.filter(
          (l) => (l.dmedAt ?? 0) >= weekStart,
        ).length;
        const likesReplied = weekLikeRows.filter(
          (l) => l.status === "replied" || l.status === "converted",
        ).length;
        const likePhones = weekLikeRows.filter((l) => !!l.phone).length;
        const converted = weekLikeRows.filter((l) => l.status === "converted").length;
        if (weekLikeRows.length > 0) {
          weekLikesBody =
            `• ❤️ New likes captured: ${weekLikeRows.length}\n` +
            `• ✉️ Personal DMs sent: ${dmsSent}\n` +
            `• 💬 Likers who wrote back: ${likesReplied}\n` +
            `• 📱 Numbers captured from likes: ${likePhones}` +
            (converted > 0 ? ` — ${converted} ready to buy` : "");
        }
      }

      // QUESTIONS I COULD NOT ANSWER (see openQuestionsBlock): folded in here
      // so Monday is ONE message, never the weekly report plus a second
      // escalation report an hour later.
      const openQuestions = await openQuestionsBlock(ctx, reportUserId);

      // PLAN-AWARE REPORT SHAPE: sections are numbered from what is actually
      // present. Hardcoded numbers used to print "4)" or "5)" with sections
      // 2/3 missing whenever a user had no follow-ups or compliance data.
      const reportSections: Array<{ title: string; body: string }> = [
        { title: "WHAT YOUR AI DID THIS WEEK", body: weekActivityBody },
      ];
      if (openQuestions.count > 0) {
        reportSections.push({
          title: "QUESTIONS I COULD NOT ANSWER",
          body: openQuestions.block,
        });
      }
      if (weekLikesBody) {
        reportSections.push({ title: "LIKES TURNED INTO CUSTOMERS", body: weekLikesBody });
      }
      if (lifecycleBody) {
        reportSections.push({ title: "HOW FOLLOW-UPS ARE WORKING FOR YOU", body: lifecycleBody });
      }
      if (nurturingBody) {
        reportSections.push({ title: "STILL DECIDING (KEPT WARM)", body: nurturingBody });
      }
      if (competitorBody) {
        reportSections.push({ title: "CUSTOMERS WHO ALMOST LEFT — WON BACK", body: competitorBody });
      }
      if (complianceBody) {
        reportSections.push({ title: "CUSTOMERS ON THEIR 3-MONTH PROGRAM", body: complianceBody });
      }
      if (rec) {
        reportSections.push({ title: "THIS WEEK'S STRATEGY", body: rec.summary });
      }
      const numberedSections =
        reportSections
          .map((s, i) => `*${i + 1}) ${s.title}*\n${s.body}`)
          .join("\n\n") + "\n\n";
      const highlights = rec?.weeklyHighlights ?? [];
      const actionBlock =
        (productLines ? `*Products to push:*\n${productLines}\n\n` : "") +
        (hashtagLines ? `*Top hashtags:* ${hashtagLines}\n\n` : "") +
        (platformLines ? `*Platform focus:*\n${platformLines}\n\n` : "") +
        (highlights.length > 0
          ? `*Highlights:*\n${highlights.map((h) => `• ${h}`).join("\n")}\n\n`
          : "");

      // GROWTH METER P.S. (owner's rule): the smart ask. Every report ends
      // by inviting the boss to rate Sumasales — but only when it can be an
      // HONEST invite: the account is past its first week AND hasn't rated
      // yet (appRatings rules). The ask is one line, human, never nagging.
      const growthPs = await growthMeterPsLine(ctx, reportUserId, nowMs);

      const reportText = brandMorningHeader(paidUser?.name, nowMs) +
        `📈 *SUMASALES — YOUR WEEKLY REPORT*\n` +
        `━━━━━━━━━━━━━━━━━━━━\n\n` +
        `*Your platforms:* ${platformNames} — your AI only works where you are.\n\n` +
        planLine +
        numberedSections +
        actionBlock +
        premiumTeaser +
        (paidPlan === "basic"
          ? `That's your week in numbers — proof your AI never sleeps. `
          : `That's your week in numbers — proof your FULL-POWER AI never sleeps. `) +
        // CTA RULE: only the plans that can still upgrade point at the
        // Chamber. Basic ends with the Premium teaser (its Chamber link).
        // Premium is already the top plan, so it gets the closing line and
        // nothing to buy.
        `All recommendations are automatically applied — no action needed.` +
        growthPs;

      const hasWhatsapp = !!paidUser?.whatsappNumber;
      await ctx.db.insert("weeklyReports", {
        userId: reportUserId,
        weekStart,
        reportText: reportText + brandFooter(),
        sentViaWhatsApp: hasWhatsapp,
      });

      // Send the weekly report through the Mini AI tier guard: built for the
      // user's CURRENT plan tier, asserted against the live tier before
      // scheduling — a premium report physically cannot reach a basic user
      // (and the pitch can never reach a paying user). Logged for audit.
      //
      // ONE DISTRIBUTOR'S SEND MUST NEVER CANCEL EVERYONE ELSE'S REPORT
      // (owner: "not happening at all"). sendForAgent hard-throws when the
      // user has no Mini AI agent row (MINI_AI_GUARD) or when the audience
      // exceeds the live tier (TIER_ISOLATION). Inside this per-user loop an
      // uncaught throw rolls back the WHOLE page mutation AND kills the
      // self-scheduled next page — so one unprovisioned distributor used to
      // stop the Monday report for every distributor behind them, silently,
      // every week. Provision first, and contain the failure to this user.
      if (hasWhatsapp) {
        try {
          await ctx.runMutation(internal.miniAi.ensureAgent, { userId: reportUserId });
          const tier: "basic" | "premium" = paidPlan === "premium" ? "premium" : "basic";
          await ctx.runMutation(internal.miniAi.sendForAgent, {
            userId: reportUserId,
            kind: "weekly_report",
            audience: tier,
            to: paidUser!.whatsappNumber!,
            body: reportText + brandFooter(),
          });
        } catch (sendErr) {
          // The report row above is the record; the next Monday rebuilds the
          // same message. Log loudly so the failure is visible instead of
          // hiding behind a green cron.
          console.error(
            `[weekly-report] send failed for user ${reportUserId}:`,
            sendErr instanceof Error ? sendErr.message : sendErr,
          );
        }
      }

      reportsGenerated++;
    }

    // Chain the next page while users remain (strictly forward cursor).
    const nextCursor =
      users.length === REPORT_PAGE && (args.pageCount ?? 0) + 1 < REPORT_MAX_PAGES
        ? users[users.length - 1]._id
        : undefined;

    return { reportsGenerated, nextCursor, nowMs };
  },
});

/**
 * Manually trigger recommendation generation for the current user.
 */
export const generateForMe = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Get start of current week
    const now = new Date();
    const dayOfWeek = now.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(now);
    monday.setDate(now.getDate() + mondayOffset);
    monday.setHours(0, 0, 0, 0);
    const weekStart = monday.getTime();

    // Check if already exists
    const existing = await ctx.db
      .query("smartRecommendations")
      .withIndex("by_user_week", (q) =>
        q.eq("userId", userId).eq("weekStart", weekStart),
      )
      .first();

    if (existing) return { alreadyExists: true, recommendation: existing };

    // Gather data
    const selected = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user_active", (q) =>
        q.eq("userId", userId).eq("isActive", true),
      )
      .collect();

    const posts = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const leads = await ctx.db
      .query("leads")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const hashtags = await ctx.db
      .query("hashtagPerformance")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const products = await ctx.db.query("products").collect();
    const productMap = new Map(products.map((p) => [p._id, p]));

    // Analyze product performance
    const productStats = new Map<string, {
      name: string;
      category: string;
      totalViews: number;
      totalClicks: number;
      totalEngagement: number;
      postCount: number;
      leadCount: number;
      platforms: Map<string, { views: number; clicks: number; engagement: number }>;
    }>();

    for (const dp of selected) {
      const doc = productMap.get(dp.productId);
      if (!doc) continue;
      productStats.set(dp.productId, {
        name: doc.name,
        category: doc.category,
        totalViews: dp.totalViews,
        totalClicks: dp.totalClicks,
        totalEngagement: dp.totalEngagement,
        postCount: dp.postCount,
        leadCount: 0,
        platforms: new Map(),
      });
    }

    for (const lead of leads) {
      for (const productName of lead.interestedProducts) {
        for (const [_pid, stats] of productStats) {
          if (stats.name.toLowerCase() === productName.toLowerCase()) {
            stats.leadCount++;
          }
        }
      }
    }

    for (const post of posts) {
      if (!post.productId) continue;
      const stats = productStats.get(post.productId);
      if (!stats) continue;
      const platformStats = stats.platforms.get(post.platform) || { views: 0, clicks: 0, engagement: 0 };
      platformStats.views += post.views;
      platformStats.clicks += post.whatsappClicks;
      platformStats.engagement += post.engagement;
      stats.platforms.set(post.platform, platformStats);
    }

    const ranked = Array.from(productStats.entries()).map(([pid, stats]) => {
      const score = stats.totalViews + stats.totalClicks * 5 + stats.totalEngagement * 3 + stats.leadCount * 10;
      return { productId: pid, ...stats, score };
    }).sort((a, b) => b.score - a.score);

    const topProducts = ranked.slice(0, 5);
    const bottomProducts = ranked.slice(-5).reverse();

    const platformTotals = new Map<string, { views: number; clicks: number; engagement: number; posts: number }>();
    for (const post of posts) {
      const pt = platformTotals.get(post.platform) || { views: 0, clicks: 0, engagement: 0, posts: 0 };
      pt.views += post.views;
      pt.clicks += post.whatsappClicks;
      pt.engagement += post.engagement;
      pt.posts++;
      platformTotals.set(post.platform, pt);
    }

    const topHashtags = hashtags.sort((a, b) => b.score - a.score).slice(0, 10);
    const bottomHashtags = hashtags.filter((h) => h.postCount >= 3).sort((a, b) => a.score - b.score).slice(0, 5);

    const prioritizeProducts = topProducts.filter((p) => p.score > 0).slice(0, 5).map((p) => ({
      productId: p.productId as any,
      productName: p.name,
      category: p.category,
      reason: p.totalClicks > 0
        ? `${p.name} has the highest engagement with ${p.totalClicks} WhatsApp taps and ${p.leadCount} leads.`
        : `${p.name} shows strong potential with ${p.totalViews} views and ${p.totalEngagement} engagement.`,
      boostLevel: (p.score > 100 ? "high" : p.score > 30 ? "medium" : "low") as "high" | "medium" | "low",
    }));

    const deprioritizeProducts = bottomProducts.filter((p) => p.postCount > 0).slice(0, 3).map((p) => ({
      productId: p.productId as any,
      productName: p.name,
      reason: `Low engagement: ${p.totalViews} views, ${p.totalClicks} clicks across ${p.postCount} posts.`,
    }));

    const hashtagAdjustments = [
      ...topHashtags.slice(0, 5).map((h) => ({
        hashtag: h.hashtag,
        action: "prioritize" as const,
        reason: `High performer: score ${Math.round(h.score)}, ${h.whatsappClicks} WA taps.`,
        category: h.category,
      })),
      ...bottomHashtags.map((h) => ({
        hashtag: h.hashtag,
        action: "replace" as const,
        reason: `Underperforming: score ${Math.round(h.score)} after ${h.postCount} uses.`,
        category: h.category,
      })),
    ];

    const platformFocus: Array<{
      platform: "facebook" | "instagram" | "tiktok";
      category: string;
      recommendation: string;
      confidence: number;
    }> = [];

    for (const [platform, pt] of platformTotals) {
      if (pt.posts === 0) continue;
      const categoryPerformance = new Map<string, { clicks: number; views: number }>();
      for (const post of posts.filter((p) => p.platform === platform)) {
        if (!post.productId) continue;
        const stats = productStats.get(post.productId);
        if (!stats) continue;
        const cp = categoryPerformance.get(stats.category) || { clicks: 0, views: 0 };
        cp.clicks += post.whatsappClicks;
        cp.views += post.views;
        categoryPerformance.set(stats.category, cp);
      }

      const topCategory = Array.from(categoryPerformance.entries())
        .sort((a, b) => (b[1].clicks * 5 + b[1].views) - (a[1].clicks * 5 + a[1].views))[0];

      if (topCategory) {
        platformFocus.push({
          platform: platform as "facebook" | "instagram" | "tiktok",
          category: topCategory[0],
          recommendation: `${topCategory[0]} products perform best on ${platform} with ${topCategory[1].clicks} WhatsApp taps.`,
          confidence: Math.min(0.9, 0.5 + (topCategory[1].clicks * 0.1)),
        });
      }
    }

    const totalPosts = posts.length;
    const totalLeads = leads.length;
    const totalConversions = leads.filter((l) => l.status === "converted").length;
    const totalClicks = posts.reduce((sum, p) => sum + p.whatsappClicks, 0);

    const highlights: string[] = [];
    if (topProducts.length > 0) highlights.push(`Top product: ${topProducts[0].name} with ${topProducts[0].totalClicks} WhatsApp taps.`);
    if (totalConversions > 0) highlights.push(`${totalConversions} leads converted to sales.`);
    if (topHashtags.length > 0) highlights.push(`Best hashtag: ${topHashtags[0].hashtag} (score: ${Math.round(topHashtags[0].score)}).`);

    const summary = `Analyzed ${totalPosts} posts, ${totalLeads} leads, and ${hashtags.length} hashtags. ` +
      (topProducts.length > 0 ? `Leading product: ${topProducts[0].name}. ` : "") +
      (totalClicks > 0 ? `${totalClicks} total WhatsApp taps. ` : "") +
      `${platformFocus.length} platform optimizations identified.`;

    const nextWeek = weekStart + 7 * 24 * 60 * 60 * 1000;

    const recommendation = await ctx.db.insert("smartRecommendations", {
      userId,
      weekStart,
      prioritizeProducts,
      deprioritizeProducts,
      hashtagAdjustments,
      platformFocus,
      summary,
      weeklyHighlights: highlights,
      analyzedPosts: totalPosts,
      analyzedLeads: totalLeads,
      analyzedHashtags: hashtags.length,
      generatedAt: Date.now(),
      expiresAt: nextWeek,
    });

    return { generated: true, recommendation: await ctx.db.get(recommendation) };
  },
});
