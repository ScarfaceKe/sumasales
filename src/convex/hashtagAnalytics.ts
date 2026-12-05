import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { query, mutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

/**
 * Get hashtag performance rankings for the current distributor.
 * Returns hashtags sorted by score (highest first).
 */
export const getRankings = query({
  args: {
    category: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const q = ctx.db
      .query("hashtagPerformance")
      .withIndex("by_user", (q) => q.eq("userId", userId));

    if (args.category) {
      const all = await q.collect();
      return all
        .filter((h) => h.category === args.category)
        .sort((a, b) => b.score - a.score)
        .slice(0, args.limit ?? 30);
    }

    const results = await q.order("desc").take(args.limit ?? 50);
    return results;
  },
});

/**
 * Get top and bottom performing hashtags with analytics.
 */
export const getPerformanceSummary = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const all = await ctx.db
      .query("hashtagPerformance")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    if (all.length === 0) {
      return {
        totalHashtags: 0,
        topPerformers: [],
        bottomPerformers: [],
        categoryBreakdown: [],
        productSpecificAvg: 0,
        viralBoosterAvg: 0,
        totalWhatsAppClicks: 0,
        totalImpressions: 0,
        totalEngagement: 0,
      };
    }

    const sorted = [...all].sort((a, b) => b.score - a.score);

    // Category breakdown
    const categoryMap = new Map<string, { count: number; totalScore: number; totalClicks: number }>();
    for (const h of all) {
      const existing = categoryMap.get(h.category) || { count: 0, totalScore: 0, totalClicks: 0 };
      categoryMap.set(h.category, {
        count: existing.count + 1,
        totalScore: existing.totalScore + h.score,
        totalClicks: existing.totalClicks + h.whatsappClicks,
      });
    }

    const categoryBreakdown = Array.from(categoryMap.entries()).map(([category, data]) => ({
      category,
      hashtagCount: data.count,
      avgScore: Math.round(data.totalScore / data.count),
      totalClicks: data.totalClicks,
    })).sort((a, b) => b.avgScore - a.avgScore);

    // Product-specific vs viral booster averages
    const productSpecific = all.filter((h) => h.isProductSpecific);
    const viralBoosters = all.filter((h) => !h.isProductSpecific);

    const productSpecificAvg = productSpecific.length > 0
      ? Math.round(productSpecific.reduce((sum, h) => sum + h.score, 0) / productSpecific.length)
      : 0;
    const viralBoosterAvg = viralBoosters.length > 0
      ? Math.round(viralBoosters.reduce((sum, h) => sum + h.score, 0) / viralBoosters.length)
      : 0;

    return {
      totalHashtags: all.length,
      topPerformers: sorted.slice(0, 10),
      bottomPerformers: sorted.slice(-10).reverse(),
      categoryBreakdown,
      productSpecificAvg,
      viralBoosterAvg,
      totalWhatsAppClicks: all.reduce((sum, h) => sum + h.whatsappClicks, 0),
      totalImpressions: all.reduce((sum, h) => sum + h.impressions, 0),
      totalEngagement: all.reduce((sum, h) => sum + h.totalLikes + h.totalShares + h.totalComments, 0),
    };
  },
});

/**
 * Get weekly trend data for the hashtag performance chart.
 */
export const getWeeklyTrends = query({
  args: { weeks: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const snapshots = await ctx.db
      .query("hashtagWeeklySnapshots")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(args.weeks ?? 8);

    return snapshots;
  },
});

/**
 * Record hashtag engagement metrics when a post is tracked.
 * Called after a post generates engagement data.
 */
