/**
 * EDGE SHIELD — auth throttles for the two password paths.
 *
 * WHERE THE ATTACKS ACTUALLY ARRIVE (verified against the installed libs):
 *
 *  • `signIn("password", …)` / password reset / "resend code" all run as the
 *    `auth:signIn` ACTION over the WebSocket function protocol (@convex-dev/auth
 *    react client calls `client.unauthenticatedCall("auth:signIn", …)`).
 *    No HTTP route, no headers, no IP → an IP limiter can never see them.
 *    The one deterministic signal there is the TARGETED ACCOUNT.
 *
 *  • `verifyAdminLogin` (admin panel gate) and `passwordLogin.verifyPassword`
 *    (pre-check before the client triggers signIn) are ordinary mutations.
 *    The admin gate is a single shared secret → a GLOBAL strikes bucket is
 *    the honest model: 200 guesses/min burns the bucket and earns an hour
 *    of silence, while the owner's correct password always clears the
 *    bucket instantly (never locked out of their own panel by noise).
 *
 * HOW IT PLUGS IN:
 *  - Throttles here are plain functions taking (ctx, …) — called from inside
 *    mutations/actions, which DO have ctx. (The Password provider's
 *    crypto.verifySecret hook receives NO ctx, so the guard lives at our
 *    own functions + at the auth:signIn action boundary.)
 *  - auth.ts wraps the Password provider's crypto.verifySecret to ALSO
 *    check the per-account bucket at the final scrypt verify step (defense
 *    in depth for anything that reaches the provider directly).
 *  - verifyAdminLogin / verifyPassword call adminThrottleGate /
 *    accountThrottleGate before doing any password work.
 *
 * EVERY GUARD FAILS OPEN on internal errors (a shield bug must never make
 * sign-in impossible) EXCEPT the deliberate "Too many attempts" throw,
 * which IS the rate limit doing its job.
 */

import { internal } from "./_generated/api";

/** Verifications per targeted account per window (covers signIn + reset attempts). */
const ACCOUNT_MAX_PER_WINDOW = 8;
const ACCOUNT_WINDOW_MS = 60_000;
/** When an account bucket blows its cap, verification is refused this long. */
const ACCOUNT_LOCK_MS = 5 * 60_000;

/** Admin wrong-password strikes allowed before the panel locks. */
const ADMIN_MAX_STRIKES = 6;
/** Each strike decays after this long. */
const ADMIN_STRIKE_TTL_MS = 15 * 60_000;
/** Lock duration once over the strike cap. */
const ADMIN_LOCK_MS = 60 * 60_000;

/**
 * Throws "Too many attempts" when the per-account bucket is over its cap.
 * Bucket key = one-way hash of the stored credential hash → unique per
 * account, never stores the email or any password material. An attacker
 * stuffing one account is stopped no matter how many IPs they rotate.
 * Call from verifyAdminLogin-style mutations BEFORE any crypto work.
 */
export async function accountThrottleGate(
  ctx: any,
  storedHash: string,
  kind = "acct",
): Promise<void> {
  try {
    const now = Date.now();
    const bucket = `${kind}:${(await lightHash(storedHash)).slice(0, 32)}`;
    const row = (await ctx.runQuery(internal.edgeShield.getAuthBucket, {
      bucket,
    })) as { hits: number[]; lockedUntil?: number } | null;

    if (row?.lockedUntil && row.lockedUntil > now) {
      throw new Error("Too many attempts. Try again in a few minutes.");
    }
    const hits = (row?.hits ?? []).filter((t) => now - t < ACCOUNT_WINDOW_MS);
    if (hits.length >= ACCOUNT_MAX_PER_WINDOW) {
      await ctx.runMutation(internal.edgeShield.lockAuthBucket, {
        bucket,
        lockMs: ACCOUNT_LOCK_MS,
      });
      throw new Error("Too many attempts. Try again in a few minutes.");
    }
    hits.push(now);
    await ctx.runMutation(internal.edgeShield.bumpAuthBucket, {
      bucket,
      hits: hits.slice(-ACCOUNT_MAX_PER_WINDOW * 2),
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("Too many attempts")) throw err;
    // Fail open on internal errors — a shield bug must not lock every user out.
  }
}

/**
 * Global failures-only strike gate for the admin panel password.
 *  - Correct password → clears the bucket and returns the base result.
 *  - Wrong password   → records a strike, returns the base result.
 *  - Bucket over cap  → throws BEFORE the stored-hash comparison runs
 *                       (cheap refusal; the 200/min stuffing run dies here).
 */
export async function adminThrottleGate(
  ctx: any,
  baseVerify: () => Promise<boolean>,
): Promise<boolean> {
  const bucket = "adm:global";
  try {
    const now = Date.now();
    const row = (await ctx.runQuery(internal.edgeShield.getAuthBucket, {
      bucket,
    })) as { hits: number[]; lockedUntil?: number } | null;

    if (row?.lockedUntil && row.lockedUntil > now) {
      throw new Error("Too many admin attempts. Locked for an hour.");
    }

    const strikes = (row?.hits ?? []).filter((t) => now - t < ADMIN_STRIKE_TTL_MS);
    if (strikes.length >= ADMIN_MAX_STRIKES) {
      await ctx.runMutation(internal.edgeShield.lockAuthBucket, {
        bucket,
        lockMs: ADMIN_LOCK_MS,
      });
      throw new Error("Too many admin attempts. Locked for an hour.");
    }

    const ok = await baseVerify();
    if (ok) {
      // Success wipes the strike history — the owner is never punished
      // for background noise against their own panel.
      await ctx.runMutation(internal.edgeShield.bumpAuthBucket, { bucket, hits: [] });
      return true;
    }
    await ctx.runMutation(internal.edgeShield.bumpAuthBucket, {
      bucket,
      hits: [...strikes, now].slice(-ADMIN_MAX_STRIKES * 2),
    });
    return false;
  } catch (err) {
    if (err instanceof Error && err.message.includes("Too many admin attempts")) throw err;
    // Internal error mid-flight → fail open to the plain verification.
    return baseVerify();
  }
}

/**
 * Light one-way hash for bucket keys. NOT a security primitive — just keeps
 * keys short and opaque (never store emails/password material as keys).
 */
async function lightHash(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const buf = await crypto.subtle.digest("SHA-256", data as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
