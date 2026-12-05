/* eslint-disable @typescript-eslint/no-unused-vars */
import { v } from "convex/values";
import { mutation, query, internalMutation, internalQuery } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

// ---------------------------------------------------------------------------
// Queries used by the Facebook actions (kept separate to avoid circular refs)
// ---------------------------------------------------------------------------

/**
 * Find a post by its Facebook post ID.
 * SCALE: indexed lookup (by_facebook_post) — this runs once per inbound
 * webhook comment, so it must never full-scan the posts table.
 */
export const findByFacebookPostId = query({
  args: { facebookPostId: v.string() },
  handler: async (ctx, args) => {
    const hit = await ctx.db
      .query("posts")
      .withIndex("by_facebook_post", (q) => q.eq("facebookPostId", args.facebookPostId))
      .first();
    return hit ?? null;
  },
});

// ---------------------------------------------------------------------------
// Pending-reply store & processing mutations
// ---------------------------------------------------------------------------

/** Store a comment event received from the Facebook webhook. */
export const storePendingReply = internalMutation({
  args: {
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    pageId: v.string(),
    fbPostId: v.string(),
    commentId: v.string(),
    commenterName: v.string(),
    commenterId: v.string(),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    // WEBHOOK RETRY DEDUP (P0-1): Facebook re-delivers the same comment
    // event (verification retries, reconnects, restarts). The comment id is
    // unique per comment, so an existing row — processed or not — means this
    // event already sits in (or went through) the queue. Inserting again
    // would answer the same comment twice.
    if (args.commentId) {
      const existing = await ctx.db
        .query("pendingReplies")
        .withIndex("by_comment", (q) => q.eq("commentId", args.commentId))
        .first();
      if (existing) return existing._id;
    }
    return await ctx.db.insert("pendingReplies", {
      ...args,
      processed: false,
      createdAt: Date.now(),
    });
  },
});

/**
 * Push a reply back into the future after a Graph API rate limit (429 / 613
 * "too many calls"). The row stays UNPROCESSED — it is simply invisible to
 * `by_processed` until `until`, so the sweep honours the Retry-After window
 * instead of burning retries against a throttled page.
 */
export const deferReply = internalMutation({
  args: {
    replyId: v.id("pendingReplies"),
    until: v.number(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.replyId, {
      createdAt: Math.max(args.until, Date.now()),
      error: args.reason ?? "rate_limited — deferred",
    });
    return { ok: true as const };
  },
});

/**
 * COMPULSORY REPLY RETRY — keep a comment queued through a TEMPORARY blocker.
 *
 * The page-token branch used to mark the row processed on the first miss, so a
 * token that expired overnight threw away every comment until the distributor
 * happened to reconnect. Now the row is pushed back by `delayMs` and retried;
 * after `maxAttempts` it is closed WITH the reason on it, so the give-up is
 * visible in the queue instead of looking like an answered comment.
 */
export const retryReply = internalMutation({
  args: {
    replyId: v.id("pendingReplies"),
    delayMs: v.number(),
    reason: v.string(),
    maxAttempts: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.replyId);
    if (!row) return { ok: false as const, exhausted: true, attempts: 0 };
    const attempts = (row.attempts ?? 0) + 1;
    const max = args.maxAttempts ?? 12;
    if (attempts >= max) {
      await ctx.db.patch(row._id, {
        attempts,
        processed: true,
        processedAt: Date.now(),
        error: `${args.reason} — gave up after ${attempts} retries`,
      });
      return { ok: false as const, exhausted: true, attempts };
    }
    await ctx.db.patch(row._id, {
      attempts,
      createdAt: Math.max(Date.now() + args.delayMs, Date.now()),
      error: `${args.reason} (retry ${attempts}/${max})`,
    });
    return { ok: true as const, exhausted: false, attempts };
  },
});

/** Fetch unprocessed pending replies (oldest first, batch of 10). */
export const getUnprocessedReplies = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("pendingReplies")
      .withIndex("by_processed", (q) =>
        q.eq("processed", false).lt("createdAt", Date.now()),
      )
      .order("asc")
      .take(10);
  },
});

/** Mark a pending reply as processed. */
export const markReplyProcessed = internalMutation({
  args: {
    replyId: v.id("pendingReplies"),
    error: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.replyId, {
      processed: true,
      processedAt: Date.now(),
      error: args.error,
    });
  },
});

/** Create or update a lead from a Facebook comment. */
/**
 * ROW-LEVEL SECURITY: internal-only. Upserts a lead for a userId derived
 * from the post owner inside the webhook/cron pipeline — never
 * browser-callable.
 */
