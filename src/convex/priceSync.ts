/* eslint-disable @typescript-eslint/no-explicit-any */
import { v } from "convex/values";
import { mutation, query, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";

/**
 * Map of BF Suma product names to their shop.bfsuma.com names.
 * Keys are OUR catalog names (the Main Book spellings after the book
 * reseed); values are the names as they appear on the shop.
 */
const PRODUCT_NAME_MAP: Record<string, string> = {
  // The shop sells the calcium+D3 chewable as "Femicalcium D3"; the book's
  // catalog name for the same product is the milk-tablet spelling.
  "Calcium & Vitamin D3 Milk Tablet": "Femicalcium D3",
  "Detoxilive Pro Oil Capsules": "Detoxilive pro oil capsules",
  "Pure & Broken Ganoderma Spores": "BF Suma Pure & Broken Ganoderma Spores",
  "FemiCare Feminine Cleanser": "FemiCare (FEMININE CLEANSER)",
  "NMN DUO RELEASE": "NMN-Duo Release",
  "NMN SHARP MIND": "NMN-Sharp Mind",
  "NTDiarr Pills 50's": "Ntdiarr Pills 50's",
  "Probio 3+": "Probio3 (Straweberry Flavor) 30's",
  "SLEEP BEAUTY Tablet": "SLEEP BEAUTY",
  "COOLROLL": "Cool Roll",
  "Anatic Herbal Essence Soap": "Anatic Herbal Essence Soap",
  "Dr.Ts Toothpaste": "Dr Ts Toothpaste",
  "MicrO2 Cycle Tablets": "MicrO2",
  "Suma Grand Beauty Set": "BF SUMA GRAND",
  "Youth Refreshing Facial Cleanser": "Youth Refreshing Facial Cleanser",
  "Youth Essence Toner": "Youth Essence Toner",
  "Youth Essence Facial Cream": "Youth Essence Facial Cream",
  "Youth Essence Lotion": "Youth Essence Lotion",
  "Youth Essence Facial Mask": "Youth Essence Facial Mask",
  "Veggie Veggie": "VEGGIE VEGGIE",
  "Xpower Man Coffee": "X Power Coffee",
  "Relivin Tea": "Relivin Tea",
  "Quad-Reishi": "Quad-Reishi",
  "Novel-Depile Capsules": "Novel-Depile",
  "Ez-Xlim Tablets": "Ez-xlim",
  "Sharp Vision Chewable Tablet": "Blueberry Chewable Tablets for Sharp Vision",
  "4 in 1 Reishi Coffee": "4 in 1 Reishi Coffee",
  "4 in 1 Ginseng Coffee": "4 in 1 Ginseng Coffee",
  "4 in 1 Cordyceps Coffee": "4 in 1 Cordyceps Coffee",
  "GymEffect Tablets": "GymEffect",
  "ArthroXtra": "ArthroXtra",
  "ZaminoCal Plus": "ZaminoCal Plus",
  "Feminergy": "Feminergy",
  "YouthEver": "YouthEver",
  "Cerebrain": "Cerebrain",
};

/**
 * Split the all-products page into per-card chunks. Every product on the
 * ueeshop grid is one <dl class="pro_item [fir]"> block that contains its
 * own name anchor, card image and price span — parsing per-card means nav
 * menus and banners can never bleed into a product's data. (Every 5th card
 * carries an extra "fir" class — it must be split on too or those products
 * silently vanish.)
 */
function shopProductCards(html: string): string[] {
  return html.split(/<dl class="pro_item[^"]*">/).slice(1);
}

/** The product name of a card (the themes_products_title anchor's title attr). */
export function shopCardName(card: string): string | null {
  const m =
    /class="themes_products_title"[^>]*title="([^"]{4,90})"/.exec(card) ??
    /class="themes_products_title"[^>]*>([^<]{4,90})</.exec(card);
  if (!m) return null;
  const name = m[1].replace(/&amp;/g, "&").trim();
  return name && !/^http/i.test(name) ? name : null;
}

/**
 * Scrape OFFICIAL PRODUCT PHOTOS from the same shop HTML.
 *
 * Each card carries its official image inside the pic_box anchor:
 *   <a class="pic_box" …><img src="//ueeshop.ly200-cdn.com/u_file/…/<hash>.png.240x240.png" alt="NMN-Duo Release" /></a>
 * The thumbnail suffix `.240x240.<ext>` is a resize hint — verified on the
 * CDN: stripping the WHOLE suffix yields the full-size original
 * (`<hash>.<ext>.240x240.<ext>` → `<hash>.<ext>`), while keeping the base
 * name with a doubled extension 404s. The caller HEAD-checks and falls back
 * to the thumbnail if the original is gone. Returns shop-title → absolute
 * https URL (https: is required; the protocol-relative form breaks WhatsApp
 * previews and Convex storage validation).
 */
export function parseShopImages(html: string): Map<string, string> {
  const images = new Map<string, string>();
  for (const card of shopProductCards(html)) {
    const name = shopCardName(card);
    if (!name) continue;
    const imgMatch = /<img[^>]*src="(\/+[^" ]*ueeshop\.ly200-cdn\.com[^" ]*)"/.exec(card);
    if (!imgMatch) continue;
    const thumb = imgMatch[1].replace(/^\/+/, "https://");
    const full = thumb.replace(/\.240x240\.(png|jpe?g|gif|webp)$/i, "");
    images.set(name, full);
  }
  return images;
}

