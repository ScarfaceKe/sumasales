/**
 * WELCOME POSTS — THE OWNER'S RULE, ENFORCED IN SOFTWARE (forever).
 *
 * A NEWCOMER (free plan, 7-day trial — or a fresh premium activation for
 * TikTok) who has picked their products gets an IMMEDIATE welcome post the
 * moment a platform comes online:
 *
 *   · connect Facebook  → scheduled NOW (their own rotation product)
 *   · connect Instagram → scheduled NOW, preferring a DIFFERENT product than
 *     Facebook's (it falls back to the same one only when that is the single
 *     postable choice). Both are REAL posts for products they actually chose,
 *     and a chosen product with an uploaded video ad always becomes a reel.
 *   · activate Premium (TikTok) → scheduled NOW on TikTok.
 *
 * The post carries `isWelcomePost`, which (a) makes the publish gate allow it
 * OUTSIDE the plan matrix (free = 1 day-post; the welcome reel is the moment
 * the agent introduces itself) and (b) lets the publisher send it as-is.
 * `ensureUserSweep` fires from EVERY event that can complete a rule — trial
 * grant, product pick, native/Zernio connection, payment activation — so
 * whichever condition lands last schedules the welcome post. The publisher's
 * 15-minute sweep ships it; typically minutes, never "tomorrow".
 *
 * ONCE per user per platform, forever: a dedicated ledger row written in the
 * same transaction. Retried triggers and the weekly backstop no-op on it.
 */

import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id, Doc } from "./_generated/dataModel";
import { resolveTier } from "./miniAi";
import { BRAND_TAGS } from "./postPlanner";
import { pickWelcomeMedia, type WelcomeCandidate } from "./welcomeAssetPolicy";

export type WelcomePlatform = "facebook" | "instagram" | "tiktok";

/**
 * IMMEDIACY (owner's wording: "IMMEDIATELY"): the welcome row is written for
 * `now + 1s`, then the publisher is kicked a few seconds later — so the post
 * leaves in SECONDS, not on the next 15-minute cron sweep. The cron stays the
 * safety net if the kick itself is lost (scheduledAt is the only input the
 * sweep uses, so a missed kick is still published by the next sweep).
 */
const WELCOME_PUBLISH_KICK_MS = 5_000;
// Placeholder captions ("Scheduled reel/post for <product>") are recognized
// and regenerated at publish time by facebookActions' caption pipeline —
// regex `/^Scheduled (post|reel|story) for /`.

interface PlatformPick {
  productId: Id<"products">;
  productName: string;
  assetUrl: string | undefined;
  mediaType: "video" | "image";
  format: "reel" | "feed";
  /** Set when the reel carries the distributor's OWN uploaded video. */
  videoGalleryId?: Id<"videoGallery"> | undefined;
}

/**
 * Pick the welcome asset for ONE platform product slot.
 *
 * Joins the distributor's ACTIVE selections to their product rows, then lets
 * the pure policy decide (welcomeAssetPolicy.ts): a chosen product that
 * already has an uploaded video ad becomes a REEL on this platform, whoever
 * sits first in the rotation; when the catalogue has no ad video, the
 * distributor's OWN ready gallery video for a chosen product carries the reel;
 * only when neither exists does the product's own photo carry a feed post.
 * Nothing is invented — no asset, no post, and the backstop retries when media
 * lands.
 */