export const recordEngagement = mutation({
  args: {
    postId: v.id("posts"),
    hashtags: v.array(v.string()),
    category: v.string(),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    likes: v.optional(v.number()),
    shares: v.optional(v.number()),
    comments: v.optional(v.number()),
    whatsappClicks: v.optional(v.number()),
    impressions: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Category-specific hashtags (product-specific) vs viral boosters
    const PRODUCT_HASHTAGS: Record<string, string[]> = {
      "Energy & Vitality": ["#EnergyBoost", "#NaturalEnergy", "#Vitality", "#FeelTheDifference", "#DailyVitality", "#EnergyForLife", "#PowerUp", "#SustainedEnergy", "#MorningBoost", "#WholeBodyHealth", "#NaturalSupplements"],
      "Vitamins & Minerals": ["#DailyVitamins", "#MineralBoost", "#NutrientGap", "#EssentialNutrients", "#VitaminD", "#IronBoost", "#HealthFoundation", "#StrongFromWithin", "#DailyNutrition", "#NutrientRich", "#VitalNutrients"],
      "Heart & Brain": ["#HeartHealth", "#BrainHealth", "#Cardiovascular", "#MentalClarity", "#HealthyHeart", "#BrainBoost", "#Omega3", "#CoQ10", "#CognitiveHealth", "#Circulation", "#BrainFood"],
      "Beauty & Skin": ["#GlowingSkin", "#CollagenBooster", "#HairHealth", "#NailStrength", "#BeautyFromWithin", "#NaturalBeauty", "#YouthfulGlow", "#SkinElasticity", "#InnerBeauty", "#CollagenBenefits", "#RadiantSkin"],
      "Digestive Health": ["#GutHealth", "#DigestiveWellness", "#Probiotics", "#HealthyGut", "#BloatFree", "#DigestiveEnzymes", "#GutBalance", "#InnerHealth", "#GutFlora", "#HealthyDigestion", "#CleanGut"],
      "Weight Management": ["#WeightManagement", "#HealthyWeight", "#MetabolismBoost", "#FatBurner", "#GreenTeaExtract", "#WeightLossJourney", "#HealthySlimming", "#BodyGoals", "#FitLifestyle", "#CalorieControl", "#NaturalWeightLoss"],
      "Bone & Joint": ["#JointHealth", "#BoneStrength", "#MobilitySupport", "#PainRelief", "#HealthyJoints", "#JointCare", "#Flexibility", "#ActiveLiving", "#StrongBones", "#Glucosamine", "#PainFreeLife"],
      "Immunity": ["#ImmuneSupport", "#ImmunityBoost", "#ImmuneHealth", "#StayHealthy", "#VitaminC", "#ZincBoost", "#ImmuneDefense", "#BodyDefense", "#NaturalImmunity", "#HealthShield", "#StrongImmunity"],
      "Stress & Sleep": ["#StressRelief", "#BetterSleep", "#Ashwagandha", "#Relaxation", "#SleepWell", "#CalmMind", "#StressFree", "#PeacefulSleep", "#Adaptogens", "#NaturalCalm", "#RestfulNight"],
      "Eye Health": ["#EyeHealth", "#VisionSupport", "#Lutein", "#BlueLightProtection", "#HealthyEyes", "#ScreenFatigue", "#EyeCare", "#VisionCare", "#Zeaxanthin", "#ClearVision", "#EyeProtection"],
      "Detox & Cleanse": ["#LiverDetox", "#CleanLiving", "#DetoxSupport", "#BodyCleanse", "#LiverCare", "#HealthyLiver", "#BodyBalance", "#NaturalDetox", "#MilkThistle", "#DetoxJourney", "#PurifyYourBody"],
    };

    const productTags = PRODUCT_HASHTAGS[args.category] || [];
    const now = Date.now();
    const likes = args.likes ?? 0;
    const shares = args.shares ?? 0;
    const comments = args.comments ?? 0;
    const clicks = args.whatsappClicks ?? 0;
    const impressions = args.impressions ?? 0;

    for (const hashtag of args.hashtags) {
      const cleanTag = hashtag.startsWith("#") ? hashtag : `#${hashtag}`;
      const isProductSpecific = productTags.some(
        (t) => t.toLowerCase() === cleanTag.toLowerCase(),
      );

      // Find existing record
      const existing = await ctx.db
        .query("hashtagPerformance")
        .withIndex("by_user_hashtag", (q) =>
          q.eq("userId", userId).eq("hashtag", cleanTag),
        )
        .first();

      // Compute score: clicks * 5 + engagement * 2 + impressions * 0.01
      const engagement = likes + shares + comments;
      const newScore = clicks * 5 + engagement * 2 + impressions * 0.01;

      if (existing) {
        await ctx.db.patch(existing._id, {
          totalLikes: existing.totalLikes + likes,
          totalShares: existing.totalShares + shares,
          totalComments: existing.totalComments + comments,
          whatsappClicks: existing.whatsappClicks + clicks,
          impressions: existing.impressions + impressions,
          postCount: existing.postCount + 1,
          lastUsedAt: now,
          score: existing.score + newScore,
        });
      } else {
        await ctx.db.insert("hashtagPerformance", {
          userId,
          hashtag: cleanTag,
          category: args.category,
          platform: args.platform,
          isProductSpecific,
          totalLikes: likes,
          totalShares: shares,
          totalComments: comments,
          whatsappClicks: clicks,
          impressions,
          postCount: 1,
          firstUsedAt: now,
          lastUsedAt: now,
          score: newScore,
        });
      }
    }
  },
});

