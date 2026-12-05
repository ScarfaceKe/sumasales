import { ConvexError, v } from "convex/values";
import { query, mutation, httpAction } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { api as _api, internal as _internal } from "./_generated/api";
const api = _api as any;
const internal = _internal as any;
import { resolveTier } from "./miniAi";
import { resolveWhatsappDigits, whatsappChatUrl } from "./postCopyPolicy";
import { storefrontProductIds } from "./storeAI";
import { overrideFor, parseStorePrice } from "./storePricePolicy";
import {
  isValidReferralCode,
  normaliseReferralCode,
  normaliseReferralReward,
  referralCodeForStore,
} from "./referralPolicy";

/**
 * Mini Online Store — Premium-only feature
 * - Each premium distributor gets a unique store page
 * - QR code links to the store
 * - Customers see products with "Order Now" → WhatsApp redirect
 * - Shareable via WhatsApp status, printable QR codes
 *
 * OWNER'S LIVE RULE — the store is created at profile setup (username = store
 * link), but its CONTENT EDITS are premium-only. The public storefront lock
 * ("Opening soon" page) lives in storeAI.getStoreAccess via
 * getPublicStoreBySlug/Username; the AI campaigns only arm when unlocked;
 * and the storefront rows cannot be reshaped by a free/basic account here.
 */

/** Premium-only content edit guard shared by create/update. */
async function requireStoreTier(ctx: any, userId: any) {
  const user = await ctx.db.get(userId);
  if (!user || resolveTier(user) !== "premium") {
    // ConvexError, not Error: in production Convex redacts a plain Error body,
    // so the distributor would read "Server Error" instead of the reason.
    throw new ConvexError(
      "Editing your online store is a Premium feature. The storefront link is yours at signup — the catalogue and shop controls open with Premium.",
    );
  }
  return user;
}

function generateSlug(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    + "-" + Math.random().toString(36).slice(2, 6);
}

