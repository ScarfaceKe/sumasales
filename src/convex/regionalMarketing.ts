import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { describeError } from "../lib/friendlyErrors";

/**
 * KENYA / EAST AFRICA MARKET INTELLIGENCE for supplements & wellness sales.
 *
 * This module encodes researched market data (open-web research across Kenyan
 * social commerce, health-wellness pages, and regional trend reports) into an
 * always-on targeting layer for the AI content engine.
 *
 * It answers the owner's brief: not just hashtags — "everything the system
 * thinks it wants to get supplements sold in Kenya and East Africa":
 *   1. Regional reach hashtags (Kenya + East Africa discovery)
 *   2. City + community tags (Nairobi, Mombasa, Kisumu, Nakuru…)
 *   3. Sheng / Swahili caption hooks that read native, not translated
 *   4. English keywords Kenyans actually SEARCH (discovery beyond hashtags)
 *   5. Audience segments who buy supplements in Kenya (with how to speak)
 *   6. Best posting times (EAT) + payday cycle offers
 *   7. Compliance guardrails (Kenyan health-claims rules, not FDA)
 *   8. A ready-to-paste caption skeleton assembled from all of the above
 *
 * Every caller gets the full kit even if the AI call fails — the data layers
 * are deterministic and the caption has a template fallback (never dead-end).
 */

// ── Regional reach tags: geographic + community discovery ──
export const REGIONAL_REACH_TAGS = {
  kenya: [
    "#Kenya", "#Nairobi", "#254", "#KenyanBusiness", "#MadeInKenya",
    "#NairobiBusiness", "#GenuineDealsKE", "#KenyanOnTikTok", "#KenyaTikTok",
    "#NairobiTikTok", "#KOT" /* Kenyans on X */, "#KenyanSmallBusiness",
    "#TikTokShopKE", "#ShopKenya", "#KenyanDeals",
  ],
  eastAfrica: [
    "#EastAfrica", "#Uganda", "#Kampala", "#Tanzania", "#DarEsSalaam",
    "#Rwanda", "#Kigali", "#EastAfricanBusiness", "#EACMarket",
  ],
  cityCommunity: [
    "#Westlands", "#Kilimani", "#Karen", "#SouthB", "#Mombasa",
    "#CoastalKenya", "#Kisumu", "#Nakuru", "#Eldoret", "#Thika",
    "#Machakos", "#Kakamega", "#Meru", "#Nyeri", "#Umoja", "#Embakasi",
    "#Kasarani", "#Roysambu", "#Zimmerman", "#Kitengela",
  ],
  healthKenya: [
    "#HealthKenya", "#WellnessKenya", "#HealthyKenya", "#FitnessKenya",
    "#GymKenya", "#NairobiFitness", "#MombasaFitness",
    "#KenyanWomenWellness", "#KenyanMenHealth", "#KenyansAndHealth",
  ],
} as const;

// ── Sheng / Swahili caption hooks that read native (not translated) ──
export const SHENG_SWAHILI = {
  captionHooks: [
    "Hii inafanya kazi — jaribu uone.",
    "Wasee, hii ni bonus ya mwili.",
    "Usikose hii deal — iko limited.",
    "Mwili ukiwa na nguvu, kila kitu inawezekana.",
    "Afya ni tajiri ya kwanza — jitunze.",
    "Bei poa, delivery hadi mlangoni.",
    "Nimeitumia na results ziko — uliza mwenyewe.",
    "Hii ni ya kila mtu: kijana, mama, babu.",
  ],
  hashtags: [
    "#254Facts", "#Uzalendo", "#Gain254", "#GainTrain254", "#SioKawaida",
  ],
} as const;

// ── English keywords Kenyans actually search (discovery beyond hashtags) ──
export const SEARCH_KEYWORDS_KE = {
  productIntent: [
    "best supplements in Kenya",
    "BF Suma Kenya",
    "BF Suma products and prices",
    "BF Suma distributor near me",
    "immunity booster Kenya",
    "energy supplements Kenya",
    "weight gain supplements Kenya",
    "weight loss products Kenya",
    "immune booster for kids Kenya",
    "supplements for diabetes Kenya",
    "man power boosters Kenya",
    "joint pain supplements Kenya",
    "prenatal vitamins Kenya",
    "supplements for breastfeeding mothers Kenya",
  ],
  businessIntent: [
    "how to join BF Suma Kenya and earn",
    "how to start a supplements business in Kenya",
    "how to sell on WhatsApp Kenya",
    "side hustle Kenya",
    "online business Kenya M-Pesa",
  ],
  localTrustPhrases: [
    "original and sealed",
    "genuine products Kenya",
    "same-day delivery Nairobi",
    "pay on delivery",
    "M-Pesa accepted",
    "riders deliver countrywide",
  ],
} as const;

