/**
 * PREMIUM ACCESS — owner-granted, by email (replaces the Inner Circle codes).
 *
 * OWNER'S RULE, VERBATIM:
 *   "get rid of the inner circle code ... replaced with a part where in my
 *   admin i can enter an email and after i enter this email they will use
 *   premium as long as i entered their email ... no system is going to
 *   generate any code any more."
 *
 * So there is exactly ONE way premium is granted for free:
 *
 *   Admin panel → Premium access → enter the email the distributor signed up
 *   with → that account runs Premium until the owner removes it.
 *
 * There are no invite codes, no code generation, no 15-minute windows, no
 * redemption surfaces, no hashes and no leak alerts. Nothing in this module
 * (or anywhere else) can mint a code.
 *
 * The grant lives in `users.innerCircle` — the field name is kept so every
 * existing premium gate keeps working unchanged (premiumGrant, resolveTier,
 * storeAI, the TikTok quota, the scheduler). It now simply means "the owner
 * granted premium access to this email"; `active` is the on/off switch the
 * admin panel flips.
 *
 * The 2-key Zernio architecture is untouched: a granted account connects its
 * OWN Instagram/Facebook key and its own TikTok key. Nobody pays Zernio.
 */

import { v, ConvexError } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as sms.ts / storeAI.ts / zernioConnect.ts.
const internal = _internal as any;
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAdminPassword } from "./adminAuth";
import type { Id } from "./_generated/dataModel";

// ─── Small helpers ──────────────────────────────────────────────────────────

/** Emails are stored lowercased by the auth layer; match that exactly. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

/**
 * THE OWNER'S MASTER SWITCH.
 *
 * ON  → every email in the grant list runs Premium for free.
 * OFF → nobody gets Premium for free. The grants are PARKED, never deleted, so
 *       switching back ON restores exactly the same people.
 *
 * A missing row (or a deployment that predates the switch) reads as ON, so
 * nothing silently loses access on the day this ships.
 */
export async function freePremiumEnabled(ctx: any): Promise<boolean> {
  const settings = await ctx.db.query("platformSettings").first();
  return settings?.freePremiumAccess !== false;
}

/**
 * Paste-a-list parsing: newlines, commas, semicolons and spaces all separate
 * addresses, so the owner can paste straight out of a spreadsheet or an email
 * thread. Duplicates collapse, junk without an "@" is dropped, and the order
 * the owner pasted is preserved (their list reads back the same way).
 */
export function parseEmailList(raw: string | string[]): string[] {
  const source = Array.isArray(raw) ? raw : [raw];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const chunk of source) {
    for (const piece of String(chunk ?? "").split(/[\s,;]+/)) {
      const email = normalizeEmail(piece);
      if (!email.includes("@") || email.length < 5 || seen.has(email)) continue;
      seen.add(email);
      out.push(email);
    }
  }
  return out;
}

/**
 * The same paste, but each item may be an EMAIL, an @USERNAME or a WHATSAPP
 * NUMBER — the three things an owner actually has for a distributor. Junk is
 * still dropped (a bare word is kept only because it could be a username; the
 * grant returns `no_account` if it is not, so nothing is granted by accident).
 */
export function parseAccessList(raw: string | string[]): string[] {
  const source = Array.isArray(raw) ? raw : [raw];
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (piece: string) => {
    const item = piece.trim();
    if (item.length < 3 || seen.has(item.toLowerCase())) return;
    const usable =
      item.includes("@") || looksLikePhone(item) || /^[A-Za-z0-9._-]+$/.test(item);
    if (!usable) return;
    seen.add(item.toLowerCase());
    out.push(item);
  };
  for (const chunk of source) {
    // Lines and commas separate items FIRST, so a number the owner typed with
    // spaces ("0712 345 678") stays ONE identifier instead of three tokens.
    for (const line of String(chunk ?? "").split(/[\n,;]+/)) {
      const item = line.trim();
      if (!item) continue;
      if (looksLikePhone(item)) {
        push(item);
        continue;
      }
      for (const piece of item.split(/\s+/)) push(piece);
    }
  }
  return out;
}

/** One paste is one transaction — bounded so the panel can never time out. */
export const MAX_EMAILS_PER_GRANT = 50;

