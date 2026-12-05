/**
 * REFERRAL LOOP — pure, first-party and deterministic.
 *
 * Every store gets a share code derived from its own row, so existing
 * storefronts get referrals without a migration. A shared link carries
 * `?ref=CODE`; the storefront records an aggregate visit and any order tap.
 * No buyer name or phone number is stored here.
 */

export type ReferralStore = {
  _id: string;
  storeSlug: string;
};

/**
 * Uppercase letters/digits only. It is safe in a URL and easy to read out.
 * Derived from the row id, NOT the slug: a store can be renamed (which gives
 * it a new slug) and every old referral link must keep working.
 */
export function referralCodeForStore(store: ReferralStore): string {
  const suffix = store._id.replace(/[^A-Za-z0-9]/g, "").slice(-8).toUpperCase();
  return `SUMA${suffix || "STORE"}`;
}

export function normaliseReferralCode(raw: string | null | undefined): string {
  return (raw ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 16);
}

export function isValidReferralCode(
  raw: string | null | undefined,
  store: ReferralStore,
): boolean {
  const code = normaliseReferralCode(raw);
  return code.length > 0 && code === referralCodeForStore(store);
}

export function buildReferralLink(input: {
  baseUrl: string;
  storeSlug: string;
  code: string;
}): string {
  const base = input.baseUrl.replace(/\/+$/, "");
  const slug = encodeURIComponent(input.storeSlug);
  return `${base}/store/${slug}?ref=${encodeURIComponent(input.code)}`;
}

/** The reward is copy the owner confirms in WhatsApp; it never edits a price. */
export function normaliseReferralReward(raw: string | null | undefined): string {
  const value = (raw ?? "").replace(/\s+/g, " ").trim();
  return value.slice(0, 120);
}

export function defaultReferralReward(): string {
  return "A small thank-you gift on your first order";
}