/**
 * Parse prices from the BF Suma shop HTML, per product card.
 *
 * REAL SHOP FORMAT (reverse-engineered from shop.bfsuma.com): each card's
 * price span carries the KES amount as its INNER TEXT — the `data` /
 * `data-mall-price` attributes are USD (rate ≈135) and must NOT be used:
 *   <div class="pro_name"><a … title="NMN-Duo Release">NMN-Duo Release</a></div>
 *   <div class="pro_price …"><em class="currency_data">K.sh</em><span class="price_data" data="179" data-mall-price="179.00" keyid="178">24165.00</span></div>
 * Shop-only junk rows ("test only", price 1.00) are skipped.
 */
export function parseShopPrices(html: string): Map<string, string> {
  const prices = new Map<string, string>();
  for (const card of shopProductCards(html)) {
    const name = shopCardName(card);
    if (!name) continue;
    const priceMatch = /class="price_data"[^>]*>([\d.,]+)</.exec(card);
    if (!priceMatch) continue;
    const value = Number(priceMatch[1].replace(/,/g, ""));
    if (!Number.isFinite(value) || value <= 1) continue; // junk/placeholder rows
    prices.set(
      name,
      `K.sh ${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
    );
  }
  return prices;
}

/**
 * Cron-compatible: Sync prices from bfsuma.com shop.
 * Runs daily to check for price changes.
 */
export const cronSyncPrices = internalAction({
  args: {},
  handler: async (ctx) => {
    try {
      // Fetch the BF Suma shop page
      const response = await fetch("https://shop.bfsuma.com/ke/all-products-c0378");

      if (!response.ok) {
        throw new Error(`Failed to fetch shop page: ${response.status}`);
      }

      const html = await response.text();
      const shopPrices = parseShopPrices(html);
      const shopImages = parseShopImages(html);

      // Get all products from our database
      const products = await ctx.runQuery("products:list" as any);
      const priceUpdates: Array<{ productName: string; oldPrice: string; newPhoto: boolean }> = [];

      // Match shop prices + official photos to our products
      for (const product of products) {
        const shopName = PRODUCT_NAME_MAP[product.name] || product.name;

        // OFFICIAL PHOTO: when the shop has an image for this product and we
        // have none of our own yet, adopt the shop's. An owner-uploaded photo
        // (officialPhotoUrl) is NEVER clobbered, and once adopted it survives
        // reseed via the normal snapshot. The full-size URL is HEAD-checked
        // against the CDN; if the original is gone we keep the shop's own
        // 240x240 thumbnail instead of storing a broken link.
        const shopImage = shopImages.get(shopName);
        if (shopImage && !product.officialPhotoUrl && product.imageUrl !== shopImage) {
          let chosen = shopImage;
          try {
            const head = await fetch(shopImage, { method: "HEAD" });
            if (!head.ok) {
              const thumbMatch = /\.((?:png|jpe?g|gif|webp))$/i.exec(shopImage);
              const thumb = thumbMatch
                ? `${shopImage}.240x240.${thumbMatch[1].toLowerCase()}`
                : null;
              const thumbHead = thumb ? await fetch(thumb, { method: "HEAD" }) : null;
              if (thumbHead?.ok) chosen = thumb as string;
            }
          } catch {
            // network hiccup on the CDN — keep the full-size URL as chosen
          }
          await ctx.runMutation("products:setShopImageInternal" as any, {
            productId: product._id,
            imageUrl: chosen,
          });
          priceUpdates.push({ productName: product.name, oldPrice: product.price || "Not set", newPhoto: true });
        }

        // THE OWNER'S PRICE LOCK: a price the admin typed by hand
        // (priceSource === "owner") is NEVER overwritten by the scrape —
        // it stands until the owner edits it themselves.
        if ((product as any).priceSource === "owner") continue;
        const shopPrice = shopPrices.get(shopName);

        if (shopPrice && shopPrice !== product.price) {
          // Price changed! Write via the internal cron path (updatePrice
          // itself needs a password or a signed-in user).
          await ctx.runMutation(internal.products.updatePriceInternal, {
            productId: product._id,
            price: shopPrice,
          });

          // Log the price change
          await ctx.runMutation("priceSync:logPriceChange" as any, {
            productName: product.name,
            oldPrice: product.price || "Not set",
            newPrice: shopPrice,
            source: "shop.bfsuma.com",
          });

          priceUpdates.push({
            productName: product.name,
            oldPrice: product.price || "Not set",
            newPhoto: false,
          });
        }
      }

      return {
        success: true,
        productsChecked: products.length,
        pricesUpdated: priceUpdates.filter((u) => !u.newPhoto).length,
        photosAdopted: priceUpdates.filter((u) => u.newPhoto).length,
        updates: priceUpdates,
      };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : "Unknown error",
      };
    }
  },
});

/**
 * Log a price change.
 */
export const logPriceChange = mutation({
  args: {
    productName: v.string(),
    oldPrice: v.string(),
    newPrice: v.string(),
    source: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("priceSyncLog", {
      productName: args.productName,
      oldPrice: args.oldPrice,
      newPrice: args.newPrice,
      source: args.source,
      syncedAt: Date.now(),
    });
  },
});

/**
 * Get recent price changes.
 */
export const getRecentChanges = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("priceSyncLog")
      .order("desc")
      .take(args.limit ?? 20);
  },
});

/**
 * Get price sync stats.
 */
export const getSyncStats = query({
  args: {},
  handler: async (ctx) => {
    const allLogs = await ctx.db.query("priceSyncLog").collect();
    const now = Date.now();
    const last24h = allLogs.filter((l) => now - l.syncedAt < 24 * 60 * 60 * 1000);
    const last7d = allLogs.filter((l) => now - l.syncedAt < 7 * 24 * 60 * 60 * 1000);

    return {
      totalChanges: allLogs.length,
      last24h: last24h.length,
      last7d: last7d.length,
      recentChanges: allLogs.slice(0, 10),
    };
  },
});
