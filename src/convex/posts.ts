/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { v } from "convex/values";
import { query, mutation, internalQuery, internalMutation } from "./_generated/server";
import { api } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { getAuthUserId } from "@convex-dev/auth/server";
import { pickNextUnpostedMedia, mediaRotationSeed } from "./mediaIngestPolicy";
import { planStillOwned, postableImageAssets } from "./adMediaPolicy";
import { urlMatchTokens } from "./postCopyPolicy";
import { withBrandHashtagsLast } from "./brand";
import { applyRotationPublishStamp } from "./distributorProducts";
import { connectedPlatforms } from "./postPlanner";

/**
 * THE WELCOME RULE — RETRIES. A newcomer's one welcome post is the promise the
 * whole trial rests on ("start the trial → a reel is on Facebook AND
 * Instagram"), and the per-platform ledger has already recorded it as lived, so
 * a single transient failure (reel transfer timeout, IG container not ready, a
 * token hiccup) would otherwise cost them that post FOREVER. Three attempts,
 * five minutes apart: the publisher's 15-minute sweep picks the retry up.
 */
const WELCOME_PUBLISH_ATTEMPTS = 3;
const WELCOME_RETRY_DELAY_MS = 5 * 60 * 1000;

export const listByUser = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    // ELASTIC: newest 300 posts via index order — O(300) reads whether the
    // distributor has ten scheduled posts or ten years of daily posting.
    return await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(300);
  },
});

/** Get a post by its internal ID. */
export const getById = query({
  args: { postId: v.id("posts") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.postId);
  },
});

/** Get all scheduled posts that are due (called by the publish action). */
export const getDuePosts = query({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const scheduled = await ctx.db
      .query("posts")
      .withIndex("by_status", (q) => q.eq("status", "scheduled"))
      .collect();
    return scheduled.filter((p) => !p.scheduledAt || p.scheduledAt <= now);
  },
});

/**
 * PAGINATED due-posts query for the 300k-scale publisher. Walks ONLY posts
 * that are (status=scheduled AND scheduledAt <= now) via the composite index
 * — never the whole scheduled backlog. Returned in scheduledAt order so
 * earlier slots go out first, then in post-ID order for stable paging.
 */
export const getDuePostsPage = internalQuery({
  args: {
    now: v.number(),
    afterScheduledAt: v.optional(v.number()),
    afterId: v.optional(v.id("posts")),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const limit = Math.min(args.limit ?? 50, 100);
    let q = ctx.db
      .query("posts")
      .withIndex("by_status_scheduled", (iq) =>
        iq.eq("status", "scheduled").lte("scheduledAt", args.now),
      )
      .order("asc");
    if (args.afterScheduledAt !== undefined && args.afterId !== undefined) {
      q = q.filter((f) =>
        // (scheduledAt, _id) tuple ordering: strictly later slot, or same
        // slot but a later row ID (stable pagination across equal times).
        f.or(
          f.gt(f.field("scheduledAt"), args.afterScheduledAt!),
          f.and(
            f.eq(f.field("scheduledAt"), args.afterScheduledAt!),
            f.gt(f.field("_id"), args.afterId!),
          ),
        ),
      );
    }
    const page = await q.take(limit);
    return page.map((p) => ({
      _id: p._id,
      userId: p.userId,
      platform: p.platform,
      format: p.format,
      mediaType: p.mediaType,
      caption: p.caption,
      content: p.content,
      hashtags: p.hashtags,
      imageUrl: p.imageUrl,
      productId: p.productId,
      // RULE 1: pinned distributor-video reference — the publisher verifies
      // ownership before any send when this is set.
      videoGalleryId: p.videoGalleryId,
      // THE WELCOME RULE — the flag MUST cross this projection. The publisher
      // reads it to exempt the newcomer's one welcome post from the plan gate
      // and the TikTok quota; with it dropped here the exemption is dead code
      // and the welcome reel is refused before it ever leaves.
      isWelcomePost: p.isWelcomePost,
      postType: p.postType,
      scheduledAt: p.scheduledAt,
    }));
  },
});