/** Does this look like a phone number rather than an email/username? */
export function looksLikePhone(raw: string): boolean {
  const text = String(raw ?? "").trim();
  if (!text || text.includes("@")) return false;
  if (!/^[+\d][\d\s().-]*$/.test(text)) return false;
  return text.replace(/[^0-9]/g, "").length >= 9;
}

/**
 * The stored shapes one WhatsApp number can legitimately have (the schema
 * keeps whatever the distributor typed at signup: "+254712345678",
 * "254712345678" or "0712345678"). All three are tried, so the owner can type
 * the number any way they know it.
 */
export function phoneCandidates(raw: string): string[] {
  const digits = String(raw ?? "").replace(/[^0-9]/g, "");
  if (digits.length < 9) return [];
  const intl = digits.startsWith("0")
    ? `254${digits.slice(1)}`
    : digits.startsWith("254")
      ? digits
      : digits.length === 9
        ? `254${digits}`
        : digits;
  const local = intl.startsWith("254") ? `0${intl.slice(3)}` : null;
  return [...new Set([`+${intl}`, intl, ...(local ? [local] : [])])];
}

/** `@Brian_Tom` → `brian_tom` (the username column is stored lowercase). */
export function normalizeUsername(raw: string): string {
  return String(raw ?? "").trim().replace(/^@+/, "").toLowerCase();
}

/**
 * What the owner typed: an email, a phone number or a username.
 *
 * Order matters: a leading "@" is always a USERNAME (an email never starts
 * with one), and digits/phone punctuation is always a NUMBER. Only what is
 * left counts as an email — which is why "@dr_cathy" cannot be mistaken for an
 * address and sent to the email index.
 */
export type AccessIdentifierKind = "email" | "phone" | "username";

export function classifyIdentifier(raw: string): AccessIdentifierKind {
  const text = String(raw ?? "").trim();
  if (text.startsWith("@")) return "username";
  if (looksLikePhone(text)) return "phone";
  if (text.includes("@")) return "email";
  return "username";
}

/**
 * Prefer the account the distributor actually uses when one identifier matches
 * more than one row (someone who signed up twice). The one with a WhatsApp
 * number on file — the number the digest goes to — is the real account.
 */
function preferLiveAccount<T extends { whatsappNumber?: string; _creationTime?: number }>(
  rows: T[],
): T | null {
  if (rows.length === 0) return null;
  return [...rows].sort((a, b) => {
    const aw = a.whatsappNumber ? 1 : 0;
    const bw = b.whatsappNumber ? 1 : 0;
    if (aw !== bw) return bw - aw;
    return (b._creationTime ?? 0) - (a._creationTime ?? 0);
  })[0];
}

/**
 * FIND THE ACCOUNT the owner means — by EMAIL, @USERNAME or WHATSAPP NUMBER.
 *
 * The owner's rule is "I enter it and they get premium, no excuses". Plenty of
 * distributors signed up with a username and a phone and never an email, so an
 * email-only lookup left real people ungrantable (and un-revocable: the member
 * list's buttons were disabled for them). Every branch is an INDEX point
 * lookup — no table scan, no fuzzy matching, and no way to hit the wrong
 * person.
 */
export async function findUserByIdentifier(ctx: any, identifier: string, typed?: string) {
  const text = String(identifier ?? "").trim();
  const asTyped = String(typed ?? "").trim();
  const kind = classifyIdentifier(asTyped || text);

  if (kind === "email") {
    // The auth layer lowercases emails; the as-typed candidate covers a legacy
    // row written before it did.
    const candidates = [...new Set([normalizeEmail(text), asTyped].filter(Boolean))];
    for (const candidate of candidates) {
      const rows = await ctx.db
        .query("users")
        .withIndex("email", (q: any) => q.eq("email", candidate))
        .take(10);
      const found = preferLiveAccount(rows);
      if (found) return found;
    }
    return null;
  }

  for (const candidate of [...phoneCandidates(text), ...phoneCandidates(asTyped)]) {
    const found = await ctx.db
      .query("users")
      .withIndex("by_whatsapp", (q: any) => q.eq("whatsappNumber", candidate))
      .first();
    if (found) return found;
  }

  const usernames = [
    ...new Set(
      [normalizeUsername(text), text, normalizeUsername(asTyped), asTyped].filter(Boolean),
    ),
  ];
  for (const candidate of usernames) {
    const found = await ctx.db
      .query("users")
      .withIndex("by_username", (q: any) => q.eq("username", candidate))
      .first();
    if (found) return found;
  }
  return null;
}

