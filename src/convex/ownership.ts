/**
 * OWNERSHIP GUARDS.
 *
 * A Convex document id is not a secret. Any id that reaches a browser through
 * a list query can be posted straight back to a public mutation, so "the id was
 * hard to guess" is not a permission check — and a mutation that trusts a
 * client-supplied id without asking who owns the row is an IDOR.
 *
 * These two helpers are the whole policy:
 *   requireUser  — who is calling (fails closed when nobody is signed in)
 *   assertOwner  — is this row theirs (fails closed when it is not theirs)
 *
 * `ownershipGuard.test.ts` fails the build if a public mutation touching a
 * user-owned table grows a new way around them.
 */
import type { Doc, Id } from "./_generated/dataModel";
import { getAuthUserId } from "@convex-dev/auth/server";

/** The signed-in user, or a thrown error. Never returns null. */
export async function requireUser(ctx: any): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("Not authenticated");
  return userId;
}

/**
 * The row, or a thrown error — and only if `userId` owns it.
 *
 * Returns the row so call sites can read fields off it without a second
 * `ctx.db.get`.
 */
export async function requireOwned<T extends { userId: Id<"users"> }>(
  ctx: { db: { get: (id: any) => Promise<any> } },
  id: Id<any>,
  userId: Id<"users">,
  notFoundMessage = "Not found",
): Promise<T> {
  const row = (await ctx.db.get(id)) as T | null;
  if (!row) throw new Error(notFoundMessage);
  if (row.userId !== userId) {
    // Deliberately the same shape as "not found": confirming that an id exists
    // but belongs to someone else is a free directory of other people's rows.
    throw new Error(notFoundMessage);
  }
  return row;
}

/** Convenience for the common `Doc<"table">` case. */
export function ownedDoc<T extends { userId: Id<"users"> }>(
  row: Doc<any> | null,
  userId: Id<"users">,
  notFoundMessage = "Not found",
): T {
  if (!row || row.userId !== userId) throw new Error(notFoundMessage);
  return row as unknown as T;
}
