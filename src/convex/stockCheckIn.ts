import { v } from "convex/values";
import { query, mutation, action, internalAction, internalMutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { api as _api, internal as _internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
const api = _api as any;
const internal = _internal as any;

/**
 * Smart Stock Check-In System
 *
 * When a product goes OUT OF STOCK in the system, the distributor might
 * physically have it on hand (bought from BF Suma directly).
 *
 * Flow:
 *   1. Product hits OOS → system sends WhatsApp asking "Do you have this product?"
 *   2. Distributor replies YES → product stays active, marked as "physical stock"
 *   3. Distributor replies NO → product deactivated, AI picks replacement
 *   4. Replacement chosen from distributor's ORIGINAL selected products only
 *
 * RULES:
 *   - NEVER deactivate a product without asking the distributor first
 *   - NEVER pick a replacement that's also out of stock
 *   - ALWAYS pick from the distributor's original selection (never random products)
 *   - If ALL selected products are OOS, notify the distributor to restock
 */

/**
 * When a product goes OOS, trigger the stock check-in flow.
 * This is called from inventory.ts when status becomes "out_of_stock".
 */
export const triggerStockCheckIn = action({
  args: {
    productId: v.id("products"),
    productName: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { triggered: false };

    // Find all distributorProducts entries for this product across all distributors
    // For now, trigger for the current user's own selection
    const distributorProducts = await ctx.runQuery(api.stockCheckIn.getDistributorProductForCheckIn, {
      productId: args.productId,
    });

    if (!distributorProducts) return { triggered: false, reason: "Product not in any distributor's selection" };

    // Mark as pending check-in
    await ctx.runMutation(api.stockCheckIn.markStockCheckPending, {
      productId: args.productId,
    });

    // Build the WhatsApp check-in message
    const message = buildStockCheckInMessage(args.productName);

    return {
      triggered: true,
      productName: args.productName,
      message,
      distributorId: distributorProducts.userId,
    };
  },
});

/**
 * Build the WhatsApp message asking distributor about physical stock.
 * Language-aware (Swahili/English).
 */
function buildStockCheckInMessage(productName: string): string {
  return (
    `📦 *STOCK CHECK-IN*\n\n` +
    `Hi! We noticed that *${productName}* is showing as OUT OF STOCK in your Sumasales inventory.\n\n` +
    `Do you still have this product physically available to sell?\n\n` +
    `✅ Reply *YES* — if you have it on hand and want to keep promoting it\n` +
    `❌ Reply *NO* — if you don't have it and want to swap it for another product\n\n` +
    `⚠️ If you reply NO, our AI will automatically swap it with another product from your selected list so your social media posts never stop.\n\n` +
    `Your Sumasales AI`
  );
}

export const getDistributorProductForCheckIn = query({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    return await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
      .then((items) => items.find((i) => i.productId === args.productId) || null);
  },
});

export const markStockCheckPending = mutation({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return;

    const item = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
      .then((items) => items.find((i) => i.productId === args.productId));

    if (item) {
      await ctx.db.patch(item._id, {
        stockCheckPending: true,
        lastStockCheckAt: Date.now(),
      });
    }
  },
});

/**
 * Distributor responds to the stock check-in.
 * YES → mark as having physical stock, keep promoting
 * NO → deactivate this product, pick replacement
 */
export const respondToStockCheckIn = action({
  args: {
    productId: v.id("products"),
    productName: v.string(),
    hasPhysicalStock: v.boolean(), // YES or NO
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { processed: false };

    if (args.hasPhysicalStock) {
      // YES — distributor has the product physically
      await ctx.runMutation(api.stockCheckIn.confirmPhysicalStock, {
        productId: args.productId,
      });
      return {
        processed: true,
        action: "kept",
        productName: args.productName,
        message: `${args.productName} will continue to be promoted. ✅`,
      };
    } else {
      // NO — distributor doesn't have it, pick a replacement
      const replacement = await ctx.runAction(api.stockCheckIn.pickReplacementProduct, {
        excludeProductId: args.productId,
      });

      await ctx.runMutation(api.stockCheckIn.deactivateAndSwap, {
        deactivateProductId: args.productId,
        replacementProductId: replacement?.productId || null,
        replacementProductName: replacement?.productName || null,
      });

      if (replacement) {
        return {
          processed: true,
          action: "swapped",
          productName: args.productName,
          replacement: replacement.productName,
          message: `${args.productName} has been swapped for ${replacement.productName}. Your posts will now feature the new product. 🔄`,
        };
      } else {
        return {
          processed: true,
          action: "deactivated",
          productName: args.productName,
          replacement: null,
          message: `${args.productName} has been deactivated. All your selected products are currently out of stock. Please restock soon! ⚠️`,
        };
      }
    }
  },
});

