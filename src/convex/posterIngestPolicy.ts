/**
 * POSTER INGEST POLICY — pure validation for /api/ugc/ingest (App 2 role).
 *
 * This app is the POSTER SITE: it RECEIVES finished ads from the AI factory
 * (App 1, ugcmake.freebuff.app). No dependency on Convex here — same pattern
 * as mediaIngestPolicy/securityPolicy — so the whole contract can be pinned
 * by unit tests.
 *
 * CONTRACT (locked with the factory):
 *   POST /api/ugc/ingest   Bearer POSTER_API_KEY
 *   Body: { connectionTest?, idempotencyKey, productKey, productTitle,
 *           imageUrl, mediaType "photo"|"video", caption, hashtags,
 *           postedAt, expiresAt?, statusCallbackUrl }
 *   Reply: 200 {"adId":"...","productKey":"..."}   (non-empty adId, always)
 *   Errors: 401 bad key · 400 fail-closed validation
 *
 * TEST DETECTION IS STRICT: the body carries the LITERAL `connectionTest:
 * true`. Anything else — "true", 1, "yes", a truthy string — is a REAL ad.
 * Fail closed toward "real": a real ad mislabeled as a test would be lost,
 * and the exact-flag rule makes that impossible.
 */

// ─── Limits (fail-closed validation) ─────────────────────────────────────────

export const MAX_IDEMPOTENCY_KEY = 200;
export const MAX_PRODUCT_KEY = 120;
export const MAX_PRODUCT_TITLE = 200;
export const MAX_CAPTION = 2000;
export const MAX_HASHTAGS = 30;
export const MAX_HASHTAG_LEN = 60;
export const MAX_IMAGE_URL = 2048;
export const MAX_BODY_BYTES = 1024 * 1024; // 1MB — ingest bodies are tiny JSON

export type AdMediaType = "photo" | "video";

export type NormalizedIngest = {
  idempotencyKey: string;
  productKey: string;
  productTitle: string;
  imageUrl: string;
  mediaType: AdMediaType;
  caption: string;
  hashtags: string[];
  postedAt: number;
  expiresAt?: number;
  statusCallbackUrl: string | null;
};

export type IngestVerdict =
  | { ok: true; kind: "test"; fields: NormalizedIngest }
  | { ok: true; kind: "real"; fields: NormalizedIngest }
  | { ok: false; error: string };

/**
 * STRICT test detection — the exact boolean literal `true`, nothing else.
 * Everything that is not exactly true is a REAL ad (fail closed toward real).
 */
export function isConnectionTest(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    (body as Record<string, unknown>).connectionTest === true
  );
}

function asString(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function httpsUrl(v: unknown): string | null {
  const s = asString(v)?.trim();
  if (!s || s.length > MAX_IMAGE_URL) return null;
  return /^https:\/\//i.test(s) ? s : null;
}

/**
 * Trim, drop empties, dedupe — but the RAW array length is capped first so a
 * flood of duplicates can't bypass the limit (dedupe would collapse them).
 */
export function normalizeHashtags(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  if (v.length > MAX_HASHTAGS) return null;
  const out: string[] = [];
  for (const raw of v) {
    const tag = typeof raw === "string" ? raw.trim() : "";
    if (!tag) continue;
    if (tag.length > MAX_HASHTAG_LEN) return null;
    if (!out.includes(tag)) out.push(tag);
  }
  return out;
}

/** Cumulative integer metrics — never negative, never fractional. */
export function sanitizeMetrics(v: unknown): {
  views: number;
  likes: number;
  comments: number;
  shares: number;
  clicks: number;
} {
  const m = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  const int = (x: unknown) => {
    const n = typeof x === "number" && Number.isFinite(x) ? Math.max(0, Math.round(x)) : 0;
    return n;
  };
  return {
    views: int(m.views),
    likes: int(m.likes),
    comments: int(m.comments),
    shares: int(m.shares),
    clicks: int(m.clicks),
  };
}

/**
 * Fail-closed body validation. Returns the normalized fields on success —
 * the HTTP layer persists exactly these, never the raw body.
 */
export function validateIngestBody(body: unknown): IngestVerdict {
  if (typeof body !== "object" || body === null) {
    return { ok: false, error: "Body must be a JSON object" };
  }
  const b = body as Record<string, unknown>;

  const idempotencyKey = asString(b.idempotencyKey)?.trim() ?? "";
  if (!idempotencyKey) return { ok: false, error: "idempotencyKey is required" };
  if (idempotencyKey.length > MAX_IDEMPOTENCY_KEY)
    return { ok: false, error: `idempotencyKey too long (max ${MAX_IDEMPOTENCY_KEY})` };

  const productKey = asString(b.productKey)?.trim() ?? "";
  if (!productKey) return { ok: false, error: "productKey is required" };
  if (productKey.length > MAX_PRODUCT_KEY)
    return { ok: false, error: `productKey too long (max ${MAX_PRODUCT_KEY})` };

  const productTitle = asString(b.productTitle)?.trim() ?? "";
  if (!productTitle) return { ok: false, error: "productTitle is required" };
  if (productTitle.length > MAX_PRODUCT_TITLE)
    return { ok: false, error: `productTitle too long (max ${MAX_PRODUCT_TITLE})` };

  const imageUrl = httpsUrl(b.imageUrl);
  if (!imageUrl) return { ok: false, error: "imageUrl must be an https URL" };

  const mediaType = b.mediaType;
  if (mediaType !== "photo" && mediaType !== "video")
    return { ok: false, error: 'mediaType must be "photo" or "video"' };

  const caption = asString(b.caption)?.trim() ?? "";
  if (!caption) return { ok: false, error: "caption is required" };
  if (caption.length > MAX_CAPTION)
    return { ok: false, error: `caption too long (max ${MAX_CAPTION})` };

  const hashtags = normalizeHashtags(b.hashtags);
  if (hashtags === null)
    return { ok: false, error: `hashtags must be an array of at most ${MAX_HASHTAGS} short strings` };

  if (typeof b.postedAt !== "number" || !Number.isFinite(b.postedAt))
    return { ok: false, error: "postedAt must be a number (epoch ms)" };
  const postedAt: number = b.postedAt;

  let expiresAt: number | undefined;
  if (b.expiresAt !== undefined && b.expiresAt !== null) {
    if (typeof b.expiresAt !== "number" || !Number.isFinite(b.expiresAt))
      return { ok: false, error: "expiresAt must be a number (epoch ms)" };
    expiresAt = b.expiresAt;
  }

  const test = isConnectionTest(b);

  // statusCallbackUrl: REQUIRED https for real ads (the payload is the source
  // of truth for where reports go). Tests never report back — null/absent.
  let statusCallbackUrl: string | null = null;
  if (!test) {
    statusCallbackUrl = httpsUrl(b.statusCallbackUrl);
    if (!statusCallbackUrl)
      return { ok: false, error: "statusCallbackUrl must be an https URL for real ads" };
  }

  return {
    ok: true,
    kind: test ? "test" : "real",
    fields: { idempotencyKey, productKey, productTitle, imageUrl, mediaType, caption, hashtags, postedAt, expiresAt, statusCallbackUrl },
  };
}

/** Mint an opaque, unguessable adId (24 hex chars) for the ingest reply. */
export function mintAdId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
