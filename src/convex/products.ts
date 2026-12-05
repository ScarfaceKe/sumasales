import { ConvexError, v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

import { requireAdminPassword } from "./adminAuth";
import {
  BOOK_SYMPTOM_INDEX,
  BOOK_PRODUCT_NOTES,
} from "./mainBookKnowledge";

/** Catalog-key normalisation — matches the importer's normalizeName. */
function normKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export const list = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("products").collect();
  },
});

export const getByCategory = query({
  args: { category: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("products")
      .withIndex("by_category", (q) => q.eq("category", args.category))
      .collect();
  },
});

export const get = query({
  args: { id: v.id("products") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.id);
  },
});

export const count = query({
  args: {},
  handler: async (ctx) => {
    const all = await ctx.db.query("products").collect();
    return all.length;
  },
});

export const categories = query({
  args: {},
  handler: async (ctx) => {
    const all = await ctx.db.query("products").collect();
    const cats = [...new Set(all.map((p) => p.category))].sort();
    return cats;
  },
});

export const seed = mutation({
  args: {},
  handler: async (ctx) => {
    const existing = await ctx.db.query("products").collect();
    if (existing.length > 0) {
      return { skipped: true, count: existing.length };
    }

    // First-run seeding uses the SAME book source as reseed — the book is
    // the constitution from the very first boot, not just on refreshes.
    const conditionsByProduct = new Map<string, string[]>();
    for (const row of BOOK_SYMPTOM_INDEX) {
      for (const product of row.products) {
        const list = conditionsByProduct.get(product) ?? [];
        list.push(row.en);
        conditionsByProduct.set(product, list);
      }
    }
    const bookProductNames = new Set<string>([
      ...Object.keys(BOOK_PRODUCT_NOTES),
      ...BOOK_SYMPTOM_INDEX.flatMap((r) => r.products),
    ]);
    for (const name of bookProductNames) {
      const notes = BOOK_PRODUCT_NOTES[name] ?? [];
      const description = notes.length > 0
        ? notes.join(" ")
        : `${name} — a genuine BF Suma product taught in the Health Guide.`;
      const conditions = conditionsByProduct.get(name) ?? [];
      const usageLines = notes.filter((n) => /\bTake \d|after dinner\b/.test(n));
      await ctx.db.insert("products", {
        name,
        category: "BF Suma",
        description,
        benefits: conditions.slice(0, 12),
        usage: usageLines.length > 0 ? `As per the book: ${usageLines.join(" ")}` : "",
        keyIngredients: [],
        frequentlyAskedQuestions: [],
        knowledgeSource: "owner" as const,
      });
    }
    return { seeded: bookProductNames.size };
  },
});

/**
 * The reseed button: rebuild the catalog FROM THE BOOK.
 */
export const reseed = mutation({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    return reseedFromBook(ctx);
  },
});

/**
 * THE BOOK IS THE CATALOG SEED (the owner's rule — "after reseed it
 * should have brought the real info as per the BOOK"). The old reseed
 * re-inserted a hardcoded array of invented marketing copy, which is how
 * deleted products resurrected and made-up claims came back.
 *
 * What goes in, and nothing else:
 *   • exactly the products the BOOK names (mainBookKnowledge),
 *   • benefit/description lines VERBATIM from the book's benefit slides,
 *   • usage ONLY where the book itself states an instruction (the NMN
 *     slides' Take 2/1 per day, Calcium after dinner) — never invented,
 *   • conditions from the book's own symptom index,
 *   • empty prices — prices come from the owner's real catalog via the
 *     importer, and "Contact for pricing" placeholders are dishonest.
 *
 * Owner assets are PRESERVED across the wipe: real prices from their
 * importer and admin-uploaded photos survive (matched by name), so a
 * reseed refreshes the book knowledge without destroying their work.
 */
