/**
 * ZERNIO POST ANALYTICS — the writer that makes "how the analytics went" REAL.
 *
 * Every distributor publishes through Zernio (see zernioConnect.ts), and
 * Zernio measures the result: impressions, reach, likes, comments, shares,
 * saves, clicks, views and engagement rate per post, refreshed by Zernio's own
 * hourly sync. `GET /v1/analytics` (https://docs.zernio.com/analytics/get-analytics)
 * returns those snapshots, per post and per platform.
 *
 * Until now nothing read them: the only metrics writer was the Meta Graph
 * sweep, which needs a native page token no live account has — so every
 * published post stayed unmeasured and the goodnight had to say "the
 * platforms haven't reported numbers yet".
 *
 * THIS MODULE, in order:
 *   1. `_analyticsTargets` — the user's Zernio keys, their active accounts and
 *      their published posts from the last 8 days (per-user reads only).
 *   2. `syncUserZernioAnalytics` — one action per user: decrypt the key(s),
 *      page `GET /v1/analytics` per account, parse with the pure policy, and
 *      hand the matches to a single batched write.
 *   3. `_recordPlatformSnapshots` — monotonic write onto posts.views /
 *      posts.engagement / posts.platformMetrics, verifying ownership.
 *   4. `cronSyncZernioAnalytics` — every 3 hours, self-chaining over users, so
 *      each 3-hour digest (and above all the good morning and the goodnight)
 *      carries numbers measured minutes earlier.
 *
 * HONESTY RULES: a 202 (sync pending) or a platform that reported nothing is
 * counted as `pending` and writes NOTHING — a missing measurement is never
 * stored as a zero. A rejected key or a network blip is counted and skipped;
 * it can never abort the walk or another distributor's numbers.
 */
import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { decryptSecret } from "./zernioConnect";
import {
  parseZernioAnalytics,
  snapshotMatchesPost,
  type MatchedPlatformPost,
} from "./platformAnalyticsPolicy";

const ZERNIO_BASE = "https://zernio.com/api/v1";
/**
 * 14 days: long enough that the weekly report and the dashboard totals are
 * real, short enough that one account needs only 2 pages of snapshots. The
 * digest itself only ever reports posts from its own window, so this breadth
 * costs two extra calls, not more messages.
 */
const WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const PAGE_LIMIT = 100;
const MAX_PAGES_PER_ACCOUNT = 6; // rail: 600 snapshots per account per run
const REQUEST_TIMEOUT_MS = 25_000;
/** Users per cron page — bounds each mutation, the chain carries the rest. */
const CONNECTION_PAGE = 100;
const MAX_PAGES = 4000;

function ymd(ts: number): string {
  return new Date(ts).toISOString().slice(0, 10);
}

type AnalyticsResponse = { status: number; body: unknown };

async function fetchAnalytics(apiKey: string, query: URLSearchParams): Promise<AnalyticsResponse> {
  const res = await fetch(`${ZERNIO_BASE}/analytics?${query.toString()}`, {
    method: "GET",
    headers: { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  }).catch(() => null);
  if (!res) return { status: 0, body: null };
  // 202 = Zernio accepted the post but has not synced its metrics yet;
  // 424 = every platform failed to report. Both are "nothing to write",
  // never an error that should mark a post as measured.
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

/**
 * Everything one user's sync needs, read through per-user indexes so a run
 * never scans another distributor's data.
 */
export const _analyticsTargets = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const now = Date.now();
    const connections = await ctx.db
      .query("zernioConnections")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const accounts = await ctx.db
      .query("zernioAccounts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const posts = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const live = posts.filter(
      (p) => p.status === "published" && (p.publishedAt ?? p._creationTime) >= now - WINDOW_MS,
    );

    return {
      connections: connections.map((c) => ({
        connectionId: c._id,
        apiKeyEncrypted: c.apiKeyEncrypted,
      })),
      accounts: accounts
        .filter((a) => a.isActive && !!a.userId)
        .map((a) => ({
          connectionId: a.connectionId,
          zernioAccountId: a.zernioAccountId,
          platform: a.platform as "facebook" | "instagram" | "tiktok",
        })),
      posts: live.map((p) => ({
        postId: p._id,
        platform: p.platform as string,
        ids: [
          p.facebookPostId,
          p.instagramPostId,
          p.tiktokPostId,
          ...(p.platformPostIds ?? []),
        ].filter((x): x is string => !!x),
        metricsUpdatedAt: p.metricsUpdatedAt ?? null,
      })),
    };
  },
});

/**
 * One batched, monotonic write per user.
 *
 * Ownership is re-verified here: a snapshot is only ever written onto a post
 * that belongs to the user it was measured for, so no path can leak one
 * distributor's analytics onto another's dashboard.
 */
