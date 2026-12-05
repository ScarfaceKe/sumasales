/**
 * CAPTION ROTATION POLICY — pure (non-Convex) selection of which of the
 * owner's uploaded captions ships next.
 *
 * WHY THIS EXISTS AS ITS OWN FILE: `productCaptions` holds up to five
 * owner-written rows per product, and each row carries its OWN hashtag line.
 * Rotating the row therefore rotates the copy AND the tags — which is the
 * owner's rule ("make sure whatever I added is and will be recycled, from the
 * hashtags to the videos and photos"). That contract used to live inline in an
 * internalQuery, where it could only be checked by reading the source as text.
 * Keeping it pure (same split as adRotationPolicy / postCopyPolicy /
 * hashtagRotationPolicy) lets the rotation itself be tested.
 *
 * THE RULE: least-recently-used first, with total usage as the tiebreak.
 * Round-robin by slot number would starve a variant whenever a product posts
 * unevenly; pure recency with a usage tiebreak drains in any order and still
 * never repeats the row it just served.
 */

/** What a caption row must expose for the rotation to work. */
export interface CaptionRotationRow {
  lastUsedAt?: number | null;
  usageCount?: number | null;
}

/**
 * The row to publish next: the one used least recently, breaking ties by
 * whoever has shipped the fewest times. Returns null for an empty library —
 * the caller's signal to fall back to Gemini.
 */
export function pickLeastRecentlyUsedCaption<T extends CaptionRotationRow>(rows: T[]): T | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const sorted = [...rows].sort((a, b) => {
    const aUsed = a.lastUsedAt ?? 0;
    const bUsed = b.lastUsedAt ?? 0;
    if (aUsed !== bUsed) return aUsed - bUsed;
    return (a.usageCount ?? 0) - (b.usageCount ?? 0);
  });
  return sorted[0] ?? null;
}

/**
 * Bookkeeping after a row ships: bump its usage and stamp it as just used, so
 * the next pick has to move on. Pure so the "never twice in a row" chain can be
 * replayed in a test exactly as the publisher replays it.
 */
export function markCaptionUsed<T extends CaptionRotationRow>(
  row: T,
  now: number,
): { lastUsedAt: number; usageCount: number } {
  return {
    lastUsedAt: Number.isFinite(now) ? now : Date.now(),
    usageCount: (row.usageCount ?? 0) + 1,
  };
}