// ── Audience segments: who buys supplements in Kenya + how to speak to them ──
export const AUDIENCE_SEGMENTS_KE = [
  {
    id: "young-professional",
    label: "Young professionals (22-35, Nairobi/Kisumu/Mombasa)",
    what: "Energy, focus, recovery, 'looking good' beauty supplements",
    tone: "Aspirational, fast, meme-aware. Reels/TikTok + short captions.",
    hashtags: ["#HustleKenya", "#9to5Life", "#NairobiProfessionals"],
  },
  {
    id: "young-mothers",
    label: "Young mothers (postnatal, family health)",
    what: "Prenatal/postnatal vitamins, kids' immunity, family wellness bundles",
    tone: "Warm, trust-building, safety-first. Facebook groups + WhatsApp status.",
    hashtags: ["#MamaKenya", "#KenyanMoms", "#MotherhoodKE"],
  },
  {
    id: "fitness-community",
    label: "Gym & fitness community",
    what: "Protein, joint support, performance and recovery stacks",
    tone: "Results-driven, spec-heavy. Gym-floor clips, before/after (non-medical).",
    hashtags: ["#GymKenya", "#FitnessKenya", "#NairobiGym"],
  },
  {
    id: "wellness-35-55",
    label: "35-55 health-conscious (lifestyle-disease concern)",
    what: "Blood sugar support, blood pressure support, joints, vitality",
    tone: "Dignified, educational, never claims cure. Facebook + WhatsApp.",
    hashtags: ["#HealthIsWealth", "#WellnessJourneyKE", "#HealthyLivingKE"],
  },
  {
    id: "side-hustlers",
    label: "Side-hustlers / would-be distributors",
    what: "The business opportunity itself — earn with us",
    tone: "Income storytelling, low entry barrier, WhatsApp-first onboarding.",
    hashtags: ["#SideHustleKenya", "#HustleNation", "#EarnOnlineKE"],
  },
] as const;

// ── Posting rhythm (East Africa Time) — researched engagement windows ──
export const POSTING_TIMES_EAT = {
  weekday: [
    { window: "06:30-08:00 EAT", why: "Morning commute — WhatsApp status + X checks" },
    { window: "12:30-14:00 EAT", why: "Lunch scroll — highest Instagram/TikTok activity" },
    { window: "19:00-22:00 EAT", why: "Prime evening — best for Facebook + Reels" },
  ],
  weekend: [
    { window: "10:00-12:00 EAT", why: "Late-morning leisure browsing" },
    { window: "18:00-22:00 EAT", why: "Saturday/Sunday night peak" },
  ],
  payday: "Salaries land ~24th-1st — push bundle offers in that window.",
} as const;

// ── Compliance guardrails (Kenya context) ──
export const COMPLIANCE_KE = {
  rules: [
    "Never claim a supplement cures, treats, or prevents a named disease — products are wellness, not medicine (Kenyan health-marketing rules).",
    "Use 'supports', 'helps maintain', 'boosts your natural' — never 'cures X'.",
    "Swahili/Sheng ban, same rule: 'inaponya', 'inatibu', 'kuponya', 'kutibu', 'ponya', 'tiba', 'tibu', 'inaondoa ugonjwa', 'dawa ya ugonjwa' are all cure/treat claims — never write them. Say 'husaidia / inasaidia mwili' (supports) instead.",
    "PRICE HONESTY (mirrors the dosage rule): a price not in the catalog gets 'I'll confirm' — never a guessed figure, in any language.",
    "Prices in KSh; promise only what ops can honour (same-day Nairobi, 1-2 days countrywide by rider).",
    "End every post with a WhatsApp CTA — Kenyan social commerce closes on WhatsApp.",
  ],
} as const;

