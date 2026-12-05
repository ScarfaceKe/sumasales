import { v } from "convex/values";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
} from "./_generated/server";
import { internal } from "./_generated/api";
import { requireAdminPassword } from "./adminAuth";

/**
 * PURGE ALL DISTRIBUTOR ACCOUNTS + THEIR DATA.
 *
 * The owner's test wipe: every user and everything that belongs to them, so
 * the system can be tested from a genuinely clean slate.
 *
 * ── WHY THIS IS OWNERSHIP-SCOPED, NOT BLANKET ────────────────────────────
 * The first version of this deleted EVERY row in 62 tables. That was wrong.
 * Several of those tables hold owner-level infrastructure that has nothing to
 * do with a distributor test account:
 *
 *   mediaApiKeys       createdBy = the ADMIN session. Deleting all rows would
 *                      have destroyed the owner's own API keys.
 *   zernioConnections  userId is OPTIONAL — rows with no userId are the
 *   zernioAccounts     owner's own Zernio integration, not a distributor's.
 *   (removed)      the invite-code tables are gone — no code system exists.
 *
 * So every table below names the field that links a row to a user, and a row
 * is deleted ONLY when that field points at a user being removed. Rows with no
 * owner survive untouched, and `skipped` is returned so the owner can see
 * exactly what was left alone rather than trusting a silent omission.
 *
 * ── WHY AUTH ROWS GO FIRST ───────────────────────────────────────────────
 * Convex Auth rows hang off `users` by id. Removing them after the user row
 * would leave orphans that permanently block that email from signing up
 * again — the "I deleted it but it came back" failure mode. Every auth table
 * is per-account by definition (there is no owner-level session), so all of
 * their rows go.
 *
 * PRESERVED ALWAYS: products, knowledgeBooks/knowledgeChunks (the Main Book),
 * catalogSyncRuns, platformSettings, aiCache/aiCostConfig/
 * aiCostDays, systemHeartbeats, trendingHashtags, regionalTrends,
 * competitorReports, edgeShield*.
 *
 * SECURITY: admin password only, verified server-side. The hash lives in
 * adminAuth.ts and is never shipped to the browser.
 */

/** table -> the field that links the row to an owning user. */
export const USER_OWNED_TABLES = {
  posts: "userId",
  welcomePostLedger: "userId",
  leads: "userId",
  autoReplies: "userId",
  socialAccounts: "userId",
  whatsappLinks: "userId",
  hashtagPerformance: "userId",
  hashtagWeeklySnapshots: "userId",
  smartRecommendations: "userId",
  weeklyReports: "userId",
  nurturingSchedules: "userId",
  lifecycleEvents: "userId",
  geoProfiles: "userId",
  productBundles: "userId",
  priceSyncLog: "userId",
  languageProfiles: "userId",
  distributorProducts: "userId",
  dosageCompliance: "userId",
  adCampaigns: "userId",
  connectedAccounts: "userId",
  subscriptions: "userId",
  customerPayments: "userId",
  growthRuns: "userId",
  growthCampaigns: "userId",
  growthEvents: "userId",
  referralEvents: "userId",
  paperclipTasks: "userId",
  trialAttempts: "userId",
  bannedUsers: "userId",
  adminAlerts: "userId",
  agentStatus: "userId",
  subscriptionLogs: "userId",
  aiMessageUsage: "userId",
  bilingualContent: "userId",
  seasonalCalendar: "userId",
  testimonials: "userId",
  appRatings: "userId",
  smsLogs: "userId",
  customerFollowUps: "userId",
  messengerConversations: "userId",
  inventory: "userId",
  inventoryTransactions: "userId",
  igInterestThreads: "userId",
  likeLeads: "userId",
  likeLeadCursors: "userId",
  oauthStates: "userId",
  followUps: "userId",
  fbFollowUps: "userId",
  contactOptOuts: "userId",
  silencedComments: "userId",
  commentVerdictDays: "userId",
  followUpLedger: "userId",
  followUpOutcomes: "userId",
  slangCandidates: "userId",
  dmLedger: "userId",
  tiktokUsage: "userId",
  miniStores: "userId",
  miniStoreClicks: "userId",
  videoGallery: "userId",
  videoPostingLog: "userId",
  adminOwner: "userId",
  profiles: "userId",
  miniAiAgents: "userId",
  agentActionLog: "userId",
  // Optional userId: only distributor-owned rows go, owner rows stay.
  zernioConnections: "userId",
  zernioAccounts: "userId",
  // Owned by a different field name than userId.
  mediaApiKeys: "createdBy",
} as const;

