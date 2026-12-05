/**
 * AI BUDGET POLICY — pure math, zero imports.
 *
 * The owner's problem (video #2): a vibe-coded app can burn $100k in AI
 * spend with zero users — amplification loops (one webhook → many AI calls),
 * repeated expensive generations with no cache, and no kill switch when
 * something goes wrong at 2am.
 *
 * This file holds the POLICY (what the rules are). aiBudget.ts holds the
 * ENFORCEMENT (how they're applied to the DB). Pure functions here keep the
 * rules unit-testable without a Convex runtime.
 */

// ─── Limits ──────────────────────────────────────────────────────────────────

/** Hard global ceiling per calendar day (USD). The app stops spending here. */
export const GLOBAL_DAILY_LIMIT_USD = 50;

/**
 * Per-user daily caps by effective plan (USD). These bound the blast radius
 * of a single account (or a single compromised key) to a fraction of the
 * global ceiling.
 */
export const USER_DAILY_LIMIT_USD: Record<string, number> = {
  free: 0.5,
  premium: 2,
};

/** Inner Circle members ride premium per the owner's standing rule. */
export const INNER_CIRCLE_PLAN = "premium";

// ─── Cost estimation ─────────────────────────────────────────────────────────

/**
 * Rough per-call cost estimate for gemini-3.5-flash.
 * Pricing varies by region/tier; this is an ORDER-OF-MAGNITUDE model, not an
 * invoice. The budget gate is symmetric: the same estimate gates the call and
 * records the spend, so the ceiling enforced here maps to a real bill within
 * the accuracy that matters (catching a runaway loop), not to the cent.
 */
export const EST_COST_PER_1K_CALLS_USD = 0.3;

export function estimateCallCostUsd(calls = 1): number {
  return (calls / 1000) * EST_COST_PER_1K_CALLS_USD;
}

// ─── Day keys (UTC calendar days) ────────────────────────────────────────────

/** UTC day key, e.g. "2026-09-21". */
export function dayKeyUtc(now: number): string {
  return new Date(now).toISOString().split("T")[0];
}

// ─── Emergency state ─────────────────────────────────────────────────────────

export type EmergencyState = {
  /** Global kill switch — every AI call refuses immediately. */
  aiKilled: boolean;
  killReason: string;
  /** Effective per-user override (null = use plan limit). */
  userLimitOverrideUsd: number | null;
  updatedAt: number;
  updatedBy: string;
};

export const DEFAULT_EMERGENCY: EmergencyState = {
  aiKilled: false,
  killReason: "",
  userLimitOverrideUsd: null,
  updatedAt: 0,
  updatedBy: "system",
};

// ─── Verdicts ────────────────────────────────────────────────────────────────

export type BudgetVerdict =
  | { allow: true; estCostUsd: number }
  | { allow: false; reason: string; code: "killed" | "global-cap" | "user-cap" };

/**
 * The single decision function. Given current spend, config, and who is
 * asking, decide whether one more AI call may proceed.
 */
export function decideBudget(input: {
  emergency: EmergencyState;
  globalSpentUsdToday: number;
  userSpentUsdToday: number | null; // null = system call with no user context
  effectivePlan: string; // "free" | "premium" | "system"
  now: number;
}): BudgetVerdict {
  const est = estimateCallCostUsd(1);

  // 1. Kill switch: absolute, first, no exceptions. Fail CLOSED here —
  //    spending money is the thing we refuse to do on doubt.
  if (input.emergency.aiKilled) {
    return { allow: false, reason: input.emergency.killReason || "AI disabled by admin", code: "killed" };
  }

  // 2. Global ceiling.
  if (input.globalSpentUsdToday + est > GLOBAL_DAILY_LIMIT_USD) {
    return {
      allow: false,
      reason: "Global AI budget for today is exhausted. Try again tomorrow.",
      code: "global-cap",
    };
  }

  // 3. Per-user ceiling (skip for system calls with no user context).
  if (input.userSpentUsdToday !== null) {
    const limit =
      input.emergency.userLimitOverrideUsd ??
      USER_DAILY_LIMIT_USD[input.effectivePlan] ??
      USER_DAILY_LIMIT_USD.free;
    if (input.userSpentUsdToday + est > limit) {
      return {
        allow: false,
        reason: "Your AI quota for today is used up. Upgrade or try again tomorrow.",
        code: "user-cap",
      };
    }
  }

  return { allow: true, estCostUsd: est };
}

// ─── Cache key ───────────────────────────────────────────────────────────────

/**
 * Deterministic cache key for an (operation, prompt) pair. FNV-1a is plenty
 * here: a collision returns one of two similar AI answers — harmless — while
 * the hash's speed keeps the gate free.
 */
export function cacheKeyFor(operation: string, prompt: string): string {
  const h = (s: string): string => {
    let x = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      x ^= s.charCodeAt(i);
      x = Math.imul(x, 0x01000193);
    }
    return (x >>> 0).toString(36);
  };
  return `${h(operation)}:${h(prompt)}`;
}

/**
 * How long a cached AI generation may be reused. AI post/reply copy is
 * time-sensitive (trends, campaigns), so the TTL is measured in hours.
 */
export const CACHE_TTL_MS = 6 * 60 * 60_000; // 6 hours