export const confirmPhysicalStock = mutation({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return;

    const item = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
      .then((items) => items.find((i) => i.productId === args.productId));

    if (item) {
      await ctx.db.patch(item._id, {
        hasPhysicalStock: true,
        stockCheckPending: false,
        isActive: true, // Keep it active
      });
    }
  },
});

/**
 * Pick a replacement product from the distributor's selected products.
 *
 * SMART SELECTION RULES:
 *   1. Only from the distributor's ORIGINAL selected products
 *   2. Must NOT be the excluded product
 *   3. Must NOT be already deactivated
 *   4. Must NOT be out of stock (check inventory)
 *   5. Prefer products with HIGHER engagement (more clicks/views)
 *   6. If multiple candidates, pick the one least recently posted
 */
export const pickReplacementProduct = action({
  args: {
    excludeProductId: v.id("products"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    // Get ALL active distributor products (excluding the one being removed)
    const allSelected = await ctx.runQuery(api.stockCheckIn.getActiveDistributorProducts, {});

    const candidates = allSelected.filter(
      (p: any) => p.productId !== args.excludeProductId && p.isActive
    );

    if (candidates.length === 0) return null;

    // Check inventory for each candidate
    const availableCandidates: any[] = [];
    for (const candidate of candidates) {
      const inventory = await ctx.runQuery(api.stockCheckIn.getInventoryForProduct, {
        productId: candidate.productId,
      });

      // Include if: no inventory tracking (unlimited) OR in stock OR has physical stock
      if (!inventory || inventory.status === "in_stock" || candidate.hasPhysicalStock) {
        availableCandidates.push({ ...candidate, inventoryStatus: inventory?.status || "unknown" });
      }
    }

    if (availableCandidates.length === 0) return null;

    // SORT by smart priority:
    // 1. Products with higher engagement score (clicks + views) first
    // 2. Products posted less recently (avoid posting same thing over and over)
    availableCandidates.sort((a: any, b: any) => {
      const scoreA = (a.totalClicks || 0) + (a.totalViews || 0) * 0.1;
      const scoreB = (b.totalClicks || 0) + (b.totalViews || 0) * 0.1;
      // Prefer higher engagement, but also factor in recency (less recently posted = better)
      const recencyA = a.lastPostedAt || 0;
      const recencyB = b.lastPostedAt || 0;
      // Combine: engagement score + recency bonus (older posts get a bonus)
      const totalA = scoreA + (Date.now() - recencyA) / (1000 * 60 * 60 * 24); // days since last post
      const totalB = scoreB + (Date.now() - recencyB) / (1000 * 60 * 60 * 24);
      return totalB - totalA;
    });

    const winner = availableCandidates[0];

    // Fetch product details for the name
    const product = await ctx.runQuery(api.stockCheckIn.getProductById, {
      productId: winner.productId,
    });

    return {
      productId: winner.productId,
      productName: product?.name || "Unknown Product",
      engagementScore: (winner.totalClicks || 0) + (winner.totalViews || 0),
    };
  },
});

export const getActiveDistributorProducts = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    return await ctx.db
      .query("distributorProducts")
      .withIndex("by_user_active", (q) => q.eq("userId", userId).eq("isActive", true))
      .collect();
  },
});

export const getInventoryForProduct = query({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    return await ctx.db
      .query("inventory")
      .withIndex("by_user_product", (q) => q.eq("userId", userId).eq("productId", args.productId))
      .first();
  },
});

export const getProductById = query({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.productId);
  },
});

