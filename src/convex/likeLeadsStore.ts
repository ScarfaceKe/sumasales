import { v } from "convex/values";
import { internalQuery, internalMutation } from "./_generated/server";
import {
  FOLLOWUP_AFTER_HOURS,
  LIKE_LEAD_DEDUPE_DAYS,
  LIKE_LEAD_STALE_HOURS,
} from "./likeLeadsPolicy";

/**
 * LIKE-LEADS DB LAYER (queries + mutations).
 *
 * Convex allows only ACTIONS inside "use node" files (likeLeads.ts). These DB
 * helpers were originally defined there — and never made it into the
 * deployment, so every ctx.runMutation(internal.likeLeads._X) failed at
 * runtime with "Could not find function", killing the Like-to-Customer crons
 * every few minutes. They live here instead, callable from any action via
 * ctx.runQuery / ctx.runMutation — the same store-module pattern as
 * knowledgeBookStore.ts and catalogSync.ts.
 */

export const _claimCursor = internalMutation({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db
      .query("likeLeadCursors")
      .withIndex("by_singleton", (q) => q.eq("singleton", "like_poll"))
      .first();
    if (row) return { cursor: row.cursor ?? null, updatedAt: row.updatedAt };
    return { cursor: null, updatedAt: 0 };
  },
});

export const _saveCursor = internalMutation({
  args: { cursor: v.union(v.string(), v.null()), expectedUpdatedAt: v.number() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("likeLeadCursors")
      .withIndex("by_singleton", (q) => q.eq("singleton", "like_poll"))
      .first();
    const now = Date.now();
    // Compare-and-swap: a stale poller (two crons overlapping) never overwrites
    // a newer cursor — the walk simply continues from wherever the winner left.
    if (!row) {
      await ctx.db.insert("likeLeadCursors", { singleton: "like_poll", cursor: args.cursor ?? undefined, updatedAt: now });
      return { ok: true };
    }
    if (args.expectedUpdatedAt !== 0 && row.updatedAt !== args.expectedUpdatedAt) {
      return { ok: false };
    }
    await ctx.db.patch(row._id, { cursor: args.cursor ?? undefined, updatedAt: now });
    return { ok: true };
  },
});

export const _getNativeFbAccount = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const accounts = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_user_platform", (q) => q.eq("userId", args.userId).eq("platform", "facebook"))
      .collect();
    const active = accounts.find((a) => a.isActive && a.pageAccessToken);
    return active ? { pageAccessToken: active.pageAccessToken!, platformUserId: active.platformUserId } : null;
  },
});

export const _recentFbPosts = internalQuery({
  args: { userId: v.id("users"), cutoff: v.number(), limit: v.number() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const withProduct: { post: any; productName: string | null }[] = [];
    // LEAST-RECENTLY-POLLED FIRST: the old sort was "newest three, always",
    // so a premium account posting 7×/day had its 4th-oldest post (and every
    // older one) read never — the likes under them were silently never DMed.
    // Every post in the window now takes its turn; new likes on a re-read
    // post are picked up by the normal dedupe.
    const recent = rows
      .filter((p) => p.facebookPostId && p.publishedAt && p.publishedAt >= args.cutoff)
      .sort(
        (a, b) =>
          (a.likersPolledAt ?? 0) - (b.likersPolledAt ?? 0) ||
          (b.publishedAt ?? 0) - (a.publishedAt ?? 0),
      )
      .slice(0, args.limit * 2); // headroom before product lookups
    for (const p of recent) {
      let productName: string | null = null;
      if (p.productId) {
        const product = await ctx.db.get(p.productId);
        productName = product?.name ?? null;
      }
      withProduct.push({ post: p, productName });
      if (withProduct.length >= args.limit) break;
    }
    return withProduct.map(({ post, productName }) => ({
      _id: post._id,
      facebookPostId: post.facebookPostId!,
      productName,
    }));
  },
});

/** Marks one post's reactions as read (least-recently-polled rotation). */
export const _stampPostPolled = internalMutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args) => {
    const post = await ctx.db.get(args.postId);
    if (!post) return { ok: false as const };
    await ctx.db.patch(args.postId, { likersPolledAt: Date.now() });
    return { ok: true as const };
  },
});

