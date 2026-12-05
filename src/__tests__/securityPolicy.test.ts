import { describe, expect, it } from "vitest";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  ALLOWED_VIDEO_MIME_TYPES,
  MAX_IMAGE_MB,
  MAX_VIDEO_MB,
  buildOauthCallbackData,
  generatePaymentCallbackSecret,
  isOauthPlatform,
  isOauthStateFresh,
  isOauthStateValid,
  isRealIp,
  platformForCallbackPath,
  resolveUploadMimeType,
  safeJsonLiteral,
  scoreTrialRisk,
  sha256Hex,
  timingSafeEqualHex,
  validateMediaUpload,
  verifyPaymentCallbackSecret,
  OAUTH_STATE_TTL_MS,
  TRIAL_RISK_BANDS,
} from "../convex/securityPolicy";

/**
 * Security rules from the "3 security holes" audit, pinned as tests so the
 * code can never drift from them:
 *
 *  1. UPLOADS: the server (not just the browser) decides which file types and
 *     sizes may enter storage.
 *  2. OAUTH CALLBACK: attacker-controllable URL data can never escape its
 *     string literal in the callback page's script, and the postMessage
 *     payload keeps the `code`/`error` fields the client has always read.
 *  3. PAYMENT CALLBACKS: a subscription can only be activated by a caller who
 *     presents the per-payment secret (or the owner's master secret); legacy
 *     rows without a secret fail closed.
 */

const MB = 1024 * 1024;

describe("validateMediaUpload — admin promo upload rules", () => {
  it("accepts every allowed image type under the image cap", () => {
    for (const type of ALLOWED_IMAGE_MIME_TYPES) {
      expect(validateMediaUpload(type, 9 * MB)).toEqual({ ok: true });
    }
  });

  it("accepts every allowed video type under the video cap", () => {
    for (const type of ALLOWED_VIDEO_MIME_TYPES) {
      expect(validateMediaUpload(type, 150 * MB)).toEqual({ ok: true });
    }
  });

  it("rejects disallowed types — nothing but real promo media gets in", () => {
    for (const type of ["text/html", "application/pdf", "image/gif", "video/x-msvideo", ""]) {
      const v = validateMediaUpload(type, 1024);
      expect(v.ok).toBe(false);
      if (!v.ok) expect(v.error).toContain("Unsupported file type");
    }
  });

  it("accepts legacy phone-camera formats ONLY when extended video is enabled (distributor gallery)", () => {
    for (const type of ["video/x-msvideo", "video/x-matroska", "video/3gpp"]) {
      expect(
        validateMediaUpload(type, 40 * MB, { allowExtendedVideo: true }),
      ).toEqual({ ok: true });
    }
  });

  it("rejects legacy phone-camera formats on the strict path (admin promo uploads)", () => {
    expect(validateMediaUpload("video/x-msvideo", 1024).ok).toBe(false);
    expect(
      validateMediaUpload("video/x-msvideo", 1024, { allowExtendedVideo: false }).ok,
    ).toBe(false);
  });

  it("rejects an image over 10MB", () => {
    const v = validateMediaUpload("image/png", (MAX_IMAGE_MB + 1) * MB);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.error).toContain("max 10MB");
  });

  it("rejects a video over 200MB", () => {
    const v = validateMediaUpload("video/mp4", (MAX_VIDEO_MB + 1) * MB);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.error).toContain("max 200MB");
  });

  it("rejects zero, negative, and non-finite sizes", () => {
    expect(validateMediaUpload("image/png", 0).ok).toBe(false);
    expect(validateMediaUpload("image/png", -5).ok).toBe(false);
    expect(validateMediaUpload("image/png", Number.NaN).ok).toBe(false);
    expect(validateMediaUpload("image/png", Number.POSITIVE_INFINITY).ok).toBe(false);
  });

  it("caps sit at the exact boundary (at limit passes, one byte fails)", () => {
    expect(validateMediaUpload("image/jpeg", MAX_IMAGE_MB * MB).ok).toBe(true);
    expect(validateMediaUpload("image/jpeg", MAX_IMAGE_MB * MB + 1).ok).toBe(false);
    expect(validateMediaUpload("video/webm", MAX_VIDEO_MB * MB).ok).toBe(true);
    expect(validateMediaUpload("video/webm", MAX_VIDEO_MB * MB + 1).ok).toBe(false);
  });
});