async function pickWelcomeAsset(
  ctx: any,
  userId: Id<"users">,
  /** A product that must NOT be reused for the second reel (null = none). */
  excludeProductId?: Id<"products">,
  videoOnly = false,
): Promise<PlatformPick | null> {
  // A full collect is fine — the rotation itself already collects this user's
  // selections on every scheduling run.
  const selections = await ctx.db
    .query("distributorProducts")
    .withIndex("by_user_active", (q: any) => q.eq("userId", userId).eq("isActive", true))
    .collect();

  // The distributor's OWN ready videos (gallery), keyed by product. A video
  // they uploaded is a real video for a product they chose, so it is a
  // legitimate reel when the catalogue has no made-for-ad video — and the
  // publisher re-verifies its owner before the send (RULE 1 pins below).
  const ownVideos = await ctx.db
    .query("videoGallery")
    .withIndex("by_user_status", (q: any) => q.eq("userId", userId).eq("status", "ready"))
    .take(50);
  const ownVideoByProduct = new Map<string, Id<"videoGallery">>();
  for (const video of ownVideos as Doc<"videoGallery">[]) {
    // One per product: the newest upload wins (rows come back in insert order).
    ownVideoByProduct.set(String(video.productId), video._id);
  }

  const candidates: WelcomeCandidate[] = [];
  for (const selection of selections) {
    const product = (await ctx.db.get(selection.productId)) as Doc<"products"> | null;
    if (!product) continue;
    const ownGalleryId = ownVideoByProduct.get(String(product._id));
    candidates.push({
      productId: String(product._id),
      productName: product.name,
      videoAdUrls: product.videoAdUrls,
      adImageUrls: product.adImageUrls,
      officialPhotoUrl: product.officialPhotoUrl,
      imageUrl: product.imageUrl,
      ownVideo: ownGalleryId ? { videoGalleryId: String(ownGalleryId) } : undefined,
      // Rotation position: never-posted first, then least recently posted.
      lastPostedAt: selection.lastPostedAt ?? null,
    });
  }

  const pick = pickWelcomeMedia(candidates, {
    excludeProductId: excludeProductId ? String(excludeProductId) : undefined,
    videoOnly,
  });
  if (!pick) return null;

  return {
    productId: pick.productId as Id<"products">,
    productName: pick.productName,
    assetUrl: pick.assetUrl,
    mediaType: pick.mediaType,
    format: pick.format,
    videoGalleryId: pick.videoGalleryId as Id<"videoGallery"> | undefined,
  };
}

/**
 * Internal: schedule THE missing welcome post for one platform when all rules
 * are met. Returns a plain reason when nothing was scheduled. Never throws
 * for expected states.
 */
export const _welcomeForPlatform = internalMutation({
  args: {
    userId: v.id("users"),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ scheduled: Id<"posts"> | null; reason?: string }> => {
    const user = await ctx.db.get(args.userId);
    if (!user) return { scheduled: null, reason: "user-not-found" };

    const tier = resolveTier(user);

    // RULE 1 (products chosen): any active selection exists.
    const activeSelection = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user_active", (q) => q.eq("userId", args.userId).eq("isActive", true))
      .first();
    if (!activeSelection) return { scheduled: null, reason: "no-products" };

    // RULE 2 (platform connected in some lane): native OAuth, Zernio, legacy.
    const connected = await platformConnected(ctx, args.userId, args.platform);
    if (!connected) return { scheduled: null, reason: "not-connected" };

    // RULE 3 (TikTok is premium-only — same single tier source everywhere).
    if (args.platform === "tiktok" && tier !== "premium") {
      return { scheduled: null, reason: "not-premium" };
    }

    // RULE 4 (once per user per platform, forever): the ledger.
    const already = await ctx.db
      .query("welcomePostLedger")
      .withIndex("by_user_platform", (q) =>
        q.eq("userId", args.userId).eq("platform", args.platform),
      )
      .first();
    if (already) return { scheduled: null, reason: "already-lived" };

    // SECOND PLATFORM, DIFFERENT PRODUCT (owner's rule: Facebook and
    // Instagram welcome reels are different products). The sweep runs
    // facebook before instagram, so when both platforms are connected the
    // facebook ledger row is already written in this same run — read its post
    // and hand its product down as the excluded one. A distributor who
    // connected Instagram only has no sibling row and simply gets their own
    // lead product. This is a PREFERENCE: the picker falls back to the same
    // product when it is the only postable choice, so nobody loses a post.
    let siblingProductId: Id<"products"> | undefined;
    if (args.platform === "instagram") {
      const facebookLedger = await ctx.db
        .query("welcomePostLedger")
        .withIndex("by_user_platform", (q) =>
          q.eq("userId", args.userId).eq("platform", "facebook"),
        )
        .first();
      if (facebookLedger?.postId) {
        const facebookPost = await ctx.db.get(facebookLedger.postId);
        siblingProductId = facebookPost?.productId;
      }
    }

    // TikTok is videos-only (platform honesty): a welcome post there needs a
    // REAL video ad. Everything else allows the photo fallback (feed post).
    const pick = await pickWelcomeAsset(ctx, args.userId, siblingProductId, args.platform === "tiktok");
    if (!pick) {
      // Newcomer with zero assets yet — the weekly sweep retries when the
      // upload lands, but a premium-only TikTok slot honestly waits too.
      return { scheduled: null, reason: "no-asset-yet" };
    }

    const when = Date.now() + 1000;

    const postId: Id<"posts"> = await ctx.db.insert("posts", {
      userId: args.userId,
      productId: pick.productId,
      platform: args.platform,
      content: "",
      // Placeholder replaced by the caption library / AI at publish time,
      // exactly like every other scheduled slot.
      caption: pick.format === "reel"
        ? `Scheduled reel for ${pick.productName}`
        : `Scheduled post for ${pick.productName}`,
      // The compulsory brand pair signs the welcome post like every other.
      hashtags: [...BRAND_TAGS],
      // An own-gallery-video pick has no URL yet by design: the publisher
      // resolves the file and re-verifies its OWNER before the send, so the
      // reel can never carry someone else's video.
      imageUrl: pick.assetUrl,
      ...(pick.videoGalleryId
        ? { videoGalleryId: pick.videoGalleryId, videoOwnerUserId: args.userId }
        : {}),
      mediaType: pick.mediaType,
      format: pick.format,
      status: "scheduled",
      scheduledAt: when,
      postType: "product",
      creator: "sumasales",
      isWelcomePost: true,
      whatsappClicks: 0,
      views: 0,
      engagement: 0,
    });

    // Ledger row in the SAME transaction — the once-forever rule is not a
    // best-effort read-back.
    await ctx.db.insert("welcomePostLedger", {
      userId: args.userId,
      platform: args.platform,
      postId,
      createdAt: Date.now(),
    });

    return { scheduled: postId };
  },
});

