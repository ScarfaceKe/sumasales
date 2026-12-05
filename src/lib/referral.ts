/**
 * Browser-side referral identity. The id is random and local; it exists only
 * to dedupe one store visit per browser and is never tied to a customer name
 * or phone number.
 */
const REFERRAL_VISITOR_STORAGE = "sumasales_referral_visitor";

export function referralVisitorId(): string {
  try {
    const existing = localStorage.getItem(REFERRAL_VISITOR_STORAGE);
    if (existing) return existing;
    const next =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(REFERRAL_VISITOR_STORAGE, next);
    return next;
  } catch {
    return `r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function referralCodeFromSearch(search?: string): string {
  const query = search ?? (typeof window !== "undefined" ? window.location.search : "");
  return new URLSearchParams(query).get("ref")?.trim() ?? "";
}

export function buildStoreReferralLink(input: {
  origin: string;
  storeSlug: string;
  code: string;
}): string {
  const base = input.origin.replace(/\/+$/, "");
  return `${base}/store/${encodeURIComponent(input.storeSlug)}?ref=${encodeURIComponent(input.code)}`;
}