export const purgeAllDistributorData = mutation({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const users = await ctx.db.query("users").collect();
    const doomed = new Set(users.map((u) => u._id as string));
    const perTable: Record<string, number> = {};
    const preservedOwnerRows: Record<string, number> = {};

    // 1. Convex Auth rows first — sessions, accounts, refresh tokens and
    //    verification tokens all belong to an account. Any survivor would
    //    block that address from ever registering again.
    const authTables = [
      "authSessions",
      "authAccounts",
      "authRefreshTokens",
      "authVerificationCodes",
      "authVerifiers",
      "authRateLimits",
    ] as const;
    for (const table of authTables) {
      const rows = await ctx.db.query(table).collect();
      perTable[table] = rows.length;
      for (const row of rows) await ctx.db.delete(row._id);
    }

    // 2. User-owned rows, matched by ownership rather than wiped wholesale.
    for (const [table, field] of Object.entries(USER_OWNED_TABLES)) {
      const rows = (await ctx.db.query(table as any).collect()) as Array<Record<string, unknown>>;
      let deleted = 0;
      let kept = 0;
      for (const row of rows) {
        const owner = row[field] as string | undefined;
        if (owner && doomed.has(owner)) {
          await ctx.db.delete(row._id as any);
          deleted++;
        } else {
          kept++;
        }
      }
      perTable[table] = deleted;
      if (kept > 0) preservedOwnerRows[table] = kept;
    }

    // 3. The users themselves, last.
    perTable["users"] = users.length;
    for (const user of users) await ctx.db.delete(user._id);

    const deleted = Object.values(perTable).reduce((sum, n) => sum + n, 0);

    return {
      usersDeleted: users.length,
      totalRowsDeleted: deleted,
      perTable,
      // Owner-level rows deliberately left in place (own API keys, own Zernio
      // integration, …).
      preservedOwnerRows,
      alwaysPreserved: [
        "products",
        "knowledgeBooks",
        "knowledgeChunks",
        "customerEscalations",
        "platformSettings",
        "aiCache/aiCostConfig/aiCostDays",
      ],
    };
  },
});

/* ──────────────────────────────────────────────────────────────────────────
 * ANONYMOUS GUEST CLEANUP
 *
 * "Continue as Guest" mints an anonymous `users` row. Most guests abandon the
 * journey before signing up; they leave a store, picked products, social
 * rows and scheduled posts behind, and because trials are refused for
 * anonymous identities they can never become a working account. The owner
 * asked for those abandoned guests to go — without ever touching a real
 * account.
 *
 * TWO SAFETY GATES:
 *   1. `isAnonymousCandidate` is the ONLY set this code deletes: anonymous,
 *      no email, no admin/staff role, no paid plan and no active Premium
 *      grant. A guest who somehow paid or was granted access is skipped.
 *   2. The cascade re-checks the same gate inside its own transaction, so a
 *      guest who signs up or pays between listing and deletion survives.
 *
 * Each guest is deleted in its OWN transaction (action → internal mutation).
 * A batch of guests would otherwise put every row read in one 8 MB
 * transaction; one guest keeps the payment/auth/history cascade cheap even
 * when the table is large.
 * ────────────────────────────────────────────────────────────────────────── */

/**
 * Index whose leading field is the ownership field, so one user's rows are
 * an index range read instead of a full table scan. Tables omitted here have
 * no userId-leading index and are small, so the cascade uses a filtered
 * scan.
 */
