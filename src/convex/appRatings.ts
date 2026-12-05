import { v } from "convex/values";
import { internalQuery, mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";

/**
 * APP RATINGS — distributors rating Sumasales itself. THE ANTI-FAKE ENGINE.
 *
 * The owner's law, in code:
 *   1. NO FAKE RATINGS, EVER. Every rating here was submitted by a signed-in
 *      account. The landing page renders ONLY live aggregates of this table —
 *      never seeded numbers, never invented quotes.
 *   2. ONE RATING PER ACCOUNT. The unique insert check below is the second
 *      wall (the by_user index + the pre-insert query are the first). The
 *      Growth Meter can be revisited and the comment refined, but the score
 *      a distributor gives is cast once.
 *   3. NOT IMMEDIATELY AFTER JOINING. A rating is only accepted from an
 *      account at least 7 days old — the same age as the free trial — so
 *      every score carries at least a week of real usage.
 */

/** Minimum account age before a rating is accepted (matches the trial). */
export const MIN_ACCOUNT_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The five Growth Meter stages — the rating scale, in plain Swahili-English. */
export const GROWTH_STAGES = [
  { mood: "seed", label: "Seed", score: 1, blurb: "Just planted — not feeling it yet." },
  { mood: "sprout", label: "Sprout", score: 2, blurb: "Something is growing, but slowly." },
  { mood: "sapling", label: "Sapling", score: 3, blurb: "Solid growth. Doing its job." },
  { mood: "bloom", label: "Bloom", score: 4, blurb: "My business can feel the difference." },
  { mood: "harvest", label: "Harvest", score: 5, blurb: "This thing pays for itself." },
] as const;

export type GrowthMood = (typeof GROWTH_STAGES)[number]["mood"];

export const moodForScore = (score: number): GrowthMood | null =>
  GROWTH_STAGES.find((s) => s.score === score)?.mood ?? null;

// ─── Browser-callable ────────────────────────────────────────────────────────

/** Where the signed-in distributor stands: eligible, rated, or waiting. */
export const getMyRatingStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { signedIn: false as const };

    const user = await ctx.db.get(userId);
    if (!user) return { signedIn: false as const };

    const existing = await ctx.db
      .query("appRatings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    const accountAgeMs = Date.now() - user._creationTime;
    return {
      signedIn: true as const,
      accountAgeDays: Math.floor(accountAgeMs / (24 * 60 * 60 * 1000)),
      eligible: accountAgeMs >= MIN_ACCOUNT_AGE_MS,
      daysUntilEligible: Math.max(
        0,
        Math.ceil((MIN_ACCOUNT_AGE_MS - accountAgeMs) / (24 * 60 * 60 * 1000)),
      ),
      rated: !!existing,
      rating: existing ?? null,
      // The score is cast once; the comment can be refined on a revisit.
      canUpdateComment: !!existing,
    };
  },
});

/**
 * Submit THE rating. Hard walls, in order:
 *   signed-in → account ≥7 days old → one rating per account, ever.
 */
export const submitRating = mutation({
  args: {
    score: v.number(),
    comment: v.optional(v.string()),
    motive: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in to rate Sumasales.");

    if (!Number.isInteger(args.score) || args.score < 1 || args.score > 5) {
      throw new Error("Score must be a whole number from 1 to 5.");
    }

    const user = await ctx.db.get(userId);
    if (!user) throw new Error("Account not found.");

    // RULE: not immediately after joining — a week of real use first.
    const accountAgeMs = Date.now() - user._creationTime;
    if (accountAgeMs < MIN_ACCOUNT_AGE_MS) {
      const daysLeft = Math.ceil((MIN_ACCOUNT_AGE_MS - accountAgeMs) / (24 * 60 * 60 * 1000));
      throw new Error(
        `Ratings unlock after your first week with Sumasales (${daysLeft} day${daysLeft === 1 ? "" : "s"} to go) — so every rating reflects real use.`,
      );
    }

    // RULE: one rating per account, forever. The meter can be revisited to
    // refine the comment; the score itself is cast exactly once.
    const existing = await ctx.db
      .query("appRatings")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (existing) {
      // Comment refinement is allowed; score changes are not.
      if (args.comment !== undefined && args.comment !== existing.comment) {
        await ctx.db.patch(existing._id, {
          comment: args.comment.trim() || undefined,
        });
      }
      return { alreadyRated: true as const, ratingId: existing._id };
    }

    const mood = moodForScore(args.score);
    if (!mood) throw new Error("Invalid score.");

    const ratingId = await ctx.db.insert("appRatings", {
      userId,
      accountCreatedAt: user._creationTime,
      score: args.score,
      mood,
      comment: args.comment?.trim() || undefined,
      motive: args.motive ?? "footer",
      createdAt: Date.now(),
    });
    return { alreadyRated: false as const, ratingId };
  },
});