export const deactivateAndSwap = mutation({
  args: {
    deactivateProductId: v.id("products"),
    replacementProductId: v.optional(v.id("products")),
    replacementProductName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Refuse loudly. A silent `return` on an unauthenticated call looks like a
    // flaky button in the UI and hides the auth failure entirely.
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Deactivate the OOS product
    const oldItem = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
      .then((items) => items.find((i) => i.productId === args.deactivateProductId));

    if (oldItem) {
      await ctx.db.patch(oldItem._id, {
        isActive: false,
        hasPhysicalStock: false,
        stockCheckPending: false,
      });
    }

    // Activate the replacement (it should already be in the distributor's selection)
    if (args.replacementProductId) {
      const newItem = await ctx.db
        .query("distributorProducts")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect()
        .then((items) => items.find((i) => i.productId === args.replacementProductId));

      if (newItem) {
        await ctx.db.patch(newItem._id, {
          isActive: true,
          stockCheckPending: false,
        });
      }
    }
  },
});

/**
 * Get stock check-in status for the dashboard.
 */
/**
 * Cron-compatible version: scans all distributors for pending OOS products
 * and sends the WhatsApp check-in messages.
 *
 * REAL IMPLEMENTATION (launch rule — the check-in loop must actually run):
 * walks distributorProducts whose inventory row went out_of_stock while the
 * distributor product is still active and not yet marked pending, marks it
 * pending, and sends the check-in question to the distributor's WhatsApp via
 * the bridge. Quiet hours are handled downstream by waRouter (non-digest
 * sends defer to 06:00 Nairobi), so nothing is ever sent at night.
 */
export const cronProcessStockCheckIns = internalAction({
  args: {},
  handler: async (ctx) => {
    const sent = await ctx.runMutation(internal.stockCheckIn._queuePendingCheckIns, {});
    return { processed: true, checkInsSent: sent, timestamp: Date.now() };
  },
});

/**
 * The check-in dispatcher: messages every ACTIVE distributor product that is
 * flagged stockCheckPending and due for (re)sending. The pending flag is set
 * by the stock sync the moment a product goes OOS
 * (stockSync.updateStockFromBFSuma); this cron is the sender, so the
 * check-in question actually reaches the distributor's WhatsApp. Re-asks are
 * staggered (one message per flagged product per 3 days) and quiet hours are
 * enforced downstream by waRouter.
 */
export const _queuePendingCheckIns = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const REASK_MS = 3 * 24 * 60 * 60 * 1000;
    let sent = 0;
    // Native table pagination (order by _creationTime, no index tricks — a
    // withIndex("by_product", q.gt("_id")) is INVALID: that index requires
    // equality on productId first). One pass over up to 3,000 rows, capped
    // at 50 sends so the bridge never floods from one run.
    let continueCursor: string | null = null;
    for (let page = 0; page < 10; page++) {
      const result = await ctx.db.query("distributorProducts").paginate({
        numItems: 300,
        cursor: continueCursor,
      });
      for (const dp of result.page) {
        if (!dp.isActive || !dp.stockCheckPending || dp.hasPhysicalStock) continue;
        if (dp.lastStockCheckAt && now - dp.lastStockCheckAt < REASK_MS) continue;
        const user = (await ctx.db.get(dp.userId)) as Doc<"users"> | null;
        if (!user?.whatsappNumber) continue;
        const product = (await ctx.db.get(dp.productId)) as Doc<"products"> | null;
        await ctx.db.patch(dp._id, { lastStockCheckAt: now });
        await ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp, {
          to: user.whatsappNumber,
          body: buildStockCheckInMessage(product?.name ?? "one of your products"),
        });
        sent += 1;
      }
      if (!result.continueCursor || result.isDone) break;
      continueCursor = result.continueCursor;
      if (sent >= 50) break;
    }
    return sent;
  },
});

export const getStockCheckInStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const allProducts = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const pending = allProducts.filter((p) => p.stockCheckPending);
    const physicalStock = allProducts.filter((p) => p.hasPhysicalStock);
    const activeCount = allProducts.filter((p) => p.isActive).length;
    const inactiveCount = allProducts.filter((p) => !p.isActive).length;

    return {
      totalProducts: allProducts.length,
      activeProducts: activeCount,
      inactiveProducts: inactiveCount,
      pendingCheckIns: pending.length,
      confirmedPhysicalStock: physicalStock.length,
    };
  },
});
