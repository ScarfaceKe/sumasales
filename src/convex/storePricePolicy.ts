/**
 * PER-DISTRIBUTOR STORE PRICES (owner's rule, 24 Oct 2026).
 *
 * "On the online store … someone can alter the prices for themselves … since
 *  the online store is independent … the prices can be changed for that
 *  particular distributor."
 *
 * A distributor's own price is a row on THEIR shopfront
 * (`miniStores.priceOverrides`). The shared catalogue (`products.price`) is
 * never written: an admin still owns the catalogue price, every other
 * distributor keeps selling at it, and a premium shop owner can charge what
 * their own stock, delivery and margin actually cost.
 *
 * Every read path resolves the shop's price ON TOP of the catalogue price
 * through `applyStorePrices`, so the shop page, the order chat and the AI's
 * DMs can never quote two different numbers for the same product.
 */

/** One distributor's price for one product. */
export type StorePriceOverride = {
  productId: string;
  price: string;
};

export type StorePriceEdit =
  | { ok: true; price: string | null }
  | { ok: false; reason: string };

/**
 * A price is what the distributor types ("KSh 1,500", "2,300/-"), kept
 * verbatim after whitespace cleanup — never reformatted, because a shop may
 * price in KSh, in USD, or as "1,500 plus delivery".
 *
 * Empty means "use the catalogue price again" (clearing an override), which is
 * why it is a valid edit rather than an error.
 */
export const MAX_STORE_PRICE_LENGTH = 28;

export function parseStorePrice(raw: unknown): StorePriceEdit {
  const text = typeof raw === "string" ? raw : "";
  // One line, one price: control characters die, runs of whitespace collapse.
  // A price is shown in a badge and quoted in a chat message — never a wall.
  const cleaned = text
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (cleaned === "") return { ok: true, price: null };
  if (cleaned.length > MAX_STORE_PRICE_LENGTH) {
    return {
      ok: false,
      reason: `Keep a price under ${MAX_STORE_PRICE_LENGTH} characters — e.g. KSh 1,500.`,
    };
  }
  // A price with no digit is not a price ("Contact us" belongs in the
  // catalogue, not in the badge a customer reads as the amount to pay).
  if (!/\d/.test(cleaned)) {
    return {
      ok: false,
      reason: "A price needs a number — e.g. KSh 1,500.",
    };
  }
  return { ok: true, price: cleaned };
}

/** The price this shop set for `productId`, or null when it has none. */
export function overrideFor(
  overrides: readonly StorePriceOverride[] | null | undefined,
  productId: string,
): string | null {
  if (!overrides || overrides.length === 0) return null;
  const row = overrides.find((o) => String(o.productId) === String(productId));
  return row?.price ? row.price : null;
}

/**
 * Catalogue products with THIS shop's prices applied.
 *
 * `customPrice` is surfaced so the dashboard can say "your price" and the
 * shop can badge it; the catalogue price is untouched in the database either
 * way.
 */
export function applyStorePrices<T extends { _id: string; price?: string }>(
  products: readonly T[],
  overrides: readonly StorePriceOverride[] | null | undefined,
): (T & { customPrice: boolean })[] {
  return products.map((product) => {
    const own = overrideFor(overrides, product._id);
    return own
      ? { ...product, price: own, customPrice: true }
      : { ...product, customPrice: false };
  });
}