export const OWNER_INDEX: Record<string, string> = {
  welcomePostLedger: "by_user_platform",
  posts: "by_user",
  leads: "by_user",
  autoReplies: "by_user_platform",
  socialAccounts: "by_user",
  whatsappLinks: "by_user",
  hashtagPerformance: "by_user",
  hashtagWeeklySnapshots: "by_user",
  smartRecommendations: "by_user",
  weeklyReports: "by_user",
  nurturingSchedules: "by_user",
  lifecycleEvents: "by_user",
  geoProfiles: "by_user",
  productBundles: "by_user",
  languageProfiles: "by_user",
  distributorProducts: "by_user",
  dosageCompliance: "by_user",
  adCampaigns: "by_user",
  connectedAccounts: "by_user",
  subscriptions: "by_user",
  trialAttempts: "by_user",
  bannedUsers: "by_user",
  agentStatus: "by_user",
  subscriptionLogs: "by_user",
  aiMessageUsage: "by_user_date",
  bilingualContent: "by_user",
  seasonalCalendar: "by_user",
  testimonials: "by_user",
  appRatings: "by_user",
  smsLogs: "by_user",
  customerFollowUps: "by_user",
  messengerConversations: "by_user",
  inventory: "by_user",
  inventoryTransactions: "by_user",
  igInterestThreads: "by_user",
  likeLeads: "by_liker",
  oauthStates: "by_user",
  zernioConnections: "by_user",
  zernioAccounts: "by_user",
  tiktokUsage: "by_user_day",
  dmLedger: "by_commenter",
  fbFollowUps: "by_commenter",
  contactOptOuts: "by_user_commenter",
  silencedComments: "by_user_created",
  commentVerdictDays: "by_user_day",
  customerPayments: "by_user",
  growthRuns: "by_user_created",
  growthCampaigns: "by_user_created",
  growthEvents: "by_user_created",
  referralEvents: "by_user_created",
  paperclipTasks: "by_user_created",
  followUpLedger: "by_user_phone",
  followUpOutcomes: "by_user_product",
  followUps: "by_user",
  miniStores: "by_user",
  miniStoreClicks: "by_user",
  videoGallery: "by_user",
  videoPostingLog: "by_user",
  adminOwner: "by_user",
  profiles: "by_user",
  miniAiAgents: "by_user",
  agentActionLog: "by_user",
  // Customer questions for this distributor's store/DMs. Left out of
  // USER_OWNED_TABLES because the full test wipe treats them as records, but
  // a deleted guest must not leave orphaned customer PII behind.
  customerEscalations: "by_user",
};

/** Fields the guard looks at — kept structural so tests can call it directly. */
export type GuestCandidate = {
  isAnonymous?: boolean;
  email?: string;
  role?: string;
  subscriptionPlan?: string;
  innerCircle?: { active?: boolean };
};

/**
 * Everything this cleanup is allowed to delete. Deliberately conservative:
 * any hint of a real account (email, role, paid plan, active grant) keeps
 * the row, even if `isAnonymous` is somehow still set.
 */
export function isAnonymousCandidate(user: GuestCandidate): boolean {
  if (user.isAnonymous !== true) return false;
  if (user.email) return false;
  if (user.role) return false;
  if (user.subscriptionPlan === "basic" || user.subscriptionPlan === "premium") {
    return false;
  }
  if (user.innerCircle?.active === true) return false;
  return true;
}

/** The single decision the delete path uses: a candidate with no completed payment. */
export function shouldPurgeGuest(
  user: GuestCandidate,
  hasCompletedPayment: boolean,
): boolean {
  return isAnonymousCandidate(user) && !hasCompletedPayment;
}

/** True when this guest has ever had a completed (real money) payment row. */
async function guestHasCompletedPayment(ctx: any, userId: any): Promise<boolean> {
  const paid = await ctx.db
    .query("subscriptions")
    .withIndex("by_user_status", (q: any) =>
      q.eq("userId", userId).eq("paymentStatus", "completed"),
    )
    .first();
  return paid !== null;
}

/**
 * Internal: list anonymous guests old enough to sweep. `olderThanMs: 0`
 * means every guest (the owner's one-off cleanup); the cron passes a grace
 * window so a visitor who just chose "Continue as Guest" is never yanked
 * mid-onboarding.
 */
export const listAbandonedGuestsInternal = internalQuery({
  args: { olderThanMs: v.number() },
  handler: async (ctx, args) => {
    const cutoff = Date.now() - Math.max(0, args.olderThanMs);
    const users = await ctx.db
      .query("users")
      .withIndex("by_anonymous", (q: any) => q.eq("isAnonymous", true))
      .collect();
    const guestIds: any[] = [];
    for (const user of users) {
      if (user._creationTime > cutoff) continue;
      if (!isAnonymousCandidate(user as GuestCandidate)) continue;
      if (await guestHasCompletedPayment(ctx, user._id)) continue;
      guestIds.push(user._id);
    }
    return guestIds;
  },
});

/**
 * Internal: delete exactly one anonymous guest and everything they own.
 * Re-checks the guard in-transaction so a signup/payment that landed after
 * the listing wins. Auth rows go FIRST (a surviving auth account would block
 * that identity from ever signing up), the user row LAST.
 */
