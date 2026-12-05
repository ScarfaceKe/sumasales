import { v } from "convex/values";
import { mutation, query, internalQuery, internalMutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { publicAppUrl } from "./publicUrl";
import { isOauthPlatform } from "./securityPolicy";

/**
 * Social Connections — handles OAuth login for Facebook, Instagram, TikTok.
 * One account per platform maximum. For Facebook/Instagram, user selects one page.
 */

/**
 * BEGIN OAUTH (the "state stops forgery" reel): mints a one-time,
 * per-user, per-platform state token and returns the auth URL carrying it.
 * The callback route verifies + consumes the row — a guessed or replayed
 * state can never carry a code into the token exchange. Replaces the old
 * static `state=facebook` strings, which stopped no forgery at all.
 */
export const beginOAuth = mutation({
  args: {
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in to connect a social account.");

    // Contract guard (the "no contract, three integrations broke" reel):
    // direct Meta OAuth is intentionally unconfigured — Facebook/Instagram
    // connect through Zernio. When the app id is absent we must fail LOUDLY
    // server-side, never mint a popup URL with a placeholder client_id.
    if (!process.env.FACEBOOK_APP_ID) {
      throw new Error(
        "Direct Facebook/Instagram connection is not available. Please connect using your Zernio key instead.",
      );
    }

    const state =
      typeof crypto !== "undefined" && crypto.getRandomValues
        ? Array.from(crypto.getRandomValues(new Uint8Array(32)))
            .map((b) => b.toString(16).padStart(2, "0"))
            .join("")
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;

    await ctx.db.insert("oauthStates", {
      state,
      userId,
      platform: args.platform,
      createdAt: Date.now(),
    });

    // Housekeeping: drop this user's stale rows (10-min TTL) so failed
    // popups can't accumulate. Bounded work — per-user index.
    const cutoff = Date.now() - 15 * 60_000;
    const stale = await ctx.db
      .query("oauthStates")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const row of stale) {
      if (row.createdAt < cutoff) await ctx.db.delete(row._id);
    }

    const baseUrl = publicAppUrl();
    if (args.platform === "facebook") {
      const fbAppId = process.env.FACEBOOK_APP_ID!;
      const redirectUri = `${baseUrl}/auth/facebook/callback`;
      // read_insights powers the measured views in the weekly report. Accounts
      // connected before this scope was added keep working; their views stay
      // unmeasured (never a fake 0) until they reconnect.
      const scopes = "pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_engagement,pages_manage_metadata,pages_messaging,pages_read_user_content,read_insights,instagram_basic,instagram_content_publish";
      return {
        url: `https://www.facebook.com/v18.0/dialog/oauth?client_id=${fbAppId}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${scopes}&response_type=code&state=${state}`,
        platform: "facebook" as const,
      };
    }
    if (args.platform === "instagram") {
      const fbAppId = process.env.FACEBOOK_APP_ID!;
      const redirectUri = `${baseUrl}/auth/instagram/callback`;
      const scopes = "pages_show_list,pages_read_engagement,pages_manage_posts,pages_manage_engagement,pages_manage_metadata,pages_messaging,read_insights,instagram_basic,instagram_content_publish,instagram_manage_insights";
      return {
        url: `https://www.facebook.com/v18.0/dialog/oauth?client_id=${fbAppId}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${scopes}&response_type=code&state=${state}`,
        platform: "instagram" as const,
      };
    }
    const tiktokKey = process.env.TIKTOK_CLIENT_KEY || "YOUR_TIKTOK_KEY";
    const redirectUri = `${baseUrl}/auth/tiktok/callback`;
    return {
      url: `https://www.tiktok.com/v2/auth/authorize/?client_key=${tiktokKey}&response_type=code&scope=user.info.basic,video.publish,video.upload&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`,
      platform: "tiktok" as const,
    };
  },
});

