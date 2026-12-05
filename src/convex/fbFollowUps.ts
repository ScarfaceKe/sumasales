import { v } from "convex/values";
import { internalQuery, internalMutation, internalAction, mutation } from "./_generated/server";
import { internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as followUps.ts / sms.ts / messengerBot.ts.
const internal = _internal as any;
import { getAuthUserId } from "@convex-dev/auth/server";
import { chainedModel, volumeChain } from "./geminiModels";
// Owner-granted Premium (admin) must count exactly like a paid plan.
import { resolveTier } from "./miniAi";
import { isRepelled, REPELLED_TERMINAL_DELAY_HOURS } from "./commentConversation";
import { clampToEatSendWindow, isWithinEatSendWindow, buildStepBrief, angleIndexForSlot } from "./followUpCopy";
import {
  normalizeKenyanPhone,
  remainingBudget,
  linkPhoneToPerson,
} from "./followUpIdentity";
// The Case-B floor is ONE number for the whole product, imported rather than
// repeated. It used to be a hardcoded 40 here, which meant the Facebook lane
// could drift away from the Instagram lane the moment anyone tuned the
// threshold in followUps.ts — same customer, different answer per platform.
import { FOLLOW_UP_MIN_SCORE } from "./followUps";
// Re-export so dynamic-import call sites (zernioConnect / facebookActions)
// can read the shared repel detector off this module.
export { isRepelled };

/**
 * FACEBOOK SMART FOLLOW-UP ENGINE — who gets followed up, decided by AI.
 *
 * After every AI reply on a Facebook post, the commenter lands in exactly one
 * of three cases — and ONLY Case C ever gets a follow-up sequence:
 *
 *  Case A (BUYER)    — bought or agreed to buy. NO follow-ups. They're a lead
 *                      for the distributor's 3-hourly WhatsApp batch instead.
 *  Case B (DEAD)     — not interested / negative / explicitly declined.
 *                      NO follow-ups. Following up would be spam.
 *  Case C (IN-BETWEEN) — went quiet mid-conversation: asked price and
 *                      disappeared, worried about side effects, asked how it
 *                      works, used it before and vanished. These are the only
 *                      ones the AI chases — day+1, day+3, day+7, then stops.
 *
 * Anti-spam rules baked in:
 *  - Max 3 follow-ups per customer, ever (then silence unless they reply).
 *  - Sequence instantly cancels if they buy, say no, or reply anything.
 *  - Every message is written fresh from the thread (never "just checking in").
 *  - Language-matched: replies in Swahili/Sheng if the customer used it.
 */

const FB_FOLLOW_UP_DELAYS_HOURS = [24, 72, 168]; // day+1, day+3, day+7
const FB_FOLLOW_UP_ANGLE = [
  // Step 1 — gentle value, one NEW angle
  "gentle value reminder — share one NEW benefit or usage tip about the product they asked about (not repeating earlier points), keep it light, end with one soft question",
  // Step 2 — remove the blocker that made them hesitate
  "honest reassurance — address the likely hesitation (price, side effects, does-it-work) in one warm line, mention pay-on-delivery / delivery available so risk feels zero, ask if they'd like it arranged",
  // Step 3 — polite door-open, then silence
  "polite last check-in — one short friendly line: no pressure, stock or offer may change, they can reply anytime. Zero pushing.",
];

/** Explicit Case A: they've closed or are handing over money/contact —
 *  the distributor closes personally; follow-ups must stop immediately. */
const BOUGHT_PATTERNS: RegExp[] = [
  // Swahili/Sheng buying + payment signals (moved OUT of STOP_PATTERNS —
  // "nataka kununua" is a HOT buyer, never a dead lead)
  /\b(nimenunua|nimelipa|nimeshop|amenunua|nanunua sasa|nitatoa pesa|nataka kununua|nitakupatie|nitumie|tuma dozi|nipe number|nishike|nitakucharge|nitalipa|lipa na mpesa|till number)\b/i,
  // English buying + payment signals (incl. "i have/already paid/bought")
  /\b(i('| a)?ve (bought|paid|ordered)|i (have|already) (paid|bought|ordered)|just (ordered|bought|paid)|payment (done|sent|complete)|i paid|done deal)\b/i,
  /\b(i('| a)?m buying|will buy|how do i pay|send payment|i'?ll take (it|one|two)|let'?s do it|deal|book (it|me)|reserve (it|me))\b/i,
];

/** Case B — not interested / declined (Swahili + Sheng + English). */
const STOP_PATTERNS: RegExp[] = [
  /\b(sitaki|sina hela|sina pesa|sihitaji|haitaki|haitoshi|ghali sana|siwezi|hatutaki|hapana|situmii|sijaamini|nahisi ni scam|ni scam)\b/i,
  /\b(not interested|don'?t want|no thanks|no thank you|stop (messaging|contacting|texting)|too expensive|can'?t afford|leave me alone|unsubscribe|never contact)\b/i,
];

// ─── OPT-OUT / NEVER-CONTACT LEDGER (owner's rule, P0-6) ────────────────────
//
// Two different "no"s, deliberately kept apart:
//   isRepelled  — annoyed, but a single respectful check-in a full week later
//                 is still allowed (REPELLED_TERMINAL_DELAY_HOURS, below).
//   isOptOut    — an EXPLICIT never-contact demand (bare "stop"/"acha",
//                 "never message me", "delete my number", …). These people are
//                 written to the contactOptOuts ledger ONCE, get exactly ONE
//                 confirmation DM, and are then silent forever — no week-later
//                 line, no ladder, no AI reply. Compliance beats engagement.
const OPT_OUT_PATTERNS: RegExp[] = [
  // Bare single-word opt-outs — the canonical SMS/Messenger keyword.
  /^\s*(stop|acha|acha sasa|wacha)\s*[.!]*\s*$/i,
  // Explicit never-contact demands (English).
  /\bnever\s+(contact|message|text|msg)\s*(me|us)?\b/i,
  /\b(don'?t|do not)\s+(ever\s+)?(contact|message|text|msg)\s+(me|us)\b/i,
  /\b(stop|cease|quit)\s+(contacting|messaging|texting|sending|messaging me)\b/i,
  /\bno more\s+(messages|texts|dm|dms|contact|updates)\b/i,
  /\b(unsubscribe|opt[-\s]?out|remove me from\s+(your\s+)?(list|messages)|delete my number|remove my number)\b/i,
  // Swahili / Sheng — the same demand in the customer's own words.
  /\b(usiniandikie|usinitext|usinitume)(\s+tena)?\b/i,
  /\b(sitaki|si[_ ]?tuaki|hatutaki|siombi)\s+(ujumbe|meseji|messages?|texts?|dm|dms)\b/i,
  /\b(acha|wacha)\s+(kunisumbua|kunitumia|kuendelea|meseji)\b/i,
  // "Leave me alone" class — same demand, English + Swahili.
  /\bleave me alone\b/i,
  /\b(achana na mimi|achana nayo|usinisumbue|mnaniharass)\b/i,
];

/** True for an EXPLICIT never-contact demand (see the ledger note above). */
export function isOptOut(text: string): boolean {
  const t = (text ?? "").trim();
  if (!t) return false;
  return OPT_OUT_PATTERNS.some((r) => r.test(t));
}

/** Write the never-contact ledger (idempotent — first opt-out wins). */
export const recordOptOut = internalMutation({
  args: {
    userId: v.id("users"),
    commenterId: v.string(),
    pageId: v.optional(v.string()),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    message: v.string(),
    source: v.union(v.literal("comment"), v.literal("dm")),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("contactOptOuts")
      .withIndex("by_user_commenter", (q) =>
        q.eq("userId", args.userId).eq("commenterId", args.commenterId),
      )
      .first();
    if (existing) return { ok: true as const, created: false as const };
    await ctx.db.insert("contactOptOuts", {
      userId: args.userId,
      commenterId: args.commenterId,
      pageId: args.pageId,
      platform: args.platform,
      message: args.message.slice(0, 500),
      source: args.source,
      createdAt: Date.now(),
    });
    return { ok: true as const, created: true as const };
  },
});

/** Has this person ever demanded never-contact? (Any platform lane's id.) */
export const hasOptOut = internalQuery({
  args: { userId: v.id("users"), commenterId: v.string() },
  handler: async (ctx, args) => {
    const hit = await ctx.db
      .query("contactOptOuts")
      .withIndex("by_user_commenter", (q) =>
        q.eq("userId", args.userId).eq("commenterId", args.commenterId),
      )
      .first();
    return hit ?? null;
  },
});

// ─── Classification (shared by scheduler and canceller) ──────────────────────

export interface FbLeadCase {
  leadCase: "A" | "B" | "C";
  stage: string;
  interestScore: number;
  detectedProduct: string;
  reason: string;
}

/**
 * Classify a commenter's latest inbound message (or the conversation overall)
 * into Case A / B / C. Pattern rules are cheap and deterministic; the stage and
 * interest score feed the AI follow-up prompt so each chase feels personal.
 */
export function classifyLeadCase(latestInbound: string, priorContext?: string): FbLeadCase {
  const text = `${priorContext ? priorContext + "\n" : ""}${latestInbound}`;

  if (BOUGHT_PATTERNS.some((r) => r.test(text))) {
    return { leadCase: "A", stage: "closed_won", interestScore: 100, detectedProduct: "", reason: "customer bought or paid" };
  }
  if (STOP_PATTERNS.some((r) => r.test(text))) {
    return { leadCase: "B", stage: "closed_lost", interestScore: 0, detectedProduct: "", reason: "not interested or declined" };
  }

  // Case C — still in play. Read the stage from what they last asked.
  let stage = "general_interest";
  const lower = latestInbound.toLowerCase();
  if (/\b(bei|ngapi|how much|price|pesa|cost|kias|gari|ksh|kes)\b/i.test(lower) || /\b\d{3,6}\b/.test(lower)) {
    stage = "asked_price";
  } else  if (/\b(side.?effects?|madhara|athari|safe|usalama|allerg|harmful|danger)\b/i.test(lower)) {
    stage = "worried_side_effects";
  } else if (/\b(inafanyaje|kazi|how does it work|works? how|usage|matumizi|how to use)\b/i.test(lower)) {
    stage = "asked_how_it_works";
  } else if (/\b(nishawai|nishawahi|used it|used before|before and|experience)\b/i.test(lower)) {
    stage = "used_before";
  }

  // Interest score: price askers are hottest, then side-effect worriers (they
  // imagine themselves using it), then how-it-works, then general interest.
  const scoreByStage: Record<string, number> = {
    asked_price: 80,
    worried_side_effects: 65,
    used_before: 60,
    asked_how_it_works: 55,
    general_interest: 45,
  };
  return {
    leadCase: "C",
    stage,
    interestScore: scoreByStage[stage] ?? 45,
    detectedProduct: "",
    reason: "went quiet mid-conversation",
  };
}

// ─── Scheduling ──────────────────────────────────────────────────────────────

/**
 * Called from the Facebook reply engine after a hot-lead DM goes out.
 * Only Case C commenters get a sequence (idempotent: re-arms replace old ones).
 */
export const scheduleForCommenter = internalMutation({
  args: {
    userId: v.id("users"),
    commenterId: v.string(),
    commenterName: v.string(),
    pageId: v.string(),
    stage: v.string(),
    productName: v.optional(v.string()),
    interestScore: v.number(),
    // Their LAST inbound repelled us → ONE terminal week-later check-in.
    repelled: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    // Buyers never get bot DMs — the distributor closes personally.
    if (args.stage === "closed_won") {
      return { ok: true, skipped: "closed_won" as const };
    }

    const now = Date.now();

    // NEVER-CONTACT LEDGER (P0-6): an opt-out is permanent. Nothing gets
    // scheduled for this person again, and any still-pending rungs are
    // cancelled right here — including the week-later repelled check-in.
    const optedOut = await ctx.db
      .query("contactOptOuts")
      .withIndex("by_user_commenter", (q) =>
        q.eq("userId", args.userId).eq("commenterId", args.commenterId),
      )
      .first();
    if (optedOut) {
      const pending = await ctx.db
        .query("fbFollowUps")
        .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
        .collect();
      let cancelled = 0;
      for (const f of pending) {
        if (f.status === "scheduled") {
          await ctx.db.patch(f._id, { status: "cancelled" });
          cancelled++;
        }
      }
      return { ok: true, skipped: "opted_out" as const, cancelled };
    }

    // ─── ONE PERSON, ONE CAP (P1-10) ──────────────────────────────────────
    // A human who is Case C on Facebook AND Instagram must not get two
    // ladders. Once their number is known (on either thread), the budget is
    // the PERSON's, across every lane.
    const fbThread = await ctx.db
      .query("igInterestThreads")
      .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
      .first();
    const knownPhone = normalizeKenyanPhone(fbThread?.phone);
    if (knownPhone) {
      await linkPhoneToPerson(ctx, {
        userId: args.userId,
        phone: knownPhone,
        commenterId: args.commenterId,
      });
      const ledger = await ctx.db
        .query("followUpLedger")
        .withIndex("by_user_phone", (q) => q.eq("userId", args.userId).eq("phone", knownPhone))
        .first();
      if (ledger && remainingBudget(ledger.sentCount) <= 0) {
        return { ok: true, skipped: "global_cap" as const };
      }
    }

    // Idempotent: cancel any previous pending sequence for this commenter.
    const existing = await ctx.db
      .query("fbFollowUps")
      .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
      .collect();
    for (const f of existing) {
      if (f.status === "scheduled") await ctx.db.patch(f._id, { status: "cancelled" });
    }

    // LOST FOREVER: they already got the one-week-later terminal check-in and
    // their new comment repels AGAIN — a second refusal to be contacted is
    // final. Silence, permanently (owner's rule).
    if (args.repelled && existing.some((f) => f.repelled)) {
      return { ok: true, skipped: "lost_forever" as const };
    }

    // THE LAST MESSAGE MATTERS (owner's rule): a repelling last inbound
    // replaces the day+1/+3/+7 ladder with ONE respectful check-in a full
    // week out — even when the classifier marked them closed_lost, because
    // they may be interested customers we wrongly gave up on. If after that
    // week they STILL don't want contact, they are left alone forever.
    if (args.repelled) {
      await ctx.db.insert("fbFollowUps", {
        userId: args.userId,
        commenterId: args.commenterId,
        commenterName: args.commenterName,
        pageId: args.pageId,
        stage: args.stage,
        productName: args.productName,
        interestScore: args.interestScore,
        step: 1,
        // EAT WINDOW (P1-9) — clamped when the row is written, so a 1am
        // comment can never produce a 1am follow-up.
        scheduledFor: clampToEatSendWindow(now + REPELLED_TERMINAL_DELAY_HOURS * 60 * 60 * 1000),
        status: "scheduled" as const,
        createdAt: now,
        repelled: true,
      });
      return { ok: true, scheduled: 1, terminal: true as const };
    }

    for (let i = 0; i < FB_FOLLOW_UP_DELAYS_HOURS.length; i++) {
      await ctx.db.insert("fbFollowUps", {
        userId: args.userId,
        commenterId: args.commenterId,
        commenterName: args.commenterName,
        pageId: args.pageId,
        stage: args.stage,
        productName: args.productName,
        interestScore: args.interestScore,
        step: i + 1,
        scheduledFor: clampToEatSendWindow(now + FB_FOLLOW_UP_DELAYS_HOURS[i] * 60 * 60 * 1000),
        status: "scheduled" as const,
        createdAt: now,
      });
    }
    return { ok: true, scheduled: FB_FOLLOW_UP_DELAYS_HOURS.length };
  },
});

/**
 * Cancel a commenter's pending follow-ups — called whenever the customer
 * replies (Case A/B or not, a live reply means a human conversation).
 */
export const cancelForCommenter = internalMutation({
  args: { userId: v.id("users"), commenterId: v.string() },
  handler: async (ctx, args) => {
    const pending = await ctx.db
      .query("fbFollowUps")
      .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
      .collect();
    for (const f of pending) {
      if (f.status === "scheduled") await ctx.db.patch(f._id, { status: "cancelled" });
    }
    return { ok: true, cancelled: pending.length };
  },
});

// ─── Cron: fire due follow-ups (every 15 min) ────────────────────────────────

export const cronProcessFollowUps = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("fbFollowUps")
      .withIndex("by_status", (q) => q.eq("status", "scheduled").lte("scheduledFor", now))
      .take(50);

    let dispatched = 0;
    for (const f of due) {
      // Guard against double-fire from overlapping cron runs.
      const fresh = await ctx.db.get(f._id);
      if (!fresh || fresh.status !== "scheduled") continue;
      // PACING (P0-3): never fire a burst at Graph — 50 runAfter(0) sends
      // would leave the page within the same second. Each send gets its own
      // jittered slot so a full sweep spreads over several minutes instead.
      const optedOut = await ctx.db
        .query("contactOptOuts")
        .withIndex("by_user_commenter", (q) =>
          q.eq("userId", f.userId).eq("commenterId", f.commenterId),
        )
        .first();
      if (optedOut) {
        await ctx.db.patch(f._id, { status: "cancelled" });
        continue;
      }
      // EAT WINDOW (P1-9) — anything due outside 08:00-20:00 EAT (a row
      // written before the clamp existed, or pushed out by a clock change)
      // moves to the next legal slot instead of firing while they sleep.
      if (!isWithinEatSendWindow(now)) {
        await ctx.db.patch(f._id, { scheduledFor: clampToEatSendWindow(now) });
        continue;
      }
      await ctx.db.patch(f._id, { status: "sent", sentAt: now });

      const slotMs = dispatched * (6_000 + Math.floor(Math.random() * 6_000));
      await ctx.scheduler.runAfter(slotMs, internal.fbFollowUps._sendOne, { followUpId: f._id });
      dispatched++;
    }
    return { due: due.length, dispatched };
  },
});

// ─── The individual follow-up send ───────────────────────────────────────────

export const _sendOne = internalAction({
  args: { followUpId: v.id("fbFollowUps") },
  handler: async (ctx, args) => {
    const f = await ctx.runQuery(internal.fbFollowUps._getFollowUp, { followUpId: args.followUpId });
    if (!f || f.status !== "sent") return { ok: false, skipped: "not_due" as const };

    // NEVER-CONTACT (P0-6): re-checked at send time — the opt-out may have
    // landed between scheduling and dispatch (or arrived on another lane).
    const optOutRow = await ctx.runQuery(internal.fbFollowUps.hasOptOut, {
      userId: f.userId,
      commenterId: f.commenterId,
    });
    if (optOutRow) {
      await ctx.runMutation(internal.fbFollowUps._markFailed, { followUpId: f._id });
      return { ok: true, skipped: "opted_out" as const };
    }

    // The page that owns this customer. Two transports:
    //  1) Native — page connected via Facebook Login → Messenger Send API.
    //  2) Zernio — page connected through a Zernio API key → Zernio DM
    //     (same transport the IG follow-up engine uses). No native token exists.
    const account = await ctx.runQuery(internal.fbFollowUps._getAccountByPageId, { pageId: f.pageId });
    const nativeToken = account?.pageAccessToken ?? null;
    let zernioConnectionId: string | null = null;
    // Zernio account id — REQUIRED on every outbound inbox write.
    let zernioAccountId: string | null = null;
    if (!nativeToken) {
      const zAccounts = await ctx.runQuery(internal.zernioConnect._listAccountsByUser, { userId: f.userId });
      // TWO-KEY: resolve the DM transport from the account's OWN connection
      // row (always the main key), not a single per-user lookup. Facebook
      // pages match by page id; TikTok follow-ups (pageId = the REAL TikTok
      // account id — see _processTiktokComment dispatch) match platform
      // "tiktok". _sendZernioDm is platform-agnostic: Zernio's inbox API is
      // profile-wide, so the conversation reaches the customer either way.
      const fbAccount = (zAccounts as any[]).find(
        (a: any) => a.isActive && a.platform === "facebook" && a.platformUserId === f.pageId,
      );
      const ttAccount = !fbAccount
        ? (zAccounts as any[]).find((a: any) => a.isActive && a.platform === "tiktok" && a.platformUserId === f.pageId)
        : null;
      if (!fbAccount && !ttAccount) {
        return { ok: true, skipped: "no_page_token" as const };
      }
      zernioConnectionId = ((fbAccount ?? ttAccount) as any).connectionId;
      zernioAccountId = ((fbAccount ?? ttAccount) as any).zernioAccountId;
    }

    // Paid-user gate — free users never send AI follow-ups. resolveTier is
    // the one plan ladder: an owner-granted Premium counts exactly like a
    // paid plan (the old trial/expiry check ignored admin grants).
    const owner = await ctx.runQuery(internal.users.getById, { userId: f.userId });
    if (resolveTier((owner ?? {}) as any) === "free") {
      return { ok: true, skipped: "free_user" as const };
    }
    // MANDATORY IDENTITY: follow-ups speak as the distributor's signup name.
    const ownerNameFbFu = owner?.name ?? undefined;

    // CASE B floor — if the thread cooled to cold before the send, skip:
    // following up now would read as spam. Shares followUps.ts's threshold so
    // the two lanes cannot disagree about who is "cold".
    if (f.interestScore < FOLLOW_UP_MIN_SCORE && !f.repelled) {
      return { ok: true, skipped: "case_b_cold" as const };
    }

    // ONE PERSON, ONE CAP (P1-10) — re-checked at send time: their number
    // may have been captured on the INSTAGRAM lane between scheduling and
    // dispatch, and that lane's spends come off the same lifetime budget.
    let sendThread: any = null;
    try {
      sendThread = await ctx.runQuery(internal.igEngagement._getThread, {
        userId: f.userId,
        commenterId: f.commenterId,
      });
    } catch {
      sendThread = null;
    }
    const sendPhone = normalizeKenyanPhone(sendThread?.phone);
    if (sendPhone) {
      try {
        const budget = await ctx.runQuery(internal.followUpIdentity._budgetForCommenter, {
          userId: f.userId,
          commenterId: f.commenterId,
          phone: sendPhone,
        });
        if (budget && budget.remaining <= 0) {
          await ctx.runMutation(internal.fbFollowUps._markFailed, { followUpId: f._id });
          return { ok: true, skipped: "global_cap" as const };
        }
      } catch {
        // ledger unavailable → fall back to this lane's own cap
      }
    }

    // P1-11 — the rung ANGLE for this slot is learned per product.
    let ladderOrder: number[] | null = null;
    try {
      const learned = await ctx.runQuery(internal.followUpIdentity.ladderOrder, {
        userId: f.userId,
        productName: f.productName ?? undefined,
      });
      ladderOrder = learned?.order ?? null;
    } catch {
      ladderOrder = null;
    }
    const angleSlot = angleIndexForSlot(f.step, ladderOrder);
    const angle = FB_FOLLOW_UP_ANGLE[angleSlot] ?? FB_FOLLOW_UP_ANGLE[0];
    const product = f.productName || "the product";
    // P1-9 — anchor the rung to THE product they asked about and its price.
    let priceAnchor: string | null = null;
    try {
      priceAnchor = await ctx.runQuery(internal.followUpIdentity.productPrice, { productName: product });
    } catch {
      priceAnchor = null;
    }
    const stepBrief = buildStepBrief({
      step: f.step,
      productName: f.productName,
      price: priceAnchor,
    });

    // Generate the message — language-matched, stage-aware, never pushy.
    let message = "";
    // MAIN BOOK GROUNDING — product facts for this follow-up come from the
    // owner's PDF when one is ready (retrieval failure → prompt unchanged).
    let bookFb: string | null = null;
    try {
      bookFb = await ctx.runQuery(internal.knowledgeBookStore.retrieveBookContext, {
        question: `${product} benefits dosage how to take when to take allergies contraindications`,
      });
    } catch {
      bookFb = null;
    }
    // STRUCTURED BOOK LAYER — the book transcribed: its own notes and
    // condition pairings for exactly this product. Failure → prompt unchanged.
    let bookFbBlock = bookFb ? `\n\n${bookFb}\n` : "";
    try {
      const structuredFb = await ctx.runQuery(internal.mainBookKnowledge.getProductBookBlock, {
        productName: product,
      });
      if (structuredFb) bookFbBlock += `\n${structuredFb}\n`;
    } catch {
      // never break the follow-up lane on book issues
    }
    try {
      const apiKey = process.env.GOOGLE_API_KEY;
      if (!apiKey) throw new Error("GOOGLE_API_KEY not configured");
      const model = chainedModel(volumeChain(), { temperature: 0.8, maxOutputTokens: 160 });
        // AI COST GUARD — refuse to spend past the budget (kill switch / daily caps),
        // then record the attempted call (conservative: failures still count).
        await ctx.runQuery(internal.aiBudget.preflightGate, { userId: (args as any).userId ?? undefined });
        await ctx.runMutation(internal.aiBudget.recordSpend, { userId: (args as any).userId ?? undefined, calls: 1 });
      const result = await Promise.race([
        model.generateContent({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: `${f.repelled
                    ? `SPECIAL CASE — THE CUSTOMER PREVIOUSLY TOLD US TO STOP CONTACTING THEM. This is the single respectful one-week-later follow-up. ONE very short line, zero pressure, no product push: a warm "still here if you ever need anything" in their language. After this they are never contacted again.`
                    : `You are ${ownerNameFbFu ? ownerNameFbFu : "a warm Kenyan BF Suma health consultant"} following up in a direct message (DM — NEVER a public comment). The customer ${f.commenterName} went quiet after asking about ${product}.\n\nYOUR NAME (MANDATORY): ${ownerNameFbFu ? `You are ${ownerNameFbFu}. If anyone asks your name, that is the name you give — ${ownerNameFbFu}. NEVER say you are AI, a bot, or an assistant; you are the seller.` : `Never say you are AI, a bot, or an assistant — you are the seller.`}`}

RULES:
- 1-2 short sentences max.${bookFbBlock} Natural, human, warm — like texting a friend.
- Match their language: if their name/messages suggest Swahili or Sheng, write in natural Swahili/Sheng; otherwise English. Product names stay in English.
- Never pushy, never salesy-pressure, never invent links or discounts.
- This is follow-up ${f.step} of 3 — ${f.step === 3 ? "this is the last one ever" : "there will be more later"}.

CONTEXT:
- They were at stage: ${f.stage} (interest ${f.interestScore}%)
- ANGLE for this follow-up: ${angle}
${stepBrief}

GOAL of every follow-up: remind them about ${product} (the exact product they asked about), answer what they asked before, and gently gather their delivery LOCATION and PHONE NUMBER so you can call and arrange everything. If they have no WhatsApp, offer to CALL them — never tell them to download anything. ASK-ONCE RULE: ask for each detail (location, number) at most ONCE across the whole sequence — if the context shows it was already asked or shared, never ask again; just remind and stay warm. All product facts MUST come from the conversation context — never invent prices, dosages or medical claims.${f.repelled ? " GOAL DOES NOT APPLY HERE — one gentle line only." : ""}

Return ONLY the message text.`,
                },
              ],
            },
          ],
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 20_000)),
      ]);
      message = result.response.text()?.trim() ?? "";
    } catch (err) {
      console.warn("[fbFollowUps] AI failed, using template:", err instanceof Error ? err.message : err);
    }

    // Deterministic fallback so a follow-up never silently dies.
    if (!message) {
      const first = f.commenterName.split(" ")[0];
      if (f.repelled) {
        message = `Hey ${first}! Just checking in — no pressure at all. If you ever need anything, I'm right here 🙏`;
      }
      const fallbacks = [
        `Hey ${first}! Quick one — about ${product}, many customers tell us it gives real steady results with consistent use. Want me to reserve yours? 😊`,
        `Hi ${first}! Just to reassure you: ${product} ni natural, unalipa delivery ikifika (pay on delivery), and I'm here for any question 🙊 Nikupatie moja?`,
        `Hey ${first}! No pressure at all — kama bado unahitaji ${product}, reply hapa anytime nitakupangia 😊`,
      ];
      message = fallbacks[angleSlot] ?? fallbacks[0];
    }

    // Send via the owning transport.
    try {
      if (zernioConnectionId) {
        await ctx.runAction(internal.zernioConnect._sendZernioDm, {
          connectionId: zernioConnectionId,
          accountId: zernioAccountId ?? "",
          recipientId: f.commenterId,
          message,
        });
      } else {
        const res = await fetch("https://graph.facebook.com/v18.0/me/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recipient: { id: f.commenterId },
            message: { text: message },
            access_token: nativeToken,
          }),
        });
        const data = (await res.json()) as { error?: { message: string } };
        if (!res.ok || data.error) {
          throw new Error(data.error?.message || `Graph API error ${res.status}`);
        }
      }
    } catch (err) {
      console.warn("[fbFollowUps] send failed:", err instanceof Error ? err.message : err);
      await ctx.runMutation(internal.fbFollowUps._markFailed, { followUpId: f._id });
      return { ok: true, via: zernioConnectionId ? "zernio" : "native", sent: false };
    }
    // FOLLOW-UP WENT THROUGH → forward the warm lead to the distributor's
    // 3-hour WhatsApp digest (owner's rule: forward only after a successful
    // follow-up). Terminal repelled check-ins never forward — the customer
    // told us to stop; the distributor doesn't chase them either.
    // P1-10 + P1-11 first: count the send against the PERSON (by phone when
    // known — that is what makes the cap cross-lane) and log the product+step
    // so this ladder learns which rung worked.
    try {
      await ctx.runMutation(internal.followUpIdentity.recordSent, {
        userId: f.userId,
        phone: sendPhone ?? undefined,
        commenterId: f.commenterId,
        productName: f.productName ?? undefined,
        step: f.step,
        lane: "fb",
      });
    } catch {
      // Bookkeeping must never break a follow-up send.
    }
    if (!f.repelled) {
      try {
        await ctx.runMutation(internal.facebookWebhookStore.upsertLeadFromComment, {
          userId: f.userId,
          name: f.commenterName,
          platform: "facebook",
          message: `Follow-up ${f.step} re-engaged this quiet customer`,
          aiReply: message,
          intentLevel: "interested",
          detectedNeeds: [],
        });
      } catch {
        // Digest forwarding must never break the follow-up flow.
      }
    }
    return { ok: true, via: zernioConnectionId ? "zernio" : "native", sent: true };
  },
});

export const _getFollowUp = internalQuery({
  args: { followUpId: v.id("fbFollowUps") },
  handler: async (ctx, args) => await ctx.db.get(args.followUpId),
});

export const _getAccountByPageId = internalQuery({
  args: { pageId: v.string() },
  handler: async (ctx, args) => {
    const accounts = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_page_id", (q) => q.eq("pageId", args.pageId))
      .collect();
    return accounts.find((a) => a.isActive) ?? null;
  },
});

export const _markFailed = internalMutation({
  args: { followUpId: v.id("fbFollowUps") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.followUpId, { status: "cancelled" });
  },
});

/** Public wrapper: dashboard can cancel a sequence on the user's request. */
export const cancelMyFollowUps = mutation({
  args: { commenterId: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    await ctx.runMutation(internal.fbFollowUps.cancelForCommenter, {
      userId: userId as any,
      commenterId: args.commenterId,
    });
    return { ok: true };
  },
});
