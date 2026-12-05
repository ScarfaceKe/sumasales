/**
 * PAPERCLIP STORE — database side of the optional bridge.
 *
 * The async action and HTTP callback live in paperclipBridge.ts. Keeping the
 * DB functions in this module avoids a self-referential `internal` type when
 * the action and callback call back into the same file during Convex codegen.
 */

import { v } from "convex/values";
import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import {
  PAPERCLIP_ENV,
  PAPERCLIP_TASK_TTL_MS,
  isPaperclipConfigured,
  paperclipCallbackUrl,
} from "./paperclipPolicy";
import {
  EAT_OFFSET_MS,
  applyPostingDecision,
  nairobiDayStartUtc,
  postingSamplesFromPosts,
  storePostingClock,
} from "./postingTimeStore";
import {
  postingLabel,
  postingSlotSummary,
  TARGET_CTR_PERCENT,
  type PostingDecision,
} from "./postingTimePolicy";

const DAY = 24 * 60 * 60 * 1000;

function dateKeyFor(now: number): string {
  return new Date(nairobiDayStartUtc(now) + EAT_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
}

/** Dashboard-safe connection state. Never returns a secret or webhook URL. */
export const getStatus = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const env = process.env;
    const tasks = await ctx.db
      .query("paperclipTasks")
      .withIndex("by_user_created", (q) => q.eq("userId", userId))
      .order("desc")
      .take(5);
    return {
      configured: isPaperclipConfigured(env),
      webhookConfigured: Boolean((env[PAPERCLIP_ENV.webhookUrl] ?? "").trim()),
      callbackUrl: paperclipCallbackUrl(env.CONVEX_SITE_URL),
      recentTasks: tasks.map((task) => ({
        taskId: task._id,
        dateKey: task.dateKey,
        status: task.status,
        currentHour: task.currentHour,
        currentMinute: task.currentMinute,
        appliedHour: task.appliedHour ?? null,
        appliedMinute: task.appliedMinute ?? null,
        error: task.error ?? null,
        createdAt: task.createdAt,
        completedAt: task.completedAt ?? null,
      })),
    };
  },
});

/** Aggregate context for one Paperclip review; no buyer identity or prices. */
export const getReviewContext = internalQuery({
  args: {
    storeId: v.id("miniStores"),
    campaignId: v.optional(v.id("growthCampaigns")),
  },
  handler: async (ctx, args) => {
    const store = await ctx.db.get(args.storeId);
    if (!store) return null;
    const user = await ctx.db.get(store.userId);
    if (!user) return null;

    const posts: Doc<"posts">[] = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", store.userId))
      .collect();
    const samples = postingSamplesFromPosts(posts);
    const clock = storePostingClock(store);
    const current = postingSlotSummary(
      samples,
      clock.hourEat,
      clock.minuteEat,
      Date.now(),
    );
    const campaign = args.campaignId ? await ctx.db.get(args.campaignId) : null;
    const productNames: string[] = [];
    for (const productId of store.selectedProducts) {
      const product = await ctx.db.get(productId);
      if (product) productNames.push(product.name);
    }

    return {
      store: {
        id: store._id,
        name: store.storeName,
        slug: store.storeSlug,
        products: productNames.slice(0, 24),
      },
      campaign: campaign
        ? {
            id: campaign._id,
            code: campaign.campaignCode,
            productName: campaign.productName,
          }
        : null,
      current: {
        hour: clock.hourEat,
        minute: clock.minuteEat,
        label: postingLabel(clock.hourEat, clock.minuteEat),
        reason:
          store.growthPostingReason ??
          "The native employee is still learning from measured posts.",
        samples: current?.posts ?? 0,
        views: current?.views ?? 0,
        taps: current?.taps ?? 0,
        ctr: current?.ctr ?? 0,
        targetCtr: TARGET_CTR_PERCENT,
      },
      samples,
      dateKey: dateKeyFor(Date.now()),
    };
  },
});