/**
 * ALWAYS-CURRENT MEDIA (owner's rule): the UGC factory ships videos/photos
 * the moment they are finished, so a scheduled post must go out with the
 * product's CURRENT media — not the snapshot the weekly planner baked in.
 *
 * THE BUG THIS CLOSES: the old code kept the planned file whenever the product
 * still owned it. A video added to `videoAdUrls` after the week was planned
 * was therefore invisible to every already scheduled post, and the feed kept
 * showing the old file while the new one sat unused. The planned asset is now
 * kept only while the live pool is unchanged; when an upload/removal changes
 * the pool size, the due post takes the newest file that is not already
 * scheduled or published for this user. Successive due posts walk backwards
 * through the unused files, so every new upload gets a turn instead of being
 * buried behind the queue.
 *
 * The planner's ROTATION still wins while it is valid — no per-post hash is
 * used while the pool is stable, which is what previously let the same ad
 * image go out twice in one day.
 *
 * PHOTO fallback mirrors the planner's rotation rule (owner's update: every
 * chosen product must get its posts): a product with uploaded ad images keeps
 * rotating them; a product with NO ad image carries its OWN catalogue photo
 * (`officialPhotoUrl || imageUrl`) — the photo is that product's, so the
 * caption and picture can never disagree about what they are selling.
 */
export const refreshDuePostMedia = internalMutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args) => {
    const post = await ctx.db.get(args.postId);
    if (!post) return { imageUrl: undefined as string | undefined };
    const productId = post.productId;
    if (!productId) return { imageUrl: post.imageUrl };
    // Only the auto-poster rotates media. A distributor's own scheduled post
    // (creator is unset on posts.create) keeps the file they chose.
    if (post.creator !== "sumasales") return { imageUrl: post.imageUrl };
    const product = await ctx.db.get(productId);
    if (!product) return { imageUrl: post.imageUrl };

    const mediaType: "image" | "video" = post.mediaType === "video" ? "video" : "image";
    const videoAssets = (product.videoAdUrls ?? []).filter(
      (url) => typeof url === "string" && url.trim().length > 0,
    );
    const liveCount = mediaType === "video" ? videoAssets.length : postableImageAssets(product).length;

    // Pool unchanged and the planned file is still owned: preserve the
    // planner's rotation without paying for history reads on every send.
    const poolChanged = post.mediaAssetCount !== liveCount;
    if (!poolChanged && planStillOwned(post.imageUrl, product, mediaType)) {
      return { imageUrl: post.imageUrl };
    }

    // An upload/removal happened after planning, or the planned file is gone.
    // Check this user's queue/history for THIS product so the fresh file is
    // not one that is already waiting in another slot.
    const [scheduled, published] = await Promise.all([
      ctx.db
        .query("posts")
        .withIndex("by_user_product_status", (q) =>
          q.eq("userId", post.userId).eq("productId", productId).eq("status", "scheduled"),
        )
        .collect(),
      ctx.db
        .query("posts")
        .withIndex("by_user_product_status", (q) =>
          q.eq("userId", post.userId).eq("productId", productId).eq("status", "published"),
        )
        .order("desc")
        .take(60),
    ]);
    const usedUrls = [...scheduled, ...published]
      .filter((row) => row._id !== post._id)
      .map((row) => row.imageUrl)
      .filter((url): url is string => typeof url === "string" && url.length > 0);

    const imageUrl = pickNextUnpostedMedia(
      {
        mediaType,
        videos: product.videoAdUrls ?? [],
        images: product.adImageUrls ?? [],
        // OWN-CATALOGUE-PHOTO fallback (same rule as the planner's photo
        // lane): when the ad images are gone the post still goes out —
        // carrying this product's own picture, never another product's.
        officialPhotoUrl: product.officialPhotoUrl ?? product.imageUrl,
        plannedUrl: post.imageUrl,
      },
      usedUrls,
      mediaRotationSeed(post._id, post.scheduledAt),
    );

    if (imageUrl && imageUrl !== post.imageUrl) {
      await ctx.db.patch(args.postId, { imageUrl, mediaAssetCount: liveCount });
    }
    return { imageUrl };
  },
});

/**
 * RULE 1 — VIDEO OWNERSHIP RESOLUTION (publish time).
 * Returns the video file URL for a scheduled video post ONLY when the pinned
 * gallery row still exists AND its owner matches BOTH the pinned owner and
 * the post's owner. Any mismatch → no URL and a hard block: distributor 8's
 * video can never resolve onto distributor 5's post, no matter how old the
 * scheduled row is or what drifted in between. This is the second half of
 * the isolation guarantee (the first half is the guard in videoGallery.ts);
 * both are enforced independently so neither alone is trusted.
 */
