/* eslint-disable @typescript-eslint/no-explicit-any */
import { v } from "convex/values";
import { action, mutation, query, internalQuery } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { withBrandHashtagsLast } from "./brand";
import { pickAdHashtags, PLATFORM_HASHTAG_LIMITS, type AdPlatform } from "./adHashtags";
import { requireUser, requireOwned } from "./ownership";
import { internal } from "./_generated/api";
import { whatsappLinkFrom } from "./postCopyPolicy";

/**
 * Smart Ad Manager — allows distributors to create ad campaigns
 * with AI-generated creatives and targeting.
 *
 * Campaign Types: launch, testimonial, health_awareness
 * Platforms: facebook, instagram, tiktok
 */

/**
 * Ad templates library — pre-defined campaign structures.
 */
const AD_TEMPLATES = {
  launch: {
    name: "Launch Campaign",
    description: "Introduce a new product to your audience",
    captionStyle: "Exciting, discovery-focused, benefit-driven",
    imageStyle: "Product-focused, clean background, lifestyle context",
    urgencyStyles: ["limited_stock", "time_sensitive"],
    hashtagMix: "product-specific + viral boosters + launch hashtags",
  },
  testimonial: {
    name: "Testimonial Campaign",
    description: "Build trust with customer success stories",
    captionStyle: "Story-driven, emotional, social proof",
    imageStyle: "Before/after feel, happy customers, real results",
    urgencyStyles: ["social_proof", "limited_stock"],
    hashtagMix: "product-specific + testimonial + trust hashtags",
  },
  health_awareness: {
    name: "Health Awareness Campaign",
    description: "Educate audience about health topics",
    captionStyle: "Informative, helpful, educational with product tie-in",
    imageStyle: "Health tips, infographics, wellness lifestyle",
    urgencyStyles: ["seasonal", "time_sensitive"],
    hashtagMix: "health topic + educational + wellness hashtags",
  },
};

/**
 * Platform-specific creative guidelines.
 */
const PLATFORM_GUIDELINES = {
  facebook: {
    captionLength: "100-150 words",
    style: "Conversational, informative, use emojis sparingly, include clear CTA",
    imageType: "Lifestyle photos, product shots, testimonial graphics",
    hashtagCount: "6-8",
    features: ["Longer captions", "Testimonial focus", "Lifestyle visuals", "Community engagement"],
  },
  instagram: {
    captionLength: "80-120 words",
    style: "Visually descriptive, engaging, use relevant emojis, punchy",
    imageType: "High-quality product photos, Stories-ready, Reels suggestions",
    hashtagCount: "8-12",
    features: ["Visual-first", "Hashtag-heavy", "Stories integration", "Reels content"],
  },
  tiktok: {
    captionLength: "50-80 words",
    style: "Short, catchy, trend-aware, energetic, hashtags as narrative",
    imageType: "Short video scripts, trending sounds, quick highlights",
    hashtagCount: "6-8",
    features: ["Short captions", "Trending sounds", "Quick highlights", "Challenge format"],
  },
};

/**
 * City → ISO country code for Facebook geo targeting. The Marketing API
 * rejects city NAMES in geo_locations.cities (it wants numeric geo keys),
 * so every ad creation silently fell back to the manual path. Targeting the
 * country the city sits in is accepted reliably; the campaign name still
 * carries the city for the distributor's reference.
 */
const COUNTRY_BY_CITY: Record<string, string> = {
  nairobi: "KE",
  mombasa: "KE",
  kampala: "UG",
  "dar es salaam": "TZ",
  lagos: "NG",
  accra: "GH",
};

/**
 * GEOCODE the distributor's chosen place to lat/lng (OpenStreetMap
 * Nominatim — free, no API key, fine at this app's volume). Hyper-local ad
 * targeting needs real coordinates: "Kitengela, Kajiado" must reach
 * Kitengela shoppers, never someone in Kisumu. Returns null on any failure —
 * callers then fall back to country-level targeting (never lie, never block).
 */
const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";

