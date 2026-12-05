import { v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireAdminPassword } from "./adminAuth";
import { mapNiche } from "./trendIngestPolicy";
import {
  parseGoogleTrendsRss,
  toHashtag,
  scoreFromTraffic,
  isOnNiche,
} from "./trendFetchPolicy";

/**
 * BUILT-IN TREND AUTO-FETCHER.
 *
 * Replaces the "wait for the scraping repo" dead end: instead of sitting on
 * "Awaiting scraper" until an external repo pushes, this pulls a REAL public
 * trends feed on a schedule and ingests it into trendingHashtags, so the
 * dashboard feed and the AI hashtag engine fill themselves.
 *
 * Source: Google Trends' per-country daily-trends RSS
 * (https://trends.google.com/trending/rss?geo=XX) — public, no key, no login
 * wall, one row per currently-trending search. We fetch it for each of our
 * markets, map every term to a canonical hashtag + niche cluster, and mirror
 * it across the three posting platforms with a traffic-scaled heat score
 * (the schema is platform-scoped, and the AI engine reads per-platform
 * buckets, so the same real trend is available to each).
 *
 * The external push door (/api/trends/ingest, X-API-Key) still works
 * alongside this — a real scraper can layer platform-native hashtags on top.
 * Both paths converge on trendIngest.upsertTrendBatch.
 */

/**
 * Markets with a Google Trends geo + the country label our buckets use.
 *
 * COVERAGE CONTRACT: every supported market is fetched EXCEPT the ones
 * listed in NO_TRENDS_FEED below. A distributor in a market we skip falls
 * back to global trends (getActiveForMe blends the global bucket) — but a
 * market we *think* we fetch and that answers 400 would log a false failure
 * on every run, so unsupported geos are declared, not discovered.
 */
const GEOS: { geo: string; country: string }[] = [
  { geo: "KE", country: "Kenya" },
  { geo: "UG", country: "Uganda" },
  { geo: "TZ", country: "Tanzania" },
  { geo: "NG", country: "Nigeria" },
  { geo: "GH", country: "Ghana" },
  { geo: "ZA", country: "South Africa" },
];

/**
 * TREND_COUNTRIES that Google Trends has NO daily feed for — verified live:
 * https://trends.google.com/trending/rss?geo=RW answers HTTP 400 Bad Request.
 * Their distributors get the global blend instead of local momentum. Do NOT
 * "fix" this by adding the geo: it would only produce a permanent false
 * failure in the fetch result and the owner's admin toast.
 */
export const NO_TRENDS_FEED: readonly string[] = ["Rwanda"];

/** Posting platforms whose buckets receive each fetched trend. */
const PLATFORMS = ["facebook", "instagram", "tiktok"] as const;

/** A browser-ish UA — Google serves non-browser agents inconsistently. */
const USER_AGENT =
  "Mozilla/5.0 (compatible; SumasalesTrendFetcher/1.0; +https://sumasales.co.ke)";

/** ingestTrendsInternal rejects batches over 100; stay safely under. */
const MAX_PER_BATCH = 90;

type TrendInput = {
  hashtag: string;
  platform: "facebook" | "instagram" | "tiktok";
  score: number;
  country?: string;
  niche?: string;
  source?: string;
  capturedAt?: number;
};

export type TrendFetchResult = {
  geos: number;
  fetched: number;
  accepted: number;
  rejected: number;
  refreshed: number;
  failed: number;
};

/**
 * Fetch every market's trending searches and ingest them.
 * Fail-soft per market: one unreachable feed never aborts the rest, and an
 * all-fail run simply leaves the existing trends in place.
 */
async function runFetch(ctx: any): Promise<TrendFetchResult> {
  const capturedAt = Date.now();
  let fetched = 0;
  let accepted = 0;
  let rejected = 0;
  let refreshed = 0;
  let failed = 0;

  for (const { geo, country } of GEOS) {
    try {
      const res = await fetch(
        `https://trends.google.com/trending/rss?geo=${geo}`,
        {
          headers: {
            "User-Agent": USER_AGENT,
            Accept: "application/rss+xml, application/xml, text/xml",
          },
        },
      );
      if (!res.ok) {
        failed++;
        continue;
      }
      const parsed = parseGoogleTrendsRss(await res.text());
      if (parsed.length === 0) {
        failed++;
        continue;
      }
      fetched += parsed.length;

      const maxTraffic = parsed.reduce((m, p) => Math.max(m, p.traffic), 0);
      const trends: TrendInput[] = [];
      for (const item of parsed) {
        // NICHE GATE FIRST: a global sports/world-event trend is real data
        // but worthless to a supplement distributor. Filtering BEFORE the
        // hashtag is built keeps #PortugalVsNorway-type noise out of the
        // feed the AI and the dashboard both read.
        if (!isOnNiche(item.term)) {
          rejected++;
          continue;
        }
        const hashtag = toHashtag(item.term);
        if (!hashtag) {
          rejected++;
          continue;
        }
        const niche = mapNiche(item.term);
        const score = scoreFromTraffic(item.traffic, maxTraffic);
        for (const platform of PLATFORMS) {
          trends.push({
            hashtag,
            platform,
            score,
            country,
            niche,
            source: `google-trends:${geo}`,
            capturedAt,
          });
        }
      }

      for (let i = 0; i < trends.length; i += MAX_PER_BATCH) {
        const r = (await ctx.runMutation(
          internal.trendIngest.ingestTrendsInternal,
          { trends: trends.slice(i, i + MAX_PER_BATCH) },
        )) as { accepted: number; rejected: number; refreshed: number };
        accepted += r.accepted;
        rejected += r.rejected;
        refreshed += r.refreshed;
      }
    } catch (err) {
      failed++;
      console.error(
        `[trend-fetch] geo ${geo} failed:`,
        err instanceof Error ? err.message : err,
      );
    }
  }

  return { geos: GEOS.length, fetched, accepted, rejected, refreshed, failed };
}

/** Cron entry point — scheduled in crons.ts every 6 hours. */
export const fetchGoogleTrends = internalAction({
  args: {},
  handler: async (ctx): Promise<TrendFetchResult> => runFetch(ctx),
});

/**
 * Manual trigger for the admin panel's "Fetch now" button. Admin-password
 * gated on the server (the password is never stored, logged, or echoed back).
 */
export const fetchTrendsNow = action({
  args: { adminPassword: v.string() },
  handler: async (ctx, args): Promise<TrendFetchResult> => {
    await requireAdminPassword(args.adminPassword);
    return runFetch(ctx);
  },
});