export const getVideoForPost = internalQuery({
  args: { postId: v.id("posts") },
  handler: async (
    ctx,
    args,
  ): Promise<{
    videoUrl: string | null;
    blocked: boolean;
    reason?: string;
  }> => {
    const post = await ctx.db.get(args.postId);
    if (!post) return { videoUrl: null, blocked: true, reason: "post not found" };
    if (!post.videoGalleryId || !post.videoOwnerUserId) {
      return { videoUrl: null, blocked: false }; // not a distributor-video post
    }
    const video = await ctx.db.get(post.videoGalleryId);
    if (!video) {
      return { videoUrl: null, blocked: true, reason: "pinned video was deleted" };
    }
    if (video.userId !== post.videoOwnerUserId || video.userId !== post.userId) {
      return {
        videoUrl: null,
        blocked: true,
        reason: `ownership mismatch (video owner ${video.userId} vs post owner ${post.userId})`,
      };
    }
    const url = await ctx.storage.getUrl(video.videoStorageId as any);
    if (!url) {
      return { videoUrl: null, blocked: true, reason: "video file missing from storage" };
    }
    return { videoUrl: url, blocked: false };
  },
});

/**
 * CLEAR THE DOOMED QUEUE — scheduled posts for a platform the distributor no
 * longer has connected.
 *
 * The planner refuses to schedule a disconnected platform, but a connection
 * can die mid-week and its already-planned rows stay in the queue, then fail
 * one by one at their slots ("posts didn't go through" every few hours for an
 * account the distributor had already unplugged). Bounded, owner-scoped and
 * dry-runnable; deleting the row is safe because the slot is re-planned the
 * moment the platform is connected again (identity = platform + time, and a
 * deleted row no longer blocks it).
 */
export const purgeDisconnectedScheduledPosts = internalMutation({
  args: { dryRun: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const dryRun = args.dryRun === true;
    const doomed: Doc<"posts">[] = [];
    let scanned = 0;
    let cursor: string | null = null;
    // Bounded walk of the scheduled queue (a few pages, never the whole table).
    for (let page = 0; page < 20; page++) {
      const result = await ctx.db
        .query("posts")
        .withIndex("by_status_scheduled", (q) => q.eq("status", "scheduled"))
        .paginate({ cursor, numItems: 200 });
      const platformsByUser = new Map<string, Set<string>>();
      for (const post of result.page) {
        scanned++;
        let platforms = platformsByUser.get(post.userId);
        if (!platforms) {
          platforms = new Set<string>(
            Array.from(await connectedPlatforms(ctx, post.userId)),
          );
          platformsByUser.set(post.userId, platforms);
        }
        if (!platforms.has(post.platform)) doomed.push(post);
      }
      cursor = result.continueCursor;
      if (result.isDone) break;
    }

    const byPlatform: Record<string, number> = {};
    for (const post of doomed) {
      byPlatform[post.platform] = (byPlatform[post.platform] ?? 0) + 1;
    }

    // Delete AFTER the walk — never inside a paginated read.
    if (!dryRun) {
      for (const post of doomed) await ctx.db.delete(post._id);
    }

    return {
      scanned,
      doomed: doomed.length,
      deleted: dryRun ? 0 : doomed.length,
      byPlatform,
    };
  },
});

/**
 * Mark a post failed WITHOUT needing auth (the publisher action path; the
 * public updateStatus mutation requires the caller to own the post).
 *
 * EXCEPTION — THE WELCOME RULE: a WELCOME post is RETRIED, never dropped on the
 * first failure. Every publish failure in the sweep funnels through this
 * mutation, so the retry here covers every lane (reel transfer, IG container,
 * Zernio, native) without touching each call site. `publishAttempts` on the
 * row is the budget; when it is spent the post fails honestly like any other.
 */