async function geocodeLocation(
  place: string,
): Promise<{ lat: number; lon: number; name: string; countryCode: string } | null> {
  if (!place.trim()) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8_000);
    let res: Response;
    try {
      res = await fetch(
        `${NOMINATIM_URL}?q=${encodeURIComponent(place.trim())}&format=json&limit=1&addressdetails=1`,
        {
          headers: {
            "User-Agent": "Sumasales-AI-Assistant/1.0 (ad geo targeting)",
            "Accept-Language": "en",
          },
          signal: controller.signal,
        },
      );
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) return null;
    const hits: any[] = await res.json();
    const hit = hits[0];
    const lat = parseFloat(hit?.lat);
    const lon = parseFloat(hit?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    return {
      lat,
      lon,
      name: typeof hit.display_name === "string" ? hit.display_name.split(",").slice(0, 3).join(", ") : place,
      countryCode: typeof hit.address?.country_code === "string" ? hit.address.country_code.toUpperCase() : "",
    };
  } catch {
    return null;
  }
}

/**
 * Create a new ad campaign with AI-generated creatives.
 */
export const createCampaign = mutation({
  args: {
    productName: v.string(),
    productId: v.optional(v.id("products")),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    campaignType: v.union(
      v.literal("launch"),
      v.literal("testimonial"),
      v.literal("health_awareness"),
    ),
    budget: v.number(),
    currency: v.string(),
    targetRegion: v.string(),
    targetInterest: v.string(),
    targetIntent: v.string(),
    captions: v.array(v.string()),
    hashtags: v.array(v.string()),
    imageSuggestions: v.array(v.string()),
    urgencyStyle: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const template = AD_TEMPLATES[args.campaignType];
    const platformGuide = PLATFORM_GUIDELINES[args.platform];

    const id = await ctx.db.insert("adCampaigns", {
      userId,
      productName: args.productName,
      productId: args.productId,
      platform: args.platform,
      campaignType: args.campaignType,
      budget: args.budget,
      currency: args.currency,
      status: "ready",
      targetRegion: args.targetRegion,
      targetInterest: args.targetInterest,
      targetIntent: args.targetIntent,
      captions: args.captions,
      // Owner's rule: campaign hashtag sets carry the brand signature too —
      // capped at THIS platform's hard limit (Instagram 5), not a generic 12.
      hashtags: withBrandHashtagsLast(args.hashtags, PLATFORM_HASHTAG_LIMITS[args.platform]),
      imageSuggestions: args.imageSuggestions,
      urgencyStyle: args.urgencyStyle,
      whatsappClicks: 0,
      leadsGenerated: 0,
      conversions: 0,
      createdAt: Date.now(),
    });

    return {
      campaignId: id,
      template: template.name,
      platformGuide: platformGuide.features,
    };
  },
});

/**
 * Create ad directly on the platform using their API.
 * Looks up the user's stored OAuth access token and creates the campaign + ad
 * programmatically. Returns a redirect URL to the pre-filled ad on the platform.
 */
/**
 * Ownership check for actions, which have no `ctx.db`. Returns null for "not
 * yours" and "does not exist" alike — the same answer, on purpose.
 */
export const _campaignOwnedBy = internalQuery({
  args: { campaignId: v.id("adCampaigns"), userId: v.id("users") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.campaignId);
    if (!row || row.userId !== args.userId) return null;
    return { ok: true };
  },
});

