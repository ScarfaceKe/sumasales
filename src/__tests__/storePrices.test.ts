/**
 * PER-DISTRIBUTOR STORE PRICES (owner's rule, 24 Oct 2026).
 *
 * "On the online store … someone can alter the prices for themselves … since
 *  the online store is independent … the prices can be changed for that
 *  particular distributor."
 *
 * So the price a shop sells at must be:
 *   • editable by that distributor (premium only, like the rest of the store),
 *   • visible on THEIR storefront and in THEIR own AI DMs,
 *   • completely absent from the shared catalogue and every other shop.
 */
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import {
  applyStorePrices,
  overrideFor,
  parseStorePrice,
} from "../convex/storePricePolicy";

const modules = import.meta.glob("../convex/**/*.ts");
const DAY = 24 * 60 * 60 * 1000;

async function seedCatalogue(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx: any) => {
    const ids: any[] = [];
    for (let i = 1; i <= 3; i++) {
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

/** A shop selling `listed` of the catalogue's products. */
async function seedShop(
  t: ReturnType<typeof convexTest>,
  catalogue: any[],
  opts: { plan?: "free" | "basic" | "premium"; username: string; listed?: number },
) {
  return t.run(async (ctx: any) => {
    const plan = opts.plan ?? "premium";
    const userId = await ctx.db.insert("users", {
      email: `${opts.username}@example.com`,
      name: `Distributor ${opts.username}`,
      username: opts.username,
      whatsappNumber: "+254712345678",
      subscriptionPlan: plan,
      subscriptionExpiresAt: plan === "premium" ? Date.now() + 30 * DAY : undefined,
    });
    const storeId = await ctx.db.insert("miniStores", {
      userId,
      storeSlug: opts.username,
      storeName: opts.username,
      whatsappNumber: "+254712345678",
      selectedProducts: catalogue.slice(0, opts.listed ?? 2),
      isActive: true,
      totalViews: 0,
      totalOrders: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    return { userId, storeId, username: opts.username };
  });
}

describe("what counts as a price", () => {
  it("keeps what the distributor typed, cleaned up", () => {
    expect(parseStorePrice("  KSh   1,500 ")).toEqual({ ok: true, price: "KSh 1,500" });
    expect(parseStorePrice("2300/-")).toEqual({ ok: true, price: "2300/-" });
    // A pasted newline would otherwise break the badge and the DM.
    expect(parseStorePrice("KES 1,500\n")).toEqual({ ok: true, price: "KES 1,500" });
  });

  it("empty means 'use the catalogue price again'", () => {
    expect(parseStorePrice("")).toEqual({ ok: true, price: null });
    expect(parseStorePrice("   ")).toEqual({ ok: true, price: null });
    expect(parseStorePrice(undefined)).toEqual({ ok: true, price: null });
  });

  it("refuses something that is not an amount", () => {
    const noNumber = parseStorePrice("Ask us");
    expect(noNumber.ok).toBe(false);
    if (!noNumber.ok) expect(noNumber.reason).toContain("needs a number");

    const tooLong = parseStorePrice("KSh " + "9".repeat(40));
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.reason).toContain("28 characters");
  });
});

describe("resolving a shop's price", () => {
  const products = [
    { _id: "p1", name: "One", price: "KES 100" },
    { _id: "p2", name: "Two", price: "KES 200" },
  ];

  it("replaces only the priced product", () => {
    const rows = applyStorePrices(products, [{ productId: "p1", price: "KSh 1,500" }]);
    expect(rows[0].price).toBe("KSh 1,500");
    expect(rows[0].customPrice).toBe(true);
    expect(rows[1].price).toBe("KES 200");
    expect(rows[1].customPrice).toBe(false);
    // The catalogue object handed in is never mutated.
    expect(products[0].price).toBe("KES 100");
  });

  it("no override means the catalogue price, and nothing else", () => {
    expect(overrideFor(undefined, "p1")).toBeNull();
    expect(overrideFor([], "p1")).toBeNull();
    expect(overrideFor([{ productId: "p2", price: "KSh 9" }], "p1")).toBeNull();
    expect(applyStorePrices(products, null).every((p) => !p.customPrice)).toBe(true);
  });
});

describe("a premium distributor sets their own prices", () => {
  it("changes THEIR shopfront and leaves the catalogue untouched", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t);
    const kim = await seedShop(t, catalogue, { username: "dr_kim" });

    await t
      .withIdentity({ subject: kim.userId })
      .mutation(api.miniStore.setStoreProductPrice, {
        productId: catalogue[0],
        price: "KSh 1,500",
      });

    const shop = await t.query(api.storeAI.getPublicStoreBySlug, { slug: kim.username });
    const row = (shop as any).products.find((p: any) => p._id === catalogue[0]);
    expect(row.price).toBe("KSh 1,500");
    expect(row.customPrice).toBe(true);
    // The other product on the same shelf still reads the catalogue price.
    const sibling = (shop as any).products.find((p: any) => p._id === catalogue[1]);
    expect(sibling.price).toBe("KES 200");

    // THE SHARED CATALOGUE IS NEVER WRITTEN.
    const product = await t.run(async (ctx: any) => ctx.db.get(catalogue[0]));
    expect(product.price).toBe("KES 100");
  });

  it("does not leak into another distributor's shop", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t);
    const kim = await seedShop(t, catalogue, { username: "dr_kim" });
    const otieno = await seedShop(t, catalogue, { username: "dr_otieno" });

    await t
      .withIdentity({ subject: kim.userId })
      .mutation(api.miniStore.setStoreProductPrice, {
        productId: catalogue[0],
        price: "KSh 1,500",
      });

    const theirs = await t.query(api.storeAI.getPublicStoreBySlug, {
      slug: otieno.username,
    });
    const row = (theirs as any).products.find((p: any) => p._id === catalogue[0]);
    expect(row.price).toBe("KES 100");
    expect(row.customPrice).toBe(false);
    // …and their own editor has no override to show either.
    const editor = await t
      .withIdentity({ subject: otieno.userId })
      .query(api.miniStore.getStorePriceEditor, {});
    expect(editor.rows.every((r: any) => !r.customPrice)).toBe(true);
  });

  it("the editor shows the catalogue price AND the shop's price", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t);
    const kim = await seedShop(t, catalogue, { username: "dr_kim" });
    const as = t.withIdentity({ subject: kim.userId });

    const before = await as.query(api.miniStore.getStorePriceEditor, {});
    expect(before.unlocked).toBe(true);
    expect(before.rows).toHaveLength(2);
    expect(before.rows[0]).toMatchObject({
      productId: catalogue[0],
      cataloguePrice: "KES 100",
      price: "KES 100",
      customPrice: false,
    });

    await as.mutation(api.miniStore.setStoreProductPrice, {
      productId: catalogue[0],
      price: "KSh 1,500",
    });

    const after = await as.query(api.miniStore.getStorePriceEditor, {});
    expect(after.rows[0]).toMatchObject({
      cataloguePrice: "KES 100",
      price: "KSh 1,500",
      customPrice: true,
    });
  });

  it("clearing the price puts the product back on the catalogue price", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t);
    const kim = await seedShop(t, catalogue, { username: "dr_kim" });
    const as = t.withIdentity({ subject: kim.userId });

    await as.mutation(api.miniStore.setStoreProductPrice, {
      productId: catalogue[0],
      price: "KSh 1,500",
    });
    const cleared = await as.mutation(api.miniStore.setStoreProductPrice, {
      productId: catalogue[0],
      price: "",
    });
    expect(cleared.price).toBeNull();

    const shop = await t.query(api.storeAI.getPublicStoreBySlug, { slug: kim.username });
    const row = (shop as any).products.find((p: any) => p._id === catalogue[0]);
    expect(row.price).toBe("KES 100");
    expect(row.customPrice).toBe(false);
  });

  it("refuses to price a product the shop does not sell", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t);
    const kim = await seedShop(t, catalogue, { username: "dr_kim", listed: 2 });
    const as = t.withIdentity({ subject: kim.userId });

    await expect(
      as.mutation(api.miniStore.setStoreProductPrice, {
        productId: catalogue[2], // not on this shop's shelf
        price: "KSh 500",
      }),
    ).rejects.toThrow(/not on your store/i);

    // Nothing was written.
    const store = await t.run(async (ctx: any) => ctx.db.get(kim.storeId));
    expect(store.priceOverrides ?? []).toEqual([]);
  });

  it("refuses a 'price' with no amount in it", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t);
    const kim = await seedShop(t, catalogue, { username: "dr_kim" });

    await expect(
      t
        .withIdentity({ subject: kim.userId })
        .mutation(api.miniStore.setStoreProductPrice, {
          productId: catalogue[0],
          price: "Chat with me",
        }),
    ).rejects.toThrow(/needs a number/i);
  });

  it("is premium only — basic and free accounts cannot price their shop", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t);
    const basic = await seedShop(t, catalogue, { username: "basic_doc", plan: "basic" });

    await expect(
      t
        .withIdentity({ subject: basic.userId })
        .mutation(api.miniStore.setStoreProductPrice, {
          productId: catalogue[0],
          price: "KSh 1,500",
        }),
    ).rejects.toThrow(/Premium feature/i);

    const editor = await t
      .withIdentity({ subject: basic.userId })
      .query(api.miniStore.getStorePriceEditor, {});
    expect(editor.unlocked).toBe(false);
    expect(editor.rows).toEqual([]);
  });

  it("the distributor's own AI DMs quote the shop's price, not the catalogue's", async () => {
    const t = convexTest(schema, modules);
    const catalogue = await seedCatalogue(t);
    const kim = await seedShop(t, catalogue, { username: "dr_kim" });

    await t
      .withIdentity({ subject: kim.userId })
      .mutation(api.miniStore.setStoreProductPrice, {
        productId: catalogue[0],
        price: "KSh 1,500",
      });

    const payload = await t.query(internal.storeAI._buildCampaignSyncPayload, {
      userId: kim.userId,
    });
    const campaign = (payload as any).campaigns.find(
      (c: any) => c.key === `product-${catalogue[0]}`,
    );
    expect(campaign.dmMessage).toContain("KSh 1,500");
    // The catalogue amount must never surface through this shop.
    expect(campaign.dmMessage).not.toContain("KES 100");
    // The price list DM (full-catalog request) carries the same amount.
    const catalog = (payload as any).campaigns.find((c: any) => c.key === "catalog");
    expect(catalog.dmMessage).toContain("KSh 1,500");
  });
});
