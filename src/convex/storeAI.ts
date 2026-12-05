import { v } from "convex/values";
import { internalQuery, internalMutation, mutation, query, httpAction, internalAction } from "./_generated/server";
import { internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as sms.ts / messengerBot.ts.
const internal = _internal as any;
import type { Doc } from "./_generated/dataModel";
import { getAuthUserId } from "@convex-dev/auth/server";
import { premiumGrant, isOwnerAccount } from "./miniAi";
import { getQuotableKnowledge } from "./verifiedKnowledge";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { describeError } from "../lib/friendlyErrors";
import { publicAppUrl } from "./publicUrl";
import {
  resolveWhatsappDigits,
  whatsappChatUrl,
  whatsappLinkFrom,
} from "./postCopyPolicy";
import { applyStorePrices, overrideFor } from "./storePricePolicy";
import {
  defaultReferralReward,
  referralCodeForStore,
} from "./referralPolicy";

/**
 * ONLINE STORE ENGINE — lock + AI generation + OpenReply campaign sync.
 *
 * Business rules (owner's mandate):
 *  1. EVERY account gets an online store (AI-generated branded content).
 *  2. The store is LOCKED unless the account's effective plan is "premium":
 *     - 7-day free trial → basic features only → store stays locked.
 *     - Basic plan → no online store → locked.
 *     - Only an active, paid PREMIUM subscription opens the store.
 *  3. When a distributor connects Instagram, ALL product campaigns for ONLY
 *     the products they selected are provisioned into the central OpenReply
 *     instance (MIT fork endpoint), and re-synced on every catalog or
 *     selection change and on plan upgrades/downgrades.
 *  4. Campaign DMs carry full product knowledge: price, benefits,
 *     disadvantages (who should avoid), how to take it, when to take it.
 *  5. The store link is only included in DMs while the store is unlocked —
 *     locked accounts' campaigns are created INACTIVE and without links.
 *  6. When OpenReply captures an interested customer (DM sent / phone number
 *     received), the webhook here inserts a lead and ships a WhatsApp
 *     summary to the distributor's registered number — same flow as the
 *     Facebook/TikTok lead engine.
 */

// ─── Store lock (single source of truth) ─────────────────────────────────────

export const getStoreAccess = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return { unlocked: false, reason: "no_user" as const, plan: "free" as const };

    const now = Date.now();
    const plan = user.subscriptionPlan || "free";
    const isTrialActive =
      !!user.trialStartedAt && !user.trialEndedAt && now < user.trialStartedAt + 7 * 24 * 60 * 60 * 1000;
    const isSubscriptionActive = !!user.subscriptionExpiresAt && now < user.subscriptionExpiresAt;

    // INNER CIRCLE (owner's rule): members get premium features by default —
    // free, forever, no payment record — unless the owner suspends them via
    // the admin kill switch. This override lives HERE, in the same single
    // source of truth the store lock and the TikTok premium gate read, so
    // every premium feature simply opens for members.
    if (premiumGrant(user)) {
      // The innerCircle flag is surfaced so per-feature gates that read plan
      // directly (auto-post limits, caption links, AI usage) can honor the
      // owner's promo rule from the same source of truth. premiumGrant also
      // covers the owner's OWN comped accounts, so they unlock the store with
      // no payment record and no code — exactly like a member.
      return { unlocked: true, reason: "inner_circle" as const, plan: "premium" as const, innerCircle: true as const };
    }

    // Premium (paid AND active) is the ONLY other plan with a live online store.
    const unlocked = isSubscriptionActive && plan === "premium";

    const reason = unlocked
      ? "active"
      : user.innerCircle && !user.innerCircle.active && !isOwnerAccount(user)
        ? "inner_circle_suspended"
        : plan === "premium"
          ? "subscription_expired"
          : isTrialActive
            ? "trial_basic_only"
            : plan === "basic"
              ? "basic_no_store"
              : "free_no_store";

    return { unlocked, reason, plan, innerCircle: false as const };
  },
});

/** Auth'd helper for dashboard UIs ("is MY store live, and if not, why?"). */
export const getMyStoreAccess = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { unlocked: false, reason: "signed_out" as const, plan: "free" as const };
    return await ctx.runQuery(internal.storeAI.getStoreAccess, { userId });
  },
});

export const _getZernioConnectionId = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const conn = await ctx.db
      .query("zernioConnections")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    return conn?._id ?? null;
  },
});

/**
 * Shared per-distributor campaign definitions — the single source of truth
 * consumed by BOTH delivery paths: the OpenReply fork sync (payload builder)
 * and the direct-Zernio path (zernioConnect.ts live keyword matching). Plan
 * gating (free=off, basic=WhatsApp, premium=WhatsApp+store) is baked in here
 * so the two paths can never drift.
 */