/**
 * Sweep ONE user: schedule every platform's welcome post whose rules are met.
 * Called after product selection, after account connection (all lanes), and
 * after payment activation — and by the weekly backstop sweep.
 */
export const ensureUserSweep = internalMutation({
  args: { userId: v.id("users") },
  handler: async (
    ctx,
    args,
  ): Promise<{ scheduled: number; skipped: Record<string, string> }> => {
    const scheduled: number[] = [];
    const skipped: Record<string, string> = {};

    for (const platform of ["facebook", "instagram", "tiktok"] as const) {
      const res = await ctx.runMutation(internal.welcomePosts._welcomeForPlatform, {
        userId: args.userId,
        platform,
      });
      if (res.scheduled) scheduled.push(1);
      else if (res.reason) skipped[platform] = res.reason;
    }
    // THE POST GOES OUT NOW, not up to 15 minutes from now. The welcome post
    // is the first thing a newcomer sees after starting a trial, so the
    // publisher is kicked as soon as the row is due (its scheduledAt is
    // `now + 1s`). One kick per sweep, never one per platform.
    if (scheduled.length > 0) {
      try {
        await ctx.scheduler.runAfter(
          WELCOME_PUBLISH_KICK_MS,
          internal.facebookActions.publishDuePosts,
          {},
        );
      } catch (kickError) {
        // Never fail the sweep over a scheduling hiccup — the 15-minute cron
        // and the 04:00 backstop still ship the row.
        console.error("[welcome] publisher kick failed:", kickError);
      }
    }

    return { scheduled: scheduled.length, skipped };
  },
});

/**
 * WEEKLY BACKSTOP (owner: "mandatory and forever working"), Monday 04:00 UTC.
 * Walks EVERY user (paginated) and schedules any missing-but-allowed welcome
 * post — it catches the two who connected before this rule shipped, plus any
 * future user whose trigger hiccuped (crash between pick and connect, etc.).
 * Fully idempotent through the ledger; a user error never breaks the walk.
 */
export const sweepPage = internalMutation({
  args: {
    cursor: v.optional(v.id("users")),
    fired: v.optional(v.number()),
    pageCount: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ fired: number; nextCursor?: Id<"users"> }> => {
    let fired = args.fired ?? 0;
    const PAGE = 60;
    const MAX_PAGES = 5000;

    const users = args.cursor
      ? await ctx.db
          .query("users")
          .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
          .order("asc")
          .take(PAGE)
      : await ctx.db.query("users").order("asc").take(PAGE);

    for (const user of users) {
      const userDoc = user as Doc<"users">;
      const tier = resolveTier(userDoc);
      // Cheap precheck before the full mutation: at least one platform is
      // connected and there is an active product selection.
      const connected = await Promise.all(
        (["facebook", "instagram"] as const).map(async (p) => ({
          p,
          ok: await platformConnected(ctx, user._id, p),
        })),
      );
      const tiktokConnected = tier === "premium" ? await platformConnected(ctx, user._id, "tiktok") : false;
      const anyConnected = connected.some((c) => c.ok) || tiktokConnected;
      if (!anyConnected) continue;

      const activeSelection = await ctx.db
        .query("distributorProducts")
        .withIndex("by_user_active", (q) => q.eq("userId", user._id).eq("isActive", true))
        .first();
      if (!activeSelection) continue;

      // Only sweep users with something outstanding (individual ledger
      // checks happen inside the per-platform mutation).
      const outstanding = await Promise.all(
        (["facebook", "instagram", "tiktok"] as const).map(async (p) => ({
          p,
          ok: !!(await ctx.db
            .query("welcomePostLedger")
            .withIndex("by_user_platform", (q: any) =>
              q.eq("userId", user._id).eq("platform", p),
            )
            .first()),
        })),
      );
      if (outstanding.every((o) => o.ok)) continue;

      fired++;
      try {
        await ctx.runMutation(internal.welcomePosts.ensureUserSweep, { userId: user._id });
      } catch (err) {
        console.error("[welcome-sweep] user sweep failed", user._id, err);
      }
    }

    const nextCursor =
      users.length === PAGE && (args.pageCount ?? 0) + 1 < MAX_PAGES
        ? users[users.length - 1]._id
        : undefined;
    if (nextCursor) {
      ctx.scheduler.runAfter(0, internal.welcomePosts.sweepPage, {
        cursor: nextCursor,
        fired,
        pageCount: (args.pageCount ?? 0) + 1,
      });
    }
    return { fired, nextCursor };
  },
});

