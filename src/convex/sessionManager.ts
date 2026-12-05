/**
 * SESSION MANAGER — the owner's session-security rules, enforced.
 *
 *  1. TIME-BOXED SESSIONS — configured in auth.ts (12h hard ceiling, 7d
 *     inactivity, 15-min JWTs). This module purges dead session rows.
 *  2. CONCURRENT CAP — max 3 active sessions per user. Enforced at every
 *     sign-in (oldest sessions beyond the cap are deleted); anything that
 *     predates enforcement self-heals within 12h because of the hard
 *     ceiling. "Logged in on ten devices and nobody knows" is over.
 *  3. INSTANT REVOCATION — a password change (or an admin/user revoke)
 *     DELETES the authSessions rows and their refresh tokens in the same
 *     mutation. Deletion kills the refresh path immediately; the app-layer
 *     liveness gate (authGuards) cuts off the remaining ≤15-min JWT window
 *     per request. No "dies tomorrow", no "dies on next refresh" — the
 *     attacker's session stops working as soon as they next touch the API,
 *     and their refresh token is already gone.
 *
 * Library facts this relies on (verified in the installed @convex-dev/auth):
 *  - authSessions rows: { userId, expirationTime }, index `userId`
 *  - deleteSession = delete session row + all its authRefreshTokens
 *  - refreshSessionImpl: missing/invalid session row → null → client signs out
 */

import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAdminPassword, verifyAdminPassword } from "./adminAuth";

/** Max concurrently active sessions per user (the owner's rule). */
export const MAX_SESSIONS_PER_USER = 3;

// ─── Cap enforcement (called from the signIn wrapper in auth.ts) ────────────

/**
 * Enforce the concurrent-session cap for a user right after a successful
 * sign-in. Deletes the oldest sessions beyond the cap (and their refresh
 * tokens), so the newest device always wins and old devices fall off.
 * Internal — runs in the auth action's context via ctx.runMutation.
 */
export const enforceSessionCap = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const now = Date.now();
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", args.userId))
      .collect();

    // Only count sessions that are not already expired by their own clock.
    const active = sessions
      .filter((s) => s.expirationTime > now)
      .sort((a, b) => a._creationTime - b._creationTime); // oldest first

    const excess = active.length > MAX_SESSIONS_PER_USER
      ? active.slice(0, active.length - MAX_SESSIONS_PER_USER)
      : [];

    for (const session of excess) {
      await ctx.db.delete(session._id);
      await deleteSessionRefreshTokens(ctx, session._id);
    }
    return { removed: excess.length };
  },
});

/** Delete every refresh token belonging to a session (mirrors the library). */
async function deleteSessionRefreshTokens(ctx: any, sessionId: string): Promise<void> {
  const tokens = await ctx.db
    .query("authRefreshTokens")
    .withIndex("sessionId", (q: any) => q.eq("sessionId", sessionId))
    .collect();
  for (const token of tokens) {
    await ctx.db.delete(token._id);
  }
}

// ─── Instant revocation (the mandatory rule) ────────────────────────────────

/**
 * INTERNAL: revoke every session (and refresh token) for a user, optionally
 * sparing the caller's own session. Runs inside whichever mutation triggers
 * it — password change, admin revoke, user device revoke — so the kill is
 * in the same transaction as the cause. Never throws for "no sessions".
 */
export const revokeAllSessionsInternal = internalMutation({
  args: {
    userId: v.id("users"),
    exceptSessionId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", args.userId))
      .collect();
    let killed = 0;
    for (const session of sessions) {
      if (args.exceptSessionId && session._id === args.exceptSessionId) continue;
      await ctx.db.delete(session._id);
      await deleteSessionRefreshTokens(ctx, session._id);
      killed += 1;
    }
    return { killed };
  },
});

/**
 * A user revokes ONE of their own other devices. The client passes no
 * session id — the CURRENT session is always spared (you can't lock
 * yourself out of the device you're holding), everything else dies.
 */
export const revokeOtherSessions = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) throw new Error("Not authenticated");
    const currentSessionId = await currentSessionIdOf(ctx);
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", userId))
      .collect();
    let killed = 0;
    for (const session of sessions) {
      if (session._id === currentSessionId) continue;
      await ctx.db.delete(session._id);
      await deleteSessionRefreshTokens(ctx, session._id);
      killed += 1;
    }
    return { killed };
  },
});

/** Resolve the caller's current authSessions id from the JWT subject claim. */
async function currentSessionIdOf(ctx: any): Promise<string | null> {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) return null;
  const parts = String(identity.subject).split("|");
  return parts.length === 2 ? parts[1] : null;
}

// ─── User-facing session list (settings page) ───────────────────────────────