export const createMiniStore = mutation({
  args: {
    storeName: v.string(),
    storeDescription: v.optional(v.string()),
    businessName: v.optional(v.string()),
    whatsappNumber: v.string(),
    selectedProducts: v.array(v.id("products")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // ─── PREMIUM-ONLY STORE CONTROLS (owner's plan rule) ──────────────────
    // The storefront row is auto-created at profile setup (username = link),
    // but reshaping it — name, description, catalogue — is a premium
    // benefit. Tier is re-resolved from the live user row so a downgrade
    // applies instantly. Trial users keep basic features but not the store.
    await requireStoreTier(ctx, userId);

    // Check if store already exists
    const existing = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const slug = generateSlug(args.storeName);

    if (existing) {
      await ctx.db.patch(existing._id, {
        storeName: args.storeName,
        storeDescription: args.storeDescription,
        businessName: args.businessName,
        whatsappNumber: args.whatsappNumber,
        selectedProducts: args.selectedProducts,
        storeSlug: slug,
        updatedAt: Date.now(),
      });
      return { storeId: existing._id, slug, action: "updated" };
    }

    const storeId = await ctx.db.insert("miniStores", {
      userId,
      storeSlug: slug,
      storeName: args.storeName,
      storeDescription: args.storeDescription,
      businessName: args.businessName,
      whatsappNumber: args.whatsappNumber,
      selectedProducts: args.selectedProducts,
      isActive: true,
      totalViews: 0,
      totalOrders: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    return { storeId, slug, action: "created" };
  },
});

export const updateMiniStore = mutation({
  args: {
    storeName: v.optional(v.string()),
    storeDescription: v.optional(v.string()),
    businessName: v.optional(v.string()),
    whatsappNumber: v.optional(v.string()),
    selectedProducts: v.optional(v.array(v.id("products"))),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // ─── PREMIUM-ONLY STORE CONTROLS (same gate as create) ────────────────
    await requireStoreTier(ctx, userId);

    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    if (!store) throw new Error("Mini store not found");

    const updates: Record<string, any> = { updatedAt: Date.now() };
    if (args.storeName !== undefined) updates.storeName = args.storeName;
    if (args.storeDescription !== undefined) updates.storeDescription = args.storeDescription;
    if (args.businessName !== undefined) updates.businessName = args.businessName;
    if (args.whatsappNumber !== undefined) updates.whatsappNumber = args.whatsappNumber;
    if (args.selectedProducts !== undefined) updates.selectedProducts = args.selectedProducts;
    if (args.isActive !== undefined) updates.isActive = args.isActive;

    await ctx.db.patch(store._id, updates);
    return { storeId: store._id };
  },
});

/**
 * SET THIS SHOP'S PRICE FOR ONE PRODUCT — premium only, this store only.
 *
 * The shared catalogue is never touched: the row lands on `miniStores
 * .priceOverrides` for the signed-in distributor, and only their storefront
 * and their own campaign replies resolve it. An empty price clears the
 * override, so the product goes back to the catalogue price.
 */
export const setStoreProductPrice = mutation({
  args: {
    productId: v.id("products"),
    price: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in to change your store prices.");

    // PREMIUM-ONLY, same gate as every other storefront control.
    await requireStoreTier(ctx, userId);

    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!store) {
      throw new ConvexError(
        "Your online store is still being set up — save your profile first, then set prices.",
      );
    }

    // Only products this shop actually lists may be priced: a stored override
    // for something the store no longer sells is dead weight at best, and it
    // would silently apply again if the product came back.
    const listed = await storefrontProductIds(ctx, store);
    if (!listed.some((id) => id === args.productId)) {
      throw new ConvexError(
        "That product is not on your store — choose your products first, then set its price.",
      );
    }

    const parsed = parseStorePrice(args.price);
    if (!parsed.ok) throw new ConvexError(parsed.reason);

    const others = (store.priceOverrides ?? []).filter(
      (row) => row.productId !== args.productId,
    );
    const next =
      parsed.price === null
        ? others
        : [
            ...others,
            { productId: args.productId, price: parsed.price, updatedAt: Date.now() },
          ];

    await ctx.db.patch(store._id, { priceOverrides: next, updatedAt: Date.now() });
    return { productId: args.productId, price: parsed.price };
  },
});

/**
 * THE PRICE EDITOR'S ROWS — the distributor's own products, catalogue price
 * and their price side by side. Returns `unlocked: false` (never throws) for a
 * non-premium account so the dashboard can explain the upgrade instead of
 * showing a broken button.
 */
export const getStorePriceEditor = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { unlocked: false as const, storeSlug: null, rows: [] };

    const user = await ctx.db.get(userId);
    if (!user || resolveTier(user) !== "premium") {
      return { unlocked: false as const, storeSlug: null, rows: [] };
    }

    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!store) return { unlocked: true as const, storeSlug: null, rows: [] };

    const rows = [];
    for (const pid of await storefrontProductIds(ctx, store)) {
      const product = await ctx.db.get(pid);
      if (!product) continue;
      const own = overrideFor(store.priceOverrides, product._id);
      rows.push({
        productId: product._id,
        name: product.name,
        imageUrl: product.officialPhotoUrl ?? product.imageUrl ?? null,
        cataloguePrice: product.price ?? null,
        // What the shop sells it for right now, and whether that is this
        // shop's own price or still the catalogue's.
        price: own ?? product.price ?? null,
        customPrice: own !== null,
      });
    }

    return { unlocked: true as const, storeSlug: store.storeSlug, rows };
  },
});

export const getMyStore = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!store) return null;

    // THE COUNT IN THE DASHBOARD IS THE ROTATION, not the stored mirror: the
    // chip says "exactly what you chose to sell", so it has to be read from
    // the same place the public shop reads (storefrontProductIds).
    const ids = await storefrontProductIds(ctx, store);
    return { ...store, selectedProducts: ids };
  },
});

