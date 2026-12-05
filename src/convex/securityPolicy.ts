/**
 * Pure security policy for the admin panel, OAuth callbacks, and Megapay
 * payment callbacks. Kept dependency-free (no Convex imports) so it can be
 * pinned by unit tests — same pattern as mediaIngestPolicy/edgeShieldPolicy.
 */

// ---------------------------------------------------------------------------
// Admin media upload validation
// ---------------------------------------------------------------------------

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const ALLOWED_VIDEO_MIME_TYPES = [
  "video/mp4",
  "video/quicktime", // .mov
  "video/webm",
] as const;

/**
 * Legacy/phone-camera formats accepted ONLY for the distributor gallery
 * (3GP is common on older phones in Kenya; AVI/MKV were allowed there
 * historically). Admin promo uploads stay on the strict modern list —
 * the platforms' posting APIs expect MP4/MOV/WebM anyway. The admin upload
 * fix for "promo video not working" is the EMPTY-MIME extension fallback in
 * productMedia.ts, not widening this list.
 */
export const ALLOWED_EXTENDED_VIDEO_MIME_TYPES = [
  "video/x-msvideo", // .avi
  "video/x-matroska", // .mkv
  "video/3gpp", // .3gp
] as const;

export const MAX_IMAGE_MB = 10;
export const MAX_VIDEO_MB = 200;

/**
 * Filename extension → MIME map, the EMPTY-MIME fallback for phone pickers.
 * Android/iOS file pickers frequently report `file.type === ""` (and
 * occasionally `application/octet-stream`) for camera videos — the extension
 * the picker assigned is then the only honest signal of what the file is.
 * Shared by the admin upload UI, the distributor gallery, and the server-side
 * generateUploadUrl so every lane resolves a phone file to the SAME type.
 */
export const MIME_BY_EXTENSION: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  avi: "video/x-msvideo",
  mkv: "video/x-matroska",
  "3gp": "video/3gpp",
  "3g2": "video/3gpp2",
  mts: "video/mp2t",
  m2ts: "video/mp2t",
};

function extensionFromFileName(fileName: string | undefined): string | null {
  if (!fileName) return null;
  const dot = fileName.lastIndexOf(".");
  if (dot < 0 || dot === fileName.length - 1) return null;
  const ext = fileName.slice(dot + 1).toLowerCase().trim();
  return /^[a-z0-9]{2,5}$/.test(ext) ? ext : null;
}

/**
 * Resolve the MIME type to validate and upload a file AS.
 *
 *  • A real browser-reported type wins (self-attesting, case-normalized).
 *  • "" or application/octet-stream (phone pickers) → fall back to the
 *    filename extension via MIME_BY_EXTENSION.
 *  • Nothing to go on → "" — validateMediaUpload rejects it with a clear
 *    message instead of a cryptic server error after a long upload.
 */
export function resolveUploadMimeType(
  fileType: string | undefined,
  fileName?: string,
): string {
  const t = (fileType ?? "").trim().toLowerCase();
  if (t && t !== "application/octet-stream") return t;
  const ext = extensionFromFileName(fileName);
  return (ext && MIME_BY_EXTENSION[ext]) || t;
}

/**
 * The owner's "Main Book" — the catalog/guidance PDF that powers every AI
 * answer. Books live in their own pipeline (knowledgeBook.ts) with their own
 * validator (knowledgeBookPolicy.ts); this export exists so the upload URL
 * mutation can recognize a book upload in one place and route it there.
 */
export const ALLOWED_BOOK_MIME_TYPE = "application/pdf" as const;
export const MAX_BOOK_MB = 40;

export type MediaUploadVerdict =
  | { ok: true }
  | { ok: false; error: string };

export type MediaUploadOptions = {
  /** Accept legacy phone-camera video formats (distributor gallery only). */
  allowExtendedVideo?: boolean;
};

/**
 * Server-side upload guard. The admin UI validates files in the browser too,
 * but a determined client can bypass UI checks — so the server enforces the
 * same rules before handing out a storage upload URL.
 */
export function validateMediaUpload(
  fileType: string,
  fileSizeBytes: number,
  options: MediaUploadOptions = {},
): MediaUploadVerdict {
  const isImage = (ALLOWED_IMAGE_MIME_TYPES as readonly string[]).includes(fileType);
  const isVideo = (ALLOWED_VIDEO_MIME_TYPES as readonly string[]).includes(fileType);
  const isExtendedVideo =
    options.allowExtendedVideo === true &&
    (ALLOWED_EXTENDED_VIDEO_MIME_TYPES as readonly string[]).includes(fileType);
  if (!isImage && !isVideo && !isExtendedVideo) {
    return {
      ok: false,
      error:
        "Unsupported file type. Images: JPG, PNG, WebP (max 10MB). Videos: MP4, MOV, WebM (max 200MB).",
    };
  }
  const maxBytes = (isVideo || isExtendedVideo ? MAX_VIDEO_MB : MAX_IMAGE_MB) * 1024 * 1024;
  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > maxBytes) {
    return {
      ok: false,
      error: `File too large (max ${isVideo || isExtendedVideo ? MAX_VIDEO_MB : MAX_IMAGE_MB}MB for ${
        isVideo || isExtendedVideo ? "videos" : "photos"
      }).`,
    };
  }
  return { ok: true };
}

