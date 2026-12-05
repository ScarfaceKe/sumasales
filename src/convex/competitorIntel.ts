import { v } from "convex/values";
import { internalAction, mutation, query } from "./_generated/server";
import { api as _api, internal as _internal } from "./_generated/api";
const api = _api as any;
const internal = _internal as any;

/**
 * Competitor / Market Intelligence
 * - Behind-the-scenes AI analysis of competitor landscape
 * - Trending health topics per region
 * - Untapped content angles competitors aren't using
 * - Reports delivered to Admin panel
 */

interface Competitor {
  name: string;
  platform: string;
  strengths: string[];
  contentStyle: string;
  postingFrequency: string;
  topHashtags: string[];
}

const COMPETITOR_PROFILES: Record<string, Competitor[]> = {
  kenya: [
    { name: "Herbalife Kenya", platform: "facebook", strengths: ["brand recognition", "MLM network"], contentStyle: "before/after testimonials", postingFrequency: "3-5x daily", topHashtags: ["#Herbalife", "#WeightLoss", "#HealthyLiving"] },
    { name: "Health Products Kenya", platform: "instagram", strengths: ["visual content", "influencer partnerships"], contentStyle: "lifestyle photography", postingFrequency: "2-3x daily", topHashtags: ["#KenyaHealth", "#Wellness", "#NaturalSupplements"] },
    { name: "Amway Kenya", platform: "facebook", strengths: ["established trust", "wide distribution"], contentStyle: "educational posts", postingFrequency: "daily", topHashtags: ["#Nutrilite", "#Amway", "#HealthKenya"] },
    { name: "Forever Living Kenya", platform: "instagram", strengths: ["aloe vera brand", "luxury positioning"], contentStyle: "product showcases", postingFrequency: "2-4x daily", topHashtags: ["#ForeverLiving", "#AloeVera", "#HealthyKenya"] },
  ],
  uganda: [
    { name: "Herbalife Uganda", platform: "facebook", strengths: ["MLM network", "community events"], contentStyle: "success stories", postingFrequency: "daily", topHashtags: ["#HerbalifeUG", "#HealthUganda", "#Wellness"] },
    { name: "Nature's Way Uganda", platform: "instagram", strengths: ["natural positioning", "local ingredients"], contentStyle: "educational content", postingFrequency: "2x daily", topHashtags: ["#NaturalHealth", "#UgandaWellness"] },
  ],
  tanzania: [
    { name: "Herbalife Tanzania", platform: "facebook", strengths: ["brand awareness", "distribution"], contentStyle: "testimonial-driven", postingFrequency: "daily", topHashtags: ["#HerbalifeTZ", "#HealthTanzania", "#DarWellness"] },
    { name: "NutriRich Tanzania", platform: "instagram", strengths: ["affordable pricing", "local presence"], contentStyle: "product education", postingFrequency: "1-2x daily", topHashtags: ["#TZHealth", "#Nutrition"] },
  ],
};