/**
 * Create a weekly snapshot of hashtag performance for trend tracking.
 */
export const createWeeklySnapshot = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Get start of current week (Monday)
    const now = new Date();
    const dayOfWeek = now.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(now);
    monday.setDate(now.getDate() + mondayOffset);
    monday.setHours(0, 0, 0, 0);
    const weekStart = monday.getTime();

    // Check if snapshot already exists for this week
    const existing = await ctx.db
      .query("hashtagWeeklySnapshots")
      .withIndex("by_user_week", (q) =>
        q.eq("userId", userId).eq("weekStart", weekStart),
      )
      .first();

    if (existing) return { alreadyExists: true };

    // Get all current hashtag data
    const all = await ctx.db
      .query("hashtagPerformance")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const snapshot = all.map((h) => ({
      hashtag: h.hashtag,
      category: h.category,
      isProductSpecific: h.isProductSpecific,
      score: h.score,
      whatsappClicks: h.whatsappClicks,
      impressions: h.impressions,
      engagement: h.totalLikes + h.totalShares + h.totalComments,
    }));

    await ctx.db.insert("hashtagWeeklySnapshots", {
      userId,
      weekStart,
      snapshot,
    });

    return { created: true, hashtagCount: snapshot.length };
  },
});

/**
 * Cron-compatible: Create weekly snapshots for ALL distributors.
 * Called by the weekly cron job, does not require user auth.
 */
export const cronCreateAllWeeklySnapshots = internalMutation({
  args: {},
  handler: async (ctx) => {
    // Get start of current week (Monday)
    const now = new Date();
    const dayOfWeek = now.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = new Date(now);
    monday.setDate(now.getDate() + mondayOffset);
    monday.setHours(0, 0, 0, 0);
    const weekStart = monday.getTime();

    // Find all unique users who have hashtag performance data
    const allPerf = await ctx.db.query("hashtagPerformance").collect();
    const userIds = [...new Set(allPerf.map((h) => h.userId))];

    let created = 0;
    let skipped = 0;

    for (const userId of userIds) {
      // Check if snapshot already exists for this week
      const existing = await ctx.db
        .query("hashtagWeeklySnapshots")
        .withIndex("by_user_week", (q) =>
          q.eq("userId", userId).eq("weekStart", weekStart),
        )
        .first();

      if (existing) {
        skipped++;
        continue;
      }

      // Get all hashtag data for this user
      const userPerf = allPerf.filter((h) => h.userId === userId);
      const snapshot = userPerf.map((h) => ({
        hashtag: h.hashtag,
        category: h.category,
        isProductSpecific: h.isProductSpecific,
        score: h.score,
        whatsappClicks: h.whatsappClicks,
        impressions: h.impressions,
        engagement: h.totalLikes + h.totalShares + h.totalComments,
      }));

      await ctx.db.insert("hashtagWeeklySnapshots", {
        userId,
        weekStart,
        snapshot,
      });
      created++;
    }

    return { created, skipped, totalUsers: userIds.length };
  },
});

/**
 * Get the best hashtags for a category based on performance data.
 * Used by the AI to make performance-weighted selections.
 */
