import { v } from "convex/values";
import { mutation, query, internalQuery, internalMutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAdminPassword, verifyAdminPassword } from "./adminAuth";

/**
 * EXTERNAL MEDIA API — key management (ADMIN ONLY).
 *
 * The owner's other system (the UGC video factory: 15-second product videos,
 * fully automated) pushes finished media into Sumasales over HTTP. This module
 * issues and manages the API key that system presents.
 *
 * SECURITY SHAPE (mirrors the admin password):
 *  • Keys are stored ONLY as a SHA-256 hash — the plaintext is returned once
 *    at issue time and never again. Losing it means issuing a new key.
 *  • The HTTP ingest endpoints verify with the same constant-shape comparison
 *    (fixed-length hex), never leaking whether the key was wrong vs missing.
 *  • Keys can be revoked instantly (isActive=false) from the admin panel;
 *    a revoked key is rejected on the very next call.
 */

const KEY_PREFIX_TAG = "sms_v1";

/** SHA-256 hex of a string (WebCrypto — the default runtime, no node:crypto). */
export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest("SHA-256", data as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Random 32-byte hex secret. */
function randomHex(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Build a new plaintext key and its stored material (SHA-256 hash + prefix). */
export async function buildKeyMaterial(): Promise<{
  plaintext: string;
  keyHash: string;
  keyPrefix: string;
}> {
  const secret = randomHex(32);
  const plaintext = `${KEY_PREFIX_TAG}_${secret}`;
  return {
    plaintext,
    keyHash: await sha256Hex(plaintext),
    keyPrefix: plaintext.slice(0, 14),
  };
}

/**
 * Verify a presented API key against the mediaApiKeys table. Returns the key
 * row when valid AND active, null otherwise. Used by the HTTP ingest routes.
 */
export const verifyKey = internalQuery({
  args: { presentedKey: v.string() },
  handler: async (ctx, args) => {
    if (typeof args.presentedKey !== "string" || args.presentedKey.length < 16) return null;
    const keyHash = await sha256Hex(args.presentedKey);
    const row = await ctx.db
      .query("mediaApiKeys")
      .withIndex("by_hash", (q) => q.eq("keyHash", keyHash))
      .first();
    if (!row || !row.isActive) return null;
    return { keyId: row._id, label: row.label };
  },
});

/** Bump usage stats after a successful ingest (fire-and-forget from HTTP). */
export const recordKeyUse = internalMutation({
  args: { keyId: v.id("mediaApiKeys"), note: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.keyId);
    if (!row) return { ok: false as const };
    await ctx.db.patch(args.keyId, {
      lastUsedAt: Date.now(),
      ingestCount: (row.ingestCount ?? 0) + 1,
      lastIngestNote: args.note.slice(0, 200),
    });
    return { ok: true as const };
  },
});

// ─── Admin panel functions (password-gated, like every admin mutation) ──────

async function requireAdminSession(ctx: any) {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Not authenticated");
  return userId;
}

/** Issue a new API key. The plaintext is shown ONCE — never retrievable again. */
export const issueKey = mutation({
  args: { label: v.string(), adminPassword: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireAdminSession(ctx);
    await requireAdminPassword(args.adminPassword);

    const material = await buildKeyMaterial();
    const keyId = await ctx.db.insert("mediaApiKeys", {
      label: args.label.slice(0, 80) || "External media system",
      keyHash: material.keyHash,
      keyPrefix: material.keyPrefix,
      isActive: true,
      createdBy: userId,
      ingestCount: 0,
    });
    return { keyId, plaintext: material.plaintext, keyPrefix: material.keyPrefix };
  },
});

/** List all keys (hashes only — the panel shows prefix + stats, never secrets). */
export const listKeys = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    // Soft-fail, never throw: this runs as a REACTIVE query in the Media API
    // tab, and a thrown query crashes the whole panel render ("Server Error")
    // — e.g. when the auth session expires while the tab is open. An empty
    // list is safe to render; the panel shell's verifyAdminLogin gate is the
    // real lock.
    const signedIn = (await getAuthUserId(ctx)) !== null;
    if (!signedIn || !(await verifyAdminPassword(args.adminPassword))) return [];
    const rows = await ctx.db.query("mediaApiKeys").collect();
    return rows
      .sort((a, b) => b._creationTime - a._creationTime)
      .map((r) => ({
        _id: r._id,
        label: r.label,
        keyPrefix: r.keyPrefix,
        isActive: r.isActive,
        lastUsedAt: r.lastUsedAt,
        ingestCount: r.ingestCount ?? 0,
        lastIngestNote: r.lastIngestNote,
      }));
  },
});

/** Revoke (or re-enable) a key. Takes effect on the next request. */
export const setKeyActive = mutation({
  args: { keyId: v.id("mediaApiKeys"), isActive: v.boolean(), adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx);
    await requireAdminPassword(args.adminPassword);
    const row = await ctx.db.get(args.keyId);
    if (!row) throw new Error("Key not found");
    await ctx.db.patch(args.keyId, {
      isActive: args.isActive,
      ...(args.isActive ? { revokedAt: undefined } : { revokedAt: Date.now() }),
    });
    return { success: true };
  },
});

/** Recent ingest audit trail for the admin panel (also used by the Media API tab). */
export const listIngests = query({
  args: { adminPassword: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    // Same soft-fail contract as listKeys — reactive queries must never throw.
    const signedIn = (await getAuthUserId(ctx)) !== null;
    if (!signedIn || !(await verifyAdminPassword(args.adminPassword))) return [];
    const limit = Math.min(args.limit ?? 50, 200);
    // SCALE: indexed on createdAt + bounded take — the ingest log grows with
    // every UGC job; the panel only ever renders the most recent slice.
    const rows = await ctx.db
      .query("mediaIngests")
      .withIndex("by_created", (q) => q.gt("createdAt", 0))
      .order("desc")
      .take(limit);
    const out = [];
    for (const r of rows) {
      const product = await ctx.db.get(r.productId);
      const key = await ctx.db.get(r.keyId);
      out.push({
        _id: r._id,
        kind: r.kind,
        url: r.url,
        externalId: r.externalId,
        note: r.note,
        createdAt: r.createdAt,
        productName: product?.name ?? "(deleted product)",
        keyLabel: key?.label ?? "(deleted key)",
      });
    }
    return out;
  },
});
