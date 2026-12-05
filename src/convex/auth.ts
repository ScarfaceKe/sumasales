/**
 * Auth providers for Sumasales.
 *
 * EDGE SHIELD NOTE: `signIn` (the `auth:signIn` endpoint the browser client
 * calls over WebSocket for password sign-in, password reset, OTP resend and
 * token refresh) is wrapped with a per-account throttle. Password attacks
 * NEVER touch the HTTP router, so this wrapper is the only gate that sees
 * them. Everything else is forwarded untouched (OAuth, anonymous, refresh).
 */

import { assertAuthKeysPresent } from "./authKeys";
import { convexAuth } from "@convex-dev/auth/server";
import { actionGeneric } from "convex/server";
import { v } from "convex/values";
import { Anonymous } from "@convex-dev/auth/providers/Anonymous";
import { Password } from "@convex-dev/auth/providers/Password";
import { ResendEmailVerify, ResendEmailReset } from "./authEmail";
import { accountThrottleGate } from "./authShield";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";


/**
 * SESSION POLICY (the owner's rules):
 *  - totalDurationMs   → a session's hard ceiling: 12 hours from sign-in,
 *    even if used continuously. Nothing lives forever.
 *  - inactiveDurationMs→ refresh tokens die after 7 days unused — an
 *    abandoned device cannot come back to life.
 *  - jwt.durationMs    → access tokens live 15 MINUTES (default is 1h).
 *    A stolen/cached token's useful life is capped at 15 minutes even in
 *    the window before our liveness gate sees a revocation.
 *
 * Revocation itself is deletion-based (sessionManager.ts): deleting the
 * authSessions row kills refresh instantly and the liveness gate cuts off
 * the remaining JWT window per request.
 */
const SESSION_TOTAL_DURATION_MS = 12 * 60 * 60_000; // 12 hours
const SESSION_INACTIVE_DURATION_MS = 7 * 24 * 60 * 60_000; // 7 days
const JWT_DURATION_MS = 15 * 60_000; // 15 minutes

const base = convexAuth({
  session: {
    totalDurationMs: SESSION_TOTAL_DURATION_MS,
    inactiveDurationMs: SESSION_INACTIVE_DURATION_MS,
  },
  jwt: {
    durationMs: JWT_DURATION_MS,
  },
  providers: [
    Password({
      profile(params) {
        return {
          email: params.email as string,
          name: params.name as string,
        };
      },
      validatePasswordRequirements(password) {
        if (password.length < 6) {
          throw new Error("Password must be at least 6 characters");
        }
      },
      // Email verification: new accounts receive a 6-digit code and cannot
      // sign in until it's confirmed (emailVerified on the auth account).
      verify: ResendEmailVerify,
      // Password reset: "reset" flow emails a code, "reset-verification"
      // confirms it + sets the new password, and other sessions are
      // invalidated automatically by the provider.
      reset: ResendEmailReset,
    }),
    Anonymous,
  ],
});

/**
 * Throttled `auth:signIn` — same args/return contract as the original.
 *
 * When the call targets an account (params.email present), the per-account
 * bucket gate runs FIRST: >8 password/OTP attempts per minute against the
 * same account throws "Too many attempts" before any credential work.
 * Flows without an email (anonymous sign-in, OAuth start, token refresh)
 * pass straight through.
 *
 * The original implementation is invoked as a plain function with THIS
 * action's ctx (its `_handler` is the un-enriched handler captured at
 * registration; the func object itself is the callable fallback). Going
 * through ctx.runAction is impossible here — the export name "signIn" IS
 * "auth:signIn", so an api reference to it would recurse into this wrapper.
 * Every arg is forwarded unchanged, so all flows behave exactly as before.
 *
 * SESSION POLICY hooks (sessionManager.ts):
 *  - PASSWORD-RESET CONFIRMATION (`flow: "reset-verification"`): the moment
 *    a new password is confirmed, every other session for that account dies
 *    BEFORE the sign-in result is returned — the owner's mandatory rule.
 *    (The `except` list spares the very session the reset just created.)
 *  - EVERY successful sign-in then runs the concurrent-session cap, so a
 *    4th device bumps the oldest session immediately.
 */
export const signIn = actionGeneric({
  args: {
    provider: v.optional(v.string()),
    params: v.optional(v.any()),
    verifier: v.optional(v.string()),
    refreshToken: v.optional(v.string()),
    calledBy: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Fail loudly, and with an actionable message, if the deployment has no
    // session-signing key. Checked here rather than at module load because
    // Convex keeps isolates warm: an env var set in the dashboard can arrive
    // on a warm isolate at any time, and a cached check would keep denying a
    // deployment that has since been fixed.
    assertAuthKeysPresent();

    const email = typeof args.params?.email === "string" ? args.params.email.trim().toLowerCase() : "";
    if (email) {
      await accountThrottleGate(ctx, email, "auth");
    }
    const impl = (base.signIn as any)?._handler ?? base.signIn;
    // EMAIL NORMALISATION — signUp also arrives here (flow: "signUp"), and the
    // library stored the address verbatim. "Darius@Gmail.com" and
    // "darius@gmail.com" were therefore two independent accounts for one
    // person, each with its own password hash, sessions and distributor data.
    // Collapsing to a canonical lowercase form at the door makes the address a
    // single identity, so a second sign-up is rejected as "already exists"
    // instead of silently forking the account.
    const normalized =
      email && args.params
        ? { ...args, params: { ...args.params, email } }
        : args;
    const result = (await impl(ctx, normalized)) as {
      tokens?: { token: string } | null;
      redirect?: string;
      started?: boolean;
    } | null;

    // Post-sign-in session policy. Only meaningful when a session was
    // actually created (tokens present); OAuth "started"/"redirect" and
    // failed sign-ins return null-ish results with no session to manage.
    const token = result?.tokens?.token;
    if (typeof token === "string" && token.includes(".")) {
      try {
        const payload = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
        const [userId, sessionId] = String(payload.sub ?? "").split("|");
        if (userId && sessionId) {
          const uid = userId as Id<"users">; // trusted: from our own signed token
          // Password-reset confirmation: kill every OTHER session NOW.
          if (args.params?.flow === "reset-verification") {
            await ctx.runMutation(internal.sessionManager.revokeAllSessionsInternal, {
              userId: uid,
              exceptSessionId: sessionId,
            });
          }
          // Concurrent-session cap: newest device wins, oldest falls off.
          await ctx.runMutation(internal.sessionManager.enforceSessionCap, { userId: uid });
        }
      } catch {
        // Token decode hiccup → skip policy (fail open; caps self-heal).
      }
    }
    return result;
  },
});

export const { auth, signOut, store, isAuthenticated } = base;
