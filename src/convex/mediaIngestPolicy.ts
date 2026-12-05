/**
 * MEDIA-INGEST POLICY — pure, testable rules for the external media API
 * (see http.ts ingest routes + ingestMedia.ts for the runtime wiring).
 *
 * The owner's mandate encoded here so code can never drift from it:
 *
 *  • ATTRIBUTION IS EXACT: an ad is attached to the product it was made
 *    for — NEVER a video for product Q saved under product J. Matching is
 *    exact case-insensitive name equality; an unknown or ambiguous name
 *    REJECTS the delivery (nothing is stored), never a guess.
 *  • ALWAYS-CURRENT MEDIA: the factory ships ads the moment they finish,
 *    so every scheduled post re-picks from the product's LIVE pools at
 *    send time — a video that arrived mid-week feeds the very next post.
 */

// ─── Strict product attribution (the never-Q-as-J rule) ────────────────────

export type CatalogEntry = { id: string; name: string };

export type ProductResolution =
  | { ok: true; productId: string; productName: string }
  | { ok: false; status: 404 | 409; error: string };

/**
 * Resolve a product by EXACT name (case-insensitive, trimmed). No prefix,
 * substring or fuzzy matching — ever. Zero matches → 404. More than one
 * catalog row sharing the same name (case/spacing aside) → 409: the caller
 * must rename one product or send productId. A guess is never made.
 */
export function resolveProductName(
  catalog: CatalogEntry[],
  rawName: string,
): ProductResolution {
  const wanted = (rawName ?? "").trim().toLowerCase();
  if (!wanted) {
    return { ok: false, status: 404, error: "Provide productId or productName" };
  }
  const matches = catalog.filter((p) => p.name.trim().toLowerCase() === wanted);
  if (matches.length === 0) {
    return {
      ok: false,
      status: 404,
      error: `Product not found: "${rawName.trim()}". Use the EXACT name from the catalog.`,
    };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      status: 409,
      error: `Ambiguous product name "${rawName.trim()}" (matches ${matches.length} catalog entries). Rename one in Admin → Products or send productId.`,
    };
  }
  return { ok: true, productId: matches[0].id, productName: matches[0].name };
}

// ─── Always-current media rotation ──────────────────────────────────────────

export type MediaPools = {
  mediaType: "image" | "video";
  videos: string[];
  images: string[];
  officialPhotoUrl?: string;
  /** The URL the weekly planner originally baked into the post. */
  plannedUrl?: string;
};

/**
 * Re-pick media from the product's LIVE pools for a due post.
 *
 *  • Video slot: ONLY from the video pool (platform honesty — a video slot
 *    never goes out as a photo). If the pool emptied, the planned URL is
 *    kept — never blank.
 *  • Photo slot: rotate promo photos; fall back to the official photo,
 *    then the planned URL.
 *  • Deterministic for a given seed: the same post re-checked twice picks
 *    the same file, but new arrivals change the pool length and join the
 *    rotation automatically.
 */
export function pickCurrentMedia(
  pools: MediaPools,
  seed: number,
): string | undefined {
  const safeSeed = Number.isFinite(seed) ? Math.abs(Math.floor(seed)) : 0;
  if (pools.mediaType === "video") {
    if (pools.videos.length === 0) return pools.plannedUrl;
    return pools.videos[safeSeed % pools.videos.length];
  }
  if (pools.images.length > 0) {
    return pools.images[safeSeed % pools.images.length];
  }
  return pools.officialPhotoUrl || pools.plannedUrl;
}

/**
 * Pick media for a due post from the product's LIVE pool, preferring a file
 * that has never appeared in this user's scheduled or published history.
 *
 * THE BUG THIS CLOSES: the weekly planner bakes a file into each scheduled
 * post, and the publisher kept that file whenever it still existed. A video
 * uploaded after the queue was built was therefore invisible to every already
 * scheduled slot — the product kept serving its old files while the new ones
 * sat in `videoAdUrls`. New arrivals are appended to that array, so walking
 * the unused pool from the END serves the newest upload first. Once it has
 * been posted it enters `usedUrls`, and the next due post takes the next
 * unused file — every upload gets its turn before the planned asset is reused.
 */
export function pickNextUnpostedMedia(
  pools: MediaPools,
  usedUrls: Iterable<string>,
  seed = 0,
): string | undefined {
  const used = new Set(usedUrls);
  const pool = (pools.mediaType === "video" ? pools.videos : pools.images).filter(
    (url): url is string => typeof url === "string" && url.trim().length > 0,
  );

  if (pool.length === 0) {
    return pools.mediaType === "video"
      ? pools.plannedUrl
      : pools.officialPhotoUrl || pools.plannedUrl;
  }

  // New uploads are appended, so the newest unposted file is at the end.
  for (let i = pool.length - 1; i >= 0; i--) {
    if (!used.has(pool[i])) return pool[i];
  }

  // Everything is already scheduled/published — keep the planner's choice
  // while it is still a live asset.
  if (pools.plannedUrl && pool.includes(pools.plannedUrl)) return pools.plannedUrl;
  return pickCurrentMedia(pools, seed);
}

/** Stable rotation seed for a post (id chars + scheduled hour bucket). */
export function mediaRotationSeed(postId: string, scheduledAt?: number): number {
  const idSum = (postId ?? "").split("").reduce((a, c) => a + c.charCodeAt(0), 0);
  return idSum + Math.floor((scheduledAt ?? 0) / 3_600_000);
}
