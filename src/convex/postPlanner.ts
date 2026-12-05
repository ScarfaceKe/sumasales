/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * POST PLANNER — the single source of truth for WHAT each plan posts, WHERE,
 * and WHEN. Every scheduled post enters the world through here, so the plans
 * can never drift apart or leak into each other:
 *
 *   FREE    → 1 photo/day, FACEBOOK ONLY (their AI cannot post anywhere else)
 *   BASIC   → 3 posting SLOTS/day (09:00, 13:00, 19:00) and EVERY slot is a
 *             VIDEO REEL posted to BOTH Facebook AND Instagram — 3 videos a
 *             day on each platform, 6 in total (owner's rule). No TikTok, no
 *             stories — those are what Premium adds.
 *   PREMIUM → 14 posts/day, VIDEO-WEIGHTED (owner's spec): 5 photos (3 feed
 *             + the 2 stories) and 8 videos, PLUS one TikTok story. FB and IG
 *             reels always run together — 14:00 AND 19:00 (prime time). Platform rules baked in:
 *               Facebook  — feed photo 09:00, feed VIDEO 13:00 (FB feed mixes
 *                           photos and videos), reels 14:00 + 19:00, story 18:30
 *               Instagram — feed photos 09:00 + 13:00, reels 14:00 + 19:00,
 *                           story 18:35
 *               TikTok    — videos at 09:00 / 13:00 / 16:00, story (photo) 20:00
 *             Net: 14 posts/day — 5 photos, 8 videos, 3 stories.
 *
 * Platform rules baked into the matrix (owner's spec):
 *   - TikTok is videos-only, premium-only (24/7 videos).
 *   - Reels (FB + IG) are videos-only — they never fall back to a photo. A
 *     catalogue that owns no video ad at all therefore cannot fill a reel
 *     slot; for BASIC (whose whole plan is reels) the slot then becomes the
 *     honest feed photo at the same time (see the planPage fallback) so a
 *     paying subscriber is never left with nothing posted.
 *   - Basic plans still do not touch TikTok or stories: video + reels ARE the
 *     basic plan; the premium step up is TikTok, stories and 8 videos a day.
 *   - Facebook feed: photos and videos combined.
 *   - Instagram feed: photos (reels carry the videos).
 *   - Stories: premium-only, one per day per platform (FB + IG + TikTok) —
 *     a story is always a PHOTO, never a video.
 *   - TikTok FEED posts are videos-only (the daily story is the one photo
 *     lane TikTok gets).
 *   - A post is ONLY scheduled for a platform the distributor actually
 *     connected (native OAuth, Zernio, or legacy socialAccounts).
 *
 * The plan is resolved LIVE from the user row at schedule time and AGAIN at
 * publish time (facebookActions.publishDuePosts → publishAllowedForTier) — a
 * downgrade between scheduling and publishing cannot smuggle a premium or
 * off-platform post out.
 */
import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { resolveTier } from "./miniAi";
import { withBrandHashtagsLast } from "./brand";
import {
  cleanAssets,
  exclusionsForSlot,
  createDayUseTracker,
  createRotationLedger,
  NAIROBI_OFFSET_MS,
  nairobiDayKey,
  pickRotatedAd,
  seedRotationFromPosts,
  type DayUseTracker,
  type RotationCandidate,
  type RotationSeedEntry,
} from "./adRotationPolicy";
import { hasAdAsset, postableImageAssets } from "./adMediaPolicy";
import { mediaRotationSeed, pickNextUnpostedMedia } from "./mediaIngestPolicy";
import { rotateHashtags } from "./hashtagRotationPolicy";

/** The compulsory brand pair every post ends with. */
export const BRAND_TAGS = ["#bfsuma", "#bfsumakenya"];

export type PostTier = "free" | "basic" | "premium";
export type PostFormat = "feed" | "reel" | "story";
export type PostPlatform = "facebook" | "instagram" | "tiktok";

export type SlotSpec = {
  platform: PostPlatform;
  format: PostFormat;
  mediaType: "image" | "video";
  hour: number; // Nairobi local hour
  minute: number;
};

/**
 * The matrix. Pure data below so tests can lock the exact contract:
 * free = 1 FB photo; basic = 3 video reels on EACH of Facebook and Instagram
 * plus 2 stories a day (FB + IG); premium = 8 videos + 5 photo posts + one
 * story each on FB, IG and TikTok (TikTok feed stays videos-only).
 */
export const PLAN_MATRIX: Record<PostTier, SlotSpec[]> = {
  free: [
    { platform: "facebook", format: "feed", mediaType: "image", hour: 9, minute: 0 },
  ],
  // Every slot hits BOTH platforms — the owner's rule (no alternating) — and
  // every video slot is a REEL (owner's rule: "the basic user should get
  // 3 videos a day on instagram and facebook on the specified time"). Three
  // times a day, one reel on each platform: 3 videos a day per platform, plus
  // the daily pair of stories the basic plan now includes (FB + IG). TikTok
  // stays the premium step up.
  basic: [
    { platform: "facebook", format: "reel", mediaType: "video", hour: 9, minute: 0 },
    { platform: "instagram", format: "reel", mediaType: "video", hour: 9, minute: 0 },
    { platform: "facebook", format: "reel", mediaType: "video", hour: 13, minute: 0 },
    { platform: "instagram", format: "reel", mediaType: "video", hour: 13, minute: 0 },
    { platform: "facebook", format: "reel", mediaType: "video", hour: 19, minute: 0 },
    { platform: "instagram", format: "reel", mediaType: "video", hour: 19, minute: 0 },
    { platform: "facebook", format: "story", mediaType: "image", hour: 18, minute: 30 },
    { platform: "instagram", format: "story", mediaType: "image", hour: 18, minute: 35 },
  ],
  // 16 posts/day, video-weighted (owner's spec): 8 videos + 5 photo posts +
  // 3 stories. FB & IG reels always share a time (14:00 + 19:00); TikTok feed
  // is videos-only and its story is a photo.
  premium: [
    { platform: "facebook", format: "feed", mediaType: "image", hour: 9, minute: 0 },
    { platform: "instagram", format: "feed", mediaType: "image", hour: 9, minute: 0 },
    { platform: "tiktok", format: "feed", mediaType: "video", hour: 9, minute: 0 },
    // The 4th and 5th photo posts (FB 11:00, IG 17:00) — the owner's
    // "5 photo posts" on top of the three above.
    { platform: "facebook", format: "feed", mediaType: "image", hour: 11, minute: 0 },
    { platform: "facebook", format: "feed", mediaType: "video", hour: 13, minute: 0 },
    { platform: "instagram", format: "feed", mediaType: "image", hour: 13, minute: 0 },
    { platform: "tiktok", format: "feed", mediaType: "video", hour: 13, minute: 0 },
    { platform: "facebook", format: "reel", mediaType: "video", hour: 14, minute: 0 },
    { platform: "instagram", format: "reel", mediaType: "video", hour: 14, minute: 0 },
    { platform: "tiktok", format: "feed", mediaType: "video", hour: 16, minute: 0 },
    { platform: "instagram", format: "feed", mediaType: "image", hour: 17, minute: 0 },
    { platform: "facebook", format: "story", mediaType: "image", hour: 18, minute: 30 },
    { platform: "instagram", format: "story", mediaType: "image", hour: 18, minute: 35 },
    { platform: "facebook", format: "reel", mediaType: "video", hour: 19, minute: 0 },
    { platform: "instagram", format: "reel", mediaType: "video", hour: 19, minute: 0 },
    { platform: "tiktok", format: "story", mediaType: "image", hour: 20, minute: 0 },
  ],
};

export function slotsForTier(tier: PostTier): SlotSpec[] {
  return PLAN_MATRIX[tier] ?? PLAN_MATRIX.free;
}

/**
 * PUBLISH-TIME GUARD — the belt-and-suspenders check the publisher runs on
 * every due post before it goes live. The matrix decides what gets scheduled;
 * THIS decides what may actually leave. Even if a bug scheduled a wrong post,
 * it dies here instead of reaching the wrong plan's audience.
 */
export function publishAllowedForTier(
  tier: PostTier,
  post: {
    platform: PostPlatform;
    mediaType?: "image" | "video" | null;
    format?: PostFormat | null;
    /** THE WELCOME RULE: a flagged welcome post is allowed outside the matrix. */
    isWelcomePost?: boolean | null;
  },
): { allowed: boolean; reason?: string } {
  // THE WELCOME RULE (owner's, forever): a newcomer's ONE welcome reel/post is
  // published as-is, whichever plan they are on — it is the moment the agent
  // proves itself. Eligibility (newcomer + products + connected platform) is
  // enforced by welcomePosts.ts; the flag on the row is what lets the lane
  // carry it, and a row with the flag can only exist via that module.
  if (post.isWelcomePost) {
    return { allowed: true };
  }
  // FREE — Facebook photos only (their AI cannot post anywhere else, and
  // video/reels are part of what a plan pays for).
  if (tier === "free" && post.platform !== "facebook") {
    return { allowed: false, reason: "free plan posts to Facebook only" };
  }
  if (tier === "free" && (post.mediaType === "video" || post.format === "reel")) {
    return { allowed: false, reason: "free plan posts photos only — video and reels come with a plan" };
  }
  // TIKTOK IS PREMIUM-ONLY, on every tier below premium.
  if (tier !== "premium" && post.platform === "tiktok") {
    return { allowed: false, reason: "TikTok is premium-only — basic posts video reels on Facebook and Instagram" };
  }
  // STORIES: basic gets the daily FB + IG pair; TikTok stories stay premium
  // (that platform is blocked above for every tier below premium).
  if (tier === "free" && post.format === "story") {
    return { allowed: false, reason: "free plan posts one Facebook photo a day" };
  }
  // BASIC POSTS VIDEO REELS — that IS the basic plan (owner's rule: "3 videos
  // a day on instagram and facebook on the specified time"). Video and reels
  // are therefore NOT blocked below premium any more; only TikTok and stories
  // are, and both are handled above.
  // Premium-only platform honesty: TikTok FEED posts NEVER carry a photo
  // (videos-only) and reels NEVER carry a photo — a downgrade between
  // scheduling and publishing cannot smuggle a photo through either lane.
  // The TikTok STORY is the one photo lane TikTok has.
  if (
    post.platform === "tiktok" &&
    post.format !== "story" &&
    post.mediaType !== "video"
  ) {
    return { allowed: false, reason: "TikTok feed posts are videos-only" };
  }
  if (post.format === "reel" && post.mediaType !== "video") {
    return { allowed: false, reason: "reels are videos-only" };
  }
  if (post.format === "story" && post.mediaType === "video") {
    return { allowed: false, reason: "stories are photos — a video never goes out as a story" };
  }
  return { allowed: true };
}

/** Nairobi is UTC+3 all year (no DST) — shared with the rotation policy so
 *  the planner's slot maths and the "same day" rule agree on one clock. */

/** Convert "tomorrow + N days at Nairobi HH:MM" into an absolute UTC ms timestamp. */
export function slotTimeUtc(daysFromTomorrow: number, hour: number, minute: number, now = Date.now()): number {
  const nairobiNow = new Date(now + NAIROBI_OFFSET_MS);
  // Midnight Nairobi of (tomorrow + daysFromTomorrow)
  const base = Date.UTC(
    nairobiNow.getUTCFullYear(),
    nairobiNow.getUTCMonth(),
    nairobiNow.getUTCDate() + 1 + daysFromTomorrow,
    0,
    0,
    0,
    0,
  );
  return base + hour * 60 * 60 * 1000 + minute * 60 * 1000 - NAIROBI_OFFSET_MS;
}

/**
 * TODAY's occurrence of a Nairobi slot — literally `slotTimeUtc(-1, …)`.
 *
 * IMMEDIATE EFFECT (owner's spec): joining at 10:00 means the first auto-post
 * goes out at TODAY's next scheduled slot (13:00 for basic), never "tomorrow".
 * This can land in the past, so the scheduler keeps it only while
 * `todaySlotUtc(…) > now`; after the day's slots have passed it drops out and
 * day 0's tomorrow slot takes over — a night joiner gets the morning post.
 */
export function todaySlotUtc(hour: number, minute: number, now = Date.now()): number {
  return slotTimeUtc(-1, hour, minute, now);
}

/**
 * Content-type rotation per weekday (Nairobi). Kept from the old scheduler so
 * the mix of product / health-tip / testimonial / lifestyle content survives.
 */
const CONTENT_TYPE_BY_DAY: Record<number, "product" | "health_tip" | "testimonial" | "lifestyle"> = {
  0: "lifestyle",
  1: "product",
  2: "health_tip",
  3: "product",
  4: "testimonial",
  5: "product",
  6: "lifestyle",
};

/**
 * How many recent PUBLISHED posts seed the rotation ledger. Every scheduled
 * row is seeded separately (the idempotency query already fetched them, so
 * that costs no extra read); this bound only keeps a long-tenured account's
 * published history from turning into an unbounded read.
 */
const ROTATION_SEED_LIMIT = 60;

export const MAX_PRODUCTS = 60; // The live catalogue is 45+ products. The old 24 cap
                         // silently dropped 15 of a real 39-product rotation,
                         // so selected products and their uploaded videos never
                         // reached a slot. 60 covers the catalogue while still
                         // leaving a rail for pathological data.

function engagementScore(dp: Doc<"distributorProducts">): number {
  return (dp.totalClicks || 0) + (dp.totalEngagement || 0) + (dp.totalViews || 0);
}

function recBoost(rec: Doc<"smartRecommendations"> | null | undefined, productId: Id<"products">): number {
  if (!rec) return 0;
  if (rec.prioritizeProducts.some((p) => p.productId === productId)) return 1;
  if (rec.deprioritizeProducts.some((p) => p.productId === productId)) return -1;
  return 0;
}



/**
 * Build the rotation lane for one media type.
 *
 * PHOTO LANE (owner's update): EVERY product a distributor chose must
 * actually get scheduled posts. A product with uploaded ad images serves
 * those ads; a product with NO ad image serves its own catalogue photo —
 * the caption and the picture always agree, because the photo IS that
 * product's. Only a product with neither an ad nor an own photo is out of
 * the photo lane, and then only because there is genuinely no picture.
 *
 * VIDEO LANE: unchanged — a product must own a REAL video ad to serve a
 * video slot (a video cannot be invented).
 */
function buildLane(docs: Doc<"products">[], mediaType: "image" | "video"): RotationCandidate[] {
  return (mediaType === "video"
    ? docs
        .filter((product) => hasAdAsset(product, "video"))
        .map((product) => ({
          productId: product._id as string,
          assets: cleanAssets(product.videoAdUrls),
        }))
    : docs
        .map((product) => ({
          productId: product._id as string,
          assets: postableImageAssets(product),
        }))
  ).filter((candidate) => candidate.assets.length > 0);
}

/**
 * Seed the rotation ledger from what the user ALREADY has in the feed, so the
 * very first slot of a planning run cannot re-serve the ad that went out an
 * hour ago (the owner's screenshot: "the same ad as the first time"). The
 * newest post carries the newest pick index — exactly as if this run had
 * produced it.
 */
function rotationSeedEntries(posts: Doc<"posts">[]): RotationSeedEntry[] {
  return posts.map((p) => ({
    productId: p.productId ?? null,
    asset: p.imageUrl ?? null,
    // Lane matters: without it a seeded post would count against BOTH lanes
    // and hide how stale a product's photos (or videos) really are.
    mediaType: p.mediaType === "image" || p.mediaType === "video" ? p.mediaType : null,
    at: Math.max(p.publishedAt ?? 0, p.scheduledAt ?? 0),
  }));
}

// ─── Connected-platform detection (any lane counts) ─────────────────────────

export async function connectedPlatforms(ctx: any, userId: Id<"users">): Promise<Set<PostPlatform>> {
  const out = new Set<PostPlatform>();
  const [native, zernio, legacy] = await Promise.all([
    ctx.db.query("connectedAccounts").withIndex("by_user", (q: any) => q.eq("userId", userId)).collect(),
    ctx.db.query("zernioAccounts").withIndex("by_user", (q: any) => q.eq("userId", userId)).collect(),
    ctx.db.query("socialAccounts").withIndex("by_user", (q: any) => q.eq("userId", userId)).collect(),
  ]);
  for (const a of native) if (a.isActive) out.add(a.platform);
  for (const a of zernio) if (a.isActive && a.userId) out.add(a.platform);
  for (const a of legacy) if (a.isConnected) out.add(a.platform);
  return out;
}

// ─── Weekly scheduler (300k-scale: paginated page chain) ────────────────────

const PLANNER_PAGE = 43; // premium can schedule up to 128 inserts/user (today +
                          // seven days), PLUS up to MAX_PRODUCTS (60) persisted
                          // ad-asset cursor patches = 188 writes/user;
                          // 43 × 188 = 8,084 — under Convex's 8,192 write cap.
const PLANNER_MAX_PAGES = 3000; // rail: covers 600k users (300k target × 2 headroom)

export const cronScheduleWeeklyPosts = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ scheduled: number }> => {
    // planPage chains itself internally until the users table is drained —
    // every page beyond the first is scheduled by planPage itself.
    const first = await ctx.runMutation(internal.postPlanner.planPage, {});
    return { scheduled: first.scheduled };
  },
});