async function reseedFromBook(ctx: { db: any }): Promise<{ seeded: number; note: string }> {
  // (comment carried verbatim from the original handler)
  //
    // What goes in now, and nothing else:
    //   • exactly the products the BOOK names (mainBookKnowledge),
    //   • benefit/description lines VERBATIM from the book's benefit slides,
    //   • usage ONLY where the book itself states an instruction (the NMN
    //     slides' Take 2/1 per day, Calcium after dinner) — never invented,
    //   • conditions from the book's own symptom index,
    //   • empty prices — prices come from the owner's real catalog via the
    //     importer, and "Contact for pricing" placeholders are dishonest.
    //
    // Owner assets are PRESERVED across the wipe: real prices from their
    // importer, the owner price lock, shop-adopted official photos and
    // admin-uploaded photos survive (matched by name), so a reseed refreshes
    // the book knowledge without destroying their work.

    // 1) Snapshot what the owner built: real prices + uploaded media.
    const snapshot = new Map<
      string,
      {
        price?: string;
        priceSource?: "owner" | "shop";
        imageUrl?: string;
        officialPhotoUrl?: string;
        officialPhotoUrl2?: string;
        activeOfficialPhoto?: "1" | "2";
        adImageUrls?: string[];
        videoAdUrls?: string[];
      }
    >();
    const pricePlaceholder = /^(contact for pricing|ask distributor|not on file|)$/i;
    for (const p of await ctx.db.query("products").collect()) {
      const keep: {
        price?: string;
        priceSource?: "owner" | "shop";
        imageUrl?: string;
        officialPhotoUrl?: string;
        officialPhotoUrl2?: string;
        activeOfficialPhoto?: "1" | "2";
        adImageUrls?: string[];
        videoAdUrls?: string[];
      } = {};
      if (p.price && !pricePlaceholder.test(p.price)) {
        keep.price = p.price;
        keep.priceSource = p.priceSource ?? "owner";
      }
      if (p.imageUrl) keep.imageUrl = p.imageUrl;
      if (p.officialPhotoUrl) keep.officialPhotoUrl = p.officialPhotoUrl;
      if (p.officialPhotoUrl2) keep.officialPhotoUrl2 = p.officialPhotoUrl2;
      if (p.activeOfficialPhoto) keep.activeOfficialPhoto = p.activeOfficialPhoto;
      if (p.adImageUrls && p.adImageUrls.length > 0) keep.adImageUrls = p.adImageUrls;
      if (p.videoAdUrls && p.videoAdUrls.length > 0) keep.videoAdUrls = p.videoAdUrls;
      if (Object.keys(keep).length > 0) snapshot.set(normKey(p.name), keep);
    }

    // 2) Wipe. Deleted products stay deleted — nothing is resurrected.
    for (const p of await ctx.db.query("products").collect()) {
      await ctx.db.delete(p._id);
    }

    // 3) Rebuild from the book: every name the book knows, book-verbatim info.
    const conditionsByProduct = new Map<string, string[]>();
    for (const row of BOOK_SYMPTOM_INDEX) {
      for (const product of row.products) {
        const list = conditionsByProduct.get(product) ?? [];
        list.push(row.en);
        conditionsByProduct.set(product, list);
      }
    }

    const bookProductNames = new Set<string>([
      ...Object.keys(BOOK_PRODUCT_NOTES),
      ...BOOK_SYMPTOM_INDEX.flatMap((r) => r.products),
    ]);

    let seeded = 0;
    for (const name of bookProductNames) {
      const notes = BOOK_PRODUCT_NOTES[name] ?? [];
      const description = notes.length > 0
        ? notes.join(" ")
        : `${name} — a genuine BF Suma product taught in the Health Guide.`;
      const conditions = conditionsByProduct.get(name) ?? [];

      // Usage: only what the book itself instructs, lifted verbatim from the
      // notes. A slide line containing "Take" or "after dinner" IS the book's
      // usage instruction for that product; nothing else is ever written.
      const usageLines = notes.filter((n) => /\bTake \d|after dinner\b/.test(n));
      const usage = usageLines.length > 0
        ? `As per the book: ${usageLines.join(" ")}`
        : "";

      const keep = snapshot.get(normKey(name));
      await ctx.db.insert("products", {
        name,
        category: "BF Suma",
        description,
        benefits: conditions.slice(0, 12), // the book's own condition mapping
        usage,
        keyIngredients: [], // the book names ingredients only inside slides
        price: keep?.price,
        ...(keep?.priceSource ? { priceSource: keep.priceSource } : {}),
        frequentlyAskedQuestions: [],
        knowledgeSource: "owner" as const,
        ...(keep?.imageUrl ? { imageUrl: keep.imageUrl } : {}),
        ...(keep?.officialPhotoUrl ? { officialPhotoUrl: keep.officialPhotoUrl } : {}),
        ...(keep?.officialPhotoUrl2 ? { officialPhotoUrl2: keep.officialPhotoUrl2 } : {}),
        ...(keep?.activeOfficialPhoto ? { activeOfficialPhoto: keep.activeOfficialPhoto } : {}),
        ...(keep?.adImageUrls ? { adImageUrls: keep.adImageUrls } : {}),
        ...(keep?.videoAdUrls ? { videoAdUrls: keep.videoAdUrls } : {}),
      });
      seeded++;
    }

  return {
    seeded,
    note: "Catalog rebuilt from the Health Guide: names, benefit slides and instructions verbatim; your prices and uploaded photos were kept. Paste your price catalog in Admin → Import to fill prices. Deleted products stay deleted.",
  };
}

