/* eslint-disable @typescript-eslint/no-explicit-any */
import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import {
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  mergeMeasured,
  parseFacebookPostMetrics,
  parseInstagramPostMetrics,
} from "./postMetricsPolicy";
import {
  resolveWhatsappDigits,
  whatsappChatUrl,
  whatsappPrefill,
} from "./postCopyPolicy";
import { isWithinLinkSettleWindow } from "../lib/visitorPolicy";

/**
 * POST METRICS SYNC — the writer the weekly report was missing.
 *
 * What it measures, and what it deliberately does not:
 *
 *   • ENGAGEMENT (likes + comments + shares) comes from the post's own Graph
 *     edges. The app already asks for pages_read_engagement and
 *     instagram_basic, so this works for accounts connected today.
 *   • VIEWS come from Meta insights (post_media_view / impressions). That
 *     needs read_insights (Facebook) or instagram_manage_insights
 *     (Instagram). When the token lacks it, the call fails and views are
 *     left unmeasured — never written as a fake 0.
 *   • WHATSAPP CLICKS are written by `recordWhatsAppClick`, not by this sync.
 *     Published captions carry `${SITE}/r/<postId>`; the redirect page resolves
 *     the distributor's real wa.me link there, and only a deliberate "Open
 *     WhatsApp" tap confirms the counter. A post that nobody tapped stays at 0
 *     because it was genuinely not tapped, and the reports read the same field.
 *
 * Only Facebook and Instagram expose readable post metrics. TikTok rows are
 * skipped (Zernio has no insights endpoint), and nothing is fabricated for
 * them.
 */

const GRAPH = "https://graph.facebook.com/v18.0";
const DAY = 24 * 60 * 60 * 1000;
const WINDOW_MS = 8 * DAY; // last week's posts + a day of slack
const REFRESH_MS = 20 * 60 * 60 * 1000; // at most one Graph read per post/day
const PAGE_SIZE = 100;
const MAX_PAGES = 6000; // rail: 600k posts per run

type MetricTarget = {
  postId: Id<"posts">;
  platform: "facebook" | "instagram";
  platformPostId: string;
  mediaType: "image" | "video";
};

async function graphGet(path: string, token: string): Promise<unknown> {
  const sep = path.includes("?") ? "&" : "?";
  const res = await fetch(
    `${GRAPH}/${path}${sep}access_token=${encodeURIComponent(token)}`,
  );
  const body = (await res.json().catch(() => null)) as any;
  if (!res.ok || body?.error) {
    throw new Error(body?.error?.message ?? `Graph HTTP ${res.status}`);
  }
  return body;
}

/**
 * Try the metric names in order. Meta renamed media views twice; a token on
 * an older version still answers the legacy name, and a token without the
 * insights permission fails all of them (views stay unmeasured).
 */