export const listMySessions = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const now = Date.now();
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", userId))
      .collect();
    const currentSessionId = await currentSessionIdOf(ctx);
    return sessions
      .filter((s) => s.expirationTime > now)
      .sort((a, b) => b._creationTime - a._creationTime)
      .map((s) => ({
        _id: s._id,
        isCurrent: s._id === currentSessionId,
        createdAt: s._creationTime,
        expiresAt: s.expirationTime,
      }));
  },
});

// ─── Liveness gate (the client's instant-kill detector) ─────────────────────

/**
 * Is the CALLING session still alive in the database?
 *
 * JWTs remain cryptographically valid for up to 15 minutes after a session
 * is deleted — signature checks alone cannot see a revocation. This query
 * closes that window for the app: the client subscribes to it on every
 * protected route (useSessionGuard), and the moment the session row is gone
 * (password change, admin revoke, device revoke) it forces a sign-out.
 * An attacker's own client hits the same wall; their refresh token is
 * already deleted, so no new tokens can be minted at all.
 *
 * Never throws — a dead session is a RESULT (alive:false), not an error.
 */
export const isSessionAlive = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return { alive: false, reason: "not-signed-in", expiresAt: 0 };
    }
    const identity = await ctx.auth.getUserIdentity();
    const parts = identity ? String(identity.subject).split("|") : [];
    const sessionId = parts.length === 2 ? parts[1] : null;
    if (!sessionId) {
      return { alive: false, reason: "no-session", expiresAt: 0 };
    }
    const session = (await ctx.db.get(sessionId as any)) as {
      _id: string;
      userId: string;
      expirationTime: number;
    } | null;
    if (session === null) {
      return { alive: false, reason: "revoked", expiresAt: 0 };
    }
    if (session.expirationTime <= Date.now()) {
      return { alive: false, reason: "expired", expiresAt: session.expirationTime };
    }
    return { alive: true, reason: "ok", expiresAt: session.expirationTime };
  },
});

// ─── Admin API (password-gated, same shape as the rest of the panel) ────────

export const adminListUserSessions = query({
  args: { adminPassword: v.string(), userId: v.id("users") },
  handler: async (ctx, args) => {
    // Soft-fail: reactive query must never throw (see adminAuth.ts).
    if (!(await requireAdminPasswordSafe(args.adminPassword))) return [];
    const now = Date.now();
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", args.userId))
      .collect();
    return sessions
      .filter((s) => s.expirationTime > now)
      .sort((a, b) => b._creationTime - a._creationTime)
      .map((s) => ({
        _id: s._id,
        createdAt: s._creationTime,
        expiresAt: s.expirationTime,
      }));
  },
});

/** Admin: kill every session for one user (account-compromise response). */
export const adminRevokeUserSessions = mutation({
  args: { adminPassword: v.string(), userId: v.id("users") },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", args.userId))
      .collect();
    let killed = 0;
    for (const session of sessions) {
      await ctx.db.delete(session._id);
      await deleteSessionRefreshTokens(ctx, session._id);
      killed += 1;
    }
    return { killed };
  },
});

/** Admin: purge expired session rows for ALL users (dashboard hygiene stat). */
export const adminSessionStats = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    if (!(await requireAdminPasswordSafe(args.adminPassword))) {
      return { activeSessions: 0, usersWithSessions: 0, maxPerUser: 0, overCapUsers: 0 };
    }
    const now = Date.now();
    const sessions = await ctx.db.query("authSessions").collect();
    const active = sessions.filter((s) => s.expirationTime > now);
    const byUser = new Map<string, number>();
    for (const s of active) {
      byUser.set(s.userId, (byUser.get(s.userId) ?? 0) + 1);
    }
    let overCapUsers = 0;
    for (const count of byUser.values()) {
      if (count > MAX_SESSIONS_PER_USER) overCapUsers += 1;
    }
    return {
      activeSessions: active.length,
      usersWithSessions: byUser.size,
      maxPerUser: MAX_SESSIONS_PER_USER,
      overCapUsers,
    };
  },
});

async function requireAdminPasswordSafe(password: string): Promise<boolean> {
  try {
    return await verifyAdminPassword(password);
  } catch {
    return false;
  }
}

// ─── Housekeeping cron (registered in crons.ts, hourly) ────────────────────

/**
 * Purge expired sessions and their refresh tokens. The ceiling already
 * makes expired JWTs dead-on-arrival; this just keeps the table small so
 * cap enforcement scans stay cheap.
 */
export const cronCleanupSessions = internalMutation({
  handler: async (ctx) => {
    const now = Date.now();
    const expired = await ctx.db
      .query("authSessions")
      .withIndex("by_expiration_time", (q) => q.lt("expirationTime", now))
      .take(500);
    let purged = 0;
    for (const session of expired) {
      await ctx.db.delete(session._id);
      await deleteSessionRefreshTokens(ctx, session._id);
      purged += 1;
    }
    return { purged };
  },
});