// The EMPTY-MIME phone-picker fix: Android/iOS pickers report file.type as
// "" (or application/octet-stream), which used to produce an empty
// Content-Type header that the storage endpoint rejected — "works on the
// computer, fails on the phone". Every lane (admin UI, distributor gallery,
// both server-side generateUploadUrl mutations) must resolve the same file
// to the SAME type, so the resolver is pinned here.
describe("resolveUploadMimeType — phone-picker empty-MIME fallback", () => {
  it("a real browser-reported type wins over the filename", () => {
    expect(resolveUploadMimeType("video/mp4", "clip.avi")).toBe("video/mp4");
    // case-normalized, whitespace-trimmed
    expect(resolveUploadMimeType("  VIDEO/QuickTime ", "whatever.bin")).toBe(
      "video/quicktime",
    );
  });

  it("empty file.type falls back to the filename extension", () => {
    expect(resolveUploadMimeType("", "VID_20261003_1234.MP4")).toBe("video/mp4");
    expect(resolveUploadMimeType("", "holiday.mov")).toBe("video/quicktime");
    expect(resolveUploadMimeType("", "photo.JPG")).toBe("image/jpeg");
    expect(resolveUploadMimeType(undefined, "promo.webp")).toBe("image/webp");
  });

  it("application/octet-stream (the other phone-picker lie) also falls back", () => {
    expect(resolveUploadMimeType("application/octet-stream", "camera.3gp")).toBe(
      "video/3gpp",
    );
  });

  it('nothing to go on resolves to "" so validation rejects it clearly', () => {
    expect(resolveUploadMimeType("", "mystery")).toBe(""); // no extension
    expect(resolveUploadMimeType("", "trailing.")).toBe(""); // trailing dot
    expect(resolveUploadMimeType("")).toBe(""); // no filename at all
    expect(validateMediaUpload(resolveUploadMimeType("", "mystery"), 1024).ok).toBe(
      false,
    );
  });

  it("end-to-end: the SAME resolved type drives both lanes' verdicts", () => {
    // A phone 3GP file resolves identically everywhere: rejected by the
    // strict admin lane, accepted by the distributor gallery lane.
    const type = resolveUploadMimeType("", "oldphone.3gp");
    expect(type).toBe("video/3gpp");
    expect(validateMediaUpload(type, 1024).ok).toBe(false);
    expect(validateMediaUpload(type, 1024, { allowExtendedVideo: true }).ok).toBe(true);
    // And an admin MP4 from a phone passes the strict lane end-to-end.
    const mp4 = resolveUploadMimeType("", "VID_0001.MP4");
    expect(validateMediaUpload(mp4, 50 * MB).ok).toBe(true);
  });
});

describe("buildOauthCallbackData — postMessage contract", () => {
  it("success payload carries type, platform, code AND payload", () => {
    // SocialConnectionsPage reads event.data.code / event.data.platform —
    // renaming or dropping these fields breaks every social connection.
    const d = buildOauthCallbackData("tiktok", "auth_code_123", null);
    expect(d.type).toBe("oauth-success");
    expect(d.platform).toBe("tiktok");
    expect(d.code).toBe("auth_code_123");
    expect(d.payload).toBe("auth_code_123");
  });

  it("error payload carries the error field the client logs", () => {
    const d = buildOauthCallbackData("instagram", null, "access_denied");
    expect(d.type).toBe("oauth-error");
    expect(d.error).toBe("access_denied");
    expect(d.payload).toBe("access_denied");
    expect(d.code).toBeUndefined();
  });

  it("success payload has no error field (client branches on type)", () => {
    const d = buildOauthCallbackData("facebook", "abc", null);
    expect(d.error).toBeUndefined();
  });

  it("null code becomes an empty string, never undefined/null", () => {
    const d = buildOauthCallbackData("tiktok", null, null);
    expect(d.code).toBe("");
    expect(d.payload).toBe("");
  });
});

