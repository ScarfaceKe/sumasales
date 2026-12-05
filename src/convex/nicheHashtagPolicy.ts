/**
 * NICHE HASHTAG BACKBONE — pure (non-Convex) derivation.
 *
 * WHY THIS EXISTS. The trending feed was auto-fetched from Google Trends, and
 * in East Africa that source carries no supplement content at all: a live run
 * produced #PortugalVsNorway, #TemiNkem and #TeachersDay. Filtering those out
 * correctly (trendFetchPolicy.isOnNiche) leaves the feed EMPTY — 57 fetched,
 * 57 rejected. So the filter fixed the noise but could not create a feed.
 *
 * THE ANSWER IS A BACKBONE THAT DOES NOT DEPEND ON THE NEWS. These hashtags
 * are derived from what the business actually sells — the product catalogue's
 * own names, categories, benefits and ingredients — plus a curated set of
 * everyday East African health topics. That makes the feed permanently
 * relevant and always populated, with zero dependence on whether a trend
 * happens to be about health today.
 *
 * Google Trends (option B) still runs alongside for genuine reach spikes; this
 * is the floor under it, not a replacement.
 */

import { canonicalHashtag } from "./trendIngestPolicy";

/** The catalogue fields this policy reads. */
export interface CatalogueProduct {
  name?: string | undefined;
  category?: string | undefined;
  benefits?: string[] | undefined;
  keyIngredients?: string[] | undefined;
}

export interface DerivedHashtag {
  hashtag: string;
  niche: string;
  /** Stable 1-100 relevance weight: a category tag beats an ingredient tag. */
  score: number;
}

/**
 * Niche cluster vocabulary. Each entry is the cluster label plus the phrases
 * that map into it — deliberately everyday Kenyan/East African health topics,
 * because those are what a distributor's customers actually type and follow.
 */
const NICHE_TOPICS: { niche: string; terms: string[] }[] = [
  {
    niche: "wellness",
    terms: [
      "daily wellness", "healthy living", "energy boost", "natural health",
      "healthy routine", "everyday health", "healthy lifestyle",
    ],
  },
  {
    niche: "immunity",
    terms: [
      "strong immunity", "immune support", "immune booster", "staying healthy",
      "cold and flu season", "immune system",
    ],
  },
  {
    niche: "fitness",
    terms: ["fitness", "workout recovery", "muscle recovery", "sports nutrition", "active lifestyle"],
  },
  {
    niche: "nutrition",
    terms: [
      "healthy eating", "nutrition", "balanced diet", "healthy snacks",
      "vitamins and minerals", "supplement stack",
    ],
  },
  {
    niche: "detox",
    terms: ["detox", "natural detox", "cleansing", "gut health", "digestive health"],
  },
  {
    niche: "skin",
    terms: ["healthy skin", "skin care", "natural skincare", "skin glow"],
  },
  {
    niche: "mens-health",
    terms: ["mens health", "men's health", "male performance", "men's wellness"],
  },
  {
    niche: "womens-health",
    terms: ["womens health", "women's health", "hormone balance", "womens wellness"],
  },
  {
    niche: "joints",
    terms: ["joint pain", "joint health", "arthritis relief", "mobility and joints", "bone health"],
  },
  {
    niche: "blood-sugar",
    terms: ["blood sugar control", "diabetes care", "blood sugar", "metabolic health"],
  },
  {
    niche: "heart-health",
    terms: ["heart health", "blood pressure control", "healthy blood pressure", "cholesterol care"],
  },
  {
    niche: "sleep",
    terms: ["better sleep", "sleep quality", "rest and recovery", "insomnia relief"],
  },
  {
    niche: "stress",
    terms: ["stress relief", "calm and focus", "mental wellness", "anxiety support"],
  },
  {
    niche: "family-health",
    terms: ["family health", "childrens health", "healthy family", "mother and child health"],
  },
  {
    niche: "kenya",
    terms: ["kenya wellness", "nairobi fitness", "healthy kenya", "kenyan health tips"],
  },
];

/** Generic topic tags that are too broad to be worth spending a slot on. */
const GENERIC_CATEGORY_WORDS = new Set([
  "supplements", "supplement", "health", "healthcare", "wellness", "products",
  "product", "general", "others", "other", "all", "bf suma", "bfsuma", "na",
]);

function toTag(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const words = raw
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .filter((w) => !GENERIC_CATEGORY_WORDS.has(w))
    .filter((w) => w.length > 2);
  if (words.length === 0) return null;
  // Cap the length so a long benefit sentence cannot become a 200-char hashtag.
  const camel = words.slice(0, 5).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
  return canonicalHashtag(camel);
}

/**
 * Build the niche hashtag backbone from the catalogue + topic vocabulary.
 *
 * Deduplicated case-insensitively (hashtags are case-insensitive on every
 * platform), highest score wins, and the result is capped so the feed stays a
 * usable size rather than a wall of tags.
 */
export function deriveNicheHashtags(
  products: CatalogueProduct[],
  opts: { limit?: number } = {},
): DerivedHashtag[] {
  const limit = opts.limit ?? 40;
  const best = new Map<string, DerivedHashtag>();

  const put = (tag: string | null, niche: string, score: number) => {
    if (!tag) return;
    const key = tag.toLowerCase();
    const existing = best.get(key);
    if (existing && existing.score >= score) return;
    best.set(key, { hashtag: tag, niche, score });
  };

  // 1) Curated topic vocabulary — the evergreen floor.
  for (const { niche, terms } of NICHE_TOPICS) {
    for (const term of terms) put(toTag(term), niche, 70);
  }

  // 2) The catalogue itself — a product name is the most specific, most
  //    sellable tag we can produce, so it outranks a generic topic tag.
  for (const p of products ?? []) {
    put(toTag(p?.name ?? ""), "product", 100);
    if (p?.category) put(toTag(p.category), "category", 85);
    for (const benefit of (p?.benefits ?? []).slice(0, 3)) {
      put(toTag(benefit), "benefit", 75);
    }
    for (const ing of (p?.keyIngredients ?? []).slice(0, 2)) {
      put(toTag(ing), "ingredient", 65);
    }
  }

  const all = [...best.values()].sort((a, b) => b.score - a.score);
  // A pure score sort hands every slot to product names (score 100) and starves
  // the curated topic vocabulary, which is the whole point of the evergreen
  // floor — the feed ended up as 20 brand tags and nothing else. Reserve room
  // for the broad-reach topics so the feed reads like a real hashtag strategy.
  const productTags = all.filter((t) => t.niche === "product" || t.niche === "category");
  const topicTags = all.filter((t) => t.niche !== "product" && t.niche !== "category");
  const productQuota = Math.min(productTags.length, Math.max(1, Math.floor(limit * 0.4)));
  const topicQuota = Math.max(0, limit - productQuota);

  return [
    ...productTags.slice(0, productQuota),
    ...topicTags.slice(0, topicQuota),
  ];
}

/** Hashtags that carry the brand or are pure noise — never worth a slot. */
export function isUsefulHashtag(tag: string): boolean {
  if (typeof tag !== "string") return false;
  const t = tag.replace(/^#/, "").trim();
  if (t.length < 3) return false;
  if (GENERIC_CATEGORY_WORDS.has(t.toLowerCase())) return false;
  return true;
}