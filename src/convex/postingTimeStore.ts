/**
 * POSTING-TIME STORE HELPERS — shared by the native employee and the optional
 * Paperclip bridge. Kept outside sumaGrowth.ts so importing the apply path
 * from the bridge cannot create a module cycle through _generated/api.
 */

import type { Doc } from "./_generated/dataModel";
import {
  normalisePostingClock,
  type PostingDecision,
  type PostingSample,
} from "./postingTimePolicy";

export const MINUTE_MS = 60 * 1000;
export const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;

export function nairobiDayStartUtc(now: number): number {
  const local = new Date(now + EAT_OFFSET_MS);
  return (
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) -
    EAT_OFFSET_MS
  );
}

export function storePostingClock(store: Doc<"miniStores">): {
  hourEat: number;
  minuteEat: number;
} {
  return normalisePostingClock(store.growthPostingHour, store.growthPostingMinute);
}

export function postingSamplesFromPosts(posts: Doc<"posts">[]): PostingSample[] {
  return posts.map((post) => ({
    id: post._id,
    scheduledAt: post.scheduledAt,
    publishedAt: post.publishedAt,
    views: Math.max(0, post.views ?? 0, post.platformMetrics?.impressions ?? 0),
    taps: Math.max(0, post.whatsappClicks ?? 0),
  }));
}

/**
 * Persist a decision and move future campaign/holiday posts to the new clock.
 * Published and already-due posts are never moved after the fact.
 */
export async function applyPostingDecision(
  ctx: any,
  store: Doc<"miniStores">,
  posts: Doc<"posts">[],
  decision: PostingDecision,
  now: number,
): Promise<number> {
  await ctx.db.patch(store._id, {
    growthPostingHour: decision.hourEat,
    growthPostingMinute: decision.minuteEat,
    growthPostingSource: decision.source,
    growthPostingReason: decision.reason.slice(0, 600),
    growthPostingUpdatedAt: now,
    growthPostingEvaluatedAt: now,
    growthPostingShiftedAt: decision.changed ? now : store.growthPostingShiftedAt,
    growthPostingAttempts: (store.growthPostingAttempts ?? 0) + (decision.changed ? 1 : 0),
    growthPostingStable: decision.status === "stable",
    growthPostingSamples: decision.samples,
    growthPostingViews: decision.views,
    growthPostingTaps: decision.taps,
    growthPostingNextReviewAt: decision.nextReviewAt,
  });

  if (!decision.changed) return 0;

  const slotMs =
    decision.hourEat * 60 * 60 * 1000 + decision.minuteEat * MINUTE_MS;
  let moved = 0;
  for (const post of posts) {
    if (
      (!post.growthCampaignId && !post.holidayName) ||
      post.status !== "scheduled" ||
      !post.scheduledAt
    ) {
      continue;
    }
    if (post.scheduledAt <= now + MINUTE_MS) continue;
    const nextAt = nairobiDayStartUtc(post.scheduledAt) + slotMs;
    if (nextAt <= now + MINUTE_MS || nextAt === post.scheduledAt) continue;
    await ctx.db.patch(post._id, { scheduledAt: nextAt });
    moved += 1;
  }
  return moved;
}
