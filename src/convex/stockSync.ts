import { v } from "convex/values";
import { query, action, internalQuery, internalMutation, internalAction } from "./_generated/server";
import { internal as _internal } from "./_generated/api";
const internal = _internal as any;

/**
 * BF Suma Stock Sync — Real-Time Product Availability from shop.bfsuma.com
 *
 * The AI scrapes shop.bfsuma.com product pages daily to check:
 *   - Is the product in stock or out of stock?
 *   - What's the current stock count?
 *
 * Pattern: Product pages show "X Stock" (e.g., "482 Stock" or "0 Stock")
 * When "0 Stock" → product is out of stock on BF Suma's official site
 *
 * Flow:
 *   1. Cron runs daily at 6:00 AM UTC
 *   2. AI fetches each product page from shop.bfsuma.com
 *   3. Parses the stock number from the HTML
 *   4. Updates our inventory system
 *   5. If product went OOS → triggers stock check-in with distributor
 */

// BF Suma product URL patterns by country
const BF_SUMA_BASE = "https://shop.bfsuma.com";

/**
 * Known BF Suma product pages (scraped from the site).
 * Format: { slug, name, category }
 * The AI updates this list as new products are discovered.
 */
const BF_SUMA_PRODUCTS = [
  { slug: "ez-xlim-p0047.html", path: "ke", name: "Ez-xlim", category: "Suma Fit" },
  { slug: "4-in-1-ginseng-coffee-sp0015.html", path: "store", name: "4-in-1 Ginseng Coffee", category: "Men's Power" },
  { slug: "detoxilive-pro-oil-capsules-sp0001.html", path: "store", name: "Detoxilive Pro Oil Capsules", category: "Immune Booster" },
  { slug: "femicalcium-d3-sp0002.html", path: "store", name: "Femicalcium D3", category: "Women's Beauty" },
  { slug: "bf-suma-pure-broken-ganoderma-spores-sp0003.html", path: "store", name: "BF Suma Pure & Broken Ganoderma Spores", category: "Immune Booster" },
  { slug: "nmn-duo-release-sp0004.html", path: "store", name: "NMN-Duo Release", category: "Heart & Blood Fit" },
  { slug: "quad-reishi-sp0005.html", path: "store", name: "Quad-Reishi", category: "Immune Booster" },
  { slug: "arthroxtra-sp0006.html", path: "store", name: "ArthroXtra", category: "Sport Fit" },
  { slug: "zaminocal-plus-sp0007.html", path: "store", name: "ZaminoCal Plus", category: "Sport Fit" },
  { slug: "liver-shield-sp0008.html", path: "store", name: "Liver Shield", category: "Heart & Blood Fit" },
  { slug: "spirulina-sp0009.html", path: "store", name: "Spirulina", category: "Immune Booster" },
  { slug: "collagen-sp0010.html", path: "store", name: "Collagen", category: "Women's Beauty" },
  { slug: "omega-3-fish-oil-sp0011.html", path: "store", name: "Omega-3 Fish Oil", category: "Heart & Blood Fit" },
  { slug: "curcumin-sp0012.html", path: "store", name: "Curcumin", category: "Immune Booster" },
  { slug: "max-man-sp0013.html", path: "store", name: "Max Man", category: "Men's Power" },
];

/**
 * Fetch a product page from shop.bfsuma.com and extract stock info.
 *
 * The page HTML contains patterns like:
 *   "482 Stock" → 482 units available
 *   "0 Stock" → out of stock
 *   "Stock" with no number → unknown
 *
 * Returns: { inStock: boolean, stockCount: number | null, rawText: string }
 */
