/**
 * WELCOME ASSET POLICY — which product media carries a newcomer's FIRST post.
 *
 * THE OWNER'S RULE (verbatim intent): a person who chose products — products
 * that already carry an uploaded video ad or a photo — must get a post. And if
 * one of the products they chose HAS a video ad uploaded, that post must be
 * that video (a reel), not a photo grabbed from some other product that merely
 * sorted first.
 *
 * THE BUG THIS REPLACES: the picker walked the rotation ONE product at a time
 * and returned that product's photo the moment it had one. So a newcomer whose
 * least-recently-posted choice happened to be a photo-only product got a feed
 * post even though a DIFFERENT chosen product had a video ad sitting there —
 * and on TikTok (`videoOnly`) the same walk could skip a perfectly good video
 * further down the list only because an early product had no video.
 *
 * The picker is now ordered passes, not one walk:
 *   1. VIDEO FIRST — any chosen product with a real video ad becomes a reel.
 *   2. OWN VIDEO — no ad video? The distributor's own uploaded (ready) video
 *      for a chosen product carries the reel; it is their own file, and the
 *      publisher re-verifies its owner before sending.
 *   3. PHOTO FALLBACK — only when no chosen product has a video: the
 *      product's own photo (an uploaded ad image, else its catalogue photo)
 *      becomes a feed post. Nothing is invented, no other product's media is
 *      borrowed.
 *
 * Within each media tier a DIFFERENT product is preferred when the caller
 * excludes the one the other platform just used (the owner's "Facebook and
 * Instagram reels are different products" rule), but the exclusion is a
 * PREFERENCE, never a reason to leave a platform blank: a distributor with a
 * single postable product still gets both posts rather than one.
 *
 * Kept as a pure module (like adMediaPolicy.ts / trendFetchPolicy.ts) so the
 * contract is unit-tested directly instead of through Convex internals.
 */

import { postableImageAssets } from "./adMediaPolicy";

/** One chosen product, already joined to its product row. */
export interface WelcomeCandidate {
  productId: string;
  productName: string;
  videoAdUrls?: string[] | undefined;
  adImageUrls?: string[] | undefined;
  officialPhotoUrl?: string | undefined;
  imageUrl?: string | undefined;
  /**
   * The distributor's OWN uploaded video for THIS product (gallery row with
   * status "ready"). It is a real video for a product they actually chose, and
   * the publisher re-verifies its owner before the send — so it is a legitimate
   * video tier when the catalogue has no made-for-ad video. Only the pin is
   * carried here; the file URL is resolved (and ownership-checked) at publish.
   */
  ownVideo?: { videoGalleryId: string } | undefined;
  /** Rotation position — null/undefined means "never posted". */
  lastPostedAt?: number | null;
}

export interface WelcomePick {
  productId: string;
  productName: string;
  /** Media URL; undefined for an own-gallery-video pick (resolved at publish). */
  assetUrl: string | undefined;
  mediaType: "video" | "image";
  format: "reel" | "feed";
  /** Set when the pick is the distributor's own gallery video (RULE 1 pin). */
  videoGalleryId?: string | undefined;
}

export interface WelcomePickOptions {
  /** A product the second platform must not reuse (null = no restriction). */
  excludeProductId?: string | undefined;
  /** TikTok is video-only: a photo must never be offered as a lie. */
  videoOnly?: boolean | undefined;
}

/** Drop empty/blank entries so a stray "" never becomes the chosen asset. */
function usable(urls: string[] | undefined | null): string[] {
  if (!Array.isArray(urls)) return [];
  return urls.filter((u): u is string => typeof u === "string" && u.trim().length > 0);
}

/**
 * Rotation order: never-posted products first, then least recently posted —
 * the same "today's product" lead the planner uses.
 */
export function orderWelcomeCandidates(
  candidates: WelcomeCandidate[],
): WelcomeCandidate[] {
  return [...candidates].sort((a, b) => {
    const aAt = typeof a.lastPostedAt === "number" ? a.lastPostedAt : null;
    const bAt = typeof b.lastPostedAt === "number" ? b.lastPostedAt : null;
    if (aAt === null && bAt === null) return 0;
    if (aAt === null) return -1;
    if (bAt === null) return 1;
    return aAt - bAt;
  });
}

/**
 * Pick the media for ONE welcome post, or null when the newcomer has nothing
 * postable at all (the caller then records `no-asset-yet` and the backstop
 * retries when media lands).
 */
export function pickWelcomeMedia(
  candidates: WelcomeCandidate[],
  opts: WelcomePickOptions = {},
): WelcomePick | null {
  const ordered = orderWelcomeCandidates(candidates);

  // PASS ORDER: the media tier decides first and VIDEO always beats a photo —
  // the owner's rule is that the newcomer's first post is a reel. Three tiers,
  // best first:
  //   1. `adVideo`  — the product's made-for-ad video (best asset there is)
  //   2. `ownVideo` — the distributor's OWN ready gallery video for the same
  //                   chosen product (a real video, owner-verified at publish)
  //   3. `image`    — the product's own photo, only when no video exists
  // Inside each tier a product other than the excluded one is preferred. So a
  // second platform takes another product's video when one exists, and only
  // repeats the first platform's product when that is the ONLY way it gets a
  // post at all.
  type Tier = "adVideo" | "ownVideo" | "image";
  type Pass = { tier: Tier; exclude?: string };
  const passes: Pass[] = [];
  for (const tier of ["adVideo", "ownVideo", "image"] as const) {
    // TikTok feed posts are videos only — a photo here would be a lie.
    if (tier === "image" && opts.videoOnly) break;
    if (opts.excludeProductId) passes.push({ tier, exclude: opts.excludeProductId });
    passes.push({ tier });
  }

  for (const pass of passes) {
    for (const candidate of ordered) {
      if (pass.exclude && candidate.productId === pass.exclude) continue;

      if (pass.tier === "adVideo") {
        const assetUrl = usable(candidate.videoAdUrls)[0];
        if (!assetUrl) continue;
        return {
          productId: candidate.productId,
          productName: candidate.productName,
          assetUrl,
          mediaType: "video",
          format: "reel",
        };
      }

      if (pass.tier === "ownVideo") {
        const galleryId = candidate.ownVideo?.videoGalleryId;
        if (!galleryId) continue;
        // No URL here by design: the publisher resolves the file from the
        // gallery row AND re-verifies its owner before the send.
        return {
          productId: candidate.productId,
          productName: candidate.productName,
          assetUrl: undefined,
          mediaType: "video",
          format: "reel",
          videoGalleryId: galleryId,
        };
      }

      const assetUrl = postableImageAssets(candidate)[0];
      if (!assetUrl) continue;
      return {
        productId: candidate.productId,
        productName: candidate.productName,
        assetUrl,
        mediaType: "image",
        format: "feed",
      };
    }
  }

  return null;
}