export const _recordPlatformSnapshots = internalMutation({
  args: {
    userId: v.id("users"),
    snapshots: v.array(
      v.object({
        postId: v.id("posts"),
        metrics: v.object({
          impressions: v.optional(v.number()),
          reach: v.optional(v.number()),
          likes: v.optional(v.number()),
          comments: v.optional(v.number()),
          shares: v.optional(v.number()),
          saves: v.optional(v.number()),
          clicks: v.optional(v.number()),
          views: v.optional(v.number()),
          engagementRate: v.optional(v.number()),
          lastUpdated: v.optional(v.string()),
        }),
        views: v.union(v.number(), v.null()),
        engagement: v.union(v.number(), v.null()),
        source: v.string(),
      }),
    ),
  },
  handler: async (ctx, args) => {
    let recorded = 0;
    let skipped = 0;
    for (const snap of args.snapshots) {
      const post = await ctx.db.get(snap.postId);
      if (!post || post.userId !== args.userId) {
        skipped++;
        continue;
      }
      // MERGE, then MONOTONIC: per-metric highest wins (a stale sync must not
      // lower a number already shown) and the two legacy counters follow the
      // merged snapshot so every existing consumer keeps working unchanged.
      const merged = { ...(post.platformMetrics ?? {}) };
      for (const key of [
        "impressions",
        "reach",
        "likes",
        "comments",
        "shares",
        "saves",
        "clicks",
        "views",
      ] as const) {
        const value = snap.metrics[key];
        if (typeof value !== "number") continue;
        merged[key] = Math.max(merged[key] ?? 0, value);
      }
      if (typeof snap.metrics.engagementRate === "number") {
        merged.engagementRate = Math.max(merged.engagementRate ?? 0, snap.metrics.engagementRate);
      }
      if (snap.metrics.lastUpdated) merged.lastUpdated = snap.metrics.lastUpdated;

      const views =
        snap.views === null ? undefined : Math.max(post.views ?? 0, snap.views);
      const engagement =
        snap.engagement === null ? undefined : Math.max(post.engagement ?? 0, snap.engagement);

      await ctx.db.patch(post._id, {
        ...(views !== undefined ? { views } : {}),
        ...(engagement !== undefined ? { engagement } : {}),
        platformMetrics: { ...merged, source: snap.source },
        metricsUpdatedAt: Date.now(),
        metricsSource: snap.source,
      });
      recorded++;
    }
    return { recorded, skipped };
  },
});

/**
 * Fetch + parse ONE key's analytics. Never throws: an outage is a counted
 * failure, and the next 3-hour run picks the post up again.
 */
async function syncConnection(apiKey: string): Promise<{
  matches: MatchedPlatformPost[];
  calls: number;
  pending: number;
  errors: number;
  rows: number;
  /** Zernio's own verdict: does this key hold analytics access? */
  access: boolean | null;
  /** How many posts Zernio says it has analytics for on this key. */
  total: number | null;
}> {
  const matches: MatchedPlatformPost[] = [];
  let calls = 0;
  let pending = 0;
  let errors = 0;
  let rows = 0;
  let access: boolean | null = null;
  let total: number | null = null;
  const from = ymd(Date.now() - WINDOW_MS);
  const to = ymd(Date.now());

  // One pull = one paginated list. `filter` narrows to a single account; an
  // empty filter asks for everything the key can see.
  const pull = async (filter: URLSearchParams): Promise<number> => {
    let count = 0;
    for (let page = 1; page <= MAX_PAGES_PER_ACCOUNT; page++) {
      const q = new URLSearchParams(filter);
      q.set("fromDate", from);
      q.set("toDate", to);
      q.set("limit", String(PAGE_LIMIT));
      q.set("page", String(page));
      const res = await fetchAnalytics(apiKey, q);
      calls++;
      // 202 = Zernio accepted the post but has not measured it yet;
      // 424 = every platform failed to report. Neither is a measurement.
      if (res.status === 202 || res.status === 424) {
        pending++;
        break;
      }
      if (res.status !== 200) {
        errors++;
        break;
      }
      const parsed = parseZernioAnalytics(res.body);
      count += parsed.length;
      matches.push(...parsed);
      const body = res.body as any;
      if (typeof body?.hasAnalyticsAccess === "boolean") access = body.hasAnalyticsAccess;
      if (typeof body?.overview?.totalPosts === "number") total = body.overview.totalPosts;
      const bodyRows = Array.isArray(body?.posts) ? body.posts.length : 0;
      const pages = typeof body?.pagination?.pages === "number" ? body.pagination.pages : null;
      // Stop on the last page: pagination.pages when the API reports it,
      // otherwise a short page.
      if (pages !== null) {
        if (page >= pages) break;
      } else if (bodyRows < PAGE_LIMIT) {
        break;
      }
    }
    return count;
  };

  // ONE unfiltered pull per key. Measured against the live API: an `accountId`
  // filter is not honoured for every connection (it returns an empty list
  // with a 200), so filtering cost calls AND lost data. Matching is done on
  // OUR OWN ids afterwards, so asking for everything on the key is both
  // cheaper (one paginated walk instead of one per account) and complete.
  rows += await pull(new URLSearchParams());
  return { matches, calls, pending, errors, rows, access, total };
}

