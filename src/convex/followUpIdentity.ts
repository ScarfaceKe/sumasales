/**
 * ONE PERSON, ONE CAP (P1-10) + WHAT CONVERTED (P1-11).
 *
 * Follow-up budgets used to be keyed by PLATFORM id: a Messenger PSID on the
 * Facebook lane, a commenter id on the Instagram lane. The same human behind
 * both is therefore two strangers, and got two full ladders — three DMs from
 * Facebook while three more arrived on Instagram, from the same company, in
 * the same week.
 *
 * The fix is the phone number. It is the one identifier a Kenyan customer
 * hands over on both platforms, so the instant it is known the person stops
 * being a commenter and becomes a ledger row: every send ever made to that
 * number is counted against ONE lifetime cap, no matter which lane sent it.
 *
 * The same module owns the P1-11 event writes (a send, a Case A conversion),
 * because they are the two events that must agree on product + step to teach
 * the ladder anything.
 */

import { v } from "convex/values";
import { internalQuery, internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { orderLadder } from "./followUpCopy";

/**
 * LIFETIME CAP per person across ALL lanes. The owner's standing rule is
 * "max 3 follow-ups per customer, ever" — the cap now means what it says:
 * three, total, not three-per-platform.
 */
export const GLOBAL_LIFETIME_FOLLOW_UP_CAP = 3;

/**
 * Normalise any Kenyan number to the canonical 2547XXXXXXXX / 2541XXXXXXXX
 * form so "0712345678", "+254 712 345678" and "254712345678" are ONE person.
 * Returns null for anything that is not a Kenyan mobile number.
 */
export function normalizeKenyanPhone(raw: string | null | undefined): string | null {
  const digits = (raw ?? "").replace(/[^\d]/g, "");
  if (!digits) return null;
  let core = digits;
  if (core.startsWith("254")) {
    // already canonical
  } else if (core.startsWith("0")) {
    core = `254${core.slice(1)}`;
  } else if (core.startsWith("7") || core.startsWith("1")) {
    core = `254${core}`;
  } else {
    return null;
  }
  // 254 + 9 digits, and the first subscriber digit must be 7 or 1 (safaricom
  // mobile / airtel mobile) — a landline or a typo is never a person.
  if (core.length !== 12) return null;
  if (!/^254[71]/.test(core)) return null;
  return core;
}

/** How many follow-ups this person may still receive, across every lane. */
export function remainingBudget(sentCount: number): number {
  return Math.max(0, GLOBAL_LIFETIME_FOLLOW_UP_CAP - sentCount);
}

// ─── Read helpers (used at schedule time and at send time) ──────────────────

export const _getByPhone = internalQuery({
  args: { userId: v.id("users"), phone: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("followUpLedger")
      .withIndex("by_user_phone", (q) => q.eq("userId", args.userId).eq("phone", args.phone))
      .first();
  },
});

/**
 * The budget for a person whose platform id we know but whose number may not
 * be linked yet. Looks the number up through any ledger row already carrying
 * this commenter id — that is how the two lanes converge on one human.
 */
export const _budgetForCommenter = internalQuery({
  args: { userId: v.id("users"), commenterId: v.string(), phone: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const phone = normalizeKenyanPhone(args.phone);
    if (phone) {
      const row = await ctx.db
        .query("followUpLedger")
        .withIndex("by_user_phone", (q) => q.eq("userId", args.userId).eq("phone", phone))
        .first();
      if (row) return { phone, sentCount: row.sentCount, remaining: remainingBudget(row.sentCount) };
    }
    // No number (or no row yet): walk this person's known rows by their own
    // platform id. Unkeyed people keep the per-lane ladder — there is simply
    // no honest way to tell two anonymous commenters apart.
    const rows = await ctx.db
      .query("followUpLedger")
      .withIndex("by_user_phone", (q) => q.eq("userId", args.userId))
      .collect();
    const hit = rows.find((r) => r.commenterIds.includes(args.commenterId));
    if (!hit) return null;
    return {
      phone: hit.phone,
      sentCount: hit.sentCount,
      remaining: remainingBudget(hit.sentCount),
    };
  },
});

// ─── Write helpers (plain functions, callable from any mutation) ────────────

type Ctx = MutationCtx;

/**
 * Attach a newly-known phone number to the person's ledger. Idempotent:
 * re-linking the same number or the same platform id changes nothing, and a
 * number already used by ANOTHER commenter id (a shared family phone, or the
 * same person on two platforms) simply grows that row's id list.
 */
export async function linkPhoneToPerson(
  ctx: Ctx,
  args: {
    userId: Id<"users">;
    phone: string | null;
    commenterId?: string | null;
  },
): Promise<void> {
  const phone = normalizeKenyanPhone(args.phone);
  if (!phone) return;
  const now = Date.now();
  const row = await ctx.db
    .query("followUpLedger")
    .withIndex("by_user_phone", (q) => q.eq("userId", args.userId).eq("phone", phone))
    .first();
  const cid = args.commenterId ?? null;
  if (!row) {
    await ctx.db.insert("followUpLedger", {
      userId: args.userId,
      phone,
      commenterIds: cid ? [cid] : [],
      sentCount: 0,
      updatedAt: now,
    });
    return;
  }
  if (cid && !row.commenterIds.includes(cid)) {
    await ctx.db.patch(row._id, { commenterIds: [...row.commenterIds, cid], updatedAt: now });
  }
}

/**
 * Count one follow-up that actually left the building, against the PERSON
 * (by phone when known), not against the lane. Returns the new sent count so
 * the caller can stop early once the lifetime cap is reached.
 */
export async function noteFollowUpSent(
  ctx: Ctx,
  args: {
    userId: Id<"users">;
    phone?: string | null;
    commenterId?: string | null;
  },
): Promise<number | null> {
  const phone = normalizeKenyanPhone(args.phone);
  if (!phone) return null;
  const now = Date.now();
  const row = await ctx.db
    .query("followUpLedger")
    .withIndex("by_user_phone", (q) => q.eq("userId", args.userId).eq("phone", phone))
    .first();
  if (!row) {
    await ctx.db.insert("followUpLedger", {
      userId: args.userId,
      phone,
      commenterIds: args.commenterId ? [args.commenterId] : [],
      sentCount: 1,
      firstSentAt: now,
      lastSentAt: now,
      updatedAt: now,
    });
    return 1;
  }
  const sentCount = row.sentCount + 1;
  await ctx.db.patch(row._id, {
    sentCount,
    lastSentAt: now,
    updatedAt: now,
    ...(args.commenterId && !row.commenterIds.includes(args.commenterId)
      ? { commenterIds: [...row.commenterIds, args.commenterId] }
      : {}),
  });
  return sentCount;
}

// ─── P1-11 — record what happened so the ladder can learn ───────────────────

/** One "this rung fired" event, tagged with the product it was about. */
export async function noteFollowUpOutcome(
  ctx: Ctx,
  args: {
    userId: Id<"users">;
    productName: string | null | undefined;
    step: number;
    lane: "ig" | "fb";
    outcome: "sent" | "converted";
  },
): Promise<void> {
  const productName = (args.productName ?? "").trim() || "General";
  await ctx.db.insert("followUpOutcomes", {
    userId: args.userId,
    productName,
    step: args.step,
    lane: args.lane,
    outcome: args.outcome,
    at: Date.now(),
  });
}

// ─── Convex wrappers for the actions above ─────────────────────────────────

/** One send, counted against the PERSON. Called by both `_sendOne` lanes. */
export const recordSent = internalMutation({
  args: {
    userId: v.id("users"),
    phone: v.optional(v.string()),
    commenterId: v.optional(v.string()),
    productName: v.optional(v.string()),
    step: v.number(),
    lane: v.union(v.literal("ig"), v.literal("fb")),
  },
  handler: async (ctx, args) => {
    const sentCount = await noteFollowUpSent(ctx, {
      userId: args.userId,
      phone: args.phone,
      commenterId: args.commenterId,
    });
    await noteFollowUpOutcome(ctx, {
      userId: args.userId,
      productName: args.productName,
      step: args.step,
      lane: args.lane,
      outcome: "sent",
    });
    return {
      ok: true as const,
      sentCount,
      remaining: sentCount === null ? null : remainingBudget(sentCount),
    };
  },
});

/**
 * The learned ladder order for this product: which rung's angle has actually
 * converted the most people, so it fires at day+1. Falls back to the default
 * 1/2/3 until there is volume to say otherwise (`orderLadder`'s smoothing).
 */
export const ladderOrder = internalQuery({
  args: { userId: v.id("users"), productName: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const product = (args.productName ?? "").trim() || "General";
    const rows = await ctx.db
      .query("followUpOutcomes")
      .withIndex("by_user_product", (q) => q.eq("userId", args.userId).eq("productName", product))
      .collect();
    const stats: Record<number, { sent: number; converted: number }> = {};
    for (const row of rows) {
      const s = stats[row.step] ?? { sent: 0, converted: 0 };
      if (row.outcome === "sent") s.sent += 1;
      else s.converted += 1;
      stats[row.step] = s;
    }
    const order = orderLadder(stats);
    return { order, stats };
  },
});

/** The catalogue price for the product this ladder is about (P1-9 anchor). */
export const productPrice = internalQuery({
  args: { productName: v.string() },
  handler: async (ctx, args) => {
    const name = args.productName.trim().toLowerCase();
    if (!name) return null;
    // Bounded: the catalogue is a global product list, not per-distributor.
    const rows = await ctx.db.query("products").take(1000);
    const hit = rows.find((p) => (p.name ?? "").trim().toLowerCase() === name);
    return hit?.price ?? null;
  },
});

/**
 * A thread just became Case A (phone shared / deal closed). Find the rung
 * that was in flight and credit IT with the conversion — that is the whole
 * P1-11 signal: "step 2 of this product is what closed them".
 *
 * Called from the two central Case-A flips (`igEngagement._updateThread` and
 * `zernioAccounts._updateThreadByCommenter`), so no lane can convert without
 * leaving a trace. Failures are swallowed: learning must never break a sale.
 */
export async function noteCaseAConversion(
  ctx: Ctx,
  args: {
    userId: Id<"users">;
    threadId?: Id<"igInterestThreads"> | null;
    commenterId?: string | null;
    productName?: string | null;
  },
): Promise<void> {
  try {
    let productName = args.productName ?? null;
    let step = 0;
    let lane: "ig" | "fb" = "ig";

    if (args.threadId) {
      // The IG lane's own rungs — the newest SENT row is what was in flight.
      const igRun = await ctx.db
        .query("followUps")
        .withIndex("by_thread", (q) => q.eq("threadId", args.threadId!))
        .collect();
      const sentIg = igRun.filter((f) => f.status === "sent").sort((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0));
      if (sentIg.length > 0) {
        step = sentIg[0].step;
        lane = "ig";
      }
      if (!productName) {
        const thread = await ctx.db.get(args.threadId);
        productName = thread?.productName ?? null;
      }
    }

    // The FB lane's rungs are keyed by commenter, not thread.
    if (args.commenterId) {
      const fbRun = await ctx.db
        .query("fbFollowUps")
        .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId!))
        .collect();
      const sentFb = fbRun.filter((f) => f.status === "sent").sort((a, b) => (b.sentAt ?? 0) - (a.sentAt ?? 0));
      if (sentFb.length > 0 && sentFb[0].step > step) {
        step = sentFb[0].step;
        lane = "fb";
        if (!productName) productName = sentFb[0].productName ?? null;
      }
    }

    // Nothing was ever sent to this person → the ladder gets no credit and
    // no blame for a conversion it did not cause.
    if (step === 0) return;
    await noteFollowUpOutcome(ctx, {
      userId: args.userId,
      productName,
      step,
      lane,
      outcome: "converted",
    });
  } catch {
    // never break the conversion path on a bookkeeping error
  }
}
