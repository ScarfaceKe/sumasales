/**
 * POSTER BRIDGE — App 2 (the poster site) side of the two-app contract.
 *
 * This app RECEIVES finished ads from the AI factory (App 1, deployed at
 * https://ugcmake.freebuff.app). It does NOT push, poll, or call the
 * factory's ingest — the factory sends; we receive, host, track, report.
 *
 * ─── CONTRACT (locked) ─────────────────────────────────────────────────────
 * INBOUND  POST /api/ugc/ingest  ← factory pushes every ad
 *   Auth:   Authorization: Bearer POSTER_API_KEY (shared secret, both apps)
 *   Body:   { connectionTest?, idempotencyKey, productKey, productTitle,
 *             imageUrl, mediaType "photo"|"video", caption, hashtags,
 *             postedAt, expiresAt?, statusCallbackUrl }
 *   Reply:  200 {"adId":"<our minted id>","productKey":"..."} — non-empty
 *           adId, ALWAYS, before any asset download starts.
 *   Errors: 401 bad/missing key · 400 fail-closed validation · 413 too big.
 *   Retries of the same idempotencyKey get the ORIGINAL adId — never a
 *   second ad, never a second fetch.
 *
 * CONNECTION TEST — the first thing the factory ever sends IS the test. It
 * carries the literal "connectionTest": true and an idempotencyKey starting
 * with "ugcf-conn-". On receipt we: ack like any ingest, plain-GET the
 * imageUrl exactly once (no auth header — that fetch IS the wire test),
 * render it in an ephemeral dashboard card, and SAVE NOTHING to ads: no
 * posting, no counting, no status report. It disappears silently at
 * expiresAt (~15 min) and a repeated key re-acks the same adId.
 *
 * OUTBOUND — status reports to each real ad's statusCallbackUrl (read from
 * the ingest payload — the payload is the source of truth; we never
 * hardcode the factory URL): Bearer POSTER_API_KEY, { adId, status:
 * "live"|"removed", liveUrl, cumulative integer metrics }, re-POSTed as
 * numbers grow. We own the metric VALUES we report; the factory never
 * sends us metrics.
 *
 * Env (Keys tab / Convex env): POSTER_API_KEY only. No POSTER_BASE_URL —
 * that belongs to the factory's own config, never to us.
 */

import { v } from "convex/values";
import { internalAction, internalQuery, mutation, query, internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireAdminPassword } from "./adminAuth";
import { mintAdId, sanitizeMetrics } from "./posterIngestPolicy";

// ─── Config ──────────────────────────────────────────────────────────────────

function posterApiKey(): string | null {
  const key = process.env.POSTER_API_KEY;
  return key && key.trim().length > 0 ? key.trim() : null;
}

function ingestUrl(): string {
  // Convex httpActions are served on the .convex.site host — never .cloud
  // and never the frontend origin.
  const site = process.env.CONVEX_SITE_URL || "";
  return `${site.replace(/\/+$/, "")}/api/ugc/ingest`;
}

/** Connection status for the Admin panel. Exactly ONE key drives this. */
export const getConfig = query({
  args: { adminPassword: v.string() },
  handler: async (_ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const key = posterApiKey();
    return {
      keySet: !!key,
      keyPrefix: key ? `${key.slice(0, 6)}…` : null,
      ingestUrl: ingestUrl(),
      configured: !!key,
    };
  },
});

// ─── Ingest persistence (called only from the verified HTTP route) ──────────

/**
 * Record one REAL ad. Idempotent on idempotencyKey: a factory retry returns
 * the ORIGINAL adId (never a second row, never a second asset fetch).
 */
export const recordIngest = internalMutation({
  args: {
    fields: v.object({
      idempotencyKey: v.string(),
      productKey: v.string(),
      productTitle: v.string(),
      imageUrl: v.string(),
      mediaType: v.union(v.literal("photo"), v.literal("video")),
      caption: v.string(),
      hashtags: v.array(v.string()),
      postedAt: v.number(),
      expiresAt: v.optional(v.number()),
      statusCallbackUrl: v.string(),
    }),
  },
  handler: async (ctx, args) => {
    const f = args.fields;
    const dup = await ctx.db
      .query("ads")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", f.idempotencyKey))
      .first();
    if (dup) return { adId: dup.adId, deduped: true as const };

    const adId = mintAdId();
    await ctx.db.insert("ads", {
      ...f,
      adId,
      status: "received" as const,
      fetchStatus: "pending" as const,
      metrics: { views: 0, likes: 0, comments: 0, shares: 0, clicks: 0 },
      receivedAt: Date.now(),
    });
    return { adId, deduped: false as const };
  },
});

