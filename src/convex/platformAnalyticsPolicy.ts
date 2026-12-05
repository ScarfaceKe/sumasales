/**
 * PLATFORM ANALYTICS POLICY — Zernio's post-analytics payloads → the numbers
 * the product reports.
 *
 * WHY THIS EXISTS: the digest, the weekly report and the rotation feedback
 * loop all read `posts.views` / `posts.engagement`, and NOTHING was writing
 * them for the live lane. Every distributor publishes through Zernio, so the
 * Meta Graph sync (which needs a native page token nobody has) skipped all of
 * them: 0 of 63 published posts had a measured number, and the goodnight could
 * only say "the platforms haven't reported yet".
 *
 * Zernio DOES measure. `GET /v1/analytics` returns per-post snapshots:
 *
 *   { postId, analytics: { impressions, reach, likes, comments, shares,
 *                          saves, clicks, views, engagementRate, lastUpdated },
 *     platformAnalytics: [ { platform, platformPostId, analytics, syncStatus } ] }
 *
 * (https://docs.zernio.com/analytics/get-analytics). A single row can cover a
 * multi-platform post, so each `platformAnalytics[]` entry is matched to the
 * distributor's OWN row for that platform.
 *
 * Rules encoded here:
 *   1. Only real numbers. A missing metric is `null` (not measured), never 0.
 *   2. `views` falls back to `impressions` — Zernio reports views: 0 for photo
 *      posts and puts the reach in impressions; a photo with 15,420
 *      impressions must not read as "0 views".
 *   3. `engagement` = likes + comments + shares + saves (the same definition
 *      the Meta lane and the weekly report already use).
 *   4. Counters are MONOTONIC: a late, stale snapshot never lowers a number
 *      the distributor was already shown.
 *
 * Pure module: no ctx, no fetch. Tested against the documented payload shape.
 */

/** Per-metric snapshot exactly as Zernio reports it (all optional). */
export type PlatformMetrics = {
  impressions?: number;
  reach?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  saves?: number;
  clicks?: number;
  views?: number;
  engagementRate?: number;
  lastUpdated?: string;
};

/** One distributor post matched to its platform's measured snapshot. */
export type MatchedPlatformPost = {
  /** External platform post id this snapshot belongs to. */
  platformPostId: string;
  platform: string;
  zernioPostId?: string;
  /**
   * Other ids this snapshot is known by — the Zernio post id (`latePostId`)
   * and the snapshot row id. Our publisher stores the Zernio post id on the
   * row it just published, so a snapshot must be matchable by either kind.
   */
  altIds: string[];
  metrics: PlatformMetrics;
  /** What the product reports as "views" — views, else impressions. */
  views: number | null;
  /** likes + comments + shares + saves, or null when none were reported. */
  engagement: number | null;
};

function rec(value: unknown): Record<string, any> | null {
  return typeof value === "object" && value !== null ? (value as Record<string, any>) : null;
}

/** A non-negative integer, or null when the metric is absent/invalid. */
export function metricCount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, Math.round(value));
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return Math.max(0, Math.round(n));
  }
  return null;
}

const METRIC_KEYS = [
  "impressions",
  "reach",
  "likes",
  "comments",
  "shares",
  "saves",
  "clicks",
  "views",
] as const;

/** Keep only the metrics the platform actually reported (no invented zeros). */
export function parsePlatformMetrics(body: unknown): PlatformMetrics {
  const raw = rec(body);
  if (!raw) return {};
  const out: PlatformMetrics = {};
  for (const key of METRIC_KEYS) {
    const value = metricCount(raw[key]);
    if (value !== null) out[key] = value;
  }
  const rate = raw.engagementRate;
  if (typeof rate === "number" && Number.isFinite(rate)) out.engagementRate = rate;
  if (typeof raw.lastUpdated === "string" && raw.lastUpdated) out.lastUpdated = raw.lastUpdated;
  return out;
}

/**
 * What the distributor reads as "views". Zernio reports `views: 0` for photo
 * posts and puts the audience in `impressions`; take whichever is real.
 */
export function reportableViews(metrics: PlatformMetrics): number | null {
  const views = metrics.views ?? null;
  const impressions = metrics.impressions ?? null;
  if (views !== null && views > 0) return views;
  if (impressions !== null) return Math.max(views ?? 0, impressions);
  return views;
}

/** likes + comments + shares + saves — null when the platform sent nothing. */
export function reportableEngagement(metrics: PlatformMetrics): number | null {
  const parts = [metrics.likes, metrics.comments, metrics.shares, metrics.saves].filter(
    (v): v is number => typeof v === "number",
  );
  return parts.length === 0 ? null : parts.reduce((a, b) => a + b, 0);
}

/** The rows inside a list response — tolerant of every documented wrapper. */
function analyticsRows(body: unknown): Record<string, any>[] {
  const data = rec(body);
  if (!data) return Array.isArray(body) ? (body as Record<string, any>[]) : [];
  for (const key of ["posts", "analytics", "data", "results", "items"]) {
    const value = data[key];
    if (Array.isArray(value)) return value as Record<string, any>[];
  }
  // A single-post response (no `postId` param) comes back as the object itself.
  if (data.platformAnalytics || data.platforms || data.analytics) return [data];
  return [];
}

