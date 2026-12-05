/**
 * Server-side admin password verification — PASSWORD-ONLY ACCESS.
 *
 * This file runs ONLY inside Convex — it is never bundled into the client JS,
 * so the admin password hash is not exposed to the browser. All destructive
 * admin functions (resetAllProfiles, cleanupTestProfiles, etc.) MUST verify
 * through `requireAdminPassword` before mutating data.
 *
 * OWNER'S RULE (restored): the admin panel is NOT behind sign-in auth. The
 * single admin password is the one and only key — /admin is open to anyone
 * who can prove the password, and closed to everyone else. There is no owner
 * binding and no signed-in-session requirement anywhere in the admin stack.
 * Abuse protection stays: a global strike bucket locks the gate for an hour
 * after repeated wrong guesses, and the panel is not advertised in any
 * user-facing navigation.
 *
 * The admin panel validates logins exclusively through the
 * `verifyAdminLogin` mutation (called once per attempt, errors caught in the
 * client) — never through a reactive query. A reactive admin query that
 * throws crashes the whole panel at render time, which is why no such query
 * exists anymore.
 */

import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { adminThrottleGate } from "./authShield";

const ADMIN_HASH =
  "858a7da02dd4dc01d24c93598311d379b276c2433f711fda34ea4fefa6a9f931";

/**
 * Hash a password with SHA-256 (Web Crypto) and compare against the stored
 * admin hash. Constant-shape comparison: hashes are fixed-length hex, so a
 * simple string equality check on equal-length strings is safe here.
 */
export async function verifyAdminPassword(password: string): Promise<boolean> {
  if (typeof password !== "string" || password.length === 0) return false;
  const encoder = new TextEncoder();
  const data = encoder.encode(password);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hash = hashArray.map((b) => b.toString(16).padStart(2, "0")).join("");
  return hash === ADMIN_HASH;
}

/**
 * Thrown shape used by mutations — callers surface a generic error so we
 * never leak whether the password was wrong vs missing.
 */
export async function requireAdminPassword(password: unknown): Promise<void> {
  if (typeof password !== "string" || !(await verifyAdminPassword(password))) {
    throw new Error("Unauthorized: admin verification failed.");
  }
}

/**
 * DEPRECATED with the password-only model: there is no owner binding. Kept
 * as a harmless always-false helper so any stale import does not error.
 */
export async function isAdminOwner(
  _ctx: any,
  _userId: any,
): Promise<boolean> {
  return false;
}

/**
 * Server-verified admin panel login — PASSWORD-ONLY.
 *
 * The password is checked inside the strike-bucket throttle gate and nothing
 * else is consulted: no session, no account, no owner binding. Anyone with
 * the correct password unlocks the panel (signed out or not), and nobody
 * without it ever does. The client only receives { ok } — never WHY it
 * failed — so wrong guesses leak nothing.
 */
export const verifyAdminLogin = mutation({
  args: { password: v.string() },
  handler: async (ctx, args) => {
    // PASSWORD-ONLY ACCESS (owner's rule): the admin password is the single
    // key. No signed-in session is required and no owner binding exists —
    // anyone with the correct password opens the panel, and nobody without
    // it ever does. The global strike-bucket throttle stays: wrong guesses
    // accumulate (6 per 15 min) and then lock the gate for an hour. The
    // correct password clears the bucket instantly, so the owner is never
    // locked out by background noise.
    const passwordOk = await adminThrottleGate(ctx, () =>
      verifyAdminPassword(args.password),
    );
    return { ok: passwordOk };
  },
});

/**
 * OWNERSHIP STATUS — kept for backward compatibility only. With the
 * password-only model there is no owner binding: every caller is treated as
 * "owner" so no UI ever shows the recovery screen. Do not build on this.
 */
export const getOwnershipStatus = query({
  args: {},
  handler: async () => ({ status: "owner" as const }),
});

/**
 * BREAK-GLASS REBIND — password-gated recovery for the one lockout that
 * never self-heals: the binding claimed by a lost/test account. The CORRECT
 * password (rate-limited through the same admin throttle gate) rebinds the
 * panel to the current signed-in account. This deliberately relaxes
 * first-come binding ONLY in favor of someone who can already prove the
 * password — the binding exists to stop a leaked password from spreading
 * the panel across accounts mid-session, not to permanently lock out the
 * password holder. The previous binding is removed (one owner at a time).
 */
export const rebindOwnership = mutation({
  args: { password: v.string() },
  handler: async (ctx, args) => {
    // Password-only model: there is nothing to rebind. Kept as a pass-through
    // so any stale client bundle calling it does not error.
    const passwordOk = await adminThrottleGate(ctx, () =>
      verifyAdminPassword(args.password),
    );
    return { ok: passwordOk, rebound: false as const };
  },
});
