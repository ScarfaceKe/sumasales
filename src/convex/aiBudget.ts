/**
 * AI BUDGET — enforcement layer for the cost guard (policy in aiBudgetPolicy.ts).
 *
 * The owner's problem: an amplification loop or a bug can burn unlimited AI
 * spend with zero human in the loop. This module is called at every LLM
 * doorway (13 files construct Gemini clients) and provides:
 *
 *  1. preflightGate — refuses the call when the kill switch is on, the global
 *     daily ceiling is hit, or the caller's per-user quota is exhausted.
 *  2. recordSpend — adds the call's estimated cost to the global + per-user
 *     day counters (same estimate gates and records — symmetric model).
 *  3. cacheGet/cachePut — repeated expensive generations are answered free.
 *  4. Admin API — kill switch, per-user override, live spend dashboard.
 *  5. cronCleanup — day counters and stale cache rows are purged.
 *
 * Failure philosophy mirrors the Edge Shield: the GATE fails CLOSED for
 * spending (on doubt, refuse to spend money) but everything here is written
 * so a DB hiccup surfaces as a caught error in the calling action, never as
 * a crash of a non-AI feature.
 */

import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { requireAdminPassword, verifyAdminPassword } from "./adminAuth";
import { premiumGrant } from "./miniAi";
import {
  INNER_CIRCLE_PLAN,
  estimateCallCostUsd,
  dayKeyUtc,
  decideBudget,
  CACHE_TTL_MS,
  DEFAULT_EMERGENCY,
  type EmergencyState,
} from "./aiBudgetPolicy";

const COST_CONFIG_SINGLETON = "global";

// ─── Internal reads ──────────────────────────────────────────────────────────

async function getEmergency(ctx: any): Promise<EmergencyState> {
  const row = await ctx.db
    .query("aiCostConfig")
    .withIndex("by_singleton", (q: any) => q.eq("singleton", COST_CONFIG_SINGLETON))
    .first();
  if (!row) return DEFAULT_EMERGENCY;
  return {
    aiKilled: row.aiKilled,
    killReason: row.killReason ?? "",
    userLimitOverrideUsd: row.userLimitOverrideUsdMilli != null ? row.userLimitOverrideUsdMilli / 1000 : null,
    updatedAt: row.updatedAt,
    updatedBy: row.updatedBy,
  };
}

async function getSpendUsd(ctx: any, key: string): Promise<number> {
  const row = await ctx.db
    .query("aiCostDays")
    .withIndex("by_key", (q: any) => q.eq("key", key))
    .first();
  return row ? row.costUsdMicro / 1_000_000 : 0;
}

// ─── The gate (called before EVERY Gemini call) ──────────────────────────────

/**
 * Decide whether one more AI call may proceed. Loads the caller's plan from
 * the users table when a userId is provided; system calls (crons, syncs)
 * pass no user and are bounded by the global ceiling only.
 *
 * THROWS on denial — calling actions wrap this and surface a friendly
 * message; the throw is what guarantees the spend never happens.
 */
export const preflightGate = internalQuery({
  args: { userId: v.optional(v.id("users")) },
  handler: async (ctx, args) => {
    const emergency = await getEmergency(ctx);
    const now = Date.now();
    const day = dayKeyUtc(now);

    let effectivePlan = "system";
    let userSpentUsdToday: number | null = null;
    if (args.userId) {
      const user = await ctx.db.get(args.userId);
      effectivePlan = user
        ? (premiumGrant(user) ? INNER_CIRCLE_PLAN : (user.subscriptionPlan || "free"))
        : "free";
      userSpentUsdToday = await getSpendUsd(ctx, `user:${args.userId}:${day}`);
    }

    const verdict = decideBudget({
      emergency,
      globalSpentUsdToday: await getSpendUsd(ctx, `global:${day}`),
      userSpentUsdToday,
      effectivePlan,
      now,
    });
    if (!verdict.allow) throw new Error(verdict.reason);
    return { ok: true as const };
  },
});

// ─── Spend recording (called after EVERY successful Gemini call) ─────────────

export const recordSpend = internalMutation({
  args: { userId: v.optional(v.id("users")), calls: v.number() },
  handler: async (ctx, args) => {
    const calls = Math.max(1, Math.min(args.calls, 1000));
    const day = dayKeyUtc(Date.now());
    const micro = Math.round(estimateCallCostUsd(calls) * 1_000_000);
    await bumpDayCounter(ctx, `global:${day}`, day, calls, micro);
    if (args.userId) await bumpDayCounter(ctx, `user:${args.userId}:${day}`, day, calls, micro);
    return { ok: true as const };
  },
});

async function bumpDayCounter(ctx: any, key: string, day: string, calls: number, micro: number): Promise<void> {
  const row = await ctx.db
    .query("aiCostDays")
    .withIndex("by_key", (q: any) => q.eq("key", key))
    .first();
  if (row) {
    // Number.isFinite guard: rows written before the micro accumulator (or by
    // any older schema) may hold undefined/NaN — never let NaN poison the day.
    const prev = Number.isFinite(row.costUsdMicro) ? row.costUsdMicro : 0;
    await ctx.db.patch(row._id, { calls: row.calls + calls, costUsdMicro: prev + micro });
  } else {
    await ctx.db.insert("aiCostDays", { key, day, calls, costUsdMicro: micro });
  }
}

// ─── AI response cache (repeated generations answered free) ──────────────────

export const cacheGet = internalQuery({
  args: { cacheKey: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("aiCache")
      .withIndex("by_key", (q: any) => q.eq("cacheKey", args.cacheKey))
      .first();
    if (!row) return null;
    // Lazily expired — the cron deletes the row later; serving nothing now.
    if (Date.now() - row.createdAt > CACHE_TTL_MS) return null;
    return row.value;
  },
});

