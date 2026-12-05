/**
 * GOOGLE EXPLICIT CONTEXT CACHING (paid tier only).
 *
 * ── WHAT THIS IS, AND WHY IT IS A SEPARATE MODULE ───────────────────────
 * The Convex-side catalogue cache in `catalogContext.ts` saves a database read
 * and a string render. It does NOT save tokens: the catalogue is still
 * embedded in the system prompt and re-billed as full input on every call.
 * This module is the part that actually stops paying for those tokens, by
 * registering the catalogue ONCE as a Gemini `cachedContent` resource and
 * referencing it by name afterwards.
 *
 * ── WHY THE LEGACY SDK IS NOT ENOUGH ────────────────────────────────────
 * `@google/generative-ai` can CONSUME a cached content
 * (`getGenerativeModelFromCachedContent`, and the shim in `geminiModels.ts`
 * uses it) but exposes no create/list/delete surface. Creation therefore goes
 * over the REST endpoint directly. The SDK stays the transport for generation;
 * only the cache lifecycle is hand-rolled.
 *
 * ── EVERY FAILURE MODE HERE IS NON-FATAL ────────────────────────────────
 * A cache that can break a reply is worse than no cache. Every function
 * returns null/false instead of throwing: an expired name, a rejected minimum
 * token count, a 429, a network blip — all of them fall back to the ordinary
 * uncached call, which is exactly the behaviour that shipped before.
 *
 * ── WHY IT IS OFF BY DEFAULT ────────────────────────────────────────────
 * Explicit caching is a PAID-tier feature, and on the free tier the binding
 * constraint is the daily request quota, not token cost. So it stays behind an
 * env flag that only the paid deployment sets. Enabling it on a free key would
 * spend a round-trip per catalogue change to discover a 400/403.
 */

const CACHE_ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/cachedContents";

/** Opt-in env flag. Anything other than an explicit truthy value stays off. */
export const EXPLICIT_CACHE_FLAG = "GEMINI_EXPLICIT_CACHE";

export function explicitCacheEnabled(): boolean {
  const raw = process.env[EXPLICIT_CACHE_FLAG];
  if (!raw) return false;
  return /^(1|true|yes|on)$/i.test(raw.trim());
}

/**
 * Minimum size worth registering.
 *
 * Google's minimum token floor for explicit caching is model-dependent (it has
 * moved between 1,024 and 4,096 tokens across model generations), and the
 * error only surfaces as a 400 from the create call. Checking a conservative
 * character floor first keeps a too-small catalogue from burning a pointless
 * round-trip on every fingerprint change. 4,000 chars is roughly 1,000 tokens,
 * which clears the lowest floor any current model uses; a larger catalogue
 * simply passes.
 */
export const MIN_CACHE_CHARS = 4000;

export function worthCaching(text: string | null | undefined): boolean {
  return typeof text === "string" && text.length >= MIN_CACHE_CHARS;
}

/**
 * Google's TTL field is a protobuf Duration string ("1800s"). The server
 * always returns an absolute `expireTime`; we store that instead of recomputing
 * it locally, so a clock skew between Convex and Google cannot make us use a
 * name that died a minute ago.
 */
export const DEFAULT_TTL_SECONDS = 1800;

export type CachedContentHandle = {
  name: string;
  expireTimeMs: number | null;
};

/**
 * Create the cache resource. Returns null on ANY failure — see the module
 * header for why nothing here throws.
 */
export async function createCachedContent(opts: {
  model: string;
  systemText: string;
  displayName: string;
  ttlSeconds?: number;
}): Promise<CachedContentHandle | null> {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) return null;
  if (!worthCaching(opts.systemText)) return null;

  const ttl = opts.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const body = {
    // The API wants the fully-qualified "models/<id>" form, and the id is
    // immutable: a cache created for one model can never be used by another,
    // which is why the model is recorded alongside the name in our own row.
    model: `models/${opts.model}`,
    systemInstruction: { parts: [{ text: opts.systemText }] },
    ttl: `${ttl}s`,
    displayName: opts.displayName.slice(0, 128),
  };

  try {
    const res = await fetch(CACHE_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        // Header form rather than ?key= in the URL: a query-string key lands in
        // proxy and error logs, and this request carries a paid-tier secret.
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { name?: string; expireTime?: string };
    if (!json?.name) return null;
    const parsed = json.expireTime ? Date.parse(json.expireTime) : NaN;
    return {
      name: json.name,
      expireTimeMs: Number.isFinite(parsed) ? parsed : Date.now() + ttl * 1000,
    };
  } catch {
    return null;
  }
}

/**
 * Best-effort remote delete.
 *
 * Called when the catalogue fingerprint moves: the old cachedContent is dead
 * weight that Google keeps billing for until its TTL runs out, so it is worth
 * reclaiming. A failure here is meaningless — the TTL is the real guarantee.
 */
export async function deleteCachedContent(name: string): Promise<boolean> {
  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey || !name) return false;
  try {
    const res = await fetch(`${CACHE_ENDPOINT}/${encodeURIComponent(name)}`, {
      method: "DELETE",
      headers: { "x-goog-api-key": apiKey },
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * A recorded handle is only usable when it names the model about to be called
 * AND the server has not expired it. Both checks are local, so a stale name
 * costs a failed call rather than a bad reply: the caller retries uncached.
 */
export function isUsable(
  handle: { name?: string | null; model?: string | null; expiresAt?: number | null } | null | undefined,
  model: string,
  now: number = Date.now(),
): boolean {
  if (!handle?.name || !handle.model) return false;
  if (handle.model !== model) return false;
  if (typeof handle.expiresAt === "number" && handle.expiresAt <= now) return false;
  return true;
}