export const _getKeywordCampaigns = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return null;
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    if (!store) return null;
    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: args.userId });
    // Effective-plan engagement gate (consistent with the Facebook lane):
    //   paid basic / paid premium / Inner Circle member (promo) / active trial
    //   all engage. FREE and expired stay silent — posting tools only.
    // Inner Circle is read through getStoreAccess so this gate can never
    // drift from the owner's promo rule or the store lock.
    const userPlan = user.subscriptionPlan || "free";
    const isEngaged =
      access.innerCircle ||
      userPlan === "basic" ||
      userPlan === "premium" ||
      access.reason === "trial_basic_only";
    if (!isEngaged) return null;
    const storeUrl = access.unlocked ? `${publicAppUrl()}/store/${store.storeSlug}` : null;
    // Shop row first, registration number second, normalised to the 254…
    // shape wa.me accepts — a local "0722…" used to build a dead link.
    const whatsappLink = whatsappLinkFrom(store.whatsappNumber, user.whatsappNumber);
    const distributorName = user.name || store.storeName;

    const items: {
      key: string;
      productName: string;
      price: string | null;
      keywords: string[];
      dmMessage: string;
      publicReply: string;
      whatsappLink: string | null;
      storeUrl: string | null;
    }[] = [];

    // DM replies exist for the products this distributor actually sells.
    for (const pid of await storefrontProductIds(ctx, store)) {
      const p = await ctx.db.get(pid);
      if (!p) continue;
      // THIS SHOP'S price, not the bare catalogue number: a customer who taps
      // through from the DM must land on the same amount the DM quoted.
      const own = overrideFor(store.priceOverrides, p._id);
      const priced = own ? { ...p, price: own } : p;
      const words = p.name.split(/[\s\-–—/]+/).filter((w) => w.length > 2);
      const keywords = Array.from(new Set([
        p.name,
        ...words.slice(0, 3),
        `${p.name} price`,
        `${p.name} bei`,
      ])).map((k) => k.toUpperCase());
      items.push({
        key: `product-${pid}`,
        productName: p.name,
        price: priced.price ?? null,
        keywords,
        dmMessage: buildProductDm(priced, storeUrl, distributorName, whatsappLink),
        publicReply: "Check your DM 📩 I just sent you the full details!",
        whatsappLink,
        storeUrl,
      });
    }
    return { items, storeUrl, whatsappLink, distributorName };
  },
});

// ─── Store front data with lock state (public pages) ────────────────────────

/**
 * WHICH PRODUCTS THE PUBLIC SHOP SHOWS — resolved at READ time.
 *
 * The rotation the distributor chose (`distributorProducts`, active rows, in
 * the order they picked them) is the source of truth. `miniStores
 * .selectedProducts` is only a mirror, kept in step by
 * `syncStorefrontSelection` when a selection changes. Reading the rotation
 * here as well means a shop can never show the old catalogue — not after a
 * missed sync, not for a row written before the mirror existed, not after an
 * admin edit. A distributor who has not chosen yet keeps the signup fallback
 * (the full catalogue), which their store cannot show anyway until premium.
 */
export async function storefrontProductIds(
  ctx: any,
  store: Doc<"miniStores">,
): Promise<Doc<"products">["_id"][]> {
  const active = await ctx.db
    .query("distributorProducts")
    .withIndex("by_user_active", (q: any) =>
      q.eq("userId", store.userId).eq("isActive", true),
    )
    .collect();
  if (active.length === 0) return store.selectedProducts;
  return active
    .slice()
    .sort((a: any, b: any) => a.selectedAt - b.selectedAt)
    .map((row: any) => row.productId as Doc<"products">["_id"]);
}

/**
 * WHO A CUSTOMER ACTUALLY TALKS TO.
 *
 * The public catalogue (/shop, /product/:id) used to send buyers to a
 * PLATFORM sales line read from `SALES_WHATSAPP_NUMBER` — a number no
 * distributor owns and which, when unset, left those pages with no CTA at all.
 * The owner's rule is the opposite: a buyer chats with the DISTRIBUTOR who
 * sells that product, on the number that distributor gave at registration
 * (`users.whatsappNumber`, mirrored to the shop's own `whatsappNumber` when
 * they edit it).
 *
 * So a "seller" here is: an OPEN storefront (active + premium/inner-circle)
 * whose live rotation contains the product, and which has a usable number.
 * Best viewed shop first; a shop with no number is not a seller, because a
 * wa.me link with nobody to talk to is not an order.
 */
export type ProductSeller = {
  storeSlug: string;
  storeName: string;
  distributorName: string;
  /** wa.me base (no ?text=) for THIS distributor's own number. */
  chatBaseUrl: string;
  totalViews: number;
};

/** Build one seller chat link from a store row (null when it has no number). */
async function sellerFromStore(
  ctx: any,
  store: Doc<"miniStores">,
): Promise<ProductSeller | null> {
  const user: Doc<"users"> | null = await ctx.db.get(store.userId);
  const access = await ctx.runQuery(internal.storeAI.getStoreAccess, {
    userId: store.userId,
  });
  if (!access.unlocked) return null;
  // The shop's number first (a distributor may have set a business line),
  // then the one they typed at registration.
  const digits = resolveWhatsappDigits(store.whatsappNumber, user?.whatsappNumber);
  if (!digits) return null;
  return {
    storeSlug: store.storeSlug,
    storeName: store.storeName,
    distributorName: user?.name || store.storeName,
    chatBaseUrl: `https://wa.me/${digits}`,
    totalViews: store.totalViews ?? 0,
  };
}

/**
 * The open shops that sell `productId`, best first. Bounded reads: the
 * by_product index returns every distributor carrying the product, and each
 * candidate costs one store + one user read.
 */
