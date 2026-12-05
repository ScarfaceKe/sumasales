/**
 * THE MINI-STORE PURCHASE PATH — from "I want this product" to a real chat.
 *
 * The storefront has no cart and no card form: the CTA after a customer picks a
 * product is a WhatsApp chat with that store's own distributor, with the
 * product already in the message. These tests pin the parts that make that a
 * real purchase path instead of a dead link:
 *
 *  1. The number comes from ONE resolver — the store row first, then the number
 *     the distributor gave at signup — normalised to the 254… shape wa.me
 *     accepts (a leading 0 opens a chat with nobody).
 *  2. With no usable number the CTA is null and the page says so. It never
 *     renders `wa.me/?text=…`, which drops the customer into an empty contact
 *     picker.
 *  3. A locked store (free/basic/expired) exposes NO products and NO order CTA.
 *  4. The storefront hero has a real, tappable chat button before a product is
 *     even chosen, and a visit is actually counted.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";
import { normalizeWhatsappDigits, resolveWhatsappDigits } from "../convex/postCopyPolicy";

const modules = import.meta.glob("../convex/**/*.ts");
const DAY = 24 * 60 * 60 * 1000;

function storePage() {
  return readFileSync(resolve(__dirname, "../pages/MiniStore.tsx"), "utf8");
}