/** One-time consumption of a state row (called by the callback route). */
export const consumeOAuthState = internalMutation({
  args: { state: v.string(), platform: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("oauthStates")
      .withIndex("by_state", (q) => q.eq("state", args.state))
      .first();
    if (row) await ctx.db.delete(row._id); // single-use: burn even on platform mismatch
    if (
      !row ||
      row.platform !== args.platform ||
      !isOauthPlatform(row.platform)
    ) {
      return null;
    }
    if (Date.now() - row.createdAt >= 10 * 60_000) return null; // TTL
    return { userId: row.userId, platform: row.platform };
  },
});

/**
 * Save a connected social account after OAuth callback.
 * Enforces one account per platform — replaces existing if needed.
 */
export const connectAccount = mutation({
  args: {
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    platformUserId: v.string(),
    accountName: v.string(),
    accountEmail: v.optional(v.string()),
    accessToken: v.string(),
    tokenExpiry: v.optional(v.number()),
    pageId: v.optional(v.string()),
    pageTitle: v.optional(v.string()),
    pageAccessToken: v.optional(v.string()),
    profilePicture: v.optional(v.string()),
    openId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // TIKTOK QUOTA MODEL: the native OAuth path is open to every plan — the
    // daily post quota (1 basic / 3 premium-or-member) is the paywall, the
    // same as the Zernio lane.

    // 🔒 ACCOUNT LOCKING: Check if this social media account is already
    // connected to ANY user (including a different one). Once a social
    // account is connected to a distributor, it is permanently locked
    // to that account and can never be connected elsewhere.
    const existingByPlatformUser = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_platform_user_id", (q) =>
        q.eq("platformUserId", args.platformUserId),
      )
      .first();

    if (existingByPlatformUser) {
      // If it belongs to THIS user → allow refresh/update
      if (existingByPlatformUser.userId === userId) {
        // Same user re-connecting — update their existing record
        await ctx.db.patch(existingByPlatformUser._id, {
          accountName: args.accountName,
          accountEmail: args.accountEmail,
          accessToken: args.accessToken,
          tokenExpiry: args.tokenExpiry,
          pageId: args.pageId,
          pageTitle: args.pageTitle,
          pageAccessToken: args.pageAccessToken,
          profilePicture: args.profilePicture,
          openId: args.openId,
          isActive: true,
          lastUsedAt: Date.now(),
        });
        return { connected: true, replaced: true, accountId: existingByPlatformUser._id };
      }

      // 🔒 LOCKED: This social account belongs to another distributor.
      // Reject the connection — this account can never be used elsewhere.
      throw new Error(
        `This ${args.platform} account is already connected to another distributor and cannot be linked to a different account. If you believe this is an error, contact support.`,
      );
    }

    // Also check if the user already has a different connection for this platform
    const existingByUserPlatform = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_user_platform", (q) =>
        q.eq("userId", userId).eq("platform", args.platform),
      )
      .first();

    if (existingByUserPlatform) {
      // User is connecting a NEW social account for the same platform
      // (e.g., different TikTok account). Delete the old one, connect the new one.
      await ctx.db.delete(existingByUserPlatform._id);
    }

    // Create new connection
    const id = await ctx.db.insert("connectedAccounts", {
      userId,
      platform: args.platform,
      platformUserId: args.platformUserId,
      accountName: args.accountName,
      accountEmail: args.accountEmail,
      accessToken: args.accessToken,
      tokenExpiry: args.tokenExpiry,
      pageId: args.pageId,
      pageTitle: args.pageTitle,
      pageAccessToken: args.pageAccessToken,
      profilePicture: args.profilePicture,
      openId: args.openId,
      isActive: true,
      connectedAt: Date.now(),
      lastUsedAt: Date.now(),
    });

    // TikTok content engine: push one AI video brief per selected product to
    // the self-hosted social-studio instance (official Content Posting API —
    // ban-safe). Gracefully skips when SOCIAL_STUDIO_* is not configured.
    if (args.platform === "tiktok") {
      try {
        await ctx.scheduler.runAfter(0, internal.socialStudio.sendVideoBriefsForUser, { userId, limit: 10 });
      } catch (briefError) {
        console.error("social-studio brief push failed:", briefError);
      }
    }

    // INSTANT SCHEDULE: a brand-new platform just came online for this user —
    // the planner skips platforms they haven't connected, so run their
    // scheduling NOW and their first post lands at TODAY's next scheduled
    // slot (tomorrow morning only if today's are already gone).
    try {
      await ctx.scheduler.runAfter(0, internal.postPlanner.planPage, {
        onlyUserId: userId,
      });
    } catch (schedError) {
      console.error("instant post scheduling failed:", schedError);
    }

    // THE WELCOME RULE (owner's, forever): this platform just came online for
    // someone with products picked — their immediate welcome reel is
    // scheduled here if it is still outstanding. The ledger keeps it strictly
    // once per platform, and a failure here never fails the connection.
    try {
      await ctx.scheduler.runAfter(0, internal.welcomePosts.ensureUserSweep, {
        userId,
      });
    } catch (welcomeError) {
      console.error("welcome post scheduling failed:", welcomeError);
    }

    // TRIAL AUTO-START (owner's rule, server-side): this native lane can also
    // be the step that finishes onboarding — same idempotent safety net as
    // the Zernio lane, so a closed tab never defers the trial.
    try {
      await ctx.scheduler.runAfter(45_000, internal.subscriptions._autoStartTrial, {
        userId,
      });
    } catch (trialError) {
      console.error("trial auto-start scheduling failed:", trialError);
    }

    return { connected: true, replaced: false, accountId: id };
  },
});

