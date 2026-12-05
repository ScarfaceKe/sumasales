import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  mergePlatformMetrics,
  parseZernioAnalytics,
  reportableEngagement,
  reportableViews,
  snapshotMatchesPost,
} from "../convex/platformAnalyticsPolicy";
import { summarizeActivity, renderActivitySection } from "../convex/digestActivity";

/**
 * REAL PLATFORM ANALYTICS (owner's rule: "a real platform analytic is very
 * important").
 *
 * Every distributor publishes through Zernio, and Zernio measures the result.
 * Nothing read those measurements, so posts.views/engagement stayed at 0 and
 * the goodnight could only say "the platforms haven't reported yet".
 *
 * These fixtures are the LIVE response shape (captured 2026-10-20 from
 * GET /v1/analytics for a production account), trimmed:
 *   { overview, posts: [ { _id, latePostId, publishedAt,
 *                          analytics: {...}, platforms: [ { platform,
 *                          platformPostId, analytics, syncStatus } ] } ],
 *     pagination, hasAnalyticsAccess }
 */

const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");
const sync = read("src/convex/zernioAnalytics.ts");
const crons = read("src/convex/crons.ts");
const schema = read("src/convex/schema.ts");

const LIVE_PAYLOAD = {
  overview: { totalPosts: 95, publishedPosts: 95, lastSync: "2026-10-20T21:23:45.506Z" },
  posts: [
    {
      _id: "6ad79969218ab46cec2479fd",
      latePostId: "6ad79049d850c0f87c816527",
      publishedAt: "2026-10-20T16:01:19.000Z",
      // Row-level aggregate mirrors the single platform on this post.
      analytics: { impressions: 13, reach: 8, likes: 1, comments: 1, shares: 0, saves: 0, clicks: 0, views: 13, engagementRate: 15.38, lastUpdated: "2026-10-20 20:48:36" },
      platforms: [
        {
          platform: "facebook",
          platformPostId: "107822965561794_1141810375495371",
          syncStatus: "synced",
          analytics: { impressions: 13, reach: 8, likes: 1, comments: 1, shares: 0, saves: 0, clicks: 0, views: 13, lastUpdated: "2026-10-20 20:48:36" },
        },
      ],
    },
    {
      _id: "6ad79969218ab46cec2479fe",
      latePostId: "6ad79049d850c0f87c816528",
      publishedAt: "2026-10-20T15:46:12.000Z",
      analytics: { impressions: 0, reach: 0, likes: 0, comments: 1, shares: 0, views: 0 },
      platforms: [
        {
          platform: "instagram",
          platformPostId: "17933001789155501",
          syncStatus: "synced",
          analytics: { impressions: 0, reach: 0, likes: 0, comments: 1, shares: 0, views: 0 },
        },
      ],
    },
    {
      // Zernio accepted this one but has not measured it yet — no metrics.
      _id: "6ad79969218ab46cec2479ff",
      latePostId: "6ad79049d850c0f87c816529",
      publishedAt: "2026-10-20T16:01:44.000Z",
      platforms: [
        { platform: "instagram", platformPostId: "18112448648174016", syncStatus: "pending", analytics: {} },
      ],
    },
  ],
  pagination: { limit: 100, page: 1, pages: 1, total: 3 },
  hasAnalyticsAccess: true,
};

