/**
 * END TO END — a premium distributor's shop, from choosing products to a
 * customer tapping "Order".
 *
 * The owner's test: *"do an end to end test when this user has already chosen
 * the products they want to sell … after one clicks the link to the online
 * store it works in real time and immediately opens a mini store with the
 * products the premium distributor decided to sell ONLY, and a working CTA
 * after clicking order."*
 *
 * The bug this pins: `miniStores.selectedProducts` was filled once at profile
 * setup with the WHOLE catalogue, and choosing a rotation wrote only to
 * `distributorProducts` — so a premium shop showed all 40 products.
 *
 * Rules under test:
 *  1. Choosing products makes the PUBLIC shop show exactly those products, at
 *     once — no sweep, no redeploy.
 *  2. Removing / narrowing a product removes it from the shop.
 *  3. The link (`/store/<slug>` and `/<username>`) resolves to that shop.
 *  4. Tapping Order returns a real WhatsApp chat with the store's own number,
 *     the product already in the message.
 *  5. A non-premium account's shop stays locked with zero products.
 */
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import { resolveTier } from "../convex/miniAi";
import { orderChatUrl, whatsappDigitsFromUrl } from "../lib/whatsapp";

const modules = import.meta.glob("../convex/**/*.ts");
const DAY = 24 * 60 * 60 * 1000;

/** A catalogue of `n` products, like the real 40-product BF Suma catalogue. */
async function seedCatalogue(t: ReturnType<typeof convexTest>, n = 12) {
  return t.run(async (ctx: any) => {
    const ids: any[] = [];
    for (let i = 1; i <= n; i++) {
      ids.push(
        await ctx.db.insert("products", {
          name: `Product ${i}`,
          category: "BF Suma",
          description: `Description ${i}`,
          benefits: [`Benefit ${i}`],
          usage: "As directed",
          keyIngredients: ["Ingredient"],
          frequentlyAskedQuestions: [],
          price: `KES ${i}00`,
        }),
      );
    }
    return ids;
  });
}