export const generateCompetitorReport = internalAction({
  args: {
    region: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const region = args.region || "kenya";
    const competitors = COMPETITOR_PROFILES[region] || COMPETITOR_PROFILES.kenya;

    const prompt = `You are a market intelligence analyst for BF Suma health supplements in East Africa (${region}).

Analyze the competitive landscape and provide insights:

Competitors in ${region}:
${competitors.map((c) => `- ${c.name} (${c.platform}): ${c.strengths.join(", ")}. Style: ${c.contentStyle}. Frequency: ${c.postingFrequency}.`).join("\n")}

Generate a market intelligence report with:

1. Trending health topics in ${region} this month (5 topics with scores 0-100)
2. Untapped content angles that competitors AREN'T using (5 angles)
3. Strategic recommendations for BF Suma distributors (5 recommendations)
4. A summary paragraph

Return in this exact JSON format (no markdown):
{
  "trendingTopics": [{"topic": "...", "score": 85, "contentAngles": ["..."], "suggestedProducts": ["..."]}],
  "untappedAngles": ["..."],
  "recommendations": ["..."],
  "summary": "..."
}`;

    // Owner-level market intelligence: belongs to no single distributor.
    const result: any = await ctx.runAction(internal.ai._generateContentForOwner, {
      prompt,
      maxTokens: 1500,
    });

    let parsed;
    try {
      const text = result.content.replace(/```json\n?/g, "").replace(/```\n?/g, "").trim();
      parsed = JSON.parse(text);
    } catch {
      parsed = {
        trendingTopics: [{ topic: "Immunity Boosting", score: 85, contentAngles: ["Educational reels", "Customer stories"], suggestedProducts: ["Quad-Reishi", "NMN DUO RELEASE"] }],
        untappedAngles: ["Day-in-the-life distributor content", "Behind-the-scenes product sourcing", "Local language health tips"],
        recommendations: ["Post more Swahili content", "Focus on immunity during rainy season", "Use video content for engagement"],
        summary: `The ${region} market shows growing interest in immunity and energy supplements. BF Suma distributors should focus on educational content in local languages.`,
      };
    }

    // Store the report
    await ctx.runMutation(api.competitorIntel.storeReport, {
      region,
      competitors: competitors.map((c) => ({
        name: c.name,
        platform: c.platform,
        strengths: c.strengths,
        contentStyle: c.contentStyle,
        postingFrequency: c.postingFrequency,
        topHashtags: c.topHashtags,
      })),
      trendingTopics: (parsed.trendingTopics || []).map((t: any) => ({ ...t, region: t.region || region })),
      untappedAngles: parsed.untappedAngles || [],
      recommendations: parsed.recommendations || [],
      summary: parsed.summary || "",
    });

    return {
      region,
      competitors: competitors.length,
      trendingTopics: parsed.trendingTopics?.length || 0,
      untappedAngles: parsed.untappedAngles?.length || 0,
      recommendations: parsed.recommendations?.length || 0,
    };
  },
});

export const storeReport = mutation({
  args: {
    region: v.string(),
    competitors: v.array(v.object({
      name: v.string(),
      platform: v.string(),
      strengths: v.array(v.string()),
      contentStyle: v.string(),
      postingFrequency: v.string(),
      topHashtags: v.array(v.string()),
    })),
    trendingTopics: v.array(v.object({
      topic: v.string(),
      region: v.string(),
      score: v.number(),
      contentAngles: v.array(v.string()),
      suggestedProducts: v.array(v.string()),
    })),
    untappedAngles: v.array(v.string()),
    recommendations: v.array(v.string()),
    summary: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("competitorReports", {
      region: args.region,
      generatedAt: Date.now(),
      competitors: args.competitors,
      trendingTopics: args.trendingTopics,
      untappedAngles: args.untappedAngles,
      recommendations: args.recommendations,
      summary: args.summary,
    });
  },
});

export const getLatestReport = query({
  args: { region: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const region = args.region || "kenya";
    const reports = await ctx.db
      .query("competitorReports")
      .withIndex("by_region", (q) => q.eq("region", region))
      .order("desc")
      .take(1);
    return reports[0] || null;
  },
});

export const getAllReports = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("competitorReports")
      .withIndex("by_generated", (q) => q.gte("generatedAt", 0))
      .order("desc")
      .take(20);
  },
});

/**
 * Cron: Generate competitor reports for all 3 regions.
 * Runs weekly on Sundays at 3:00 AM UTC.
 */
export const cronGenerateCompetitorReports = internalAction({
  args: {},
  handler: async (ctx) => {
    const regions = ["kenya", "uganda", "tanzania"];
    let generated = 0;

    for (const region of regions) {
      try {
        await ctx.runAction(internal.competitorIntel.generateCompetitorReport, { region });
        generated++;
      } catch { /* skip failed region */ }
    }

    return { regionsScanned: regions.length, reportsGenerated: generated };
  },
});