export const planPage = internalMutation({
  args: {
    cursor: v.optional(v.id("users")),
    scheduled: v.optional(v.number()),
    pageCount: v.optional(v.number()),
    /**
     * INSTANT, SINGLE-USER scheduling (owner's rule: joining now means the
     * first auto-post goes out at TODAY's next scheduled slot — 10am joiners
     * post today at 13:00, night joiners at tomorrow's morning slot — never
     * "wait for the next sweep"). Product selection, account connection, the
     * trial grant and every payment fire this with `onlyUserId`; the whole
     * page-walk/chaining below is skipped: one user, one page, no cursor.
     */
    onlyUserId: v.optional(v.id("users")),
  },
  handler: async (ctx, args): Promise<{ scheduled: number; nextCursor?: any }> => {
    let scheduled = args.scheduled ?? 0;
    const now = Date.now();

    const onlyUser = args.onlyUserId ? await ctx.db.get(args.onlyUserId) : null;
    const users = args.onlyUserId
      ? onlyUser
        ? [onlyUser]
        : []
      : args.cursor
        ? await ctx.db
            .query("users")
            .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
            .order("asc")
            .take(PLANNER_PAGE)
        : await ctx.db.query("users").order("asc").take(PLANNER_PAGE);

    // Latest recommendations for THIS page's users only (indexed lookups).
    const recMap = new Map<string, Doc<"smartRecommendations">>();
    for (const user of users) {
      const rec = await ctx.db
        .query("smartRecommendations")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .order("desc")
        .first();
      if (rec) recMap.set(user._id, rec);
    }

    for (const user of users) {
      // LIVE tier — never cached. Upgrade/downgrade applies from the next
      // scheduling run; the publisher re-checks at send time.
      const tier = resolveTier(user as any, now);
      const slots = slotsForTier(tier);

      const connected = await connectedPlatforms(ctx, user._id);
      if (connected.size === 0) continue; // nowhere to post — nothing scheduled

      const activeProducts = await ctx.db
        .query("distributorProducts")
        .withIndex("by_user_active", (q) => q.eq("userId", user._id).eq("isActive", true))
        .collect();
      if (activeProducts.length === 0) continue;

      const rec = recMap.get(user._id);
      const prioritized = [...activeProducts].sort((a, b) => {
        const boost = recBoost(rec, b.productId) - recBoost(rec, a.productId);
        if (boost !== 0) return boost;
        const score = engagementScore(b) - engagementScore(a);
        if (score !== 0) return score;
        if (!a.lastPostedAt) return -1;
        if (!b.lastPostedAt) return 1;
        return a.lastPostedAt - b.lastPostedAt;
      });
      // SMART ROTATION (owner's spec: "every ad serves the products we have",
      // and the next ad is always a DIFFERENT one). The old two pointers just
      // cycled a fixed pool, so the same top product — and the same ad file —
      // could be served three times in a row. Now each lane picks the product
      // and the ad asset least recently used, with a hard cooldown on both, and
      // the ledger is seeded from the posts already in the user's feed.
      //
      // Catalogue slice: only the product DOCS are capped (MAX_PRODUCTS is a
      // rail for enormous catalogues). Everything inside that cap can serve
      // BOTH lanes when it owns the matching ad, so a distributor with 19
      // products rotates all 19 instead of the first 14.
      const candidateDocs: Doc<"products">[] = [];
      // The selection rows carry the per-lane AD-ASSET cursors, so keep them
      // alongside the product docs (one map, built in the same pass).
      const dpByProduct = new Map<Id<"products">, Doc<"distributorProducts">>();
      for (const dp of prioritized) {
        const product = await ctx.db.get(dp.productId);
        if (!product) continue;
        candidateDocs.push(product);
        dpByProduct.set(dp.productId, dp);
        if (candidateDocs.length >= MAX_PRODUCTS) break;
      }
      const productDocs = new Map<Id<"products">, Doc<"products">>();
      for (const product of candidateDocs) productDocs.set(product._id, product);

      // ONE indexed read per user for idempotency: skip slots already
      // scheduled (re-runs, overlapping deploys). Never inside the slot loop.
      const existingScheduled = await ctx.db
        .query("posts")
        .withIndex("by_user_status", (q) => q.eq("userId", user._id).eq("status", "scheduled"))
        .collect();
      // IDENTITY = PLATFORM + EXACT POSTING TIME.
      // The key used to include the format, which made a tier change look like
      // an unrelated slot: basic's 13:00 Facebook REEL and premium's 13:00
      // Facebook FEED VIDEO are the same minute on the same page, but the old
      // key saw two different slots and queued a SECOND post there — two posts
      // in one minute, which is never intended. What makes a slot unique is
      // its platform and its time, not the format riding on it. Keying on
      // those keeps a plan change idempotent: the slots that already exist are
      // left exactly as they are, and only the genuinely new ones (a new
      // platform such as TikTok, or a new time such as 14:00 reels) are
      // filled in — which is precisely the "next schedule gets a TikTok post"
      // the owner asked for after an upgrade.
      const existingKeys = new Set(
        existingScheduled.map((p: Doc<"posts">) => `${p.platform}:${p.scheduledAt ?? 0}`),
      );

      // The rotation ledger is seeded from what is ALREADY in the feed —
      // published and upcoming posts alike — so the first slot of this run
      // cannot re-serve the ad that went out an hour ago.
      //
      // BOUNDED ON PURPOSE. The window is one day of slots, so anything older
      // than a couple of days can never be inside it — seeding it would be
      // pure read cost. A long-tenured distributor has thousands of published
      // posts and this read runs for EVERY user on every planning run, so it
      // takes only the newest few. (`existingScheduled` is a different query
      // and stays unbounded on purpose: every scheduled row is needed for the
      // idempotency key set.)
      // Index order is CREATION order, not publish order. Sort on what the
      // rotation actually keys on (when the post publishes), soonest first —
      // and keep ALL scheduled rows. This query is already fetched for the
      // idempotency keys, so seeding from it costs no extra read. It used to be
      // sliced to the heading 60 after a DESCENDING sort, which dropped the
      // soonest rows from the ledger and let a new post reuse a file already
      // sitting in tomorrow's queue.
      const soonestFirst = [...existingScheduled].sort(
        (a, b) => (a.scheduledAt ?? 0) - (b.scheduledAt ?? 0),
      );
      let rotationPosts: Doc<"posts">[] = soonestFirst;
      try {
        const recentPublished = await ctx.db
          .query("posts")
          .withIndex("by_user_status", (q) => q.eq("userId", user._id).eq("status", "published"))
          .order("desc")
          .take(ROTATION_SEED_LIMIT);
        rotationPosts = [...rotationPosts, ...recentPublished];
      } catch {
        // A missing index must never stop scheduling — the ledger just starts
        // from this week's scheduled posts only.
      }
      const rotationSeed: RotationSeedEntry[] = rotationSeedEntries(rotationPosts);
      const ledger = seedRotationFromPosts(createRotationLedger(), rotationSeed);
      // OWNER'S HARD RULE — "no product twice in a day": the pick ledger above
      // is a RANKING hint (window of one day of picks); this tracker is the
      // rule. It starts from what is already published or scheduled — so a
      // product that goes out at 09:00 today is off the board for every slot
      // left today — and is marked as this run fills slots. A post scheduled
      // for tomorrow blocks tomorrow, never today.
      const dayUses: DayUseTracker = createDayUseTracker(rotationSeed);

      // ONE candidate list per lane. Video slots (premium reels, TikTok) draw
      // from the products that OWN a video ad, photo slots from the products
      // that OWN an image ad — so a lane can never come out as the other one,
      // and a product with no ad is simply not in that lane.
      const photoLane = buildLane(candidateDocs, "image");
      const videoLane = buildLane(candidateDocs, "video");
      if (photoLane.length === 0 && videoLane.length === 0) continue; // nothing to serve
      const videoLaneIds = new Set(videoLane.map((c) => c.productId));

      // PERSISTED AD-ASSET CURSOR: which of this product's photos/videos is
      // next in line. Held on the selection row so it survives between runs —
      // a post-history seed cannot (a fortnightly product falls outside it and
      // its first image got re-served forever). The value is advanced in
      // memory as this run fills slots and flushed ONCE per product at the end
      // of the user, so a run costs one extra write per product it touched,
      // not one per post.
      const stagedCursors = new Map<Id<"distributorProducts">, { imageCursor?: number; videoCursor?: number }>();
      const attachCursor = (candidate: RotationCandidate, mediaType: "image" | "video") => {
        const dp = dpByProduct.get(candidate.productId as Id<"products">);
        if (!dp) return;
        candidate.assetCursor =
          (mediaType === "video" ? dp.videoCursor : dp.imageCursor) ?? 0;
      };
      for (const candidate of photoLane) attachCursor(candidate, "image");
      for (const candidate of videoLane) attachCursor(candidate, "video");
      const advanceCursor = (
        candidate: RotationCandidate | undefined,
        mediaType: "image" | "video",
        pickedIndex?: number,
      ) => {
        if (!candidate) return;
        // Continue AFTER the file that actually went out. If the picker skipped
        // a recent file, incrementing the old cursor would skip the next file
        // in the cycle and make the rotation drift.
        const next =
          (typeof pickedIndex === "number" ? pickedIndex : (candidate.assetCursor ?? 0)) + 1;
        candidate.assetCursor = next;
        const dp = dpByProduct.get(candidate.productId as Id<"products">);
        if (!dp) return;
        const staged = stagedCursors.get(dp._id) ?? {};
        if (mediaType === "video") staged.videoCursor = next;
        else staged.imageCursor = next;
        stagedCursors.set(dp._id, staged);
      };

      // ── SLOTS FIRST, THEN FILL THEM IN THE ORDER THEY GO OUT ──
      // Day 0 offers BOTH today's remaining occurrence and tomorrow's, so
      // walking slot-by-slot interleaved the two days: the 09:00 post for
      // TODAY was written after the 09:00 post for TOMORROW. The rotation
      // then saw the week out of order and repeated ads it should have
      // skipped. Collect the slots first and fill them chronologically —
      // the same set of posts, in the order they actually publish.
      const pending: { slot: SlotSpec; when: number }[] = [];
      for (let day = 0; day < 7; day++) {
        for (const slot of slots) {
          // Owner rule: never schedule for a platform the user has NOT connected.
          if (!connected.has(slot.platform)) continue;

          // IMMEDIATE EFFECT (owner's spec): the first post goes out at the
          // NEXT scheduled slot — TODAY when one is still ahead, otherwise
          // tomorrow. `slotTimeUtc(0, …)` is tomorrow, so day 0 also offers
          // today's occurrence; anything already in the past is dropped below.
          const whenCandidates =
            day === 0
              ? [
                  todaySlotUtc(slot.hour, slot.minute, now),
                  slotTimeUtc(0, slot.hour, slot.minute, now),
                ]
              : [slotTimeUtc(day, slot.hour, slot.minute, now)];

          // ─── A BASIC SLOT NEVER COMES OUT EMPTY ───
          // A basic slot is a VIDEO REEL. A video cannot be invented: if the
          // catalogue this distributor chose owns no video ad at all, the
          // video lane is empty and every basic slot would die right here —
          // leaving a PAYING subscriber with nothing posted at all, which is
          // worse than the photo plan they had before. The slot then becomes
          // the honest FEED PHOTO at the same time on the same platform (a
          // photo is real content for that product; a "reel" with no video is
          // a lie). The decision is derived from the LANES, which come from
          // the catalogue and are therefore stable between runs — so the
          // idempotency key cannot drift and a later sweep never duplicates
          // the post.
          const effective: SlotSpec =
            tier === "basic" && slot.mediaType === "video" && videoLane.length === 0
              ? { ...slot, mediaType: "image", format: "feed" }
              : slot;

          for (const when of whenCandidates) {
            if (when <= now) continue; // today's slot already went out
            if (existingKeys.has(`${effective.platform}:${when}`)) continue;
            pending.push({ slot: effective, when });
          }
        }
      }
      pending.sort((a, b) => a.when - b.when);

      // How many video slots each pending slot still has to fill TODAY. Walked
      // backwards and reset on the Kenyan-day boundary, because a photo slot
      // may only spend a video-lane product while the evening reels still have
      // spares (see exclusionsForSlot).
      const remainingVideoAfter = new Array<number>(pending.length).fill(0);
      {
        let acc = 0;
        let prevDay: number | null = null;
        for (let i = pending.length - 1; i >= 0; i--) {
          const day = nairobiDayKey(pending[i].when);
          if (prevDay !== null && day !== prevDay) acc = 0;
          prevDay = day;
          remainingVideoAfter[i] = acc;
          if (pending[i].slot.mediaType === "video") acc += 1;
        }
      }

      // TWO LAYERS, BOTH ACTIVE.
      //  1. `rotationWindow` — one day of this plan's own slots — keeps a
      //     product and its ad file off the board for the next `slots.length`
      //     picks, so the NEXT ad is always a different product running a
      //     different file.
      //  2. `dayUses` — the hard rule above — guarantees the stronger promise
      //     the owner asked for: never twice on the same Kenyan day, and
      //     therefore never the same product on two platforms in one day.
      const rotationWindow = slots.length;
      let slotSeq = 0;

      for (let i = 0; i < pending.length; i++) {
        const when = pending[i].when;
        // `slot` and `lane` are MUTABLE here for one reason: the FILL-TIME
        // RESCUE below may turn a dry basic video slot into a photo post.
        let slot = pending[i].slot;
        // SMART ROTATION (photo and video lanes alike): pick the product +
        // ad asset that are furthest from their last use.
        let lane = slot.mediaType === "video" ? videoLane : photoLane;
        let exclusions = exclusionsForSlot({
          dayBlocked: dayUses.blockedFor(when),
          mediaType: slot.mediaType,
          videoLaneIds,
          remainingVideoSlots: remainingVideoAfter[i],
        });
        // A catalogue smaller than the day's slot count must repeat products
        // — but the repeats spread evenly: whoever already served twice sits
        // out while anyone on their first repeat remains (at most two posts
        // of one product per day whenever products × 2 covers the day).
        const dayCounts = dayUses.countsFor(when);
        const twiceUsed = (() => {
          let twice: Set<string> | null = null;
          for (const [id, n] of dayCounts) {
            if (n >= 2) {
              if (!twice) twice = new Set();
              twice.add(id);
            }
          }
          return twice;
        })();
        let pick = pickRotatedAd(ledger, lane, slot.mediaType, {
          window: rotationWindow,
          rotationIndex: slotSeq,
          blockedProductIds: exclusions.dayBlocked,
          reservedProductIds: exclusions.reserved,
          twiceUsedIds: twiceUsed,
        });

        // ─── FILL-TIME RESCUE (same rule as the plan-time fallback, one step
        // later): the basic video lane can also run DRY for this slot even
        // when it is not empty — every video product already served its two
        // posts for the day. A paying subscriber must still get a real post,
        // so the slot becomes the honest FEED PHOTO at the same time on the
        // same platform rather than vanishing. Slot identity is platform +
        // time, so a later sweep sees the row that already exists and never
        // duplicates it.
        // PREMIUM GETS THE SAME HONESTY (owner's report: a premium account
        // whose products own no video ad went silent on Instagram/Facebook at
        // every reel time and posted nothing at all on TikTok's feed). A video
        // cannot be invented, but a real FEED PHOTO of the same product at the
        // same minute is honest content — so the slot becomes that instead of
        // vanishing. TikTok is excluded: its feed is video-only by platform
        // rule (its 20:00 photo story still goes out).
        if (
          !pick &&
          tier !== "free" &&
          slot.mediaType === "video" &&
          slot.platform !== "tiktok"
        ) {
          slot = { ...slot, mediaType: "image", format: "feed" };
          lane = photoLane;
          exclusions = exclusionsForSlot({
            dayBlocked: dayUses.blockedFor(when),
            mediaType: "image",
            videoLaneIds,
            remainingVideoSlots: remainingVideoAfter[i],
          });
          pick = pickRotatedAd(ledger, lane, "image", {
            window: rotationWindow,
            rotationIndex: slotSeq,
            blockedProductIds: exclusions.dayBlocked,
            reservedProductIds: exclusions.reserved,
            twiceUsedIds: twiceUsed,
          });
        }

        if (!pick) continue; // platform-honesty: a slot with no real ad dies here
        slotSeq++;
        dayUses.mark(pick.productId, when);
        advanceCursor(
          lane.find((c) => c.productId === pick.productId),
          slot.mediaType,
          pick.assetIndex,
        );

        const product = productDocs.get(pick.productId as Id<"products">);
        if (!product) continue;

        // Weekday of the ACTUAL post date — today's candidate and tomorrow's
        // are different days, so the content mix follows the date on the wire,
        // not the loop counter.
        const postType =
          CONTENT_TYPE_BY_DAY[new Date(when + NAIROBI_OFFSET_MS).getUTCDay()] || "product";

        await ctx.db.insert("posts", {
              userId: user._id,
              productId: product._id,
              platform: slot.platform,
              content: "",
              caption: `Scheduled ${slot.format === "reel" ? "reel" : slot.format === "story" ? "story" : "post"} for ${product.name}`, // placeholder replaced at publish time
              // Owner's rule: even the scheduling placeholder already signs
              // with the compulsory brand hashtags — the final content swap
              // at publish time keeps them last. They were the ONLY tags ever
              // written, so every post on every product looked identical and
              // the feed carried no discovery value. The rotation blends the
              // product, its condition cluster, sports tags when the product
              // suits sport, and any awareness day in its real date window —
              // then signs with the brand pair last.
              hashtags: withBrandHashtagsLast(
                // Seed on the post's own date plus its slot position, so the
                // tags track the real calendar (an awareness day lands on its
                // day) and consecutive posts in the same week still differ.
                rotateHashtags(product as never, when, when + slotSeq, {
                  brand: BRAND_TAGS,
                }),
              ),
              imageUrl: pick.asset || undefined,
              // Snapshot the pool size so the publisher can detect an admin
              // upload that landed AFTER this slot was planned.
              mediaAssetCount:
                lane.find((candidate) => candidate.productId === pick.productId)?.assets.length ?? 0,
              mediaType: pick.mediaType,
              format: slot.format,
              status: "scheduled",
              scheduledAt: when,
              postType,
              creator: "sumasales",
              whatsappClicks: 0,
              views: 0,
              engagement: 0,
            });
        scheduled++;
      }

      // ONE write per product this run actually served — the persisted
      // ad-asset cursors that keep every uploaded photo and video cycling
      // between runs. Staged, not written per post: a premium user posts 91
      // times a week and the mutation has an 8,192-write budget.
      for (const [dpId, patch] of stagedCursors) {
        await ctx.db.patch(dpId, patch);
      }
    }

    // A single-user run never chains — it IS the whole run.
    const nextCursor =
      !args.onlyUserId &&
      users.length === PLANNER_PAGE &&
      (args.pageCount ?? 0) + 1 < PLANNER_MAX_PAGES
        ? users[users.length - 1]._id
        : undefined;
    if (nextCursor) {
      // Chain the next page from INSIDE the mutation — after the mutation
      // commits. runMutation from a mutation is forbidden, so the scheduler
      // call in cronScheduleWeeklyPosts only ever ran the first page (~100
      // users); everyone else silently got no posts.
      ctx.scheduler.runAfter(0, internal.postPlanner.planPage, {
        cursor: nextCursor,
        scheduled,
        pageCount: (args.pageCount ?? 0) + 1,
      });
    }

    return { scheduled, nextCursor };
  },
});