export const getStoreByUsername = query({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    // Find user by username
    const user = await ctx.db
      .query("users")
      .withIndex("by_username", (q) => q.eq("username", args.username))
      .first();
    if (!user) return null;

    // Find their mini store
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .first();

    if (!store || !store.isActive) return null;

    // Fetch product details — from the live rotation, so this legacy lookup
    // can never serve the old whole-catalogue mirror. Prices resolve per shop
    // exactly like the public storefront does.
    const products = [];
    for (const pid of await storefrontProductIds(ctx, store)) {
      const product = await ctx.db.get(pid);
      if (product) {
        const own = overrideFor(store.priceOverrides, product._id);
        products.push(own ? { ...product, price: own, customPrice: true } : product);
      }
    }

    return {
      ...store,
      products,
      distributorName: user.name || args.username,
      distributorWhatsapp: store.whatsappNumber,
    };
  },
});

export const getStoreBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_slug", (q) => q.eq("storeSlug", args.slug))
      .first();

    if (!store || !store.isActive) return null;

    // Note: view counting is done via trackProductClick or a separate mutation
    // Queries cannot mutate data in Convex    // Fetch product details — from the live rotation (see storeAI).
    // Prices resolve per shop: this distributor's override first, catalogue
    // price otherwise. `products.price` is never written.
    const products = [];
    for (const pid of await storefrontProductIds(ctx, store)) {
      const product = await ctx.db.get(pid);

      if (product) {
        const own = overrideFor(store.priceOverrides, product._id);
        products.push(own ? { ...product, price: own, customPrice: true } : product);
      }
    }

    return {
      ...store,
      products,
    };
  },
});

export const recordView = mutation({
  args: { storeId: v.id("miniStores") },
  handler: async (ctx, args) => {
    const store = await ctx.db.get(args.storeId);
    if (!store) return;
    await ctx.db.patch(args.storeId, { totalViews: store.totalViews + 1 });
  },
});

/**
 * REFERRAL VISIT — first-party and deduped per browser. The shared link is
 * `/store/:slug?ref=CODE`; only a valid code for THIS store is recorded. No
 * buyer identity leaves the browser; `visitorId` is a random local id.
 */
export const recordReferralVisit = mutation({
  args: {
    storeId: v.id("miniStores"),
    code: v.string(),
    visitorId: v.string(),
  },
  handler: async (ctx, args) => {
    const store = await ctx.db.get(args.storeId);
    if (!store || !store.isActive) return { recorded: false as const };
    const code = normaliseReferralCode(args.code);
    if (!isValidReferralCode(code, store)) return { recorded: false as const };
    const visitorId = args.visitorId.trim().slice(0, 100);
    if (!visitorId) return { recorded: false as const };

    const already = await ctx.db
      .query("referralEvents")
      .withIndex("by_store_visitor_event", (q) =>
        q.eq("storeId", store._id).eq("visitorId", visitorId).eq("event", "visit"),
      )
      .first();
    if (already) return { recorded: false as const };

    await ctx.db.insert("referralEvents", {
      storeId: store._id,
      userId: store.userId,
      referralCode: code,
      event: "visit",
      visitorId,
      createdAt: Date.now(),
    });
    return { recorded: true as const };
  },
});

/** Owner-only copy for the share card. It never changes a storefront price. */
export const updateReferralReward = mutation({
  args: { reward: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new ConvexError("Sign in to edit your referral reward.");
    await requireStoreTier(ctx, userId);
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!store) throw new ConvexError("Your online store is not set up yet.");
    const reward = normaliseReferralReward(args.reward);
    await ctx.db.patch(store._id, {
      referralReward: reward || undefined,
      updatedAt: Date.now(),
    });
    return {
      referralCode: referralCodeForStore(store),
      referralReward: reward,
    };
  },
});