export const deleteAnonymousGuestInternal = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return { deleted: false, reason: "missing", perTable: {} };

    if (!shouldPurgeGuest(user as GuestCandidate, await guestHasCompletedPayment(ctx, user._id))) {
      return { deleted: false, reason: "protected", perTable: {} };
    }

    const perTable: Record<string, number> = {};
    const bump = (table: string, n: number) => {
      if (n > 0) perTable[table] = (perTable[table] ?? 0) + n;
    };

    // 1. Sessions, their refresh tokens and their PKCE verifiers.
    //    authVerifiers has no sessionId index (only a signature lookup), so
    //    it is collected once and filtered — the table only holds short-lived
    //    OAuth state rows.
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", args.userId))
      .collect();
    const sessionIds = new Set(sessions.map((session) => session._id as string));
    const verifiers = await ctx.db.query("authVerifiers").collect();
    const ownVerifiers = verifiers.filter(
      (row: any) => row.sessionId && sessionIds.has(row.sessionId as string),
    );
    for (const verifier of ownVerifiers) await ctx.db.delete(verifier._id);
    bump("authVerifiers", ownVerifiers.length);

    for (const session of sessions) {
      const tokens = await ctx.db
        .query("authRefreshTokens")
        .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
        .collect();
      for (const token of tokens) await ctx.db.delete(token._id);
      bump("authRefreshTokens", tokens.length);
      await ctx.db.delete(session._id);
    }
    bump("authSessions", sessions.length);

    // 2. Provider accounts + their pending verification codes.
    const accounts = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) => q.eq("userId", args.userId))
      .collect();
    for (const account of accounts) {
      const codes = await ctx.db
        .query("authVerificationCodes")
        .withIndex("accountId", (q) => q.eq("accountId", account._id))
        .collect();
      for (const code of codes) await ctx.db.delete(code._id);
      bump("authVerificationCodes", codes.length);
      await ctx.db.delete(account._id);
    }
    bump("authAccounts", accounts.length);

    // 3. Every user-owned table, matched by ownership (never a blanket wipe).
    const ownedTables: Record<string, string> = {
      ...USER_OWNED_TABLES,
      customerEscalations: "userId",
    };
    for (const [table, field] of Object.entries(ownedTables)) {
      const indexName = OWNER_INDEX[table];
      const rows = indexName
        ? await ctx.db
            .query(table as any)
            .withIndex(indexName, (q: any) => q.eq(field, args.userId))
            .collect()
        : await ctx.db
            .query(table as any)
            .filter((q: any) => q.eq(q.field(field), args.userId))
            .collect();
      for (const row of rows) await ctx.db.delete(row._id);
      bump(table, rows.length);
    }

    // 4. The guest themself, last.
    await ctx.db.delete(args.userId);
    perTable.users = 1;
    return { deleted: true, reason: "deleted", perTable };
  },
});

/**
 * Internal: delete auth rows whose parent is already gone. These are left
 * behind when a user row was removed outside this cascade (or by an older
 * purge). A surviving auth account permanently blocks that email/provider
 * from signing up again, so the daily sweep clears them too.
 *
 * Safe by construction: a row is deleted only when the row it belongs to no
 * longer exists. Verification codes without an accountId are untouched (they
 * are pre-account sign-in codes, not orphans).
 */
