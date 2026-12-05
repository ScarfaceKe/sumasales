/**
 * MINI AI — THE PER-USER AGENT (owner's 200,000-user architecture rule).
 *
 * Every distributor gets their own "Mini AI" the moment they join. It is the
 * ONE identity through which all automation runs — digests, weekly reports,
 * follow-ups, scoring. All data access is scoped through it so the system
 * can never mix one distributor's leads, reports or plan into another's:
 *
 *   1. `getOrCreateMiniAi(ctx, userId)` — lazy, idempotent provisioning.
 *      Runs on every pipeline entry; the first call for a user creates the
 *      agent row, the rest read it. No signup hook needed (Convex Auth owns
 *      user creation), so no user can slip through unprovisioned.
 *
 *   2. `requireTier` / `assertTier` — the TIER ISOLATION GUARD. Every
 *      outbound message pipeline MUST declare the tier it serves
 *      ("free" | "basic" | "premium") and MUST pass the tier resolved from
 *      the DB. assertTier throws on mismatch — a premium-only report
 *      literally cannot be sent to a basic user (and vice versa), even if
 *      future code passes the wrong audience.
 *
 *   3. `refreshTier` — the agent's plan snapshot is refreshed from the users
 *      table on every pipeline run, so a plan upgrade takes effect
 *      immediately (no stale snapshots, no "wrong deal to the wrong person").
 *
 *   4. `logAgentAction` — an audit trail: every message the system sends is
 *      recorded with (userId, kind, tier, audience). At 200k users this is
 *      how any send is traced back to exactly one agent and one plan.
 *
 * SCALE NOTES (200k users):
 *   - One agent row per user, indexed by userId (O(1) lookups).
 *   - All per-user queries in the pipelines already run on by_user indexes;
 *     the crons iterate per-user and never cross-user.
 *   - The tier guard is a hard error, not a warning — wrong-tier sends fail
 *     loudly instead of silently delivering the wrong content.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { outboundIdempotencyKey } from "./waOutboxPolicy";

export type Tier = "free" | "basic" | "premium";

export const MINI_AI_VERSION = 1;

/**
 * COMP ACCOUNTS (owner's rule): these emails run PREMIUM with no payment
 * record, no invite code and no question asked — the owner's own accounts.
 * It is a code-level grant on purpose: it needs no DB write, survives a fresh
 * signup, and cannot be lost by a data migration or a plan-expiry cron. Add
 * an address here and that account is premium in the planner, the publish
 * gate, the Mini AI guard, the store, the TikTok quota and the dashboard the
 * moment it signs in.
 */
export const OWNER_EMAILS: readonly string[] = ["briantom1088@gmail.com"];

/** Is this the owner's own (comped) account? Case- and space-insensitive. */
export function isOwnerAccount(
  user?: { email?: string | null } | null,
): boolean {
  const email = user?.email?.trim().toLowerCase();
  return !!email && OWNER_EMAILS.includes(email);
}

/**
 * ONE plan-truth predicate for every non-payment premium grant: the two comp
 * paths that must behave identically everywhere — Inner Circle membership and
 * the owner's own accounts. Every module that used to read
 * `user.innerCircle?.active` directly calls THIS, so a comped account can
 * never be premium in the scheduler and free in the dashboard.
 */
export function premiumGrant(user?: {
  email?: string | null;
  innerCircle?: { active?: boolean } | null;
} | null): boolean {
  return !!user && (user.innerCircle?.active === true || isOwnerAccount(user));
}

/**
 * Resolve the user's CURRENT tier straight from the source of truth — the
 * users table. Comp accounts (Inner Circle members and the owner's own
 * addresses) count as premium with no payment record (owner's rule).
 */
export function resolveTier(user: {
  email?: string | null;
  subscriptionPlan?: string;
  subscriptionExpiresAt?: number;
  trialStartedAt?: number;
  trialEndedAt?: number;
  innerCircle?: { active?: boolean } | null;
}, now = Date.now()): Tier {
  const TRIAL_MS = 7 * 24 * 60 * 60 * 1000;
  if (premiumGrant(user)) return "premium";
  const isTrialActive =
    !!user.trialStartedAt && !user.trialEndedAt && now < user.trialStartedAt + TRIAL_MS;
  if (user.subscriptionPlan === "premium" && user.subscriptionExpiresAt && now < user.subscriptionExpiresAt) {
    return "premium";
  }
  if (
    (user.subscriptionPlan === "basic" && user.subscriptionExpiresAt && now < user.subscriptionExpiresAt) ||
    isTrialActive
  ) {
    return "basic";
  }
  return "free";
}

