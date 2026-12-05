/**
 * PAPERCLIP BRIDGE — optional connection to a self-hosted Paperclip routine.
 *
 * Convex → Paperclip routine webhook (review request)
 * Paperclip agent → Convex callback (posting hour/minute)
 *
 * The native best-time employee is applied first every day. Paperclip is an
 * enhancement: no URL is hardcoded, no Paperclip outage stops posting, and the
 * callback can only move the clock (never a price, budget, stock or message).
 *
 * SETUP (three Convex environment variables)
 *   PAPERCLIP_ROUTINE_WEBHOOK_URL   public webhook URL from the routine trigger
 *   PAPERCLIP_WEBHOOK_SECRET        trigger secret returned once by Paperclip
 *   PAPERCLIP_CALLBACK_SECRET       random shared secret for the callback below
 *
 * The review payload includes the callback URL and task id. The Paperclip
 * routine keeps PAPERCLIP_CALLBACK_SECRET in its own environment — it is never
 * sent to the browser or included in the webhook payload.
 */

import { v } from "convex/values";
import { httpAction, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { timingSafeEqualHex } from "./securityPolicy";
import {
  PAPERCLIP_ENV,
  buildPaperclipReviewPayload,
  isPaperclipConfigured,
  paperclipCallbackUrl,
  parsePaperclipDecision,
} from "./paperclipPolicy";

function json(status: number, payload: Record<string, unknown>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

type ReviewContext = {
  store: { id: string; name: string; slug: string; products: string[] };
  current: {
    hour: number;
    minute: number;
    label: string;
    reason: string;
    samples: number;
    views: number;
    taps: number;
    ctr: number;
    targetCtr: number;
  };
  dateKey: string;
};

type PushReviewResult =
  | { sent: false; reason: "not_configured" | "no_context" | "already_reviewed_today" | "webhook_rejected" | "webhook_failed"; taskId?: Id<"paperclipTasks"> }
  | { sent: true; taskId: Id<"paperclipTasks"> };

/**
 * Send one review request to the configured Paperclip routine. This action is
 * a no-op until all three Paperclip environment variables are present.
 */
export const pushBestTimeReview = internalAction({
  args: {
    storeId: v.id("miniStores"),
    campaignId: v.optional(v.id("growthCampaigns")),
  },
  handler: async (ctx, args): Promise<PushReviewResult> => {
    const env = process.env;
    if (!isPaperclipConfigured(env)) {
      return { sent: false, reason: "not_configured" };
    }
    const webhookUrl = env[PAPERCLIP_ENV.webhookUrl]!.trim();
    const webhookSecret = env[PAPERCLIP_ENV.webhookSecret]!.trim();
    const callbackUrl = paperclipCallbackUrl(env.CONVEX_SITE_URL)!;

    const context: ReviewContext | null = await ctx.runQuery(
      internal.paperclipStore.getReviewContext,
      {
        storeId: args.storeId,
        campaignId: args.campaignId,
      },
    );
    if (!context) {
      return { sent: false, reason: "no_context" };
    }

    const created: { taskId: Id<"paperclipTasks">; existing: boolean } =
      await ctx.runMutation(internal.paperclipStore.createReviewTask, {
      storeId: args.storeId,
      campaignId: args.campaignId,
      dateKey: context.dateKey,
      currentHour: context.current.hour,
      currentMinute: context.current.minute,
      nativeHour: context.current.hour,
      nativeMinute: context.current.minute,
      samples: context.current.samples,
      views: context.current.views,
      taps: context.current.taps,
      ctr: context.current.ctr,
      nativeReason: context.current.reason,
    });
    if (created.existing) {
      return { sent: false, reason: "already_reviewed_today" };
    }

    const payload = buildPaperclipReviewPayload({
      taskId: created.taskId,
      dateKey: context.dateKey,
      now: Date.now(),
      store: context.store,
      measurement: {
        currentHour: context.current.hour,
        currentMinute: context.current.minute,
        currentLabel: context.current.label,
        samples: context.current.samples,
        views: context.current.views,
        taps: context.current.taps,
        ctr: context.current.ctr,
        targetCtr: context.current.targetCtr,
      },
      nativeRecommendation: {
        hourEat: context.current.hour,
        minuteEat: context.current.minute,
        label: context.current.label,
        reason: context.current.reason,
      },
      callbackUrl,
    });

    try {
      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${webhookSecret}`,
          "Content-Type": "application/json",
          "Idempotency-Key": `${args.storeId}:${context.dateKey}`,
        },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const message = `Paperclip webhook returned ${response.status}: ${(
          await response.text()
        ).slice(0, 300)}`;
        await ctx.runMutation(internal.paperclipStore.markTaskFailed, {
          taskId: created.taskId,
          error: message,
        });
        return {
          sent: false,
          reason: "webhook_rejected",
          taskId: created.taskId,
        };
      }
      return { sent: true, taskId: created.taskId };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await ctx.runMutation(internal.paperclipStore.markTaskFailed, {
        taskId: created.taskId,
        error: `Paperclip webhook failed: ${message}`,
      });
      return {
        sent: false,
        reason: "webhook_failed",
        taskId: created.taskId,
      };
    }
  },
});

/**
 * POST /paperclip/best-time/decision — authenticated callback from the
 * Paperclip agent. Auth is checked before the body is read.
 */
export const paperclipDecisionHandler = httpAction(async (ctx, request) => {
  const expected = (process.env[PAPERCLIP_ENV.callbackSecret] ?? "").trim();
  if (!expected) {
    return json(503, {
      ok: false,
      error: "PAPERCLIP_CALLBACK_SECRET is not configured.",
    });
  }
  const authorization = (request.headers.get("authorization") ?? "").trim();
  if (!authorization.startsWith("Bearer ")) {
    return json(401, { ok: false, error: "Missing Bearer token." });
  }
  const presented = authorization.slice(7).trim();
  if (
    presented.length !== expected.length ||
    !timingSafeEqualHex(presented, expected)
  ) {
    return json(401, { ok: false, error: "Invalid callback secret." });
  }

  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return json(400, { ok: false, error: "Unreadable body." });
  }
  if (raw.length > 8_000) {
    return json(413, { ok: false, error: "Body too large." });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json(400, { ok: false, error: "Body must be valid JSON." });
  }
  const parsed = parsePaperclipDecision(body);
  if (!parsed.ok) return json(400, { ok: false, error: parsed.error });

  try {
    const result = await ctx.runMutation(internal.paperclipStore.applyDecision, {
      taskId: parsed.decision.taskId as Id<"paperclipTasks">,
      hourEat: parsed.decision.hourEat,
      minuteEat: parsed.decision.minuteEat,
      reason: parsed.decision.reason,
    });
    return json(200, { ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return json(409, { ok: false, error: message });
  }
});