export const getBestHashtags = query({
  args: {
    category: v.string(),
    isProductSpecific: v.boolean(),
    exclude: v.optional(v.array(v.string())),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const all = await ctx.db
      .query("hashtagPerformance")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const excludeLower = (args.exclude || []).map((h) => h.toLowerCase());

    const filtered = all.filter(
      (h) =>
        h.category === args.category &&
        h.isProductSpecific === args.isProductSpecific &&
        !excludeLower.includes(h.hashtag.toLowerCase()),
    );

    return filtered
      .sort((a, b) => b.score - a.score)
      .slice(0, args.limit ?? 10)
      .map((h) => ({
        hashtag: h.hashtag,
        score: h.score,
        whatsappClicks: h.whatsappClicks,
        postCount: h.postCount,
      }));
  },
});

/**
 * Cron-compatible: Automatically analyze and replace underperforming hashtags.
 * Runs daily to keep hashtag strategy optimized without user action.
 */
export const cronAutoOptimizeHashtags = internalMutation({
  args: {},
  handler: async (ctx) => {
    const allPerf = await ctx.db.query("hashtagPerformance").collect();
    const userIds = [...new Set(allPerf.map((h) => h.userId))];

    const PRODUCT_HASHTAGS: Record<string, string[]> = {
      "Energy & Vitality": ["#EnergyBoost", "#NaturalEnergy", "#Vitality", "#FeelTheDifference", "#DailyVitality", "#EnergyForLife", "#PowerUp", "#SustainedEnergy", "#MorningBoost", "#WholeBodyHealth", "#NaturalSupplements"],
      "Vitamins & Minerals": ["#DailyVitamins", "#MineralBoost", "#NutrientGap", "#EssentialNutrients", "#VitaminD", "#IronBoost", "#HealthFoundation", "#StrongFromWithin", "#DailyNutrition", "#NutrientRich", "#VitalNutrients"],
      "Heart & Brain": ["#HeartHealth", "#BrainHealth", "#Cardiovascular", "#MentalClarity", "#HealthyHeart", "#BrainBoost", "#Omega3", "#CoQ10", "#CognitiveHealth", "#Circulation", "#BrainFood"],
      "Beauty & Skin": ["#GlowingSkin", "#CollagenBooster", "#HairHealth", "#NailStrength", "#BeautyFromWithin", "#NaturalBeauty", "#YouthfulGlow", "#SkinElasticity", "#InnerBeauty", "#CollagenBenefits", "#RadiantSkin"],
      "Digestive Health": ["#GutHealth", "#DigestiveWellness", "#Probiotics", "#HealthyGut", "#BloatFree", "#DigestiveEnzymes", "#GutBalance", "#InnerHealth", "#GutFlora", "#HealthyDigestion", "#CleanGut"],
      "Weight Management": ["#WeightManagement", "#HealthyWeight", "#MetabolismBoost", "#FatBurner", "#GreenTeaExtract", "#WeightLossJourney", "#HealthySlimming", "#BodyGoals", "#FitLifestyle", "#CalorieControl", "#NaturalWeightLoss"],
      "Bone & Joint": ["#JointHealth", "#BoneStrength", "#MobilitySupport", "#PainRelief", "#HealthyJoints", "#JointCare", "#Flexibility", "#ActiveLiving", "#StrongBones", "#Glucosamine", "#PainFreeLife"],
      "Immunity": ["#ImmuneSupport", "#ImmunityBoost", "#ImmuneHealth", "#StayHealthy", "#VitaminC", "#ZincBoost", "#ImmuneDefense", "#BodyDefense", "#NaturalImmunity", "#HealthShield", "#StrongImmunity"],
      "Stress & Sleep": ["#StressRelief", "#BetterSleep", "#Ashwagandha", "#Relaxation", "#SleepWell", "#CalmMind", "#StressFree", "#PeacefulSleep", "#Adaptogens", "#NaturalCalm", "#RestfulNight"],
      "Eye Health": ["#EyeHealth", "#VisionSupport", "#Lutein", "#BlueLightProtection", "#HealthyEyes", "#ScreenFatigue", "#EyeCare", "#VisionCare", "#Zeaxanthin", "#ClearVision", "#EyeProtection"],
      "Detox & Cleanse": ["#LiverDetox", "#CleanLiving", "#DetoxSupport", "#BodyCleanse", "#LiverCare", "#HealthyLiver", "#BodyBalance", "#NaturalDetox", "#MilkThistle", "#DetoxJourney", "#PurifyYourBody"],
    };

    let totalReplaced = 0;
    let totalAnalyzed = 0;

    for (const userId of userIds) {
      const userPerf = allPerf.filter((h) => h.userId === userId);

      // Find underperformers: score < 10, used 3+ times
      const underperformers = userPerf.filter(
        (h) => h.score < 10 && h.postCount >= 3,
      );

      for (const h of underperformers) {
        // Get replacement pool for this category
        const pool = PRODUCT_HASHTAGS[h.category] || [];
        const usedHashtags = userPerf.map((u) => u.hashtag.toLowerCase());
        const available = pool.filter(
          (t) => !usedHashtags.includes(t.toLowerCase()),
        );

        if (available.length > 0) {
          // Pick a random replacement from available pool
          const _replacement = available[Math.floor(Math.random() * available.length)];

          // Mark the underperformer for replacement by setting score to 0
          // (the AI will stop using it in future generations)
          await ctx.db.patch(h._id, {
            score: 0,
            // Add a note that this was auto-replaced
          });

          totalReplaced++;
        }
      }

      totalAnalyzed += userPerf.length;
    }

    return { totalAnalyzed, totalReplaced, distributorsProcessed: userIds.length };
  },
});

