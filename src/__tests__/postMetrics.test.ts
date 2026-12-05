import { afterEach, describe, expect, it, vi } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";
import {
  mergeMeasured,
  parseFacebookPostMetrics,
  parseInstagramPostMetrics,
  parseInsightsViews,
} from "../convex/postMetricsPolicy";

const modules = import.meta.glob("../convex/**/*.ts");

const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 19, 6, 0, 0);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function json(body: unknown, ok = true, status = 200) {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe("post metrics parsers", () => {
  it("reads the current and legacy view metric names", () => {
    expect(
      parseInsightsViews({
        data: [{ name: "post_media_view", values: [{ value: 1234 }] }],
      }),
    ).toBe(1234);
    expect(
      parseInsightsViews({
        data: [{ name: "post_impressions", values: [{ value: 77 }] }],
      }),
    ).toBe(77);
    expect(parseInsightsViews({ data: [] })).toBeNull();
    expect(parseInsightsViews({ error: { message: "no permission" } })).toBeNull();
  });

  it("adds reactions, comments and shares for a Facebook post", () => {
    expect(
      parseFacebookPostMetrics(
        {
          reactions: { summary: { total_count: 10 } },
          comments: { summary: { total_count: 4 } },
          shares: { count: 2 },
        },
        { data: [{ name: "post_media_view", values: [{ value: 900 }] }] },
      ),
    ).toEqual({ views: 900, engagement: 16 });
  });

  it("keeps engagement even when insights are unavailable", () => {
    expect(
      parseFacebookPostMetrics(
        {
          reactions: { summary: { total_count: 3 } },
          comments: { summary: { total_count: 0 } },
          shares: { count: 0 },
        },
        null,
      ),
    ).toEqual({ views: null, engagement: 3 });
  });

  it("reads likes and comments for Instagram", () => {
    expect(
      parseInstagramPostMetrics(
        { like_count: 8, comments_count: 3 },
        { data: [{ name: "plays", values: [{ value: 900 }] }] },
      ),
    ).toEqual({ views: 900, engagement: 11 });
  });

  it("never lowers a measured counter", () => {
    expect(mergeMeasured(500, 100)).toBe(500);
    expect(mergeMeasured(500, 900)).toBe(900);
    expect(mergeMeasured(500, null)).toBeUndefined();
  });
});

describe("post metrics sync — real backend with a stubbed Graph API", () => {
  it("writes Facebook and Instagram views/engagement onto the posts", async () => {
    const t = convexTest(schema, modules);
    const seed = await t.run(async (ctx: any) => {
      const userId = await ctx.db.insert("users", {
        email: "metrics@example.com",
        name: "Metrics",
      });
      await ctx.db.insert("connectedAccounts", {
        userId,
        platform: "facebook",
        platformUserId: "fb-user",
        accountName: "Page",
        accessToken: "user-token",
        pageId: "page-1",
        pageAccessToken: "page-token",
        isActive: true,
        connectedAt: NOW - HOUR,
      });
      await ctx.db.insert("connectedAccounts", {
        userId,
        platform: "instagram",
        platformUserId: "ig-user",
        accountName: "IG",
        accessToken: "ig-token",
        isActive: true,
        connectedAt: NOW - HOUR,
      });

      const makePost = (patch: any) =>
        ctx.db.insert("posts", {
          userId,
          platform: "facebook",
          content: "c",
          caption: "c",
          hashtags: [],
          status: "published",
          publishedAt: NOW - 2 * HOUR,
          postType: "product",
          whatsappClicks: 0,
          views: 0,
          engagement: 0,
          ...patch,
        });

      const fb = await makePost({
        platform: "facebook",
        facebookPostId: "fb-post-1",
        views: 50,
        engagement: 1,
      });
      const ig = await makePost({
        platform: "instagram",
        instagramPostId: "ig-post-1",
        mediaType: "video",
      });
      return { userId, fb, ig };
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("fb-post-1/insights")) {
          return json({
            data: [{ name: "post_media_view", values: [{ value: 5000 }] }],
          });
        }
        if (url.includes("fb-post-1?")) {
          return json({
            reactions: { summary: { total_count: 10 } },
            comments: { summary: { total_count: 4 } },
            shares: { count: 1 },
          });
        }
        if (url.includes("ig-post-1/insights")) {
          return json({ data: [{ name: "plays", values: [{ value: 900 }] }] });
        }
        if (url.includes("ig-post-1?")) {
          return json({ like_count: 8, comments_count: 3 });
        }
        throw new Error(`unexpected Graph call: ${url}`);
      }),
    );

    const result = await t.action(internal.postMetrics.syncUserPostMetrics, {
      userId: seed.userId,
      targets: [
        {
          postId: seed.fb,
          platform: "facebook",
          platformPostId: "fb-post-1",
          mediaType: "image",
        },
        {
          postId: seed.ig,
          platform: "instagram",
          platformPostId: "ig-post-1",
          mediaType: "video",
        },
      ],
    });
    expect(result).toEqual({ synced: 2, skipped: 0, failed: 0 });

    const posts = await t.run(async (ctx: any) => ({
      fb: await ctx.db.get(seed.fb),
      ig: await ctx.db.get(seed.ig),
    }));
    expect(posts.fb.views).toBe(5000);
    expect(posts.fb.engagement).toBe(15);
    expect(posts.fb.metricsSource).toBe("facebook");
    expect(posts.fb.metricsUpdatedAt).toBeTypeOf("number");
    expect(posts.ig.views).toBe(900);
    expect(posts.ig.engagement).toBe(11);
    expect(posts.ig.metricsSource).toBe("instagram");
  });

  it("falls back to video_insights for Facebook reels/videos", async () => {
    const t = convexTest(schema, modules);
    const seed = await t.run(async (ctx: any) => {
      const userId = await ctx.db.insert("users", { email: "reel@example.com" });
      await ctx.db.insert("connectedAccounts", {
        userId,
        platform: "facebook",
        platformUserId: "fb-user-reel",
        accountName: "Page",
        accessToken: "user-token",
        pageId: "page-reel",
        pageAccessToken: "page-token",
        isActive: true,
        connectedAt: NOW - HOUR,
      });
      const postId = await ctx.db.insert("posts", {
        userId,
        platform: "facebook",
        content: "c",
        caption: "c",
        hashtags: [],
        status: "published",
        publishedAt: NOW - HOUR,
        postType: "product",
        mediaType: "video",
        facebookPostId: "fb-reel",
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      });
      return { userId, postId };
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("fb-reel/video_insights")) {
          return json({
            data: [{ name: "total_video_views", values: [{ value: 777 }] }],
          });
        }
        if (url.includes("fb-reel/insights")) {
          return json({ error: { message: "invalid metric" } }, false, 400);
        }
        return json({
          reactions: { summary: { total_count: 2 } },
          comments: { summary: { total_count: 1 } },
          shares: { count: 0 },
        });
      }),
    );

    const result = await t.action(internal.postMetrics.syncUserPostMetrics, {
      userId: seed.userId,
      targets: [
        {
          postId: seed.postId,
          platform: "facebook",
          platformPostId: "fb-reel",
          mediaType: "video",
        },
      ],
    });
    expect(result).toEqual({ synced: 1, skipped: 0, failed: 0 });
    const post = await t.run(async (ctx: any) => ctx.db.get(seed.postId));
    expect(post.views).toBe(777);
    expect(post.engagement).toBe(3);
  });

  it("updates engagement even when views permission is rejected", async () => {
    const t = convexTest(schema, modules);
    const seed = await t.run(async (ctx: any) => {
      const userId = await ctx.db.insert("users", { email: "noinsights@example.com" });
      await ctx.db.insert("connectedAccounts", {
        userId,
        platform: "facebook",
        platformUserId: "fb-user-2",
        accountName: "Page",
        accessToken: "user-token",
        pageId: "page-2",
        pageAccessToken: "page-token",
        isActive: true,
        connectedAt: NOW - HOUR,
      });
      const postId = await ctx.db.insert("posts", {
        userId,
        platform: "facebook",
        content: "c",
        caption: "c",
        hashtags: [],
        status: "published",
        publishedAt: NOW - HOUR,
        postType: "product",
        facebookPostId: "fb-post-2",
        whatsappClicks: 0,
        views: 7,
        engagement: 0,
      });
      return { userId, postId };
    });

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/insights")) {
          return json(
            { error: { message: "(#10) permission denied" } },
            false,
            403,
          );
        }
        return json({
          reactions: { summary: { total_count: 6 } },
          comments: { summary: { total_count: 1 } },
          shares: { count: 0 },
        });
      }),
    );

    const result = await t.action(internal.postMetrics.syncUserPostMetrics, {
      userId: seed.userId,
      targets: [
        {
          postId: seed.postId,
          platform: "facebook",
          platformPostId: "fb-post-2",
          mediaType: "video",
        },
      ],
    });
    expect(result).toEqual({ synced: 1, skipped: 0, failed: 0 });

    const post = await t.run(async (ctx: any) => ctx.db.get(seed.postId));
    expect(post.views).toBe(7); // unmeasured: never replaced with 0
    expect(post.engagement).toBe(7);
  });

  it("skips a user with no platform token and writes nothing", async () => {
    const t = convexTest(schema, modules);
    const seed = await t.run(async (ctx: any) => {
      const userId = await ctx.db.insert("users", { email: "notoken@example.com" });
      const postId = await ctx.db.insert("posts", {
        userId,
        platform: "instagram",
        content: "c",
        caption: "c",
        hashtags: [],
        status: "published",
        publishedAt: NOW - HOUR,
        postType: "product",
        instagramPostId: "ig-post-x",
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      });
      return { userId, postId };
    });

    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const result = await t.action(internal.postMetrics.syncUserPostMetrics, {
      userId: seed.userId,
      targets: [
        {
          postId: seed.postId,
          platform: "instagram",
          platformPostId: "ig-post-x",
          mediaType: "image",
        },
      ],
    });
    expect(result).toEqual({ synced: 0, skipped: 1, failed: 0 });
    expect(fetchSpy).not.toHaveBeenCalled();
    const post = await t.run(async (ctx: any) => ctx.db.get(seed.postId));
    expect(post.metricsUpdatedAt).toBeUndefined();
  });

  it(
    "the historical reset walks past the old 4,000-post cap",
    async () => {
      const t = convexTest(schema, modules);
      const total = 4_001;
      await t.run(async (ctx: any) => {
        const userId = await ctx.db.insert("users", {
          email: "reset@example.com",
        });
        for (let index = 0; index < total; index += 1) {
          await ctx.db.insert("posts", {
            userId,
            platform: "facebook",
            content: "Historic post",
            caption: "Historic post",
            hashtags: [],
            status: "published",
            publishedAt: NOW - HOUR,
            postType: "product",
            whatsappClicks: 1,
            views: 0,
            engagement: 0,
          });
        }
      });

      const dryRun = await t.action(
        internal.postMetrics.resetInflatedWhatsAppClicks,
        { dryRun: true, before: NOW },
      );
      expect(dryRun).toEqual({
        scanned: total,
        postsReset: total,
        clicksRemoved: total,
      });

      const applied = await t.action(
        internal.postMetrics.resetInflatedWhatsAppClicks,
        { before: NOW },
      );
      expect(applied).toEqual({
        scanned: total,
        postsReset: total,
        clicksRemoved: total,
      });

      const remaining = await t.run(async (ctx: any) =>
        ctx.db.query("posts").collect(),
      );
      expect(remaining).toHaveLength(total);
      expect(remaining.every((post: any) => post.whatsappClicks === 0)).toBe(true);
    },
    30_000,
  );

  it("the daily cron finds recent published posts and groups them by user", async () => {
    const t = convexTest(schema, modules);
    const userId = await t.run(async (ctx: any) => {
      const id = await ctx.db.insert("users", { email: "cron@example.com" });
      await ctx.db.insert("posts", {
        userId: id,
        platform: "facebook",
        content: "c",
        caption: "c",
        hashtags: [],
        status: "published",
        publishedAt: Date.now() - HOUR,
        postType: "product",
        facebookPostId: "fb-cron",
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      });
      return id;
    });
    expect(userId).toBeTruthy();

    const result = await t.mutation(
      internal.postMetrics.cronSyncPostMetrics,
      {},
    );
    expect(result.users).toBe(1);
    expect(result.scanned).toBeGreaterThanOrEqual(1);
  });
});