async function applyGrant(
  ctx: any,
  email: string,
  active: boolean,
  typed?: string,
  freeAccessEnabled = true,
) {
  const user = await findUserByIdentifier(ctx, email, typed);
  if (!user) {
    return { ok: false as const, reason: "no_account" as const };
  }
  return await applyGrantToUser(ctx, user, email, active, freeAccessEnabled);
}

/**
 * The grant itself, by the ACCOUNT rather than the email.
 *
 * Email lookup is right for the admin panel (the owner types an address), but
 * it is ambiguous when one address owns two rows — a distributor who signed up
 * twice has two accounts, and `.first()` grants whichever the index returns.
 * Server-side flows that mean a specific account (re-grant after support, a
 * backfill, a CLI call) pass the user id so premium lands on the account that
 * actually holds the connections and the agent.
 */
async function applyGrantToUser(
  ctx: any,
  user: any,
  email: string,
  active: boolean,
  freeAccessEnabled = true,
) {
  // THE SWITCH WINS: with free Premium OFF an email can still be invited, but
  // the grant is PARKED — no gate anywhere reads this account as Premium until
  // the owner turns free access back on.
  const grantActive = active && freeAccessEnabled;
  const parked = active && !freeAccessEnabled;
  const wasActive = user.innerCircle?.active === true;
  // The audit log must not claim someone was on "free" when they actually pay
  // for Basic/Premium. Granting records the upgrade; removing records the plan
  // they fall back to (their paid plan stays exactly as it was).
  const currentPlan = user.subscriptionPlan ?? "free";
  const now = Date.now();
  await ctx.db.patch(user._id, {
    innerCircle: {
      // First grant starts the clock; revoke/re-grant never rewrites history.
      memberIdSince: user.innerCircle?.memberIdSince ?? now,
      active: grantActive,
      // A parked invite is remembered so the switch can restore it later; an
      // explicit grant or removal clears the parking flag for good.
      suspendedByOwner: parked,
      // Legacy flag from the retired master-key lane — always false.
      masterKey: false,
    },
  });

  // Audit trail: same table the trial/subscription lifecycle uses. A repeat
  // click that changes nothing writes nothing — the ledger records events,
  // not noise.
  // A brand-new parked invite changes no premium state, but it IS an event the
  // owner made — record it so the ledger can answer "who did I invite?".
  const changed =
    wasActive !== grantActive || (parked && user.innerCircle === undefined);
  if (changed) {
    await ctx.db.insert("subscriptionLogs", {
      userId: user._id,
      action: grantActive
        ? "premium_access_granted"
        : parked
          ? "premium_access_paused"
          : "premium_access_removed",
      previousPlan: wasActive ? "premium" : currentPlan,
      newPlan: grantActive ? "premium" : currentPlan,
      timestamp: now,
      reason: parked
        ? `Owner invited ${email} while free Premium access was switched OFF — grant parked`
        : `Owner ${grantActive ? "granted" : "removed"} premium access by email (${email})`,
    });
  }

  // REAL TIME, NOT "NEXT SWEEP": a grant must change what the system DOES,
  // not just the badge. Plan this account immediately (Premium slots: TikTok,
  // reels, stories), run the welcome sweep for a newly-unlocked TikTok, and
  // re-arm the store/comments lane. All guarded — automation failing must
  // never roll back the grant itself.
  if (grantActive && changed) {
    try {
      await ctx.scheduler.runAfter(0, internal.postPlanner.planPage, {
        onlyUserId: user._id,
      });
    } catch (schedError) {
      console.error("premium grant scheduling failed:", schedError);
    }
    try {
      await ctx.scheduler.runAfter(0, internal.welcomePosts.ensureUserSweep, {
        userId: user._id,
      });
    } catch (welcomeError) {
      console.error("premium grant welcome sweep failed:", welcomeError);
    }
  }

  // Removing access closes their connected Zernio accounts so nothing keeps
  // posting on a plan they no longer have. Re-granting does not auto-open
  // them — the distributor reconnects deliberately. The store campaign sync
  // runs BOTH ways so a removed account stops engaging immediately.
  try {
    await ctx.scheduler.runAfter(0, internal.storeAI.syncOpenReplyCampaigns, {
      userId: user._id,
    });
  } catch (campaignError) {
    console.error("premium access campaign sync failed:", campaignError);
  }

  if (!active && !parked) {
    const rows = await ctx.db
      .query("zernioAccounts")
      .withIndex("by_user", (q: any) => q.eq("userId", user._id))
      .collect();
    for (const row of rows) {
      if (row.isActive) await ctx.db.patch(row._id, { isActive: false });
    }
  }

  return {
    ok: true as const,
    userId: user._id as Id<"users">,
    name: user.name ?? null,
    email: user.email ?? email,
    wasActive,
    active: grantActive,
    paused: parked,
    changed,
  };
}