describe("the live Zernio payload becomes real numbers", () => {
  it("reads the list shape (posts[].platforms[]) — not only the single-post shape", () => {
    const matches = parseZernioAnalytics(LIVE_PAYLOAD);
    // Two measured platform snapshots, each ALSO reachable by its Zernio ids
    // (the id our publisher stores on the row); the pending one is dropped.
    expect(matches).toHaveLength(4);
    expect(matches.filter((m) => m.platformPostId.includes("107822965561794"))).toHaveLength(1);
    expect(
      matches.filter((m) => m.altIds.includes("6ad79049d850c0f87c816527")),
    ).toHaveLength(2);
    const fb = matches.find((m) => m.platform === "facebook")!;
    expect(fb.platformPostId).toBe("107822965561794_1141810375495371");
    expect(fb.metrics.impressions).toBe(13);
    expect(fb.metrics.reach).toBe(8);
    expect(fb.views).toBe(13);
    // likes 1 + comments 1
    expect(fb.engagement).toBe(2);
    expect(fb.zernioPostId).toBe("6ad79049d850c0f87c816527");
  });

  it("a post Zernio has not measured yet is never written as zeros", () => {
    const matches = parseZernioAnalytics(LIVE_PAYLOAD);
    expect(matches.some((m) => m.platformPostId === "18112448648174016")).toBe(false);
  });

  it("a photo's views fall back to impressions (Zernio reports views: 0)", () => {
    expect(reportableViews({ views: 0, impressions: 111 })).toBe(111);
    expect(reportableViews({ views: 89, impressions: 89 })).toBe(89);
    // Nothing reported at all → null, never 0.
    expect(reportableViews({})).toBeNull();
    expect(reportableViews({ views: 0 })).toBe(0);
  });

  it("engagement is likes + comments + shares + saves, or null when absent", () => {
    expect(reportableEngagement({ likes: 3, comments: 2, shares: 1, saves: 4 })).toBe(10);
    expect(reportableEngagement({ likes: 0 })).toBe(0);
    expect(reportableEngagement({})).toBeNull();
  });

  it("a multi-platform row does not leak its combined totals onto one post", () => {
    const multi = {
      posts: [
        {
          _id: "abc",
          latePostId: "late1",
          analytics: { impressions: 500, likes: 40, views: 500 },
          platforms: [
            { platform: "facebook", platformPostId: "fb-1", analytics: { impressions: 400, likes: 30, views: 400 } },
            { platform: "instagram", platformPostId: "ig-1", analytics: { impressions: 100, likes: 10, views: 100 } },
          ],
        },
      ],
    };
    const matches = parseZernioAnalytics(multi);
    expect(matches).toHaveLength(2);
    // No aggregate entry was emitted for a multi-platform row.
    expect(matches.map((m) => m.platformPostId).sort()).toEqual(["fb-1", "ig-1"]);
  });

  it("a single-platform row is also matchable by its Zernio ids", () => {
    const matches = parseZernioAnalytics(LIVE_PAYLOAD);
    const fb = matches.find((m) => m.platform === "facebook")!;
    expect(fb.altIds).toContain("6ad79049d850c0f87c816527");
    expect(fb.altIds).toContain("6ad79969218ab46cec2479fd");
    // The publisher stores the Zernio post id on the row it published, so
    // matching by that id is what connects the snapshot to the post.
    expect(snapshotMatchesPost(["6ad79049d850c0f87c816527"], fb)).toBe(true);
    expect(snapshotMatchesPost(["107822965561794_1141810375495371"], fb)).toBe(true);
    expect(snapshotMatchesPost(["107822965561794_999999"], fb)).toBe(false);
  });

  it("counters are monotonic — a stale snapshot never lowers a number", () => {
    const merged = mergePlatformMetrics(
      { impressions: 500, likes: 40, lastUpdated: "2026-10-20 20:00:00" },
      { impressions: 120, likes: 44, lastUpdated: "2026-10-20 19:00:00" },
    );
    expect(merged.impressions).toBe(500);
    expect(merged.likes).toBe(44);
  });
});