async function fetchInsights(
  objectId: string,
  token: string,
  metrics: string[],
): Promise<unknown> {
  let lastError: unknown = null;
  for (const metric of metrics) {
    try {
      return await graphGet(
        `${objectId}/insights?metric=${encodeURIComponent(metric)}`,
        token,
      );
    } catch (error) {
      lastError = error;
      // A permission error will fail for every metric name. Stop after one
      // call instead of burning three Graph requests per post per day.
      const message = error instanceof Error ? error.message : String(error);
      if (/permission|read_insights|\(#10\)|\(#200\)|insights_manage/i.test(message)) {
        break;
      }
    }
  }
  throw lastError ?? new Error("insights unavailable");
}

/**
 * Reels and feed videos expose views on the video_insights edge, not the
 * post insights edge. Try it only after the post call is rejected, so a
 * photo never pays for an extra Graph request.
 */
async function fetchVideoInsights(
  videoId: string,
  token: string,
): Promise<unknown> {
  let lastError: unknown = null;
  for (const metric of ["total_video_views", "total_video_impressions"]) {
    try {
      return await graphGet(
        `${videoId}/video_insights?metric=${encodeURIComponent(metric)}`,
        token,
      );
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (/permission|read_insights|\(#10\)|\(#200\)/i.test(message)) break;
    }
  }
  throw lastError ?? new Error("video insights unavailable");
}

async function fetchFacebookMetrics(
  target: MetricTarget,
  token: string,
): Promise<{ views: number | null; engagement: number | null }> {
  const edgesPath =
    `${target.platformPostId}?fields=` +
    encodeURIComponent(
      "reactions.summary(total_count),comments.summary(total_count),shares",
    );
  const [edges, insights] = await Promise.allSettled([
    graphGet(edgesPath, token),
    fetchInsights(target.platformPostId, token, [
      "post_media_view",
      "post_total_media_view_unique",
      "post_impressions",
    ]).catch((error) => {
      if (target.mediaType !== "video") throw error;
      return fetchVideoInsights(target.platformPostId, token);
    }),
  ]);
  if (edges.status === "rejected" && insights.status === "rejected") {
    throw edges.reason;
  }
  return parseFacebookPostMetrics(
    edges.status === "fulfilled" ? edges.value : null,
    insights.status === "fulfilled" ? insights.value : null,
  );
}

async function fetchInstagramMetrics(
  target: MetricTarget,
  token: string,
): Promise<{ views: number | null; engagement: number | null }> {
  const [media, insights] = await Promise.allSettled([
    graphGet(
      `${target.platformPostId}?fields=${encodeURIComponent(
        "like_count,comments_count",
      )}`,
      token,
    ),
    fetchInsights(
      target.platformPostId,
      token,
      target.mediaType === "video"
        ? ["plays", "impressions", "views"]
        : ["impressions", "views", "reach"],
    ),
  ]);
  if (media.status === "rejected" && insights.status === "rejected") {
    throw media.reason;
  }
  return parseInstagramPostMetrics(
    media.status === "fulfilled" ? media.value : null,
    insights.status === "fulfilled" ? insights.value : null,
  );
}

/** Tokens for the two platforms that expose readable post metrics. */
export const getMetricAccounts = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const [connected, legacy] = await Promise.all([
      ctx.db
        .query("connectedAccounts")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .collect(),
      ctx.db
        .query("socialAccounts")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .collect(),
    ]);

    const fb =
      connected.find((a) => a.platform === "facebook" && a.isActive) ??
      connected.find((a) => a.platform === "facebook");
    const ig =
      connected.find((a) => a.platform === "instagram" && a.isActive) ??
      connected.find((a) => a.platform === "instagram");
    const fbLegacy = legacy.find(
      (a) => a.platform === "facebook" && a.isConnected,
    );
    const igLegacy = legacy.find(
      (a) => a.platform === "instagram" && a.isConnected,
    );

    return {
      facebookToken:
        fb?.pageAccessToken ?? fb?.accessToken ?? fbLegacy?.accessToken ?? null,
      instagramToken: ig?.accessToken ?? igLegacy?.accessToken ?? null,
    };
  },
});

/**
 * Persist one measured result. Counters are monotonic: a Graph response that
 * is briefly stale must never lower a number the report already showed.
 */
export const recordPostMetrics = internalMutation({
  args: {
    postId: v.id("posts"),
    views: v.optional(v.number()),
    engagement: v.optional(v.number()),
    source: v.string(),
  },
  handler: async (ctx, args) => {
    const post = await ctx.db.get(args.postId);
    if (!post) return { updated: false as const };

    const views = mergeMeasured(post.views, args.views ?? null);
    const engagement = mergeMeasured(post.engagement, args.engagement ?? null);
    await ctx.db.patch(args.postId, {
      ...(views !== undefined ? { views } : {}),
      ...(engagement !== undefined ? { engagement } : {}),
      metricsUpdatedAt: Date.now(),
      metricsSource: args.source,
    });
    return { updated: true as const };
  },
});

/**
 * Fetch metrics for the posts handed over by the cron page. One invocation
 * per user per page: account tokens are read once, then reused.
 */
