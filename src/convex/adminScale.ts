import { v } from "convex/values";
import { query } from "./_generated/server";
import { requireAdminPassword } from "./adminAuth";

/**
 * SCALE PULSE — the owner's growth pin on the admin dashboard.
 *
 * Answers the two questions the owner asked for:
 *  1. "Have I reached 50 monthly (paid) users — basic or premium?"
 *  2. "Have I reached 100 users?"
 *
 * A "monthly user" = an ACTIVE PAID account: a live subscription
 * (subscriptionExpiresAt in the future) or an owner-granted Premium account.
 *
 * A FREE TRIAL IS NOT A PAID USER (owner's rule): trials are limitless — every
 * new signup gets its own 7 days — so they would drown the milestone bar. They
 * are reported separately, as the pipeline they are: when the 7 days end the
 * account becomes Free until the distributor CHOOSES Basic or Premium.
 *
 * Free users never count as monthly users — they don't carry the WhatsApp
 * bridge cost.
 *
 * WHY 50 / 100: each $7 Baileys bridge comfortably carries ~100 paid
 * distributors (~6 messages/day each under the anti-ban cap). At 50 paid
 * users the owner is at 50% of bridge #1's capacity (plan bridge #2);
 * at 100 it's time to add it.
 */
/**
 * WHICH COLUMN DOES THIS ACCOUNT BELONG IN? — pure, so the panel's numbers are
 * unit-tested without an admin password.
 *
 * Order is the owner's ladder: a paying plan wins, then a live trial, then an
 * owner-granted Premium, then a grant the free-Premium switch parked, then
 * free. Trials and free accounts are NEVER mixed into one number — that mix is
 * exactly what made "78 / 14" unreadable.
 */
export type PulseBucket =
  | "basic"
  | "premium"
  | "inner_circle"
  | "trial"
  | "paused"
  | "free";

export function pulseBucket(
  u: {
    subscriptionPlan?: string;
    subscriptionExpiresAt?: number;
    trialStartedAt?: number;
    trialEndedAt?: number;
    innerCircle?: { active?: boolean; suspendedByOwner?: boolean } | null;
  },
  now = Date.now(),
): PulseBucket {
  const TRIAL_MS = 7 * 24 * 60 * 60 * 1000;
  const hasSub = !!u.subscriptionExpiresAt && now < u.subscriptionExpiresAt;
  const hasTrial =
    !!u.trialStartedAt && !u.trialEndedAt && now < u.trialStartedAt + TRIAL_MS;
  const hasIC = u.innerCircle?.active === true;

  if (hasSub) {
    if (u.subscriptionPlan === "premium") return "premium";
    if (u.subscriptionPlan === "basic") return "basic";
    return "inner_circle"; // paid but untagged plan — still counts
  }
  if (hasTrial) return "trial";
  if (hasIC) return "inner_circle";
  // Parked by the free-Premium switch: invited, access paused on purpose.
  if (u.innerCircle?.suspendedByOwner === true) return "paused";
  return "free";
}

export const getScalePulse = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const now = Date.now();

    // SCALE-SAFE plan accounting: paginate the users table in bounded pages
    // instead of one unbounded collect (a full-table collect throws Convex
    // "Server Error" at scale and bricks the admin Overview tab). Convex caps
    // a single query execution at 32,000 documents scanned, so the walk is
    // capped just under that — the counts stay exact up to ~30k users and
    // the scanCapped flag tells the panel when the ceiling is near.
    const PAGE_SIZE = 2000;
    const MAX_PAGES = 15; // hard ceiling: 30k users (Convex 32k scanned cap)
    let cursor: string | null = null;
    let basic = 0;
    let premium = 0;
    let innerCircleOnly = 0;
    let trials = 0;
    let free = 0;
    // Grants parked because the owner switched free Premium OFF. They are not
    // "free users" (the owner invited them and may switch the grant back on),
    // so they get their own bucket instead of inflating the free count.
    let pausedGrants = 0;
    let total = 0;
    let done = false;

    for (let page = 0; page < MAX_PAGES; page++) {
      const result = await ctx.db.query("users").paginate({
        cursor,
        numItems: PAGE_SIZE,
      });
      for (const u of result.page) {
        total += 1;
        const bucket = pulseBucket(u, now);
        if (bucket === "basic") basic += 1;
        else if (bucket === "premium") premium += 1;
        else if (bucket === "inner_circle") innerCircleOnly += 1;
        else if (bucket === "trial") trials += 1;
        else if (bucket === "paused") pausedGrants += 1;
        else free += 1;
      }
      if (result.isDone) {
        done = true;
        break;
      }
      cursor = result.continueCursor;
    }
    // Capped only when the page budget ran out BEFORE the table ended. The
    // old `cursor !== null` check mis-flagged every table larger than one
    // page — the cursor stays set after the final page too.
    const capped = !done;

    const paid = basic + premium + innerCircleOnly;

    // Milestones: 50 = "approaching bridge capacity", 100 = "add bridge #2".
    const BRIDGE_CAPACITY = 100;
    const milestones = [50, 100].map((target) => ({
      target,
      reached: paid >= target,
      progressPct: Math.min(100, Math.round((paid / target) * 100)),
      remaining: Math.max(0, target - paid),
    }));

    const nextMilestone = milestones.find((m) => !m.reached) ?? null;
    // Projected bridge saturation: how full is the current bridge fleet.
    const bridgesInUse = Math.max(1, Math.ceil(paid / BRIDGE_CAPACITY));
    const bridgeLoadPct = Math.min(
      100,
      Math.round((paid / (bridgesInUse * BRIDGE_CAPACITY)) * 100),
    );

    return {
      paid,
      total,
      free,
      trials,
      pausedGrants,
      // One line the panel can print verbatim — the answer to "why do I see a
      // free number and a trial number?": unlimited trials, and a trial that
      // ends is a customer deciding, not a free user appearing.
      trialRule:
        "Trials are unlimited: every new account gets its own 7 days. When a trial ends the account becomes Free until that distributor chooses Basic or Premium — so trials and free accounts are counted separately from paid users.",
      userScanCapped: capped,
      breakdown: { basic, premium, innerCircleOnly },
      milestones,
      nextMilestone,
      bridgesInUse,
      bridgeLoadPct,
      recommendation:
        paid >= 100
          ? "add_bridge" as const
          : paid >= 50
            ? "plan_bridge" as const
            : ("healthy" as const),
    };
  },
});