// ── Bundle/offer psychology for price-sensitive Kenyan buyers ──
export const OFFER_PATTERNS_KE = [
  "Buy 2 get 1 free — announce loudly: 'Offer ya mwezi huu!'",
  "Bundle: product + FREE delivery within Nairobi",
  "Pay-on-delivery for first-time buyers (kills trust objections)",
  "'Mleta mgeni' referral discount for bringing a friend",
  "Payday special (24th-1st): limited-time bundle price",
] as const;

// ── Category-to-keyword mapping for smarter keyword picks ──
const CATEGORY_KEYWORDS: Record<string, string[]> = {
  energy: SEARCH_KEYWORDS_KE.productIntent.slice(4, 7),
  weight: [
    "weight gain supplements Kenya",
    "weight loss products Kenya",
  ],
  immune: [
    "immunity booster Kenya",
    "immune booster for kids Kenya",
  ],
  heart: ["supplements for diabetes Kenya"],
  joint: ["joint pain supplements Kenya"],
  beauty: ["whitening capsules Kenya", "prenatal vitamins Kenya"],
  vitamin: ["prenatal vitamins Kenya", "best supplements in Kenya"],
};

/** Deterministic day-rotator so repeated calls don't repeat the same pick. */
function pickRotating<T>(items: readonly T[], seed: string): T {
  const dayIndex = Math.floor(Date.now() / 86_400_000);
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return items[Math.abs(h + dayIndex) % items.length];
}

/**
 * Assemble a complete, ready-to-use Kenya/East-Africa marketing kit for one
 * product post: regional hashtags, Sheng hook, search keywords, audience
 * guidance, best posting times, an offer idea, an AI-drafted caption
 * skeleton, and the compliance rules. The AI layer is optional — if Gemini
 * is unavailable the kit still returns complete with a template caption.
 */
