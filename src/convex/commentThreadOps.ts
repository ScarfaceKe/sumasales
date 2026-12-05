import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

/**
 * Comment-conversation reply tracking ops.
 *
 * Lives in its own file because the commentConversation engine needs small
 * thread patches that don't belong to any single platform lane. Every
 * mutation here is internal — called from the comment pipeline only.
 */

/** Bump the public-reply counter after a successful AI public reply. */
export const _recordAiReply = internalMutation({
  args: {
    threadId: v.id("igInterestThreads"),
    // ASK-ONCE RULE (owner's mandate): stamp the moment the location ask
    // goes out in a public reply — later replies then never ask again.
    locationAsked: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const t = await ctx.db.get(args.threadId);
    if (!t) return { ok: false as const };
    await ctx.db.patch(args.threadId, {
      aiReplyCount: (t.aiReplyCount ?? 0) + 1,
      lastAiReplyAt: Date.now(),
      updatedAt: Date.now(),
      ...(args.locationAsked && !t.locationAskedAt ? { locationAskedAt: Date.now() } : {}),
    });
    return { ok: true as const };
  },
});

/**
 * OWNER'S RELEVANCE RULE: a silenced (off-topic) comment is still the
 * customer's message — store it so a later relevant follow-up keeps context,
 * without counting an AI reply or inflating any score.
 */
export const _recordCustomerMessage = internalMutation({
  args: {
    threadId: v.id("igInterestThreads"),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    const t = await ctx.db.get(args.threadId);
    if (!t) return { ok: false as const };
    const messages = [
      ...((t.messages ?? []) as { role: "customer" | "ai"; message: string; timestamp: number }[]),
      { role: "customer" as const, message: args.message, timestamp: Date.now() },
    ].slice(-50); // bounded history
    await ctx.db.patch(args.threadId, { messages, updatedAt: Date.now() });
    return { ok: true as const };
  },
});

/**
 * Re-point a thread at a different product (CROSS-PRODUCT RULE): a commenter
 * who arrived on product X's post but revealed they want product Y keeps one
 * thread whose product is now Y — later DMs, follow-ups and digest rows all
 * name the RIGHT product.
 */
export const _patchProduct = internalMutation({
  args: { threadId: v.id("igInterestThreads"), productName: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.threadId, { productName: args.productName, updatedAt: Date.now() });
    return { ok: true as const };
  },
});

/** Patch thread location (captured from a comment or a DM). */
export const _setThreadLocation = internalMutation({
  args: { threadId: v.id("igInterestThreads"), location: v.string() },
  handler: async (ctx, args) => {
    const t = await ctx.db.get(args.threadId);
    if (!t) return { ok: false as const };
    await ctx.db.patch(args.threadId, { location: args.location, updatedAt: Date.now() });
    return { ok: true as const };
  },
});

/**
 * Record a completed DM handoff: bumps the DM counter and timestamps so the
 * anti-spam cooldown and duplicate-handoff guards both see it.
 */
export const _markDmHandoff = internalMutation({
  args: {
    threadId: v.id("igInterestThreads"),
    // ASK-ONCE RULE: stamp when the handoff DM carries the (only) phone ask.
    phoneAsked: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const t = await ctx.db.get(args.threadId);
    if (!t) return { ok: false as const };
    await ctx.db.patch(args.threadId, {
      dmSentCount: (t.dmSentCount ?? 0) + 1,
      lastDmAt: Date.now(),
      lastContactAt: Date.now(),
      updatedAt: Date.now(),
      ...(args.phoneAsked && !t.phoneAskedAt ? { phoneAskedAt: Date.now() } : {}),
    });
    return { ok: true as const };
  },
});