export const upsertLeadFromComment = internalMutation({
  args: {
    userId: v.id("users"),
    postId: v.optional(v.id("posts")),
    name: v.string(),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    message: v.string(),
    aiReply: v.string(),
    intentLevel: v.union(
      v.literal("none"),
      v.literal("curious"),
      v.literal("interested"),
      v.literal("ready"),
      v.literal("converted"),
    ),
    detectedNeeds: v.array(v.string()),
    // AI-recommended product (cross-product aware) + captured location —
    // the 3-hour digest reads these so leads carry the RIGHT product.
    interestedProducts: v.optional(v.array(v.string())),
    location: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    // Extract screening details (phone, name, location) from the comment
    const screening = extractScreeningDetails(args.message);

    // Check if a lead already exists for this commenter
    const existingLeads = await ctx.db
      .query("leads")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    const existingLead = existingLeads.find(
      (l) => l.name === args.name && l.platform === args.platform,
    );

    if (existingLead) {
      const history = existingLead.conversationHistory || [];
      history.push(
        { role: "customer", message: args.message, timestamp: now },
        { role: "ai", message: args.aiReply, timestamp: now },
      );
      const trimmed = history.slice(-20);

      const intentOrder = ["none", "curious", "interested", "ready", "converted"];
      const currentIdx = intentOrder.indexOf(existingLead.intentLevel || "none");
      const newIdx = intentOrder.indexOf(args.intentLevel);
      const newIntent = newIdx > currentIdx ? args.intentLevel : existingLead.intentLevel;

      const existingNeeds = existingLead.detectedNeeds || [];
      const mergedNeeds = [...new Set([...existingNeeds, ...args.detectedNeeds])];

      // Update with extracted screening details
      const patchData: Record<string, any> = {
        conversationHistory: trimmed,
        intentLevel: newIntent,
        detectedNeeds: mergedNeeds,
        updatedAt: now,
      };
      if (screening.needsScreening) patchData.needsScreening = true;
      if (screening.phone) patchData.phone = screening.phone;
      if (screening.location) patchData.location = screening.location;
      // CROSS-PRODUCT: a later comment naming another product replaces the
      // stale one — the digest always names the product they want NOW.
      if (args.interestedProducts && args.interestedProducts.length > 0) {
        patchData.interestedProducts = args.interestedProducts;
      }
      if (args.location) patchData.location = args.location;

      await ctx.db.patch(existingLead._id, patchData);

      return { leadId: existingLead._id, action: "updated" };
    }

    let status: "new" | "contacted" | "interested" | "converted" = "new";
    if (args.intentLevel === "ready") status = "interested";
    else if (args.intentLevel === "interested") status = "contacted";

    const leadId = await ctx.db.insert("leads", {
      userId: args.userId,
      postId: args.postId,
      name: screening.name || args.name,
      platform: args.platform,
      message: args.message,
      // The AI-recommended product (cross-product aware) wins; detected
      // health needs are the fallback so the digest always has something.
      interestedProducts:
        args.interestedProducts && args.interestedProducts.length > 0
          ? args.interestedProducts
          : args.detectedNeeds,
      status,
      whatsappRedirected: false,
      createdAt: now,
      updatedAt: now,
      intentLevel: args.intentLevel,
      detectedNeeds: args.detectedNeeds,
      conversationHistory: [
        { role: "customer", message: args.message, timestamp: now },
        { role: "ai", message: args.aiReply, timestamp: now },
      ],
      ...(screening.needsScreening ? { needsScreening: true } : {}),
      ...(screening.phone ? { phone: screening.phone } : {}),
      ...(screening.location ? { location: screening.location } : {}),
      ...(args.location ? { location: args.location } : {}),
    });

    return { leadId, action: "created" };
  },
});

// ---------------------------------------------------------------------------
// Helper: extract phone, name, location from a screening-intent comment
// ---------------------------------------------------------------------------
function extractScreeningDetails(message: string): {
  phone: string | undefined;
  name: string | undefined;
  location: string | undefined;
  needsScreening: boolean;
} {
  const lower = message.toLowerCase();

  // Phone detection (international or local formats)
  const phoneMatch = message.match(/\+?\d{10,15}/);
  const phone = phoneMatch ? phoneMatch[0] : undefined;

  // Name detection — common patterns
  const namePatterns = [
    /(?:my name is|i'm|im|name[=:\s]+)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/i,
    /(?:i am|am)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,2})/,
  ];
  let name: string | undefined;
  for (const pattern of namePatterns) {
    const match = message.match(pattern);
    if (match) { name = match[1]; break; }
  }

  // Location detection — common patterns
  const locationPatterns = [
    /(?:from|i live in|location[=:\s]+|city[=:\s]+|area[=:\s]+|region[=:\s]+|address[=:\s]+)\s+([A-Za-z\s,.-]{2,40})/i,
    /(?:i'm in|im in)\s+([A-Za-z\s,.-]{2,40})/i,
  ];
  let location: string | undefined;
  for (const pattern of locationPatterns) {
    const match = message.match(pattern);
    if (match) { location = match[1].trim(); break; }
  }

  // Check if this is a screening/visit intent
  const screeningKeywords = [
    "visit", "checkup", "check up", "screening", "consultation", "consult",
    "book", "appointment", "come", "yes i want", "yes please", "sign me up",
    "interested", "i want to visit", "full body", "body check", "i want to come",
    "bring me", "please help", "i agree", "yes", "ndio", "sawa",
    "i will come", "nataka kuja", "nitakuja",
  ];
  const needsScreening = screeningKeywords.some((kw) => lower.includes(kw));

  return { phone, name, location, needsScreening };
}