/** A distributor who finished profile setup: user + storefront linked to them. */
async function seedDistributor(
  t: ReturnType<typeof convexTest>,
  opts: {
    plan?: "free" | "basic" | "premium";
    username?: string;
    /** The number typed at registration. */
    userNumber?: string;
    /** The shop's own number (what a distributor edits later). */
    storeNumber?: string;
  },
) {
  return t.run(async (ctx: any) => {
    const plan = opts.plan ?? "premium";
    const username = opts.username ?? "dr_test";
    const userNumber = opts.userNumber ?? "+254712345678";
    const userId = await ctx.db.insert("users", {
      email: `${username}@example.com`,
      name: "Test Distributor",
      username,
      whatsappNumber: userNumber,
      subscriptionPlan: plan,
      subscriptionExpiresAt: plan === "premium" ? Date.now() + 30 * DAY : undefined,
    });
    // Profile setup fills the shop with the whole catalogue (the old fallback).
    const all = await ctx.db.query("products").collect();
    const storeId = await ctx.db.insert("miniStores", {
      userId,
      storeSlug: username,
      storeName: username,
      whatsappNumber: opts.storeNumber ?? userNumber,
      selectedProducts: all.map((p: any) => p._id),
      isActive: true,
      totalViews: 0,
      totalOrders: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    return { userId, storeId, username };
  });
}

describe("choosing products changes the public shop immediately", () => {
  it("the shop lists EXACTLY the chosen rotation — not the catalogue", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const { userId, username } = await seedDistributor(t, {});

    // Before choosing: the signup fallback shows everything.
    const before = await t.query(api.storeAI.getPublicStoreBySlug, { slug: username });
    expect(before?.products).toHaveLength(12);

    const chosen = [
      catalogue[9],
      catalogue[2],
      catalogue[5],
      catalogue[0],
      catalogue[7],
      catalogue[3],
      catalogue[11],
    ];
    await t
      .withIdentity({ subject: userId })
      .mutation(api.distributorProducts.selectProducts, { productIds: chosen });

    // The LINK opens the shop with exactly those 7 products.
    const shop = await t.query(api.storeAI.getPublicStoreBySlug, { slug: username });
    expect(shop?.locked).toBe(false);
    expect((shop as any)?.products?.map((p: any) => p.name).sort()).toEqual([
      "Product 1",
      "Product 10",
      "Product 12",
      "Product 3",
      "Product 4",
      "Product 6",
      "Product 8",
    ]);
    // The same shop answers on the username URL and on /store/<slug>.
    const byUsername = await t.query(api.storeAI.getPublicStoreByUsername, { username });
    expect((byUsername as any)?.products?.map((p: any) => p.name).sort()).toEqual(
      (shop as any)?.products?.map((p: any) => p.name).sort(),
    );
  });

  it("the month lock refuses a change but never blanks the shop", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const { userId, username } = await seedDistributor(t, {});
    const as = t.withIdentity({ subject: userId });

    await as.mutation(api.distributorProducts.selectProducts, {
      productIds: catalogue.slice(0, 7),
    });
    expect(
      (await t.query(api.storeAI.getPublicStoreBySlug, { slug: username }))?.products,
    ).toHaveLength(7);

    await expect(
      as.mutation(api.distributorProducts.addProduct, { productId: catalogue[11] }),
    ).rejects.toBeTruthy();
    expect(
      (await t.query(api.storeAI.getPublicStoreBySlug, { slug: username }))?.products,
    ).toHaveLength(7);
  });

  it("removing a product takes it off the shopfront too", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const { userId, username, storeId } = await seedDistributor(t, {});

    // A rotation whose month lock has expired (editable again).
    await t.run(async (ctx: any) => {
      for (const productId of catalogue.slice(0, 8)) {
        await ctx.db.insert("distributorProducts", {
          userId,
          productId,
          selectedAt: Date.now() - 40 * DAY,
          lockedUntil: Date.now() - 10 * DAY,
          totalViews: 0,
          totalClicks: 0,
          totalEngagement: 0,
          postCount: 0,
          isActive: true,
          hashtagHistory: [],
        });
      }
      // The storefront already mirrors that rotation.
      await ctx.db.patch(storeId, { selectedProducts: catalogue.slice(0, 8) });
    });
    expect(
      (await t.query(api.storeAI.getPublicStoreBySlug, { slug: username }))?.products,
    ).toHaveLength(8);

    await t
      .withIdentity({ subject: userId })
      .mutation(api.distributorProducts.removeProduct, { productId: catalogue[3] });

    const store = await t.run(async (ctx: any) => ctx.db.get(storeId));
    expect(store.selectedProducts).toHaveLength(7);
    const shop = await t.query(api.storeAI.getPublicStoreBySlug, { slug: username });
    expect((shop as any)?.products?.map((p: any) => p.name)).not.toContain("Product 4");
  });
});

describe("the shop reads the rotation, not a stale mirror", () => {
  it("shows the chosen products even when selectedProducts was never synced", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const { userId, username, storeId } = await seedDistributor(t, {});

    // Rotation written directly (a legacy row, a missed sync, an admin edit):
    // the storefront mirror still holds the full catalogue here on purpose.
    await t.run(async (ctx: any) => {
      for (const productId of catalogue.slice(4, 11)) {
        await ctx.db.insert("distributorProducts", {
          userId,
          productId,
          selectedAt: Date.now(),
          lockedUntil: Date.now() + 30 * DAY,
          totalViews: 0,
          totalClicks: 0,
          totalEngagement: 0,
          postCount: 0,
          isActive: true,
          hashtagHistory: [],
        });
      }
      const store = await ctx.db.get(storeId);
      expect(store.selectedProducts).toHaveLength(12);
    });

    const shop = await t.query(api.storeAI.getPublicStoreBySlug, { slug: username });
    expect(shop?.locked).toBe(false);
    expect((shop as any)?.products).toHaveLength(7);
    // The dashboard count is the same truth.
    const mine = await t.withIdentity({ subject: userId }).query(api.miniStore.getMyStore, {});
    expect(mine?.selectedProducts).toHaveLength(7);
  });
});

describe("tapping Order on the chosen product", () => {
  it("opens a real chat with the store's number and the product named", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const { userId, username, storeId } = await seedDistributor(t, {});
    await t
      .withIdentity({ subject: userId })
      .mutation(api.distributorProducts.selectProducts, {
        productIds: catalogue.slice(0, 7),
      });

    const shop = await t.query(api.storeAI.getPublicStoreBySlug, { slug: username });
    // The shop CTA a customer taps before picking anything.
    expect((shop as any)?.orderWhatsappUrl).toContain("https://wa.me/254712345678?text=");

    // …and the per-product one.
    const res = await t.mutation(api.miniStore.trackProductClick, {
      storeId,
      productId: catalogue[0],
      productName: "Product 1",
      referrer: "qr_scan",
    });
    expect(res.whatsappUrl).toContain("https://wa.me/254712345678?text=");
    expect(decodeURIComponent(res.whatsappUrl!)).toContain("Product 1");
  });
});