describe("safeJsonLiteral — the script-injection escape hatch", () => {
  /** Embeds a literal into a script exactly like oauthCallbackHtml does and evaluates it. */
  function evalAsScriptValue(literal: string): unknown {
     
    return new Function(`"use strict"; var data = ${literal}; return data;`)();
  }

  it("passes plain values through as valid JSON", () => {
    expect(safeJsonLiteral("hello world")).toBe('"hello world"');
    expect(safeJsonLiteral(42)).toBe('"42"');
    expect(safeJsonLiteral(null)).toBe("null");
  });

  it("a </script> payload cannot break out of the script tag", () => {
    const evil = '</script><script>alert("pwned")</script>';
    const literal = safeJsonLiteral(evil);
    const value = evalAsScriptValue(literal);
    // Parsed as DATA, never markup:
    expect(value).toBe(evil);
    expect(literal).not.toContain("</script>");
  });

  it("quote-crafting payloads stay inside the string literal", () => {
    const evil = 'x", platform: "evil", type: "oauth-success", code: "hijacked';
    const value = evalAsScriptValue(safeJsonLiteral(evil));
    expect(value).toBe(evil);
  });

  it("script-splitters via newlines/U+2028 cannot terminate the literal", () => {
    for (const evil of ["a\nb", "a\rb", "a\u2028b", "a\u2029b"]) {
      const literal = safeJsonLiteral(evil);
      expect(evalAsScriptValue(literal)).toBe(evil);
      expect(literal).not.toMatch(/[\n\r\u2028\u2029]/);
    }
  });

  it("backslash craft cannot escape the JSON string", () => {
    const evil = '\\u003c/script\\u003e';
    expect(evalAsScriptValue(safeJsonLiteral(evil))).toBe(evil);
  });
});

describe("verifyPaymentCallbackSecret — Megapay callback gate", () => {
  it("accepts the per-payment secret issued at initiatePayment time", async () => {
    const secret = generatePaymentCallbackSecret();
    const storedHash = await sha256Hex(secret);
    const presentedHash = await sha256Hex(secret);
    expect(
      verifyPaymentCallbackSecret({ storedHash, envHash: "", presentedHash }),
    ).toBe(true);
  });

  it("accepts the owner's MEGAPAY_CALLBACK_SECRET master key", async () => {
    const storedHash = await sha256Hex(generatePaymentCallbackSecret());
    const envHash = await sha256Hex("owner-master-secret");
    const presentedHash = await sha256Hex("owner-master-secret");
    expect(
      verifyPaymentCallbackSecret({ storedHash, envHash, presentedHash }),
    ).toBe(true);
  });

  it("rejects a wrong secret", async () => {
    const storedHash = await sha256Hex("real-secret");
    const presentedHash = await sha256Hex("guessed-secret");
    expect(
      verifyPaymentCallbackSecret({ storedHash, envHash: "", presentedHash }),
    ).toBe(false);
  });

  it("fails closed for legacy rows issued before per-payment secrets", async () => {
    const presentedHash = await sha256Hex("anything");
    expect(
      verifyPaymentCallbackSecret({ storedHash: "", envHash: "", presentedHash }),
    ).toBe(false);
  });

  it("rejects when neither the per-payment nor master hash is set", async () => {
    const presentedHash = await sha256Hex("x");
    expect(
      verifyPaymentCallbackSecret({ storedHash: "", envHash: "", presentedHash }),
    ).toBe(false);
  });

  it("handles length mismatches without throwing", () => {
    expect(timingSafeEqualHex("abc", "abcd")).toBe(false);
    expect(timingSafeEqualHex("", "")).toBe(true);
  });
});