export const markFailedInternal = internalMutation({
  args: {
    postId: v.id("posts"),
    // WHY it failed, when the caller knows. Without it a failed TikTok post is
    // a bare `status: "failed"` and nobody — not the owner, not support — can
    // tell a dead connection from a quota limit from a platform rejection.
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const post = await ctx.db.get(args.postId);
    const why = args.reason?.slice(0, 500);

    if (post?.isWelcomePost) {
      const attempts = (post.publishAttempts ?? 0) + 1;
      if (attempts < WELCOME_PUBLISH_ATTEMPTS) {
        // Back to "scheduled" a few minutes out: the SAME row (so the ledger
        // still owns it) goes out on a later sweep with no extra ledger write.
        await ctx.db.patch(args.postId, {
          status: "scheduled",
          publishAttempts: attempts,
          scheduledAt: Date.now() + WELCOME_RETRY_DELAY_MS,
          ...(why ? { publishError: why } : {}),
        });
        console.warn(
          `[welcome] post ${args.postId} publish attempt ${attempts} failed — retrying in 5 minutes`,
        );
        return;
      }
      await ctx.db.patch(args.postId, {
        status: "failed",
        publishAttempts: attempts,
        ...(why ? { publishError: why } : {}),
      });
    } else {
      await ctx.db.patch(args.postId, {
        status: "failed",
        ...(why ? { publishError: why } : {}),
      });
    }

    // RULE 1 bookkeeping: a distributor video whose post failed must show it
    // — otherwise the gallery row sits on "posting" forever. (A retried
    // welcome post keeps its gallery row in "posting" until it either ships
    // or runs out of attempts.)
    if (post?.videoGalleryId) {
      const video = await ctx.db.get(post.videoGalleryId);
      if (video && video.status === "posting") {
        await ctx.db.patch(video._id, { status: "failed" });
      }
    }
  },
});

/**
 * RULE 1 bookkeeping: report a successful video publish back to the owning
 * gallery row. The post row carries videoGalleryId (pinned at creation); the
 * video flips to "posted" and records the platform hit. Without this the
 * video stayed "posting" forever even though the reel went live.
 */
export const markVideoPostedInternal = internalMutation({
  args: {
    postId: v.id("posts"),
    platform: v.union(v.literal("facebook"), v.literal("instagram"), v.literal("tiktok")),
    platformPostId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const post = await ctx.db.get(args.postId);
    if (!post?.videoGalleryId) return { updated: false };
    const video = await ctx.db.get(post.videoGalleryId);
    if (!video) return { updated: false };
    // Ownership re-check even here: only the video's owner row is touched.
    if (video.userId !== post.userId) return { updated: false };
    await ctx.db.patch(video._id, {
      status: "posted",
      postedPlatforms: [
        ...video.postedPlatforms,
        {
          platform: args.platform,
          postedAt: Date.now(),
          postId: args.platformPostId,
          status: "success" as const,
        },
      ],
    });
    return { updated: true };
  },
});

/**
 * RULE 1 hygiene: any distributor video left in "posting" for over 24h is a
 * dead publish attempt (crashed action, lost sweep) — mark it failed so the
 * gallery never lies and stale media is never retried against drifted state.
 * Paginated (never a full-table scan): one bounded pass per run.
 */
export const failStalePostingVideos = internalMutation({
  args: {},
  handler: async (ctx) => {
    const cutoff = Date.now() - 24 * 60 * 60 * 1000;
    let fixed = 0;
    let cursor: string | null = null;
    for (let page = 0; page < 8; page++) {
      const result = await ctx.db.query("videoGallery").paginate({
        cursor,
        numItems: 100,
      });
      for (const video of result.page) {
        if (video.status === "posting" && video.uploadedAt < cutoff) {
          await ctx.db.patch(video._id, { status: "failed" });
          fixed++;
        }
      }
      cursor = result.continueCursor;
      if (result.isDone) break;
    }
    return { fixed };
  },
});

/**
 * MANDATORY RULE — does this inbound platform post ID belong to a post the
 * SYSTEM published? The AI only watches its own work: comments on anything
 * else (the distributor's old posts, other people's posts) are ignored.
 * Checked across every lane (native Facebook, Zernio, Instagram, TikTok) via
 * the platformPostIds list plus the per-platform columns.
 */
export const isSystemPost = internalQuery({
  args: { userId: v.id("users"), platformPostId: v.string() },
  handler: async (ctx, args) => {
    if (!args.platformPostId) return false;
    const posts = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const published = posts.filter((p) => p.status === "published");
    return published.some((p) =>
      p.platformPostIds?.includes(args.platformPostId) ||
      p.facebookPostId === args.platformPostId ||
      p.instagramPostId === args.platformPostId ||
      p.tiktokPostId === args.platformPostId,
    );
  },
});

/**
 * The system post row behind an inbound platform post ID — the like-event
 * lane needs the SAME mandatory watch-rule as comments (a like only counts
 * on a post the SYSTEM published), plus the product name so the like-lead
 * intro DM names the right product. Returns null for strangers' content.
 */