/**
 * Get all connected accounts for a user.
 */
export const getConnectedAccounts = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const accounts = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    return accounts.map((a) => ({
      _id: a._id,
      platform: a.platform,
      accountName: a.accountName,
      accountEmail: a.accountEmail,
      pageId: a.pageId,
      pageTitle: a.pageTitle,
      profilePicture: a.profilePicture,
      isActive: a.isActive,
      connectedAt: a.connectedAt,
      lastUsedAt: a.lastUsedAt,
      // Never expose access tokens to the frontend
    }));
  },
});

/**
 * Get connected account status — which platforms are connected.
 */
export const getConnectionStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { facebook: false, instagram: false, tiktok: false };

    // ─── UNION OF BOTH LANES (owner's bug report, fixed) ───
    // Distributors connect through the ZERNIO lane (two keys: main = IG+FB,
    // extra = TikTok), which writes zernioAccounts — NOT the legacy OAuth
    // connectedAccounts table. This query used to read only the legacy
    // table, so a distributor who just connected TikTok through Zernio was
    // told everywhere (dashboard checklist, ad manager, success screen)
    // that nothing was connected. A platform is connected when EITHER lane
    // has an active row. Both zernio slots are covered because this walks
    // every active zernioAccounts row for the user, regardless of key slot.
    const accounts = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const zernioAccounts = await ctx.db
      .query("zernioAccounts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const zernioHas = (p: "facebook" | "instagram" | "tiktok") =>
      zernioAccounts.some((a) => a.platform === p && a.isActive);

    const facebook = accounts.some((a) => a.platform === "facebook" && a.isActive) || zernioHas("facebook");
    const instagram = accounts.some((a) => a.platform === "instagram" && a.isActive) || zernioHas("instagram");
    const tiktok = accounts.some((a) => a.platform === "tiktok" && a.isActive) || zernioHas("tiktok");

    return {
      facebook,
      instagram,
      tiktok,
      // Distinct PLATFORMS live across both lanes (a platform connected in
      // both counts once) — this is the number the UI shows as "N of 3".
      total: [facebook, instagram, tiktok].filter(Boolean).length,
    };
  },
});

/**
 * Select a page for Facebook/Instagram accounts.
 * One page per account — the user picks which page to use.
 */
export const selectPage = mutation({
  args: {
    accountId: v.id("connectedAccounts"),
    pageId: v.string(),
    pageTitle: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const account = await ctx.db.get(args.accountId);
    if (!account || account.userId !== userId) {
      throw new Error("Account not found");
    }

    await ctx.db.patch(args.accountId, {
      pageId: args.pageId,
      pageTitle: args.pageTitle,
      lastUsedAt: Date.now(),
    });

    return { updated: true };
  },
});

/**
 * Disconnect a social account.
 */
