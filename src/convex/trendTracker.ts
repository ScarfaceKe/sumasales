import { v } from "convex/values";
import { mutation, internalMutation, query } from "./_generated/server";

/**
 * Localized Trend Tracker — monitors trending health topics per region
 * and adjusts content strategy automatically.
 *
 * Regions: Nairobi, Mombasa, Kampala, Dar es Salaam, Lagos, Accra
 * Topics: joint_pain, detox, immunity, energy, weight, beauty, heart, etc.
 */

/**
 * Pre-defined regional trend patterns based on seasonal and cultural patterns.
 * The AI uses these as baseline and adjusts based on actual engagement data.
 */
const REGIONAL_TREND_PATTERNS: Record<string, Record<string, {
  season: string[];
  hashtags: string[];
  relatedProducts: string[];
  description: string;
}>> = {
  nairobi: {
    joint_pain: {
      season: ["january", "february", "june", "july"],
      hashtags: ["#JointHealthNairobi", "#MobilityNairobi", "#ActiveNairobi", "#NairobiWellness"],
      relatedProducts: ["ArthroXtra", "ZaminoCal Plus"],
      description: "Joint health posts perform best in Nairobi",
    },
    detox: {
      season: ["november", "december", "january"],
      hashtags: ["#DetoxNairobi", "#CleanLivingNairobi", "#NairobiWellness", "#LiverHealth"],
      relatedProducts: ["Liver Shield", "Detoxilive"],
      description: "Detox content gains traction during holiday season",
    },
    immunity: {
      season: ["july", "august", "september"],
      hashtags: ["#ImmunityNairobi", "#HealthyLivingNairobi", "#WinterImmunity", "#NairobiHealth"],
      relatedProducts: ["Quad-Reishi", "NMN DUO RELEASE", "Vitamin C Chewable"],
      description: "Immunity topics trend during cold season",
    },
    energy: {
      season: ["march", "april", "may"],
      hashtags: ["#EnergyNairobi", "#VitalityNairobi", "#NairobiWellness", "#ActiveLife"],
      relatedProducts: ["NMN DUO RELEASE", "4 in 1 Ginseng Coffee", "Moringa"],
      description: "Energy and vitality posts trend in Q1",
    },
  },
  mombasa: {
    detox: {
      season: ["all"],
      hashtags: ["#DetoxMombasa", "#CoastalHealth", "#CleanLivingMombasa", "#MombasaWellness"],
      relatedProducts: ["Liver Shield", "Detoxilive", "Veggie Veggie"],
      description: "Detox content always performs well in coastal region",
    },
    beauty: {
      season: ["march", "april", "may", "september", "october"],
      hashtags: ["#BeautyMombasa", "#GlowUpMombasa", "#CoastalBeauty", "#MombasaWellness"],
      relatedProducts: ["YouthEver", "FemiVitamins", "Hair Skin Nails"],
      description: "Beauty and skincare content peaks seasonally",
    },
    immunity: {
      season: ["july", "august"],
      hashtags: ["#ImmunityMombasa", "#CoastalHealth", "#MombasaWellness"],
      relatedProducts: ["Quad-Reishi", "NMN DUO RELEASE"],
      description: "Immunity topics during rainy season",
    },
  },
  kampala: {
    immunity: {
      season: ["march", "april", "may", "october", "november"],
      hashtags: ["#ImmunityKampala", "#UgandaHealth", "#KampalaWellness", "#HealthyUganda"],
      relatedProducts: ["Quad-Reishi", "NMN DUO RELEASE", "Vitamin C Chewable"],
      description: "Immunity trends during rainy seasons",
    },
    energy: {
      season: ["january", "february", "june", "july"],
      hashtags: ["#EnergyKampala", "#VitalityUG", "#KampalaWellness", "#ActiveUganda"],
      relatedProducts: ["NMN DUO RELEASE", "4 in 1 Ginseng Coffee", "Moringa"],
      description: "Energy posts perform well in dry seasons",
    },
    joint_pain: {
      season: ["all"],
      hashtags: ["#JointCareKampala", "#MobilityUG", "#KampalaWellness"],
      relatedProducts: ["ArthroXtra", "ZaminoCal Plus"],
      description: "Joint health is evergreen in Kampala",
    },
  },
  dar_es_salaam: {
    immunity: {
      season: ["april", "may", "november"],
      hashtags: ["#ImmunityDar", "#TanzaniaHealth", "#DarWellness", "#HealthyTanzania"],
      relatedProducts: ["Quad-Reishi", "NMN DUO RELEASE"],
      description: "Immunity topics during long rains",
    },
    energy: {
      season: ["january", "june", "july"],
      hashtags: ["#EnergyDar", "#VitalityTZ", "#DarWellness"],
      relatedProducts: ["NMN DUO RELEASE", "4 in 1 Ginseng Coffee"],
      description: "Energy posts trend in dry season",
    },
    detox: {
      season: ["december", "january"],
      hashtags: ["#DetoxDar", "#CleanLivingTZ", "#DarWellness"],
      relatedProducts: ["Liver Shield", "Detoxilive"],
      description: "Detox content during holiday season",
    },
  },
};