export const systemPostByPlatformId = internalQuery({
  args: { userId: v.id("users"), platformPostId: v.string() },
  handler: async (ctx, args) => {
    if (!args.platformPostId) return null;
    const posts = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const published = posts.filter((p) => p.status === "published");
    const row = published.find((p) =>
      p.platformPostIds?.includes(args.platformPostId) ||
      p.facebookPostId === args.platformPostId ||
      p.instagramPostId === args.platformPostId ||
      p.tiktokPostId === args.platformPostId,
    );
    if (!row) return null;
    const product = row.productId ? await ctx.db.get(row.productId) : null;
    return {
      postId: row._id,
      productName: product?.name ?? null,
      platform: row.platform,
    };
  },
});

/**
 * Backfill: any posts already marked published (system-created) get their
 * known platform IDs normalized into platformPostIds so the watch-rule also
 * covers them. Safe to run repeatedly.
 */
export const backfillSystemPostIds = internalMutation({
  args: {},
  handler: async (ctx) => {
    const posts = await ctx.db.query("posts").collect();
    let fixed = 0;
    for (const p of posts) {
      const ids = [p.facebookPostId, p.instagramPostId, p.tiktokPostId].filter(
        (x): x is string => !!x,
      );
      if (ids.length === 0) continue;
      const merged = Array.from(new Set([...(p.platformPostIds ?? []), ...ids]));
      if (merged.length !== (p.platformPostIds ?? []).length) {
        await ctx.db.patch(p._id, { platformPostIds: merged });
        fixed++;
      }
    }
    return { fixed };
  },
});

/** Mark a post as published and store the platform post ID(s) for the watch-rule. */
export const markPublished = internalMutation({
  args: {
    postId: v.id("posts"),
    facebookPostId: v.optional(v.string()),
    instagramPostId: v.optional(v.string()),
    tiktokPostId: v.optional(v.string()),
    platformPostUrl: v.optional(v.string()), // live URL from Zernio — extra watch-token (e.g. /p/DGx7Yk2ScAb/)
    /**
     * THE COPY THAT ACTUALLY WENT OUT. A scheduled row carries the planner's
     * placeholder ("Scheduled reel for X"); the real caption is generated at
     * publish time. Without writing it back, the dashboard's Recent Activity
     * shows that placeholder forever — a distributor reading it concludes the
     * post was never really made. Store what the customer saw.
     */
    caption: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const post = await ctx.db.get(args.postId);
    if (!post) return;
    const newIds = [
      args.facebookPostId,
      args.instagramPostId,
      args.tiktokPostId,
      // Zernio/live URLs: every PATH segment is a potential match token
      // because some platforms surface the short-code (IG /p/<code>,
      // FB /posts/<id>) as the comment's platformPostId. Splitting the raw URL
      // also produced "https:" and "www.facebook.com" — scheme and host stored
      // as if they were post IDs.
      ...urlMatchTokens(args.platformPostUrl),
    ].filter((x): x is string => !!x);
    const merged = Array.from(new Set([...(post.platformPostIds ?? []), ...newIds]));
    await ctx.db.patch(args.postId, {
      status: "published",
      publishedAt: post.publishedAt ?? Date.now(),
      ...(args.facebookPostId ? { facebookPostId: args.facebookPostId } : {}),
      ...(args.instagramPostId ? { instagramPostId: args.instagramPostId } : {}),
      ...(args.tiktokPostId ? { tiktokPostId: args.tiktokPostId } : {}),
      ...(args.caption ? { caption: args.caption.slice(0, 2200) } : {}),
      platformPostIds: merged.length > 0 ? merged : post.platformPostIds,
    });
    // ROTATION FEEDBACK LOOP: stamp the product's rotation state on the FIRST
    // transition into "published" only — a retried/failed-then-retried post
    // or a status re-set must never double-count postCount. Best-effort:
    // never fails the publish.
    if (post.productId && post.status !== "published") {
      await applyRotationPublishStamp(ctx.db, post.userId, post.productId);
    }
  },
});

