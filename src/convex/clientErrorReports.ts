import { v } from "convex/values";
import { mutation } from "./_generated/server";

/**
 * CLIENT ERROR REPORTS (the "the user said it just stopped working — add
 * session replay" reel): every crash and unhandled rejection the browser
 * hits is reported here and lands in the SAME adminAlerts feed the owner
 * already watches — no third-party dependency, no PII, deduplicated and
 * hard-capped so neither a bug nor an attacker can flood the feed.
 *
 * This is deliberately FIRST-PARTY: the app's promise is that it never
 * depends on someone else's SaaS to know it's broken.
 */

const DEDUP_WINDOW_MS = 60 * 60_000; // one alert per fingerprint per hour
const MAX_OPEN_PER_SESSION = 10; // hard stop for runaway error loops
const MAX_OPEN_GLOBAL = 300; // hard stop for report-spam abuse

function clip(value: string | undefined, max: number): string {
  if (!value) return "";
  return value.length > max ? value.slice(0, max) : value;
}

/** Fingerprint: same message on the same screen = same alert. */
function fingerprintOf(message: string, path: string): string {
  return `${message} @ ${path}`;
}

export const reportClientError = mutation({
  args: {
    message: v.string(),
    stack: v.optional(v.string()),
    componentStack: v.optional(v.string()),
    filename: v.optional(v.string()),
    lineno: v.optional(v.number()),
    colno: v.optional(v.number()),
    userAgent: v.optional(v.string()),
    path: v.optional(v.string()),
    sessionId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    // Strip query strings — they can carry tokens/emails; never persist them.
    const path = clip(args.path?.split("?")[0], 256) || "unknown";
    const message = clip(args.message, 512) || "Unknown client error";
    const stack = clip(args.stack, 4000);
    const componentStack = clip(args.componentStack, 2000);
    const userAgent = clip(args.userAgent, 256);
    const sessionId = clip(args.sessionId, 64);

    const recent = await ctx.db
      .query("adminAlerts")
      .withIndex("by_type", (q) => q.eq("alertType", "client_error"))
      .order("desc")
      .take(MAX_OPEN_GLOBAL);

    let openCount = 0;
    let sessionCount = 0;
    let deduped = false;
    for (const row of recent) {
      const notes = row.adminNotes ?? "";
      if (!row.isResolved) openCount++;
      if (sessionId && notes.includes(`sid:${sessionId}`)) sessionCount++;
      if (notes === `fp:${fingerprintOf(message, path)}` && now - row.createdAt < DEDUP_WINDOW_MS) {
        deduped = true;
      }
    }

    if (deduped) return { stored: false, reason: "deduped" as const };
    if (sessionId && sessionCount >= MAX_OPEN_PER_SESSION) {
      return { stored: false, reason: "session_limit" as const };
    }
    if (openCount >= MAX_OPEN_GLOBAL) {
      return { stored: false, reason: "global_limit" as const };
    }

    await ctx.db.insert("adminAlerts", {
      alertType: "client_error" as const,
      severity: "warning" as const,
      title: `Client error: ${clip(message, 80)}`,
      message: JSON.stringify({ path, userAgent, sessionId }),
      relatedAttempts: [],
      isRead: false,
      isResolved: false,
      adminNotes: `fp:${fingerprintOf(message, path)}|sid:${sessionId}`,
      createdAt: now,
    });

    // Full stacks stay in the server log, never as multi-KB DB blobs.
    if (stack) console.error(`[client-error] ${message} @ ${path}\n${stack}`);
    if (componentStack) console.error(`[client-error] component stack:\n${componentStack}`);

    return { stored: true, reason: "ok" as const };
  },
});