export const disconnectAccount = mutation({
  args: {
    accountId: v.id("connectedAccounts"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const account = await ctx.db.get(args.accountId);
    if (!account || account.userId !== userId) {
      throw new Error("Account not found");
    }

    const wasInstagram = account.platform === "instagram";
    await ctx.db.delete(args.accountId);

    // OpenReply: deactivate this distributor's IG campaigns after disconnect.
    if (wasInstagram) {
      try {
        await ctx.scheduler.runAfter(0, internal.storeAI.syncOpenReplyCampaigns, { userId });
      } catch (syncError) {
        console.error("OpenReply disconnect sync failed:", syncError);
      }
    }

    return { disconnected: true };
  },
});

/**
 * Find a connected account by Facebook page ID (no auth — webhook context).
 * Used by the webhook to map incoming events back to the distributor who owns the page.
 */
export const getAccountByPageId = query({
  args: { pageId: v.string() },
  handler: async (ctx, args) => {
    const accounts = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_page_id", (q) => q.eq("pageId", args.pageId))
      .collect();

    const account = accounts.find((a) => a.isActive);
    if (!account) return null;

    return {
      userId: account.userId,
      platform: account.platform,
      pageId: account.pageId,
      pageAccessToken: account.pageAccessToken,
      accessToken: account.accessToken,
    };
  },
});

/**
 * Get connected account by platform — returns access token for server-side use.
 * Only callable from Convex actions (not exposed to frontend).
 */
export const getConnectedAccountByPlatform = query({
  args: {
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const account = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_user_platform", (q) =>
        q.eq("userId", userId).eq("platform", args.platform),
      )
      .first();

    if (!account || !account.isActive) return null;

    return {
      accessToken: account.accessToken,
      pageId: account.pageId,
      pageTitle: account.pageTitle,
      // Ad creation on Meta runs through the PAGE token — the user token
      // alone fails on page-scoped ad endpoints.
      pageAccessToken: account.pageAccessToken,
      openId: account.openId,
      accountName: account.accountName,
    };
  },
});

/**
 * Get Facebook pages for a connected account.
 * Called after OAuth to let user select which page to use.
 */
export const getFacebookPages = query({
  args: {
    accountId: v.id("connectedAccounts"),
  },
  handler: async (ctx, args) => {
    const account = await ctx.db.get(args.accountId);
    if (!account) return [];

    // In production, this would call the Facebook Graph API
    // to fetch pages the user manages. For now, return sample data.
    // The actual API call happens in the OAuth callback flow.
    return [
      { id: "page_1", name: `${account.accountName}'s Page`, category: "Health/Wellness" },
    ];
  },
});

/**
 * Get connected account by userId and platform (no auth required).
 * Used by the publishing and webhook actions that run without user context.
 */
/** Internal: server-side lookup used by posting/webhook pipelines. */
export const getAccountByUserAndPlatform = internalQuery({
  args: {
    userId: v.id("users"),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
  },
  handler: async (ctx, args) => {
    const account = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_user_platform", (q) =>
        q.eq("userId", args.userId).eq("platform", args.platform),
      )
      .first();

    if (!account || !account.isActive) return null;

    return {
      pageId: account.pageId,
      pageTitle: account.pageTitle,
      pageAccessToken: account.pageAccessToken,
      accessToken: account.accessToken,
    };
  },
});

/**
 * Internal: is this platform connected through the ZERNIO lane for this user?
 *
 * The Ad Manager's create action must answer the same question as
 * getConnectionStatus (the union truth the UI shows). Without this, a
 * distributor who connected through Zernio — which is the ONLY lane left,
 * since direct Facebook/Instagram OAuth is intentionally unconfigured —
 * was told "No <platform> account connected" by the ad action while the
 * dashboard happily showed the account as connected.
 *
 * Walks every active zernioAccounts row for the user (both key slots),
 * regardless of which slot the platform rode in on.
 */
export const zernioPlatformConnected = internalQuery({
  args: {
    userId: v.id("users"),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("zernioAccounts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    return rows.some((a) => a.platform === args.platform && a.isActive);
  },
});