/**
 * WHO JUST JOINED — the owner's "I hope you can see the new signups" panel.
 *
 * The Distributors tab used to show only lifetime totals, so a fresh signup
 * was invisible until they published something. This lists the newest
 * accounts with the ONE fact the owner needs at a glance: where in the
 * signup → products → social → trial → posting chain that person stopped.
 * A signup that stalls is a support message waiting to happen, and a trial
 * that is running with no products/social is a data problem worth seeing.
 */
export type SignupStage =
  | "guest"
  | "subscribed"
  | "trial"
  | "verify-email"
  | "profile"
  | "choose-products"
  | "connect-social"
  | "needs-trial";

/**
 * The journey label, pure so it can be tested without an admin password.
 * Order matters: identity first, then money, then the onboarding steps in
 * the order the newcomer actually walks them (email → profile → products →
 * social). Anything that reaches the end without a trial is a bug state, not
 * a funnel state, and is named accordingly.
 */
export function resolveSignupStage(input: {
  isAnonymous?: boolean;
  subscribed: boolean;
  trialActive: boolean;
  emailVerified: boolean;
  hasProfile: boolean;
  productCount: number;
  platformCount: number;
}): SignupStage {
  if (input.isAnonymous) return "guest";
  if (input.subscribed) return "subscribed";
  // A trial is only legal AFTER onboarding, so an incomplete account with
  // trialStartedAt is a data anomaly — the missing step is the useful news,
  // so the steps are checked before the trial label.
  if (!input.emailVerified) return "verify-email";
  if (!input.hasProfile) return "profile";
  if (input.productCount === 0) return "choose-products";
  if (input.platformCount === 0) return "connect-social";
  if (input.trialActive) return "trial";
  return "needs-trial";
}

export const getRecentSignups = query({
  args: { adminPassword: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const limit = Math.min(Math.max(Math.trunc(args.limit ?? 25), 1), 50);
    const TRIAL_MS = 7 * 24 * 60 * 60 * 1000;
    const now = Date.now();

    // Newest first — the table is ordered by _creationTime for us.
    const users = await ctx.db.query("users").order("desc").take(limit);

    return await Promise.all(
      users.map(async (u) => {
        const [profile, products, socials, posts] = await Promise.all([
          ctx.db
            .query("profiles")
            .withIndex("by_user", (q) => q.eq("userId", u._id))
            .first(),
          ctx.db
            .query("distributorProducts")
            .withIndex("by_user", (q) => q.eq("userId", u._id))
            .take(300),
          ctx.db
            .query("zernioAccounts")
            .withIndex("by_user", (q) => q.eq("userId", u._id))
            .collect(),
          ctx.db
            .query("posts")
            .withIndex("by_user", (q) => q.eq("userId", u._id))
            .take(300),
        ]);

        const platforms = Array.from(
          new Set(socials.filter((s) => s.isActive).map((s) => s.platform)),
        );
        const trialActive =
          !!u.trialStartedAt &&
          !u.trialEndedAt &&
          now < u.trialStartedAt + TRIAL_MS;
        const hasProfile = !!profile || !!u.username;

        // "needs-trial" is the only state that should not exist — onboarding
        // done but the trial never began — so it is surfaced, not hidden.
        const stage = resolveSignupStage({
          isAnonymous: u.isAnonymous,
          subscribed: !!u.subscriptionExpiresAt && now < u.subscriptionExpiresAt,
          trialActive,
          emailVerified: !!u.emailVerificationTime,
          hasProfile,
          productCount: products.length,
          platformCount: platforms.length,
        });

        return {
          userId: u._id,
          name: u.name ?? profile?.displayName ?? null,
          email: u.email ?? null,
          username: u.username ?? null,
          whatsappNumber: u.whatsappNumber ?? null,
          joinedAt: u._creationTime,
          stage,
          emailVerified: !!u.emailVerificationTime,
          hasProfile,
          productCount: products.length,
          platforms,
          trialStartedAt: u.trialStartedAt ?? null,
          trialDaysLeft: trialActive
            ? Math.max(
                0,
                Math.ceil((u.trialStartedAt! + TRIAL_MS - now) / (24 * 60 * 60 * 1000)),
              )
            : 0,
          publishedPosts: posts.filter((p) => p.status === "published").length,
          scheduledPosts: posts.filter((p) => p.status === "scheduled").length,
        };
      }),
    );
  },
});