describe("a buyer on the public catalogue reaches a real distributor", () => {
  it("lists the open shops that stock the product, each with its own number", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const kim = await seedDistributor(t, {
      username: "dr_kim",
      userNumber: "+254712345678",
    });
    const otieno = await seedDistributor(t, {
      username: "dr_otieno",
      userNumber: "0722 000 111", // local format, normalised on the way out
    });
    const closed = await seedDistributor(t, { username: "free_doc", plan: "free" });

    for (const d of [kim, otieno, closed]) {
      await t
        .withIdentity({ subject: d.userId })
        .mutation(api.distributorProducts.selectProducts, {
          productIds: [catalogue[0], ...catalogue.slice(1, 7)],
        });
    }

    const res = await t.query(api.storeAI.getProductSellers, { productId: catalogue[0] });
    // The free account's shop is locked, so it is not offered as a seller.
    expect(res.sellers.map((s: any) => s.storeSlug).sort()).toEqual(["dr_kim", "dr_otieno"]);
    expect(res.count).toBe(2);

    const bySlug = Object.fromEntries(res.sellers.map((s: any) => [s.storeSlug, s.chatBaseUrl]));
    expect(bySlug.dr_kim).toBe("https://wa.me/254712345678");
    // 0722… becomes the 254… shape wa.me accepts — the number typed at signup.
    expect(bySlug.dr_otieno).toBe("https://wa.me/254722000111");

    // The product page's link is a real chat with that distributor.
    const url = `${bySlug.dr_kim}?text=${encodeURIComponent("Hi, I'm interested in Product 1")}`;
    expect(url.startsWith("https://wa.me/254712345678?text=")).toBe(true);
  });

  it("keeps an order opened from a shop with that shop — never the most-viewed seller", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const kim = await seedDistributor(t, {
      username: "dr_kim",
      userNumber: "+254712345678",
    });
    const otieno = await seedDistributor(t, {
      username: "dr_otieno",
      userNumber: "+254722000111",
    });
    for (const d of [kim, otieno]) {
      await t
        .withIdentity({ subject: d.userId })
        .mutation(api.distributorProducts.selectProducts, {
          productIds: catalogue.slice(0, 7),
        });
    }

    // The buyer opened this product from Otieno's store. Even though Kim's
    // store may have more views, only Otieno is offered for the order.
    const pinned = await t.query(api.storeAI.getProductSellers, {
      productId: catalogue[0],
      storeSlug: otieno.username,
    });
    expect(pinned.sellers.map((s: any) => s.storeSlug)).toEqual(["dr_otieno"]);
    expect(pinned.count).toBe(1);
    expect(pinned.sellers[0].chatBaseUrl).toBe("https://wa.me/254722000111");

    // A product that shop does not carry never falls through to somebody
    // else's chat.
    const missing = await t.query(api.storeAI.getProductSellers, {
      productId: catalogue[11],
      storeSlug: otieno.username,
    });
    expect(missing.sellers).toEqual([]);
    expect(missing.count).toBe(0);
  });

  it("falls back to the registration number when the shop has none on file", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const d = await seedDistributor(t, {
      username: "legacy_store",
      userNumber: "+254733444555",
      storeNumber: "",
    });
    await t.withIdentity({ subject: d.userId }).mutation(api.distributorProducts.selectProducts, {
      productIds: catalogue.slice(0, 7),
    });

    const res = await t.query(api.storeAI.getProductSellers, { productId: catalogue[0] });
    expect(res.sellers).toHaveLength(1);
    expect(res.sellers[0].chatBaseUrl).toBe("https://wa.me/254733444555");
  });

  it("offers nobody when no open shop stocks the product", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const d = await seedDistributor(t, { username: "dr_kim" });
    await t.withIdentity({ subject: d.userId }).mutation(api.distributorProducts.selectProducts, {
      productIds: catalogue.slice(0, 7),
    });

    const res = await t.query(api.storeAI.getProductSellers, { productId: catalogue[11] });
    expect(res.sellers).toEqual([]);
    expect(res.count).toBe(0);
  });

  it("a shop with no number anywhere is not offered (there is nobody to chat with)", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const kim = await seedDistributor(t, { username: "dr_kim" });
    // Premium and selling, but no number on the store OR the account.
    const mute = await t.run(async (ctx: any) => {
      const userId = await ctx.db.insert("users", {
        email: "mute@example.com",
        name: "Mute Distributor",
        username: "mute_doc",
        subscriptionPlan: "premium",
        subscriptionExpiresAt: Date.now() + 30 * DAY,
      });
      const storeId = await ctx.db.insert("miniStores", {
        userId,
        storeSlug: "mute_doc",
        storeName: "mute_doc",
        whatsappNumber: "",
        selectedProducts: [],
        isActive: true,
        totalViews: 0,
        totalOrders: 0,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      return { userId, storeId };
    });
    for (const d of [kim, mute]) {
      await t
        .withIdentity({ subject: d.userId })
        .mutation(api.distributorProducts.selectProducts, {
          productIds: catalogue.slice(0, 7),
        });
    }

    // Its own shopfront still loads (branding, products) but offers no order CTA.
    const shop = await t.query(api.storeAI.getPublicStoreBySlug, { slug: "mute_doc" });
    expect(shop?.locked).toBe(false);
    expect((shop as any)?.products).toHaveLength(7);
    expect((shop as any)?.orderWhatsappUrl).toBeNull();
    expect((shop as any)?.orderWhatsappDigits).toBeNull();

    // …and no catalogue listing offers a chat with them.
    const shops = await t.query(api.storeAI.getOpenStorefronts, {});
    expect(shops.map((s: any) => s.storeSlug)).toEqual(["dr_kim"]);
    const sellers = await t.query(api.storeAI.getProductSellers, { productId: catalogue[0] });
    expect(sellers.sellers.map((s: any) => s.storeSlug)).toEqual(["dr_kim"]);
  });

  it("the shop page lists open shops with their own numbers", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const kim = await seedDistributor(t, { username: "dr_kim" });
    await seedDistributor(t, { username: "free_doc", plan: "free" });
    await t.withIdentity({ subject: kim.userId }).mutation(api.distributorProducts.selectProducts, {
      productIds: catalogue.slice(0, 7),
    });

    const shops = await t.query(api.storeAI.getOpenStorefronts, {});
    expect(shops).toHaveLength(1);
    expect(shops[0].storeSlug).toBe("dr_kim");
    expect(shops[0].chatBaseUrl).toBe("https://wa.me/254712345678");
    expect(shops[0].productCount).toBe(7);
  });
});