/**
 * Turn one `GET /v1/analytics` response into per-platform matches.
 *
 * A row with `platformAnalytics[]` yields one match per entry (so a Facebook
 * and an Instagram post published from one Zernio call are each measured).
 * A row without it (a single-platform snapshot) yields one match from its own
 * `platformPostId` / `postId` fields.
 */
export function parseZernioAnalytics(body: unknown): MatchedPlatformPost[] {
  const out: MatchedPlatformPost[] = [];
  for (const row of analyticsRows(body)) {
    // The list endpoint's row id: `latePostId` is the Zernio post, `_id` the
    // snapshot row. A single-post lookup uses `postId`.
    const zernioPostId =
      typeof row.postId === "string"
        ? row.postId
        : typeof row.latePostId === "string"
          ? row.latePostId
          : typeof row._id === "string"
            ? row._id
            : undefined;
    // A multi-platform post carries `platforms: [{ platform, platformPostId,
    // analytics }]` on the list endpoint and `platformAnalytics` on the
    // single-post endpoint — both are supported (verified against the live
    // API, 2026-10-20).
    const platformRows = Array.isArray(row.platformAnalytics)
      ? row.platformAnalytics
      : Array.isArray(row.platforms)
        ? row.platforms
        : [];
    const altIds = [row.latePostId, row._id, row.postId].filter(
      (x): x is string => typeof x === "string" && x.trim() !== "",
    );
    if (platformRows.length > 0) {
      for (const entry of platformRows) {
        const platformPostId = String(entry?.platformPostId ?? "").trim();
        if (!platformPostId) continue;
        const metrics = parsePlatformMetrics(entry?.analytics);
        // A platform whose sync has not run yet reports nothing measurable —
        // recording it would overwrite a real earlier snapshot with blanks.
        if (Object.keys(metrics).length === 0) continue;
        out.push({
          platformPostId,
          platform: typeof entry?.platform === "string" ? entry.platform : "",
          zernioPostId,
          altIds,
          metrics,
          views: reportableViews(metrics),
          engagement: reportableEngagement(metrics),
        });
      }
      // A SINGLE-platform row also exposes the same numbers as a row-level
      // aggregate. Emit it keyed by the Zernio ids so a post whose stored id
      // is the Zernio post id (the publisher's own lane) still measures. A
      // multi-platform row is skipped: its aggregate mixes platforms, and
      // applying it to one platform's post would inflate that post.
      if (platformRows.length === 1) {
        const aggregate = parsePlatformMetrics(row.analytics);
        const zernioKey = altIds[0];
        if (zernioKey && Object.keys(aggregate).length > 0) {
          out.push({
            platformPostId: zernioKey,
            platform: typeof platformRows[0]?.platform === "string" ? platformRows[0].platform : "",
            zernioPostId,
            altIds,
            metrics: aggregate,
            views: reportableViews(aggregate),
            engagement: reportableEngagement(aggregate),
          });
        }
      }
      continue;
    }
    const singleId = String(row.platformPostId ?? row.externalPostId ?? altIds[0] ?? "").trim();
    const metrics = parsePlatformMetrics(row.analytics);
    if (!singleId || Object.keys(metrics).length === 0) continue;
    out.push({
      platformPostId: singleId,
      platform: typeof row.platform === "string" ? row.platform : "",
      zernioPostId,
      altIds,
      metrics,
      views: reportableViews(metrics),
      engagement: reportableEngagement(metrics),
    });
  }
  return out;
}

/**
 * Merge a fresh snapshot into the stored one — per metric, highest wins.
 * Zernio snapshots are absolute totals, and a stale sync can arrive after a
 * newer one; the distributor must never watch their numbers go backwards.
 */
export function mergePlatformMetrics(
  previous: PlatformMetrics | null | undefined,
  next: PlatformMetrics,
): PlatformMetrics {
  const out: PlatformMetrics = { ...(previous ?? {}) };
  for (const key of METRIC_KEYS) {
    const value = next[key];
    if (typeof value !== "number") continue;
    out[key] = Math.max(out[key] ?? 0, value);
  }
  if (typeof next.engagementRate === "number") {
    out.engagementRate = Math.max(out.engagementRate ?? 0, next.engagementRate);
  }
  if (next.lastUpdated) out.lastUpdated = next.lastUpdated;
  return out;
}

/**
 * Does any of our stored id tokens match this platform post id?
 * `markPublished` stores the platform id plus every path segment of the live
 * URL (some platforms report the short-code instead of the raw id), so the
 * comparison is trimmed and case-insensitive but never looser than that.
 */
export function idsContain(tokens: readonly (string | undefined)[], platformPostId: string): boolean {
  const wanted = platformPostId.trim().toLowerCase();
  if (!wanted) return false;
  return tokens.some((t) => typeof t === "string" && t.trim().toLowerCase() === wanted);
}

/**
 * Does this snapshot belong to this post? The post's own id tokens are
 * compared against the platform post id AND the Zernio ids, because the
 * publisher records the Zernio post id it just created on the row.
 */
export function snapshotMatchesPost(
  tokens: readonly (string | undefined)[],
  snapshot: MatchedPlatformPost,
): boolean {
  if (idsContain(tokens, snapshot.platformPostId)) return true;
  return snapshot.altIds.some((id) => idsContain(tokens, id));
}