export const cachePut = internalMutation({
  args: { cacheKey: v.string(), value: v.string() },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("aiCache")
      .withIndex("by_key", (q: any) => q.eq("cacheKey", args.cacheKey))
      .first();
    const value = args.value.slice(0, 20_000); // generated copy is small; bound anyway
    if (existing) {
      await ctx.db.patch(existing._id, { value, createdAt: Date.now() });
    } else {
      await ctx.db.insert("aiCache", { cacheKey: args.cacheKey, value, createdAt: Date.now() });
    }
    return { ok: true as const };
  },
});

// ─── Admin API (password-gated, soft-fail queries like the rest of the panel) ─

export const adminGetCostStats = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    // Soft-fail: reactive query must never throw into the render tree.
    if (!(await requireAdminPasswordSafe(args.adminPassword))) return EMPTY_STATS;
    const emergency = await getEmergency(ctx);
    const now = Date.now();
    const day = dayKeyUtc(now);
    const rows = await ctx.db.query("aiCostDays").collect();
    const global = rows.find((r) => r.key === `global:${day}`);
    const users = rows
      .filter((r) => r.key.startsWith("user:") && r.key.endsWith(`:${day}`))
      .map((r) => ({ userId: r.key.split(":")[1], calls: r.calls, usd: r.costUsdMicro / 1_000_000 }))
      .sort((a, b) => b.usd - a.usd)
      .slice(0, 5);
    return {
      aiKilled: emergency.aiKilled,
      killReason: emergency.killReason,
      globalTodayUsd: global ? global.costUsdMicro / 1_000_000 : 0,
      globalCallsToday: global ? global.calls : 0,
      topUsers: users,
      cacheEntries: (await ctx.db.query("aiCache").collect()).length,
      updatedAt: emergency.updatedAt,
    };
  },
});

const EMPTY_STATS = {
  aiKilled: false,
  killReason: "",
  globalTodayUsd: 0,
  globalCallsToday: 0,
  topUsers: [] as { userId: string; calls: number; usd: number }[],
  cacheEntries: 0,
  updatedAt: 0,
};

/** EMERGENCY KILL SWITCH — stops every AI call in the app, instantly. */
export const adminSetKillSwitch = mutation({
  args: { adminPassword: v.string(), killed: v.boolean(), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    await upsertConfig(ctx, { aiKilled: args.killed, killReason: args.reason ?? "" });
    return { ok: true as const };
  },
});

/** Tighten one user's daily AI limit (null = back to plan default). */
export const adminSetUserLimit = mutation({
  args: {
    adminPassword: v.string(),
    userId: v.id("users"),
    limitUsd: v.optional(v.number()), // omit → clear the override
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const emergency = await getEmergency(ctx);
    const row = await ctx.db
      .query("aiCostConfig")
      .withIndex("by_singleton", (q: any) => q.eq("singleton", COST_CONFIG_SINGLETON))
      .first();
    if (!row) {
      await ctx.db.insert("aiCostConfig", {
        singleton: COST_CONFIG_SINGLETON,
        aiKilled: emergency.aiKilled,
        killReason: emergency.killReason || undefined,
        userLimitOverrideUsdMilli: args.limitUsd != null ? Math.round(args.limitUsd * 1000) : undefined,
        updatedAt: Date.now(),
        updatedBy: "admin",
      });
      return { ok: true as const };
    }
    await ctx.db.patch(row._id, {
      userLimitOverrideUsdMilli: args.limitUsd != null ? Math.round(args.limitUsd * 1000) : undefined,
      updatedAt: Date.now(),
      updatedBy: "admin",
    });
    return { ok: true as const };
  },
});

async function upsertConfig(ctx: any, patch: { aiKilled: boolean; killReason: string }): Promise<void> {
  const row = await ctx.db
    .query("aiCostConfig")
    .withIndex("by_singleton", (q: any) => q.eq("singleton", COST_CONFIG_SINGLETON))
    .first();
  if (row) {
    await ctx.db.patch(row._id, { ...patch, updatedAt: Date.now(), updatedBy: "admin" });
  } else {
    await ctx.db.insert("aiCostConfig", {
      singleton: COST_CONFIG_SINGLETON,
      aiKilled: patch.aiKilled,
      killReason: patch.killReason || undefined,
      userLimitOverrideUsdMilli: undefined,
      updatedAt: Date.now(),
      updatedBy: "admin",
    });
  }
}

async function requireAdminPasswordSafe(password: string): Promise<boolean> {
  try {
    return await verifyAdminPassword(password);
  } catch {
    return false;
  }
}

// ─── Housekeeping cron (registered hourly in crons.ts) ───────────────────────

export const cronCleanupAiCost = internalMutation({
  handler: async (ctx) => {
    const today = dayKeyUtc(Date.now());
    // Day counters are tiny (one global row + one per active user); drop the
    // stale ones so the admin scan stays cheap.
    const days = await ctx.db.query("aiCostDays").collect();
    let purgedDays = 0;
    for (const row of days) {
      if (!row.key.endsWith(`:${today}`)) {
        await ctx.db.delete(row._id);
        purgedDays += 1;
      }
    }
    // Cache rows: bounded take keeps this O(batch) per run.
    const staleCache = await ctx.db
      .query("aiCache")
      .withIndex("by_created", (q: any) => q.lt("createdAt", Date.now() - CACHE_TTL_MS))
      .take(500);
    let purgedCache = 0;
    for (const row of staleCache) {
      await ctx.db.delete(row._id);
      purgedCache += 1;
    }
    return { purgedDays, purgedCache };
  },
});
