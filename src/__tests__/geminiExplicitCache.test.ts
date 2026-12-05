import { describe, expect, it, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  explicitCacheEnabled,
  isUsable,
  worthCaching,
  MIN_CACHE_CHARS,
  EXPLICIT_CACHE_FLAG,
} from "../convex/geminiCache";

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

/**
 * Google explicit context caching.
 *
 * The failure that matters here is not "the cache does not work" — that costs
 * money but not correctness. It is "the cache works and the reply is subtly
 * wrong": a frozen system instruction, a name used against the wrong model, a
 * dead name, or a cached catalogue that no longer matches the products. Every
 * test below exists to pin one of those.
 */

afterEach(() => {
  delete process.env[EXPLICIT_CACHE_FLAG];
});

describe("paid-tier gate", () => {
  it("is OFF by default", () => {
    expect(explicitCacheEnabled()).toBe(false);
  });

  it("only an explicit truthy value turns it on", () => {
    for (const yes of ["1", "true", "TRUE", "yes", "on"]) {
      process.env[EXPLICIT_CACHE_FLAG] = yes;
      expect(explicitCacheEnabled()).toBe(true);
    }
  });

  it("treats anything else as off, including 'false' and typos", () => {
    // A mistyped flag must not silently start creating paid-tier cache
    // resources against a free key, which only ever returns 400/403.
    for (const no of ["0", "false", "no", "off", "", "  ", "enabled", "2"]) {
      process.env[EXPLICIT_CACHE_FLAG] = no;
      expect(explicitCacheEnabled()).toBe(false);
    }
  });
});

describe("handle validity", () => {
  const live = { name: "cachedContents/abc", model: "gemini-3.8-flash", expiresAt: 1_000_000 };

  it("accepts a live handle for the model about to be called", () => {
    expect(isUsable(live, "gemini-3.8-flash", 500)).toBe(true);
  });

  it("refuses a handle bound to a different model", () => {
    // A cachedContent is immutable per model. Using a premium-model cache on
    // the volume leg is an API error, and silently sending the uncached
    // prompt instead is the correct degradation.
    expect(isUsable(live, "gemini-3.5-flash-lite", 500)).toBe(false);
  });

  it("refuses an expired handle rather than sending a dead name", () => {
    expect(isUsable(live, "gemini-3.8-flash", 2_000_000)).toBe(false);
  });

  it("refuses anything missing a name or a model", () => {
    expect(isUsable(null, "gemini-3.8-flash")).toBe(false);
    expect(isUsable(undefined, "gemini-3.8-flash")).toBe(false);
    expect(isUsable({ model: "gemini-3.8-flash" }, "gemini-3.8-flash")).toBe(false);
    expect(isUsable({ name: "cachedContents/abc" }, "gemini-3.8-flash")).toBe(false);
  });

  it("accepts a handle with no recorded expiry, since the call is the real test", () => {
    expect(
      isUsable({ name: "cachedContents/abc", model: "gemini-3.8-flash" }, "gemini-3.8-flash"),
    ).toBe(true);
  });
});

describe("size floor", () => {
  it("refuses content below the floor", () => {
    expect(worthCaching("")).toBe(false);
    expect(worthCaching(null)).toBe(false);
    expect(worthCaching(undefined)).toBe(false);
    expect(worthCaching("x".repeat(MIN_CACHE_CHARS - 1))).toBe(false);
  });

  it("accepts the real catalogue, which is far above it", () => {
    // 13,005 chars measured against live product rows.
    expect(worthCaching("x".repeat(13_005))).toBe(true);
  });
});