/**
 * Internal: fetch or create the Mini AI agent row for one user. Idempotent —
 * safe to call at the top of every pipeline; the agent is the per-user scope
 * owner for all automation.
 */
export const ensureAgent = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("miniAiAgents")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    if (existing) {
      // Refresh the plan snapshot ONLY when it actually changed (300k rule:
      // writes are expensive — the else-branch used to patch lastActiveAt on
      // every pipeline entry, ~2.4M pointless writes/day at full scale).
      const user = await ctx.db.get(args.userId);
      const tier = user ? resolveTier(user) : existing.currentTier;
      if (tier !== existing.currentTier || existing.plan !== tier) {
        await ctx.db.patch(existing._id, {
          currentTier: tier,
          plan: tier,
          lastActiveAt: Date.now(),
        });
      }
      return existing._id;
    }
    const user = await ctx.db.get(args.userId);
    const tier = user ? resolveTier(user) : "free";
    const now = Date.now();
    return await ctx.db.insert("miniAiAgents", {
      userId: args.userId,
      agentKey: `mini-${args.userId}`,
      plan: tier,
      currentTier: tier,
      createdAt: now,
      lastActiveAt: now,
      version: MINI_AI_VERSION,
    });
  },
});

/** Fast read-only lookup used inside scheduled sends (no writes). */
export const getAgent = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("miniAiAgents")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
  },
});

/**
 * Internal: hard tier-isolation check. Throws when the resolved tier does
 * not satisfy the audience the message was built for. Called by every
 * scheduled WhatsApp send via `sendForAgent`.
 */
export const assertTierInternal = internalMutation({
  args: {
    userId: v.id("users"),
    audience: v.union(v.literal("free"), v.literal("basic"), v.literal("premium")),
  },
  handler: async (ctx, args) => {
    const agent = await ctx.db
      .query("miniAiAgents")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    if (!agent) {
      throw new Error(`MINI_AI_GUARD: no agent provisioned for user ${args.userId}`);
    }
    const user = await ctx.db.get(args.userId);
    const tier = user ? resolveTier(user) : agent.currentTier;
    // Keep the snapshot honest even when the guard passes.
    if (tier !== agent.currentTier) {
      await ctx.db.patch(agent._id, { currentTier: tier, plan: tier });
    }
    const rank: Record<Tier, number> = { free: 0, basic: 1, premium: 2 };
    if (rank[tier] < rank[args.audience as Tier]) {
      throw new Error(
        `TIER_ISOLATION: message built for '${args.audience}' cannot go to a '${tier}' user (${args.userId})`,
      );
    }
    return { ok: true as const, tier, agentId: agent._id };
  },
});

/**
 * Internal: send a message FOR one Mini AI after the tier guard passes.
 * Every plan-differentiated outbound message should use this — it records
 * the audit trail atomically with the send scheduling.
 */
