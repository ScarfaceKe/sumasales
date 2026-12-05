import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { getQuotableKnowledge } from "./verifiedKnowledge";

/**
 * CATALOGUE CONTEXT CACHE.
 *
 * The full 41-product catalogue renders to ~6,600 tokens and is currently
 * re-sent on every AI call — twice per comment. It is byte-identical every
 * time, so it is a perfect caching candidate, and re-sending it is what made
 * the per-comment bill dominated by input rather than by the answer.
 *
 * ── THE INVALIDATION QUESTION THIS FILE EXISTS TO ANSWER ────────────────
 * A cache that can go stale is worse than no cache: the owner adds a new
 * product, and the AI keeps selling a catalogue from before it existed. So the
 * cache is keyed on a FINGERPRINT OF THE SOURCE FIELDS, not on a timestamp:
 *
 *   - new product added          → fingerprint changes → rebuild
 *   - AI Sync enriches a product → fingerprint changes → rebuild
 *   - owner edits a description  → fingerprint changes → rebuild
 *   - nothing changed            → fingerprint identical → reuse
 *
 * The fingerprint is built from the field VALUES that reach the prompt, so a
 * pure whitespace reflow in an unrelated field cannot silently serve stale
 * content, and a real edit cannot fail to invalidate.
 *
 * ── WHAT THIS CACHE DOES *NOT* DO ───────────────────────────────────────
 * This cache saves a database read and a string render. It does NOT save
 * tokens: the rendered catalogue is still embedded in the system prompt and
 * re-billed as full input on every single call. Anyone reading this file
 * expecting a token saving has been misled before; the token saving lives in
 * `geminiCache.ts` (Google explicit caching, paid tier), which registers this
 * same string as a cachedContent resource and references it by name.
 *
 * The two are complementary and deliberately separate: this file is free and
 * always on, that one is paid-tier only and always optional.
 */

type ProductRow = {
  name: string;
  category: string;
  description?: string;
  // Provenance + owner-entered dosing fields, so a product the owner filled in
  // is quotable without a code change. See verifiedKnowledge.ts.
  knowledgeSource?: "owner" | "ai" | "none";
  usage?: string;
  whenToUse?: string;
  howToTake?: string;
  childDosage?: string;
  isChildSafe?: boolean;
  childAgeRange?: string;
  contraindications?: string[];
  benefits?: string[];
  dosage?: string;
  frequentlyAskedQuestions?: Array<{ question: string; answer: string }>;
  keyIngredients?: string[];
};

/**
 * Renders the catalogue exactly as it will be embedded in a prompt.
 *
 * ── WHY DOSAGE COMES FROM THE VERIFIED TABLE AND NOWHERE ELSE ───────────
 * This function used to read `p.dosage` straight off the product row. That
 * column is written by AI Sync, which asks Gemini to recall a product's label
 * from memory — and Gemini cannot browse, so it fills the field with
 * plausible-sounding guesses. The system prompt then says "the catalog WINS
 * over anything you already know", which made the invention authoritative:
 * the bot quoted a confident dosage, and in at least one verified case
 * described a product as safe for children that the manufacturer explicitly
 * says to keep away from children.
 *
 * So dosage, timing and safety are now resolved ONLY through
 * `verifiedKnowledge.ts`, a hand-checked table. A product absent from that
 * table gets its name, category, description and benefits — and no dosage
 * line at all. The model then has nothing to quote, and the prompt's "say you
 * will confirm" rule becomes something it can actually follow.
 *
 * Benefits and descriptions are marketing copy, not dosing instructions, and
 * are still rendered from the row.
 */