export const getStats = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId)
      return {
        totalPosts: 0,
        publishedPosts: 0,
        scheduledPosts: 0,
        totalViews: 0,
        totalEngagement: 0,
        totalReach: 0,
        totalLikes: 0,
        totalComments: 0,
        measuredPosts: 0,
        whatsappClicks: 0,
      };

    const posts = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    // REAL ANALYTICS (zernioAnalytics.ts writes platformMetrics on every
    // measured post): the dashboard shows the platforms' own reach / likes /
    // comments, and `measuredPosts` tells the UI how many posts those totals
    // actually cover — an unmeasured post is never averaged in as a zero.
    return {
      totalPosts: posts.length,
      publishedPosts: posts.filter((p) => p.status === "published").length,
      scheduledPosts: posts.filter((p) => p.status === "scheduled").length,
      totalViews: posts.reduce((acc, p) => acc + p.views, 0),
      totalEngagement: posts.reduce((acc, p) => acc + p.engagement, 0),
      totalReach: posts.reduce((acc, p) => acc + (p.platformMetrics?.reach ?? 0), 0),
      totalLikes: posts.reduce((acc, p) => acc + (p.platformMetrics?.likes ?? 0), 0),
      totalComments: posts.reduce((acc, p) => acc + (p.platformMetrics?.comments ?? 0), 0),
      measuredPosts: posts.filter((p) => !!p.metricsUpdatedAt).length,
      whatsappClicks: posts.reduce((acc, p) => acc + p.whatsappClicks, 0),
    };
  },
});

export const create = mutation({
  args: {
    productId: v.optional(v.id("products")),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    content: v.string(),
    caption: v.string(),
    hashtags: v.array(v.string()),
    imageUrl: v.optional(v.string()),
    status: v.union(
      v.literal("draft"),
      v.literal("scheduled"),
      v.literal("published"),
    ),
    scheduledAt: v.optional(v.number()),
    postType: v.union(
      v.literal("product"),
      v.literal("testimonial"),
      v.literal("promotion"),
      v.literal("health_tip"),
      v.literal("lifestyle"),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Mandatory plan gate: store links in captions are premium-only.
    const user = await ctx.db.get(userId);
    const plan = user && "subscriptionPlan" in user ? (user.subscriptionPlan as string) || "free" : "free";
    const expires = user && "subscriptionExpiresAt" in user ? user.subscriptionExpiresAt : undefined;
    // Inner Circle members (promotional code) ride premium per the owner's rule.
    const isPremium =
      !!(user as any)?.innerCircle?.active ||
      (!!(expires && Date.now() < expires) && plan === "premium");
    const caption = isPremium ? args.caption : scrubStoreLinks(args.caption).caption;

    return await ctx.db.insert("posts", {
      userId,
      ...args,
      caption,
      // Owner's rule: EVERY post carries the brand signature #bfsuma
      // #bfsumakenya — enforced server-side, no matter what the client sends.
      hashtags: withBrandHashtagsLast(args.hashtags),
      // A scheduled post MUST carry scheduledAt — the publisher's due-posts
      // index query only sees rows with it. Default to "due now".
      scheduledAt: args.status === "scheduled" ? (args.scheduledAt ?? Date.now()) : args.scheduledAt,
      publishedAt: args.status === "published" ? Date.now() : undefined,
      whatsappClicks: 0,
      views: 0,
      engagement: 0,
    });
  },
});

export const updateStatus = mutation({
  args: {
    postId: v.id("posts"),
    status: v.union(
      v.literal("draft"),
      v.literal("scheduled"),
      v.literal("published"),
      v.literal("failed"),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const post = await ctx.db.get(args.postId);
    if (!post || post.userId !== userId) throw new Error("Not authorized");
    await ctx.db.patch(args.postId, {
      status: args.status,
      publishedAt: args.status === "published" ? Date.now() : post.publishedAt,
    });
    // Rotation feedback loop: a manual publish counts once, on the FIRST
    // transition into "published" (no double-count on status re-sets).
    if (args.status === "published" && post.status !== "published" && post.productId) {
      await applyRotationPublishStamp(ctx.db, userId, post.productId);
    }
  },
});

export const remove = mutation({
  args: { postId: v.id("posts") },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const post = await ctx.db.get(args.postId);
    if (!post || post.userId !== userId) throw new Error("Not authorized");
    await ctx.db.delete(args.postId);
  },
});

/**
 * Auto-publish a pre-generated post. Called after the AI generates content.
 */
export const autoPublish = mutation({
  args: {
    productId: v.id("products"),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    content: v.string(),
    caption: v.string(),
    hashtags: v.array(v.string()),
    postType: v.union(
      v.literal("product"),
      v.literal("testimonial"),
      v.literal("promotion"),
      v.literal("health_tip"),
      v.literal("lifestyle"),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Mandatory plan gate: store links in captions are premium-only.
    const user = await ctx.db.get(userId);
    const plan = user && "subscriptionPlan" in user ? (user.subscriptionPlan as string) || "free" : "free";
    const expires = user && "subscriptionExpiresAt" in user ? user.subscriptionExpiresAt : undefined;
    // Inner Circle members (promotional code) ride premium per the owner's rule.
    const isPremium =
      !!(user as any)?.innerCircle?.active ||
      (!!(expires && Date.now() < expires) && plan === "premium");
    const caption = isPremium ? args.caption : scrubStoreLinks(args.caption).caption;

    const postId = await ctx.db.insert("posts", {
      userId,
      productId: args.productId,
      platform: args.platform,
      content: args.content,
      caption,
      // Owner's rule: brand hashtags are compulsory on every post.
      hashtags: withBrandHashtagsLast(args.hashtags),
      status: "published",
      scheduledAt: Date.now(),
      publishedAt: Date.now(),
      postType: args.postType,
      creator: "sumasales",
      whatsappClicks: 0,
      views: 0,
      engagement: 0,
    });
    // Rotation feedback loop: direct AI publishes stamp the rotation too.
    await applyRotationPublishStamp(ctx.db, userId, args.productId);
    return postId;
  },
});

/**
 * Get recent activity for the dashboard feed.
 */
export const recentActivity = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const limit = args.limit ?? 10;
    const posts = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(limit);

    return posts.map((p) => ({
      id: p._id,
      type: "post" as const,
      platform: p.platform,
      caption: p.caption.slice(0, 120),
      status: p.status,
      postType: p.postType,
      // WHY a failed post failed. The WhatsApp digest points the distributor
      // at their dashboard for the reason; without this field the row said
      // only "failed" and the reason existed solely in the database.
      publishError: p.publishError ?? null,
      // WHATSAPP TAPS on this exact post — the paid dashboard shows the count
      // beside the post it came from, not just as an account-wide total.
      whatsappClicks: p.whatsappClicks ?? 0,
      createdAt: p.publishedAt ?? p.scheduledAt ?? p._creationTime,
    }));
  },
});