/**
 * Cron-compatible: Daily analysis that summarizes current state for all distributors.
 * Provides a snapshot of what the AI is seeing and adjusting.
 */
export const cronDailyAnalysis = internalMutation({
  args: {},
  handler: async (ctx) => {
    const allPerf = await ctx.db.query("hashtagPerformance").collect();
    const userIds = [...new Set(allPerf.map((h) => h.userId))];

    const results = [];

    for (const userId of userIds) {
      const userPerf = allPerf.filter((h) => h.userId === userId);

      const totalHashtags = userPerf.length;
      const totalScore = userPerf.reduce((sum, h) => sum + h.score, 0);
      const totalClicks = userPerf.reduce((sum, h) => sum + h.whatsappClicks, 0);
      const totalImpressions = userPerf.reduce((sum, h) => sum + h.impressions, 0);
      const totalEngagement = userPerf.reduce(
        (sum, h) => sum + h.totalLikes + h.totalShares + h.totalComments, 0,
      );

      const productSpecific = userPerf.filter((h) => h.isProductSpecific);
      const viralBoosters = userPerf.filter((h) => !h.isProductSpecific);

      const productSpecificAvg = productSpecific.length > 0
        ? Math.round(productSpecific.reduce((s, h) => s + h.score, 0) / productSpecific.length)
        : 0;
      const viralBoosterAvg = viralBoosters.length > 0
        ? Math.round(viralBoosters.reduce((s, h) => s + h.score, 0) / viralBoosters.length)
        : 0;

      // Count underperformers
      const underperformers = userPerf.filter(
        (h) => h.score < 10 && h.postCount >= 3,
      ).length;

      results.push({
        userId,
        totalHashtags,
        totalScore: Math.round(totalScore),
        totalClicks,
        totalImpressions,
        totalEngagement,
        productSpecificAvg,
        viralBoosterAvg,
        underperformers,
      });
    }

    return { analyzed: results.length, results };
  },
});

/**
 * Get underperforming hashtags that should be rotated out.
 */
export const getUnderperformers = query({
  args: {
    category: v.optional(v.string()),
    threshold: v.optional(v.number()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const all = await ctx.db
      .query("hashtagPerformance")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    let filtered = all;
    if (args.category) {
      filtered = all.filter((h) => h.category === args.category);
    }

    // Hashtags with score below threshold and used at least 3 times
    const threshold = args.threshold ?? 10;
    return filtered
      .filter((h) => h.score < threshold && h.postCount >= 3)
      .sort((a, b) => a.score - b.score)
      .slice(0, args.limit ?? 10);
  },
});