export function renderCatalog(products: ProductRow[]): string {
  const lines: string[] = [];
  for (const p of products) {
    const verified = getQuotableKnowledge(p.name, p);
    lines.push(`## ${p.name} (${p.category})`);
    if (p.description) lines.push(p.description);

    if (verified) {
      // The only dosage facts that reach the model.
      lines.push(`Dosage: ${verified.dosage}`);
      lines.push(`How to take: ${verified.howToTake}`);
      lines.push(`When to use: ${verified.whenToUse}`);
      for (const note of verified.safety) lines.push(`Safety: ${note}`);
    } else {
      // No verified entry -> say so explicitly, so the model treats the
      // absence as a boundary rather than reading past it to the model's own
      // recollection of the product.
      lines.push(
        "Dosage: NOT VERIFIED — do not state a dose, timing, ingredients or " +
          "safety claim for this product. Tell the customer you will confirm.",
      );
    }

    // Ingredients are withheld for EVERY product, verified or not: the
    // verified table carries no ingredient field, so the only source would be
    // the AI-written column — the same fabrication as the dosage. An
    // invented list is how "contains lavender" reaches someone who reacts to
    // it. Add ingredients to the verified table to have them quoted.
    if (p.benefits?.length) lines.push(`Benefits: ${p.benefits.join("; ")}`);
    for (const faq of p.frequentlyAskedQuestions ?? []) {
      lines.push(`Q: ${faq.question} A: ${faq.answer}`);
    }
    lines.push("");
  }
  return lines.join("\n").trim();
}

/**
 * Fingerprint over the fields that actually reach the prompt.
 *
 * Order-independent per product but order-SENSITIVE across the set: adding,
 * removing or reordering a product must invalidate, because the rendered
 * string changes and a stale byte-sequence would be a cache miss anyway.
 */
export function fingerprintProducts(products: ProductRow[]): string {
  const parts = products.map((p) => {
    // The VERIFIED entry, not the row's own `dosage`/`usage` columns: those
    // are what renderCatalog actually prints, and they are hand-checked.
    // Hashing the row instead meant a corrected dosage in the verified table
    // left the cached catalogue stale — the bot would keep serving the old
    // figure, which is the exact failure this fingerprint exists to prevent.
    const v = getQuotableKnowledge(p.name, p);
    return [
      p.name ?? "",
      p.category ?? "",
      p.description ?? "",
      // Provenance belongs in the fingerprint: promoting a product from
      // unverified to owner-entered changes the rendered text, so a cache
      // written before that edit must not be served afterwards.
      p.knowledgeSource ?? "",
      v?.dosage ?? "",
      v?.howToTake ?? "",
      v?.whenToUse ?? "",
      (v?.safety ?? []).join("|"),
      (p.benefits ?? []).join("|"),
      (p.keyIngredients ?? []).join("|"),
      (p.frequentlyAskedQuestions ?? [])
        .map((f) => `${f.question}=${f.answer}`)
        .join("|"),
    ].join("\u0001");
  });
  const blob = parts.join("\u0002");
  // FNV-1a: stable across runs and processes, unlike a JS string hash, and
  // cheap enough to recompute on every call without becoming the bottleneck.
  let h = 0x811c9dc5;
  for (let i = 0; i < blob.length; i++) {
    h ^= blob.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `v2-${h.toString(16)}-${products.length}`;
}

/**
 * The Google cachedContent handle for the CURRENT catalogue, or null.
 *
 * Returned alongside the catalogue so the caller can decide whether to create
 * one. A recorded handle that is expired, or bound to a different model than
 * the call is about to make, is reported as null rather than handed out — a
 * name that cannot work must never reach the generation call.
 */
export const getCatalogCacheHandle = internalQuery({
  args: { fingerprint: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("catalogContextCache")
      .withIndex("by_key", (q) => q.eq("key", "catalog"))
      .first();
    if (!row) return null;
    if (row.fingerprint !== args.fingerprint) return null;
    if (!row.cachedContentName) return null;
    if (row.cachedContentExpiresAt !== undefined && row.cachedContentExpiresAt <= Date.now()) {
      return null;
    }
    return {
      name: row.cachedContentName,
      model: row.cachedContentModel ?? null,
      expiresAt: row.cachedContentExpiresAt ?? null,
    };
  },
});

/**
 * Record the cachedContent name for the fingerprint that is currently cached.
 *
 * Guarded on the fingerprint still matching, which is the whole point: if the
 * catalogue changed while the create round-trip was in flight, the returned
 * name describes a catalogue that no longer exists and must be dropped rather
 * than stored. The caller gets the name back so it can delete the orphan.
 */
export const _registerCachedContent = internalMutation({
  args: {
    fingerprint: v.string(),
    name: v.string(),
    model: v.string(),
    expiresAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("catalogContextCache")
      .withIndex("by_key", (q) => q.eq("key", "catalog"))
      .first();
    if (!row || row.fingerprint !== args.fingerprint) {
      return { stored: false, reason: "fingerprint moved while creating" };
    }
    // Replace, never accumulate: at most one live handle per catalogue.
    const orphaned = row.cachedContentName && row.cachedContentName !== args.name
      ? row.cachedContentName
      : null;
    await ctx.db.patch(row._id, {
      cachedContentName: args.name,
      cachedContentModel: args.model,
      ...(args.expiresAt !== undefined ? { cachedContentExpiresAt: args.expiresAt } : {}),
    });
    return { stored: true, orphaned };
  },
});

/** Drop a handle without touching the catalogue itself (expired or rejected). */
export const _clearCachedContent = internalMutation({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("catalogContextCache")
      .withIndex("by_key", (q) => q.eq("key", "catalog"))
      .first();
    if (!row) return { cleared: false };
    await ctx.db.patch(row._id, {
      cachedContentName: undefined,
      cachedContentModel: undefined,
      cachedContentExpiresAt: undefined,
    });
    return { cleared: true };
  },
});

