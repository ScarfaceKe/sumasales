/**
 * TREND POLICY — pure (non-Convex) helpers for the trending-hashtag feed.
 *
 * Split out of trendIngest.ts so both the Convex ingest functions AND the
 * "use node" AI actions (ai.ts) can import the same normalization rules
 * without exporting non-API values from a Convex module file.
 *
 * The connected web-scraping repo pushes hashtags trending in our niche —
 * health, wellness, supplements, beauty, fitness — across Facebook,
 * Instagram and TikTok. These helpers keep every stored tag canonical and
 * every niche/country label consistent, so the AI engine's trend queries are
 * exact-index lookups instead of guesswork.
 */

/** Topic clusters the scrapers report. Free-form input is mapped onto these. */
export const TREND_NICHES = [
  "wellness", "immunity", "energy", "detox", "beauty", "weight", "joint",
  "heart", "fitness", "sleep", "digestion", "general",
] as const;

/** Countries with dedicated trend buckets (undefined country = global). */
export const TREND_COUNTRIES = [
  "Kenya", "Uganda", "Tanzania", "Nigeria", "Ghana", "Rwanda", "South Africa",
] as const;

/** Trend is stale after 7 days without a refresh from the scrapers. */
export const TREND_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Hard cap per (platform, country) bucket — the keep-block stays small. */
export const MAX_TRENDS_PER_BUCKET = 60;

/** Normalize a scraper-reported hashtag to canonical form. */
export function canonicalHashtag(raw: string): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^#+/, "").replace(/[^A-Za-z0-9_]/g, "");
  if (cleaned.length < 3 || cleaned.length > 40) return null;
  return `#${cleaned}`;
}

/** Map a free-form niche/topic label onto a known cluster. */
export function mapNiche(raw: string): string {
  const n = (raw || "").toLowerCase();
  if (!n) return "general";
  if (/(immune|vitamin|cold|flu)/.test(n)) return "immunity";
  if (/(energy|vitality|fatigue|power)/.test(n)) return "energy";
  if (/(detox|cleanse|liver)/.test(n)) return "detox";
  if (/(beauty|skin|glow|hair|nail)/.test(n)) return "beauty";
  if (/(weight|slim|fat|body)/.test(n)) return "weight";
  if (/(joint|bone|arthr|mobility)/.test(n)) return "joint";
  if (/(heart|brain|mind|memory)/.test(n)) return "heart";
  if (/(fit|gym|workout|training)/.test(n)) return "fitness";
  if (/(sleep|stress|calm|relax)/.test(n)) return "sleep";
  if (/(gut|digest|probiot|constip)/.test(n)) return "digestion";
  if (/(wellness|health|healthy)/.test(n)) return "wellness";
  return (TREND_NICHES as readonly string[]).includes(n) ? n : "general";
}

/** Normalize a country label; unknown values become global (undefined). */
export function mapCountry(raw: string | undefined): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const c = raw.trim();
  if (!c) return undefined;
  return (TREND_COUNTRIES as readonly string[]).find(
    (k) => k.toLowerCase() === c.toLowerCase(),
  );
}

/** Resolve a distributor's profile (city, country) into a trend country. */
export function profileToTrendCountry(
  profile: { country?: string; city?: string } | null | undefined,
): string | undefined {
  return mapCountry(profile?.country);
}