export const sendForAgent = internalMutation({
  args: {
    userId: v.id("users"),
    kind: v.string(), // "digest" | "closing_digest" | "weekly_report" | "upgrade_pitch" | ...
    audience: v.union(v.literal("free"), v.literal("basic"), v.literal("premium")),
    to: v.string(),
    body: v.string(),
    isDigest: v.optional(v.boolean()),
    // Narrows the per-window idempotency key when several DIFFERENT messages
    // of one kind legitimately go out on the same day (one per customer, one
    // per product). Omitted → one message per kind per window, which is the
    // owner's rule.
    dedupeTag: v.optional(v.string()),
    // DELIVERY-CONFIRMED digests (owner's rule: every lead must actually
    // reach the distributor's WhatsApp). Pass the radar payload and the send
    // runs through digestDispatch.deliverConfirmed, which calls this
    // handler's commit ONLY when the bridge accepted the message. Omitted →
    // fire-and-forget scheduling (the legacy path for non-digest messages).
    confirmedDelivery: v.optional(
      v.object({
        leadUpdates: v.array(
          v.object({
            leadId: v.id("leads"),
            notifiedProducts: v.array(v.string()),
          }),
        ),
        escalationIds: v.array(v.id("customerEscalations")),
      }),
    ),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; tier: Tier }> => {
    // Inline guard (same logic as assertTierInternal — kept local so the
    // mutation types don't recurse): resolve the LIVE tier, throw on
    // mismatch, keep the snapshot honest, then log + schedule atomically.
    const agent = await ctx.db
      .query("miniAiAgents")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    if (!agent) {
      throw new Error(`MINI_AI_GUARD: no agent provisioned for user ${args.userId}`);
    }
    const user = await ctx.db.get(args.userId);
    const tier = user ? resolveTier(user) : agent.currentTier;
    if (tier !== agent.currentTier) {
      await ctx.db.patch(agent._id, { currentTier: tier, plan: tier });
    }
    const rank: Record<Tier, number> = { free: 0, basic: 1, premium: 2 };
    if (rank[tier] < rank[args.audience as Tier]) {
      throw new Error(
        `TIER_ISOLATION: message built for '${args.audience}' cannot go to a '${tier}' user (${args.userId})`,
      );
    }
    await ctx.runMutation(internal.miniAi.logAgentAction, {
      userId: args.userId,
      kind: args.kind,
      audience: args.audience,
      tierAtSend: tier, // the LIVE tier — a premium user on a basic-floor digest logs as premium
    });
    // ONE MESSAGE PER NUMBER PER WINDOW (owner's rule, 21 Oct): the key is
    // fixed HERE, at build time, so every retry of this same message carries
    // the same key — and the bridge will not deliver it twice however many
    // times a lost HTTP answer makes the retry ladder fire.
    const idempotencyKey = outboundIdempotencyKey(
      args.to,
      args.kind,
      Date.now(),
      args.dedupeTag,
    );
    if (args.confirmedDelivery) {
      // CONFIRMED PATH: the actual send + commit-on-success live in
      // digestDispatch (an action — the router call must succeed before the
      // caller's radar payload is committed). The guard + audit log above
      // already ran here, atomically with this scheduling.
      await ctx.scheduler.runAfter(0, internal.digestDispatch.deliverConfirmed, {
        userId: args.userId,
        kind: args.kind,
        audience: args.audience,
        to: args.to,
        body: args.body,
        isDigest: args.isDigest,
        idempotencyKey,
        leadUpdates: args.confirmedDelivery.leadUpdates,
        escalationIds: args.confirmedDelivery.escalationIds,
      });
    } else {
      // Non-digest: the KIND travels (not a pre-computed key) so a send that
      // quiet hours push to 06:00 belongs to the morning it actually lands in.
      await ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp, {
        to: args.to,
        body: args.body,
        isDigest: args.isDigest,
        kind: args.kind,
        dedupeTag: args.dedupeTag,
      });
    }
    return { ok: true, tier };
  },
});

/**
 * Internal: record a non-send agent action (scoring, follow-up scheduling,
 * digest assembly) for the audit trail. GROWTH BOUND (300k rule): the log
 * is append-only, so each user's trail is trimmed to the newest
 * MAX_LOG_PER_USER rows after every insert — the audit history stays
 * bounded per agent no matter how long the system runs.
 */
export const MAX_LOG_PER_USER = 500;

export const logAgentAction = internalMutation({
  args: {
    userId: v.id("users"),
    kind: v.string(),
    audience: v.union(v.literal("free"), v.literal("basic"), v.literal("premium")),
    // The LIVE tier resolved by the caller's guard; defaults to the audience
    // when the caller is recording a non-send action.
    tierAtSend: v.optional(v.union(v.literal("free"), v.literal("basic"), v.literal("premium"))),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("agentActionLog", {
      userId: args.userId,
      kind: args.kind,
      audience: args.audience,
      tierAtSend: args.tierAtSend ?? args.audience,
      createdAt: Date.now(),
    });
    // Trim: delete the oldest rows beyond the per-user cap. One indexed
    // range read + at most a handful of deletes — O(cap), never O(history).
    const trail = await ctx.db
      .query("agentActionLog")
      .withIndex("by_user_created", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(MAX_LOG_PER_USER + 1);
    for (const stale of trail.slice(MAX_LOG_PER_USER)) {
      await ctx.db.delete(stale._id);
    }
  },
});