describe("transport (contract)", () => {
  const mod = read("src/convex/geminiCache.ts");

  it("uses the documented v1beta endpoint", () => {
    expect(mod).toContain("https://generativelanguage.googleapis.com/v1beta/cachedContents");
  });

  it("qualifies the model and sends a TTL", () => {
    expect(mod).toContain("models/${opts.model}");
    expect(mod).toContain("ttl: `${ttl}s`");
  });

  it("passes the API key in a header, never the URL", () => {
    // A key in the query string lands in proxy and error logs.
    expect(mod).toContain('"x-goog-api-key": apiKey');
    expect(mod).not.toMatch(/\?key=\$\{/);
  });

  it("never throws \u2014 a cache failure must not cost a reply", () => {
    expect(mod).toMatch(/export async function createCachedContent[\s\S]*?catch \{\s*return null;/);
    expect(mod).toMatch(/export async function deleteCachedContent[\s\S]*?catch \{\s*return false;/);
  });
});

describe("registration is fingerprint-guarded", () => {
  const ctxMod = read("src/convex/catalogContext.ts");

  it("refuses to store a handle for a catalogue that has moved on", () => {
    // The create call is a network round-trip. If a product is edited during
    // it, the returned resource describes a catalogue that no longer exists.
    expect(ctxMod).toContain("if (!row || row.fingerprint !== args.fingerprint)");
    expect(ctxMod).toContain('reason: "fingerprint moved while creating"');
  });

  it("returns the orphaned name so the caller can reclaim it", () => {
    // Otherwise Google keeps billing a resource nothing will ever read.
    expect(ctxMod).toContain("orphaned");
  });

  it("keeps at most one handle per catalogue", () => {
    expect(ctxMod).toContain('row.cachedContentName !== args.name');
  });
});

describe("the call itself (contract)", () => {
  const ai = read("src/convex/ai.ts");
  const models = read("src/convex/geminiModels.ts");

  it("drops the request system instruction when a cache is in play", () => {
    // A cachedContent carries its own system instruction; sending a second one
    // is ignored at best and rejected at worst.
    expect(ai).toContain("...(useCachedContent ? {} : { systemInstruction: effectiveSystem })");
  });

  it("disables the cache when the Main Book or relevance layer is present", () => {
    // Both are per-call and both live in the system prompt, which the cache
    // would otherwise replace — silently dropping that grounding. The Main
    // Book now has TWO layers (raw retrieval + the structured transcription
    // in mainBookKnowledge), and either one present must disable the cache.
    expect(ai).toContain(
      "!!catalogCache && bookBlock === null && bookStructuredBlock === null && relevanceSuffix === \"\"",
    );
  });

  it("attaches the handle only to the matching leg of the model chain", () => {
    expect(models).toContain("cachedContent.model === id");
  });

  it("keeps the stable half free of per-comment variables", () => {
    // Platform, screening price and WhatsApp link must be in the USER turn, or
    // the first comment's values get frozen into the cache for every comment
    // that follows.
    const stable = ai.slice(ai.indexOf("const systemPrompt = `You are a real human BF Suma health consultant"));
    const stableEnd = stable.indexOf("const variableTurn");
    const block = stable.slice(0, stableEnd);
    expect(block).not.toContain("${args.platform}");
    expect(block).not.toContain("${args.whatsappLink}");
    expect(block).not.toContain("${screeningFeeLine}");
    // The variable values are still delivered, just in the user turn.
    expect(ai).toContain("Platform: ${args.platform}");
    expect(ai).toContain("WhatsApp booking link: ${args.whatsappLink}");
  });

  it("still tells the model to use the given link verbatim", () => {
    const aiSrc = read("src/convex/ai.ts");
    expect(aiSrc).toContain(
      "The screening price and the booking link are given in the customer turn",
    );
  });
});

describe("grounding is not client-controlled (contract)", () => {
  const ai = read("src/convex/ai.ts");

  it("smartAutoReply grounds in the server catalogue, not args.products", () => {
    const start = ai.indexOf("export const smartAutoReply");
    const body = ai.slice(start, start + 2500);
    expect(body).toContain("internal.catalogContext.getCatalogContext");
    // The client list survives only as a fallback, never as the primary.
    const serverAt = body.indexOf("getCatalogContext");
    const fallbackAt = body.indexOf("if (!productKnowledge)");
    expect(serverAt).toBeGreaterThan(-1);
    expect(fallbackAt).toBeGreaterThan(serverAt);
  });
});