export const syncUserPostMetrics = internalAction({
  args: {
    userId: v.id("users"),
    targets: v.array(
      v.object({
        postId: v.id("posts"),
        platform: v.union(v.literal("facebook"), v.literal("instagram")),
        platformPostId: v.string(),
        mediaType: v.union(v.literal("image"), v.literal("video")),
      }),
    ),
  },
  handler: async (ctx, args): Promise<{
    synced: number;
    skipped: number;
    failed: number;
  }> => {
    const accounts = await ctx.runQuery(internal.postMetrics.getMetricAccounts, {
      userId: args.userId,
    });

    let synced = 0;
    let skipped = 0;
    let failed = 0;

    for (const target of args.targets) {
      const token =
        target.platform === "facebook"
          ? accounts.facebookToken
          : accounts.instagramToken;
      if (!token) {
        // Zernio-only / token-less accounts: nothing to measure, and nothing
        // is written. The report omits the metric instead of showing 0.
        skipped++;
        continue;
      }

      try {
        const metrics =
          target.platform === "facebook"
            ? await fetchFacebookMetrics(target, token)
            : await fetchInstagramMetrics(target, token);
        if (metrics.views === null && metrics.engagement === null) {
          skipped++;
          continue;
        }
        await ctx.runMutation(internal.postMetrics.recordPostMetrics, {
          postId: target.postId,
          views: metrics.views ?? undefined,
          engagement: metrics.engagement ?? undefined,
          source: target.platform,
        });
        synced++;
      } catch (error) {
        failed++;
        console.warn(
          `[post-metrics] ${target.platform} ${target.platformPostId} failed:`,
          error instanceof Error ? error.message : error,
        );
      }
    }

    return { synced, skipped, failed };
  },
});

/**
 * Daily sweep. Pages LIVE posts from the last 8 days, groups them by user so
 * one action reads each user's tokens once, and self-schedules the next page.
 */
export const cronSyncPostMetrics = internalMutation({
  args: {
    cursor: v.optional(v.string()),
    pages: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const pages = args.pages ?? 0;
    if (pages >= MAX_PAGES) {
      return { scanned: 0, users: 0, done: false, capped: true };
    }

    const result = await ctx.db
      .query("posts")
      .withIndex("by_status_published", (q) =>
        q.eq("status", "published").gte("publishedAt", now - WINDOW_MS),
      )
      .paginate({ cursor: args.cursor ?? null, numItems: PAGE_SIZE });

    const byUser = new Map<string, MetricTarget[]>();
    for (const post of result.page) {
      if (post.metricsUpdatedAt && post.metricsUpdatedAt > now - REFRESH_MS) {
        continue;
      }
      let target: MetricTarget | null = null;
      if (post.platform === "facebook" && post.facebookPostId) {
        target = {
          postId: post._id,
          platform: "facebook",
          platformPostId: post.facebookPostId,
          mediaType: post.mediaType === "video" ? "video" : "image",
        };
      } else if (post.platform === "instagram" && post.instagramPostId) {
        target = {
          postId: post._id,
          platform: "instagram",
          platformPostId: post.instagramPostId,
          mediaType: post.mediaType === "video" ? "video" : "image",
        };
      }
      if (!target) continue;
      const key = String(post.userId);
      const list = byUser.get(key) ?? [];
      list.push(target);
      byUser.set(key, list);
    }

    for (const [userId, targets] of byUser) {
      await ctx.scheduler.runAfter(
        0,
        internal.postMetrics.syncUserPostMetrics,
        { userId: userId as Id<"users">, targets },
      );
    }

    if (!result.isDone) {
      await ctx.scheduler.runAfter(0, internal.postMetrics.cronSyncPostMetrics, {
        cursor: result.continueCursor,
        pages: pages + 1,
      });
    }

    return { scanned: result.page.length, users: byUser.size, done: result.isDone };
  },
});

/**
 * The distributor's WhatsApp digits, from the first source that has them.
 *
 * ONE resolver for the publish lane and the redirect: the mini-store number
 * the distributor edits, then the number they gave at signup. The store row
 * can exist without a usable number (older accounts), and a post must never
 * ship link-less — or, worse, ship a link that dead-ends on "not active"
 * because the redirect looked at only one of the two rows.
 */
async function whatsappDigitsFor(
  ctx: any,
  userId: Id<"users">,
): Promise<string | null> {
  try {
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .first();
    const digits = resolveWhatsappDigits(store?.whatsappNumber ?? null);
    if (digits) return digits;
  } catch {
    // Fall through to the user row — a missing store row is not a dead end.
  }
  try {
    const owner = await ctx.db.get(userId);
    return resolveWhatsappDigits(owner?.whatsappNumber ?? null);
  } catch {
    return null;
  }
}

export const _whatsappDigitsForUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<string | null> =>
    whatsappDigitsFor(ctx, args.userId),
});