/**
 * REPAIR — one more chance for a welcome post that already FAILED.
 *
 * The ledger promises the welcome post once per platform forever, so a row
 * that died (a transient Zernio rejection, an IG container that never became
 * ready, a publish before the retry rule existed) would otherwise leave that
 * newcomer permanently without the post on that platform. Each row is revived
 * AT MOST ONCE (`publishAttempts > 0` means the in-sweep retry already had its
 * turn), and when the revived attempt fails too it stays failed — no endless
 * loop, no daily churn on a platform that genuinely cannot publish.
 */
export const reviveFailedWelcomePosts = internalMutation({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args): Promise<{ revived: number; scanned: number }> => {
    const limit = Math.min(args.limit ?? 20, 50);
    const rows = await ctx.db
      .query("posts")
      .withIndex("by_status", (q) => q.eq("status", "failed"))
      .take(limit * 10);
    let revived = 0;
    for (const post of rows) {
      if (revived >= limit) break;
      if (post.isWelcomePost !== true) continue;
      // Already had its one repair (or its in-sweep retries): leave it.
      if ((post.publishAttempts ?? 0) > 0) continue;
      await ctx.db.patch(post._id, {
        status: "scheduled",
        publishAttempts: 1,
        // Due in a minute, so the very next sweep (or a kick) ships it.
        scheduledAt: Date.now() + 60_000,
      });
      revived++;
    }
    return { revived, scanned: rows.length };
  },
});

/** Cron entry — chains all pages internally, then repairs failed welcomes. */
export const cronWeeklyWelcomeSweep = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ fired: number; revived: number }> => {
    const result: { fired: number } = await ctx.runMutation(
      internal.welcomePosts.sweepPage,
      {},
    );
    // Self-healing: a welcome post that died is retried once, so the promise
    // ("every newcomer gets their reel") does not depend on a perfect day.
    const healed = await ctx.runMutation(
      internal.welcomePosts.reviveFailedWelcomePosts,
      {},
    );
    if (healed.revived > 0) {
      try {
        await ctx.scheduler.runAfter(
          WELCOME_PUBLISH_KICK_MS + 60_000,
          internal.facebookActions.publishDuePosts,
          {},
        );
      } catch (kickError) {
        console.error("[welcome] revive kick failed:", kickError);
      }
    }
    return { fired: result.fired, revived: healed.revived };
  },
});

/**
 * Platform-connected check across every lane (native OAuth, Zernio, legacy)
 * — the same union truth the planner's connectedPlatforms uses.
 */
async function platformConnected(
  ctx: any,
  userId: Id<"users">,
  platform: WelcomePlatform,
): Promise<boolean> {
  const has = (rows: any[], active: (r: any) => boolean) =>
    rows.some((r) => r?.platform === platform && active(r));
  try {
    const [native, zernio, legacy] = await Promise.all([
      ctx.db.query("connectedAccounts").withIndex("by_user", (q: any) => q.eq("userId", userId)).collect(),
      ctx.db.query("zernioAccounts").withIndex("by_user", (q: any) => q.eq("userId", userId)).collect(),
      ctx.db.query("socialAccounts").withIndex("by_user", (q: any) => q.eq("userId", userId)).collect(),
    ]);
    return (
      has(native, (r) => !!r.isActive) ||
      has(zernio, (r) => !!r.isActive) ||
      has(legacy, (r) => !!r.isConnected)
    );
  } catch {
    return false;
  }
}