// ─── Admin: the one grant/revoke surface ────────────────────────────────────

export const setPremiumAccessByEmail = mutation({
  args: {
    adminPassword: v.string(),
    email: v.string(),
    active: v.boolean(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const identifier = args.email.trim();
    if (!identifier || identifier.length < 3) {
      throw new ConvexError(
        "Enter the email, username or WhatsApp number on their Sumasales account.",
      );
    }

    const result = await applyGrant(
      ctx,
      identifier,
      args.active,
      args.email,
      await freePremiumEnabled(ctx),
    );
    if (!result.ok) {
      throw new ConvexError(
        `No Sumasales account uses ${identifier}. Enter the email, username or WhatsApp number they signed up with — premium can only be granted to an account that exists.`,
      );
    }
    return result;
  },
});

/**
 * Internal twin, used by tests and future server flows. It deliberately
 * returns `no_account` instead of throwing so callers decide the wording.
 */
/** Internal: grant/revoke premium access for an EXACT account id. */
export const _setPremiumAccessByUserId = internalMutation({
  args: { userId: v.id("users"), active: v.boolean() },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return { ok: false as const, reason: "no_account" as const };
    const freeAccessEnabled = await freePremiumEnabled(ctx);
    return await applyGrantToUser(ctx, user, user.email ?? "(no email)", args.active, freeAccessEnabled);
  },
});

export const _setPremiumAccessByEmail = internalMutation({
  args: { email: v.string(), active: v.boolean() },
  handler: async (ctx, args) =>
    applyGrant(
      ctx,
      normalizeEmail(args.email),
      args.active,
      args.email,
      await freePremiumEnabled(ctx),
    ),
});

/**
 * MANY EMAILS, ONE CLICK — what the owner asked for: "I open it and it asks me
 * to fill in the emails I want". Paste the list, get a per-address verdict, so
 * a typo is visible instead of silently granting nothing.
 *
 * Nothing new is invented here: each address goes through the SAME grant path
 * as the single-email form (indexed lookup, audit log, immediate re-plan).
 */
async function grantEmailsCore(ctx: any, raw: string[], active: boolean) {
  const parsed = parseAccessList(raw);
  const emails = parsed.slice(0, MAX_EMAILS_PER_GRANT);
  // Never silently drop addresses: the panel tells the owner the rest need a
  // second paste.
  const truncated = Math.max(0, parsed.length - emails.length);
  if (emails.length === 0) {
    throw new ConvexError(
      "Paste at least one email address — separate them with a new line or a comma.",
    );
  }

  const freeAccessEnabled = await freePremiumEnabled(ctx);
  const results: {
    email: string;
    status: "granted" | "already" | "paused" | "removed" | "no_account";
    name: string | null;
  }[] = [];

  for (const email of emails) {
    const res = await applyGrant(ctx, email, active, email, freeAccessEnabled);
    if (!res.ok) {
      results.push({ email, status: "no_account", name: null });
    } else if (!active) {
      results.push({ email, status: "removed", name: res.name });
    } else if (res.paused) {
      results.push({ email, status: "paused", name: res.name });
    } else if (!res.changed) {
      results.push({ email, status: "already", name: res.name });
    } else {
      results.push({ email, status: "granted", name: res.name });
    }
  }

  const count = (status: string) => results.filter((r) => r.status === status).length;
  return {
    results,
    total: results.length,
    granted: count("granted"),
    already: count("already"),
    paused: count("paused"),
    removed: count("removed"),
    missing: count("no_account"),
    truncated,
    freePremiumAccess: freeAccessEnabled,
  };
}