/**
 * REPAIR THE QUEUE — remove only FUTURE, auto-generated, non-welcome, non-
 * campaign scheduled posts whose media is already used by an earlier post.
 *
 * The planner deliberately leaves existing rows alone (identity = platform +
 * time), so a bad asset chosen by the old blind cursor survives a deploy until
 * its slot fires. Deleting just the duplicate row frees that slot; the planner
 * immediately refills it with the corrected rotation. Published history is
 * included in `seen`, which is what catches a scheduled repeat of a video that
 * already went out days earlier.
 *
 * Dry-run first. The default cap keeps one invocation well inside the mutation
 * write budget; the returned `users` list can be repaired in a second call.
 *
 * `replaceAll` is the one-user reset used after a systemic rotation fix: delete
 * that user's future auto rows for one lane, then let the planner rebuild the
 * same slots so every unseen file finally reaches the queue. It is deliberately
 * guarded to a single user.
 */
export const repairDuplicateScheduledPosts = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
    onlyUserId: v.optional(v.id("users")),
    onlyMediaType: v.optional(v.union(v.literal("video"), v.literal("image"))),
    /** Replace every matching future row, not only media duplicates. */
    replaceAll: v.optional(v.boolean()),
    maxDeletes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const dryRun = args.dryRun === true;
    const replaceAll = args.replaceAll === true;
    if (replaceAll && !args.onlyUserId) {
      throw new Error("replaceAll requires onlyUserId — refusing to rewrite every account");
    }
    const now = Date.now();
    const maxDeletes = Math.min(Math.max(1, args.maxDeletes ?? 500), 2000);
    const scheduled: Doc<"posts">[] = [];

    if (args.onlyUserId) {
      scheduled.push(
        ...(await ctx.db
          .query("posts")
          .withIndex("by_user_status", (q) =>
            q.eq("userId", args.onlyUserId!).eq("status", "scheduled"),
          )
          .collect()),
      );
    } else {
      // Bounded walk, same shape as purgeDisconnectedScheduledPosts: a repair
      // is a one-off operation, not a table scan for every cron tick.
      let cursor: string | null = null;
      for (let page = 0; page < 20; page++) {
        const result = await ctx.db
          .query("posts")
          .withIndex("by_status_scheduled", (q) => q.eq("status", "scheduled"))
          .paginate({ cursor, numItems: 200 });
        scheduled.push(...result.page);
        cursor = result.continueCursor;
        if (result.isDone) break;
      }
    }

    const eligible = scheduled.filter(
      (p) =>
        (p.scheduledAt ?? 0) > now &&
        p.creator === "sumasales" &&
        !!p.productId &&
        !p.isWelcomePost &&
        !p.videoGalleryId &&
        !p.growthCampaignId &&
        !p.growthKey &&
        !p.holidayName &&
        !!p.imageUrl &&
        (!args.onlyMediaType || p.mediaType === args.onlyMediaType),
    );

    const byUser = new Map<Id<"users">, Doc<"posts">[]>();
    for (const post of eligible) {
      const list = byUser.get(post.userId) ?? [];
      list.push(post);
      byUser.set(post.userId, list);
    }

    let deleted = 0;
    const affectedUsers: Id<"users">[] = [];
    const samples: { userId: Id<"users">; scheduledAt: number; tail: string }[] = [];

    for (const [userId, posts] of byUser) {
      const published = await ctx.db
        .query("posts")
        .withIndex("by_user_status", (q) => q.eq("userId", userId).eq("status", "published"))
        .order("desc")
        .take(ROTATION_SEED_LIMIT);
      const seen = new Set<string>();
      for (const post of published) if (post.imageUrl) seen.add(post.imageUrl);

      posts.sort((a, b) => (a.scheduledAt ?? 0) - (b.scheduledAt ?? 0));
      let userDeleted = 0;
      for (const post of posts) {
        if (deleted >= maxDeletes) break;
        const media = post.imageUrl!;
        if (!replaceAll && !seen.has(media)) {
          seen.add(media);
          continue;
        }
        if (!dryRun) await ctx.db.delete(post._id);
        deleted++;
        userDeleted++;
        if (samples.length < 20) {
          samples.push({
            userId,
            scheduledAt: post.scheduledAt ?? 0,
            tail: media.slice(-24),
          });
        }
      }
      if (userDeleted > 0) affectedUsers.push(userId);
    }

    if (!dryRun) {
      for (const userId of affectedUsers) {
        await ctx.scheduler.runAfter(0, internal.postPlanner.planPage, {
          onlyUserId: userId,
        });
      }
    }

    return {
      dryRun,
      scanned: scheduled.length,
      eligible: eligible.length,
      duplicates: deleted,
      deleted: dryRun ? 0 : deleted,
      users: affectedUsers.length,
      affectedUsers,
      samples,
    };
  },
});