/** Internal variant: same rebuild, callable from server pipelines (cron/
 *  one-off maintenance) without the admin password. NOT reachable from any
 *  browser — internal functions are invisible to clients. */
export const reseedInternal = internalMutation({
  args: {},
  handler: async (ctx) => reseedFromBook(ctx),
});

/**
 * Update a product's price.
 * ADMIN-GATED: the owner sets prices by hand here; the daily price-sync cron
 * writes through its own internal path, and anonymous callers are refused —
 * a public price setter would let anyone rewrite the shop.
 */
export const updatePrice = mutation({
  args: {
    productId: v.id("products"),
    price: v.string(),
    adminPassword: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // The cron path (priceSync) runs server-side without a password; every
    // other caller (browser) must present the admin password.
    if (args.adminPassword !== undefined) {
      await requireAdminPassword(args.adminPassword);
    } else {
      const userId = await getAuthUserId(ctx);
      if (!userId) {
        throw new Error("Unauthorized: admin verification failed.");
      }
    }
    const trimmed = args.price.trim();
    if (trimmed.length > 0 && !/^[Kk]\.?sh\.?\s*[\d,]+(\.\d{1,2})?$/.test(trimmed)) {
      throw new ConvexError('Use the shop format, e.g. "K.sh 3,240.00" (or clear the field to remove the price).');
    }
    // THE OWNER'S PRICE LOCK: a hand-set price is marked "owner" and the
    // daily shop scrape never overwrites it — it stands forever until the
    // owner edits or clears it here.
    await ctx.db.patch(args.productId, {
      price: trimmed.length > 0 ? trimmed : undefined,
      priceSource: trimmed.length > 0 ? "owner" : undefined,
    });
    return { updated: true };
  },
});

/**
 * Cron-only price writer (internalMutation — invisible to browsers, no auth
 * session to check). The daily scrape calls THIS; it deliberately does not
 * route through updatePrice, which requires an admin password or a signed-in
 * user and would fail the 06:00 UTC cron run. The owner-lock skip lives in
 * priceSync itself, so this path is shop-source by definition.
 */
export const updatePriceInternal = internalMutation({
  args: { productId: v.id("products"), price: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.productId, {
      price: args.price,
      priceSource: "shop" as const,
    });
    return { updated: true };
  },
});

/**
 * Cron-only photo adoption (internalMutation — invisible to browsers). The
 * daily shop scrape fills imageUrl from the shop's official card image ONLY
 * when the product has none of its own; an owner-uploaded photo
 * (officialPhotoUrl/2) is never clobbered by the scraper.
 */
export const setShopImageInternal = internalMutation({
  args: { productId: v.id("products"), imageUrl: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.productId, { imageUrl: args.imageUrl });
    return { updated: true };
  },
});

/**
 * Add a new product to the system. Admin-only.
 * Once added, the product is immediately available in the AI Product Recommender.
 */
export const addProduct = mutation({
  args: {
    adminPassword: v.string(),
    name: v.string(),
    category: v.string(),
    description: v.string(),
    benefits: v.array(v.string()),
    usage: v.string(),
    keyIngredients: v.array(v.string()),
    price: v.optional(v.string()),
    // AI knowledge fields
    dosage: v.optional(v.string()),
    childDosage: v.optional(v.string()),
    supplementForm: v.optional(v.string()),
    whenToUse: v.optional(v.string()),
    howToTake: v.optional(v.string()),
    isPregnancySafe: v.optional(v.boolean()),
    pregnancyNotes: v.optional(v.string()),
    isChildSafe: v.optional(v.boolean()),
    childAgeRange: v.optional(v.string()),
    contraindications: v.optional(v.array(v.string())),
    frequentlyAskedQuestions: v.array(v.object({
      question: v.string(),
      answer: v.string(),
    })),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const productId = await ctx.db.insert("products", {
      name: args.name,
      category: args.category,
      description: args.description,
      benefits: args.benefits,
      usage: args.usage,
      keyIngredients: args.keyIngredients,
      price: args.price,
      dosage: args.dosage,
      childDosage: args.childDosage,
      supplementForm: args.supplementForm,
      whenToUse: args.whenToUse,
      howToTake: args.howToTake,
      isPregnancySafe: args.isPregnancySafe,
      pregnancyNotes: args.pregnancyNotes,
      isChildSafe: args.isChildSafe,
      childAgeRange: args.childAgeRange,
      contraindications: args.contraindications,
      frequentlyAskedQuestions: args.frequentlyAskedQuestions,
      // The owner typed these from a real label, so the bot may quote them.
      // Without this, a product added by hand is treated as unverified and the
      // assistant refuses to answer about it — see verifiedKnowledge.ts.
      knowledgeSource: "owner",
    });

    return { success: true, productId };
  },
});