export const trackProductClick = mutation({
  args: {
    storeId: v.id("miniStores"),
    productId: v.id("products"),
    productName: v.string(),
    referrer: v.optional(v.string()),
    campaignCode: v.optional(v.string()),
    referralCode: v.optional(v.string()),
    visitorId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const store = await ctx.db.get(args.storeId);
    if (!store) throw new Error("Store not found");

    // Increment order count
    await ctx.db.patch(args.storeId, {
      totalOrders: store.totalOrders + 1,
      updatedAt: Date.now(),
    });

    // Log the click
    await ctx.db.insert("miniStoreClicks", {
      storeId: args.storeId,
      userId: store.userId,
      productId: args.productId,
      productName: args.productName,
      clickedAt: Date.now(),
      referrer: args.referrer,
      ...(args.campaignCode
        ? { campaignCode: args.campaignCode.trim().slice(0, 80) }
        : {}),
      ...(args.referralCode && isValidReferralCode(args.referralCode, store)
        ? { referralCode: normaliseReferralCode(args.referralCode) }
        : {}),
    });

    // REFERRAL ORDER TAP — a tracked shared link produced a real order tap.
    // It is still intent, never a confirmed order.
    if (args.referralCode && isValidReferralCode(args.referralCode, store)) {
      const code = normaliseReferralCode(args.referralCode);
      await ctx.db.insert("referralEvents", {
        storeId: store._id,
        userId: store.userId,
        referralCode: code,
        event: "order_tap",
        visitorId:
          args.visitorId?.trim().slice(0, 100) || `order_${Date.now().toString(36)}`,
        createdAt: Date.now(),
      });
    }

    // ─── THE CTA: ONE REAL CHAT WITH THIS STORE'S OWNER ──────────────────
    // The store row is the number the distributor edits; the user row is the
    // number they gave at signup. Both are consulted (store first) and a
    // Kenyan local number is normalised to 254… — wa.me rejects a leading 0,
    // so the old digits-only link could hand a customer a dead chat. With no
    // usable number at all, `whatsappUrl` is null and the page says so instead
    // of opening WhatsApp with nobody to talk to.
    const owner = await ctx.db.get(store.userId);
    const digits = resolveWhatsappDigits(
      store.whatsappNumber,
      (owner as { whatsappNumber?: string } | null)?.whatsappNumber,
    );
    const whatsappUrl = digits
      ? whatsappChatUrl(
          digits,
          `Hi! I'm interested in ordering ${args.productName}. I found it on your online store. Can you tell me more?`,
        )
      : null;

    // FAST-REPLY ALERT for the storefront Order Now button. This goes only to
    // the seller's own registered number; the customer still has to press
    // Send in WhatsApp. ONE alert per store per day: visitorId is supplied by
    // the browser, so including it would let an unauthenticated caller spam
    // the seller's WhatsApp by inventing a new visitor for every request.
    if (digits) {
      const today = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
      ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp, {
        to: digits,
        body:
          `⚡ *New storefront order tap*\n\n` +
          `Product: ${args.productName}\n` +
          `Store: ${store.storeName}\n\n` +
          `A customer just tapped Order Now. Keep WhatsApp open and reply while the interest is fresh.`,
        kind: "store_order_tap",
        idempotencyKey: `${digits}:store_order_tap:${store._id}:${today}`,
      });
    }

    return {
      whatsappUrl,
      storeName: store.storeName,
    };
  },
});

export const getStoreStats = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    if (!store) return null;

    const clicks = await ctx.db
      .query("miniStoreClicks")
      .withIndex("by_store", (q) => q.eq("storeId", store._id))
      .collect();

    // Product performance
    const productClicks: Record<string, number> = {};
    clicks.forEach((c) => {
      productClicks[c.productName] = (productClicks[c.productName] || 0) + 1;
    });

    // Click sources
    const sources: Record<string, number> = {};
    clicks.forEach((c) => {
      const src = c.referrer || "direct";
      sources[src] = (sources[src] || 0) + 1;
    });

    return {
      storeId: store._id,
      storeSlug: store.storeSlug,
      totalViews: store.totalViews,
      totalOrders: store.totalOrders,
      conversionRate: store.totalViews > 0
        ? Math.round((store.totalOrders / store.totalViews) * 100)
        : 0,
      productClicks,
      clickSources: sources,
    };
  },
});

/**
 * Public HTTP endpoint: Get store by slug for the public mini store page.
 */
export const getPublicStore = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const slug = url.searchParams.get("slug");

  if (!slug) {
    return new Response(JSON.stringify({ error: "Missing slug" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const store = await ctx.runQuery(api.miniStore.getStoreBySlug, { slug });

  if (!store) {
    return new Response(JSON.stringify({ error: "Store not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  return new Response(JSON.stringify(store), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
});