/**
 * ONE-TIME ROTATION RESHUFFLE — rewrite the media of future auto-posts from
 * the products' CURRENT pools without touching their products, platforms or
 * times.
 *
 * WHY IT EXISTS: the publish-time refresh above fixes each post as it becomes
 * due, but the queue the owner looks at can still show last week's video. This
 * walks the future queue in posting order and gives every eligible post the
 * newest file that is not already queued/published for that user and product.
 * It never deletes a row and never moves a slot, so a reshuffle cannot create a
 * gap or a duplicate posting time. Welcome posts, campaigns, holiday offers
 * and distributor-uploaded gallery videos are left exactly as they are.
 *
 * Bounded per call; the remaining pages chain themselves. `dryRun` reports the
 * first page without writing anything.
 */
export const reshuffleScheduledMedia = internalMutation({
  args: {
    dryRun: v.optional(v.boolean()),
    cursor: v.optional(v.string()),
    // Fixed across chained pages: a cursor is only valid for the exact range
    // that produced it, so a fresh Date.now() per page invalidates it.
    cutoff: v.optional(v.number()),
    maxPosts: v.optional(v.number()),
    pageCount: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const dryRun = args.dryRun === true;
    const cutoff = args.cutoff ?? Date.now();
    const maxPosts = Math.min(Math.max(1, args.maxPosts ?? 100), 250);
    const page = await ctx.db
      .query("posts")
      .withIndex("by_status_scheduled", (q) =>
        q.eq("status", "scheduled").gt("scheduledAt", cutoff),
      )
      .paginate({ cursor: args.cursor ?? null, numItems: maxPosts });

    let scanned = 0;
    let changed = 0;
    const affectedUsers = new Set<string>();

    for (const post of page.page) {
      if (!post.productId || !post.imageUrl) continue;
      if (
        post.creator !== "sumasales" ||
        post.videoGalleryId ||
        post.isWelcomePost ||
        post.growthCampaignId ||
        post.growthKey ||
        post.holidayName
      ) {
        continue;
      }
      const product = await ctx.db.get(post.productId);
      if (!product) continue;

      const mediaType: "image" | "video" = post.mediaType === "video" ? "video" : "image";
      const videos = (product.videoAdUrls ?? []).filter(
        (url) => typeof url === "string" && url.trim().length > 0,
      );
      const liveCount = mediaType === "video" ? videos.length : postableImageAssets(product).length;

      const [scheduled, published] = await Promise.all([
        ctx.db
          .query("posts")
          .withIndex("by_user_product_status", (q) =>
            q.eq("userId", post.userId).eq("productId", post.productId!).eq("status", "scheduled"),
          )
          .collect(),
        ctx.db
          .query("posts")
          .withIndex("by_user_product_status", (q) =>
            q.eq("userId", post.userId).eq("productId", post.productId!).eq("status", "published"),
          )
          .order("desc")
          .take(60),
      ]);
      const usedUrls = [...scheduled, ...published]
        .filter((row) => row._id !== post._id)
        .map((row) => row.imageUrl)
        .filter((url): url is string => typeof url === "string" && url.length > 0);

      const nextUrl = pickNextUnpostedMedia(
        {
          mediaType,
          videos,
          images: product.adImageUrls ?? [],
          officialPhotoUrl: product.officialPhotoUrl ?? product.imageUrl,
          plannedUrl: post.imageUrl,
        },
        usedUrls,
        mediaRotationSeed(post._id, post.scheduledAt),
      );

      scanned++;
      if (!nextUrl || nextUrl === post.imageUrl) continue;
      changed++;
      affectedUsers.add(post.userId);
      if (!dryRun) {
        await ctx.db.patch(post._id, { imageUrl: nextUrl, mediaAssetCount: liveCount });
      }
    }

    const nextCursor = page.isDone ? undefined : page.continueCursor;
    if (!dryRun && nextCursor && (args.pageCount ?? 0) < 1000) {
      await ctx.scheduler.runAfter(0, internal.postPlanner.reshuffleScheduledMedia, {
        cursor: nextCursor,
        cutoff,
        maxPosts,
        pageCount: (args.pageCount ?? 0) + 1,
      });
    }

    return {
      dryRun,
      scanned,
      changed,
      users: affectedUsers.size,
      nextCursor,
      cutoff,
      done: page.isDone,
    };
  },
});

