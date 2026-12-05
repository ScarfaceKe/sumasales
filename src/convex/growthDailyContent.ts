/**
 * DAILY CONTENT ROTATION — the campaign is one product, but the store sells
 * several. The autopilot must post about what this seller actually sells, not
 * repeat the same product forever.
 *
 * Pure helpers so the scheduling decision is testable without Convex.
 */

export type RotationProduct = {
  id: string;
  name: string;
  description?: string;
  benefits?: string[];
  hasImage: boolean;
};

export type DailyProductChoice = {
  product: RotationProduct;
  isCampaignProduct: boolean;
};

/**
 * Alternate campaign-product days with the store's other sellable products.
 * Every other day keeps the paid/growth focus on the campaign offer while the
 * store stays the source of truth for what is actually available.
 */
export function chooseDailyProduct(
  products: RotationProduct[],
  campaignProductId: string | null,
  dayOffset: number,
): DailyProductChoice | null {
  const sellable = products.filter((product) => product.hasImage);
  if (sellable.length === 0) return null;
  const campaign =
    sellable.find((product) => product.id === campaignProductId) ?? sellable[0];
  const others = sellable.filter((product) => product.id !== campaign.id);

  // Even offsets keep the campaign product in front of buyers. Odd offsets
  // rotate through the other products the store actually carries.
  if (dayOffset % 2 === 0 || others.length === 0) {
    return { product: campaign, isCampaignProduct: true };
  }
  const otherIndex = Math.floor(dayOffset / 2) % others.length;
  return { product: others[otherIndex], isCampaignProduct: false };
}

function clean(text: string | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim();
}

/** A factual caption for a non-campaign product. No invented claims. */
export function buildStoreProductCaption(input: {
  productName: string;
  storeName: string;
  description?: string;
  benefits?: string[];
}): string {
  const benefit = input.benefits?.map(clean).find(Boolean);
  const description = clean(input.description);
  const fact = benefit || description.slice(0, 220);
  return [
    `${input.productName} is available from ${input.storeName}.`,
    fact ? `${fact}${/[.!?]$/.test(fact) ? "" : "."}` : "",
    "Tap the link to see it in the store, then chat with us on WhatsApp for the current price and delivery.",
  ]
    .filter(Boolean)
    .join("\n\n");
}
