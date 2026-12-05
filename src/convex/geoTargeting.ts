import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { query, mutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

/**
 * Regional hashtag pools for African markets.
 * Each city/region has product-specific + local community hashtags.
 */
const REGIONAL_HASHTAGS: Record<string, {
  country: string;
  region: string;
  community: string[];
  productSpecific: Record<string, string[]>;
  viralLocal: string[];
  culture: string[];
}> = {
  nairobi: {
    country: "Kenya",
    region: "East Africa",
    community: ["#NairobiWellness", "#HealthyLivingNairobi", "#NairobiLife", "#NairobiCommunity", "#KenyanWellness"],
    productSpecific: {
      "joint health": ["#JointCareNairobi", "#MobilityNairobi", "#ActiveNairobi", "#NairobiJointHealth"],
      "immune support": ["#ImmunityBoostKenya", "#NairobiImmunity", "#StayHealthyKenya", "#KenyanHealth"],
      "energy & vitality": ["#NairobiEnergy", "#PowerUpNairobi", "#KenyanVitality", "#NairobiActive"],
      "beauty & skin": ["#NairobiGlow", "#KenyanBeauty", "#BeautyFromWithin", "#NairobiSkincare"],
      "weight management": ["#NairobiFit", "#KenyanFitness", "#HealthyWeightNairobi", "#FitNairobi"],
      "heart & brain": ["#NairobiBrainHealth", "#KenyanWellness", "#MentalClarityKE", "#HeartHealthKenya"],
      "stress & sleep": ["#NairobiCalm", "#StressFreeNairobi", "#BetterSleepKE", "#KenyanRelaxation"],
      "bone strength": ["#BoneStrengthKE", "#NairobiBones", "#StrongBonesKenya", "#ActiveAgingKE"],
      "digestive health": ["#GutHealthNairobi", "#DigestiveWellnessKE", "#HealthyGutKenya", "#NairobiDigest"],
      "eye health": ["#EyeHealthKE", "#NairobiVision", "#DigitalWellnessKE", "#VisionCareKenya"],
      "detox & cleanse": ["#DetoxNairobi", "#CleanLivingKE", "#LiverDetoxKenya", "#NairobiDetox"],
    },
    viralLocal: ["#Kenya", "#EastAfrica", "#Nairobi", "#KenyanLife", "#ProudlyKenyan", "#KenyaHealth", "#EastAfricanWellness"],
    culture: ["#Tujitenge", "#Sawa", "#KenyanCommunity", "#HealthIsWealthKE"],
  },
  mombasa: {
    country: "Kenya",
    region: "Coast",
    community: ["#MombasaWellness", "#CoastalHealth", "#MombasaLife", "#MombasaCommunity", "#CoastalWellness"],
    productSpecific: {
      "joint health": ["#JointCareMombasa", "#CoastalMobility", "#ActiveMombasa", "#MombasaJointHealth"],
      "immune support": ["#ImmunityMombasa", "#CoastalImmunity", "#StayHealthyMombasa", "#MombasaHealth"],
      "energy & vitality": ["#MombasaEnergy", "#CoastalVitality", "#PowerUpMombasa", "#MombasaActive"],
      "beauty & skin": ["#MombasaGlow", "#CoastalBeauty", "#MombasaSkincare", "#BeachGlowMombasa"],
      "weight management": ["#MombasaFit", "#CoastalFitness", "#FitMombasa", "#HealthyWeightMombasa"],
      "heart & brain": ["#MombasaBrainHealth", "#CoastalWellness", "#HeartHealthMombasa", "#MombasaMind"],
      "stress & sleep": ["#MombasaCalm", "#CoastalRelaxation", "#BetterSleepMombasa", "#MombasaPeace"],
      "bone strength": ["#BoneStrengthMombasa", "#CoastalBones", "#StrongBonesMombasa", "#MombasaBones"],
      "digestive health": ["#GutHealthMombasa", "#CoastalDigestion", "#HealthyGutMombasa", "#MombasaGut"],
      "eye health": ["#EyeHealthMombasa", "#CoastalVision", "#VisionCareMombasa", "#MombasaEyes"],
      "detox & cleanse": ["#DetoxMombasa", "#CoastalDetox", "#CleanLivingMombasa", "#MombasaDetox"],
    },
    viralLocal: ["#Mombasa", "#CoastOfKenya", "#MombasaLife", "#ProudlyMombasa", "#CoastalKenya", "#MombasaWellness"],
    culture: ["#HabariYaPwani", "#MombasaVibes", "#CoastalCommunity", "#PwaniHealth"],
  },
  kampala: {
    country: "Uganda",
    region: "East Africa",
    community: ["#KampalaWellness", "#UgandaHealth", "#KampalaLife", "#KampalaCommunity", "#UgandanWellness"],
    productSpecific: {
      "joint health": ["#JointCareKampala", "#BoneStrengthUG", "#ActiveKampala", "#KampalaJointHealth"],
      "immune support": ["#ImmunityUganda", "#KampalaImmunity", "#StayHealthyUG", "#UgandanHealth"],
      "energy & vitality": ["#KampalaEnergy", "#UgandanVitality", "#PowerUpKampala", "#KampalaActive"],
      "beauty & skin": ["#KampalaGlow", "#UgandanBeauty", "#KampalaSkincare", "#BeautyUG"],
      "weight management": ["#KampalaFit", "#UgandanFitness", "#FitKampala", "#HealthyWeightUG"],
      "heart & brain": ["#KampalaBrainHealth", "#UgandanWellness", "#HeartHealthUG", "#KampalaMind"],
      "stress & sleep": ["#KampalaCalm", "#UgandanRelaxation", "#BetterSleepUG", "#KampalaPeace"],
      "bone strength": ["#BoneStrengthUG", "#KampalaBones", "#StrongBonesUG", "#KampalaBones"],
      "digestive health": ["#GutHealthKampala", "#UgandanDigestion", "#HealthyGutUG", "#KampalaGut"],
      "eye health": ["#EyeHealthUG", "#KampalaVision", "#VisionCareUG", "#KampalaEyes"],
      "detox & cleanse": ["#DetoxKampala", "#UgandanDetox", "#CleanLivingUG", "#KampalaDetox"],
    },
    viralLocal: ["#Uganda", "#Kampala", "#UgandanLife", "#ProudlyUgandan", "#EastAfrica", "#UgandaHealth"],
    culture: ["#UgandaStiya", "#KampalaVibes", "#UgandanCommunity", "#HealthIsWealthUG"],
  },
  dar_es_salaam: {
    country: "Tanzania",
    region: "East Africa",
    community: ["#DarWellness", "#TanzaniaHealth", "#DarLife", "#DarCommunity", "#TanzanianWellness"],
    productSpecific: {
      "joint health": ["#JointCareDar", "#BoneStrengthTZ", "#ActiveDar", "#DarJointHealth"],
      "immune support": ["#ImmunityTanzania", "#DarImmunity", "#StayHealthyTZ", "#TanzanianHealth"],
      "energy & vitality": ["#DarEnergy", "#TanzanianVitality", "#PowerUpDar", "#DarActive"],
      "beauty & skin": ["#DarGlow", "#TanzanianBeauty", "#DarSkincare", "#BeautyTZ"],
      "weight management": ["#DarFit", "#TanzanianFitness", "#FitDar", "#HealthyWeightTZ"],
      "heart & brain": ["#DarBrainHealth", "#TanzanianWellness", "#HeartHealthTZ", "#DarMind"],
      "stress & sleep": ["#DarCalm", "#TanzanianRelaxation", "#BetterSleepTZ", "#DarPeace"],
      "bone strength": ["#BoneStrengthTZ", "#DarBones", "#StrongBonesTZ", "#DarBones"],
      "digestive health": ["#GutHealthDar", "#TanzanianDigestion", "#HealthyGutTZ", "#DarGut"],
      "eye health": ["#EyeHealthTZ", "#DarVision", "#VisionCareTZ", "#DarEyes"],
      "detox & cleanse": ["#DetoxDar", "#TanzanianDetox", "#CleanLivingTZ", "#DarDetox"],
    },
    viralLocal: ["#Tanzania", "#DarEsSalaam", "#TanzanianLife", "#ProudlyTanzanian", "#EastAfrica", "#TanzaniaHealth"],
    culture: ["#HabariYaDar", "#DarVibes", "#TanzanianCommunity", "#HealthIsWealthTZ"],
  },
  lagos: {
    country: "Nigeria",
    region: "West Africa",
    community: ["#LagosWellness", "#NigerianHealth", "#LagosLife", "#LagosCommunity", "#NigerianWellness"],
    productSpecific: {
      "joint health": ["#JointCareLagos", "#BoneStrengthNG", "#ActiveLagos", "#LagosJointHealth"],
      "immune support": ["#ImmunityNigeria", "#LagosImmunity", "#StayHealthyNG", "#NigerianHealth"],
      "energy & vitality": ["#LagosEnergy", "#NigerianVitality", "#PowerUpLagos", "#LagosActive"],
      "beauty & skin": ["#LagosGlow", "#NigerianBeauty", "#LagosSkincare", "#BeautyNG"],
      "weight management": ["#LagosFit", "#NigerianFitness", "#FitLagos", "#HealthyWeightNG"],
      "heart & brain": ["#LagosBrainHealth", "#NigerianWellness", "#HeartHealthNG", "#LagosMind"],
      "stress & sleep": ["#LagosCalm", "#NigerianRelaxation", "#BetterSleepNG", "#LagosPeace"],
      "bone strength": ["#BoneStrengthNG", "#LagosBones", "#StrongBonesNG", "#LagosBones"],
      "digestive health": ["#GutHealthLagos", "#NigerianDigestion", "#HealthyGutNG", "#LagosGut"],
      "eye health": ["#EyeHealthNG", "#LagosVision", "#VisionCareNG", "#LagosEyes"],
      "detox & cleanse": ["#DetoxLagos", "#NigerianDetox", "#CleanLivingNG", "#LagosDetox"],
    },
    viralLocal: ["#Nigeria", "#Lagos", "#NigerianLife", "#ProudlyNigerian", "#WestAfrica", "#NigeriaHealth"],
    culture: ["#NaijaVibes", "#LagosLife", "#NigerianCommunity", "#HealthIsWealthNG"],
  },
  accra: {
    country: "Ghana",
    region: "West Africa",
    community: ["#AccraWellness", "#GhanaHealth", "#AccraLife", "#AccraCommunity", "#GhanaianWellness"],
    productSpecific: {
      "joint health": ["#JointCareAccra", "#BoneStrengthGH", "#ActiveAccra", "#AccraJointHealth"],
      "immune support": ["#ImmunityGhana", "#AccraImmunity", "#StayHealthyGH", "#GhanaianHealth"],
      "energy & vitality": ["#AccraEnergy", "#GhanaianVitality", "#PowerUpAccra", "#AccraActive"],
      "beauty & skin": ["#AccraGlow", "#GhanaianBeauty", "#AccraSkincare", "#BeautyGH"],
      "weight management": ["#AccraFit", "#GhanaianFitness", "#FitAccra", "#HealthyWeightGH"],
      "heart & brain": ["#AccraBrainHealth", "#GhanaianWellness", "#HeartHealthGH", "#AccraMind"],
      "stress & sleep": ["#AccraCalm", "#GhanaianRelaxation", "#BetterSleepGH", "#AccraPeace"],
      "bone strength": ["#BoneStrengthGH", "#AccraBones", "#StrongBonesGH", "#AccraBones"],
      "digestive health": ["#GutHealthAccra", "#GhanaianDigestion", "#HealthyGutGH", "#AccraGut"],
      "eye health": ["#EyeHealthGH", "#AccraVision", "#VisionCareGH", "#AccraEyes"],
      "detox & cleanse": ["#DetoxAccra", "#GhanaianDetox", "#CleanLivingGH", "#AccraDetox"],
    },
    viralLocal: ["#Ghana", "#Accra", "#GhanaianLife", "#ProudlyGhanaian", "#WestAfrica", "#GhanaHealth"],
    culture: ["#GhanaMustGo", "#AccraVibes", "#GhanaianCommunity", "#HealthIsWealthGH"],
  },
};

/**
 * Detect location from a customer message.
 */
function detectLocation(message: string): { city: string; country: string; confidence: number } | null {
  const msg = message.toLowerCase();

  // Direct city mentions
  const cityPatterns: Array<{ pattern: RegExp; city: string; country: string }> = [
    { pattern: /\bnairobi\b/i, city: "nairobi", country: "Kenya" },
    { pattern: /\bmombasa\b/i, city: "mombasa", country: "Kenya" },
    { pattern: /\bkisumu\b/i, city: "kisumu", country: "Kenya" },
    { pattern: /\bnakuru\b/i, city: "nakuru", country: "Kenya" },
    { pattern: /\bkampala\b/i, city: "kampala", country: "Uganda" },
    { pattern: /\bjinja\b/i, city: "jinja", country: "Uganda" },
    { pattern: /\bdar es salaam\b|\bdar\b/i, city: "dar_es_salaam", country: "Tanzania" },
    { pattern: /\barusha\b/i, city: "arusha", country: "Tanzania" },
    { pattern: /\blagos\b/i, city: "lagos", country: "Nigeria" },
    { pattern: /\babuja\b/i, city: "abuja", country: "Nigeria" },
    { pattern: /\baccra\b/i, city: "accra", country: "Ghana" },
    { pattern: /\bkumasi\b/i, city: "kumasi", country: "Ghana" },
    { pattern: /\bcape town\b|\bcape town\b/i, city: "cape_town", country: "South Africa" },
    { pattern: /\bjohannesburg\b|\bjoburg\b/i, city: "johannesburg", country: "South Africa" },
    { pattern: /\bnairobi\b/i, city: "nairobi", country: "Kenya" },
  ];

  for (const { pattern, city, country } of cityPatterns) {
    if (pattern.test(msg)) {
      return { city, country, confidence: 0.95 };
    }
  }

  // Country-level mentions
  const countryPatterns: Array<{ pattern: RegExp; city: string; country: string }> = [
    { pattern: /\bkenya\b|\bke\b/i, city: "nairobi", country: "Kenya" },
    { pattern: /\buganda\b|\bug\b/i, city: "kampala", country: "Uganda" },
    { pattern: /\btanzania\b|\btz\b/i, city: "dar_es_salaam", country: "Tanzania" },
    { pattern: /\bnigeria\b|\bng\b/i, city: "lagos", country: "Nigeria" },
    { pattern: /\bghana\b|\bgh\b/i, city: "accra", country: "Ghana" },
    { pattern: /\bsouth africa\b|\bza\b/i, city: "cape_town", country: "South Africa" },
  ];

  for (const { pattern, city, country } of countryPatterns) {
    if (pattern.test(msg)) {
      return { city, country, confidence: 0.7 };
    }
  }

  // "I'm in [location]" or "based in [location]"
  const basedMatch = msg.match(/(?:i'm in|i live in|based in|from|located in)\s+([a-z\s]+)/i);
  if (basedMatch) {
    const location = basedMatch[1].trim();
    // Try to match against known cities
    for (const { pattern, city, country } of cityPatterns) {
      if (pattern.test(location)) {
        return { city, country, confidence: 0.85 };
      }
    }
  }

  return null;
}

/**
 * Get regional hashtags for a city and product category.
 */
export function getRegionalHashtags(
  city: string,
  category: string,
  count: number = 3,
): string[] {
  const region = REGIONAL_HASHTAGS[city];
  if (!region) return [];

  const categoryLower = category.toLowerCase();
  const productTags = region.productSpecific[categoryLower] || [];

  // Combine: product-specific + community + viral local + culture
  const allTags = [
    ...productTags.slice(0, count),
    ...region.community.slice(0, 1),
    ...region.viralLocal.slice(0, 1),
  ];

  return allTags.slice(0, count + 2);
}

/**
 * Detect and store location from a customer message.
 */
export const detectAndStoreLocation = mutation({
  args: {
    leadId: v.id("leads"),
    message: v.string(),
    source: v.union(
      v.literal("comment"),
      v.literal("whatsapp"),
      v.literal("profile"),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const detection = detectLocation(args.message);
    if (!detection) return { detected: false };

    // Check if geo profile already exists for this lead
    const existing = await ctx.db
      .query("geoProfiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
      .then((profiles) => profiles.find((p) => p.leadId === args.leadId));

    if (existing) {
      // Update confidence if higher
      if (detection.confidence > existing.confidence) {
        await ctx.db.patch(existing._id, {
          city: detection.city,
          country: detection.country,
          confidence: detection.confidence,
          detectedFrom: args.source,
        });
      }
      return { detected: true, city: detection.city, country: detection.country };
    }

    // Create new geo profile
    const region = REGIONAL_HASHTAGS[detection.city];
    await ctx.db.insert("geoProfiles", {
      userId,
      leadId: args.leadId,
      city: detection.city,
      region: region?.region || detection.country,
      country: detection.country,
      detectedFrom: args.source,
      confidence: detection.confidence,
      postCount: 0,
      totalClicks: 0,
      totalEngagement: 0,
      lastActiveAt: Date.now(),
      createdAt: Date.now(),
    });

    // Also update the lead's location field
    await ctx.db.patch(args.leadId, {
      location: `${detection.city.replace(/_/g, " ")}, ${detection.country}`,
    });

    return { detected: true, city: detection.city, country: detection.country };
  },
});

/**
 * Get regional hashtag recommendations for a product category.
 */
export const getRegionalRecommendations = query({
  args: {
    category: v.string(),
    city: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    // If no city specified, get the most common city from geo profiles
    let targetCity = args.city;
    if (!targetCity) {
      const profiles = await ctx.db
        .query("geoProfiles")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();

      if (profiles.length === 0) return null;

      // Find most common city
      const cityCounts = new Map<string, number>();
      for (const p of profiles) {
        cityCounts.set(p.city, (cityCounts.get(p.city) || 0) + 1);
      }
      targetCity = Array.from(cityCounts.entries())
        .sort((a, b) => b[1] - a[1])[0][0];
    }

    const region = REGIONAL_HASHTAGS[targetCity!];
    if (!region) return null;

    const categoryLower = args.category.toLowerCase();
    const productTags = region.productSpecific[categoryLower] || [];

    return {
      city: targetCity,
      country: region.country,
      region: region.region,
      productHashtags: productTags,
      communityHashtags: region.community,
      viralLocalHashtags: region.viralLocal,
      cultureHashtags: region.culture,
      allRegionalHashtags: [
        ...productTags,
        ...region.community.slice(0, 2),
        ...region.viralLocal.slice(0, 2),
      ],
    };
  },
});

/**
 * Get geo-targeting stats for a distributor.
 */
export const getGeoStats = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const profiles = await ctx.db
      .query("geoProfiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    if (profiles.length === 0) {
      return {
        totalProfiles: 0,
        cityBreakdown: [],
        countryBreakdown: [],
        topCities: [],
      };
    }

    // City breakdown
    const cityMap = new Map<string, { count: number; clicks: number; engagement: number }>();
    const countryMap = new Map<string, { count: number; clicks: number }>();

    for (const p of profiles) {
      const cityData = cityMap.get(p.city) || { count: 0, clicks: 0, engagement: 0 };
      cityData.count++;
      cityData.clicks += p.totalClicks;
      cityData.engagement += p.totalEngagement;
      cityMap.set(p.city, cityData);

      const countryData = countryMap.get(p.country) || { count: 0, clicks: 0 };
      countryData.count++;
      countryData.clicks += p.totalClicks;
      countryMap.set(p.country, countryData);
    }

    const cityBreakdown = Array.from(cityMap.entries())
      .map(([city, data]) => ({ city, ...data }))
      .sort((a, b) => b.count - a.count);

    const countryBreakdown = Array.from(countryMap.entries())
      .map(([country, data]) => ({ country, ...data }))
      .sort((a, b) => b.count - a.count);

    return {
      totalProfiles: profiles.length,
      cityBreakdown,
      countryBreakdown,
      topCities: cityBreakdown.slice(0, 5),
    };
  },
});

/**
 * Cron-compatible: Update geo-profile engagement stats from posts.
 */
export const cronUpdateGeoEngagement = internalMutation({
  args: {},
  handler: async (ctx) => {
    const allProfiles = await ctx.db.query("geoProfiles").collect();
    const allLeads = await ctx.db.query("leads").collect();
    // SCALE: nothing to compute without leads — skip the posts read entirely.
    if (allLeads.length === 0) return { updated: 0, totalProfiles: allProfiles.length };
    const allPosts = await ctx.db.query("posts").collect();
    // SCALE: O(1) post lookups — the old per-lead array .find() made this
    // O(profiles × leads × posts) on every daily run.
    const postsById = new Map(allPosts.map((p) => [p._id, p]));

    let updated = 0;

    for (const profile of allProfiles) {
      if (!profile.leadId) continue;

      // Find leads with this location
      const matchingLeads = allLeads.filter(
        (l) => l.location && l.location.toLowerCase().includes(profile.city.replace(/_/g, " ")),
      );

      // Calculate engagement from matching leads' posts
      let totalClicks = 0;
      let totalEngagement = 0;
      let postCount = 0;

      for (const lead of matchingLeads) {
        if (lead.postId) {
          const post = postsById.get(lead.postId);
          if (post) {
            totalClicks += post.whatsappClicks;
            totalEngagement += post.engagement;
            postCount++;
          }
        }
      }

      if (totalClicks > 0 || totalEngagement > 0) {
        await ctx.db.patch(profile._id, {
          totalClicks,
          totalEngagement,
          postCount,
          lastActiveAt: Date.now(),
        });
        updated++;
      }
    }

    return { updated, totalProfiles: allProfiles.length };
  },
});

/**
 * Get available regions for geo-targeting.
 */
export const getAvailableRegions = query({
  args: {},
  handler: async () => {
    return Object.entries(REGIONAL_HASHTAGS).map(([city, data]) => ({
      city,
      country: data.country,
      region: data.region,
      hashtagCount: data.community.length + data.viralLocal.length + data.culture.length,
    }));
  },
});