async function openSellersForProduct(
  ctx: any,
  productId: Doc<"products">["_id"],
): Promise<ProductSeller[]> {
  const rows = await ctx.db
    .query("distributorProducts")
    .withIndex("by_product", (q: any) => q.eq("productId", productId))
    .take(50);

  const sellers: ProductSeller[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row.isActive || seen.has(row.userId)) continue;
    seen.add(row.userId);
    const store: Doc<"miniStores"> | null = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q: any) => q.eq("userId", row.userId))
      .first();
    if (!store || !store.isActive) continue;
    // The storefront must still carry the product (a rotation edit can leave a
    // deactivated row behind).
    const ids = await storefrontProductIds(ctx, store);
    if (!ids.some((id: any) => id === productId)) continue;
    const seller = await sellerFromStore(ctx, store);
    if (seller) sellers.push(seller);
  }

  sellers.sort((a, b) => b.totalViews - a.totalViews || a.storeName.localeCompare(b.storeName));
  return sellers;
}

/**
 * The shops a buyer can message right now, best first — the /shop page's
 * "chat with a distributor" strip. Every entry is that distributor's own
 * number, never a platform line.
 */
export const getOpenStorefronts = query({
  args: {},
  handler: async (ctx) => {
    const stores = await ctx.db.query("miniStores").take(100);
    const sellers: (ProductSeller & { productCount: number })[] = [];
    for (const store of stores) {
      if (!store.isActive) continue;
      const seller = await sellerFromStore(ctx, store);
      if (!seller) continue;
      const ids = await storefrontProductIds(ctx, store);
      sellers.push({ ...seller, productCount: ids.length });
    }
    sellers.sort((a, b) => b.totalViews - a.totalViews || a.storeName.localeCompare(b.storeName));
    return sellers.slice(0, 8);
  },
});

/**
 * PUBLIC STORE DIRECTORY — every open Premium storefront, not just the eight
 * featured ones. Search/category/location filtering happens client-side so a
 * buyer can browse without a server round-trip per keystroke. Only open,
 * unlocked stores appear; a locked or expired shop is not advertised.
 */
export const listPublicStores = query({
  args: {},
  handler: async (ctx) => {
    const stores = await ctx.db.query("miniStores").take(200);
    const rows: Array<{
      storeSlug: string;
      storeName: string;
      businessName?: string;
      description?: string;
      tagline?: string;
      location?: string;
      productCount: number;
      categories: string[];
      referralCode: string;
      referralReward: string;
      totalViews: number;
    }> = [];

    for (const store of stores) {
      if (!store.isActive) continue;
      const access = await ctx.runQuery(internal.storeAI.getStoreAccess, {
        userId: store.userId,
      });
      if (!access.unlocked) continue;

      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q: any) => q.eq("userId", store.userId))
        .first();
      const productIds = await storefrontProductIds(ctx, store);
      const products: Doc<"products">[] = [];
      for (const productId of productIds.slice(0, 30)) {
        const product = await ctx.db.get(productId);
        if (product) products.push(product);
      }
      const categories = [...new Set(products.map((p) => p.category).filter(Boolean))];
      const businessName = profile?.businessName?.trim() || undefined;
      const location =
        [profile?.city?.trim(), profile?.country?.trim()]
          .filter(Boolean)
          .join(", ") || undefined;
      rows.push({
        storeSlug: store.storeSlug,
        storeName: store.storeName,
        businessName,
        description:
          store.storeDescription?.trim() ||
          `Genuine BF Suma supplements from ${businessName ?? store.storeName}${
            location ? ` in ${location}` : ""
          }.`,
        tagline: store.aiTagline,
        location,
        productCount: productIds.length,
        categories,
        referralCode: referralCodeForStore(store),
        referralReward:
          store.referralReward?.trim() || defaultReferralReward(),
        totalViews: store.totalViews ?? 0,
      });
    }

    rows.sort((a, b) => b.totalViews - a.totalViews || a.storeName.localeCompare(b.storeName));
    return rows.slice(0, 100);
  },
});

/**
 * The distributors who actually stock one product, for /product/:id. Empty
 * means nobody is selling it right now — the page then shows no order CTA
 * rather than a chat with nobody.
 *
 * `storeSlug` pins the page to the shop the buyer came from. A product opened
 * from Samuel's shop must keep Samuel as the only seller, even when another
 * distributor has more views; otherwise the order button can quietly send the
 * sale to somebody else. A pinned shop that does not carry the product (or is
 * locked) returns nobody — never a different seller.
 */
export const getProductSellers = query({
  args: { productId: v.id("products"), storeSlug: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (args.storeSlug) {
      const store: Doc<"miniStores"> | null = await ctx.db
        .query("miniStores")
        .withIndex("by_slug", (q: any) => q.eq("storeSlug", args.storeSlug))
        .first();
      if (!store || !store.isActive) return { sellers: [], count: 0 };
      const ids = await storefrontProductIds(ctx, store);
      if (!ids.some((id: any) => id === args.productId)) {
        return { sellers: [], count: 0 };
      }
      const seller = await sellerFromStore(ctx, store);
      return { sellers: seller ? [seller] : [], count: seller ? 1 : 0 };
    }

    const sellers = await openSellersForProduct(ctx, args.productId);
    return { sellers: sellers.slice(0, 3), count: sellers.length };
  },
});