export const setPremiumAccessForEmails = mutation({
  args: {
    adminPassword: v.string(),
    emails: v.array(v.string()),
    active: v.boolean(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    return await grantEmailsCore(ctx, args.emails, args.active);
  },
});

/** Internal twin — same core, no password (tests and server flows only). */
export const _grantEmails = internalMutation({
  args: { emails: v.array(v.string()), active: v.boolean() },
  handler: async (ctx, args) => grantEmailsCore(ctx, args.emails, args.active),
});

// ─── THE FREE-PREMIUM MASTER SWITCH ────────────────────────────────────────

/**
 * What the toggle shows on open: is free Premium on, who currently has it, and
 * how many grants are parked (waiting for the switch).
 */
export const getFreePremiumSwitch = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const enabled = await freePremiumEnabled(ctx);
    const activeRows = await ctx.db
      .query("users")
      .withIndex("by_inner_circle", (q) => q.eq("innerCircle.active", true))
      .take(2000);
    const pausedRows = await ctx.db
      .query("users")
      .withIndex("by_suspended_grant", (q) =>
        q.eq("innerCircle.suspendedByOwner", true),
      )
      .take(2000);

    return {
      enabled,
      grantedCount: activeRows.length,
      pausedCount: pausedRows.length,
    };
  },
});

/**
 * Flip free Premium for everybody.
 *
 * OFF parks every grant (the rows stay, the access stops) and ON restores
 * exactly the parked ones. The flag is written first, then the sweep runs, so a
 * double-click can never leave the flag and the grants disagreeing about which
 * way the switch points.
 */
export const setFreePremiumSwitch = mutation({
  args: { adminPassword: v.string(), enabled: v.boolean() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const existing = await ctx.db.query("platformSettings").first();
    if (existing) {
      await ctx.db.patch(existing._id, {
        freePremiumAccess: args.enabled,
        updatedAt: Date.now(),
      });
    } else {
      await ctx.db.insert("platformSettings", {
        // Same default the settings panel already uses when the row is missing.
        mode: "dev",
        freePremiumAccess: args.enabled,
        updatedAt: Date.now(),
      });
    }

    await ctx.scheduler.runAfter(0, internal.innerCircle._applyFreePremiumSwitch, {
      enabled: args.enabled,
    });

    return { enabled: args.enabled };
  },
});

/**
 * The sweep behind the switch. Batched and self-rescheduling: the owner may have
 * hundreds of grants, and parking them must never blow a single transaction.
 *
 * Parking reuses `active`, the one predicate every premium gate already reads —
 * so "OFF" is enforced by the same code that enforces a removal, not by a
 * second rule that could drift.
 */