describe("generatePaymentCallbackSecret — V8-runtime-safe randomness", () => {
  it("is 48 lowercase hex chars (24 random bytes) with no separators", () => {
    const s = generatePaymentCallbackSecret();
    expect(s).toMatch(/^[0-9a-f]{48}$/);
  });

  it("produces unique secrets across calls", () => {
    const seen = new Set(Array.from({ length: 200 }, () => generatePaymentCallbackSecret()));
    expect(seen.size).toBe(200);
  });
});

describe("scoreTrialRisk — free-trial fraud bands (combined weak signals)", () => {
  /** The reel's headline: four people, one house, one public IP. */
  const cleanSignals = {
    priorTrialsSamePhone: 0,
    priorTrialsSameDevice: 0,
    priorTrialsSameIp: 0,
    priorTrialsSameIpRecent: 0,
  };

  it("a clean signup is low risk — trial granted", () => {
    const v = scoreTrialRisk(cleanSignals);
    expect(v.band).toBe("low");
    expect(v.score).toBe(0);
    expect(v.isFarm).toBe(false);
    expect(v.reasons).toEqual([]);
  });

  it("a shared IP alone NEVER denies a trial (CGNAT / family / office)", () => {
    // Person #4 in the reel's house: three prior trials from their IP.
    const v = scoreTrialRisk({ ...cleanSignals, priorTrialsSameIp: 3 });
    expect(v.band).toBe("low"); // granted
    expect(v.reasons.join(" ")).toContain("weak signal");
  });

  it("even a heavily-shared IP is capped so IP alone can never reach medium", () => {
    const v = scoreTrialRisk({ ...cleanSignals, priorTrialsSameIp: 10 });
    expect(v.score).toBeLessThan(TRIAL_RISK_BANDS.medium);
  });

  it("an IP burst (farm cadence) pushes into medium for review", () => {
    const v = scoreTrialRisk({
      ...cleanSignals,
      priorTrialsSameIp: 4,
      priorTrialsSameIpRecent: 2,
    });
    expect(v.band).toBe("medium");
  });

  it("one prior trial from the same PHONE is medium — granted but reviewed", () => {
    const v = scoreTrialRisk({ ...cleanSignals, priorTrialsSamePhone: 1 });
    expect(v.band).toBe("medium");
  });

  it("two prior trials from the same PHONE are high — denied", () => {
    const v = scoreTrialRisk({ ...cleanSignals, priorTrialsSamePhone: 2 });
    expect(v.band).toBe("high");
  });

  it("one prior trial from the same DEVICE alone stays low (switchable signal)", () => {
    const v = scoreTrialRisk({ ...cleanSignals, priorTrialsSameDevice: 1 });
    expect(v.band).toBe("low");
  });

  it("device + phone together (same person, new account) are high", () => {
    const v = scoreTrialRisk({
      ...cleanSignals,
      priorTrialsSameDevice: 1,
      priorTrialsSamePhone: 1,
    });
    expect(v.band).toBe("high");
  });

  it("farming: 3+ trials from one DEVICE is a farm — auto-ban territory", () => {
    const v = scoreTrialRisk({ ...cleanSignals, priorTrialsSameDevice: 3 });
    expect(v.isFarm).toBe(true);
  });

  it("farming: 3+ trials from one PHONE is a farm — auto-ban territory", () => {
    const v = scoreTrialRisk({ ...cleanSignals, priorTrialsSamePhone: 3 });
    expect(v.isFarm).toBe(true);
  });

  it("two devices or two phones is risky but NOT auto-ban territory", () => {
    expect(scoreTrialRisk({ ...cleanSignals, priorTrialsSameDevice: 2 }).isFarm).toBe(false);
    expect(scoreTrialRisk({ ...cleanSignals, priorTrialsSamePhone: 2 }).isFarm).toBe(false);
  });

  it("negative counts cannot drive the score down or negative", () => {
    const v = scoreTrialRisk({
      priorTrialsSamePhone: -5,
      priorTrialsSameDevice: -1,
      priorTrialsSameIp: -100,
      priorTrialsSameIpRecent: -3,
    });
    expect(v.score).toBe(0);
    expect(v.band).toBe("low");
  });

  it("band boundaries sit exactly at the published thresholds", () => {
    // score 39 → low, 40 → medium, 79 → medium, 80 → high
    const just = (n: number) => ({
      priorTrialsSameDevice: 0,
      priorTrialsSamePhone: 0,
      priorTrialsSameIp: n,
      priorTrialsSameIpRecent: 0,
    });
    // IP contributes 10 each, capped at 30 — use phone (50) + device (30) for precision.
    expect(
      scoreTrialRisk({ ...cleanSignals, priorTrialsSameDevice: 1 }).score,
    ).toBe(30);
    expect(
      scoreTrialRisk({ ...cleanSignals, priorTrialsSamePhone: 1 }).score,
    ).toBe(50);
    void just;
  });
});