async function storeWithLock(
  ctx: any,
  store: Doc<"miniStores"> | null,
  extra: { products: Doc<"products">[]; distributorName?: string; distributorWhatsapp?: string },
) {
  if (!store || !store.isActive) return null;
  const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: store.userId });
  // THE STOREFRONT'S ORDER CTA, built server-side so the page never has to
  // guess a number: the store's own number first, then the one given at
  // signup, normalised to the 254… shape wa.me accepts. Null when neither
  // exists — the page then offers no WhatsApp button instead of a dead link.
  const owner = await ctx.db.get(store.userId);
  const orderDigits = resolveWhatsappDigits(
    store.whatsappNumber,
    (owner as { whatsappNumber?: string } | null)?.whatsappNumber,
  );
  const orderWhatsappUrl = orderDigits
    ? whatsappChatUrl(
        orderDigits,
        `Hi! I'd like to order from ${store.storeName}. Can you help me?`,
      )
    : null;

  // LOCAL SEO: the business name and town a buyer would use on Google live on
  // the owner's profile, not on the store row. Read them here so every public
  // storefront (and its structured data) uses the same NAP details without a
  // second profile query on the client.
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_user", (q: any) => q.eq("userId", store.userId))
    .first();
  const city = profile?.city?.trim();
  const country = profile?.country?.trim();
  const location = [city, country].filter(Boolean).join(", ");
  const businessName =
    store.businessName?.trim() || profile?.businessName?.trim() || undefined;
  // The Google listing can be saved on the store (a shop-specific profile) or
  // on the owner's profile (the default for every storefront they run). Keep
  // the same store-first fallback as businessName so a saved listing actually
  // reaches the page and its structured data.
  const googleBusinessUrl =
    store.googleBusinessUrl?.trim() || profile?.googleBusinessUrl?.trim() || undefined;
  const googlePlaceId =
    store.googlePlaceId?.trim() || profile?.googlePlaceId?.trim() || undefined;
  const storeDescription =
    store.storeDescription?.trim() ||
    `Genuine BF Suma supplements from ${businessName ?? store.storeName}${
      location ? ` in ${location}` : ""
    }. Order on WhatsApp and confirm delivery and payment with the shop.`;

  if (!access.unlocked) {
    // Locked: reveal only branding — never products, never links.
    return {
      locked: true,
      lockReason: access.reason as string | null,
      plan: access.plan,
      _id: store._id,
      storeSlug: store.storeSlug,
      storeName: store.storeName,
      storeDescription: undefined as string | undefined,
      businessName: undefined as string | undefined,
      aiTagline: store.aiTagline,
      // products comes from `extra` — always [] when locked.
      ...extra,
    };
  }

  return {
    locked: false,
    lockReason: null as string | null,
    plan: access.plan,
    orderWhatsappUrl,
    // The digits behind that CTA, so the shopfront can show the buyer WHO the
    // chat opens with ("You're messaging Betinah Kimote · +254 720 754 565")
    // instead of a mystery tab. Never present on a locked store.
    orderWhatsappDigits: orderDigits,
    distributorName:
      (owner as { name?: string } | null)?.name || store.storeName,
    distributorWhatsapp: (owner as { whatsappNumber?: string } | null)?.whatsappNumber ?? null,
    // REFERRAL LOOP: deterministic from this store row, so every existing
    // shop can share a tracked link without a migration.
    referralCode: referralCodeForStore(store),
    referralReward:
      store.referralReward?.trim() || defaultReferralReward(),
    ...store,
    ...extra,
    // Placed after the store spread so the profile fallback is not overwritten
    // by the (often absent) fields on older store rows.
    businessName,
    storeDescription,
    location: location || undefined,
    googleBusinessUrl,
    googlePlaceId,
  };
}

export const getPublicStoreByUsername = query({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_username", (q) => q.eq("username", args.username))
      .first();
    if (!user) return null;
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .first();
    if (!store) return null;

    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: store.userId });
    // Prices resolve per shop (catalogue price otherwise) — a locked store
    // still gets an empty list, never someone else's catalogue.
    const products: Doc<"products">[] = [];
    if (access.unlocked) {
      // EXACTLY what this distributor chose to sell — read live.
      for (const pid of await storefrontProductIds(ctx, store)) {
        const p = await ctx.db.get(pid);
        if (p) products.push(p);
      }
    }
    // distributorWhatsapp / distributorName now come from storeWithLock, which
    // resolves them (and the digits behind the order CTA) in one place.
    return await storeWithLock(ctx, store, {
      products: applyStorePrices(products, store.priceOverrides),
      distributorName: user.name || args.username,
    });
  },
});

export const getPublicStoreBySlug = query({
  args: { slug: v.string() },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_slug", (q) => q.eq("storeSlug", args.slug))
      .first();
    if (!store) return null;

    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: store.userId });
    const products: Doc<"products">[] = [];
    if (access.unlocked) {
      // EXACTLY what this distributor chose to sell — read live.
      for (const pid of await storefrontProductIds(ctx, store)) {
        const p = await ctx.db.get(pid);
        if (p) products.push(p);
      }
    }
    return await storeWithLock(ctx, store, {
      products: applyStorePrices(products, store.priceOverrides),
    });
  },
});

// ─── AI store content generation ─────────────────────────────────────────────