export const createAdOnPlatform = action({
  args: {
    productName: v.string(),
    productId: v.optional(v.id("products")),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    caption: v.string(),
    hashtags: v.array(v.string()),
    budget: v.number(),
    currency: v.string(),
    location: v.string(),
    // Hyper-local targeting (owner's rule): "use my location" reads the
    // location the distributor saved at registration — resolved SERVER-side
    // from their profile row, so it can't be spoofed. radiusKm is the reach
    // around the exact spot (Meta supports true radius targeting).
    useProfileLocation: v.optional(v.boolean()),
    radiusKm: v.optional(v.number()),
    campaignId: v.optional(v.id("adCampaigns")),
  },
  handler: async (ctx, args): Promise<{
    success: boolean; redirectUrl: string; message: string; campaignId?: string; adSetId?: string; adId?: string; needsConnection?: boolean; fallback?: boolean
  }> => {
    // Creating an ad spends real money on a real platform. The campaign it
    // hangs off, if any, must belong to the caller.
    const userId = await requireUser(ctx);
    if (args.campaignId) {
      const owned = await ctx.runQuery(internal.adManager._campaignOwnedBy, {
        campaignId: args.campaignId,
        userId,
      });
      if (!owned) throw new Error("Campaign not found");
    }
    const user = await ctx.runQuery(internal.users.getById, { userId });
    // THE AD'S CLICK TARGET — same normaliser as posts/DMs, so "+254 0722…"
    // cannot become a 13-digit number wa.me accepts and then fails to find.
    const whatsappBase = whatsappLinkFrom((user as { whatsappNumber?: string } | null)?.whatsappNumber);
    const whatsappLink = whatsappBase
      ? `${whatsappBase}?text=${encodeURIComponent(
          `Hi! I'm interested in ${args.productName}. Please share the price and how to get it.`,
        )}`
      : "";

    // WHERE the ad shows: hyper-local by default. "Use my location" pulls
    // the registered location (profiles.city + country) from the caller's
    // own profile row; a typed place is used as-is. Both are geocoded to
    // lat/lng so the ad runs in a small radius around the real spot —
    // Kitengela shoppers, never Kisumu.
    let locationText = args.location.trim();
    if (args.useProfileLocation) {
      const profile = await ctx.runQuery(internal.profiles.getInternal, { userId });
      const profileLocation = [profile?.city, profile?.country].filter(Boolean).join(", ");
      if (profileLocation) locationText = profileLocation;
    }
    const radiusKm = Math.min(50, Math.max(1, Math.round(args.radiusKm ?? 10)));
    const geo = await geocodeLocation(locationText);
    const locatedArgs = { ...args, location: locationText, radiusKm, geo };

    // HASHTAG ENGINE (server truth): fresh daily tags + guaranteed Swahili
    // mix, always within the chosen platform's hard limit. The UI's display
    // set is advisory — the platform API receives this canonical set.
    const finalHashtags = pickAdHashtags(args.productName, args.platform as AdPlatform);
    const normalizedArgs = { ...locatedArgs, hashtags: finalHashtags, whatsappLink };

    // Look up the user's connected account for this platform using string path to avoid circular import
    const connectedAccount = await ctx.runQuery("socialConnections:getConnectedAccountByPlatform" as any, {
      platform: args.platform,
    });

    if (!connectedAccount) {
      // UNION OF BOTH LANES — the same truth getConnectionStatus shows.
      // Distributors connect through ZERNIO (direct Meta OAuth is
      // intentionally unconfigured), so the legacy token table is empty for
      // every real user. Claiming "No <platform> account connected" there
      // called a connected distributor disconnected. The Zernio lane carries
      // no OAuth token, so we can't build the ad through the API — but the
      // account IS connected: hand over the finished ad content and open
      // their Ads Manager (the "pay there" flow the button promises).
      const zernioConnected = await ctx.runQuery(
        internal.socialConnections.zernioPlatformConnected,
        { userId, platform: args.platform },
      );
      if (zernioConnected) {
        return {
          success: false,
          redirectUrl: args.platform === "tiktok"
            ? "https://ads.tiktok.com/atm"
            : "https://business.facebook.com/adsmanager/",
          message: `Your ${args.platform} account is connected. Opening ${args.platform} Ads Manager with your ad ready to paste — you review it and publish (and pay) there.`,
          fallback: true,
        };
      }

      return {
        success: false,
        redirectUrl: args.platform === "tiktok"
          ? "https://ads.tiktok.com/atm"
          : "https://business.facebook.com/adsmanager/",
        message: `No ${args.platform} account connected. Please connect your ${args.platform} account first, then try again.`,
        needsConnection: true,
      };
    }

    if (args.platform === "facebook" || args.platform === "instagram") {
      return await createFacebookAd(
        normalizedArgs,
        connectedAccount.accessToken,
        connectedAccount.pageId || undefined,
        connectedAccount.pageAccessToken || undefined,
      );
    }
    if (args.platform === "tiktok") {
      // TikTok ads REQUIRE a video or image on every ad — pull the product's
      // own creative (video first, then ad images / official photo) as the
      // upload source. Only http(s) URLs qualify: TikTok's server fetches
      // the file itself (UPLOAD_BY_URL), so data/blob/relative paths can't.
      const product = await ctx.runQuery(internal.adManager.getProductForAd, {
        productName: args.productName,
        productId: args.productId,
      });
      const firstUrl = (list?: string[]) => list?.find((u) => /^https?:\/\//.test(u));
      const mediaUrl =
        firstUrl(product?.videoAdUrls) ??
        firstUrl(product?.adImageUrls) ??
        (product?.officialPhotoUrl && /^https?:\/\//.test(product.officialPhotoUrl)
          ? product.officialPhotoUrl
          : undefined) ??
        (product?.imageUrl && /^https?:\/\//.test(product.imageUrl)
          ? product.imageUrl
          : undefined);
      return await createTikTokAd(
        { ...normalizedArgs, mediaUrl, isVideo: Boolean(firstUrl(product?.videoAdUrls)) },
        connectedAccount.accessToken,
        connectedAccount.openId || undefined,
      );
    }

    throw new Error("Unsupported platform");
  },
});

/**
 * Internal product read for platform actions ("use node"-style actions can't
 * touch ctx.db). Returns the media fields the TikTok lane needs plus null for
 * both "not yours" and "no such product" — the same answer, on purpose.
 */
export const getProductForAd = internalQuery({
  args: { productName: v.string(), productId: v.optional(v.id("products")) },
  handler: async (ctx, args) => {
    // productId (from the catalog picker) is the precise path; the name is
    // the fallback so hand-typed product names still resolve.
    if (args.productId) {
      const byId = await ctx.db.get(args.productId);
      if (byId) {
        return {
          videoAdUrls: byId.videoAdUrls,
          adImageUrls: byId.adImageUrls,
          officialPhotoUrl: byId.officialPhotoUrl,
          imageUrl: byId.imageUrl,
        };
      }
    }
    const product = await ctx.db
      .query("products")
      .filter((q) => q.eq(q.field("name"), args.productName))
      .first();
    if (!product) return null;
    return {
      videoAdUrls: product.videoAdUrls,
      adImageUrls: product.adImageUrls,
      officialPhotoUrl: product.officialPhotoUrl,
      imageUrl: product.imageUrl,
    };
  },
});

/**
 * Create a Facebook/Instagram ad using the Marketing API.
 * Creates campaign → ad set → ad, then returns the edit URL.
 */
async function createFacebookAd(
  args: { productName: string; caption: string; hashtags: string[]; budget: number; currency: string; location: string; platform: string; whatsappLink: string; radiusKm?: number; geo?: { lat: number; lon: number; name: string; countryCode: string } | null },
  accessToken: string,
  pageId?: string,
  pageAccessToken?: string,
) {
  // Meta rejects ad creatives without a Page — a profile-only connection
  // could never produce an ad. Fail fast with an honest, actionable message
  // instead of a dead "could not create ad" fallback.
  if (!pageId) {
    return {
      success: false,
      redirectUrl: "https://business.facebook.com/adsmanager/",
      needsConnection: true,
      message:
        "Your Facebook is connected without a Page. Ads must run from a Page — reconnect your Facebook account and pick your Page, then boost again.",
    };
  }

  try {
    // Meta enforces a minimum daily budget (≈ KES 130 for impressions). A
    // naive budget/7 for small budgets lands BELOW that floor and the ad set
    // creation is rejected — clamp to the platform minimum.
    const dailyBudget = Math.max(130, Math.ceil(args.budget / 7));
    const pageToken = pageAccessToken || accessToken;
    // Country fallback for the rare geocode failure (hyper-local is the
    // default; see targeting below).
    const fallbackCountry =
      COUNTRY_BY_CITY[args.location.toLowerCase()] ?? args.geo?.countryCode ?? "KE";
    // Step 1: Create Campaign
    const campaignResponse = await fetch(
      `https://graph.facebook.com/v18.0/me/campaigns`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `Sumasales: ${args.productName} - ${args.location}`,
          objective: "OUTCOME_TRAFFIC",
          status: "PAUSED",
          special_ad_categories: [],
          access_token: pageToken,
        }),
      },
    );
    const campaign = await campaignResponse.json();

    if (!campaign.id) {
      throw new Error(campaign.error?.message || "Failed to create Facebook campaign");
    }

    // Step 2: Create Ad Set (targeting + budget) — dailyBudget (clamped
    // above) × 100 because the API counts cents (KES 500 → 50000).
    const adSetResponse = await fetch(
      `https://graph.facebook.com/v18.0/me/adsets`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `${args.productName} - ${args.location} Ad Set`,
          campaign_id: campaign.id,
          daily_budget: dailyBudget * 100,
          billing_event: "IMPRESSIONS",
          optimization_goal: "LINK_CLICKS",
          bid_strategy: "LOWEST_COST_WITHOUT_CAP",
          targeting: {
            // Hyper-local (owner's rule): a small radius around the exact
            // geocoded spot — Kitengela at 10 km never reaches Kisumu. Only
            // when geocoding fails does it fall back to country-wide.
            ...(args.geo
              ? {
                  geo_locations: {
                    custom_locations: [
                      {
                        latitude: args.geo.lat,
                        longitude: args.geo.lon,
                        radius: args.radiusKm ?? 10,
                        distance_unit: "kilometer",
                        name: args.geo.name.slice(0, 60),
                      },
                    ],
                  },
                }
              : {
                  geo_locations: {
                    countries: [fallbackCountry],
                  },
                }),
            publisher_platforms: args.platform === "instagram"
              ? ["instagram"]
              : ["facebook"],
          },
          status: "PAUSED",
          access_token: pageToken,
        }),
      },
    );
    const adSet = await adSetResponse.json();

    if (!adSet.id) {
      throw new Error(adSet.error?.message || "Failed to create Facebook ad set");
    }

    // Step 3: Create Ad Creative
    const hashtagText = args.hashtags.join(" ");
    const fullCaption = `${args.caption}\n\n${hashtagText}`;

    const creativePayload: any = {
      name: `${args.productName} Creative`,
      object_story_spec: {
        page_id: pageId,
        link_data: {
          message: fullCaption,
          link: args.whatsappLink,
          name: `${args.productName} - BF Suma`,
          description: args.caption.substring(0, 120),
        },
      },
      access_token: pageToken,
    };

    const creativeResponse = await fetch(
      `https://graph.facebook.com/v18.0/me/adcreatives`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(creativePayload),
      },
    );
    const creative = await creativeResponse.json();

    if (!creative.id) {
      throw new Error(creative.error?.message || "Failed to create Facebook creative");
    }

    // Step 4: Create Ad
    const adResponse = await fetch(
      `https://graph.facebook.com/v18.0/me/ads`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `${args.productName} Ad`,
          adset_id: adSet.id,
          creative: { creative_id: creative.id },
          status: "PAUSED",
          access_token: pageToken,
        }),
      },
    );
    const ad = await adResponse.json();

    if (!ad.id) {
      throw new Error(ad.error?.message || "Failed to create Facebook ad");
    }

    // Return the Ads Manager URL with the campaign pre-selected
    return {
      success: true,
      redirectUrl: `https://business.facebook.com/adsmanager/manage/campaigns?selected_campaign_ids=${campaign.id}`,
      campaignId: campaign.id,
      adSetId: adSet.id,
      adId: ad.id,
      message: `Ad created on Facebook! Your campaign "${args.productName}" is ready — just review and click Publish.`,
    };
  } catch (error: any) {
    return {
      success: false,
      redirectUrl: "https://business.facebook.com/adsmanager/",
      message: `Could not create ad automatically: ${error.message}. Opening Ads Manager for you.`,
      fallback: true,
    };
  }
}