describe("the digest reports the measured breakdown", () => {
  it("summarizeActivity folds platformMetrics into reach / likes / comments", () => {
    const now = Date.UTC(2026, 9, 20, 18, 10);
    const activity = summarizeActivity(
      [
        {
          platform: "facebook",
          status: "published",
          publishedAt: now - 3600_000,
          _creationTime: now - 3600_000,
          views: 111,
          engagement: 2,
          whatsappClicks: 1,
          metricsUpdatedAt: now - 600_000,
          platformMetrics: { impressions: 111, reach: 96, likes: 1, comments: 1, shares: 0, saves: 0 },
        },
        {
          platform: "instagram",
          status: "published",
          publishedAt: now - 7200_000,
          _creationTime: now - 7200_000,
          views: 0,
          engagement: 0,
          whatsappClicks: 0,
          metricsUpdatedAt: now - 600_000,
          platformMetrics: { impressions: 0, reach: 0, likes: 0, comments: 0 },
        },
      ],
      { since: now - 6 * 3600_000, now },
    );
    expect(activity.posted).toBe(2);
    expect(activity.measured).toBe(2);
    expect(activity.views).toBe(111);
    expect(activity.reach).toBe(96);
    expect(activity.likes).toBe(1);
    expect(activity.comments).toBe(1);
    expect(activity.whatsappClicks).toBe(1);

    const text = renderActivitySection(activity, "day");
    expect(text).toContain("Views: 111 · 🎯 Reach: 96");
    expect(text).toContain("❤️ Likes: 1 · 💬 Comments: 1");
    expect(text).toContain("📲 WhatsApp link taps: 1");
  });
});

describe("the dashboard reads the real numbers", () => {
  const posts = read("src/convex/posts.ts");
  const overview = read("src/components/dashboard/OverviewTab.tsx");

  it("getStats exposes reach / likes / comments and how many posts they cover", () => {
    expect(posts).toContain("totalReach: posts.reduce((acc, p) => acc + (p.platformMetrics?.reach ?? 0), 0)");
    expect(posts).toContain("totalLikes: posts.reduce((acc, p) => acc + (p.platformMetrics?.likes ?? 0), 0)");
    expect(posts).toContain("measuredPosts: posts.filter((p) => !!p.metricsUpdatedAt).length");
  });

  it("the overview shows Reach and Likes cards", () => {
    expect(overview).toContain('label: "Reach", value: postStats?.totalReach ?? 0');
    expect(overview).toContain('label: "Likes", value: postStats?.totalLikes ?? 0');
  });
});

describe("the sync is wired into production", () => {
  it("runs every 3 hours, 25 minutes before the digest", () => {
    expect(crons).toContain('"zernio-analytics-sync"');
    expect(crons).toContain('"45 */3 * * *"');
    expect(crons).toContain("internal.zernioAnalytics.cronSyncZernioAnalytics");
  });

  it("stores the snapshot on the post and keeps ownership per-user", () => {
    expect(schema).toContain("platformMetrics: v.optional(");
    expect(sync).toContain("post.userId !== args.userId");
    expect(sync).toContain("ctx.db.patch(post._id");
    expect(sync).toContain("metricsUpdatedAt: Date.now()");
    // A pending (202/424) response writes NOTHING — never a fake zero.
    expect(sync).toContain("res.status === 202 || res.status === 424");
    expect(sync).toContain("if (snaps.length > 0)");
  });

  it("asks for the whole key once — the account filter is not honoured by every connection", () => {
    // Verified against the live API: accountId-filtered calls returned an
    // empty list for real accounts, losing their numbers.
    expect(sync).toContain("rows += await pull(new URLSearchParams());");
    expect(sync).not.toContain("accountId: account.zernioAccountId");
  });

  it("reads its own key per connection and never a shared one", () => {
    expect(sync).toContain("decryptSecret(connection.apiKeyEncrypted)");
    expect(sync).toContain('`${ZERNIO_BASE}/analytics?${query.toString()}`');
    // No debug helpers left behind.
    expect(sync).not.toContain("_debugAnalytics");
    expect(sync).not.toContain("_debugMeasured");
  });

  it("walks every connection without one giant mutation", () => {
    expect(sync).toContain("ctx.scheduler.runAfter(0, internal.zernioAnalytics.cronSyncZernioAnalytics");
    expect(sync).toContain("internal.zernioAnalytics.syncUserZernioAnalytics");
    expect(sync).toContain("ctx.db.query(\"zernioConnections\").paginate(");
  });
});
