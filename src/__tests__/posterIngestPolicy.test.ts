import { describe, expect, it } from "vitest";
import {
  isConnectionTest,
  mintAdId,
  normalizeHashtags,
  sanitizeMetrics,
  validateIngestBody,
} from "../convex/posterIngestPolicy";

const REAL_BODY = {
  idempotencyKey: "ugcf-123",
  productKey: "afya-bora",
  productTitle: "Afya Bora",
  imageUrl: "https://factory.example/ads/afya.png",
  mediaType: "photo",
  caption: "Available now!",
  hashtags: ["#bfsuma", "#bfsumakenya"],
  postedAt: 1_760_000_000_000,
  statusCallbackUrl: "https://factory.example/poster/status",
};

describe("isConnectionTest — strict flag detection", () => {
  it("detects the exact boolean literal", () => {
    expect(isConnectionTest({ connectionTest: true })).toBe(true);
    expect(isConnectionTest({ connectionTest: true, idempotencyKey: "ugcf-conn-1" })).toBe(true);
  });

  it("treats EVERYTHING else as a real ad (fail closed toward real)", () => {
    expect(isConnectionTest({})).toBe(false);
    expect(isConnectionTest({ connectionTest: "true" })).toBe(false);
    expect(isConnectionTest({ connectionTest: 1 })).toBe(false);
    expect(isConnectionTest({ connectionTest: "yes" })).toBe(false);
    expect(isConnectionTest({ connectionTest: null })).toBe(false);
    expect(isConnectionTest({ connectionTest: false })).toBe(false);
    expect(isConnectionTest(undefined)).toBe(false);
    expect(isConnectionTest(null)).toBe(false);
    expect(isConnectionTest("connectionTest")).toBe(false);
  });
});

describe("validateIngestBody — real ads", () => {
  it("accepts a complete real ad and normalizes it", () => {
    const v = validateIngestBody(REAL_BODY);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.kind).toBe("real");
    expect(v.fields.statusCallbackUrl).toBe(REAL_BODY.statusCallbackUrl);
    expect(v.fields.hashtags).toEqual(["#bfsuma", "#bfsumakenya"]);
  });

  it("requires statusCallbackUrl for real ads (payload is source of truth)", () => {
    const v = validateIngestBody({ ...REAL_BODY, statusCallbackUrl: undefined });
    expect(v.ok).toBe(false);
  });

  it("rejects http (non-https) image and callback URLs", () => {
    expect(validateIngestBody({ ...REAL_BODY, imageUrl: "http://x/y.png" }).ok).toBe(false);
    expect(validateIngestBody({ ...REAL_BODY, statusCallbackUrl: "http://x/status" }).ok).toBe(false);
  });

  it("rejects missing/garbage required fields", () => {
    for (const field of ["idempotencyKey", "productKey", "productTitle", "caption", "postedAt"]) {
      const body: Record<string, unknown> = { ...REAL_BODY };
      delete body[field];
      expect(validateIngestBody(body).ok, field).toBe(false);
    }
    expect(validateIngestBody({ ...REAL_BODY, mediaType: "meme" }).ok).toBe(false);
    expect(validateIngestBody({ ...REAL_BODY, postedAt: "now" }).ok).toBe(false);
    expect(validateIngestBody(null)).toEqual({ ok: false, error: "Body must be a JSON object" });
    expect(validateIngestBody("nope").ok).toBe(false);
  });

  it("enforces length limits (fail-closed)", () => {
    expect(
      validateIngestBody({ ...REAL_BODY, caption: "x".repeat(2001) }).ok,
    ).toBe(false);
    expect(
      validateIngestBody({ ...REAL_BODY, idempotencyKey: "k".repeat(201) }).ok,
    ).toBe(false);
    expect(
      validateIngestBody({ ...REAL_BODY, hashtags: Array.from({ length: 31 }, (_, i) => `#t${i}`) }).ok,
    ).toBe(false);
  });

  it("dedupes hashtags and drops empties", () => {
    const v = validateIngestBody({
      ...REAL_BODY,
      hashtags: ["#bfsuma", "#bfsuma", "", "  #bfsumakenya "],
    });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.fields.hashtags).toEqual(["#bfsuma", "#bfsumakenya"]);
  });
});

describe("validateIngestBody — connection tests", () => {
  it("accepts a test ad without statusCallbackUrl", () => {
    const body: Record<string, unknown> = { ...REAL_BODY };
    delete body.statusCallbackUrl;
    body.connectionTest = true;
    body.idempotencyKey = "ugcf-conn-abc";
    const v = validateIngestBody(body);
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.kind).toBe("test");
    expect(v.fields.statusCallbackUrl).toBeNull();
  });

  it("a real ad with a truthy-but-not-exactly-true flag is still REAL", () => {
    const v = validateIngestBody({ ...REAL_BODY, connectionTest: "true" });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    expect(v.kind).toBe("real");
  });
});

describe("normalizeHashtags", () => {
  it("returns null for non-arrays and over-limit arrays", () => {
    expect(normalizeHashtags("nope")).toBeNull();
    expect(normalizeHashtags(Array.from({ length: 31 }, () => "#x"))).toBeNull();
    expect(normalizeHashtags(["#".repeat(61)])).toBeNull();
  });
});

describe("sanitizeMetrics — cumulative integers only", () => {
  it("coerces to non-negative ints and defaults missing to 0", () => {
    expect(sanitizeMetrics({ views: 12.7, likes: -3, comments: "5" })).toEqual({
      views: 13,
      likes: 0,
      comments: 0,
      shares: 0,
      clicks: 0,
    });
  });

  it("never trusts non-object input", () => {
    expect(sanitizeMetrics(null)).toEqual({ views: 0, likes: 0, comments: 0, shares: 0, clicks: 0 });
    expect(sanitizeMetrics("x")).toEqual({ views: 0, likes: 0, comments: 0, shares: 0, clicks: 0 });
  });
});

describe("mintAdId", () => {
  it("mints opaque 24-hex ids", () => {
    const a = mintAdId();
    expect(a).toMatch(/^[0-9a-f]{24}$/);
    expect(mintAdId()).not.toBe(a);
  });
});
