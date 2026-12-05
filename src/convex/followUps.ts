import { v } from "convex/values";
import { internalQuery, internalMutation, internalAction, mutation } from "./_generated/server";
import { internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as sms.ts / messengerBot.ts / storeAI.ts / igEngagement.ts.
const internal = _internal as any;
import { getAuthUserId } from "@convex-dev/auth/server";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { isRepelled, REPELLED_TERMINAL_DELAY_HOURS } from "./commentConversation";
import { clampToEatSendWindow, isWithinEatSendWindow, buildStepBrief, angleIndexForSlot } from "./followUpCopy";
import {
  normalizeKenyanPhone,
  remainingBudget,
  linkPhoneToPerson,
} from "./followUpIdentity";

/**
 * AI FOLLOW-UP ENGINE — the patient salesperson who knows WHO to follow up.
 *
 * A keyword/intent DM is fired, but the customer goes quiet. Real sellers
 * don't chase everyone — they check back on the warm ones. Every quiet
 * commenter is sorted into Case A (closed) / Case B (cold) / Case C
 * (in-between) BEFORE anything is scheduled — see FOLLOW_UP_MIN_SCORE — and
 * the sequence is cancelled instantly the moment the thread converts
 * (phone shared) or the customer replies (the live conversation takes over).
 *
 * Every follow-up message is generated from the thread's actual state:
 * stage (price asked vs. side-effect doubt), interest score, product, and
 * the AI's measured interest. Never spammy: max 3 per customer, ever, with
 * real gaps — and each one gives honest value instead of "just checking in".
 */

const FOLLOW_UP_DELAYS_HOURS = [24, 72, 168]; // day+1, day+3, day+7

/**
 * THE LAST MESSAGE MATTERS (owner's rule). Before arming the ladder we read
 * the commenter's most recent inbound text: if it REPELS us ("leave me
 * alone", "sitaki uanipigie simu", "stop texting me"), the standard
 * day+1/+3/+7 cadence is replaced by ONE final, short, respectful follow-up
 * a full WEEK later — and if they repeat it after that week, they are lost
 * forever. Even a hot buyer gets this treatment when their last word was a
 * hard "no contact"; a human salesperson respects that, instantly.
 */
function isRepelledByLastMessage(thread: { messages?: Array<{ role: string; message: string }> }): boolean {
  const lastInbound = [...(thread.messages ?? [])].reverse().find((m) => m.role === "customer");
  return !!(lastInbound && isRepelled(lastInbound.message));
}

/**
 * WHO DESERVES A FOLLOW-UP — the AI sorts every quiet commenter first:
 *
 *   CASE A — CLOSED (converted): phone shared / deal done. The lead already
 *     went to the distributor in the 3-hour WhatsApp digest; they close it
 *     personally. A bot DM now would undercut the human close. → NEVER.
 *
 *   CASE B — COLD (interest < 40): idle curiosity, never really engaged.
 *     A DM here reads as spam and burns the distributor's reputation. → NEVER.
 *
 *   CASE C — everything else (40+, in-between or hot): asked price /
 *     benefits / usage, had real doubts, or was close to buying and went
 *     quiet. THIS is who follow-ups win back. → day+1 / +3 / +7 ladder.
 *
 * The sequence also dies instantly if the thread converts later (Case A) or
 * the customer replies (the live conversation takes over).
 */
export const FOLLOW_UP_MIN_SCORE = 40; // below this = Case B (cold) — never DM
const FOLLOW_UP_ANGLE = [
  "gentle value reminder — share one NEW benefit or usage tip about the product (not the same ones already discussed), keep it light, end with a soft question",
  "honest reassurance — address the likely hesitation (side effects / does-it-work / price) in one warm line, mention pay-on-delivery so risk feels zero, ask if they'd like it arranged",
  "polite last check-in — very short, friendly, one line: stock or offer may change, invite them to reach out anytime. No pressure.",
];

// ─── Scheduling (called after a keyword DM goes out) ───────────────────────

export const scheduleForCommenter = internalMutation({
  args: { userId: v.id("users"), commenterId: v.string(), commenterName: v.string() },
  handler: async (ctx, args) => {
    const thread = await ctx.db
      .query("igInterestThreads")
      .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
      .first();
    if (!thread) return { ok: false, reason: "no_thread" as const };
    // CASE A — closed: the distributor is closing personally; never bot-DM.
    if (thread.status === "converted") return { ok: true, skipped: "case_a_converted" as const };
    // LOST FOREVER (owner's rule): the terminal one-week-later follow-up was
    // already sent and their last word was ANOTHER no-contact → silence, for
    // good. (They can still revive the thread by genuinely engaging again —
    // but their own inbound, not ours, is the only thing that reopens it.)
    if (thread.status === "lost" && isRepelledByLastMessage(thread)) {
      return { ok: true, skipped: "lost_forever" as const };
    }
    // CASE B — cold: following up would read as spam.
    if ((thread.interestScore ?? 0) < FOLLOW_UP_MIN_SCORE) {
      return { ok: true, skipped: "case_b_cold" as const };
    }
    // CASE C — in-between or hot: arm the gentle day+1/+3/+7 ladder.

    // ONE PERSON, ONE CAP (P1-10): the moment their number is known they
    // stop being "a thread" and become a person with a lifetime budget
    // shared across Facebook, Instagram and TikTok. Already spent it → no
    // ladder here, whatever this lane's own counter says.
    if (normalizeKenyanPhone(thread.phone)) {
      await linkPhoneToPerson(ctx, {
        userId: args.userId,
        phone: thread.phone ?? null,
        commenterId: args.commenterId,
      });
      const ledger = await ctx.db
        .query("followUpLedger")
        .withIndex("by_user_phone", (q) =>
          q.eq("userId", args.userId).eq("phone", normalizeKenyanPhone(thread.phone)!),
        )
        .first();
      if (ledger && remainingBudget(ledger.sentCount) <= 0) {
        return { ok: true, skipped: "global_cap" as const };
      }
    }

    // Replace any previous sequence for this thread (idempotent re-arms).
    const existing = await ctx.db.query("followUps").withIndex("by_thread", (q) => q.eq("threadId", thread._id)).collect();
    for (const f of existing) {
      if (f.status === "scheduled") await ctx.db.patch(f._id, { status: "cancelled" });
    }

    const now = Date.now();

    // THE LAST MESSAGE MATTERS: a repelling last inbound replaces the whole
    // ladder with ONE terminal follow-up a week out (then lost forever if
    // they repeat it).
    if (isRepelledByLastMessage(thread)) {
      await ctx.db.insert("followUps", {
        userId: args.userId,
        threadId: thread._id,
        step: 1,
        // EAT WINDOW (P1-9): a 1am chat must never become a 1am follow-up.
        // Clamped when the row is WRITTEN, not only when it fires.
        scheduledFor: clampToEatSendWindow(now + REPELLED_TERMINAL_DELAY_HOURS * 60 * 60 * 1000),
        status: "scheduled" as const,
        createdAt: now,
        // This row IS the week-later terminal check-in.
        terminalRepelled: true,
      });
      return { ok: true, scheduled: 1, terminal: true as const };
    }

    for (let i = 0; i < FOLLOW_UP_DELAYS_HOURS.length; i++) {
      await ctx.db.insert("followUps", {
        userId: args.userId,
        threadId: thread._id,
        step: i + 1,
        scheduledFor: clampToEatSendWindow(now + FOLLOW_UP_DELAYS_HOURS[i] * 60 * 60 * 1000),
        status: "scheduled" as const,
        createdAt: now,
      });
    }
    return { ok: true, scheduled: FOLLOW_UP_DELAYS_HOURS.length };
  },
});

/** Cancel a commenter's pending follow-ups — used when they convert or reply. */
export const cancelForCommenter = internalMutation({
  args: { userId: v.id("users"), commenterId: v.string() },
  handler: async (ctx, args) => {
    const thread = await ctx.db
      .query("igInterestThreads")
      .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
      .first();
    if (!thread) return { ok: false };
    const pending = await ctx.db.query("followUps").withIndex("by_thread", (q) => q.eq("threadId", thread._id)).collect();
    for (const f of pending) {
      if (f.status === "scheduled") await ctx.db.patch(f._id, { status: "cancelled" });
    }
    return { ok: true };
  },
});

// ─── Cron: fire due follow-ups ──────────────────────────────────────────────

/**
 * Runs every 15 minutes. Finds due scheduled follow-ups, generates the
 * stage-aware AI message from the thread, and sends it as a Zernio DM.
 * Each follow-up re-checks the thread: converted → cancel; customer replied
 * after scheduling → the live conversation handles it, cancel.
 */
export const cronProcessFollowUps = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("followUps")
      .withIndex("by_status", (q) => q.eq("status", "scheduled").lte("scheduledFor", now))
      .take(50);

    let sent = 0;
    for (const f of due) {
      // Guard: skip if already sent/cancelled by a concurrent run.
      const fresh = await ctx.db.get(f._id);
      if (!fresh || fresh.status !== "scheduled") continue;
      // EAT WINDOW (P1-9) — the schedule-time clamp covers new rows; this is
      // the same rule for anything written before it existed (or pushed out
      // of the window by a clock change). A row due outside 08:00-20:00 EAT
      // is pushed to the next legal slot instead of firing while they sleep.
      if (!isWithinEatSendWindow(now)) {
        await ctx.db.patch(f._id, { scheduledFor: clampToEatSendWindow(now) });
        continue;
      }
      await ctx.db.patch(f._id, { status: "sent", sentAt: now });

      // Re-check thread state right before sending.
      const thread = await ctx.db.get(f.threadId);
      if (!thread || thread.status === "converted") continue; // CASE A
      if ((thread.interestScore ?? 0) < FOLLOW_UP_MIN_SCORE) continue; // CASE B
      const lastCustomer = [...(thread.messages ?? [])].reverse().find((m) => m.role === "customer");
      // REPULSED AT SEND TIME (owner's rule): if their last word before going
      // quiet was a hard no-contact, a normal cadence follow-up must not fire.
      // Only the marked week-later terminal check-in may proceed.
      if (isRepelledByLastMessage(thread) && !f.terminalRepelled) {
        continue;
      }
      // Customer replied after this follow-up was scheduled → conversation is
      // live; cancel the rest so the AI doesn't talk over them.
      if (lastCustomer && lastCustomer.timestamp > f.createdAt) {
        const remaining = await ctx.db.query("followUps").withIndex("by_thread", (q) => q.eq("threadId", thread._id)).collect();
        for (const r of remaining) {
          if (r.status === "scheduled") await ctx.db.patch(r._id, { status: "cancelled" });
        }
        continue;
      }

      // WEEK-LATER TERMINAL: the marked row fires the short, respectful
      // "still here if you need me" message — afterwards they are left alone
      // for good unless they come back on their own.
      const terminalRepelled = !!f.terminalRepelled;
      await ctx.scheduler.runAfter(0, internal.followUps._sendOne, { followUpId: f._id, terminalRepelled });
      sent++;
    }
    return { due: due.length, dispatched: sent };
  },
});

