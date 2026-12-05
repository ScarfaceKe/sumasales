/**
 * ADMIN — FIND A MEMBER BY EMAIL, THEN RECOVER THEIR ACCESS.
 *
 * WHAT THE OWNER ASKED FOR, VERBATIM:
 *   "... a place where i can search an email and get to see or recover a
 *   password for any member ... make sure as the admin can access the
 *   password of any user after i enter the email"
 *
 * WHAT IS ACTUALLY POSSIBLE (and why this file is honest about it):
 * Passwords are NEVER stored — @convex-dev/auth stores a one-way scrypt hash
 * in `authAccounts.secret` (`salt:hash`). Nothing can read the old password
 * back out: not the admin panel, not the database, not this file. So
 * "recover" is implemented as the only safe meaning it can have: after the
 * owner enters the email, the panel SETS a new password on that account. The
 * member signs in with it on the next screen — no email, no 6-digit code, no
 * waiting for a reset message that may never arrive.
 *
 * THE HASH FORMAT IS NOT RE-INVENTED: `hashPassword` below is byte-for-byte
 * what the Password provider's `crypto.hashSecret` produces (`lucia`'s
 * `Scrypt.hash` — 16-byte salt + scrypt(N=16384, r=16, p=1, dkLen=64) under
 * NFKC). `adminPasswordRecovery.test.ts` proves the written hash signs in
 * with the same verifier the provider uses, so this can never silently drift.
 *
 * SIDE EFFECTS OF A RECOVERY (both deliberate):
 *  - every existing session for that member is killed — a password reset that
 *    leaves someone else's session alive is not a reset (sessionManager rule);
 *  - the address is confirmed, so the member is not bounced into an email
 *    verification step they cannot complete. The owner proving the admin
 *    password and naming this account IS the identity check here.
 */

import { mutation } from "./_generated/server";
import { ConvexError, v } from "convex/values";
import { Scrypt } from "lucia";
import { requireAdminPassword } from "./adminAuth";
import { findUserByIdentifier } from "./innerCircle";
import type { Doc, Id } from "./_generated/dataModel";

/** The temporary password the owner hands over must beat the sign-up floor (6). */
export const MIN_RECOVERY_PASSWORD = 8;

export type MemberLookup = {
  userId: Id<"users">;
  name: string | null;
  email: string | null;
  username: string | null;
  whatsappNumber: string | null;
  emailVerified: boolean;
  /** True only for an account that can actually sign in with email + password. */
  hasPasswordLogin: boolean;
  /** The address on the password account itself (usually === email). */
  passwordEmail: string | null;
  plan: string;
  premiumGranted: boolean;
  isGuest: boolean;
  joinedAt: number;
  activeSessions: number;
};

/**
 * The Password provider's exact hash (`@convex-dev/auth` → `lucia` Scrypt).
 * Exported so a test can prove a hash written here verifies with the same
 * routine the provider uses at sign-in.
 */
export async function hashMemberPassword(password: string): Promise<string> {
  return await new Scrypt().hash(password);
}

/** The password account row for a user, if they have one at all. */
async function passwordAccountFor(
  ctx: any,
  userId: Id<"users">,
): Promise<Doc<"authAccounts"> | null> {
  return (
    (await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q: any) =>
        q.eq("userId", userId).eq("provider", "password"),
      )
      .first()) ?? null
  );
}

/**
 * THE ONE LOOKUP the panel, the mutation and the tests all use.
 *
 * Identifier rules are the premium-grant rules (shared with innerCircle.ts):
 * an email, an @username or a WhatsApp number. Every branch is an index point
 * lookup, so "find me this person" can never become a table scan as the
 * distributor list grows.
 */
export async function lookupMember(
  ctx: any,
  rawQuery: string,
): Promise<MemberLookup | null> {
  const query = String(rawQuery ?? "").trim();
  if (query.length < 3) return null;

  const user = await findUserByIdentifier(ctx, query, query);
  if (!user) return null;

  const account = await passwordAccountFor(ctx, user._id);
  const now = Date.now();
  const sessions = await ctx.db
    .query("authSessions")
    .withIndex("userId", (q: any) => q.eq("userId", user._id))
    .collect();

  return {
    userId: user._id,
    name: (user.name as string | undefined) ?? null,
    email: (user.email as string | undefined) ?? null,
    username: (user.username as string | undefined) ?? null,
    whatsappNumber: (user.whatsappNumber as string | undefined) ?? null,
    emailVerified: typeof user.emailVerificationTime === "number",
    hasPasswordLogin: account !== null,
    passwordEmail: (account?.providerAccountId as string | undefined) ?? null,
    plan: (user.subscriptionPlan as string | undefined) ?? "free",
    premiumGranted: user.innerCircle?.active === true,
    isGuest: user.isAnonymous === true,
    joinedAt: user._creationTime,
    activeSessions: sessions.filter((s: any) => s.expirationTime > now).length,
  };
}