/**
 * One-tap TikTok ad. Builds the FULL campaign on the user's own Ads Manager
 * account — campaign, ad group (budget + country targeting), and a paused ad
 * carrying the pre-written caption + hashtags on a real video/image creative —
 * then hands back a deep link into THEIR Ads Manager. Money never passes
 * through Sumasales: the distributor pays TikTok directly when they publish.
 *
 * TikTok's API requires a video or image on every ad, so the product's own
 * media (videoAdUrls first, then ad images / official photo) is transferred
 * into the ad account's library via UPLOAD_BY_URL — mirroring the Meta reel
 * file_url pattern.
 */
async function createTikTokAd(
  args: { productName: string; caption: string; hashtags: string[]; budget: number; currency: string; location: string; whatsappLink: string; mediaUrl?: string; isVideo: boolean; radiusKm?: number; geo?: { lat: number; lon: number; name: string; countryCode: string } | null },
  accessToken: string,
  openId?: string,
) {
  // TikTok's API requires an ADVERTISER account id — the OAuth openId is the
  // person, not the ad account. Calling with an empty advertiser_id is a
  // guaranteed rejection, so before this guard every TikTok boost silently
  // fell back to the manual path. Fail honestly instead: the distributor
  // links their TikTok Ads Manager once, then the one-tap flow works.
  if (!openId) {
    return {
      success: false,
      redirectUrl: "https://ads.tiktok.com/atm",
      needsConnection: true,
      message:
        "TikTok needs an Ads Manager (advertiser) account linked. Connect TikTok with your Ads Manager in profile setup, then boost again — your ad text is ready either way.",
    };
  }

  const ttHeaders = {
    "Content-Type": "application/json",
    "Access-Token": accessToken,
  } as const;

  try {
    // TikTok enforces a minimum daily budget in account currency; a naive
    // budget/7 on small budgets lands below it and is rejected.
    const dailyBudget = Math.max(300, Math.round(args.budget / 7));

    // TikTok requires a video or image on EVERY ad — fail BEFORE creating
    // anything if the product has no usable media, instead of leaving an
    // orphan campaign shell behind on the distributor's account.
    if (!args.mediaUrl) {
      throw new Error(
        `No video or photo found on "${args.productName}" — add one in the Catalog first, then boost again`,
      );
    }

    // Step 1: Campaign (paused — the distributor presses go).
    const campaignResponse = await fetch(
      "https://business-api.tiktok.com/open_api/v1.3/campaign/create/",
      {
        method: "POST",
        headers: ttHeaders,
        body: JSON.stringify({
          advertiser_id: openId,
          campaign_name: `Sumasales: ${args.productName} - ${args.location}`,
          objective_type: "TRAFFIC",
          budget_mode: "BUDGET_MODE_DAY",
          budget: dailyBudget,
          status: "CAMPAIGN_STATUS_DISABLE",
        }),
      },
    );
    const campaignResult = await campaignResponse.json();
    if (campaignResult.code !== 0) {
      throw new Error(campaignResult.message || "Failed to create TikTok campaign");
    }
    const campaignId = campaignResult.data.campaign_id;

    // Step 2: Location ID for the ad group. TikTok rejects "KE"-style ISO
    // codes in adgroup targeting — it wants its own numeric location IDs,
    // and v1.3 has no radius targeting, so go as close to the distributor's
    // spot as the API allows: first a CITY/DISTRICT match on the geocoded
    // place, then the country as the honest fallback.
    let locationId = "";
    if (args.geo) {
      try {
        const nearbyResponse = await fetch(
          "https://business-api.tiktok.com/open_api/v1.3/tool/targeting/search/",
          {
            method: "POST",
            headers: ttHeaders,
            body: JSON.stringify({
              advertiser_id: openId,
              search_type: "FUZZY_SEARCH",
              geo_types: ["CITY", "DISTRICT", "PROVINCE"],
              keywords: [args.geo.name.split(",")[0].trim()],
              objective_type: "TRAFFIC",
              placements: ["PLACEMENT_TIKTOK"],
            }),
          },
        );
        const nearbyResult = await nearbyResponse.json();
        if (nearbyResult.code === 0) {
          const nearby: any[] = nearbyResult.data?.location_list ?? nearbyResult.data?.list ?? [];
          locationId = String(nearby[0]?.location_id ?? nearby[0]?.id ?? "");
        }
      } catch {
        // No city/district match — the country fallback below still runs.
      }
    }
    if (!locationId) {
      const country =
        args.geo?.countryCode || COUNTRY_BY_CITY[args.location.toLowerCase()] || "KE";
      const regionResponse = await fetch(
        `https://business-api.tiktok.com/open_api/v1.3/search/region/?advertiser_id=${encodeURIComponent(openId)}&language=en`,
        { headers: ttHeaders },
      );
      const regionResult = await regionResponse.json();
      const regionList: any[] = regionResult.code === 0 ? regionResult.data?.region_list ?? [] : [];
      locationId = regionList.find(
        (r: any) => r.region_level === "COUNTRY" && r.country_code === country,
      )?.region_id;
      if (!locationId) {
        throw new Error(`TikTok does not list ${country} as targetable on this ad account`);
      }
    }

    // Step 3: Attach the product's media. TikTok requires a video or image
    // on EVERY ad, so transfer the product's creative into the ad account's
    // library by URL (same handoff pattern as the Meta reel file_url flow).
    let videoId: string | undefined;
    let imageId: string | undefined;
    if (args.mediaUrl) {
      if (args.isVideo) {
        const form = new FormData();
        form.append("advertiser_id", openId);
        form.append("upload_type", "UPLOAD_BY_URL");
        form.append("video_url", args.mediaUrl);
        form.append("file_name", `${args.productName.replace(/[^a-zA-Z0-9]+/g, "_").slice(0, 40)}.mp4`);
        const uploadResponse = await fetch(
          "https://business-api.tiktok.com/open_api/v1.3/file/video/ad/upload/",
          { method: "POST", headers: { "Access-Token": accessToken }, body: form },
        );
        const uploadResult = await uploadResponse.json();
        if (uploadResult.code === 0) {
          videoId = uploadResult.data?.video_id;
        }
      } else {
        const form = new FormData();
        form.append("advertiser_id", openId);
        form.append("upload_type", "UPLOAD_BY_URL");
        form.append("image_url", args.mediaUrl);
        const uploadResponse = await fetch(
          "https://business-api.tiktok.com/open_api/v1.3/file/image/ad/upload/",
          { method: "POST", headers: { "Access-Token": accessToken }, body: form },
        );
        const uploadResult = await uploadResponse.json();
        if (uploadResult.code === 0) {
          imageId = uploadResult.data?.image_id;
        }
      }
    }

    // An upload that silently failed must not reach ad/create — the
    // rejection there is cryptic. Fail with the actionable message instead.
    if (!videoId && !imageId) {
      throw new Error(
        "Could not attach the product's video/image to TikTok (media upload failed) — try again in a moment",
      );
    }

    // Step 4: Ad Group (budget, country targeting, paused).
    const adgroupResponse = await fetch(
      "https://business-api.tiktok.com/open_api/v1.3/adgroup/create/",
      {
        method: "POST",
        headers: ttHeaders,
        body: JSON.stringify({
          advertiser_id: openId,
          campaign_id: campaignId,
          adgroup_name: `${args.productName} - ${args.location} Ad Group`,
          budget_mode: "BUDGET_MODE_DAY",
          budget: dailyBudget,
          promotion_type: "WEBSITE",
          billing_event: "CPC",
          optimization_goal: "CLICK",
          pacing: "PACING_MODE_SMOOTH",
          schedule_type: "SCHEDULE_FROM_NOW",
          operation_status: "DISABLE",
          location_ids: [locationId],
        }),
      },
    );
    const adgroupResult = await adgroupResponse.json();
    if (adgroupResult.code !== 0) {
      throw new Error(adgroupResult.message || "Failed to create TikTok ad group");
    }
    const adgroupId = adgroupResult.data.adgroup_id;

    // Step 5: The Ad itself — needs an identity (the TikTok account the ad
    // will appear under). Use the account's existing identity; if the ad
    // account has none, fail honestly instead of a guaranteed rejection.
    const identityResponse = await fetch(
      `https://business-api.tiktok.com/open_api/v1.3/identity/get/?advertiser_id=${encodeURIComponent(openId)}&page=1&page_size=10`,
      { headers: ttHeaders },
    );
    const identityResult = await identityResponse.json();
    const identity = (identityResult.data?.list ?? [])[0];
    if (!identity?.identity_id) {
      throw new Error(
        "No TikTok identity on this ad account yet — open TikTok Ads Manager once and confirm your profile, then boost again",
      );
    }

    const creative: Record<string, unknown> = {
      ad_format: args.isVideo ? "SINGLE_VIDEO" : "SINGLE_IMAGE",
      ad_name: `${args.productName} Ad`,
      ad_text: `${args.caption}\n\n${args.hashtags.join(" ")}`,
      landing_page_url: args.whatsappLink,
      identity_id: identity.identity_id,
      identity_type: identity.identity_type || "CUSTOMIZED_USER",
      operation_status: "DISABLE",
    };
    if (videoId) {
      creative.video_id = videoId;
    } else if (imageId) {
      creative.image_ids = [imageId];
    }
    const adResponse = await fetch(
      "https://business-api.tiktok.com/open_api/v1.3/ad/create/",
      {
        method: "POST",
        headers: ttHeaders,
        body: JSON.stringify({
          advertiser_id: openId,
          adgroup_id: adgroupId,
          creatives: [creative],
        }),
      },
    );
    const adResult = await adResponse.json();
    if (adResult.code !== 0) {
      throw new Error(adResult.message || "Failed to create TikTok ad");
    }
    const adId = adResult.data?.ad_ids?.[0];

    // One tap lands the distributor inside THEIR Ads Manager with the
    // campaign pre-built and paused — review, publish, pay TikTok directly.
    return {
      success: true,
      redirectUrl: `https://ads.tiktok.com/atm?aadvid=${openId}`,
      campaignId,
      adSetId: adgroupId,
      adId,
      message: `TikTok ad for "${args.productName}" is fully built — campaign, budget (KES ${dailyBudget}/day), ${args.location} targeting, your text and ${args.isVideo ? "video" : "image"} attached, paused. Review it in TikTok Ads Manager and press publish — you pay TikTok directly, never us.`,
    };
  } catch (error: any) {
    return {
      success: false,
      redirectUrl: `https://ads.tiktok.com/atm?aadvid=${openId}`,
      message: `Could not finish the TikTok ad automatically: ${error.message}. Opening your TikTok Ads Manager — your ad text is ready to paste.`,
      fallback: true,
    };
  }
}

