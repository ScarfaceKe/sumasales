import { v } from "convex/values";
import { internalMutation, internalAction, internalQuery, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id, Doc } from "./_generated/dataModel";
import { getAuthUserId } from "@convex-dev/auth/server";

/**
 * CUSTOMER ESCALATIONS — the safety valve of the honesty system.
 *
 * THE OWNER'S RULE: the book is the constitution. What the book (and the
 * verified knowledge) does not answer, the bot does NOT guess — it says "let
 * me confirm" AND the question is flagged to the distributor with the
 * customer's name/number so a human closes the loop the same day.
 *
 * The flow, end to end:
 *   1. A reply lane (IG/TikTok) detects an unanswerable dose/safety/price
 *      question → recordEscalationAndNotify (below) stores the person.
 *   2. NO instant WhatsApp (owner's rule: "it's not an instant WhatsApp
 *      alert"). The flagged person rides the SAME 3-hour lead digest every
 *      other report rides (leads.digestPage): ONE merged message per window
 *      inside 06:00–21:00 Nairobi — basic plans still get exactly their
 *      three windows a day, and overnight questions land in the 06:00
 *      morning digest. The escalation is stamped "notified" once shipped.
 *   3. Every Monday 08:00 UTC the cron sends each distributor a FULL report
 *      of their week's escalations; the same list lives on the dashboard.
 *   4. The distributor marks each person: bought / follow up / closed.
 *      "Follow up" arms the existing follow-up ladder for that person.
 *
 * Deliberately NOT here: auto-adding escalators to the follow-up system. The
 * distributor already received the lead directly — following up AND chasing
 * would be double-touching, so only an explicit tick arms the ladder.
 */

// ─── Detection (pure, unit-testable) ─────────────────────────────────────────

export type EscalationNeed = { escalate: boolean; reason: string };

const PRICE_ASK =
  /\b(how much|price|cost|costs|bei\s?(ngapi|gani)?|shilingi|ksh\b|kes\b|discount|offer|kwa pesa-ngapi)\b/i;
const DOSE_ASK =
  /\b(dosage|dose|doses|how many|how often|how do i take|how to take|when do i take|mg\b|ml\b|kiasi|ngapi|matabu|dozi)\b/i;
const SAFETY_ASK =
  /\b(pregnan|mimba|breastfeed|nursing|child|kids|kid\b|mtoto|watoto|baby|allerg|safe for|side effect|effects)\b/i;