/** One task per store per Nairobi date; repeated calls are idempotent. */
export const createReviewTask = internalMutation({
  args: {
    storeId: v.id("miniStores"),
    campaignId: v.optional(v.id("growthCampaigns")),
    dateKey: v.string(),
    currentHour: v.number(),
    currentMinute: v.number(),
    nativeHour: v.number(),
    nativeMinute: v.number(),
    samples: v.number(),
    views: v.number(),
    taps: v.number(),
    ctr: v.number(),
    nativeReason: v.string(),
  },
  handler: async (ctx, args) => {
    const taskKey = `${args.storeId}:${args.dateKey}`;
    const existing = await ctx.db
      .query("paperclipTasks")
      .withIndex("by_task_key", (q) => q.eq("taskKey", taskKey))
      .first();
    if (existing) return { taskId: existing._id, existing: true as const };

    const store = await ctx.db.get(args.storeId);
    if (!store) throw new ConvexError("Store not found for Paperclip review.");
    const now = Date.now();
    const taskId = await ctx.db.insert("paperclipTasks", {
      userId: store.userId,
      storeId: args.storeId,
      campaignId: args.campaignId,
      status: "pending",
      taskKey,
      dateKey: args.dateKey,
      currentHour: args.currentHour,
      currentMinute: args.currentMinute,
      nativeHour: args.nativeHour,
      nativeMinute: args.nativeMinute,
      samples: args.samples,
      views: args.views,
      taps: args.taps,
      ctr: args.ctr,
      nativeReason: args.nativeReason.slice(0, 600),
      createdAt: now,
      expiresAt: now + PAPERCLIP_TASK_TTL_MS,
    });
    return { taskId, existing: false as const };
  },
});

export const markTaskFailed = internalMutation({
  args: { taskId: v.id("paperclipTasks"), error: v.string() },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task || task.status !== "pending") return;
    await ctx.db.patch(args.taskId, {
      status: "failed",
      error: args.error.slice(0, 500),
      completedAt: Date.now(),
    });
  },
});

/**
 * Apply a Paperclip decision. It can only move the clock; it can never set a
 * price, budget, stock level, or customer message. One callback per task.
 */
export const applyDecision = internalMutation({
  args: {
    taskId: v.id("paperclipTasks"),
    hourEat: v.number(),
    minuteEat: v.number(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) throw new ConvexError("Paperclip task not found.");
    if (task.status === "applied") {
      return {
        applied: false as const,
        alreadyApplied: true as const,
        hourEat: task.appliedHour ?? task.nativeHour,
        minuteEat: task.appliedMinute ?? task.nativeMinute,
      };
    }
    if (task.status !== "pending") {
      throw new ConvexError(`Paperclip task is ${task.status}.`);
    }
    if (task.expiresAt <= Date.now()) {
      await ctx.db.patch(task._id, {
        status: "expired",
        completedAt: Date.now(),
        error: "Paperclip decision arrived after the 48-hour window.",
      });
      throw new ConvexError("Paperclip task expired.");
    }
    const store = await ctx.db.get(task.storeId);
    if (!store) throw new ConvexError("Store not found for Paperclip task.");
    const posts: Doc<"posts">[] = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", store.userId))
      .collect();
    const clock = storePostingClock(store);
    const samples = postingSamplesFromPosts(posts);
    const current = postingSlotSummary(
      samples,
      clock.hourEat,
      clock.minuteEat,
      Date.now(),
    );
    const now = Date.now();
    const changed =
      clock.hourEat !== args.hourEat || clock.minuteEat !== args.minuteEat;
    const reason = `Paperclip: ${args.reason}`.slice(0, 600);
    const decision: PostingDecision = {
      hourEat: args.hourEat,
      minuteEat: args.minuteEat,
      label: postingLabel(args.hourEat, args.minuteEat),
      source: "paperclip",
      reason,
      status: "testing",
      samples: current?.posts ?? 0,
      views: current?.views ?? 0,
      taps: current?.taps ?? 0,
      ctr: current?.ctr ?? 0,
      targetCtr: TARGET_CTR_PERCENT,
      changed,
      nextReviewAt: now + 3 * DAY,
    };
    const moved = await applyPostingDecision(ctx, store, posts, decision, now);
    await ctx.db.patch(task._id, {
      status: "applied",
      appliedHour: args.hourEat,
      appliedMinute: args.minuteEat,
      appliedReason: reason,
      completedAt: now,
    });
    return {
      applied: true as const,
      moved,
      hourEat: args.hourEat,
      minuteEat: args.minuteEat,
      label: postingLabel(args.hourEat, args.minuteEat),
    };
  },
});