/** Build the campaign DM body for one product (deterministic, always complete). */
export function buildProductDm(p: Doc<"products">, storeUrl: string | null, distributorName: string, whatsappLink: string | null): string {
  const lines: string[] = [];
  lines.push(`✅ *${p.name}*${p.price ? ` — ${p.price}` : ""}`);
  if (p.benefits.length > 0) {
    lines.push(`\n*Benefits:* ${p.benefits.slice(0, 4).join(", ")}`);
  }
  // VERIFIED TABLE ONLY. This DM is sent verbatim — there is no model here
  // that could decline, so a dose read off the product row is an AI-recalled
  // guess delivered to a customer as an instruction.
  const verified = getQuotableKnowledge(p.name, p);
  if (verified) {
    lines.push(`\n*How to take:* ${verified.howToTake} — ${verified.dosage} (${verified.whenToUse})`);
    if (verified.safety.length > 0) {
      lines.push(`\n⚠️ *Please note:* ${verified.safety.join("; ")}`);
    }
  } else {
    // Unverified: say so, and say it to the CUSTOMER rather than inventing.
    lines.push(
      "\nℹ️ *Usage:* ask the distributor for the exact dose and timing — " +
        "we'll confirm before you take it.",
    );
  }
  if (p.description) lines.push(`\n_${p.description.slice(0, 180)}_`);
  lines.push(`\nWant yours? Reply with your phone number 📲 and ${distributorName} will reserve it for you — pay on delivery.`);
  if (whatsappLink) lines.push(`\n💬 Fastest: chat on WhatsApp → ${whatsappLink}`);
  // Store link ONLY ever present for premium (basic/free never get one here —
  // and the fork's scrubStoreUrls enforces it again at send time).
  if (storeUrl) lines.push(`\n🛒 Or order online, delivered to your door → ${storeUrl}`);
  return lines.join("\n");
}

export const generateStoreContent = internalAction({
  args: {
    storeId: v.id("miniStores"),
    // Stated by the caller, not read from a session: this runs on the
    // scheduler, which has no user. Being internal is what stops a browser
    // from claiming to be anyone.
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const store = await ctx.runQuery(internal.storeAI._getStoreForGeneration, { storeId: args.storeId });
    if (!store) return { success: false, error: "Store not found" };
    if (store.userId !== args.userId) {
      throw new Error("That store belongs to another account.");
    }
    if (!store) return { success: false, error: "Store not found" };

    const products: Doc<"products">[] = store.products;
    const { storeName } = store;
    if (products.length === 0) return { success: false, error: "No products selected yet" };

    const catalogSummary = products
      .slice(0, 45)
      .map((p) => `- ${p.name} (${p.category}): ${p.benefits.slice(0, 3).join(", ")}`)
      .join("\n");

    // ── AI layer (optional) ──
    let tagline = "Genuine BF Suma supplements, delivered to your door.";
    let heroLine = `Shop ${storeName} — original products, pay on delivery, countrywide riders.`;
    let blurbs = products.slice(0, 45).map((p) => ({
      productId: p._id,
      blurb: p.benefits[0] ? `${p.name} — ${p.benefits[0]}.` : `${p.name} — your daily wellness partner.`,
    }));
    let source: "ai" | "template" = "template";

    try {
      const apiKey = process.env.GOOGLE_API_KEY;
      if (!apiKey) throw new Error("GOOGLE_API_KEY not configured");
      const genAI = new GoogleGenerativeAI(apiKey);
      const model = genAI.getGenerativeModel({
        model: "gemini-3.8-flash",
        generationConfig: { temperature: 0.7, maxOutputTokens: 900 },
      });
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Gemini API timeout")), 25_000),
      );
        // AI COST GUARD — refuse to spend past the budget (kill switch / daily caps),
        // then record the attempted call (conservative: failures still count).
        await ctx.runQuery(internal.aiBudget.preflightGate, { userId: (args as any).userId ?? undefined });
        await ctx.runMutation(internal.aiBudget.recordSpend, { userId: (args as any).userId ?? undefined, calls: 1 });
      const result = await Promise.race([
        model.generateContent({
          contents: [
            {
              role: "user",
              parts: [{
                text: `You write storefront copy for a Kenyan BF Suma supplements distributor named "${storeName}".

Their selected products:
${catalogSummary}

COMPLIANCE: wellness framing only — never claim to cure/treat disease.

Return ONLY valid JSON:
{"tagline": "<max 8 words, warm, trustworthy>",
 "heroLine": "<max 20 words: genuine products, pay on delivery, countrywide delivery, M-Pesa welcome>",
 "blurbs": [{"name": "<exact product name>", "blurb": "<max 18 words: who it helps + the key benefit>"}]}

One blurb per listed product. Kenyan English, friendly not salesy.`,
              }],
            },
          ],
        }),
        timeoutPromise,
      ]);
      const text = result.response.text()?.trim() ?? "";
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as {
          tagline?: string;
          heroLine?: string;
          blurbs?: { name: string; blurb: string }[];
        };
        if (parsed.tagline) tagline = parsed.tagline.slice(0, 80);
        if (parsed.heroLine) heroLine = parsed.heroLine.slice(0, 160);
        if (Array.isArray(parsed.blurbs) && parsed.blurbs.length > 0) {
          const byName = new Map(products.map((p) => [p.name.toLowerCase(), p._id]));
          const mapped = parsed.blurbs
            .map((b) => {
              const productId = byName.get((b.name ?? "").toLowerCase());
              return productId ? { productId, blurb: (b.blurb ?? "").slice(0, 200) } : null;
            })
            .filter((x): x is { productId: typeof products[number]["_id"]; blurb: string } => !!x && x.blurb.length > 0);
          if (mapped.length > 0) blurbs = mapped;
        }
        source = "ai";
      } else {
        throw new Error("No JSON in AI response");
      }
    } catch (err) {
      console.warn("[storeAI] generation fell back to template:", describeError(err).title);
    }

    await ctx.runMutation(internal.storeAI.markStoreContent, {
      storeId: args.storeId,
      tagline,
      heroLine,
      blurbs,
      source,
    });
    return { success: true, source };
  },
});

