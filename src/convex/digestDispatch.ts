/**
 * DIGEST DISPATCH — SEND FIRST, COMMIT SECOND.
 *
 * Owner's rule: every lead must actually reach the DISTRIBUTOR's WhatsApp.
 * The digest cron used to write LEAD RADAR memory (notifiedProducts +
 * escalation _markNotified) the moment it SCHEDULED the send. If the bridge
 * was down the router returned ok:false — but the radar had already marked
 * the lead delivered, and LEAD RADAR never re-ships a notified lead, so the
 * lead vanished silently: no message, no retry, no trace.
 *
 * This action closes that hole. It is scheduled by miniAi.sendForAgent when
 * the caller passes `confirmedDelivery` (the digest path does; fire-and-forget
 * messages do not):
 *
 *   1. Re-assert the tier guard at dispatch time (defense in depth — a plan
 *      that changed between schedule and dispatch still cannot push a digest
 *      to the wrong tier).
 *   2. Call the WhatsApp router and WAIT for the bridge's real verdict.
 *   3. Only if ok — commit the caller's radar payload through
 *      leads.commitDigestShip. A failed send commits NOTHING: leads stay
 *      un-shipped, escalations stay open, and the next window rebuilds the
 *      same batch and retries. An outage can delay a lead, never lose it.
 *
 * The audit trail records BOTH outcomes: the send attempt (logAgentAction in
 * sendForAgent) and a durable "digest_failed" row here, so a silently failing
 * bridge is visible in the agent log instead of hiding behind a green cron.
 */
import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";

/**
 * REAL-TIME RETRY (owner's rule: "the 3-hour message must happen in real
 * time, and the good morning and goodnight are compulsory"). A window fires
 * exactly once — a bridge outage at 06:10 would otherwise lose that day's
 * good morning forever, because the leads simply ride the NEXT window while
 * the morning is gone. A failed send is retried on a short, bounded schedule
 * instead: nothing is committed until a send truly succeeds, so a retry can
 * never double-mark a lead. The retry horizon keeps a long outage from
 * landing a good morning in the middle of the next night.
 */
export const RETRY_DELAY_MS = 10 * 60 * 1000; // 10 minutes
const MAX_ATTEMPTS = 3;
const RETRY_HORIZON_MS = 90 * 60 * 1000; // never retry past 90 minutes

export const deliverConfirmed = internalAction({
  args: {
    userId: v.id("users"),
    kind: v.string(),
    audience: v.union(v.literal("free"), v.literal("basic"), v.literal("premium")),
    to: v.string(),
    body: v.string(),
    isDigest: v.optional(v.boolean()),
    /**
     * The window's idempotency key, fixed when the digest was BUILT. Every
     * retry below reuses it, so the bridge delivers this good morning once no
     * matter how many attempts the ladder makes (owner's rule: one message).
     */
    idempotencyKey: v.optional(v.string()),
    // Exactly what may be committed AFTER a confirmed send — built by the
    // caller (digestPage) from the batch it just rendered.
    leadUpdates: v.array(
      v.object({
        leadId: v.id("leads"),
        notifiedProducts: v.array(v.string()),
      }),
    ),
    escalationIds: v.array(v.id("customerEscalations")),
    /** 1 on the scheduled send; bumped by each retry. */
    attempt: v.optional(v.number()),
    /** First dispatch time — anchors the retry horizon. */
    firstAttemptAt: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    ok: boolean;
    via?: "baileys" | "none";
    error?: string;
    committed?: { ok: boolean; leads: number; escalations: number; skipped?: number };
    duplicate?: boolean;
    attempt?: number;
    retryScheduled?: boolean;
  }> => {
    const attempt = args.attempt ?? 1;
    const firstAttemptAt = args.firstAttemptAt ?? Date.now();
    // ─── TIER RE-ASSERTION (defense in depth). sendForAgent asserted before
    // scheduling; re-assert here so the guard also covers the dispatch time.
    const { tier } = await ctx.runMutation(internal.miniAi.assertTierInternal, {
      userId: args.userId,
      audience: args.audience,
    });

    // ─── SEND FIRST. Wait for the bridge's verdict — ok:false means refused,
    // unreachable or deferred, and NONE of those may commit memory.
    const res: {
      ok: boolean;
      via: "baileys" | "none";
      error?: string;
      duplicate?: boolean;
    } = await ctx.runAction(internal.waRouter.sendWhatsApp, {
      to: args.to,
      body: args.body,
      isDigest: args.isDigest,
      kind: args.kind,
      idempotencyKey: args.idempotencyKey,
    });

    if (!res?.ok) {
      // Durable failure record: sendForAgent already logged the attempt —
      // this row shows the message never reached the bridge. The payload
      // stays UNCOMMITTED so the next window re-ships it.
      await ctx.runMutation(internal.miniAi.logAgentAction, {
        userId: args.userId,
        kind: "digest_failed",
        audience: args.audience,
        tierAtSend: tier,
      });
      // COMPULSORY DELIVERY: retry the SAME message on a short schedule
      // instead of losing the window (a good morning only comes once a day).
      const withinHorizon = Date.now() - firstAttemptAt < RETRY_HORIZON_MS;
      const retryScheduled = attempt < MAX_ATTEMPTS && withinHorizon;
      if (retryScheduled) {
        // The retry itself is audited, so a bridge outage is visible as a
        // chain of attempts in the agent log rather than a silent loss.
        await ctx.runMutation(internal.miniAi.logAgentAction, {
          userId: args.userId,
          kind: "digest_retry_scheduled",
          audience: args.audience,
          tierAtSend: tier,
        });
        await ctx.scheduler.runAfter(RETRY_DELAY_MS, internal.digestDispatch.deliverConfirmed, {
          ...args,
          attempt: attempt + 1,
          firstAttemptAt,
        });
      }
      return {
        ok: false as const,
        error: res?.error ?? "router returned no verdict",
        attempt,
        retryScheduled,
      };
    }

    // ─── COMMIT ONLY NOW: the distributor's WhatsApp actually has the batch.
    // userId rides along so the commit can verify OWNERSHIP of every row it
    // is about to write (per-user isolation — never commit across users).
    // A `duplicate` verdict means the bridge already delivered this exact
    // window's message on an earlier attempt whose HTTP answer was lost. The
    // message IS on the distributor's phone, so the radar payload is committed
    // exactly as on a first-time success — and nothing is sent again.
    const committed = await ctx.runMutation(internal.leads.commitDigestShip, {
      userId: args.userId,
      leadUpdates: args.leadUpdates,
      escalationIds: args.escalationIds,
    });
    return {
      ok: true as const,
      via: res.via,
      duplicate: res.duplicate === true,
      committed,
      attempt,
      retryScheduled: false,
    };
  },
});