/**
 * VIDEO-LANE REPAIR — make sure a product whose videos arrived AFTER its week
 * was planned still gets real video posts.
 *
 * WHY IT EXISTS: the planner's slot identity is platform + exact time. When a
 * product had no video at planning time, a premium/basic video slot could be
 * filled with an honest image fallback; uploading a video later did not turn
 * that row back into a video. ArthroXtra and YouthEver were exactly this case:
 * both owned playable videos, but every one of their future slots was an image,
 * so the media reshuffle had no video slot to put them in.
 *
 * This converts only already-scheduled IMAGE feed/reel rows for products that
 * have videos but ZERO future video rows. It keeps the same product, platform
 * and posting time. Free-plan and story rows are left alone because those lanes
 * cannot legally carry video. One post per user per Kenyan day is converted so
 * "never twice in a day" still holds. Existing video products are untouched.
 */
export const scheduleMissingProductVideos = internalMutation({
  args: {
    productId: v.optional(v.id("products")),
    dryRun: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const dryRun = args.dryRun === true;
    const now = Date.now();

    const products: Doc<"products">[] = [];
    if (args.productId) {
      const product = await ctx.db.get(args.productId);
      if (product) products.push(product);
    } else {
      products.push(...(await ctx.db.query("products").take(200)));
    }

    let converted = 0;
    const repaired: {
      product: string;
      videos: number;
      converted: number;
      remaining: number;
    }[] = [];

    for (const product of products) {
      const videos = cleanAssets(product.videoAdUrls);
      if (videos.length === 0) continue;

      const future = await ctx.db
        .query("posts")
        .withIndex("by_product_status_scheduled", (q) =>
          q.eq("productId", product._id).eq("status", "scheduled").gt("scheduledAt", now),
        )
        .collect();

      const alreadyHasVideo = future.some(
        (post) =>
          post.mediaType === "video" &&
          post.creator === "sumasales" &&
          !post.isWelcomePost &&
          !post.videoGalleryId &&
          !post.growthCampaignId &&
          !post.growthKey &&
          !post.holidayName,
      );
      if (alreadyHasVideo) continue;

      const candidates = future
        .filter(
          (post) =>
            post.creator === "sumasales" &&
            post.mediaType === "image" &&
            !!post.imageUrl &&
            post.format !== "story" &&
            !post.isWelcomePost &&
            !post.videoGalleryId &&
            !post.growthCampaignId &&
            !post.growthKey &&
            !post.holidayName,
        )
        .sort((a, b) => (a.scheduledAt ?? 0) - (b.scheduledAt ?? 0));

      // Only paid tiers can legally publish video. One conversion per user per
      // Kenyan day keeps the planner's "never twice in a day" rule intact.
      const selected: Doc<"posts">[] = [];
      const usedDays = new Set<string>();
      for (const post of candidates) {
        if (selected.length >= videos.length) break;
        const user = await ctx.db.get(post.userId);
        if (!user || resolveTier(user, now) === "free") continue;
        const at = post.scheduledAt ?? 0;
        const dayKey = `${post.userId}:${nairobiDayKey(at)}`;
        if (usedDays.has(dayKey)) continue;
        usedDays.add(dayKey);
        selected.push(post);
      }

      if (selected.length === 0) {
        repaired.push({ product: product.name, videos: videos.length, converted: 0, remaining: videos.length });
        continue;
      }

      const newestFirst = [...videos].reverse();
      for (let i = 0; i < selected.length; i++) {
        if (!dryRun) {
          await ctx.db.patch(selected[i]._id, {
            imageUrl: newestFirst[i],
            mediaType: "video",
            mediaAssetCount: videos.length,
          });
        }
        converted++;
      }
      repaired.push({
        product: product.name,
        videos: videos.length,
        converted: selected.length,
        remaining: videos.length - selected.length,
      });
    }

    return { dryRun, converted, products: repaired };
  },
});

