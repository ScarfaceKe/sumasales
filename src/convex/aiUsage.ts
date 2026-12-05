import { query, mutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { premiumGrant } from "./miniAi";

/**
 * Get today's AI message count for the current user.
 */
export const getTodayUsage = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { count: 0, limit: 0, plan: "free" };

    const user = await ctx.db.get(userId);
    if (!user) return { count: 0, limit: 0, plan: "free" };

    const plan = user.subscriptionPlan || "free";
    // Owner-granted premium access (admin panel, by email) and the owner's
    // own comped accounts ride premium per the owner's rule — one predicate.
    const effectivePlan = premiumGrant(user) ? "premium" : plan;
    if (effectivePlan === "free") return { count: 0, limit: 0, plan: effectivePlan };

    const today = new Date().toISOString().split("T")[0];
    const usage = await ctx.db
      .query("aiMessageUsage")
      .withIndex("by_user_date", (q) =>
        q.eq("userId", userId).eq("date", today)
      )
      .first();

    const count = usage?.messageCount || 0;
    const limit = effectivePlan === "premium" ? Infinity : 100;

    return { count, limit, plan: effectivePlan };
  },
});

/**
 * Increment today's message count. Called after a successful AI response.
 */
export const incrementUsage = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return;

    const today = new Date().toISOString().split("T")[0];
    const existing = await ctx.db
      .query("aiMessageUsage")
      .withIndex("by_user_date", (q) =>
        q.eq("userId", userId).eq("date", today)
      )
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        messageCount: existing.messageCount + 1,
      });
    } else {
      await ctx.db.insert("aiMessageUsage", {
        userId,
        date: today,
        messageCount: 1,
      });
    }
  },
});