/**
 * Record one CONNECTION TEST. Saves nothing to the ads table. A repeated
 * idempotencyKey re-acks the SAME adId — no duplicate fetch, no duplicate
 * work (contract). The fetched test PNG lives in blob storage referenced by
 * this ephemeral row only, and is deleted when the test expires.
 */
export const recordConnectionTest = internalMutation({
  args: {
    fields: v.object({
      idempotencyKey: v.string(),
      productKey: v.string(),
      productTitle: v.string(),
      imageUrl: v.string(),
      mediaType: v.union(v.literal("photo"), v.literal("video")),
      caption: v.string(),
      hashtags: v.array(v.string()),
      postedAt: v.number(),
      expiresAt: v.optional(v.number()),
    }),
  },
  handler: async (ctx, args) => {
    const f = args.fields;
    const dup = await ctx.db
      .query("connectionTests")
      .withIndex("by_idempotency", (q) => q.eq("idempotencyKey", f.idempotencyKey))
      .first();
    if (dup) return { adId: dup.adId, deduped: true as const };

    const adId = mintAdId();
    await ctx.db.insert("connectionTests", {
      ...f,
      adId,
      fetchStatus: "pending" as const,
      receivedAt: Date.now(),
    });
    return { adId, deduped: false as const };
  },
});

/**
 * Attach the fetched test asset (blob storage id) to its connection-test row.
 * The Admin card renders this so the owner SEES a file crossed between sites.
 */
export const attachTestAsset = internalMutation({
  args: { adId: v.string(), storageId: v.id("_storage"), contentType: v.string() },
  handler: async (ctx, args) => {
    const test = await ctx.db
      .query("connectionTests")
      .withIndex("by_adId", (q) => q.eq("adId", args.adId))
      .first();
    if (!test) return { matched: false as const };
    await ctx.db.patch(test._id, { objectStorageId: args.storageId, contentType: args.contentType });
    return { matched: true as const };
  },
});

// ─── Asset download jobs (background; one fetch per ad, per contract) ───────

/**
 * Download pending ads'/tests' imageUrl exactly once into Convex blob
 * storage. The factory's serve route is public — plain GET, NO auth header
 * on this fetch (contract). Bounded retries; never re-fetches after success.
 */
export const processFetchJobs = internalAction({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const jobs = await ctx.runQuery(internal.posterBridge.dueFetchJobs, { now });
    let processed = 0;

    for (const job of jobs) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 30_000);
        let res: Response;
        try {
          res = await fetch(job.url, { signal: controller.signal }); // plain GET, no auth
        } finally {
          clearTimeout(timer);
        }
        if (!res.ok) throw new Error(`asset server replied HTTP ${res.status}`);

        const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
        const allowed = ["image/png", "image/jpeg", "image/webp", "video/mp4"];
        if (!allowed.includes(type)) throw new Error(`unsupported content-type "${type || "unknown"}"`);

        const buf = await res.arrayBuffer();
        if (buf.byteLength === 0) throw new Error("empty asset body");
        if (buf.byteLength > 60 * 1024 * 1024) throw new Error("asset larger than 60MB");

        const storageId = await ctx.storage.store(new Blob([buf]));
        await ctx.runMutation(internal.posterBridge.completeFetchJob, {
          jobId: job._id,
          table: job.table,
          storageId,
          contentType: type,
        });
        processed += 1;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const attempts = job.attempts + 1;
        // 3 attempts, then park it failed — the Admin inbox shows the error
        // and the ad keeps its remote imageUrl as a fallback preview.
        await ctx.runMutation(internal.posterBridge.failFetchJob, {
          jobId: job._id,
          table: job.table,
          attempts,
          dueAt: Date.now() + 60_000 * attempts,
          error: message.slice(0, 300),
          giveUp: attempts >= 3,
        });
      }
    }

    // More jobs may be pending — reschedule immediately (bounded chain: only
    // when the just-processed batch was full).
    if (jobs.length >= 5) await ctx.scheduler.runAfter(0, internal.posterBridge.processFetchJobs, {});
    return { processed };
  },
});