/**
 * CONNECTION TRUTH for the publisher action (actions cannot read the DB).
 *
 * The planner already refuses to schedule a platform the distributor has not
 * connected, but a connection can die AFTER the week was planned (account
 * replaced, access revoked, resync deactivated it). Those queued rows then
 * failed one by one with a provider message like "No active Zernio Instagram
 * account" — indistinguishable, on the dashboard, from a real rejection, and
 * a daily "posts didn't go through" nag for an account they had disconnected.
 * The publisher asks this FIRST, so the recorded reason is plain and
 * actionable ("Instagram is not connected — reconnect it").
 *
 * Same three lanes the planner counts: native OAuth, Zernio, legacy
 * socialAccounts — so the plan, the dashboard and the publisher can never
 * disagree about what is connected.
 */
export const isPlatformConnected = internalQuery({
  args: {
    userId: v.id("users"),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
  },
  handler: async (ctx, args): Promise<boolean> => {
    const connected = await connectedPlatforms(ctx, args.userId);
    return connected.has(args.platform as PostPlatform);
  },
});

/**
 * Publish-time tier lookup for the publisher action (actions cannot read the
 * DB directly). Returns the LIVE tier — the same resolver the tier guard and
 * the Mini AI use, so every lane agrees on the answer.
 */
export const getPublishTier = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<PostTier> => {
    const user = await ctx.db.get(args.userId);
    return user ? (resolveTier(user as any) as PostTier) : "free";
  },
});
