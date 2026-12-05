import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAdminPassword } from "./adminAuth";
import {
  canonicalHashtag,
  mapCountry,
  mapNiche,
  TREND_TTL_MS,
  MAX_TRENDS_PER_BUCKET,
} from "./trendIngestPolicy";

/**
 * TRENDING HASHTAG INGEST — the web-scraping repo's push channel.
 *
 * The connected scraping repo (Facebook / Instagram / TikTok trend scrapers)
 * runs on its own schedule and PUSHES the hashtags currently trending in our
 * niche — health, wellness, supplements, beauty, fitness — into Sumasales.
 * The HTTP door (/api/trends/ingest) authenticates with an X-API-Key whose
 * hash must match a key issued from the admin Media API tab; the admin
 * panel's manual-push mutation uses the owner's admin password instead.
 *
 * Why push-not-pull: the scrapers already live in the connected repo — they
 * handle login walls, rate limits and platform quirks. Sumasales just needs
 * a hardened door for them to deliver results through.
 *
 * Pipeline:
 *   scraper repo ──ingestTrends──▶ niche map + upsert (per platform/country)
 *   daily cron prune ───────────▶ drop stale trends (>7 days) + bucket cap
 *   AI hashtag engine ──getActiveInternal──▶ live trends in every post
 */

// ─── Ingest one batch of trends ─────────────────────────────────────────────

/** Shape of one scraped trend — shared by both ingest doors. */
const trendItem = v.object({
  hashtag: v.string(),
  platform: v.union(
    v.literal("facebook"),
    v.literal("instagram"),
    v.literal("tiktok"),
  ),
  country: v.optional(v.string()),
  niche: v.optional(v.string()),
  score: v.number(),
  source: v.optional(v.string()),
  capturedAt: v.optional(v.number()),
});

/**
 * Core upsert shared by the admin mutation and the HTTP API door.
 * Upserts by (platform, country, hashtag): a re-scrape refreshes the score
 * and timestamp instead of duplicating rows. Bad rows are counted and
 * skipped, never fatal — one malformed tag can't poison a whole batch.
 */
async function upsertTrendBatch(
  ctx: any,
  trends: Array<{
    hashtag: string;
    platform: "facebook" | "instagram" | "tiktok";
    country?: string;
    niche?: string;
    score: number;
    source?: string;
    capturedAt?: number;
  }>,
): Promise<{ accepted: number; rejected: number; refreshed: number }> {
  if (trends.length > 100) {
    throw new Error("Too many trends per batch (max 100).");
  }

  const now = Date.now();
  let accepted = 0;
  let rejected = 0;
  let refreshed = 0;

  for (const t of trends) {
    const hashtag = canonicalHashtag(t.hashtag);
    if (!hashtag) { rejected++; continue; }
    const score = Math.max(0, Math.min(100, Math.round(t.score)));
    const niche = mapNiche(t.niche ?? hashtag.replace("#", ""));
    const country = mapCountry(t.country);
    const capturedAt = t.capturedAt ?? now;

    // Upsert on (platform, country, hashtag) — scan the platform's rows
    // (bounded by the keep-block cap) and match canonically.
    const bucketRows: { _id: any; hashtag: string; source?: string }[] = await ctx.db
      .query("trendingHashtags")
      .withIndex("by_platform_country", (q: any) =>
        q.eq("platform", t.platform).eq("country", country ?? undefined),
      )
      .collect();
    const existing = bucketRows.find(
      (row) => row.hashtag.toLowerCase() === hashtag.toLowerCase(),
    );

    if (existing) {
      await ctx.db.patch(existing._id, {
        score, niche, source: t.source ?? existing.source, capturedAt, updatedAt: now,
      });
      refreshed++;
    } else {
      await ctx.db.insert("trendingHashtags", {
        hashtag, platform: t.platform, country, niche, score,
        source: t.source, capturedAt, updatedAt: now,
      });
    }
    accepted++;
  }

  return { accepted, rejected, refreshed };
}

/**
 * Ingest a batch of scraped trends. ADMIN ONLY (admin password checked
 * server-side; the password is never stored, logged, or echoed back).
 */
export const ingestTrends = mutation({
  args: {
    adminPassword: v.string(),
    trends: v.array(trendItem),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    return upsertTrendBatch(ctx, args.trends);
  },
});

/**
 * Internal ingest door used by the HTTP API route (http.ts) after it has
 * verified the scraper's X-API-Key. NOT callable from the client.
 */
export const ingestTrendsInternal = internalMutation({
  args: { trends: v.array(trendItem) },
  handler: async (ctx, args) => upsertTrendBatch(ctx, args.trends),
});