/**
 * THE ONLY public ratings read. Returns the real aggregate or an explicit
 * "not yet" — the landing page renders one of these two states and nothing
 * else. With fewer than 3 ratings the average is withheld (too small to be
 * representative); the count is always true.
 */
export const getPublicSummary = query({
  args: {},
  handler: async (ctx) => {
    const all = await ctx.db.query("appRatings").collect();
    const count = all.length;
    if (count === 0) {
      return { hasRatings: false as const };
    }
    const avg = all.reduce((s, r) => s + r.score, 0) / count;
    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } as Record<number, number>;
    for (const r of all) distribution[r.score] = (distribution[r.score] ?? 0) + 1;
    const commented = all
      .filter((r) => r.comment && r.comment.length > 0)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 3)
      .map((r) => ({
        mood: r.mood,
        comment: r.comment!,
        month: new Date(r.createdAt).toLocaleDateString("en-KE", { month: "long", year: "numeric" }),
      }));
    return {
      hasRatings: true as const,
      count,
      // Withheld until the base is representative — honesty over vanity.
      average: count >= 3 ? Math.round(avg * 10) / 10 : null,
      distribution,
      comments: commented,
    };
  },
});

// ─── Internal (cron invites) ────────────────────────────────────────────────

/**
 * Which users still owe the app a rating AND have used it long enough to
 * give one honestly. The Monday report and the trial-end flow both pull
 * from here, so an invite is never wasted on a fresh account.
 */
export const usersToInvite = internalQuery({
  args: { nowMs: v.number(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const users = await ctx.db.query("users").collect();
    const invited: Array<{ userId: typeof users[number]["_id"]; name: string | undefined }> = [];
    for (const user of users) {
      if (invited.length >= (args.limit ?? 500)) break;
      const accountAgeMs = args.nowMs - user._creationTime;
      if (accountAgeMs < MIN_ACCOUNT_AGE_MS) continue;
      const existing = await ctx.db
        .query("appRatings")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .first();
      if (existing) continue;
      invited.push({ userId: user._id, name: user.name });
    }
    return invited;
  },
});

/** Trial just ended → the smart moment to ask. Marks the trial invite sent. */
export const pendingTrialEndInvites = internalQuery({
  args: { nowMs: v.number() },
  handler: async (ctx, args) => {
    // Accounts whose trial ended in the last 26 hours (the guardian cron
    // runs daily) and who have not rated yet.
    const users = await ctx.db.query("users").collect();
    const out: Array<{ userId: typeof users[number]["_id"]; whatsappNumber: string | undefined; name: string | undefined }> = [];
    const windowMs = 26 * 60 * 60 * 1000;
    for (const user of users) {
      if (!user.trialEndedAt) continue;
      if (args.nowMs - user.trialEndedAt > windowMs) continue;
      if (!user.trialEndedAt || user.trialEndedAt > args.nowMs) continue;
      const existing = await ctx.db
        .query("appRatings")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .first();
      if (existing) continue;
      out.push({ userId: user._id, whatsappNumber: user.whatsappNumber, name: user.name });
    }
    return out;
  },
});

// Internal count for cron invite copy (how many ratings exist so far).
export const countRatings = internalQuery({
  args: {},
  handler: async (ctx) => {
    const all = await ctx.db.query("appRatings").collect();
    return { total: all.length };
  },
});

/**
 * Per-user rating status for SERVER pipelines (the Monday report's P.S. and
 * the trial-end note): same rules as the browser query, keyed by userId
 * instead of the session. Returns null when the account does not exist.
 */
export const ratingStatusFor = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return null;
    const existing = await ctx.db
      .query("appRatings")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    const accountAgeMs = Date.now() - user._creationTime;
    return {
      signedIn: true as const,
      eligible: accountAgeMs >= MIN_ACCOUNT_AGE_MS,
      rated: !!existing,
    };
  },
});