export const _getStoreForGeneration = internalQuery({
  args: { storeId: v.id("miniStores") },
  handler: async (ctx, args) => {
    const store = await ctx.db.get(args.storeId);
    if (!store) return null;
    const products: Doc<"products">[] = [];
    // Only the products this distributor sells get store copy — the shop is
    // their own rotation, never the whole catalogue.
    for (const pid of await storefrontProductIds(ctx, store)) {
      const p = await ctx.db.get(pid);
      if (p) products.push(p);
    }
    return { storeName: store.storeName, products, userId: store.userId };
  },
});

export const markStoreContent = internalMutation({
  args: {
    storeId: v.id("miniStores"),
    tagline: v.string(),
    heroLine: v.string(),
    blurbs: v.array(v.object({ productId: v.id("products"), blurb: v.string() })),
    source: v.union(v.literal("ai"), v.literal("template")),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.storeId, {
      aiTagline: args.tagline,
      aiHeroLine: args.heroLine,
      aiProductBlurbs: args.blurbs,
      aiGeneratedAt: Date.now(),
      aiSource: args.source,
    });
    return { success: true };
  },
});

/** Regenerate from the dashboard (owner action). */
export const regenerateMyStoreContent = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not signed in");
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!store) throw new Error("No store found — complete profile setup first");
    await ctx.scheduler.runAfter(0, internal.storeAI.generateStoreContent, {
      storeId: store._id,
      userId,
    });
    return { success: true, storeId: store._id };
  },
});

/** Fire-and-forget generation for brand-new stores (called at profile setup). */
export const _scheduleGenerationForUser = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    if (!store) return { scheduled: false };
    await ctx.scheduler.runAfter(0, internal.storeAI.generateStoreContent, {
      storeId: store._id,
      userId: args.userId,
    });
    return { scheduled: true, storeId: store._id };
  },
});

// ─── OpenReply campaign sync ─────────────────────────────────────────────────

/**
 * Build the full campaign set for one distributor from ONLY their selected
 * products. Campaigns are ACTIVE only when the store is unlocked (premium);
 * otherwise they are provisioned inactive so the moment payment clears the
 * same payload re-activates them — and the store link only ships when live.
 */