const DEFERRED_REPLY =
  /\b(let me confirm|i will confirm|i'?ll confirm|i will find out|confirm with|get back to you|nitaconfirm)\b/i;

/** A real price is anything except the catalogue's placeholder lines. */
const HAS_REAL_PRICE = /Price:\s*(?!\s*$)(?!ask distributor|not on file|contact for pricing)\S/i;
const NOT_VERIFIED = "Dosage: NOT VERIFIED";

/**
 * Decide whether this exchange must be escalated to the distributor.
 * `productContext` is the rendered knowledge block the reply was grounded in —
 * its sentinel lines tell us honestly whether the product's dose or price is
 * on file, without re-querying anything.
 */
export function detectEscalationNeed(opts: {
  customerMessage: string;
  reply: string;
  productContext: string;
}): EscalationNeed {
  const msg = opts.customerMessage ?? "";
  const ctx = opts.productContext ?? "";
  const reply = opts.reply ?? "";

  if (PRICE_ASK.test(msg) && !HAS_REAL_PRICE.test(ctx)) {
    // Either the context shows a placeholder ("Price: ask distributor") or
    // shows no price line at all — both mean the honest answer is "confirm".
    return { escalate: true, reason: "price_not_on_file" };
  }
  if ((DOSE_ASK.test(msg) || SAFETY_ASK.test(msg)) && ctx.includes(NOT_VERIFIED)) {
    return { escalate: true, reason: "unverified_dosage_or_safety" };
  }
  // Catch-all for lanes whose context block has no sentinel lines: the bot
  // itself deferred — combined with a concrete product question, that is
  // exactly the case the owner wants flagged rather than lost.
  if (DEFERRED_REPLY.test(reply) && (DOSE_ASK.test(msg) || SAFETY_ASK.test(msg) || PRICE_ASK.test(msg))) {
    return { escalate: true, reason: "bot_deferred" };
  }
  return { escalate: false, reason: "" };
}

// ─── Recording ───────────────────────────────────────────────────────────────

/**
 * Store (or merge into a still-open escalation for the same person+product).
 * DELIBERATELY SILENT — no instant WhatsApp. The distributor hears about it
 * in the next 3-hour digest window (leads.digestPage ships open escalations
 * as their own section), and again in the Monday full report.
 */
export const recordEscalationAndNotify = internalMutation({
  args: {
    userId: v.id("users"),
    platform: v.union(
      v.literal("instagram"),
      v.literal("tiktok"),
      v.literal("facebook"),
      v.literal("messenger"),
      v.literal("whatsapp"),
      v.literal("store"),
      v.literal("engine"),
    ),
    customerName: v.optional(v.string()),
    customerPhone: v.optional(v.string()),
    platformHandle: v.optional(v.string()),
    commenterId: v.optional(v.string()),
    productName: v.optional(v.string()),
    question: v.string(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const existing = await ctx.db
      .query("customerEscalations")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const dup = existing.find(
      (e) =>
        e.createdAt > dayAgo &&
        (e.status === "open" || e.status === "notified") &&
        ((e.commenterId ?? "") || (e.platformHandle ?? "")) ===
          ((args.commenterId ?? "") || (args.platformHandle ?? "")) &&
        (e.productName ?? "") === (args.productName ?? ""),
    );
    let id: Id<"customerEscalations">;
    if (dup) {
      await ctx.db.patch(dup._id, {
        // Keep the LATEST question wording — it is the one the distributor
        // will answer.
        question: args.question,
        customerPhone: args.customerPhone ?? dup.customerPhone,
        customerName: args.customerName ?? dup.customerName,
        reason: args.reason ?? dup.reason,
      });
      id = dup._id;
    } else {
      id = (await ctx.db.insert("customerEscalations", {
        userId: args.userId,
        platform: args.platform,
        customerName: args.customerName,
        customerPhone: args.customerPhone,
        platformHandle: args.platformHandle,
        commenterId: args.commenterId,
        productName: args.productName ?? "",
        question: args.question,
        status: "open",
        reason: args.reason,
        createdAt: Date.now(),
      }));
    }
    return { ok: true as const, escalationId: id };
  },
});

/**
 * Is a human question from this person still open?
 *
 * The reply lanes use this as a THREAD PAUSE (P0-2): while an escalation is
 * open the distributor owns the conversation, so the bot must not fire its
 * follow-up ladder underneath them and race a human answer.
 */
export const hasOpenEscalation = internalQuery({
  args: { userId: v.id("users"), commenterId: v.string() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("customerEscalations")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    return (
      rows.find(
        (e) =>
          (e.status === "open" || e.status === "notified") &&
          ((e.commenterId ?? "") === args.commenterId ||
            (e.platformHandle ?? "") === args.commenterId),
      ) ?? null
    );
  },
});

// ─── WhatsApp delivery ───────────────────────────────────────────────────────
// NO instant alert. Open escalations ship inside the distributor's 3-hour
// lead digest (leads.digestPage) and in the Monday full report below. The
// helpers here only serve the report builder.

const ALERT_FOOTER = "\n\n_BRIGHTER LIFE, BETTER FUTURE_";

export const _getUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => await ctx.db.get(args.userId),
});

/**
 * Stamp escalations the digest just shipped so a person is reported once
 * per question, not in every window. Called by leads.commitDigestShip —
 * which runs ONLY after digestDispatch confirms the bridge accepted the
 * message, so a failed send re-opens the question for the next window.
 */
export const _markNotified = internalMutation({
  args: { ids: v.array(v.id("customerEscalations")) },
  handler: async (ctx, args) => {
    for (const id of args.ids) {
      await ctx.db.patch(id, { status: "notified", notifiedAt: Date.now() });
    }
    return { ok: true as const, count: args.ids.length };
  },
});

// ─── Monday full report ──────────────────────────────────────────────────────