async function scrapeProductStock(
  productPath: string,
  productSlug: string,
): Promise<{ inStock: boolean; stockCount: number | null; rawText: string }> {
  const url = `${BF_SUMA_BASE}/${productPath}/${productSlug}`;

  try {
    const response = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; SumasalesBot/1.0)",
        "Accept": "text/html",
      },
      signal: AbortSignal.timeout(15000), // 15 second timeout
    });

    if (!response.ok) {
      return { inStock: true, stockCount: null, rawText: `HTTP ${response.status}` };
    }

    const html = await response.text();

    // Extract stock number from HTML
    // Patterns: "482 Stock", "0 Stock", "qty : 482", "Stock: 482"
    const stockPatterns = [
      /(\d+)\s*Stock/i,
      /qty\s*:\s*(\d+)/i,
      /stock\s*:\s*(\d+)/i,
      /in\s*stock\s*\((\d+)\)/i,
    ];

    for (const pattern of stockPatterns) {
      const match = html.match(pattern);
      if (match) {
        const count = parseInt(match[1], 10);
        return {
          inStock: count > 0,
          stockCount: count,
          rawText: `${count} units`,
        };
      }
    }

    // Check for explicit "out of stock" text
    const outOfStockPatterns = [
      /out\s*of\s*stock/i,
      /sold\s*out/i,
      /unavailable/i,
      /0\s*Stock/i,
    ];

    for (const pattern of outOfStockPatterns) {
      if (pattern.test(html)) {
        return { inStock: false, stockCount: 0, rawText: "Out of Stock" };
      }
    }

    // Check for "add to cart" button (presence = in stock)
    const hasAddToCart = /add\s*to\s*cart/i.test(html) || /buy\s*now/i.test(html);
    if (hasAddToCart) {
      return { inStock: true, stockCount: null, rawText: "Available (add to cart present)" };
    }

    // Default: assume in stock if page loaded successfully
    return { inStock: true, stockCount: null, rawText: "Page loaded, stock unknown" };

  } catch (error) {
    // Network error — don't assume OOS, assume unknown
    return {
      inStock: true,
      stockCount: null,
      rawText: `Error: ${error instanceof Error ? error.message : "Unknown"}`,
    };
  }
}

/**
 * Main sync action — scrapes all BF Suma products and updates inventory.
 * Called by cron daily at 6:00 AM UTC.
 */
export const syncBFSumaStock = internalAction({
  args: {},
  handler: async (ctx) => {
    const results: Array<{
      product: string;
      inStock: boolean;
      stockCount: number | null;
      changed: boolean;
    }> = [];

    for (const product of BF_SUMA_PRODUCTS) {
      const stockInfo = await scrapeProductStock(product.path, product.slug);

      // Check if this product exists in our inventory system
      const existingInventory = await ctx.runQuery(internal.stockSync.getInventoryByName, {
        productName: product.name,
      });

      let changed = false;

      if (existingInventory) {
        // Product is tracked — update status if changed
        const newStatus = stockInfo.inStock ? "in_stock" : "out_of_stock";
        if (existingInventory.status !== newStatus) {
          await ctx.runMutation(internal.stockSync.updateStockFromBFSuma, {
            inventoryId: existingInventory._id,
            productName: product.name,
            inStock: stockInfo.inStock,
            stockCount: stockInfo.stockCount,
            source: "bfsuma.com",
          });
          changed = true;

          // If product just went OOS, trigger the check-in flow
          if (!stockInfo.inStock && existingInventory.status === "in_stock") {
            await ctx.runMutation(internal.stockSync.logStockChangeEvent, {
              productName: product.name,
              previousStatus: "in_stock",
              newStatus: "out_of_stock",
              source: "bfsuma.com",
              details: stockInfo.rawText,
            });
          }
        }
      }

      results.push({
        product: product.name,
        inStock: stockInfo.inStock,
        stockCount: stockInfo.stockCount,
        changed,
      });

      // Small delay between requests to be polite
      await new Promise((r) => setTimeout(r, 500));
    }

    const summary = {
      totalChecked: results.length,
      inStock: results.filter((r) => r.inStock).length,
      outOfStock: results.filter((r) => !r.inStock).length,
      changed: results.filter((r) => r.changed).length,
      timestamp: Date.now(),
    };

    // Store the sync result
    await ctx.runMutation(internal.stockSync.storeSyncResult, {
      results,
      summary,
    });

    return summary;
  },
});

/**
 * SYSTEM LOOKUP — internal, NOT a public query.
 *
 * CRITICAL FIX: this used to be a public query gated on getAuthUserId, but
 * its ONLY caller is the cron-driven syncBFSumaStock internalAction — a cron
 * has no user session, so getAuthUserId returned null and this returned null
 * for EVERY product. The daily stock sync has been silently matching nothing
 * since it shipped: no inventory row ever updated, no OOS transition ever
 * detected, no stock check-in ever triggered. As an internalQuery it reads
 * the inventory table directly (system context, no auth) and the sync works.
 */
