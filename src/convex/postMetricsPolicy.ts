/**
 * POST METRICS POLICY — pure parsing for the platform-insights sync.
 *
 * The weekly report used to omit views and engagement because the posts table
 * had no writer for them. This module turns Meta's two response shapes into
 * the only two numbers the product reports:
 *
 *   views       — cumulative media views of this post
 *   engagement  — reactions + comments + shares
 *
 * ENGAGEMENT DOES NOT REQUIRE INSIGHTS PERMISSION. It comes from the post's
 * own edges (pages_read_engagement / instagram_basic, already requested at
 * connect time), so it works for existing accounts. Views need `read_insights`
 * (or `instagram_manage_insights`); when that call is rejected the parser
 * returns null and the sync leaves views untouched rather than writing a fake
 * zero.
 */

export type ParsedMetrics = {
  /** null = not measured this run (permission/API error), never "zero". */
  views: number | null;
  /** null = the engagement edge call failed too. */
  engagement: number | null;
};

/** A non-negative integer from any Graph value; null when absent/invalid. */
export function parseCount(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return Math.max(0, Math.round(n));
  }
  return null;
}

function record(body: unknown): Record<string, any> | null {
  return typeof body === "object" && body !== null
    ? (body as Record<string, any>)
    : null;
}

/**
 * Extract a lifetime media-view total from a Graph insights response.
 *
 * Meta renamed the metric twice: post_impressions → post_media_view, with
 * post_total_media_view_unique for unique people. Older tokens can still
 * answer with the legacy names; taking the first present value keeps the sync
 * working across versions without guessing.
 */
export function parseInsightsViews(body: unknown): number | null {
  const data = record(body)?.data;
  if (!Array.isArray(data)) return null;
  const preferred = [
    "post_media_view",
    "post_total_media_view_unique",
    "total_video_views",
    "total_video_impressions",
    "video_views",
    "impressions",
    "plays",
    "views",
    "reach",
    "post_impressions",
  ];
  for (const name of preferred) {
    const metric = data.find((m: any) => m?.name === name);
    const values = metric?.values;
    if (!Array.isArray(values) || values.length === 0) continue;
    const value = parseCount(values[0]?.value);
    if (value !== null) return value;
  }
  // No recognised name: take the first numeric value rather than dropping a
  // real measurement Meta did return.
  for (const metric of data) {
    const value = parseCount(metric?.values?.[0]?.value);
    if (value !== null) return value;
  }
  return null;
}

/**
 * Facebook page post:
 *   edges  = GET /{post-id}?fields=reactions.summary(total_count),
 *                              comments.summary(total_count),shares
 *   views  = GET /{post-id}/insights?metric=post_media_view
 */
export function parseFacebookPostMetrics(
  edgesBody: unknown,
  insightsBody: unknown,
): ParsedMetrics {
  const edges = record(edgesBody);
  let engagement: number | null = null;
  if (edges) {
    const reactions = parseCount(edges.reactions?.summary?.total_count) ?? 0;
    const comments = parseCount(edges.comments?.summary?.total_count) ?? 0;
    const shares = parseCount(edges.shares?.count) ?? 0;
    engagement = reactions + comments + shares;
  }
  return { views: parseInsightsViews(insightsBody), engagement };
}

/**
 * Instagram media:
 *   media    = GET /{media-id}?fields=like_count,comments_count
 *   views    = GET /{media-id}/insights?metric=impressions (or plays)
 */
export function parseInstagramPostMetrics(
  mediaBody: unknown,
  insightsBody: unknown,
): ParsedMetrics {
  const media = record(mediaBody);
  let engagement: number | null = null;
  if (media) {
    const likes = parseCount(media.like_count);
    const comments = parseCount(media.comments_count);
    if (likes !== null || comments !== null) {
      engagement = (likes ?? 0) + (comments ?? 0);
    }
  }
  return { views: parseInsightsViews(insightsBody), engagement };
}

/** Keep measured counters monotonic — a late Graph response never lowers them. */
export function mergeMeasured(
  current: number | null | undefined,
  measured: number | null,
): number | undefined {
  if (measured === null) return undefined;
  return Math.max(current ?? 0, measured);
}
