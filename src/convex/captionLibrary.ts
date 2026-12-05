import { v } from "convex/values";
import { mutation, query, internalMutation, internalQuery } from "./_generated/server";
import { requireAdminPassword } from "./adminAuth";
import { markCaptionUsed, pickLeastRecentlyUsedCaption } from "./captionRotationPolicy";

/**
 * ROTATING CAPTION LIBRARY — up to 5 owner-written captions per product.
 *
 * WHY: a caption the owner already wrote costs ZERO AI calls. The publisher
 * reaches for the library first and only calls Gemini when a product has no
 * stored caption (or the library is empty for that slot). With a full library
 * across the catalogue, post generation stops being a per-post expense.
 *
 * SECOND WIN, and the one the owner actually asked for: rotating five variants
 * means a feed never shows the identical caption on consecutive days, which is
 * both better copy and safer for reach.
 *
 * SELECTION is least-recently-used with a usage-count tiebreak. Strict
 * round-robin by slot would still starve a variant whenever a product posts
 * unevenly (and a distributor posting 13/day on the same product would hammer
 * whichever slot came first).
 */

export const MAX_CAPTIONS_PER_PRODUCT = 5;

export const upsertProductCaption = mutation({
  args: {
    adminPassword: v.string(),
    productId: v.id("products"),
    slot: v.number(),
    caption: v.string(),
    hashtags: v.optional(v.array(v.string())),
    whatsappCta: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    if (args.slot < 0 || args.slot >= MAX_CAPTIONS_PER_PRODUCT) {
      throw new Error(`Slot must be 0..${MAX_CAPTIONS_PER_PRODUCT - 1}`);
    }
    const caption = args.caption.trim();
    if (!caption) throw new Error("Caption cannot be empty");

    const existing = await ctx.db
      .query("productCaptions")
      .withIndex("by_product_slot", (q) =>
        q.eq("productId", args.productId).eq("slot", args.slot),
      )
      .first();

    // Hashtags are normalised here so a stored caption never ships a bare "#"
    // or a doubled "##" into a feed.
    //
    // The admin textarea takes them as the owner writes them — "bfsuma
    // bfsumakenya natural-energy", spaces or commas, "#" optional — and one
    // pasted line has to become SEVERAL tags. Without the split a value like
    // that is stored as a single "#bfsuma bfsumakenya" entry, which is an
    // invalid tag no feed will ever index.
    const hashtags = (args.hashtags ?? [])
      .flatMap((h) => h.split(/[\s,]+/))
      .map((h) => h.trim().replace(/^#+/, "").trim())
      .filter(Boolean)
      .map((h) => `#${h}`);

    if (existing) {
      await ctx.db.patch(existing._id, {
        caption,
        hashtags,
        whatsappCta: args.whatsappCta,
        // Editing resets the rotation stats so the rewritten caption is
        // treated as new and gets used promptly.
        usageCount: 0,
        lastUsedAt: undefined,
      });
      return { saved: true, updated: true, slot: args.slot };
    }
    await ctx.db.insert("productCaptions", {
      productId: args.productId,
      slot: args.slot,
      caption,
      hashtags,
      whatsappCta: args.whatsappCta,
      usageCount: 0,
      createdAt: Date.now(),
    });
    return { saved: true, updated: false, slot: args.slot };
  },
});

export const deleteProductCaption = mutation({
  args: { adminPassword: v.string(), captionId: v.id("productCaptions") },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const row = await ctx.db.get(args.captionId);
    if (!row) return { deleted: false };
    await ctx.db.delete(args.captionId);
    return { deleted: true };
  },
});

/** Admin read: every caption slot for a product. */
export const listProductCaptions = query({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("productCaptions")
      .withIndex("by_product", (q) => q.eq("productId", args.productId))
      .collect();
    return rows.sort((a, b) => a.slot - b.slot);
  },
});

/** How many slots are filled — drives the "3/5" badge in the admin panel. */
export const captionLibraryStats = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("productCaptions").collect();
    const byProduct = new Map<string, number>();
    for (const r of rows) {
      byProduct.set(r.productId, (byProduct.get(r.productId) ?? 0) + 1);
    }
    return {
      totalCaptions: rows.length,
      productsWithCaptions: byProduct.size,
      maxPerProduct: MAX_CAPTIONS_PER_PRODUCT,
    };
  },
});

/**
 * Publisher-facing read. Returns the least-recently-used caption for a
 * product, or null when the library has nothing — which is the signal for the
 * caller to fall back to Gemini.
 */
export const _pickCaption = internalQuery({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("productCaptions")
      .withIndex("by_product", (q) => q.eq("productId", args.productId))
      .collect();
    // Least-recently-used first, usage count as the tiebreak — the rule lives
    // in captionRotationPolicy.ts so the rotation is tested, not just read.
    return pickLeastRecentlyUsedCaption(rows);
  },
});

/** Publisher-facing write: record the rotation so the next pick differs. */
export const _markCaptionUsed = internalMutation({
  args: { captionId: v.id("productCaptions") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.captionId);
    if (!row) return { ok: false };
    await ctx.db.patch(args.captionId, markCaptionUsed(row, Date.now()));
    return { ok: true };
  },
});