/**
 * Every Monday 08:00 UTC (11:00 Nairobi): one FULL WhatsApp report per
 * distributor covering their last 7 days of escalations — every person, what
 * they asked, and what is still open.
 *
 * ONE MONDAY MESSAGE (owner's rule, 21 Oct: "the Monday report should come as
 * only one message not two or three"). The distributor's Monday report is the
 * weekly report that goes out at 08:00 Nairobi, and it now carries this same
 * week's questions in its own section. So this cron is a FALLBACK, not a
 * second send: it only fires for a distributor who has no weekly report for
 * this week (no active products, or the weekly page never reached them).
 * Between the two, the shared `monday` idempotency slot guarantees one
 * WhatsApp per number per week no matter which path gets there first.
 */
export const cronMondayReport = internalMutation({
  args: {},
  handler: async (ctx) => {
    // FULL report: every escalation created this week — open, notified, AND
    // the ones the distributor already resolved — so "how we are going" is
    // the complete picture, not just the outstanding pile.
    //
    // ELASTIC: the by_status index orders rows by creation time, so walking
    // it NEWEST-FIRST and stopping at the first row older than the window
    // costs O(rows in this week) — NOT O(entire table). A table with years
    // of escalations reads the same as a table with one week's worth.
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const statuses = ["open", "notified", "bought", "follow_up", "closed"] as const;
    const distributors = new Set<Id<"users">>();
    for (const status of statuses) {
      const rows = await ctx.db
        .query("customerEscalations")
        .withIndex("by_status", (q) => q.eq("status", status))
        .order("desc")
        .collect();
      for (const row of rows) {
        if (row.createdAt < weekAgo) break; // everything older is behind us
        distributors.add(row.userId);
      }
    }
    // EVERY distributor is scheduled; the guard is the shared `monday`
    // idempotency slot in the bridge, not a guess made here. If this week's
    // weekly report already reached the distributor's phone, the bridge
    // answers this send as a duplicate and NOTHING extra is delivered. If the
    // weekly report never landed, this becomes the one Monday message instead
    // of leaving the distributor with none.
    for (const userId of distributors) {
      await ctx.scheduler.runAfter(0, internal.escalations._sendMondayReport, { userId });
    }
    return { distributors: distributors.size };
  },
});

export const _listWeek = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const rows = await ctx.db
      .query("customerEscalations")
      .withIndex("by_user_created", (q) => q.eq("userId", args.userId).gte("createdAt", weekAgo))
      .collect();
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  },
});

export const _sendMondayReport = internalAction({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<{ ok: boolean; via?: "baileys" | "none"; error?: string; reason?: string }> => {
    const rows: Doc<"customerEscalations">[] = await ctx.runQuery(
      internal.escalations._listWeek,
      { userId: args.userId },
    );
    if (rows.length === 0) return { ok: false, reason: "nothing_to_report" };
    const user: Doc<"users"> | null = await ctx.runQuery(
      internal.escalations._getUser,
      { userId: args.userId },
    );
    if (!user?.whatsappNumber) return { ok: false, reason: "no_distributor_whatsapp" };

    const openRows = rows.filter((r) => r.status === "open" || r.status === "notified");
    const doneRows = rows.filter((r) => r.status !== "open" && r.status !== "notified");
    const line = (r: Doc<"customerEscalations">) =>
      `• ${[r.customerName, r.platformHandle ? `@${r.platformHandle}` : "", r.customerPhone].filter(Boolean).join(" · ") || "unknown"} — ${r.productName || "general"}: "${r.question}" [${r.status}]`;

    const body =
      `📋 *Monday Report — questions I could not answer (last 7 days)*\n\n` +
      `Still open (${openRows.length}):\n${openRows.map(line).join("\n") || "— none —"}\n\n` +
      (doneRows.length ? `Already handled (${doneRows.length}):\n${doneRows.map(line).join("\n")}\n\n` : "") +
      `Open each person on your dashboard → Health Guide escalations: tick "Bought" or "Follow up".` +
      ALERT_FOOTER;

    return (await ctx.runAction(internal.waRouter.sendWhatsApp, {
      to: user.whatsappNumber,
      body,
      isDigest: true, // report — allowed outside the 06:00–21:00 gate
      // SAME Monday slot as the weekly report: if this distributor's Monday
      // message already went out this week, this one is refused by the bridge
      // instead of arriving as a second report.
      kind: "monday_report",
    })) as { ok: boolean; via: "baileys" | "none"; error?: string; duplicate?: boolean };
  },
});

