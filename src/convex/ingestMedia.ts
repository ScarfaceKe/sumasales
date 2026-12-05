import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

/**
 * EXTERNAL MEDIA INGEST — server-side receiver for the owner's UGC video
 * factory. Only called from the HTTP routes (an already-verified API key),
 * never from the client.
 *
 * The UGC system makes 15-second videos per product; photos are accepted the
 * same way. Media lands in the product's ad arrays (adImageUrls for photos,
 * videoAdUrls for videos) — the SAME pools the auto-poster's pickMedia
 * rotates through, so anything ingested starts feeding scheduled posts on
 * the next weekly plan (or a one-time replan).
 *
 * ATTRIBUTION IS EXACT: the HTTP layer resolves productId/productName with
 * strict equality and refuses ambiguity — a batch is attached ONLY when
 * every item resolves to exactly one product (never Q-as-J).
 *
 * IDEMPOTENCY: if the caller supplies externalId (its own video/job id), a
 * retried delivery of the same id is a no-op that returns the existing URL —
 * network retries can never double-attach a video.
 */

/** Attach one photo or video to a product's promo pool (shared by both routes). */
export const ingestVideoOrPhoto = internalMutation({
  args: {
    keyId: v.id("mediaApiKeys"),
    productId: v.id("products"),
    kind: v.union(v.literal("photo"), v.literal("video")),
    url: v.string(),
    externalId: v.optional(v.string()),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const url = args.url.trim();
    if (!/^https:\/\//i.test(url)) throw new Error("url must be an https URL");

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    // Dedupe on (key, externalId): a retried delivery returns the existing
    // attachment instead of adding a second copy.
    if (args.externalId) {
      const dup = await ctx.db
        .query("mediaIngests")
        .withIndex("by_external", (q) => q.eq("keyId", args.keyId).eq("externalId", args.externalId))
        .first();
      if (dup) return { deduped: true as const, url: dup.url };
    }

    const field = args.kind === "video" ? "videoAdUrls" : "adImageUrls";
    const existing = (product as any)[field] ?? [];
    if (!existing.includes(url)) {
      await ctx.db.patch(args.productId, { [field]: [...existing, url] });
    }

    await ctx.db.insert("mediaIngests", {
      keyId: args.keyId,
      productId: args.productId,
      kind: args.kind,
      url,
      externalId: args.externalId,
      note: args.note?.slice(0, 200),
      createdAt: Date.now(),
    });

    return { deduped: false as const, url };
  },
});

/**
 * BATCH ingest — the UGC factory delivers SEVERAL videos/photos in one call
 * and Sumasales saves them all for rotation. One transaction: every item
 * lands or NONE does (the HTTP layer has already validated each item), so a
 * partial batch can never exist. A failed send is simply resent — the
 * externalId dedupe makes the retry attach nothing twice.
 */
export const ingestBatch = internalMutation({
  args: {
    keyId: v.id("mediaApiKeys"),
    items: v.array(
      v.object({
        kind: v.union(v.literal("photo"), v.literal("video")),
        productId: v.id("products"),
        url: v.string(),
        externalId: v.optional(v.string()),
        note: v.optional(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const results: { index: number; url: string; deduped: boolean }[] = [];
    for (let i = 0; i < args.items.length; i++) {
      const item = args.items[i];

      // Cross-batch dedupe: a resent job returns the original attachment.
      if (item.externalId) {
        const dup = await ctx.db
          .query("mediaIngests")
          .withIndex("by_external", (q) => q.eq("keyId", args.keyId).eq("externalId", item.externalId!))
          .first();
        if (dup) {
          results.push({ index: i, url: dup.url, deduped: true });
          continue;
        }
      }

      // Product was resolved+verified in the HTTP layer; re-checking costs
      // one read and keeps the transaction honest if something changed.
      const product = await ctx.db.get(item.productId);
      if (!product) throw new Error(`Product missing during batch: ${item.productId}`);

      const field = item.kind === "video" ? "videoAdUrls" : "adImageUrls";
      const existing = (product as any)[field] ?? [];
      if (!existing.includes(item.url)) {
        await ctx.db.patch(item.productId, { [field]: [...existing, item.url] });
      }

      await ctx.db.insert("mediaIngests", {
        keyId: args.keyId,
        productId: item.productId,
        kind: item.kind,
        url: item.url,
        externalId: item.externalId,
        note: item.note?.slice(0, 200),
        createdAt: Date.now(),
      });
      results.push({ index: i, url: item.url, deduped: false });
    }
    return results;
  },
});
