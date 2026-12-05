/**
 * AD MEDIA POLICY — pure (non-Convex) media selection.
 *
 * THE RULE (owner's update): EVERY product a distributor chose for their
 * rotation must actually get auto-posts — the old rule pushed products with
 * no uploaded ad out of the rotation entirely, so some chosen products
 * never posted while the products WITH ads posted everything. Now:
 *
 *   - PHOTOS: a product with uploaded ad images rotates its ads. A product
 *     with NO ad image falls back to its OWN catalogue photo
 *     (`officialPhotoUrl || imageUrl`) — that image is genuinely that
 *     product's own picture, so the caption and the photo can never
 *     disagree about which product they are selling.
 *   - VIDEOS: unchanged — a video slot only ever carries a real video ad for
 *     the same product. A video cannot be invented, so a product with no
 *     video ad is simply not a video candidate (its photos still rotate).
 *
 * Kept out of postPlanner.ts (which imports Convex runtime values) so the
 * selection contract can be unit-tested in isolation — same split as
 * trendFetchPolicy.ts / trendIngestPolicy.ts.
 */

/** The subset of a product row this policy needs. */
export interface AdMediaProduct {
  videoAdUrls?: string[] | undefined;
  adImageUrls?: string[] | undefined;
  officialPhotoUrl?: string | undefined;
  imageUrl?: string | undefined;
}

/** What the caller is asking for out of this product. */
export interface AdMediaSlot {
  mediaType?: "image" | "video" | null | undefined;
}

export interface PickedAdMedia {
  imageUrl: string;
  mediaType: "image" | "video";
}

/** Drop empty/blank entries so a stray "" never becomes the chosen media. */
function usable(urls: string[] | undefined | null): string[] {
  if (!Array.isArray(urls)) return [];
  return urls.filter((u): u is string => typeof u === "string" && u.trim().length > 0);
}

/**
 * The photo assets a product may serve in a POST slot, best first.
 * Uploaded ad images when the product has them; otherwise the product's
 * OWN catalogue photo (single-entry pool) so every chosen product can
 * still rotate into photo slots.
 */
export function postableImageAssets(
  product: AdMediaProduct | null | undefined,
): string[] {
  if (!product) return [];
  const ads = usable(product.adImageUrls);
  if (ads.length > 0) return ads;
  const own = product.officialPhotoUrl ?? product.imageUrl;
  return typeof own === "string" && own.trim().length > 0 ? [own] : [];
}

/** True when this product can fill a PHOTO post slot (ad or own photo). */
export function hasPostablePhoto(
  product: AdMediaProduct | null | undefined,
): boolean {
  return postableImageAssets(product).length > 0;
}

/** True when this product has at least one real ad asset to post. */
export function hasAdAsset(
  product: AdMediaProduct | null | undefined,
  mediaType?: "image" | "video" | null,
): boolean {
  if (!product) return false;
  if (mediaType === "video") return usable(product.videoAdUrls).length > 0;
  if (mediaType === "image") return usable(product.adImageUrls).length > 0;
  return usable(product.adImageUrls).length > 0 || usable(product.videoAdUrls).length > 0;
}

/**
 * Is the planned media still one this product owns? Now understands BOTH
 * kinds of photo asset: an uploaded ad image AND — when the product owns no
 * ad images — its own catalogue photo (the planner's rotation now serves
 * every chosen product, with or without a made-for-it ad).
 *
 * This is the rule that fixes "the same ad image went out twice in a day".
 * The publisher used to re-derive the asset from a per-post id hash on the way
 * out, which could land on the ad that had just been served. Now the planner's
 * choice stands while it is still valid, and media is only re-picked when that
 * exact asset is gone (deleted or replaced in the admin).
 *
 * Pure so it can be unit-tested — the publisher is a mutation, so anything left
 * inline there is untestable.
 */
export function planStillOwned(
  plannedUrl: string | null | undefined,
  product: AdMediaProduct | null | undefined,
  mediaType?: "image" | "video" | null,
): boolean {
  if (!plannedUrl || !product) return false;
  if (mediaType === "video") {
    return usable(product.videoAdUrls).includes(plannedUrl);
  }
  // Photo: an uploaded ad image OR — when the product owns no ad images —
  // its own catalogue photo the planner's photo lane may have served.
  if (usable(product.adImageUrls).includes(plannedUrl)) return true;
  if (usable(product.adImageUrls).length > 0) return false;
  return postableImageAssets(product).includes(plannedUrl);
}

/**
 * Pick the photo/media for one slot, or null when this product cannot fill it.
 *
 * - A VIDEO slot takes video ads only. TikTok is 24/7 video and reels are
 *   video-only; a photo there is a lie, so we skip rather than downgrade.
 * - An IMAGE slot takes uploaded ad images first; a product with NO ad image
 *   carries its OWN catalogue photo (never another product's, and never a
 *   video) so every chosen product still rotates into photo slots.
 * - Rotation is deterministic so a distributor's week does not reshuffle.
 */
export function pickAdMedia(
  product: AdMediaProduct | null | undefined,
  slot: AdMediaSlot,
  rotationIndex: number,
): PickedAdMedia | null {
  if (!product) return null;
  const idx = Math.abs(Math.trunc(Number(rotationIndex) || 0));

  if (slot.mediaType === "video") {
    const videos = usable(product.videoAdUrls);
    if (videos.length === 0) return null;
    return { imageUrl: videos[idx % videos.length], mediaType: "video" };
  }

  const images = usable(product.adImageUrls);
  if (images.length > 0) {
    return { imageUrl: images[idx % images.length], mediaType: "image" };
  }
  // NO AD IMAGE: serve the product's OWN catalogue photo — every chosen
  // product still rotates, and the caption/image can never disagree about
  // which product they are selling because the photo IS that product's.
  const own = postableImageAssets(product);
  return own.length > 0
    ? { imageUrl: own[idx % own.length], mediaType: "image" }
    : null;
}