export const _recordLiker = internalMutation({
  args: {
    userId: v.id("users"),
    likerId: v.string(),
    likerName: v.optional(v.union(v.string(), v.null())),
    postId: v.optional(v.id("posts")),
    productName: v.optional(v.union(v.string(), v.null())),
    // The platform the LIKE happened on — Facebook (native + Zernio),
    // Instagram (Zernio), TikTok (any bridge lane). Defaults to facebook
    // for the legacy poller.
    platform: v.optional(v.union(v.literal("facebook"), v.literal("instagram"), v.literal("tiktok"))),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("likeLeads")
      .withIndex("by_liker", (q) => q.eq("userId", args.userId).eq("likerId", args.likerId))
      .collect();
    const windowStart = now - LIKE_LEAD_DEDUPE_DAYS * 24 * 60 * 60 * 1000;
    for (const row of existing) {
      // A refusal is honored FOREVER — on every product.
      if (row.status === "declined") return false;
      const sameProduct = (row.productName ?? null) === (args.productName ?? null);
      const samePost = !!args.postId && row.postId === args.postId;
      // Dedupe per PRODUCT (owner's rule: every like gets a DM TIED TO THE
      // POST IT LIKED). The old check skipped the liker entirely for 30 days
      // after ANY lead, so a like on a different product became silence.
      if ((sameProduct || samePost) && row.createdAt >= windowStart) return false;
    }
    await ctx.db.insert("likeLeads", {
      userId: args.userId,
      likerId: args.likerId,
      likerName: args.likerName ?? undefined,
      platform: args.platform ?? "facebook",
      postId: args.postId,
      productName: args.productName ?? undefined,
      status: "pending",
      createdAt: now,
      updatedAt: now,
      escalation: "none",
    });
    return true;
  },
});

export const _markStale = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - LIKE_LEAD_STALE_HOURS * 60 * 60 * 1000;
    // Both queue states age out: a "pending" lead whose DM never lands, and
    // a "queued" lead orphaned by a crashed sweep (its sweep died between
    // claim and send) — without this the queue would silt up forever.
    let marked = 0;
    for (const status of ["pending", "queued"] as const) {
      const stale = await ctx.db
        .query("likeLeads")
        .withIndex("by_status", (q) => q.eq("status", status))
        .collect();
      for (const lead of stale) {
        if (marked >= 500) break;
        // A lead waiting out the one-DM-per-day cap is NOT stale — it has a
        // scheduled turn, and failing it here would drop the like for good.
        if ((lead.notBefore ?? 0) > Date.now()) continue;
        if (lead.updatedAt < cutoff) {
          await ctx.db.patch(lead._id, { status: "failed", updatedAt: Date.now() });
          marked++;
        }
      }
    }
    return { marked };
  },
});

export const _claimDue = internalMutation({
  args: { limit: v.number() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("likeLeads")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .collect();
    const now = Date.now();
    const due = rows
      // A like held back by the one-DM-per-day cap waits for its turn.
      .filter((lead) => (lead.notBefore ?? 0) <= now)
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(0, args.limit);
    for (const lead of due) {
      await ctx.db.patch(lead._id, { status: "queued", updatedAt: Date.now() });
    }
    return due.map((d) => ({ _id: d._id, userId: d.userId }));
  },
});

/**
 * Follow-up claims: leads that got their intro, stayed SILENT a full day
 * (the owner's one-per-day cadence), and never had their one follow-up.
 * The claim flips `followUpQueued` on so no other sweep can claim it; a
 * failed send un-flips it (with a claim timestamp) and the next sweep —
 * after a 2-hour retry window — tries again. Success stamps
 * `followUpSentAt` forever: exactly ONE follow-up per lead, ever.
 */
export const _claimFollowupDue = internalMutation({
  args: { limit: v.number() },
  handler: async (ctx, args) => {
    const candidates = await ctx.db
      .query("likeLeads")
      .withIndex("by_status", (q) => q.eq("status", "dmed"))
      .collect();
    const now = Date.now();
    const due = candidates
      .filter(
        (lead) =>
          !lead.followUpSentAt &&
          !lead.followUpQueued &&
          typeof lead.dmedAt === "number" &&
          // THE ONE-PER-DAY CADENCE: silence for a full day before the ONE
          // follow-up. A lead the liker replied to has left "dmed" already.
          now - lead.dmedAt >= FOLLOWUP_AFTER_HOURS * 60 * 60 * 1000 &&
          !lead.whatsappRefused &&
          // A claim older than 2h was a failed attempt — it may be retried.
          (!lead.followUpClaimedAt || now - lead.followUpClaimedAt > 2 * 60 * 60 * 1000),
      )
      .sort((a, b) => (a.dmedAt ?? 0) - (b.dmedAt ?? 0))
      .slice(0, args.limit);
    for (const lead of due) {
      await ctx.db.patch(lead._id, { followUpQueued: true, updatedAt: now });
    }
    return due.map((d) => ({ _id: d._id, userId: d.userId }));
  },
});

export const _getLeadWithPost = internalQuery({
  args: { leadId: v.id("likeLeads") },
  handler: async (ctx, args) => {
    const lead = await ctx.db.get(args.leadId);
    if (!lead) return null;
    const post = lead.postId ? await ctx.db.get(lead.postId) : null;
    const product = post?.productId ? await ctx.db.get(post.productId) : null;
    const user = await ctx.db.get(lead.userId);
    return { lead, post, productName: product?.name ?? null, user };
  },
});

export const _patchLead = internalMutation({
  args: { leadId: v.id("likeLeads"), patch: v.any() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.leadId, { ...args.patch, updatedAt: Date.now() });
    return { ok: true };
  },
});