type FetchJob = {
  _id: string;
  table: "ads" | "connectionTests";
  url: string;
  attempts: number;
  adId: string;
};

export const dueFetchJobs = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, args) => {
    const jobs: FetchJob[] = [];
    const ads = await ctx.db
      .query("ads")
      .withIndex("by_fetch", (q) => q.eq("fetchStatus", "pending"))
      .take(5);
    for (const a of ads) {
      if ((a.nextFetchAt ?? 0) <= args.now) {
        jobs.push({ _id: a._id, table: "ads", url: a.imageUrl, attempts: a.fetchAttempts ?? 0, adId: a.adId });
      }
    }
    const tests = await ctx.db
      .query("connectionTests")
      .withIndex("by_fetch", (q) => q.eq("fetchStatus", "pending"))
      .take(5);
    for (const t of tests) {
      if ((t.nextFetchAt ?? 0) <= args.now) {
        jobs.push({ _id: t._id, table: "connectionTests", url: t.imageUrl, attempts: t.fetchAttempts ?? 0, adId: t.adId });
      }
    }
    return jobs;
  },
});

export const completeFetchJob = internalMutation({
  args: {
    jobId: v.string(),
    table: v.union(v.literal("ads"), v.literal("connectionTests")),
    storageId: v.id("_storage"),
    contentType: v.string(),
  },
  handler: async (ctx, args) => {
    if (args.table === "ads") {
      const ad = await ctx.db.get(args.jobId as any);
      if (!ad) return { matched: false as const };
      await ctx.db.patch(ad._id, {
        objectStorageId: args.storageId,
        contentType: args.contentType,
        fetchStatus: "done" as const,
        fetchedAt: Date.now(),
      });
      return { matched: true as const };
    }
    const test = await ctx.db.get(args.jobId as any);
    if (!test) return { matched: false as const };
    await ctx.db.patch(test._id, {
      objectStorageId: args.storageId,
      contentType: args.contentType,
      fetchStatus: "done" as const,
      fetchedAt: Date.now(),
    });
    return { matched: true as const };
  },
});

export const failFetchJob = internalMutation({
  args: {
    jobId: v.string(),
    table: v.union(v.literal("ads"), v.literal("connectionTests")),
    attempts: v.number(),
    dueAt: v.number(),
    error: v.string(),
    giveUp: v.boolean(),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.jobId as any);
    if (!row) return { matched: false as const };
    await ctx.db.patch(row._id, {
      fetchAttempts: args.attempts,
      nextFetchAt: args.giveUp ? undefined : args.dueAt,
      fetchStatus: args.giveUp ? ("failed" as const) : ("pending" as const),
      fetchError: args.giveUp ? args.error : undefined,
    });
    return { matched: true as const };
  },
});

// ─── Admin: received-ads inbox + lifecycle ──────────────────────────────────

export const listAds = query({
  args: { adminPassword: v.string(), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    return ctx.db
      .query("ads")
      .withIndex("by_received")
      .order("desc")
      .take(Math.min(args.limit ?? 50, 200));
  },
});

export const getStats = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const all = await ctx.db.query("ads").collect();
    const sum = (k: "views" | "likes" | "comments" | "shares" | "clicks") =>
      all.reduce((s, a) => s + (a.metrics?.[k] ?? 0), 0);
    return {
      total: all.length,
      received: all.filter((a) => a.status === "received").length,
      live: all.filter((a) => a.status === "live").length,
      removed: all.filter((a) => a.status === "removed").length,
      fetchFailed: all.filter((a) => a.fetchStatus === "failed").length,
      views: sum("views"),
      likes: sum("likes"),
      comments: sum("comments"),
      shares: sum("shares"),
      clicks: sum("clicks"),
    };
  },
});