export const _buildCampaignSyncPayload = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return null;
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    if (!store) return null;

    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: args.userId });
    const igAccount = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_user_platform", (q) => q.eq("userId", args.userId).eq("platform", "instagram"))
      .first();

    const storeUrl = access.unlocked
      ? `${publicAppUrl()}/store/${store.storeSlug}`
      : null;

    // 3-TIER PLAN MACHINE (owner's mandate):
    //  - free  → posting tools only. NO campaigns provisioned at all
    //    (no auto-replies, no DMs ever) → campaign sync is skipped.
    //  - basic → paid: auto-replies + DMs ON, WhatsApp link only. The online
    //    store doesn't exist for them (access.unlocked is already false).
    //  - premium → auto-replies + DMs ON, WhatsApp AND online-store links in
    //    every DM — the commenter chooses which to tap.
    const userPlan = user.subscriptionPlan || "free";
    if (userPlan !== "basic" && userPlan !== "premium") {
      return null; // free/trial: posting only — never provision campaigns
    }
    const whatsappLink = whatsappLinkFrom(store.whatsappNumber, user.whatsappNumber);

    const distributorName = user.name || store.storeName;
    const campaigns: {
      key: string;
      name: string;
      keywords: string[];
      dmMessage: string;
      publicReplyEnabled: boolean;
      publicReplyMessage: string;
      linkButtons: { label: string; url: string }[];
      requireFollow: boolean;
      // OWNER'S WATCH RULE: never any-post. The fork's comment legs must
      // only ever bind to a post id Sumasales published — `false` keeps
      // OpenReply from watching or replying to hand-made posts. Comment
      // watching lives in Sumasales' own pipeline (posts.isSystemPost gate).
      matchAnyPost: boolean;
    }[] = [];

    // Campaigns follow the rotation: the AI answers for what THIS distributor
    // sells, which is exactly what their shop shows.
    const rotation = await storefrontProductIds(ctx, store);
    for (const pid of rotation) {
      const p = await ctx.db.get(pid);
      if (!p) continue;
      const own = overrideFor(store.priceOverrides, p._id);
      const priced = own ? { ...p, price: own } : p;

      // Keywords: product name + common shorthands + how real people actually
      // ask. The fork's matcher folds diacritics/case, so mixed-typo variants
      // still hit.
      const words = p.name.split(/[\s\-–—/]+/).filter((w) => w.length > 2);
      const keywords = Array.from(new Set([
        p.name,
        ...words.slice(0, 3),
        `${p.name} price`,
        `${p.name} bei`,
      ])).map((k) => k.toUpperCase());

      campaigns.push({
        key: `product-${pid}`,
        name: `[sumasales] ${p.name}`,
        keywords,
        dmMessage: buildProductDm(priced, storeUrl, distributorName, whatsappLink),
        publicReplyEnabled: true,
        publicReplyMessage: "Check your DM 📩 I just sent you the full details!",
        linkButtons: [
          ...(whatsappLink ? [{ label: "💬 Chat on WhatsApp", url: whatsappLink }] : []),
          ...(storeUrl ? [{ label: `🛒 Order ${p.name.split(" ").slice(0, 3).join(" ")}`, url: storeUrl }] : []),
        ],
        requireFollow: false,
        matchAnyPost: false,
      });
    }

    // Generic catch-all campaigns.
    const catalogLines: string[] = [];
    for (const pid of rotation.slice(0, 12)) {
      const p = await ctx.db.get(pid);
      if (p) {
        const own = overrideFor(store.priceOverrides, p._id);
        const price = own ?? p.price;
        catalogLines.push(`• ${p.name}${price ? ` — ${price}` : ""}`);
      }
    }
    campaigns.push({
      key: "catalog",
      name: "[sumasales] Full catalog request",
      // How humans ask for a price list — English, Swahili, Sheng, and
      // common short hands. The fork's matcher is Unicode-safe, so these hit
      // even with emojis/punctuation mixed in.
      keywords: ["PRICE", "PRICES", "BEI", "BEBA", "CATALOG", "KATALOG", "LIST", "INFO", "DETAILS", "MAELEZO", "HOW MUCH", "NGAPI", "COST"],
      dmMessage: [
        `Hi! 👋 Here's what I currently stock (all genuine BF Suma):`,
        "",
        ...catalogLines,
        "",
        `Ask me about any product by name and I'll send you full details, or reply with your phone number and ${distributorName} will call you.`,
      ].join("\n"),
      publicReplyEnabled: true,
      publicReplyMessage: "Check your DM 📩",
      linkButtons: [
        ...(whatsappLink ? [{ label: "💬 Chat on WhatsApp", url: whatsappLink }] : []),
        ...(storeUrl ? [{ label: "🛒 View my store", url: storeUrl }] : []),
      ],
      requireFollow: false,
      matchAnyPost: false,
    });

    campaigns.push({
      key: "followup-close",
      name: "[sumasales] Phone capture",
      // Buying-intent words — they're READY, so this DM is short and asks for
      // the number; WhatsApp link included for premium-style immediacy.
      keywords: ["ORDER", "BUY", "BUYING", "YES", "I WANT", "NATAKA", "NAWEZA", "NIONESHE", "AVAILABLE", "IPO", "IN STOCK", "DELIVER", "PAY"],
      dmMessage: [
        `Awesome! 🎉 ${distributorName} will sort you out.`,
        "",
        `Reply here with your phone number 📲 and location, and you'll get a call to arrange payment on delivery.`,
        ...(whatsappLink ? [`\nPrefer chatting? WhatsApp us instantly: ${whatsappLink}`] : []),
      ].join("\n"),
      publicReplyEnabled: false,
      publicReplyMessage: "",
      linkButtons: whatsappLink ? [{ label: "💬 WhatsApp us now", url: whatsappLink }] : [],
      requireFollow: false,
      matchAnyPost: false,
    });

    return {
      workspaceRef: args.userId,
      instagramAccountRef: igAccount?.platformUserId ?? null,
      instagramUsername: igAccount?.accountName ?? null,
      // Campaigns run for every PAID plan; only the store link is premium-locked.
      active: true,
      storeLocked: !access.unlocked,
      storeUrl,
      plan: userPlan,
      dmMode: userPlan === "premium" ? "whatsapp_and_store" : "whatsapp_only",
      distributor: {
        name: distributorName,
        whatsappNumber: store.whatsappNumber,
      },
      campaigns,
    };
  },
});

