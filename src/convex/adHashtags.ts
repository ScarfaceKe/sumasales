// ─── AD HASHTAG ENGINE (pure — safe for client and server imports) ──────────
// Owner's rules for Ad Manager hashtags:
//  1. FRESH TAGS DAILY: the discovery pool rotates by Nairobi day, so the
//     same product boosted next week carries different discovery tags —
//     platforms demote accounts that repeat identical tag blocks.
//  2. SWAHILI ALWAYS IN THE MIX: Kenyan buyers search Swahili tags. Every
//     ad carries at least one; Facebook carries three.
//  3. GO HARD — but NEVER over the platform limit. Instagram hard-caps
//     5 hashtags per post/Reel (Dec 2025 change; exceeding it demotes the
//     post from Explore/Reels), TikTok's sweet spot is ~8, Facebook
//     tolerates ~10. "More" only helps up to that line — past it, reach
//     collapses. So each platform gets its FULL safe allowance, exactly.
//  4. The two compulsory brand hashtags (#bfsuma #bfsumakenya) are part of
//     the count — they go LAST (brand signs the post), so the content tags
//     are budgeted as limit − 2.
//
// Pure module: imports only the brand helper (also pure). Unit-tested in
// adsManager.test.ts without any Convex server context.

import { withBrandHashtagsLast, BRAND_HASHTAGS } from "./brand";

export type AdPlatform = "facebook" | "instagram" | "tiktok";

/**
 * Hard per-platform hashtag ceilings for ADS. Instagram's 5 is a platform
 * hard cap (not advice) — never send more. Facebook/TikTok are the safe
 * reach-optimum ceilings we fill completely.
 */
export const PLATFORM_HASHTAG_LIMITS: Record<AdPlatform, number> = {
  facebook: 10,
  instagram: 5, // platform hard cap since Dec 2025 — exceeding = reach penalty
  tiktok: 8,
};

/** Fresh discovery tags — 2 ride every ad, rotating by Nairobi day. */
const DAILY_DISCOVERY_POOL = [
  "#WellnessJourney", "#HealthyLiving", "#SelfCare", "#HealthIsWealth",
  "#WellnessTips", "#FeelGood", "#DailyHealth", "#BodyCare",
  "#GoodHealth", "#NaturalWellness", "#HealthyChoices", "#VibrantHealth",
  "#StayHealthy", "#WellnessLifestyle", "#HealthFirst", "#BetterLife",
  "#BrighterDays", "#DailyBoost", "#MindAndBody", "#HealthGoals",
  "#LiveWell", "#HealthyHabits", "#WellnessForAll", "#FeelBetterEveryday",
];

/** Swahili reach tags — guaranteed in every mix (3 on Facebook). */
const SWAHILI_REACH_POOL = [
  "#AfyaBora", "#MzimaMzima", "#AfyaNiUtajiri", "#AfyaKwanza",
  "#AfyaYetu", "#MwiliNaAfya", "#TunatakaAfya", "#AfyaSasa",
];

/** Evergreen per-platform base tags used to fill each platform's allowance. */
const BASE_TAGS: Record<AdPlatform, string[]> = {
  facebook: ["#BFSumaProducts", "#HealthSupplements", "#NutritionMatters", "#WellnessKenya", "#FamilyHealth"],
  instagram: ["#HealthSupplements", "#WellnessKenya", "#SelfCareDaily", "#NutritionMatters", "#GlowUp"],
  tiktok: ["#WellnessTok", "#HealthTok", "#FitTok", "#KenyaTikTok", "#FYP"],
};

/** "Calcium & Vitamin D3 Milk Tablet" → "#CalciumVitaminD3MilkTablet". */
export function productToHashtag(productName: string): string {
  const cleaned = productName.replace(/[^a-zA-Z0-9]/g, "").slice(0, 40);
  return cleaned ? `#${cleaned}` : "#BFSumaProduct";
}

/** Nairobi (UTC+3) day number — the rotation clock. */
function nairobiDayIndex(now: number): number {
  return Math.floor((now + 3 * 60 * 60 * 1000) / (24 * 60 * 60 * 1000));
}

/**
 * Deterministic daily rotation: day 1 and day 2 pick DIFFERENT tags from the
 * pool (stride 5 through a rotating start), and the same day always picks
 * the same set — stable for tests and for the platform APIs.
 */
function rotatePool(pool: readonly string[], count: number, now: number): string[] {
  if (pool.length === 0 || count <= 0) return [];
  const day = nairobiDayIndex(now);
  const start = (day * 5) % pool.length;
  return Array.from({ length: Math.min(count, pool.length) }, (_, i) => pool[(start + i * 2) % pool.length]);
}

/**
 * Build the hashtag set for one ad: product tag first, fresh daily tags,
 * guaranteed Swahili, platform base tags to fill the allowance — deduped and
 * ALWAYS exactly within the platform limit, brand hashtags last.
 */
export function pickAdHashtags(
  productName: string,
  platform: AdPlatform,
  now: number = Date.now(),
): string[] {
  const limit = PLATFORM_HASHTAG_LIMITS[platform];
  const targetContent = limit - BRAND_HASHTAGS.length;

  const daily = rotatePool(DAILY_DISCOVERY_POOL, 3, now);
  const swahili = rotatePool(SWAHILI_REACH_POOL, 4, now);

  // Swahili guarantee: 3 on Facebook, 2 on TikTok, 1 on Instagram (its tiny
  // 5-cap is shared with the product + daily + brand tags).
  const swahiliCount = Math.min(
    platform === "facebook" ? 3 : platform === "tiktok" ? 2 : 1,
    Math.max(targetContent - 1, 0),
  );
  const dailyCount = Math.min(
    platform === "instagram" ? 1 : 2,
    Math.max(targetContent - 1 - swahiliCount, 0),
  );

  const seen = new Set<string>();
  const out: string[] = [];
  const push = (tag: string | undefined) => {
    if (!tag) return;
    const key = tag.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(tag);
  };

  push(productToHashtag(productName));
  for (const t of daily.slice(0, dailyCount)) push(t);
  for (const t of swahili.slice(0, swahiliCount)) push(t);
  for (const t of BASE_TAGS[platform]) {
    if (out.length >= targetContent) break;
    push(t);
  }
  // Never under-fill: top up from the full pools if base tags deduped away.
  for (const t of [...DAILY_DISCOVERY_POOL, ...SWAHILI_REACH_POOL]) {
    if (out.length >= targetContent) break;
    push(t);
  }

  // withBrandHashtagsLast dedupes again, caps content under the limit and
  // appends #bfsuma #bfsumakenya LAST — the brand signs every ad.
  return withBrandHashtagsLast(out, limit);
}

/** Which Swahili tags made the cut — the UI shows the local reach mix. */
export function countSwahili(hashtags: readonly string[]): number {
  return hashtags.filter((h) => SWAHILI_REACH_POOL.some((s) => s.toLowerCase() === h.toLowerCase())).length;
}