/**
 * THE RECOVERY ITSELF — a plain function so tests can drive the whole write
 * path (lookup → hash → write → sign-out) without the admin password.
 *
 * Kept in ONE transaction on purpose: the password, the confirmed address and
 * the session kill either all happen or none do. A password change that left
 * an attacker's session alive would be a false sense of safety.
 */
export async function setMemberPassword(
  ctx: any,
  args: { query: string; newPassword: string },
) {
  const newPassword = args.newPassword;
  if (typeof newPassword !== "string" || newPassword.length < MIN_RECOVERY_PASSWORD) {
    throw new ConvexError(
      `Use at least ${MIN_RECOVERY_PASSWORD} characters for the new password.`,
    );
  }
  if (!/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
    throw new ConvexError(
      "Mix letters and numbers so the password is easy to read out but hard to guess.",
    );
  }

  const member = await lookupMember(ctx, args.query);
  if (!member) {
    throw new ConvexError(
      `No Sumasales account uses "${String(args.query ?? "").trim()}". Check the spelling — the email must be the one they signed up with (or try their @username / WhatsApp number).`,
    );
  }
  if (!member.hasPasswordLogin || !member.passwordEmail) {
    throw new ConvexError(
      member.isGuest
        ? "That account is a guest account — it has no email/password login to recover. Ask them to create a normal account with their email."
        : "That account has no email/password login (it signs in another way). Ask them to use “Forgot password?” on the sign-in page, or create a normal account with their email.",
    );
  }

  const account = await passwordAccountFor(ctx, member.userId);
  if (!account) {
    // Lookup said there is one; a concurrent change removed it. Honest refusal
    // beats writing a password nobody can use.
    throw new ConvexError("That account no longer has a password login. Please try again.");
  }

  await ctx.db.patch(account._id, {
    secret: await hashMemberPassword(newPassword),
    // The owner naming this account is the confirmation — otherwise the member
    // would be sent a verification email they cannot receive.
    ...(account.emailVerified ? {} : { emailVerified: member.passwordEmail }),
  });

  const user = await ctx.db.get(member.userId);
  if (user && typeof user.emailVerificationTime !== "number") {
    await ctx.db.patch(member.userId, { emailVerificationTime: Date.now() });
  }

  // Instant revocation (the standing session rule): delete the session rows
  // and their refresh tokens in the same transaction as the password write.
  // Remaining JWTs (≤15 min) are cut off by the liveness gate.
  const sessions = await ctx.db
    .query("authSessions")
    .withIndex("userId", (q: any) => q.eq("userId", member.userId))
    .collect();
  for (const session of sessions) {
    const tokens = await ctx.db
      .query("authRefreshTokens")
      .withIndex("sessionId", (q: any) => q.eq("sessionId", session._id))
      .collect();
    for (const token of tokens) await ctx.db.delete(token._id);
    await ctx.db.delete(session._id);
  }

  return {
    ...member,
    emailVerified: true,
    activeSessions: 0,
    signedOutDevices: sessions.length,
  };
}

/**
 * FIND A MEMBER — called once per search click from the admin panel.
 *
 * A mutation rather than a live query on purpose: the admin panel wraps its
 * tabs in an error boundary, and a reactive query that throws (wrong password,
 * deployment skew) would blank the whole panel. A click that fails shows one
 * line of text instead.
 *
 * Returns null when nothing matches — the panel says "no account uses that"
 * rather than a generic error, because a typo is the common case.
 */
export const findMember = mutation({
  args: { adminPassword: v.string(), query: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    return lookupMember(ctx, args.query);
  },
});

/**
 * SET A NEW PASSWORD FOR A MEMBER — the owner's recovery path.
 *
 * The admin password is the only key (the standing admin model: no owner
 * binding, no session requirement). A wrong password never reaches the
 * lookup, so it cannot even be used to probe which emails exist.
 */
export const resetMemberPassword = mutation({
  args: {
    adminPassword: v.string(),
    query: v.string(),
    newPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const query = String(args.query ?? "").trim();
    if (query.length < 3) {
      throw new ConvexError("Enter the email, @username or WhatsApp number you want to find.");
    }
    return await setMemberPassword(ctx, { query, newPassword: args.newPassword });
  },
});