// ─── Freshness & hygiene ───────────────────────────────────────────────────

/**
 * Daily prune: drop stale rows and trim each (platform, country) bucket to
 * its hottest trends. Internal — wired to the cron in crons.ts.
 */
export const pruneStaleTrends = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - TREND_TTL_MS;
    let pruned = 0;

    // Group rows per (platform, country) to enforce the bucket cap.
    const buckets = new Map<string, { _id: any; score: number; updatedAt: number }[]>();
    for (const row of await ctx.db.query("trendingHashtags").collect()) {
      if (row.updatedAt < cutoff) {
        await ctx.db.delete(row._id);
        pruned++;
        continue;
      }
      const key = `${row.platform}|${row.country ?? ""}`;
      const list = buckets.get(key) ?? [];
      list.push({ _id: row._id, score: row.score, updatedAt: row.updatedAt });
      buckets.set(key, list);
    }

    for (const list of buckets.values()) {
      if (list.length <= MAX_TRENDS_PER_BUCKET) continue;
      list.sort((a, b) => b.score - a.score || b.updatedAt - a.updatedAt);
      for (const row of list.slice(MAX_TRENDS_PER_BUCKET)) {
        await ctx.db.delete(row._id);
        pruned++;
      }
    }

    return { pruned, remaining: (await ctx.db.query("trendingHashtags").collect()).length };
  },
});

// ─── Reads for the AI engine + dashboards ──────────────────────────────────

/**
 * Live trends for one platform, optionally scoped to a country.
 * Internal: consumed by the AI post/hashtag actions (they run "use node" and
 * cannot use a reactive ctx.db, so they ctx.runQuery into this).
 */
export const getActiveInternal = internalQuery({
  args: {
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    country: v.optional(v.string()),
    niche: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("trendingHashtags")
      .withIndex("by_platform_country", (q) =>
        q.eq("platform", args.platform).eq("country", args.country ?? undefined),
      )
      .collect();

    const cutoff = Date.now() - TREND_TTL_MS;
    let filtered = rows.filter((r) => r.updatedAt >= cutoff);
    if (args.niche) {
      filtered = filtered.filter((r) => r.niche === args.niche);
    }
    return filtered
      .sort((a, b) => b.score - a.score)
      .slice(0, args.limit ?? 12)
      .map((r) => ({ hashtag: r.hashtag, score: r.score, niche: r.niche }));
  },
});

/**
 * Live trends for the caller's market — country resolved from their profile,
 * with a blend of global trends as fallback. Powers the dashboard "trending
 * now" surfaces. ROW-LEVEL SECURITY: reads resolve the caller from the
 * session; no userId argument is accepted.
 */
export const getActiveForMe = query({
  args: {
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    niche: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    const country = mapCountry(profile?.country);
    const cutoff = Date.now() - TREND_TTL_MS;

    const readBucket = async (c: string | undefined) => {
      const rows = await ctx.db
        .query("trendingHashtags")
        .withIndex("by_platform_country", (q) =>
          q.eq("platform", args.platform).eq("country", c ?? undefined),
        )
        .collect();
      return rows
        .filter((r) => r.updatedAt >= cutoff)
        .filter((r) => !args.niche || r.niche === args.niche)
        .sort((a, b) => b.score - a.score)
        .map((r) => ({ hashtag: r.hashtag, score: r.score, niche: r.niche }));
    };

    const local = (await readBucket(country)).slice(0, args.limit ?? 12);
    if (!country) return local;
    if (local.length >= 3) return local;

    // Country bucket still thin → blend in the hottest global trends.
    const seen = new Set(local.map((t) => t.hashtag.toLowerCase()));
    const global = (await readBucket(undefined))
      .filter((t) => !seen.has(t.hashtag.toLowerCase()));
    return [...local, ...global].slice(0, args.limit ?? 12);
  },
});

/**
 * Admin trend report — counts per platform + the hottest tags overall.
 */
export const getAdminTrendReport = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const rows = await ctx.db.query("trendingHashtags").collect();
    const fresh = rows.filter((r) => Date.now() - r.updatedAt < TREND_TTL_MS);

    const byPlatform: Record<string, number> = {};
    for (const r of fresh) byPlatform[r.platform] = (byPlatform[r.platform] ?? 0) + 1;

    const hottest = [...fresh]
      .sort((a, b) => b.score - a.score)
      .slice(0, 20)
      .map((r) => ({
        hashtag: r.hashtag, platform: r.platform,
        country: r.country, niche: r.niche, score: r.score,
      }));

    return { total: fresh.length, byPlatform, hottest };
  },
});