export const _applyFreePremiumSwitch = internalMutation({
  args: { enabled: v.boolean() },
  handler: async (ctx, args) => {
    const PAGE = 50;
    const ROUNDS = 4; // ≤ 200 accounts per run, then reschedule
    let patched = 0;

    for (let round = 0; round < ROUNDS; round++) {
      const rows = args.enabled
        ? await ctx.db
            .query("users")
            .withIndex("by_suspended_grant", (q) =>
              q.eq("innerCircle.suspendedByOwner", true),
            )
            .take(PAGE)
        : await ctx.db
            .query("users")
            .withIndex("by_inner_circle", (q) =>
              q.eq("innerCircle.active", true),
            )
            .take(PAGE);

      if (rows.length === 0) break;
      for (const user of rows) {
        if (!user.innerCircle) continue;
        await ctx.db.patch(user._id, {
          innerCircle: {
            ...user.innerCircle,
            active: args.enabled,
            suspendedByOwner: !args.enabled,
          },
        });
        // Same follow-through a single removal does: the store/comment lane is
        // re-synced so a switch OFF stops the Premium-only replies too, not
        // just the badge. Guarded — a failed sync never rolls back the switch.
        try {
          await ctx.scheduler.runAfter(0, internal.storeAI.syncOpenReplyCampaigns, {
            userId: user._id,
          });
        } catch (syncError) {
          console.error("free premium switch sync failed:", syncError);
        }
        patched += 1;
      }
    }

    // More left? Hand the rest to the next run instead of risking a timeout.
    const remaining = args.enabled
      ? await ctx.db
          .query("users")
          .withIndex("by_suspended_grant", (q) =>
            q.eq("innerCircle.suspendedByOwner", true),
          )
          .first()
      : await ctx.db
          .query("users")
          .withIndex("by_inner_circle", (q) =>
            q.eq("innerCircle.active", true),
          )
          .first();

    if (remaining) {
      await ctx.scheduler.runAfter(0, internal.innerCircle._applyFreePremiumSwitch, {
        enabled: args.enabled,
      });
    }

    return { enabled: args.enabled, patched, more: !!remaining };
  },
});

// ─── Member self-service (status only — no code entry anywhere) ────────────

/** "Do I have owner-granted premium access?" — display only. */
export const getMyMembership = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    if (!user?.innerCircle?.active) return { active: false as const };
    return {
      active: true as const,
      memberSince: user.innerCircle.memberIdSince,
    };
  },
});

// ─── Live checks used by the Zernio / premium lanes (unchanged contract) ───

/** Cheap membership check for the connect/publish/webhook lanes. */
export const _isInnerCircleMember = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    return !!user?.innerCircle?.active;
  },
});

/**
 * LEGACY NO-OP: the KES 1,000 third-platform add-on was retired and the
 * per-code platform cap no longer exists. Kept so historical callers compile.
 */
export const _enforcePlatformCap = internalMutation({
  args: { userId: v.id("users") },
  handler: async () => ({ ok: true as const, capped: 0 }),
});

// ─── Admin panel data: who has premium access right now ────────────────────

export const getAdminOverview = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    // Index walk, not a full users scan: active grants first, then the small
    // suspended set so the owner can restore or fully re-grant.
    const ACTIVE_CAP = 2000;
    const SUSPENDED_CAP = 100;
    const activeRows = await ctx.db
      .query("users")
      .withIndex("by_inner_circle", (q) => q.eq("innerCircle.active", true))
      .take(ACTIVE_CAP);
    const suspendedRows = await ctx.db
      .query("users")
      .withIndex("by_inner_circle", (q) => q.eq("innerCircle.active", false))
      .take(SUSPENDED_CAP);

    const members = [];
    for (const u of [...activeRows, ...suspendedRows]) {
      if (!u.innerCircle) continue; // index slices guarantee it; TS guard
      const rows = await ctx.db
        .query("zernioAccounts")
        .withIndex("by_user", (q) => q.eq("userId", u._id))
        .collect();
      members.push({
        userId: u._id,
        name: u.name ?? u.email ?? u.username ?? "Distributor",
        email: u.email ?? null,
        // The panel needs SOMETHING to pass back for Remove/Restore. An account
        // that signed up with a username or a phone and no email used to leave
        // both buttons disabled — the owner could not undo a grant. This is
        // the identifier the grant path accepts.
        username: u.username ?? null,
        whatsappNumber: u.whatsappNumber ?? null,
        identifier: u.email ?? u.username ?? u.whatsappNumber ?? null,
        active: u.innerCircle.active,
        paused: u.innerCircle.suspendedByOwner === true,
        grantedSince: u.innerCircle.memberIdSince,
        connectedPlatforms: rows.filter((r) => r.isActive).map((r) => r.platform),
      });
    }
    members.sort((a, b) => (b.grantedSince ?? 0) - (a.grantedSince ?? 0));

    return {
      members,
      activeCount: members.filter((m) => m.active).length,
      pausedCount: members.filter((m) => m.paused).length,
      freePremiumAccess: await freePremiumEnabled(ctx),
      membersCapped:
        activeRows.length === ACTIVE_CAP || suspendedRows.length === SUSPENDED_CAP,
    };
  },
});