describe("the order link the customer taps", () => {
  it("is built without waiting on the server, from the shop's own number", () => {
    const serverUrl = "https://wa.me/254724379652?text=Hi%21%20I%27d%20like%20to%20order";
    expect(whatsappDigitsFromUrl(serverUrl)).toBe("254724379652");
    expect(whatsappDigitsFromUrl("https://wa.me/?text=nobody")).toBeNull();
    expect(whatsappDigitsFromUrl(undefined)).toBeNull();

    const url = orderChatUrl("254724379652", "NMN Coffee", "Dr Kim's Shop");
    expect(url.startsWith("https://wa.me/254724379652?text=")).toBe(true);
    const text = decodeURIComponent(url.split("?text=")[1]);
    expect(text).toContain("NMN Coffee");
    expect(text).toContain("Dr Kim's Shop");
  });
});

describe("who gets a live shop", () => {
  it("a premium account is open and stocked with its own rotation", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const { userId, username } = await seedDistributor(t, { plan: "premium" });
    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(resolveTier(user)).toBe("premium");
    await t
      .withIdentity({ subject: userId })
      .mutation(api.distributorProducts.selectProducts, {
        productIds: catalogue.slice(0, 7),
      });
    const shop = await t.query(api.storeAI.getPublicStoreBySlug, { slug: username });
    expect(shop?.locked).toBe(false);
    expect((shop as any)?.products).toHaveLength(7);
  });

  it("a free account's shop is locked: no products, no order CTA", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t, 12);
    const { userId, username } = await seedDistributor(t, { plan: "free" });
    await t
      .withIdentity({ subject: userId })
      .mutation(api.distributorProducts.selectProducts, {
        productIds: catalogue.slice(0, 7),
      });
    const shop = await t.query(api.storeAI.getPublicStoreBySlug, { slug: username });
    expect(shop?.locked).toBe(true);
    expect((shop as any)?.products).toEqual([]);
    expect((shop as any)?.orderWhatsappUrl).toBeUndefined();
  });
});