// ─── Dashboard surface ───────────────────────────────────────────────────────

/** The signed-in distributor's escalations, newest first. */
export const listMine = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    // ELASTIC: the by_user_created index already returns newest-first — the
    // panel needs only the newest 200, so the read is O(200) even if the
    // distributor accumulates tens of thousands of escalations over years.
    const rows = await ctx.db
      .query("customerEscalations")
      .withIndex("by_user_created", (q) => q.eq("userId", userId))
      .order("desc")
      .take(200);
    return rows;
  },
});

/** Distributor's verdict on one escalation. */
export const resolveEscalation = mutation({
  args: {
    id: v.id("customerEscalations"),
    outcome: v.union(v.literal("bought"), v.literal("follow_up"), v.literal("closed")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in required.");
    const row = await ctx.db.get(args.id);
    if (!row || row.userId !== userId) throw new Error("Not found.");

    if (args.outcome === "follow_up") {
      // Arm the existing ladder for this person. The thread lookup is keyed
      // exactly like the lanes: (userId, commenterId) — we stored the platform
      // handle as the commenter id at escalation time.
      const threadKey = row.commenterId ?? row.platformHandle;
      if (threadKey) {
        await ctx.scheduler.runAfter(0, internal.followUps.scheduleForCommenter, {
          userId,
          commenterId: threadKey,
          commenterName: row.customerName ?? threadKey,
        });
      }
    }

    await ctx.db.patch(args.id, {
      status: args.outcome,
      resolvedAt: Date.now(),
    });
    return { ok: true as const };
  },
});

// ─── The shared lane hook (P0-2, now contract-tested) ────────────────────

/**
 * ONE implementation every reply lane calls: run `detectEscalationNeed`
 * against the REAL product-context block (its sentinel lines say honestly
 * whether price/dose/safety is on file) and record a hit on the distributor's
 * escalation list — which rides the 3-hour digest and the Monday report,
 * never an instant WhatsApp ping.
 *
 * WHY IT IS SHARED: the native Facebook lane shipped WITHOUT either detector
 * (P0-2) because each lane re-implemented the hook and one of them forgot.
 * The contract test (`replyLaneContracts.test.ts`) now pins that every lane
 * which answers an inbound customer message reaches this hook — or calls the
 * detector directly — so a new lane cannot ship without it.
 *
 * Never throws: escalation bookkeeping must not be able to kill a reply.
 * Returns true when a human now owns this conversation.
 */
export async function maybeEscalateReply(opts: {
  ctx: any;
  userId: Id<"users">;
  platform:
    | "instagram"
    | "facebook"
    | "tiktok"
    | "messenger"
    | "whatsapp"
    | "store"
    | "engine";
  customerMessage: string;
  reply: string;
  productName?: string | null;
  commenterId?: string | null;
  commenterName?: string | null;
}): Promise<boolean> {
  try {
    const productContext: string = await opts.ctx.runQuery(
      internal.igEngagement._getProductContext,
      { userId: opts.userId, productName: opts.productName ?? undefined },
    );
    const need = detectEscalationNeed({
      customerMessage: opts.customerMessage,
      reply: opts.reply,
      productContext: productContext ?? "",
    });
    if (!need.escalate) return false;
    await opts.ctx.runMutation(internal.escalations.recordEscalationAndNotify, {
      userId: opts.userId,
      platform: opts.platform,
      customerName: opts.commenterName || undefined,
      platformHandle: opts.commenterId || undefined,
      commenterId: opts.commenterId || undefined,
      productName: opts.productName ?? undefined,
      question: opts.customerMessage,
      reason: need.reason,
    });
    return true;
  } catch {
    // The reply lane must never die on escalation bookkeeping.
    return false;
  }
}