/**
 * RECORD ONE WHATSAPP CLICK (the redirect's only job).
 *
 * The visitor arrives at `/r/<postId>`; this mutation resolves the
 * distributor's REAL chat URL. After a deliberate "Open WhatsApp" tap it also
 * bumps that post's `whatsappClicks`; resolving the page alone writes nothing.
 * The click is the honest denominator the weekly report and the rotation
 * engagement sync were missing.
 *
 * The returned URL is `wa.me/<digits>?text=…` — the chat opens in whichever
 * WhatsApp the visitor has (the normal app or WhatsApp Business), with the
 * first message already written, so the tap really does land them in THAT
 * distributor's chat.
 *
 * Deliberately NOT counted: an unknown post (a stale link), a draft/scheduled
 * post (it was never published, so nobody could have seen it), and a post with
 * no number on file (the visitor is forwarded nowhere, so there is nothing to
 * measure). Those still return a null URL and the page explains the link is
 * no longer active instead of pretending it worked.
 *
 * AND NOT COUNTED (the "53 clicks, no customers" fix):
 *   · anything without an explicit `count: true` — merely loading the page,
 *     resolving the destination or opening an old cached bundle never moves
 *     the counter. Only a deliberate "Open WhatsApp" tap sends true;
 *   · `count: false` — the page saw an automated visitor (crawler, unfurl
 *     service, headless browser) and still forwards them, it just does not
 *     bill the distributor's number for it;
 *   · any hit inside the first minutes after publishing — link unfurlers
 *     fetch every new URL within seconds, and no real customer can tap a post
 *     that has not reached their feed yet (see lib/visitorPolicy.ts).
 */
export const recordWhatsAppClick = mutation({
  args: {
    postId: v.id("posts"),
    /**
     * Explicit confirmation from a real "Open WhatsApp" tap. Fail-closed: an
     * omitted value is not a click, so an old page or an accidental caller
     * cannot inflate the counter.
     */
    count: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const post = await ctx.db.get(args.postId);
    if (!post) return { url: null, digits: null, webUrl: null };

    // Resolve the destination from the distributor's own rows so a number
    // edited yesterday is honoured today.
    const digits = await whatsappDigitsFor(ctx, post.userId);

    // The post's product makes the prefilled message specific — the seller
    // knows what the customer tapped on.
    let productName: string | null = null;
    if (post.productId) {
      try {
        const product = await ctx.db.get(post.productId);
        productName = product?.name ?? null;
      } catch {
        productName = null;
      }
    }
    const prefill = whatsappPrefill(productName);
    const url: string | null = digits ? whatsappChatUrl(digits, prefill) : null;

    // A distributor opening their own tracked link is testing, not buying.
    // The redirect runs inside the app, so the auth session is visible here.
    const viewerId = await getAuthUserId(ctx);
    const isSelfClick = viewerId !== null && viewerId === post.userId;

    const counted =
      args.count === true &&
      !isSelfClick &&
      post.status === "published" &&
      url !== null &&
      !isWithinLinkSettleWindow(post.publishedAt, Date.now());

    if (counted) {
      await ctx.db.patch(post._id, {
        whatsappClicks: (post.whatsappClicks ?? 0) + 1,
      });
    }

    return {
      url,
      digits,
      counted,
      // Desktop/„app blocked" fallback the page can offer: the same chat in
      // WhatsApp Web.
      webUrl: digits
        ? `https://web.whatsapp.com/send?phone=${digits}&text=${encodeURIComponent(prefill)}`
        : null,
    };
  },
});

/**
 * ONE-TIME CORRECTION for counters written before automated visitors were
 * filtered out.
 *
 * Every published post's counter climbed to ~3 within minutes of publishing,
 * on every account, and those hits were link unfurls (Meta, Google, preview
 * services), not customers — which is exactly the "53 WhatsApp clicks and no
 * chats" report. There is no event log to re-derive a true count from, so the
 * inflated history cannot be repaired: it is zeroed and the metric starts
 * honest from here. Dry-runnable, and reversible only in the sense that the
 * (wrong) numbers are gone — run it once.
 *
 * The walk is page-chained. Each mutation touches at most RESET_PAGE_SIZE
 * posts, so it stays under Convex's per-transaction read limit, and the action
 * continues until the cursor reaches the end of the posts table. It does NOT
 * stop after the first 4,000 rows: a historical reset must cover all history.
 */
const RESET_PAGE_SIZE = 200;

