import { v } from "convex/values";
import { internalMutation, internalQuery, action, httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireAdminPassword } from "./adminAuth";
import { HEARTBEAT_COMPONENTS, componentHealth, type HealthAssessment } from "./healthPolicy";

/**
 * SYSTEM HEALTH — data plane (regular V8 isolate).
 *
 * Heartbeat stamping, health assessment, deduplicated alert rows, the
 * public /health HTTP handler, and the admin snapshot live here. The
 * runtime pieces that need Node (the WhatsApp bridge fetch probe and the
 * watchdog action) live in systemHealth.ts — Convex only allows actions
 * in "use node" files, so this split is structural, not stylistic.
 */

/** Upsert the heartbeat row for one component (one row per component). */
export const stampHeartbeat = internalMutation({
  args: {
    component: v.string(),
    result: v.string(),
    failed: v.boolean(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("systemHeartbeats")
      .withIndex("by_component", (q) => q.eq("component", args.component))
      .first();
    if (!existing) {
      await ctx.db.insert("systemHeartbeats", {
        component: args.component,
        lastRunAt: now,
        lastResult: args.result,
        consecutiveFailures: args.failed ? 1 : 0,
      });
      return;
    }
    await ctx.db.patch(existing._id, {
      lastRunAt: now,
      lastResult: args.result,
      // A success resets the failure streak; a failure increments it so the
      // watchdog can distinguish one blip from a deepening outage.
      consecutiveFailures: args.failed ? existing.consecutiveFailures + 1 : 0,
    });
  },
});

/**
 * One combined health snapshot (internal query used by the watchdog and
 * the /health endpoint). Components that have never stamped are reported
 * but NOT marked unhealthy — on a fresh deploy rows legitimately don't
 * exist until each pipeline's first run (within minutes); the absence
 * detection that matters in steady state is staleness of an EXISTING row.
 */
export const assessHealth = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, args): Promise<HealthAssessment[]> => {
    const out: HealthAssessment[] = [];
    for (const [component, cfg] of Object.entries(HEARTBEAT_COMPONENTS)) {
      const row = await ctx.db
        .query("systemHeartbeats")
        .withIndex("by_component", (q) => q.eq("component", component))
        .first();
      if (!row) {
        out.push({
          component,
          unhealthy: false,
          reason: "missing" as const,
          verdict: { stale: false, band: "fresh" as const, elapsedMs: 0, ratio: 0 },
          consecutiveFailures: 0,
          lastResult: "no heartbeat yet (fresh deploy or first run pending)",
        });
        continue;
      }
      out.push(componentHealth(component, row, args.now, cfg.staleAfterMs));
    }
    return out;
  },
});

/**
 * Latest open (unresolved) system_health alert for one component.
 * The component is stored in adminNotes as "component:<name>" — the
 * adminAlerts table has no dedicated column and the feed renders
 * adminNotes anyway, so dedup lookups stay single-table.
 */
export const findOpenAlert = internalQuery({
  args: { component: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("adminAlerts")
      .withIndex("by_type", (q) => q.eq("alertType", "system_health"))
      .order("desc")
      .filter((q) => q.eq(q.field("adminNotes"), `component:${args.component}`))
      .filter((q) => q.eq(q.field("isResolved"), false))
      .first();
  },
});

/** Insert one deduplicated system_health alert row. */
export const raiseAlert = internalMutation({
  args: {
    component: v.string(),
    reason: v.string(),
    severity: v.string(),
    title: v.string(),
    lastResult: v.string(),
    consecutiveFailures: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("adminAlerts", {
      alertType: "system_health" as const,
      severity: (args.severity === "critical" ? "critical" : "warning") as "critical" | "warning",
      title: args.title,
      message: `Component "${args.component}" is ${args.reason}. Last status: ${args.lastResult}. Consecutive failures: ${args.consecutiveFailures}.`,
      relatedAttempts: [],
      isRead: false,
      isResolved: false,
      adminNotes: `component:${args.component}`,
      createdAt: Date.now(),
    });
  },
});

// ─── PUBLIC /health ENDPOINT ─────────────────────────────────────────────

/** CORS headers so external monitors (and browser dashboards) can read it. */
const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
};

/**
 * HTTP handler for GET /health (no auth, no business data):
 *   200 {"ok":true, ...}  — every watched component is fresh
 *   503 {"ok":false, ...} — at least one component is stale/failing
 * A NEVER-RUN component (fresh deploy) reports but doesn't fail the probe —
 * steady-state silence is what monitoring exists to catch.
 */
export const systemHealthHandler = httpAction(async (ctx): Promise<Response> => {
  const now = Date.now();
  try {
    const assessments: HealthAssessment[] = await ctx.runQuery(
      internal.systemHealthData.assessHealth,
      { now },
    );
    const unhealthy = assessments.filter((a) => a.unhealthy);
    return new Response(
      JSON.stringify({
        ok: unhealthy.length === 0,
        checkedAt: now,
        unhealthy: unhealthy.map((a) => ({
          component: a.component,
          reason: a.reason,
          lastResult: a.lastResult,
        })),
        components: Object.fromEntries(
          assessments.map((a) => [a.component, a.unhealthy ? a.reason : "ok"]),
        ),
      }),
      {
        status: unhealthy.length === 0 ? 200 : 503,
        headers: { "Content-Type": "application/json", ...CORS_HEADERS },
      },
    );
  } catch (err) {
    // Fail LOUD here: a broken health endpoint is exactly the "found out
    // from a customer" scene the reel warns about.
    console.error("[/health] assessment failed:", err instanceof Error ? err.message : err);
    return new Response(JSON.stringify({ ok: false, error: "health assessment failed" }), {
      status: 503,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  }
});

/** Admin dashboard: full health snapshot (password-gated, admin-only). */
export const getSystemHealth = action({
  args: { adminPassword: v.string() },
  handler: async (
    ctx,
    args,
  ): Promise<{
    healthy: boolean;
    checkedAt: number;
    components: HealthAssessment[];
    unhealthyCount: number;
  }> => {
    await requireAdminPassword(args.adminPassword);
    const now = Date.now();
    const assessments: HealthAssessment[] = await ctx.runQuery(
      internal.systemHealthData.assessHealth,
      { now },
    );
    const unhealthy = assessments.filter((a) => a.unhealthy);
    return {
      healthy: unhealthy.length === 0,
      checkedAt: now,
      components: assessments,
      unhealthyCount: unhealthy.length,
    };
  },
});