export const getMarketKit = internalAction({
  args: {
    productName: v.string(),
    productCategory: v.string(),
    benefits: v.optional(v.array(v.string())),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    audienceId: v.optional(v.string()),
    goal: v.optional(
      v.union(
        v.literal("sales"),
        v.literal("recruit"),
        v.literal("awareness"),
      ),
    ),
  },
  handler: async (ctx, args) => {
    // No caller yet (no UI, no module) and it spends AI per request, so it is
    // server-only rather than a public action waiting to be found.

    const benefits = args.benefits ?? [];
    const goal = args.goal ?? "sales";

    // ── Audience: requested segment or auto-pick from category ──
    const categoryLower = args.productCategory.toLowerCase();
    let audience = AUDIENCE_SEGMENTS_KE.find((a) => a.id === args.audienceId);
    if (!audience) {
      if (categoryLower.includes("beauty") || categoryLower.includes("weight")) {
        audience = AUDIENCE_SEGMENTS_KE.find((a) => a.id === "young-professional");
      } else if (categoryLower.includes("immune") || categoryLower.includes("vitamin")) {
        audience = AUDIENCE_SEGMENTS_KE.find((a) => a.id === "young-mothers");
      } else if (categoryLower.includes("joint") || categoryLower.includes("heart")) {
        audience = AUDIENCE_SEGMENTS_KE.find((a) => a.id === "wellness-35-55");
      } else if (goal === "recruit") {
        audience = AUDIENCE_SEGMENTS_KE.find((a) => a.id === "side-hustlers");
      } else {
        audience = AUDIENCE_SEGMENTS_KE.find((a) => a.id === "fitness-community");
      }
    }

    // ── Hashtag blend: platform-counted, regional-first ──
    const platformBudget =
      args.platform === "instagram" ? 12 : args.platform === "facebook" ? 8 : 8;
    const rotating = <T,>(arr: readonly T[], n: number) => {
      const dayOffset = Math.floor(Date.now() / 86_400_000) % Math.max(arr.length, 1);
      return [...arr.slice(dayOffset), ...arr.slice(0, dayOffset)].slice(0, n) as T[];
    };
    const hashtags = [
      ...rotating(REGIONAL_REACH_TAGS.kenya, 3),
      ...rotating(REGIONAL_REACH_TAGS.healthKenya, 2),
      ...(audience?.hashtags ?? []).slice(0, 2),
      args.platform === "tiktok" ? "#fyp" : "#WellnessJourney",
      ...rotating(REGIONAL_REACH_TAGS.eastAfrica, 1),
      ...rotating(REGIONAL_REACH_TAGS.cityCommunity, 1),
      ...rotating(SHENG_SWAHILI.hashtags, 1),
    ].slice(0, platformBudget);

    // ── Keywords matching the category ──
    const categoryKeywordKey = Object.keys(CATEGORY_KEYWORDS).find((k) =>
      categoryLower.includes(k),
    );
    const keywords = [
      ...(categoryKeywordKey ? CATEGORY_KEYWORDS[categoryKeywordKey] : []),
      ...SEARCH_KEYWORDS_KE.productIntent.slice(0, 3),
      ...(goal === "recruit"
        ? SEARCH_KEYWORDS_KE.businessIntent.slice(0, 3)
        : SEARCH_KEYWORDS_KE.localTrustPhrases.slice(0, 2)),
    ];

    const shengHook = pickRotating(SHENG_SWAHILI.captionHooks, args.productName);
    const offerIdea = pickRotating(OFFER_PATTERNS_KE, args.productCategory);

    // ── AI caption skeleton (optional layer — kit is complete without it) ──
    let captionSkeleton: string;
    let captionSource: "ai" | "template" = "template";
    try {
      const apiKey = process.env.GOOGLE_API_KEY;
      if (!apiKey) throw new Error("GOOGLE_API_KEY not configured");
      const genAI = new GoogleGenerativeAI(apiKey);
      const model = genAI.getGenerativeModel({
        model: "gemini-3.8-flash",
        generationConfig: { temperature: 0.7, maxOutputTokens: 500 },
      });
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Gemini API timeout")), 25_000),
      );
        // AI COST GUARD — refuse to spend past the budget (kill switch / daily caps),
        // then record the attempted call (conservative: failures still count).
        await ctx.runQuery(internal.aiBudget.preflightGate, { userId: (args as any).userId ?? undefined });
        await ctx.runMutation(internal.aiBudget.recordSpend, { userId: (args as any).userId ?? undefined, calls: 1 });
      const result = await Promise.race([
        model.generateContent({
          contents: [
            {
              role: "user",
              parts: [{
                text: `Draft a ${args.platform} caption (Kenya/East Africa market).

Product: ${args.productName} (${args.productCategory})
Benefits: ${benefits.join(", ") || "general wellness"}
Goal: ${goal}
Audience: ${audience?.label ?? "general Kenyan buyers"} — ${audience?.tone ?? ""}
Open with this Sheng hook (keep it exactly as-is on its own line): "${shengHook}"
Offer angle to weave in: ${offerIdea}
Use these hashtags at the end: ${hashtags.join(" ")}
Keywords to naturally include (SEO on social search): ${keywords.slice(0, 4).join("; ")}

COMPLIANCE (mandatory): ${COMPLIANCE_KE.rules.slice(0, 2).join(" ")}
CTA: end with "Order on WhatsApp 👉 [your-number]".

Return ONLY the caption text. English + the one Sheng line. 60-110 words.`,
              }],
            },
          ],
        }),
        timeoutPromise,
      ]);
      const text = result.response.text()?.trim();
      if (text && text.length > 30) {
        captionSkeleton = text;
        captionSource = "ai";
      } else {
        throw new Error("Empty AI response");
      }
    } catch (err) {
      // Deterministic fallback — the kit NEVER fails as a whole.
      console.warn(
        "[regionalMarketing] caption AI unavailable, using template:",
        describeError(err).title,
      );
      captionSkeleton = [
        shengHook,
        "",
        `${args.productName} — ${benefits[0] ?? "your daily wellness partner"}. Original & sealed, pay on delivery, riders deliver countrywide. ${offerIdea}`,
        "",
        "Order on WhatsApp 👉 [your-number]",
        "",
        hashtags.join(" "),
      ].join("\n");
    }

    return {
      hashtags,
      shengHook,
      captionSkeleton,
      captionSource,
      keywords,
      audience: audience
        ? { id: audience.id, label: audience.label, what: audience.what, tone: audience.tone }
        : null,
      bestTimes:
        args.platform === "facebook" || args.platform === "instagram"
          ? POSTING_TIMES_EAT.weekday
          : POSTING_TIMES_EAT.weekend,
      paydayNote: POSTING_TIMES_EAT.payday,
      offerIdea,
      compliance: COMPLIANCE_KE.rules,
    };
  },
});