export const _resetInflatedWhatsAppClicksPage = internalMutation({
  args: {
    dryRun: v.boolean(),
    before: v.number(),
    cursor: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const result = await ctx.db
      .query("posts")
      .paginate({ cursor: args.cursor ?? null, numItems: RESET_PAGE_SIZE });
    let postsReset = 0;
    let clicksRemoved = 0;
    for (const post of result.page) {
      const clicks = post.whatsappClicks ?? 0;
      if (clicks > 0 && (post.publishedAt ?? 0) < args.before) {
        postsReset++;
        clicksRemoved += clicks;
        if (!args.dryRun) await ctx.db.patch(post._id, { whatsappClicks: 0 });
      }
    }
    return {
      scanned: result.page.length,
      postsReset,
      clicksRemoved,
      nextCursor: result.isDone ? null : result.continueCursor,
    };
  },
});

export const resetInflatedWhatsAppClicks = internalAction({
  args: { dryRun: v.optional(v.boolean()), before: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const dryRun = args.dryRun === true;
    const before = args.before ?? Date.now();
    let scanned = 0;
    let postsReset = 0;
    let clicksRemoved = 0;
    let cursor: string | null = null;
    for (;;) {
      // Explicit annotation breaks the generated-API inference cycle
      // (TS7022): the action -> page mutation -> generated api -> action.
      const page: {
        scanned: number;
        postsReset: number;
        clicksRemoved: number;
        nextCursor: string | null;
      } = await ctx.runMutation(
        internal.postMetrics._resetInflatedWhatsAppClicksPage,
        { dryRun, before, cursor: cursor ?? undefined },
      );
      scanned += page.scanned;
      postsReset += page.postsReset;
      clicksRemoved += page.clicksRemoved;
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    return { scanned, postsReset, clicksRemoved };
  },
});

/**
 * THE STABLE PER-DISTRIBUTOR WHATSAPP LINK — `/wa/<handle>`.
 *
 * `/r/<postId>` is per post (it counts that post's clicks). TikTok, a bio, a
 * business card or a QR code need ONE address that never changes, so this
 * resolves the handle to the same distributor chat with the prefilled order
 * message. Unknown handle → null, and the page says so honestly.
 */
/**
 * THE PLATFORM'S OWN WHATSAPP LINE — the fallback CTA on pages that are not a
 * distributor's storefront (/shop, /product/:id). Those pages used to render
 * `https://wa.me/` and `https://wa.me/?text=…`: WhatsApp opens with NOBODY to
 * talk to, so a customer who decided to buy landed in a contact picker. The
 * line comes from SALES_WHATSAPP_NUMBER (falling back to the owner alert
 * line). When neither is configured the answer is null and the pages offer no
 * WhatsApp button at all — an honest "no button" beats a dead one.
 */
export const platformWhatsapp = query({
  args: {},
  handler: async () => {
    const digits = resolveWhatsappDigits(
      process.env.SALES_WHATSAPP_NUMBER ?? null,
      process.env.OWNER_WHATSAPP ?? process.env.ALERT_WHATSAPP_NUMBER ?? null,
    );
    return {
      digits,
      baseUrl: digits ? `https://wa.me/${digits}` : null,
    };
  },
});

export const whatsappDestination = query({
  args: { handle: v.string() },
  handler: async (ctx, args) => {
    const handle = args.handle.trim().toLowerCase().replace(/^@+/, "");
    if (!handle) return { url: null, digits: null, webUrl: null };
    let userId: Id<"users"> | null = null;
    try {
      const store = await ctx.db
        .query("miniStores")
        .withIndex("by_slug", (q) => q.eq("storeSlug", handle))
        .first();
      if (store) userId = store.userId;
      if (!userId) {
        const user = await ctx.db
          .query("users")
          .withIndex("by_username", (q) => q.eq("username", handle))
          .first();
        if (user) userId = user._id;
      }
    } catch {
      return { url: null, digits: null, webUrl: null };
    }
    if (!userId) return { url: null, digits: null, webUrl: null };
    const digits: string | null = await whatsappDigitsFor(ctx, userId);
    const prefill = whatsappPrefill(null);
    return {
      url: digits ? whatsappChatUrl(digits, prefill) : null,
      digits,
      webUrl: digits
        ? `https://web.whatsapp.com/send?phone=${digits}&text=${encodeURIComponent(prefill)}`
        : null,
    };
  },
});