/**
 * One user's real analytics. Scheduled by the cron (and callable directly for
 * a backfill); it reads only that user's keys, accounts and posts.
 */
export const syncUserZernioAnalytics = internalAction({
  args: { userId: v.id("users") },
  handler: async (
    ctx,
    args,
  ): Promise<{
    ok: boolean;
    connections: number;
    accounts: number;
    calls: number;
    /** Snapshots Zernio actually returned (before matching). */
    rows: number;
    /** Zernio's analytics-access verdict for this key (null = unknown). */
    access: boolean | null;
    /** Posts Zernio holds analytics for on this key. */
    listed: number | null;
    matched: number;
    recorded: number;
    pending: number;
    errors: number;
    reason?: string;
  }> => {
    const targets = await ctx.runQuery(internal.zernioAnalytics._analyticsTargets, {
      userId: args.userId,
    });
    const base = {
      connections: targets.connections.length,
      accounts: targets.accounts.length,
      calls: 0,
      rows: 0,
      access: null as boolean | null,
      listed: null as number | null,
      matched: 0,
      recorded: 0,
      pending: 0,
      errors: 0,
    };
    if (targets.connections.length === 0) {
      return { ...base, ok: false, reason: "no Zernio connection" };
    }
    if (targets.posts.length === 0) {
      return { ...base, ok: true, reason: "no published posts in the last 8 days" };
    }

    const matches: MatchedPlatformPost[] = [];
    let calls = 0;
    let pending = 0;
    let errors = 0;
    let rows = 0;
    let access: boolean | null = null;
    let listed: number | null = null;

    for (const connection of targets.connections) {
      let apiKey: string;
      try {
        apiKey = await decryptSecret(connection.apiKeyEncrypted);
      } catch {
        errors++;
        continue;
      }
      const res = await syncConnection(apiKey);
      calls += res.calls;
      pending += res.pending;
      errors += res.errors;
      rows += res.rows;
      if (res.access !== null) access = res.access;
      if (res.total !== null) listed = (listed ?? 0) + res.total;
      matches.push(...res.matches);
    }

    const snaps: Array<{
      postId: Id<"posts">;
      metrics: MatchedPlatformPost["metrics"];
      views: number | null;
      engagement: number | null;
      source: string;
    }> = [];
    for (const post of targets.posts) {
      // Match on OUR stored id tokens (the platform id + live-URL segments),
      // preferring the snapshot whose platform matches the post's own row. A
      // snapshot for a post we never published is not ours to store.
      const candidates = matches.filter((m) => snapshotMatchesPost(post.ids, m));
      const hit = candidates.find((m) => m.platform === post.platform) ?? candidates[0];
      if (!hit) continue;
      snaps.push({
        postId: post.postId,
        metrics: hit.metrics,
        views: hit.views,
        engagement: hit.engagement,
        source: hit.platform ? `zernio:${hit.platform}` : "zernio",
      });
    }

    let recorded = 0;
    if (snaps.length > 0) {
      const res = await ctx.runMutation(internal.zernioAnalytics._recordPlatformSnapshots, {
        userId: args.userId,
        snapshots: snaps,
      });
      recorded = res.recorded;
    }
    return {
      ok: errors === 0,
      connections: base.connections,
      accounts: base.accounts,
      calls,
      rows,
      access,
      listed,
      matched: snaps.length,
      recorded,
      pending,
      errors,
    };
  },
});

/**
 * Every 3 hours: page through the connection table and sync each distributor.
 * Self-chaining, like every other walk in this codebase — one page schedules
 * its own continuation, so a 300k-user table never needs one giant mutation.
 */
export const cronSyncZernioAnalytics = internalMutation({
  args: { cursor: v.optional(v.string()), pages: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const pages = args.pages ?? 0;
    if (pages >= MAX_PAGES) {
      return { connections: 0, users: 0, done: false, capped: true };
    }
    const result = await ctx.db.query("zernioConnections").paginate({
      cursor: args.cursor ?? null,
      numItems: CONNECTION_PAGE,
    });

    const users = new Set<string>();
    for (const connection of result.page) {
      if (connection.userId) users.add(String(connection.userId));
    }
    // One sync per user, even with two keys (main + extra).
    for (const userId of users) {
      await ctx.scheduler.runAfter(0, internal.zernioAnalytics.syncUserZernioAnalytics, {
        userId: userId as Id<"users">,
      });
    }

    if (!result.isDone) {
      await ctx.scheduler.runAfter(0, internal.zernioAnalytics.cronSyncZernioAnalytics, {
        cursor: result.continueCursor,
        pages: pages + 1,
      });
    }
    return { connections: result.page.length, users: users.size, done: result.isDone };
  },
});