async function seedStore(
  t: ReturnType<typeof convexTest>,
  opts: {
    email?: string;
    storeNumber?: string;
    userNumber?: string;
    plan?: "free" | "basic" | "premium";
    expiresInDays?: number;
    active?: boolean;
  } = {},
) {
  return t.run(async (ctx: any) => {
    const userId = await ctx.db.insert("users", {
      email: opts.email ?? "seller@example.com",
      name: "Seller",
      subscriptionPlan: opts.plan ?? "premium",
      subscriptionExpiresAt:
        (opts.plan ?? "premium") === "premium" || opts.plan === "basic"
          ? Date.now() + (opts.expiresInDays ?? 30) * DAY
          : undefined,
      whatsappNumber: opts.userNumber,
    });
    const productId = await ctx.db.insert("products", {
      name: "NMN Coffee",
      description: "Cellular energy coffee",
      price: "KES 2,500",
      category: "BF Suma",
    });
    const storeId = await ctx.db.insert("miniStores", {
      userId,
      storeSlug: "seller-shop",
      storeName: "Seller Shop",
      whatsappNumber: opts.storeNumber ?? "",
      selectedProducts: [productId],
      isActive: opts.active ?? true,
      totalViews: 0,
      totalOrders: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    return { userId, storeId, productId };
  });
}

describe("the number the customer is sent to", () => {
  it("normalises the Kenyan local shape wa.me rejects", () => {
    expect(normalizeWhatsappDigits("0712 345 678")).toBe("254712345678");
    expect(normalizeWhatsappDigits("+254712345678")).toBe("254712345678");
    expect(normalizeWhatsappDigits("")).toBeNull();
  });

  it("store row first, signup number second, null when neither exists", () => {
    expect(resolveWhatsappDigits("+254700000001", "+254700000002")).toBe("254700000001");
    expect(resolveWhatsappDigits("", "+254700000002")).toBe("254700000002");
    expect(resolveWhatsappDigits(null, undefined, "")).toBeNull();
  });
});

describe("tapping Order Now", () => {
  it("returns a real wa.me chat with the product already in the message", async () => {
    const t = convexTest(schema, modules);
    const { storeId, productId } = await seedStore(t, { storeNumber: "+254724379652" });

    const res = await t.mutation(internal.miniStore.trackProductClick, {
      storeId,
      productId,
      productName: "NMN Coffee",
      referrer: "qr_scan",
    });

    expect(res.whatsappUrl).toContain("https://wa.me/254724379652?text=");
    expect(decodeURIComponent(res.whatsappUrl!)).toContain("NMN Coffee");
    // …and the interest is recorded for the seller (the dashboard's count).
    const clicks = await t.run(async (ctx: any) => ctx.db.query("miniStoreClicks").collect());
    expect(clicks).toHaveLength(1);
  });

  it("falls back to the signup number when the store row has none", async () => {
    const t = convexTest(schema, modules);
    const { storeId, productId } = await seedStore(t, { storeNumber: "", userNumber: "0724 379 652" });

    const res = await t.mutation(internal.miniStore.trackProductClick, {
      storeId,
      productId,
      productName: "NMN Coffee",
    });
    expect(res.whatsappUrl).toContain("https://wa.me/254724379652");
  });

  it("returns null instead of a chat with nobody when no number is on file", async () => {
    const t = convexTest(schema, modules);
    const { storeId, productId } = await seedStore(t);
    const res = await t.mutation(internal.miniStore.trackProductClick, {
      storeId,
      productId,
      productName: "NMN Coffee",
    });
    expect(res.whatsappUrl).toBeNull();
  });

  it("counts the order attempt on the store", async () => {
    const t = convexTest(schema, modules);
    const { storeId, productId } = await seedStore(t, { storeNumber: "+254724379652" });
    await t.mutation(internal.miniStore.trackProductClick, {
      storeId,
      productId,
      productName: "NMN Coffee",
    });
    const store = await t.run(async (ctx: any) => ctx.db.get(storeId));
    expect(store.totalOrders).toBe(1);
  });
});

describe("the public storefront payload", () => {
  it("carries a ready order CTA for an open store", async () => {
    const t = convexTest(schema, modules);
    await seedStore(t, { storeNumber: "+254724379652" });

    const store = await t.query(internal.storeAI.getPublicStoreBySlug, { slug: "seller-shop" });
    expect(store?.locked).toBe(false);
    expect(store?.orderWhatsappUrl).toContain("https://wa.me/254724379652?text=");
    expect(store?.products).toHaveLength(1);
  });

  it("a locked store leaks no products and no order CTA", async () => {
    const t = convexTest(schema, modules);
    await seedStore(t, { plan: "free", storeNumber: "+254724379652" });

    const store = await t.query(internal.storeAI.getPublicStoreBySlug, { slug: "seller-shop" });
    expect(store?.locked).toBe(true);
    expect(store?.products).toEqual([]);
    expect((store as any)?.orderWhatsappUrl).toBeUndefined();
  });

  it("an expired subscription locks the shop again", async () => {
    const t = convexTest(schema, modules);
    await seedStore(t, { plan: "premium", expiresInDays: -1 });
    const store = await t.query(internal.storeAI.getPublicStoreBySlug, { slug: "seller-shop" });
    expect(store?.locked).toBe(true);
    expect((store as any)?.lockReason).toBe("subscription_expired");
  });
});

describe("the storefront page", () => {
  it("has a tappable chat CTA before a product is chosen", () => {
    const page = storePage();
    expect(page).toContain("orderWhatsappUrl");
    expect(page).toContain("Chat to order on WhatsApp");
  });

  it("counts a visit — the views/orders numbers were permanently 0 before", () => {
    const page = storePage();
    expect(page).toContain("api.miniStore.recordView");
    expect(page).toContain("viewedStoreRef");
  });

  it("never ships a recipient-less WhatsApp link", () => {
    expect(storePage()).not.toContain("wa.me/?text=");
  });
});

describe("the public catalogue pages chat to a real distributor", () => {
  const readPage = (page: string) =>
    readFileSync(resolve(__dirname, "../pages", page), "utf8");

  it("the product catalogue never orders — it sends visitors to the mini store", () => {
    const productPage = readPage("ProductDetail.tsx");
    // Ordering is a mini-store action. The shared catalogue has no seller
    // lookup, no prefilled order link and no "Order from …" button.
    expect(productPage).not.toContain("api.storeAI.getProductSellers");
    expect(productPage).not.toContain("chatBaseUrl");
    expect(productPage).not.toContain("orderLink");
    expect(productPage).not.toContain("Order from");
    expect(productPage).toContain("Ordering happens inside the distributor's online mini store");
    expect(productPage).toContain("Visit the online store");
    expect(productPage).toContain("Browse distributor stores");
    // No platform sales line in either public catalogue page.
    expect(productPage).not.toContain("platformWhatsapp");
    expect(productPage).not.toContain("platformChatUrl");
  });

  it("the shop page lists open shops' own numbers, never a platform line", () => {
    const shopPage = readPage("Shop.tsx");
    expect(shopPage).toContain("api.storeAI.getOpenStorefronts");
    expect(shopPage).toContain("shop.chatBaseUrl");
    expect(shopPage).not.toContain("platformWhatsapp");
    expect(shopPage).not.toContain("platformChatUrl");
  });
});
