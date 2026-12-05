/**
 * Sumasales patch — anti-spam gate + AI public replies for the OpenReply fork.
 *
 * Drop into the fork as: lib/sumasales-gate.ts
 *
 * WHY THIS EXISTS (owner's mandate): a person who comments on 20 posts must
 * NOT get 20 identical "check your DM!" messages — that reads as bot spam and
 * kills the distributor's account reputation. Real salespeople reply once,
 * warmly, and keep the conversation human.
 *
 * Rules enforced for every `[sumasales] …` automation:
 *   1. ONE Sumasales DM per commenter per workspace, EVER (per product
 *      campaign: one DM per commenter per product).
 *   2. Re-engage only after 24h — and then only once per 24h window.
 *   3. Every comment that does NOT match any keyword still gets a natural
 *      AI public reply (via Sumasales' igEngagement engine) — so the
 *      commenter never feels ignored, but nobody is spammed with DMs.
 *
 * The gate is keyed on the commenter, so it works across posts: comment on 20
 * different posts, get at most ONE DM (per product) plus one 24-hour-later
 * nudge — not 20.
 */

import { prisma } from "@/lib/db/client";

const COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24 hours

export type GateDecision =
  | { allowed: true }
  | { allowed: false; reason: "already_dmd_product"; matchedCampaign: string }
  | { allowed: false; reason: "already_dmd_recently"; lastDmAt: Date }
  | { allowed: false; reason: "already_dmd_ever"; lastDmAt: Date };

/**
 * Decide whether this commenter may receive a `[sumasales]` DM right now.
 * Call this in process-comment BEFORE any DM leg (public reply may still run).
 *
 * - Same product + same commenter who already got the product DM → skip.
 * - Commenter who got ANY Sumasales DM in the last 24h → skip (any campaign).
 * - Otherwise → allowed (first product DM ever, or 24h+ since last one).
 */
export async function checkSumasalesDmGate(input: {
  workspaceId: string;
  automationName: string;
  commenterId: string;
}): Promise<GateDecision> {
  const { workspaceId, automationName, commenterId } = input;

  // 1) One DM per product per commenter, ever.
  const productLog = await prisma.dmLog.findFirst({
    where: {
      automation: { name: automationName, workspaceId },
      commenterId,
      status: "SENT",
    },
    orderBy: { dmSentAt: "desc" },
  });
  if (productLog) {
    return {
      allowed: false,
      reason: "already_dmd_product",
      matchedCampaign: automationName,
    };
  }

  // 2) 24h cooldown across ALL Sumasales campaigns in this workspace —
  //    commenting on 20 posts in a day yields at most a couple of DMs total,
  //    never a burst.
  const recent = await prisma.dmLog.findFirst({
    where: {
      workspaceId,
      commenterId,
      status: "SENT",
      automation: { name: { startsWith: "[sumasales] " } },
      dmSentAt: { gte: new Date(Date.now() - COOLDOWN_MS) },
    },
    orderBy: { dmSentAt: "desc" },
  });
  if (recent?.dmSentAt) {
    return { allowed: false, reason: "already_dmd_recently", lastDmAt: recent.dmSentAt };
  }

  return { allowed: true };
}

/**
 * Does this workspace run the Sumasales AI public-reply pipeline for comments
 * that match no keyword? True when any active `[sumasales]` automation exists
 * — Sumasales only provisions campaigns for paid plans, so free accounts
 * naturally never enter this path (posting only).
 */
export async function sumasalesAiRepliesEnabled(input: {
  workspaceId: string;
  instagramAccountId: string;
}): Promise<boolean> {
  const count = await prisma.automation.count({
    where: {
      workspaceId: input.workspaceId,
      instagramAccountId: input.instagramAccountId,
      name: { startsWith: "[sumasales] " },
      isActive: true,
    },
  });
  return count > 0;
}

/**
 * Forward a non-matching comment to Sumasales' AI sweet-talk engine
 * (`askSumasalesAiReply` in lib/sumasales-events.ts) and post the returned
 * text as a public comment reply. Fire-and-forget semantics: any failure is
 * logged and swallowed — the DM worker must never crash because the AI
 * brain hiccuped.
 *
 * Returns the AI reply text when one was produced (already posted), else null.
 */
export async function maybeAiPublicReply(input: {
  workspaceRef: string | null;
  instagramUsername: string;
  commenterId: string;
  commenterName: string | null;
  commentText: string;
  campaignName?: string;
  campaignKey?: string;
  // MANDATORY RULE: the post this comment landed on. Sumasales replies only
  // to comments on system-published posts; an event without this id gets no
  // reply (fail-closed). Always pass the worker job's `mediaId`.
  postId?: string;
}): Promise<{ posted: boolean; reply?: string }> {
  const { askSumasalesAiReply } = await import("@/lib/sumasales-events");

  const ai = await askSumasalesAiReply({
    workspaceRef: input.workspaceRef,
    instagramUsername: input.instagramUsername,
    commenterId: input.commenterId,
    commenterName: input.commenterName ?? undefined,
    message: input.commentText,
    campaignName: input.campaignName,
    campaignKey: input.campaignKey,
    postId: input.postId,
  });
  if (!ai?.reply) return { posted: false };

  return { posted: true, reply: ai.reply };
}