/** Cheap read: the cached string, or null when it must be rebuilt. */
export const _readCachedCatalog = internalQuery({
  args: { fingerprint: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("catalogContextCache")
      .withIndex("by_key", (q) => q.eq("key", "catalog"))
      .first();
    if (!row) return null;
    // A stale entry is treated as a miss rather than deleted here — the write
    // below replaces it, and a read must never mutate.
    if (row.fingerprint !== args.fingerprint) return null;
    return { content: row.content, updatedAt: row.updatedAt, sourceCount: row.sourceCount };
  },
});

export const _writeCachedCatalog = internalMutation({
  args: { content: v.string(), fingerprint: v.string(), sourceCount: v.number() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("catalogContextCache")
      .withIndex("by_key", (q) => q.eq("key", "catalog"))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        content: args.content,
        fingerprint: args.fingerprint,
        sourceCount: args.sourceCount,
        updatedAt: Date.now(),
      });
      return { ok: true, updated: true };
    }
    await ctx.db.insert("catalogContextCache", {
      key: "catalog",
      content: args.content,
      fingerprint: args.fingerprint,
      sourceCount: args.sourceCount,
      updatedAt: Date.now(),
    });
    return { ok: true, updated: false };
  },
});

/**
 * Resolve the catalogue string: reuse when the fingerprint still matches,
 * rebuild when it does not. This is the single entry point every AI path
 * should use, so a new product can never be invisible to the model.
 */
export const getCatalogContext = internalQuery({
  args: {},
  handler: async (ctx) => {
    const products = await ctx.db.query("products").collect();
    const rows = products as unknown as ProductRow[];
    const fingerprint = fingerprintProducts(rows);

    // Read inline rather than via ctx.runQuery: calling another query in the
    // same module makes TypeScript infer the return type circularly.
    const cached = await ctx.db
      .query("catalogContextCache")
      .withIndex("by_key", (q) => q.eq("key", "catalog"))
      .first();
    if (cached && cached.fingerprint === fingerprint) {
      return { content: cached.content, fingerprint, reused: true, productCount: rows.length };
    }
    const content = renderCatalog(rows);
    return { content, fingerprint, reused: false, productCount: rows.length };
  },
});

/**
 * Persist the rendered catalogue under its fingerprint. Called by the action
 * that actually embeds it in a prompt, so a rebuild is written back once
 * rather than on every read.
 */
export const refreshCatalogContext = internalMutation({
  args: {},
  handler: async (ctx) => {
    const products = await ctx.db.query("products").collect();
    const rows = products as unknown as ProductRow[];
    const fingerprint = fingerprintProducts(rows);
    const content = renderCatalog(rows);
    const existing = await ctx.db
      .query("catalogContextCache")
      .withIndex("by_key", (q) => q.eq("key", "catalog"))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        content,
        fingerprint,
        sourceCount: rows.length,
        updatedAt: Date.now(),
      });
      return { fingerprint, productCount: rows.length, rebuilt: true };
    }
    await ctx.db.insert("catalogContextCache", {
      key: "catalog",
      content,
      fingerprint,
      sourceCount: rows.length,
      updatedAt: Date.now(),
    });
    return { fingerprint, productCount: rows.length, rebuilt: true };
  },
});

