import { v } from "convex/values";
import { query, mutation, internalQuery } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

/**
 * User profiles — additional profile information linked to the
 * authenticated user's ID.
 *
 * ROW-LEVEL SECURITY CONTRACT (enforced in every function below):
 * Every read and write resolves the caller from the server-side session
 * (getAuthUserId) and filters by that exact ID. There is no function that
 * accepts a userId argument for reading or modifying another user's row.
 */

/**
 * Get the caller's own profile. Returns null when no profile row exists
 * yet (it's created lazily on first save).
 */
export const getMyProfile = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return null; // not signed in — nothing leaked
    return await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
  },
});

/**
 * Internal read used by the AI engine ("use node" actions can't touch ctx.db
 * directly). Returns the distributor's profile so auto-posts can localize
 * hashtags to the distributor's own city/country. Accepts an explicit userId
 * ONLY internally — public callers never see this function.
 */
export const getInternal = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
  },
});

/**
 * Create or update the caller's own profile. Upsert keyed by the
 * authenticated user ID — a user can never write to someone else's row
 * because userId comes from the session, never from arguments.
 */
export const upsertMyProfile = mutation({
  args: {
    displayName: v.optional(v.string()),
    bio: v.optional(v.string()),
    phoneNumber: v.optional(v.string()),
    country: v.optional(v.string()),
    city: v.optional(v.string()),
    businessName: v.optional(v.string()),
    googleBusinessUrl: v.optional(v.string()),
    googlePlaceId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new Error("Not authenticated. Please sign in again.");
    }

    // Clean empty strings to optional fields.
    const patch = Object.fromEntries(
      Object.entries(args).filter(([, v]) => v !== undefined && v !== ""),
    ) as {
      displayName?: string;
      bio?: string;
      phoneNumber?: string;
      country?: string;
      city?: string;
      businessName?: string;
      googleBusinessUrl?: string;
      googlePlaceId?: string;
    };

    const existing = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, { ...patch, updatedAt: now });
      return existing._id;
    }
    return await ctx.db.insert("profiles", {
      userId, // ← from the session only
      ...patch,
      createdAt: now,
      updatedAt: now,
    } as {
      userId: typeof userId;
      displayName?: string;
      bio?: string;
      phoneNumber?: string;
      country?: string;
      city?: string;
      businessName?: string;
      googleBusinessUrl?: string;
      googlePlaceId?: string;
      createdAt: number;
      updatedAt: number;
    });
  },
});