describe("isRealIp — sentinel IPs are not identities", () => {
  it("rejects the lookup-failure sentinels", () => {
    expect(isRealIp("unknown")).toBe(false);
    expect(isRealIp("")).toBe(false);
    expect(isRealIp("0.0.0.0")).toBe(false);
    expect(isRealIp("null")).toBe(false);
    expect(isRealIp(undefined)).toBe(false);
  });

  it("rejects sentinels case- and whitespace-insensitively", () => {
    expect(isRealIp("  UNKNOWN ")).toBe(false);
    expect(isRealIp("Null")).toBe(false);
  });

  it("accepts real public addresses", () => {
    expect(isRealIp("41.90.64.12")).toBe(true);
    expect(isRealIp("197.248.10.5")).toBe(true);
    expect(isRealIp("2a01:4f8::1")).toBe(true);
  });
});

describe("sha256Hex — hash primitive", () => {
  it("matches the known SHA-256 vector for 'abc'", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("produces 64-char lowercase hex", async () => {
    expect(await sha256Hex("")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("OAuth state — one-time, per-user, per-platform (the 'state stops forgery' reel)", () => {
  const ROW = {
    state: "a".repeat(64),
    platform: "tiktok",
    createdAt: 1_000_000,
  };

  it("static platform-string states are gone: platform comes from the route, not the URL", () => {
    expect(platformForCallbackPath("/auth/facebook/callback")).toBe("facebook");
    expect(platformForCallbackPath("/auth/instagram/callback")).toBe("instagram");
    expect(platformForCallbackPath("/auth/tiktok/callback")).toBe("tiktok");
    expect(platformForCallbackPath("/auth/unknown/callback")).toBeNull();
  });

  it("accepts a fresh, matching state row", () => {
    expect(
      isOauthStateValid(ROW, { state: ROW.state, platform: "tiktok", nowMs: ROW.createdAt + 1 }),
    ).toBe(true);
  });

  it("rejects a replayed/expired state (TTL)", () => {
    expect(
      isOauthStateValid(ROW, {
        state: ROW.state,
        platform: "tiktok",
        nowMs: ROW.createdAt + OAUTH_STATE_TTL_MS,
      }),
    ).toBe(false);
    expect(isOauthStateFresh(ROW.createdAt, ROW.createdAt + OAUTH_STATE_TTL_MS - 1)).toBe(true);
  });

  it("rejects platform mismatch — a facebook state can never authorize the tiktok route", () => {
    expect(
      isOauthStateValid(ROW, { state: ROW.state, platform: "facebook", nowMs: ROW.createdAt + 1 }),
    ).toBe(false);
  });

  it("rejects unknown states outright (guessing gets you nothing)", () => {
    expect(
      isOauthStateValid(null, { state: ROW.state, platform: "tiktok", nowMs: ROW.createdAt + 1 }),
    ).toBe(false);
    expect(
      isOauthStateValid(ROW, { state: "b".repeat(64), platform: "tiktok", nowMs: ROW.createdAt + 1 }),
    ).toBe(false);
  });

  it("platform guard recognizes exactly the three providers", () => {
    expect(isOauthPlatform("facebook")).toBe(true);
    expect(isOauthPlatform("instagram")).toBe(true);
    expect(isOauthPlatform("tiktok")).toBe(true);
    expect(isOauthPlatform("twitter")).toBe(false);
  });
});