export const _getTransport = internalQuery({
  // Like-engine DMs ride the platform the LIKE happened on. Facebook may
  // send through the native page token OR Zernio; Instagram and TikTok
  // rides ONLY the Zernio inbox lane (no native DM path exists).
  args: { userId: v.id("users"), platform: v.optional(v.union(v.literal("facebook"), v.literal("instagram"), v.literal("tiktok"))) },
  handler: async (ctx, args) => {
    const platform = args.platform ?? "facebook";
    // Instagram / TikTok: Zernio inbox is the only honest lane.
    if (platform === "instagram" || platform === "tiktok") {
      const zAll = await ctx.db
        .query("zernioAccounts")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .collect();
      const z = zAll.find((a) => a.isActive && a.platform === platform);
      if (z) {
        return {
          via: "zernio" as const,
          pageAccessToken: null,
          zernioConnectionId: z.connectionId,
          zernioAccountId: z.zernioAccountId,
        };
      }
      return null;
    }
    // Facebook: native page token first (Messenger Send API).
    const accounts = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_user_platform", (q) => q.eq("userId", args.userId).eq("platform", "facebook"))
      .collect();
    const native = accounts.find((a) => a.isActive && a.pageAccessToken);
    if (native) {
      return {
        via: "native" as const,
        pageAccessToken: native.pageAccessToken!,
        zernioConnectionId: null as string | null,
      };
    }
    // 2) Zernio DM (inbox API is profile-wide — the follow-up lane's transport).
    const zAccounts = await ctx.db
      .query("zernioAccounts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const fbZ = zAccounts.find((a) => a.isActive && a.platform === "facebook");
    if (fbZ) {
      return {
        via: "zernio" as const,
        pageAccessToken: null,
        zernioConnectionId: fbZ.connectionId,
        // Zernio account id — REQUIRED on every outbound inbox write.
        zernioAccountId: fbZ.zernioAccountId,
      };
    }
    return null;
  },
});

export const _findLeadByLiker = internalQuery({
  args: { userId: v.id("users"), likerId: v.string() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("likeLeads")
      .withIndex("by_liker", (q) => q.eq("userId", args.userId).eq("likerId", args.likerId))
      .collect();
    // A refusal wins over everything: one declined row silences the liker on
    // every product (the reply brain must see it, never a sibling lead).
    const declined = rows.find((row) => row.status === "declined");
    if (declined) return declined;
    // MULTI-PRODUCT LEADS (a liker can now like several products): a reply
    // belongs to the product they were LAST contacted about — not to whichever
    // row was touched most recently by a retry or requeue. Prefer the latest
    // real contact (intro or follow-up); fall back to the newest row when
    // nothing has gone out yet.
    const lastContact = (row: (typeof rows)[number]) =>
      Math.max(row.dmedAt ?? 0, row.followUpSentAt ?? 0);
    const contacted = rows.filter((row) => lastContact(row) > 0);
    const pool = contacted.length > 0 ? contacted : rows;
    return (
      pool.sort(
        (a, b) =>
          lastContact(b) - lastContact(a) || b.updatedAt - a.updatedAt,
      )[0] ?? null
    );
  },
});

export const _appendLikerMessage = internalMutation({
  args: {
    leadId: v.id("likeLeads"),
    message: v.string(),
    senderName: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const lead = await ctx.db.get(args.leadId);
    if (!lead) return { ok: false as const };
    const messages = [
      ...((lead.messages ?? []) as { role: "liker" | "ai"; message: string; timestamp: number }[]),
      { role: "liker" as const, message: args.message.slice(0, 500), timestamp: Date.now() },
    ].slice(-60);
    const patch: Record<string, unknown> = { messages, updatedAt: Date.now() };
    if (lead.status === "dmed") patch.status = "replied";
    if (args.senderName && !lead.likerName) patch.likerName = args.senderName;
    await ctx.db.patch(args.leadId, patch);
    return { ok: true as const };
  },
});

export const _appendAiMessage = internalMutation({
  args: { leadId: v.id("likeLeads"), message: v.string() },
  handler: async (ctx, args) => {
    const lead = await ctx.db.get(args.leadId);
    if (!lead) return { ok: false as const };
    const messages = [
      ...((lead.messages ?? []) as { role: "liker" | "ai"; message: string; timestamp: number }[]),
      { role: "ai" as const, message: args.message.slice(0, 500), timestamp: Date.now() },
    ].slice(-60);
    await ctx.db.patch(args.leadId, { messages, updatedAt: Date.now() });
    return { ok: true as const };
  },
});

export const _listFlagged = internalQuery({
  args: { limit: v.number() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("likeLeads")
      .withIndex("by_escalation", (q) => q.eq("escalation", "needs_confirmation"))
      .collect();
    return rows
      // "converted" leads (phone captured) are included until their page
      // lands — the cron re-fires them with reason "phone".
      .filter((l) => l.status === "flagged" || l.status === "replied" || l.status === "converted")
      .sort((a, b) => a.updatedAt - b.updatedAt)
      .slice(0, args.limit);
  },
});
