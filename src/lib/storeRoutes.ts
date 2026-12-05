/**
 * Route classification for the public storefront.
 *
 * The store is served on two URL shapes:
 *   /store/<slug>  and  /<username>
 * The marketing site owns the other single-segment routes, so those must stay
 * out of this list. Keeping this in one place lets the app chrome hide the
 * platform support widgets on ANY premium member's store without changing the
 * main website's routes or pages.
 */

const NON_STOREFRONT_ROOTS = new Set([
  "shop",
  "shops",
  "product",
  "auth",
  "select-products",
  "connect-social",
  "dashboard",
  "setup-profile",
  "admin",
  "chamber",
  "r",
  "wa",
  "store",
  "data-deletion",
  "accessibility",
  "rate",
  "privacy",
  "terms",
  "s",
]);

export function isStorefrontPath(pathname: string): boolean {
  const parts = pathname.split("/").filter(Boolean);
  const first = parts[0]?.toLowerCase();
  if (first === "store") {
    // /store/:slug and /store/contact-success are store surfaces; bare
    // /store is not a rendered storefront. React Router matches paths
    // case-insensitively, so the classifier must too.
    return parts.length === 2;
  }
  // /g/:campaignCode is a seller's campaign offer page. It is a store
  // surface, so the platform support widget must never cover its CTA.
  if (first === "g") return parts.length === 2;
  if (parts.length !== 1) return false;
  return !NON_STOREFRONT_ROOTS.has(first);
}