// ---------------------------------------------------------------------------
// OAuth callback postMessage payload
// ---------------------------------------------------------------------------

export type OauthCallbackData = {
  type: "oauth-success" | "oauth-error";
  platform: string;
  payload: string;
  code?: string;
  error?: string;
};

/**
 * Build the postMessage payload the OAuth popup hands back to its opener.
 *
 * CONTRACT (pinned by tests): `code`/`error` are the fields
 * SocialConnectionsPage has always read; `payload` carries the same value for
 * future consumers. Never rename or drop those fields — it breaks every
 * social connection flow.
 */
export function buildOauthCallbackData(
  platform: string,
  code: string | null,
  error: string | null,
): OauthCallbackData {
  const base: OauthCallbackData = {
    type: error ? "oauth-error" : "oauth-success",
    platform,
    payload: (error ?? code) ?? "",
  };
  return error ? { ...base, error } : { ...base, code: code ?? "" };
}

/** JSON.stringify + escape everything a script-injection could abuse. */
export function safeJsonLiteral(value: unknown): string {
  return JSON.stringify(value === null ? null : String(value))
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

// ---------------------------------------------------------------------------
// Megapay payment callback verification
// ---------------------------------------------------------------------------

/**
 * Compare two same-length strings without short-circuiting on the first
 * mismatch (best-effort constant time in JS).
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Cryptographically random per-payment secret, safe in the V8 baseline runtime (no crypto.randomUUID there). */
export function generatePaymentCallbackSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export type CallbackVerification = {
  /** Hash stored on the subscription row (per-payment secret). */
  storedHash: string;
  /** Hash of the owner's MEGAPAY_CALLBACK_SECRET env master key ("" if unset). */
  envHash: string;
  /** Hash of the secret the callback presented. */
  presentedHash: string;
};

/**
 * A callback is genuine when the presented secret hashes to the subscription's
 * per-payment hash OR the owner's env master hash. Legacy rows issued before
 * per-payment secrets existed (storedHash "") are always rejected — fail
 * closed.
 */
export function verifyPaymentCallbackSecret({
  storedHash,
  envHash,
  presentedHash,
}: CallbackVerification): boolean {
  const matchesStored =
    storedHash.length > 0 && timingSafeEqualHex(storedHash, presentedHash);
  const matchesEnv =
    envHash.length > 0 && timingSafeEqualHex(envHash, presentedHash);
  return matchesStored || matchesEnv;
}

// ---------------------------------------------------------------------------
// Free-trial fraud: combined weak signals → risk bands
// ---------------------------------------------------------------------------
// "One trial per IP" fails: offices, universities, hotels, and Kenyan mobile
// networks (CGNAT) put many REAL people behind one public IP. No single
// signal proves anything — phone beats device beats IP — so we combine weak
// signals into one score and act on bands, per the fraud-model reel:
//   low   → grant the trial
//   medium → grant BUT flag for admin review
//   high  → deny the trial (no permanent ban — people deserve a second look)
// Hard auto-ban is reserved for farming: the SAME device or phone repeatedly.

/** Sentinel the client sends when the IP lookup fails — never a real identity. */
export const UNKNOWN_IP_SENTINELS = new Set(["unknown", "", "0.0.0.0", "null"]);

/** True when the value is a usable identity for matching/banning. */
export function isRealIp(ip: string | undefined | null): boolean {
  if (!ip) return false;
  return !UNKNOWN_IP_SENTINELS.has(ip.trim().toLowerCase());
}

export const TRIAL_RISK_WEIGHTS = {
  /** Prior trial from the same PHONE (strongest — a new number costs money). */
  priorTrialPerPhone: 50,
  /** Prior trial from the same device fingerprint (switchable, but telling). */
  priorTrialPerDevice: 30,
  /** Prior trial from the same IP (weakest — CGNAT families share it). */
  priorTrialPerIp: 10,
  /** Cap on the IP contribution so one CGNAT IP can never alone deny anyone. */
  maxIpContribution: 30,
  /** 2+ trials from the same IP within an hour smells like a farm. */
  ipVelocityWindowMs: 60 * 60 * 1000,
  ipVelocityPenalty: 25,
} as const;

export const TRIAL_RISK_BANDS = {
  /** score >= mediumBand → grant + admin review; score >= highBand → deny. */
  medium: 40,
  high: 80,
} as const;

/** Farming thresholds: the ONLY identifiers that alone justify an auto-ban. */
export const TRIAL_FARM_THRESHOLDS = {
  device: 3,
  phone: 3,
} as const;

export type TrialRiskSignals = {
  /** Prior trial_started count for this phone (0 if none/unknown). */
  priorTrialsSamePhone: number;
  /** Prior trial_started count for this device fingerprint. */
  priorTrialsSameDevice: number;
  /** Prior trial_started count for this IP. */
  priorTrialsSameIp: number;
  /** Prior trial_started count for this IP within the velocity window. */
  priorTrialsSameIpRecent: number;
};

export type TrialRiskVerdict = {
  score: number;
  band: "low" | "medium" | "high";
  reasons: string[];
  /** True when device/phone farming alone justifies a permanent auto-ban. */
  isFarm: boolean;
};

/** Pure: combine weak signup signals into one risk score and a decision band. */
export function scoreTrialRisk(signals: TrialRiskSignals): TrialRiskVerdict {
  const reasons: string[] = [];
  let score = 0;

  const phoneCount = Math.max(0, signals.priorTrialsSamePhone);
  const deviceCount = Math.max(0, signals.priorTrialsSameDevice);
  const ipCount = Math.max(0, signals.priorTrialsSameIp);

  if (phoneCount > 0) {
    score += phoneCount * TRIAL_RISK_WEIGHTS.priorTrialPerPhone;
    reasons.push(`${phoneCount} prior trial(s) from this phone number`);
  }
  if (deviceCount > 0) {
    score += deviceCount * TRIAL_RISK_WEIGHTS.priorTrialPerDevice;
    reasons.push(`${deviceCount} prior trial(s) from this device`);
  }
  if (ipCount > 0) {
    const ipContribution = Math.min(
      ipCount * TRIAL_RISK_WEIGHTS.priorTrialPerIp,
      TRIAL_RISK_WEIGHTS.maxIpContribution,
    );
    score += ipContribution;
    reasons.push(`${ipCount} prior trial(s) from this IP (shared networks are common — weak signal)`);
  }
  if (
    signals.priorTrialsSameIpRecent >= 2 &&
    ipCount > 0
  ) {
    score += TRIAL_RISK_WEIGHTS.ipVelocityPenalty;
    reasons.push(`${signals.priorTrialsSameIpRecent} trials from this IP within the last hour`);
  }

  const band: TrialRiskVerdict["band"] =
    score >= TRIAL_RISK_BANDS.high ? "high" : score >= TRIAL_RISK_BANDS.medium ? "medium" : "low";

  const isFarm =
    deviceCount >= TRIAL_FARM_THRESHOLDS.device ||
    phoneCount >= TRIAL_FARM_THRESHOLDS.phone;

  return { score, band, reasons, isFarm };
}

// ─── OAUTH STATE (the "state stops forgery" reel) ───────────────────────
// `state=facebook` is a static, guessable string — it stops CSRF forgery
// for nobody. These helpers implement the real contract: a per-user,
// per-platform one-time token with a TTL, verified against the DB at the
// callback (never trusted from the URL alone).

/** 10 minutes is generous for a popup login; shorter invites false failures. */
export const OAUTH_STATE_TTL_MS = 10 * 60_000;

export const OAUTH_PLATFORMS = ["facebook", "instagram", "tiktok"] as const;
export type OauthPlatform = (typeof OAUTH_PLATFORMS)[number];

export function isOauthPlatform(value: string): value is OauthPlatform {
  return (OAUTH_PLATFORMS as readonly string[]).includes(value);
}

/** Is this state token still inside its usable window? */
export function isOauthStateFresh(createdAtMs: number, nowMs: number): boolean {
  return nowMs - createdAtMs < OAUTH_STATE_TTL_MS;
}

/**
 * Should the callback accept this state row?
 * Pure so the single-use + TTL + platform-match contract is pinned by tests.
 */
export function isOauthStateValid(
  row: { state: string; platform: string; createdAt: number } | null | undefined,
  expected: { state: string; platform: string; nowMs: number },
): boolean {
  if (!row) return false;
  if (row.state !== expected.state) return false;
  if (row.platform !== expected.platform) return false;
  return isOauthStateFresh(row.createdAt, expected.nowMs);
}

/**
 * Fixed platform per callback PATH — the route knows which provider it
 * serves; the platform must never be derived from attacker-controllable
 * URL state. (Before: `platform = state || "facebook"`.)
 */
export function platformForCallbackPath(path: string): OauthPlatform | null {
  if (path === "/auth/facebook/callback") return "facebook";
  if (path === "/auth/instagram/callback") return "instagram";
  if (path === "/auth/tiktok/callback") return "tiktok";
  return null;
}