// ─── The individual follow-up send (AI message + Zernio DM) ────────────────

export const _sendOne = internalAction({
  args: { followUpId: v.id("followUps"), terminalRepelled: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const f = await ctx.runQuery(internal.followUps._getFollowUp, { followUpId: args.followUpId });
    if (!f || f.status !== "sent") return { ok: false };
    const thread = await ctx.runQuery(internal.followUps._getThreadById, { threadId: f.threadId });
    if (!thread || thread.status === "converted") return { ok: true, skipped: "converted" as const };

    // ONE PERSON, ONE CAP (P1-10) — re-checked at send time, because the
    // number may have been captured on ANOTHER lane between scheduling and
    // dispatch. Budget already spent → this rung dies here.
    if (thread.phone) {
      try {
        const budget = await ctx.runQuery(internal.followUpIdentity._budgetForCommenter, {
          userId: f.userId,
          commenterId: thread.commenterId,
          phone: thread.phone,
        });
        if (budget && budget.remaining <= 0) {
          await ctx.runMutation(internal.followUps._markFailed, { followUpId: f._id });
          return { ok: true, skipped: "global_cap" as const };
        }
      } catch {
        // ledger unavailable → fall back to this lane's own cap
      }
    }

    // The account to send through: the distributor's active Zernio account.
    const accounts = await ctx.runQuery(internal.zernioConnect._listAccountsByUser, { userId: f.userId });
    const active = accounts.filter((a: any) => a.isActive);
    if (active.length === 0) return { ok: true, skipped: "no_active_account" as const };
    // A thread's DMs all flow through the distributor's first active account —
    // Zernio delivers to the conversation the commenter is already in.
    const account = active[0];

    // Where the AI should aim this follow-up (what the thread left off at).
    const stage = thread.stage ?? "asked_price";
    const score = thread.interestScore ?? 50;
    const product = thread.productName ?? "the product";

    // Generate the follow-up message.
    let message = "";
    // MAIN BOOK GROUNDING — product facts for this follow-up come from the
    // owner's PDF when one is ready (retrieval failure → prompt unchanged).
    let bookFu: string | null = null;
    try {
      bookFu = await ctx.runQuery(internal.knowledgeBookStore.retrieveBookContext, {
        question: `${product} benefits dosage how to take when to take allergies contraindications`,
      });
    } catch {
      bookFu = null;
    }
    // STRUCTURED BOOK LAYER — the book transcribed: its own notes and
    // condition pairings for exactly this product. Raw slide retrieval above
    // stays; this is the reliable form. Failure → prompt unchanged.
    let bookFuBlock = bookFu ? `\n\n${bookFu}\n` : "";
    try {
      const structuredFu = await ctx.runQuery(internal.mainBookKnowledge.getProductBookBlock, {
        productName: product,
      });
      if (structuredFu) bookFuBlock += `\n${structuredFu}\n`;
    } catch {
      // never break the follow-up lane on book issues
    }
    // P1-11 — which rung's ANGLE fires in this slot is learned per product:
    // the angle that has actually converted the most people moves to day+1.
    // No history → the default 1/2/3 order (orderLadder's smoothing keeps an
    // untouched product from ever churning).
    let ladderOrder: number[] | null = null;
    try {
      const learned = await ctx.runQuery(internal.followUpIdentity.ladderOrder, {
        userId: f.userId,
        productName: thread.productName ?? undefined,
      });
      ladderOrder = learned?.order ?? null;
    } catch {
      ladderOrder = null;
    }
    const angleSlot = angleIndexForSlot(f.step, ladderOrder);
    const angle = FOLLOW_UP_ANGLE[angleSlot] ?? FOLLOW_UP_ANGLE[0];
    // P1-9 — the exact product AND its exact price, from the same catalogue
    // the reply lane answers from. `null` means the price is not on file and
    // the brief tells the model to confirm rather than invent a figure.
    let priceAnchor: string | null = null;
    try {
      priceAnchor = await ctx.runQuery(internal.followUpIdentity.productPrice, { productName: product });
    } catch {
      priceAnchor = null;
    }
    const stepBrief = buildStepBrief({
      step: f.step,
      productName: thread.productName,
      price: priceAnchor,
    });
    // MANDATORY IDENTITY: follow-ups speak as the distributor's signup name.
    let ownerNameIgFu: string | undefined;
    try {
      const ownerFu = await ctx.runQuery(internal.users.getById, { userId: f.userId });
      ownerNameIgFu = ownerFu?.name ?? undefined;
    } catch {
      /* identity falls back to generic-seller prompt below */
    }
    try {
      const apiKey = process.env.GOOGLE_API_KEY;
      if (!apiKey) throw new Error("GOOGLE_API_KEY not configured");
      const genAI = new GoogleGenerativeAI(apiKey);
      const model = genAI.getGenerativeModel({
        model: "gemini-3.8-flash",
        generationConfig: { temperature: 0.8, maxOutputTokens: 160 },
      });
      const transcript = (thread.messages ?? [])
        .slice(-6)
        .map((m: any) => `${m.role === "customer" ? "CUSTOMER" : "YOU"}: ${m.message}`)
        .join("\n");
        // AI COST GUARD — refuse to spend past the budget (kill switch / daily caps),
        // then record the attempted call (conservative: failures still count).
        await ctx.runQuery(internal.aiBudget.preflightGate, { userId: (args as any).userId ?? undefined });
        await ctx.runMutation(internal.aiBudget.recordSpend, { userId: (args as any).userId ?? undefined, calls: 1 });
      const result = await Promise.race([
        model.generateContent({
          contents: [
            {
              role: "user",
              parts: [{
                text: `${args.terminalRepelled
                  ? `SPECIAL CASE — THE CUSTOMER PREVIOUSLY TOLD US TO STOP CONTACTING THEM. This is the single respectful one-week-later follow-up. Keep it to ONE very short line, zero pressure, no product push: just a warm "still here if you ever need anything" in their language. If they ignore or decline this too, they will never be contacted again.`
                  : `You are ${ownerNameIgFu ? ownerNameIgFu : "a warm Kenyan supplement seller"} following up on Instagram DM (NOT a public comment). The customer went quiet after a product conversation.\n\nYOUR NAME (MANDATORY): ${ownerNameIgFu ? `You are ${ownerNameIgFu}. If anyone asks your name, that is the name you give — ${ownerNameIgFu}. NEVER say you are AI, a bot, or an assistant; you are the seller.` : `Never say you are AI, a bot, or an assistant — you are the seller.`}`}

RULES: 1-2 short sentences.${bookFuBlock} Natural, human, never salesy-pressure. Match their language (Sheng/Swahili if they used it). Never invent links. Never pushy. This is follow-up ${f.step} of 3.
GOAL of every follow-up: remind them about the ${product} they asked about, answer what they asked before, and gently gather their delivery LOCATION and PHONE NUMBER so you can call and arrange everything. If they have no WhatsApp, offer to CALL them — never tell them to download anything. If they already shared their number, this sequence would not be running. ASK-ONCE RULE: ask for each detail (location, number) at most ONCE across the whole sequence — if the transcript shows it was already asked or shared, never ask again; just remind and stay warm. All product facts MUST come from the conversation below — never invent prices, dosages or medical claims.${args.terminalRepelled ? " GOAL DOES NOT APPLY HERE — one gentle line only." : ""}

THREAD SO FAR:
${transcript}

PRODUCT: ${product}
STAGE WHEN THEY WENT QUIET: ${stage} (interest was ${score}%)
ANGLE FOR THIS FOLLOW-UP: ${angle}
${stepBrief}

Return ONLY the message text, nothing else.`,
              }],
            },
          ],
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 20_000)),
      ]);
      message = result.response.text()?.trim() ?? "";
      // Strip any accidental links for non-premium accounts (defense in depth).
      const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: f.userId });
      if (!access?.unlocked) message = message.replace(/https?:\/\/\S+/gi, "");
    } catch (err) {
      console.warn("[followUps] AI message failed, using template:", err instanceof Error ? err.message : err);
    }

    // Deterministic fallback so a follow-up never silently dies.
    if (!message) {
      if (args.terminalRepelled) {
        message = `Hey ${thread.commenterName.split(" ")[0]}! Just checking in — no pressure at all. If you ever need anything, I'm right here 🙏`;
      } else {
        const fallbacks = [
        `Hey ${thread.commenterName.split(" ")[0]}! Quick one — about ${product}, many customers love it for daily energy. Want me to reserve one for you? 😊`,
        `Hi! Just to reassure you about ${product}: it's natural, we deliver pay-on-delivery, and I'm here if you have any questions 🙏 Shall I arrange yours?`,
        `Hey! No pressure at all — if you'd still like ${product}, just reply here anytime and I'll sort you out 😊`,
      ];
        message = fallbacks[angleSlot] ?? fallbacks[0];
      }
    }

    // Send via Zernio DM.
    try {
      await ctx.runAction(internal.zernioConnect._sendZernioDm, {
        connectionId: account.connectionId,
        accountId: (account as any).zernioAccountId,
        recipientId: thread.commenterId,
        message,
      });
      // Append to thread history so the AI sees the follow-up next time.
      const newMessages = [
        ...(thread.messages ?? []),
        { role: "ai" as const, message, timestamp: Date.now() },
      ];
      await ctx.runMutation(internal.followUps._recordSent, {
        threadId: thread._id,
        message,
        lastMessage: message.slice(0, 280),
        terminalRepelled: args.terminalRepelled,
      });
      void newMessages;
      // P1-10 + P1-11 — one send, counted against the PERSON (by phone, when
      // known) rather than this lane, and logged against the product+step so
      // the ladder learns which rung actually worked.
      try {
        await ctx.runMutation(internal.followUpIdentity.recordSent, {
          userId: f.userId,
          phone: thread.phone ?? undefined,
          commenterId: thread.commenterId,
          productName: thread.productName ?? undefined,
          step: f.step,
          lane: "ig",
        });
      } catch {
        // Bookkeeping must never break a follow-up send.
      }
      // FOLLOW-UP WENT THROUGH → the lead is warm and re-engaged: forward it
      // to the distributor's 3-hour WhatsApp digest with the interest score
      // (owner's rule: forwarding happens only after a successful follow-up).
      try {
        await ctx.runMutation(internal.igEngagement._upsertLead, {
          userId: f.userId,
          commenterId: thread.commenterId,
          commenterName: thread.commenterName,
          productName: thread.productName ?? null,
          message: `Follow-up ${f.step} re-engaged this quiet customer`,
          interestScore: Math.max(thread.interestScore ?? 50, 55),
          stage: thread.stage ?? "asked_price",
        });
      } catch {
        // Digest forwarding must never break the follow-up send.
      }
    } catch (err) {
      console.warn("[followUps] Zernio DM failed:", err instanceof Error ? err.message : err);
      await ctx.runMutation(internal.followUps._markFailed, { followUpId: f._id });
    }
    return { ok: true };
  },
});

