import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { deriveNicheHashtags, type CatalogueProduct } from "./nicheHashtagPolicy";
import { isOnNiche } from "./trendFetchPolicy";

const PLATFORMS = ["facebook", "instagram", "tiktok"] as const;

/** Niche tags per platform bucket — enough to be useful, few enough to read. */
const PER_BUCKET = 20;

/** Rows written by this module carry this source and are never purged. */
export const NICHE_SOURCE = "niche_backbone";

/** Catalogue slice the derivation reads. Paged, not an unbounded collect. */
export const _catalogueProducts = internalQuery({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("products")
      .withIndex("by_id", (q) => q.gt("_id", args.cursor as never))
      .order("asc")
      .take(200);
  },
});

/**
 * THE NICHE BACKBONE — option A.
 *
 * Fills the trending feed from the catalogue itself plus a curated set of
 * everyday East African health topics. Unlike the Google Trends lane this does
 * not depend on the news cycle, so it is populated on every run and every tag
 * is one a BF Suma distributor can actually post about. Google Trends keeps
 * running alongside it for genuine reach spikes (option B) — this is the floor
 * under the feed, not a replacement.
 */
export const refreshNicheBackbone = internalAction({
  args: {},
  handler: async (ctx) => {
    // Page the catalogue rather than collect()ing it: an unbounded read over
    // the whole product table fails outright as the catalogue grows.
    const products: Array<Record<string, unknown>> = [];
    let cursor: string | undefined;
    for (;;) {
      const page: Array<Record<string, unknown>> = await ctx.runQuery(
        internal.nicheTrends._catalogueProducts,
        { cursor },
      );
      if (!page || page.length === 0) break;
      products.push(...page);
      if (page.length < 200) break;
      cursor = page[page.length - 1]._id as string;
    }

    const derived = deriveNicheHashtags(products as never, { limit: PER_BUCKET });
    const now = Date.now();

    const trends = derived.flatMap((d, i) =>
      PLATFORMS.map((platform) => ({
        hashtag: d.hashtag,
        platform,
        niche: d.niche,
        // Stable relevance weight, eased down by rank so the best tags read
        // hottest without everything pinning at 100.
        score: Math.max(40, d.score - Math.floor(i / 4)),
        source: NICHE_SOURCE,
        capturedAt: now,
      })),
    );

    // Stay under the ingest batch ceiling on every call.
    const CHUNK = 90;
    for (let i = 0; i < trends.length; i += CHUNK) {
      await ctx.runMutation(internal.trendIngest.ingestTrendsInternal, {
        trends: trends.slice(i, i + CHUNK) as never,
      });
    }
    return { products: products.length, derived: derived.length, ingested: trends.length };
  },
});

/**
 * PURGE OFF-NICHE ROWS.
 *
 * The Google Trends lane shipped before the niche gate existed, so the feed is
 * still carrying #PortugalVsNorway / #TemiNkem / #EINIO — sports and world
 * events a supplement distributor cannot sell against. Rows this module wrote
 * are kept regardless (on-niche by construction); everything else has to pass
 * isOnNiche to survive.
 */
export const purgeOffNicheTrends = internalMutation({
  args: {},
  handler: async (ctx) => {
    // A tag we generate is on-niche BY CONSTRUCTION, and isOnNiche cannot know
    // that: it only recognises health vocabulary, so it would reject our own
    // catalogue tags ("#Arthroxtra", "#Coolroll", "#NmnCoffee" — none contain a
    // health keyword). Relying on the `source` string alone made the purge a
    // single point of failure: re-ingest those tags through any other door
    // (the /api/trends/ingest push endpoint, a future importer) and the purge
    // would delete the whole backbone. Rebuild the vocabulary here and treat
    // it as protected, so the purge is correct no matter how a row arrived.
    const generated = new Set(
      deriveNicheHashtags(
        (await ctx.db.query("products").collect()) as unknown as CatalogueProduct[],
        { limit: 60 },
      ).map((d) => d.hashtag.toLowerCase()),
    );

    const rows = await ctx.db.query("trendingHashtags").collect();
    let removed = 0;
    let protectedCount = 0;
    for (const row of rows) {
      const tag = row.hashtag.replace(/^#/, "");
      if (row.source === NICHE_SOURCE || generated.has(tag.toLowerCase())) {
        protectedCount++;
        continue;
      }
      if (!isOnNiche(tag)) {
        await ctx.db.delete(row._id);
        removed++;
      }
    }
    return { scanned: rows.length, removed, protected: protectedCount };
  },
});