export const syncOpenReplyCampaigns = internalAction({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    // Distributors connected via the one-key Zernio flow don't use the OpenReply
    // fork at all — their comment/DM pipeline runs through zernioConnect.ts.
    // Skip here so a product change triggers a live Zernio re-arming instead
    // of pointless fork calls (that re-arming is done inline below).
    const zc = await ctx.runQuery(internal.storeAI._getZernioConnectionId, { userId: args.userId });
    if (zc) {
      const n = await ctx.runAction(internal.zernioConnect._resyncAllAccounts, { userId: args.userId });
      return { success: true, via: "zernio" as const, accountsArmed: n };
    }

    const payload = await ctx.runQuery(internal.storeAI._buildCampaignSyncPayload, { userId: args.userId });
    if (!payload) return { success: false, skipped: true, reason: "no_store" as const };

    const openReplyUrl = process.env.OPENREPLY_URL;
    const syncSecret = process.env.OPENREPLY_SYNC_SECRET;
    if (!openReplyUrl || !syncSecret) {
      // Not configured yet — everything else keeps working; sync is additive.
      return { success: false, skipped: true, reason: "not_configured" as const, campaignCount: payload.campaigns.length };
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20_000);
      const res = await fetch(`${openReplyUrl.replace(/\/$/, "")}/internal/campaigns/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Sync-Secret": syncSecret,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`OpenReply sync failed (${res.status}): ${body.slice(0, 200)}`);
      }
      const data = (await res.json()) as { created?: number; updated?: number; deactivated?: number };
      return { success: true, ...data, active: payload.active, campaignCount: payload.campaigns.length };
    } catch (err) {
      const friendly = describeError(err);
      console.warn("[storeAI] OpenReply sync error:", friendly.title);
      return { success: false, skipped: false, error: friendly.title, campaignCount: payload.campaigns.length };
    }
  },
});

/**
 * Session-authenticated trigger used by the dashboard (IG connect, product
 * selection changes, manual re-sync button).
 */
export const requestSync = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    await ctx.scheduler.runAfter(0, internal.storeAI.syncOpenReplyCampaigns, { userId });
    return { scheduled: true };
  },
});

/** Sync every distributor whose store includes a given product (catalog change). */
export const _scheduleSyncForProduct = internalMutation({
  args: { productId: v.id("products") },
  handler: async (ctx, args) => {
    const stores = await ctx.db.query("miniStores").collect();
    const affected = stores.filter((s) => s.selectedProducts.some((id) => id === args.productId));
    for (const s of affected) {
      await ctx.scheduler.runAfter(0, internal.storeAI.syncOpenReplyCampaigns, { userId: s.userId });
    }
    return { scheduled: affected.length };
  },
});

// ─── OpenReply webhook: interested customers → lead + WhatsApp digest ───────

async function verifyHmac(body: string, signature: string, secret: string): Promise<boolean> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  const expected = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return expected === signature;
}

export const handleOpenReplyWebhook = httpAction(async (ctx, request) => {
  const secret = process.env.OPENREPLY_WEBHOOK_SECRET;
  if (!secret) return new Response(JSON.stringify({ error: "Webhook not configured" }), { status: 503 });

  const raw = await request.text();
  const signature = request.headers.get("X-OpenReply-Signature") ?? "";
  const valid = await verifyHmac(raw, signature, secret);
  if (!valid) return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 401 });

  let event: {
    type?: string;
    workspaceRef?: string;
    instagramUsername?: string;
    campaignKey?: string;
    campaignName?: string;
    commenterName?: string;
    phone?: string;
    message?: string;
    matchedKeyword?: string;
    dmSentAt?: number;
  };
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response(JSON.stringify({ error: "Bad JSON" }), { status: 400 });
  }
  if (!event.type) {
    return new Response(JSON.stringify({ error: "Missing fields" }), { status: 400 });
  }

  // Resolve the distributor: by explicit workspaceRef when present, else by
  // the Instagram handle that shipped with the event (fork sends username —
  // it has no Sumasales user ids). Same for the AI-reply route.
  let user = null as any;
  if (event.workspaceRef) {
    user = await ctx.runQuery(internal.storeAI._getUserById, { userId: event.workspaceRef as any });
  } else if (event.instagramUsername) {
    user = await ctx.runQuery(internal.storeAI._getUserByInstagram, { username: event.instagramUsername });
  }
  if (!user) return new Response(JSON.stringify({ ok: true, ignored: "unknown_workspace" }));

  if (event.type === "lead.phone_captured" || event.type === "dm.sent") {
    const isPhone = event.type === "lead.phone_captured";
    await ctx.runMutation(internal.storeAI._insertInstagramLead, {
      userId: user._id as any,
      commenterName: event.commenterName ?? "Instagram customer",
      phone: event.phone ?? null,
      message: event.message ?? "",
      campaignName: event.campaignName ?? event.campaignKey ?? "",
      matchedKeyword: event.matchedKeyword ?? "",
      hasPhone: isPhone,
    });

    // Owner's rule: NO instant WhatsApp pings — keyword-DM sends and phone
    // captures are reported in the next 3-hour digest (leads.ts): ONE
    // message per distributor, 06:00–21:00 Nairobi only.
  }

  return new Response(JSON.stringify({ ok: true }));
});

export const _getUserById = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => ctx.db.get(args.userId),
});

/** Resolve a Sumasales distributor from an Instagram handle (fork events). */
export const _getUserByInstagram = internalQuery({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    const wanted = args.username.toLowerCase().replace(/^@/, "");
    // Small table (one row per user per platform) — a scan is fine.
    const accounts = await ctx.db.query("connectedAccounts").collect();
    const match = accounts.find(
      (a) =>
        a.platform === "instagram" &&
        (a.accountName ?? "").toLowerCase().replace(/^@/, "") === wanted,
    );
    if (!match) return null;
    return await ctx.db.get(match.userId as any);
  },
});

export const _getStoreByUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
  },
});

export const _insertInstagramLead = internalMutation({
  args: {
    userId: v.id("users"),
    commenterName: v.string(),
    phone: v.optional(v.union(v.string(), v.null())),
    message: v.string(),
    campaignName: v.string(),
    matchedKeyword: v.string(),
    hasPhone: v.boolean(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("leads", {
      userId: args.userId,
      name: args.commenterName,
      platform: "instagram",
      message: args.message || `OpenReply: ${args.campaignName}`,
      interestedProducts: args.campaignName ? [args.campaignName.replace("[sumasales] ", "")] : [],
      status: args.hasPhone ? "ready" : "interested",
      intentLevel: args.hasPhone ? "ready" : "interested",
      whatsappRedirected: false,
      conversationHistory: [
        {
          role: "customer",
          message: [args.message, args.phone ? `Phone: ${args.phone}` : ""].filter(Boolean).join(" | "),
        },
      ],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    } as any);
    return { success: true };
  },
});