export const getInventoryByName = internalQuery({
  args: { productName: v.string() },
  handler: async (ctx, args) => {
    const items = await ctx.db.query("inventory").collect();

    // Fuzzy match — product name might not match exactly
    return items.find((i) =>
      i.productName.toLowerCase().includes(args.productName.toLowerCase()) ||
      args.productName.toLowerCase().includes(i.productName.toLowerCase())
    ) || null;
  },
});

export const updateStockFromBFSuma = internalMutation({
  args: {
    inventoryId: v.id("inventory"),
    productName: v.string(),
    inStock: v.boolean(),
    stockCount: v.optional(v.number()),
    source: v.string(),
  },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.inventoryId);
    if (!item) return;

    const newStatus = args.inStock ? "in_stock" : "out_of_stock";
    const wentOos = !args.inStock && item.status !== "out_of_stock";

    await ctx.db.patch(args.inventoryId, {
      status: newStatus,
      // If we got a stock count from BF Suma, use it to update quantity
      ...(args.stockCount !== null && args.stockCount !== undefined
        ? { quantity: args.stockCount }
        : {}),
      updatedAt: Date.now(),
    });

    // STOCK CHECK-IN TRIGGER (owner's flow): the moment a tracked product
    // goes OOS, flag every distributor still actively promoting it. The
    // stock-check-in cron then asks them via WhatsApp whether they hold
    // physical stock — YES keeps it live, NO swaps the AI's product. Only a
    // TRANSITION marks pending (a daily re-sync of an already-OOS product
    // must not re-flag everyone).
    if (wentOos) {
      const promoters = await ctx.db
        .query("distributorProducts")
        .withIndex("by_product", (q: any) => q.eq("productId", item.productId))
        .collect();
      for (const dp of promoters) {
        if (!dp.isActive || dp.hasPhysicalStock || dp.stockCheckPending) continue;
        await ctx.db.patch(dp._id, {
          stockCheckPending: true,
          lastStockCheckAt: Date.now(),
        });
      }
    }

    return { updated: true, newStatus };
  },
});

export const logStockChangeEvent = internalMutation({
  args: {
    productName: v.string(),
    previousStatus: v.string(),
    newStatus: v.string(),
    source: v.string(),
    details: v.string(),
  },
  handler: async (ctx, args) => {
    // Log the change for audit trail
    // This could be a separate table, but for now we log to console
    console.log(
      `[STOCK CHANGE] ${args.productName}: ${args.previousStatus} → ${args.newStatus} (source: ${args.source}, details: ${args.details})`
    );
    return { logged: true };
  },
});

export const storeSyncResult = internalMutation({
  args: {
    results: v.array(v.object({
      product: v.string(),
      inStock: v.boolean(),
      stockCount: v.optional(v.number()),
      changed: v.boolean(),
    })),
    summary: v.object({
      totalChecked: v.number(),
      inStock: v.number(),
      outOfStock: v.number(),
      changed: v.number(),
      timestamp: v.number(),
    }),
  },
  handler: async (ctx, args) => {
    // Store sync results for admin dashboard
    // Could use a dedicated table; for now log to console
    console.log(
      `[BF SUMA SYNC] Checked ${args.summary.totalChecked} products: ` +
      `${args.summary.inStock} in stock, ${args.summary.outOfStock} out of stock, ` +
      `${args.summary.changed} changed`
    );
    return { stored: true };
  },
});

/**
 * Get the current BF Suma stock status for all products.
 * Used by the admin dashboard.
 */
export const getBFSumaStockStatus = query({
  args: {},
  handler: async (_ctx) => {
    return BF_SUMA_PRODUCTS.map((p) => ({
      name: p.name,
      category: p.category,
      slug: p.slug,
      url: `${BF_SUMA_BASE}/${p.path}/${p.slug}`,
    }));
  },
});

/**
 * Manually trigger a stock check for a single product.
 */
export const checkSingleProduct = action({
  args: {
    productSlug: v.string(),
    productPath: v.string(),
    productName: v.string(),
  },
  handler: async (ctx, args) => {
    const stockInfo = await scrapeProductStock(args.productPath, args.productSlug);
    return {
      productName: args.productName,
      inStock: stockInfo.inStock,
      stockCount: stockInfo.stockCount,
      rawText: stockInfo.rawText,
    };
  },
});