/**
 * Get all campaigns for a distributor.
 */
export const getCampaigns = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const campaigns = await ctx.db
      .query("adCampaigns")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    return campaigns.sort((a, b) => b.createdAt - a.createdAt);
  },
});

/**
 * Get campaign performance stats.
 */
export const getCampaignStats = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const campaigns = await ctx.db
      .query("adCampaigns")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const total = campaigns.length;
    const launched = campaigns.filter((c) => c.status === "launched").length;
    const completed = campaigns.filter((c) => c.status === "completed").length;
    const totalBudget = campaigns.reduce((sum, c) => sum + c.budget, 0);
    const totalClicks = campaigns.reduce((sum, c) => sum + c.whatsappClicks, 0);
    const totalLeads = campaigns.reduce((sum, c) => sum + c.leadsGenerated, 0);
    const totalConversions = campaigns.reduce((sum, c) => sum + c.conversions, 0);

    const typePerformance: Record<string, { clicks: number; conversions: number }> = {};
    for (const c of campaigns) {
      if (!typePerformance[c.campaignType]) {
        typePerformance[c.campaignType] = { clicks: 0, conversions: 0 };
      }
      typePerformance[c.campaignType].clicks += c.whatsappClicks;
      typePerformance[c.campaignType].conversions += c.conversions;
    }

    const bestType = Object.entries(typePerformance).sort(
      (a, b) => b[1].conversions - a[1].conversions,
    )[0];

    return {
      total,
      launched,
      completed,
      totalBudget,
      totalClicks,
      totalLeads,
      totalConversions,
      conversionRate: totalLeads > 0 ? Math.round((totalConversions / totalLeads) * 100) : 0,
      bestContentType: bestType?.[0] || "launch",
    };
  },
});

/**
 * Update campaign status.
 */
export const updateCampaignStatus = mutation({
  args: {
    campaignId: v.id("adCampaigns"),
    status: v.union(
      v.literal("draft"),
      v.literal("ready"),
      v.literal("launched"),
      v.literal("completed"),
    ),
  },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.campaignId, userId, "AdCampaigns not found");

    const updates: Record<string, any> = {
      status: args.status,
    };

    if (args.status === "launched") updates.launchedAt = Date.now();
    if (args.status === "completed") updates.completedAt = Date.now();

    await ctx.db.patch(args.campaignId, updates);
    return { updated: true };
  },
});

/**
 * Get ad templates available.
 */
export const getTemplates = query({
  args: {},
  handler: async () => {
    return Object.entries(AD_TEMPLATES).map(([key, value]) => ({
      id: key,
      ...value,
    }));
  },
});

/**
 * Get platform guidelines.
 */
export const getPlatformGuidelines = query({
  args: {},
  handler: async () => {
    return Object.entries(PLATFORM_GUIDELINES).map(([key, value]) => ({
      platform: key,
      ...value,
    }));
  },
});