/**
 * POSTS THAT COULD NOT PUBLISH — the destination the WhatsApp digest points
 * at ("the reason is on your dashboard").
 *
 * The dashboard's Recent Activity list is ordered by when a row was CREATED,
 * so a post planned a week ago and rejected this morning could already be off
 * the list — which is how a distributor ends up being told to look at a
 * dashboard that shows nothing. This query returns the NEWEST FAILURES by the
 * time they failed, with the recorded reason, bounded to one indexed read.
 */
export const failedPosts = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const limit = Math.min(args.limit ?? 5, 10);
    // Bounded: the newest 50 failed rows for THIS owner, never a table scan.
    const failed = await ctx.db
      .query("posts")
      .withIndex("by_user_status", (q) => q.eq("userId", userId).eq("status", "failed"))
      .order("desc")
      .take(50);
    return failed
      .map((p) => ({
        id: p._id,
        platform: p.platform,
        format: p.format ?? null,
        reason: p.publishError ?? null,
        // A post fails when its slot came due — that is when the distributor
        // cares about it, and it is the timestamp the digest counted.
        failedAt: p.scheduledAt ?? p._creationTime,
      }))
      .sort((a, b) => b.failedAt - a.failedAt)
      .slice(0, limit);
  },
});

/**
 * Cron-compatible: Generate scheduled posts for all distributors.
 * Called by the daily cron job. Finds all scheduled posts due now and publishes them.
 */
/**
 * MANDATORY PLAN GATE: an online-store link may appear in a post caption only
 * for premium distributors. This scrubber strips any store URL at the single
 * choke point before publishing, so no basic/free/trial post can ever carry
 * one on any platform.
 */
export function scrubStoreLinks(caption: string): { caption: string; removed: boolean } {
  const storeLinkRegex = /https?:\/\/\S*\/store\/[^\s)]*/gi;
  const removed = storeLinkRegex.test(caption);
  if (!removed) return { caption, removed: false };
  let cleaned = caption.replace(storeLinkRegex, "");
  // Drop any dangling "Order online:" / "🛒 Shop:" line left behind.
  cleaned = cleaned
    .replace(/\n?\s*(🛒\s*)?(Order online|Shop online|Buy online)\s*:?\s*$/gim, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { caption: cleaned, removed: true };
}