/** Blob storage id + type for the test-asset view route (Admin card image). */
export const getTestAssetForView = internalQuery({
  args: { adId: v.string() },
  handler: async (ctx, args) => {
    const test = await ctx.db
      .query("connectionTests")
      .withIndex("by_adId", (q) => q.eq("adId", args.adId))
      .first();
    if (!test?.objectStorageId) return null;
    return { storageId: test.objectStorageId, contentType: test.contentType ?? "image/png" };
  },
});

/** Ephemeral connection-test card (not yet expired) for the Admin panel. */
export const getActiveConnectionTest = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const now = Date.now();
    const rows = await ctx.db
      .query("connectionTests")
      .withIndex("by_received")
      .order("desc")
      .take(5);
    for (const r of rows) {
      const expiry = r.expiresAt ?? r.receivedAt + 15 * 60 * 1000;
      if (expiry > now) {
        return { ...r, expiresAt: expiry };
      }
    }
    return null;
  },
});

/** Mark an ad live on our site (and queue a report to the factory). */
export const markLive = mutation({
  args: { adminPassword: v.string(), adId: v.string(), liveUrl: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const ad = await ctx.db
      .query("ads")
      .withIndex("by_adId", (q) => q.eq("adId", args.adId))
      .first();
    if (!ad) throw new Error("Ad not found");
    await ctx.db.patch(ad._id, {
      status: "live" as const,
      liveUrl: args.liveUrl ?? ad.liveUrl,
      liveAt: Date.now(),
      lastReportAt: undefined,
      reportPending: true,
    });
    return { ok: true as const };
  },
});

/** Mark an ad removed from our site (and queue a report to the factory). */
export const markRemoved = mutation({
  args: { adminPassword: v.string(), adId: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const ad = await ctx.db
      .query("ads")
      .withIndex("by_adId", (q) => q.eq("adId", args.adId))
      .first();
    if (!ad) throw new Error("Ad not found");
    await ctx.db.patch(ad._id, {
      status: "removed" as const,
      removedAt: Date.now(),
      lastReportAt: undefined,
      reportPending: true,
    });
    return { ok: true as const };
  },
});

/**
 * Per-ad metrics editor — the owner types what their platform analytics
 * show. Cumulative integers; sanitizeMetrics clamps garbage. Saving marks
 * the row report-pending so the next reporter pass pushes it to the factory.
 */
export const updateAdMetrics = mutation({
  args: {
    adminPassword: v.string(),
    adId: v.string(),
    metrics: v.object({
      views: v.number(),
      likes: v.number(),
      comments: v.number(),
      shares: v.number(),
      clicks: v.number(),
    }),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const ad = await ctx.db
      .query("ads")
      .withIndex("by_adId", (q) => q.eq("adId", args.adId))
      .first();
    if (!ad) throw new Error("Ad not found");
    await ctx.db.patch(ad._id, {
      metrics: sanitizeMetrics(args.metrics),
      metricsUpdatedAt: Date.now(),
      reportPending: true,
    });
    return { ok: true as const };
  },
});

/** Queue every ad for an immediate status-report pass (Admin "Sync all"). */
export const syncAllMetrics = mutation({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const ads = await ctx.db.query("ads").collect();
    let queued = 0;
    for (const ad of ads) {
      if (ad.statusCallbackUrl && ad.reportPending !== true) {
        await ctx.db.patch(ad._id, { reportPending: true });
        queued += 1;
      }
    }
    await ctx.scheduler.runAfter(0, internal.posterBridge.cronSendStatusReports, {});
    return { queued };
  },
});

// ─── Cron: expire connection tests + push status reports ────────────────────

/**
 * Housekeeping (every 5 min): delete expired connection tests AND their
 * fetched blobs — view-and-drop by design, nothing lingers. Also re-kick a
 * stalled reporter pass if any report went pending and never got sent.
 */