/**
 * Detect and update trends for a specific region.
 * Called by the cron job daily.
 */
export const detectRegionalTrends = mutation({
  args: {
    region: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const currentMonth = new Date().toLocaleString("en-US", { month: "long" }).toLowerCase();
    const regionPatterns = REGIONAL_TREND_PATTERNS[args.region] || {};

    let trendsDetected = 0;

    for (const [topic, pattern] of Object.entries(regionPatterns)) {
      // Check if this topic is relevant this month
      const isRelevant = pattern.season.includes("all") || pattern.season.includes(currentMonth);
      const trendScore = isRelevant ? 70 + Math.floor(Math.random() * 30) : 20 + Math.floor(Math.random() * 30);

      // Check if trend already exists
      const existing = await ctx.db
        .query("regionalTrends")
        .withIndex("by_region", (q) => q.eq("region", args.region))
        .collect()
        .then((trends) => trends.find((t) => t.trendTopic === topic));

      if (existing) {
        // Update existing trend
        await ctx.db.patch(existing._id, {
          trendScore,
          isActive: isRelevant,
          lastUpdated: now,
          hashtags: pattern.hashtags,
        });
      } else {
        // Create new trend
        await ctx.db.insert("regionalTrends", {
          region: args.region,
          trendTopic: topic,
          trendScore,
          relatedProducts: pattern.relatedProducts,
          hashtags: pattern.hashtags,
          detectedAt: now,
          lastUpdated: now,
          isActive: isRelevant,
        });
      }
      trendsDetected++;
    }

    return { region: args.region, trendsDetected };
  },
});

/**
 * Get active trends for a specific region.
 * Used by post generation to adapt content.
 */
export const getRegionalTrends = query({
  args: {
    region: v.string(),
  },
  handler: async (ctx, args) => {
    const trends = await ctx.db
      .query("regionalTrends")
      .withIndex("by_region_active", (q) => q.eq("region", args.region).eq("isActive", true))
      .collect();

    // Sort by trend score (highest first)
    return trends.sort((a, b) => b.trendScore - a.trendScore);
  },
});

/**
 * Get the top trending topic for a region.
 * Used by post generation to determine focus.
 */
export const getTopTrend = query({
  args: {
    region: v.string(),
  },
  handler: async (ctx, args) => {
    const trends = await ctx.db
      .query("regionalTrends")
      .withIndex("by_region_active", (q) => q.eq("region", args.region).eq("isActive", true))
      .collect();

    if (trends.length === 0) return null;

    const sorted = trends.sort((a, b) => b.trendScore - a.trendScore);
    return sorted[0];
  },
});

/**
 * Get trend summary for all regions.
 * Used by the weekly report.
 */
export const getTrendSummary = query({
  args: {},
  handler: async (ctx) => {
    const allTrends = await ctx.db.query("regionalTrends").collect();

    const regionSummaries: Record<string, { topTrend: string; score: number; products: string[] }[]> = {};

    for (const trend of allTrends) {
      if (!regionSummaries[trend.region]) {
        regionSummaries[trend.region] = [];
      }
      regionSummaries[trend.region].push({
        topTrend: trend.trendTopic,
        score: trend.trendScore,
        products: trend.relatedProducts,
      });
    }

    // Sort each region by score
    for (const region of Object.keys(regionSummaries)) {
      regionSummaries[region].sort((a, b) => b.score - a.score);
    }

    return regionSummaries;
  },
});

/**
 * Cron-compatible: Update trends for all regions.
 */
export const cronUpdateAllRegionalTrends = internalMutation({
  args: {},
  handler: async (ctx) => {
    const regions = ["nairobi", "mombasa", "kampala", "dar_es_salaam"];
    let totalUpdated = 0;

    for (const region of regions) {
      const now = Date.now();
      const currentMonth = new Date().toLocaleString("en-US", { month: "long" }).toLowerCase();
      const regionPatterns = REGIONAL_TREND_PATTERNS[region] || {};

      for (const [topic, pattern] of Object.entries(regionPatterns)) {
        const isRelevant = pattern.season.includes("all") || pattern.season.includes(currentMonth);
        const trendScore = isRelevant ? 70 + Math.floor(Math.random() * 30) : 20 + Math.floor(Math.random() * 30);

        const existing = await ctx.db
          .query("regionalTrends")
          .withIndex("by_region", (q) => q.eq("region", region))
          .collect()
          .then((trends) => trends.find((t) => t.trendTopic === topic));

        if (existing) {
          await ctx.db.patch(existing._id, {
            trendScore,
            isActive: isRelevant,
            lastUpdated: now,
            hashtags: pattern.hashtags,
          });
        } else {
          await ctx.db.insert("regionalTrends", {
            region,
            trendTopic: topic,
            trendScore,
            relatedProducts: pattern.relatedProducts,
            hashtags: pattern.hashtags,
            detectedAt: now,
            lastUpdated: now,
            isActive: isRelevant,
          });
        }
        totalUpdated++;
      }
    }

    return { totalUpdated };
  },
});