export const _getFollowUp = internalQuery({
  args: { followUpId: v.id("followUps") },
  handler: async (ctx, args) => await ctx.db.get(args.followUpId),
});

export const _getThreadById = internalQuery({
  args: { threadId: v.id("igInterestThreads") },
  handler: async (ctx, args) => await ctx.db.get(args.threadId),
});

export const _recordSent = internalMutation({
  args: {
    threadId: v.id("igInterestThreads"),
    message: v.string(),
    lastMessage: v.string(),
    terminalRepelled: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const thread = await ctx.db.get(args.threadId);
    if (!thread) return;
    // Terminal repelled follow-up completed: after this one-week-later check-
    // in they are left alone for good — the thread is lost forever unless
    // THEY come back on their own.
    if (args.terminalRepelled) {
      await ctx.db.patch(args.threadId, { status: "lost" as const, updatedAt: Date.now() });
      return;
    }
    await ctx.db.patch(args.threadId, {
      messages: [
        ...(thread.messages ?? []),
        { role: "ai" as const, message: args.message, timestamp: Date.now() },
      ],
      lastAiReply: args.lastMessage,
      updatedAt: Date.now(),
    });
  },
});

export const _markFailed = internalMutation({
  args: { followUpId: v.id("followUps") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.followUpId, { status: "cancelled" });
  },
});

// Public wrapper so the dashboard can cancel a sequence on user request.
export const cancelMyFollowUps = mutation({
  args: { commenterId: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    await ctx.runMutation(internal.followUps.cancelForCommenter, {
      userId: userId as any,
      commenterId: args.commenterId,
    });
    return { ok: true };
  },
});