export const cronHousekeeping = internalAction({
  args: {},
  handler: async (ctx): Promise<{ expiredTests: number; reporterQueued: boolean }> => {
    const expired = await ctx.runMutation(internal.posterBridge.expireConnectionTests, {});
    // The reporter and the asset-fetch pipeline are their own actions —
    // schedule rather than await so the housekeeping pass stays fast and
    // each concern retries independently. The fetch kick also covers ads
    // whose download hit its backoff window with no new ingest to piggyback
    // on (otherwise a failed fetch would sit pending forever).
    await ctx.scheduler.runAfter(0, internal.posterBridge.cronSendStatusReports, {});
    await ctx.scheduler.runAfter(0, internal.posterBridge.processFetchJobs, {});
    return { expiredTests: expired.deleted, reporterQueued: true };
  },
});

/** Delete expired connection-test rows + their blobs. */
export const expireConnectionTests = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db.query("connectionTests").collect();
    let deleted = 0;
    for (const r of rows) {
      const expiry = r.expiresAt ?? r.receivedAt + 15 * 60 * 1000;
      if (expiry <= now) {
        if (r.objectStorageId) await ctx.storage.delete(r.objectStorageId);
        await ctx.db.delete(r._id);
        deleted += 1;
      }
    }
    return { deleted };
  },
});

/**
 * Status reporter — pushes queued live/removed reports + cumulative metrics
 * to each ad's OWN statusCallbackUrl (Bearer POSTER_API_KEY). Bounded per
 * pass; failures leave reportPending=true with backoff so nothing is ever
 * silently dropped. Connection tests are NEVER reported (no callback, no row).
 */
export const cronSendStatusReports = internalAction({
  args: {},
  handler: async (ctx) => {
    const apiKey = process.env.POSTER_API_KEY?.trim();
    if (!apiKey) return { sent: 0, skipped: "POSTER_API_KEY not set" as const };

    const due = await ctx.runQuery(internal.posterBridge.reportDueAds, { now: Date.now() });
    let sent = 0;

    for (const ad of due) {
      if (!ad.statusCallbackUrl) continue;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15_000);
      try {
        const res = await fetch(ad.statusCallbackUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            adId: ad.adId,
            status: ad.status,
            liveUrl: ad.liveUrl ?? undefined,
            metrics: ad.metrics,
          }),
          signal: controller.signal,
        });
        if (res.ok) {
          await ctx.runMutation(internal.posterBridge.markReported, { jobId: ad._id });
          sent += 1;
        } else {
          // Non-2xx — backoff and retry; never drop metrics silently.
          await ctx.runMutation(internal.posterBridge.reportBackoff, {
            jobId: ad._id,
            attempts: (ad.reportAttempts ?? 0) + 1,
          });
        }
      } catch {
        await ctx.runMutation(internal.posterBridge.reportBackoff, {
          jobId: ad._id,
          attempts: (ad.reportAttempts ?? 0) + 1,
        });
      } finally {
        clearTimeout(timer);
      }
    }

    if (due.length >= 10) await ctx.scheduler.runAfter(0, internal.posterBridge.cronSendStatusReports, {});
    return { sent };
  },
});

export const reportDueAds = internalQuery({
  args: { now: v.number() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("ads")
      .withIndex("by_report_pending", (q) => q.eq("reportPending", true))
      .take(10);
    return rows.filter((r) => {
      if (!r.statusCallbackUrl) return false;
      const nextAt = r.nextReportAt ?? 0;
      return nextAt <= args.now;
    });
  },
});

export const markReported = internalMutation({
  args: { jobId: v.string() },
  handler: async (ctx, args) => {
    const ad = await ctx.db.get(args.jobId as any);
    if (!ad) return { matched: false as const };
    await ctx.db.patch(ad._id, {
      reportPending: false,
      reportAttempts: 0,
      nextReportAt: undefined,
      lastReportAt: Date.now(),
    });
    return { matched: true as const };
  },
});

export const reportBackoff = internalMutation({
  args: { jobId: v.string(), attempts: v.number() },
  handler: async (ctx, args) => {
    const ad = await ctx.db.get(args.jobId as any);
    if (!ad) return { matched: false as const };
    // Cap backoff at ~32 min; keep reportPending so the cron keeps trying.
    const delayMs = Math.min(32 * 60_000, 30_000 * 2 ** Math.min(args.attempts, 6));
    await ctx.db.patch(ad._id, { reportAttempts: args.attempts, nextReportAt: Date.now() + delayMs });
    return { matched: true as const };
  },
});