export const purgeOrphanedAuthRowsInternal = internalMutation({
  args: {},
  handler: async (ctx) => {
    const users = await ctx.db.query("users").collect();
    const liveUsers = new Set(users.map((user) => user._id as string));
    const accounts = await ctx.db.query("authAccounts").collect();
    const liveAccounts = new Set(accounts.map((account) => account._id as string));
    const sessions = await ctx.db.query("authSessions").collect();
    const liveSessions = new Set(sessions.map((session) => session._id as string));
    // A session whose user is gone is itself an orphan, even if the session
    // row still exists.
    const orphanSessions = new Set(
      sessions
        .filter((session) => !liveUsers.has(session.userId as string))
        .map((session) => session._id as string),
    );
    const perTable: Record<string, number> = {};
    const bump = (table: string, n: number) => {
      if (n > 0) perTable[table] = (perTable[table] ?? 0) + n;
    };

    // 1. Children first.
    let tokens = 0;
    for (const token of await ctx.db.query("authRefreshTokens").collect()) {
      const sessionId = token.sessionId as string;
      if (!liveSessions.has(sessionId) || orphanSessions.has(sessionId)) {
        await ctx.db.delete(token._id);
        tokens++;
      }
    }
    bump("authRefreshTokens", tokens);

    let verifiers = 0;
    for (const verifier of await ctx.db.query("authVerifiers").collect()) {
      const sessionId = (verifier as any).sessionId as string | undefined;
      if (sessionId && (!liveSessions.has(sessionId) || orphanSessions.has(sessionId))) {
        await ctx.db.delete(verifier._id);
        verifiers++;
      }
    }
    bump("authVerifiers", verifiers);

    let codes = 0;
    for (const code of await ctx.db.query("authVerificationCodes").collect()) {
      const accountId = (code as any).accountId as string | undefined;
      if (!accountId) continue; // pre-account sign-in code — not an orphan
      const account = accounts.find((row) => row._id === accountId);
      if (!account || !liveUsers.has(account.userId as string)) {
        await ctx.db.delete(code._id);
        codes++;
      }
    }
    bump("authVerificationCodes", codes);

    // 2. Then the orphan sessions and accounts themselves.
    let orphanSessionRows = 0;
    for (const session of sessions) {
      if (orphanSessions.has(session._id)) {
        await ctx.db.delete(session._id);
        orphanSessionRows++;
      }
    }
    bump("authSessions", orphanSessionRows);

    let orphanAccountRows = 0;
    for (const account of accounts) {
      if (!liveUsers.has(account.userId as string)) {
        await ctx.db.delete(account._id);
        orphanAccountRows++;
      }
    }
    bump("authAccounts", orphanAccountRows);

    return {
      totalDeleted: Object.values(perTable).reduce((sum, n) => sum + n, 0),
      perTable,
    };
  },
});

type GuestPurgeResult = {
  candidates: number;
  deletedUsers: number;
  skipped: number;
  totalRowsDeleted: number;
  perTable: Record<string, number>;
  orphanedAuth: { totalDeleted: number; perTable: Record<string, number> };
};

/** Shared action body: list, then cascade one guest per transaction. */
async function runGuestPurge(ctx: any, olderThanMs: number): Promise<GuestPurgeResult> {
  // Clear leftovers from earlier deletions first, so a blocked signup is
  // repaired even when there are no guests left to sweep.
  const orphanedAuth = (await ctx.runMutation(
    internal.purgeTestData.purgeOrphanedAuthRowsInternal,
    {},
  )) as GuestPurgeResult["orphanedAuth"];
  const ids = (await ctx.runQuery(
    internal.purgeTestData.listAbandonedGuestsInternal,
    { olderThanMs },
  )) as any[];

  const perTable: Record<string, number> = {};
  let deletedUsers = 0;
  let skipped = 0;
  for (const userId of ids) {
    const result = (await ctx.runMutation(
      internal.purgeTestData.deleteAnonymousGuestInternal,
      { userId },
    )) as { deleted: boolean; reason: string; perTable: Record<string, number> };
    if (!result.deleted) {
      skipped++;
      continue;
    }
    deletedUsers++;
    for (const [table, count] of Object.entries(result.perTable)) {
      perTable[table] = (perTable[table] ?? 0) + count;
    }
  }

  const totalRowsDeleted = Object.values(perTable).reduce((sum, n) => sum + n, 0);
  return {
    candidates: ids.length,
    deletedUsers,
    skipped,
    totalRowsDeleted,
    perTable,
    orphanedAuth,
  };
}

/**
 * OWNER ACTION: remove anonymous guests that never signed up.
 *
 * `olderThanHours` defaults to 0 — every current guest, which is the owner's
 * one-off cleanup. Pass e.g. 24 to keep anyone mid-onboarding.
 */
export const purgeAnonymousGuests = action({
  args: {
    adminPassword: v.string(),
    olderThanHours: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const hours = Math.max(0, args.olderThanHours ?? 0);
    return await runGuestPurge(ctx, hours * 60 * 60 * 1000);
  },
});

/**
 * CRON: daily abandoned-guest sweep with a 24-hour grace window. Guests are
 * temporary by definition; keeping them around forever is what made the
 * admin panel count phantom distributors and left orphaned stores online.
 */
export const cronPurgeAbandonedGuests = internalAction({
  args: { olderThanHours: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const hours = Math.max(0, args.olderThanHours ?? 24);
    return await runGuestPurge(ctx, hours * 60 * 60 * 1000);
  },
});
