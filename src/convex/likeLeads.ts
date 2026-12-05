"use node";

import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { internal as _internal, api as _api } from "./_generated/api";
import { chainedModel, volumeChain } from "./geminiModels";
import { extractKenyanPhoneLoose, extractKenyanLocation } from "./commentConversation";
import { whatsappLinkFrom } from "./postCopyPolicy";
import { publicAppUrl } from "./publicUrl";
import { resolveTier } from "./miniAi";
import {
  LIKER_DMS_PER_SWEEP,
  LIKERS_PER_POST,
  LIKE_POLL_DAYS,
  PREMIUM_USERS_PER_POLL,
  POSTS_PER_USER_PER_POLL,
  buildLikerFollowupDm,
  buildLikerIntroDm,
  classifyLikerReply,
  isQuietHoursNairobi,
  LIKE_REPLY_RULES,
  LIKE_DM_PER_DAY_HOURS,
} from "./likeLeadsPolicy";

// Pure policy re-exports (tests + other modules import from the policy file).
export {
  LIKER_DMS_PER_SWEEP,
  LIKERS_PER_POST,
  LIKE_POLL_DAYS,
  LIKE_LEAD_DEDUPE_DAYS,
  LIKE_LEAD_STALE_HOURS,
  PREMIUM_USERS_PER_POLL,
  POSTS_PER_USER_PER_POLL,
  buildLikerIntroDm,
  classifyLikerReply,
  isLikerRefusal,
  asksForOurNumber,
  isQuietHoursNairobi,
  LIKE_REPLY_RULES,
} from "./likeLeadsPolicy";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as igEngagement.ts / messengerBot.ts.
const internal = _internal as any;

/**
 * LIKE-TO-CUSTOMER ENGINE — a PREMIUM-ONLY benefit (owner's mandate).
 *
 * Likes are far more common than comments, so they are the biggest untapped
 * audience. This engine turns them into customers:
 *
 *   1. POLL     — Facebook is the ONLY platform whose API exposes who liked a
 *                 post (IG/TikTok never expose likers; on those platforms the
 *                 comment engine covers the same job). The poller walks the
 *                 premium distributors' recent Facebook system posts with a
 *                 paginate cursor (fair + scale-safe) and reads the likers.
 *   2. DM       — every liker who was never DM'd gets ONE message (the owner's
 *                 exact copy, buildLikerIntroDm) with the WhatsApp link and the
 *                 online store link. The sweep sends at most two DMs per run
 *                 (a natural human cadence) and the dmLedger anti-spam cap
 *                 still applies — never a burst, never spammy.
 *   3. REPLY    — when the liker answers, the AI answers from the catalog
 *                 ONLY. If it doesn't know: NO GUESSING — it says "please let
 *                 me confirm", the lead is flagged and shipped to the
 *                 distributor's WhatsApp immediately.
 *   4. PHONES   — the AI tries to find/capture the liker's number ONCE (never
 *                 spams, never forces). If they refuse, say they can't share
 *                 it, or say they will call US instead — that decision is
 *                 respected and never asked again. If THEY ask for OUR number,
 *                 the smart flip: "share yours and we call you right away".
 *   5. CONVERT  — a captured phone flips the lead to converted and pages the
 *                 distributor with product + phone + location.
 */

// ─── Tunables ───────────────────────────────────────────────────────────────


// ─── The owner's exact intro DM + reply policy ─────────────────────────────
// Pure definitions live in likeLeadsPolicy.ts (unit-tested, no Convex deps);
// they are imported above and re-exported for backward compatibility.
export type { LikerReplyDecision } from "./likeLeadsPolicy";

// ─── Live tier gate ─────────────────────────────────────────────────────────

/**
 * The Mini AI rule: the plan is re-resolved LIVE on every single step, from
 * the users table via the shared resolveTier (never cached, never trusted).
 */
async function tierFor(ctx: any, userId: string): Promise<"free" | "basic" | "premium"> {
  const user = await ctx.runQuery(_internal.users.getById, { userId });
  return resolveTier(user ?? {}, Date.now());
}

// ─── Poller: read likers of premium posts → pending leads ───────────────────

/**
 * Every 20 minutes: walk premium distributors' recent Facebook system posts
 * with a paginate cursor and record unseen likers as pending like-lead rows.
 * The cursor makes the walk fair and scale-safe at any user count.
 */
export const cronPollLikes = internalAction({
  args: {},
  handler: async (ctx) => {
    let scanned = 0;
    let newLikers = 0;
    let premiumSeen = 0;
    // Continue from the stored cursor until we've scanned the target number
    // of premium users or the whole user table is done (then it wraps).
    for (let hop = 0; hop < 40 && premiumSeen < PREMIUM_USERS_PER_POLL; hop++) {
      const step = await ctx.runAction(internal.likeLeads._pollPage, {});
      scanned += step.scanned;
      newLikers += step.newLikers;
      premiumSeen += step.premiumUsers;
      if (step.done) break;
    }
    return { scanned, newLikers, premiumSeen };
  },
});

export const _pollPage = internalAction({
  args: {},
  handler: async (ctx) => {
    const claimed = await ctx.runMutation(internal.likeLeadsStore._claimCursor, {});
    const page = (await ctx.runQuery(_internal.users.pageUsers as any, {
      // paginate() uses null for "start at the beginning", but pageUsers'
      // optional validator only accepts a string or undefined. Passing null
      // here used to fail every first poll (and every poll after a wrap).
      cursor: claimed.cursor ?? undefined,
      numItems: 400,
    })) as { page: any[]; continueCursor: string; isDone: boolean };

    const now = Date.now();
    const cutoff = now - LIKE_POLL_DAYS * 24 * 60 * 60 * 1000;
    let scanned = 0;
    let newLikers = 0;
    let premiumUsers = 0;

    for (const user of page.page) {
      if (premiumUsers >= PREMIUM_USERS_PER_POLL) break;
      // LIVE plan gate — a downgraded user is skipped in the same sweep.
      const tier = await tierFor(ctx, user._id);
      if (tier !== "premium") continue;
      premiumUsers++;

      const account = await ctx.runQuery(internal.likeLeadsStore._getNativeFbAccount, { userId: user._id });
      if (!account?.pageAccessToken) continue; // Zernio-only page: no liker API — skipped honestly

      const rows = await ctx.runQuery(internal.likeLeadsStore._recentFbPosts, {
        userId: user._id,
        cutoff,
        limit: POSTS_PER_USER_PER_POLL,
      });
      for (const post of rows) {
        try {
          const likers = await fetchLikers(post.facebookPostId, account.pageAccessToken);
          scanned++;
          for (const liker of likers) {
            if (!liker.id || liker.id === account.platformUserId) continue; // own page
            const created = await ctx.runMutation(internal.likeLeadsStore._recordLiker, {
              userId: user._id,
              likerId: liker.id,
              likerName: liker.name ?? null,
              postId: post._id,
              productName: post.productName ?? null,
            });
            if (created) newLikers++;
          }
          // Stamp only AFTER the likers are recorded: if a write throws or the
          // action is cut off, the post stays at the front of the rotation and
          // is re-read next poll instead of losing those likes for a cycle.
          await ctx.runMutation(internal.likeLeadsStore._stampPostPolled, {
            postId: post._id,
          });
        } catch (err) {
          console.warn("[like-leads] liker read failed:", err instanceof Error ? err.message : err);
        }
      }
    }

    const nextCursor = page.isDone ? null : page.continueCursor; // null = restart from the top
    await ctx.runMutation(internal.likeLeadsStore._saveCursor, {
      cursor: nextCursor,
      expectedUpdatedAt: claimed.updatedAt,
    });
    return { scanned, newLikers, premiumUsers, done: page.isDone };
  },
});

/** Facebook reactions → likers, following up to 3 pages per post. */
async function fetchLikers(
  postId: string,
  token: string,
): Promise<{ id: string; name?: string }[]> {
  const out: { id: string; name?: string }[] = [];
  let url: string | null =
    `https://graph.facebook.com/v18.0/${encodeURIComponent(postId)}/reactions` +
    `?access_token=${encodeURIComponent(token)}&limit=${LIKERS_PER_POST}&fields=id,name,type`;
  for (let p = 0; p < 3 && url; p++) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Graph ${res.status}`);
    const data = (await res.json()) as {
      data?: { id: string; name?: string }[];
      paging?: { next?: string };
    };
    out.push(...(data.data ?? []));
    url = data.paging?.next ?? null;
  }
  return out;
}

// ─── Cursor compare-and-swap (one poller walks at a time) ───────────────────

/** Insert one liker lead (deduped per user+liker, respecting refusals). */

// ─── DM sender: queue-claimed, anti-spam, ledgered ──────────────────────────

/** Marks stale pending leads failed so the queue never silts up. */

/**
 * Claims the next pending leads (FIFO) by flipping them to "queued" — the
 * single-writer queue lock: only the sweep flips pending→queued, so a liker
 * can never receive two intro DMs.
 */

async function sendNativeDm(token: string, recipientId: string, message: string): Promise<boolean> {
  try {
    const res = await fetch("https://graph.facebook.com/v18.0/me/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recipient: { id: recipientId },
        message: { text: message.slice(0, 640) },
        access_token: token,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function deliverDm(
  ctx: any,
  transport: {
    via: "native" | "zernio";
    pageAccessToken: string | null;
    zernioConnectionId: string | null;
    zernioAccountId?: string | null;
  } | null,
  recipientId: string,
  message: string,
): Promise<boolean> {
  if (!transport) return false;
  if (transport.via === "zernio" && transport.zernioConnectionId) {
    try {
      await ctx.runAction(_internal.zernioConnect._sendZernioDm, {
        connectionId: transport.zernioConnectionId,
        accountId: transport.zernioAccountId ?? "",
        recipientId,
        message,
      });
      return true;
    } catch {
      return false;
    }
  }
  if (transport.via === "native" && transport.pageAccessToken) {
    return sendNativeDm(transport.pageAccessToken, recipientId, message);
  }
  return false;
}

/**
 * Sends up to LIKER_DMS_PER_SWEEP intro DMs. Two per 5-minute sweep with the
 * cron cadence is the jitter — human-like, never a burst. A lead whose plan
 * is no longer premium fails instantly (the premium benefit stops dead).
 */
export const _dmQueuedLikers = internalAction({
  args: {},
  handler: async (ctx) => {
    const claimed = await ctx.runMutation(internal.likeLeadsStore._claimDue, { limit: LIKER_DMS_PER_SWEEP });
    let sent = 0;
    let skipped = 0;
    for (const lead of claimed) {
      // One bad lead must never abort the sweep: a thrown _sendLikerDm would
      // otherwise orphan every later claim in "queued" forever. The 7-day
      // stale sweep is the final backstop for this patch-to-failed path.
      try {
        const tier = await tierFor(ctx, lead.userId);
        if (tier !== "premium") {
          await ctx.runMutation(internal.likeLeadsStore._patchLead, {
            leadId: lead._id,
            patch: { status: "failed" },
          });
          skipped++;
          continue;
        }
        const ok = await ctx.runAction(internal.likeLeads._sendLikerDm, { leadId: lead._id });
        if (ok) sent++;
        else skipped++;
      } catch (err) {
        console.warn("[like-leads] DM sweep lead failed:", err instanceof Error ? err.message : err);
        try {
          await ctx.runMutation(internal.likeLeadsStore._patchLead, {
            leadId: lead._id,
            patch: { status: "failed" },
          });
        } catch {
          // patch failure itself must not abort the remaining claims
        }
        skipped++;
      }
    }
    return { sent, skipped, claimed: claimed.length };
  },
});

export const _sendLikerDm = internalAction({
  args: { leadId: v.id("likeLeads") },
  handler: async (ctx, args) => {
    const row = await ctx.runQuery(internal.likeLeadsStore._getLeadWithPost, { leadId: args.leadId });
    if (!row || !row.lead) return false;
    const lead = row.lead;

    // Anti-spam ledger: THE ONE-DM-PER-ACCOUNT-PER-DAY RULE (owner's) — the
    // like-kind gate blocks anything the account received in the last 24h,
    // whichever engine sent it, and still allows only one intro per product.
    const ledger = await ctx.runMutation(_internal.zernioConnect._checkDmLedger, {
      userId: lead.userId,
      commenterId: lead.likerId,
      productName: row.productName ?? null,
      kind: "likeIntro" as const,
    });
    if (!ledger.allowed) {
      // Already DMed this ACCOUNT today (the one-DM-per-day rule) or about
      // this product. That is a DELAY, not a drop: the owner's rule is that
      // every like gets its DM, so the lead returns to the queue and wakes
      // after the day cap instead of being marked "failed" forever.
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: {
          status: "pending",
          notBefore: Date.now() + LIKE_DM_PER_DAY_HOURS * 60 * 60 * 1000,
        },
      });
      return false;
    }

    // NEVER-CONTACT LEDGER (P0-6): an unsolicited intro DM must never reach
    // someone who demanded never-contact — on ANY product. "declined" is
    // permanent across the whole engine, which is exactly what they asked for.
    const optOut = await ctx.runQuery(internal.fbFollowUps.hasOptOut, {
      userId: lead.userId,
      commenterId: lead.likerId,
    });
    if (optOut) {
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: { status: "declined" },
      });
      return false;
    }

    // Links: WhatsApp + the premium online store.
    const store = await ctx.runQuery(_internal.igEngagement._getStoreByUser, { userId: lead.userId });
    // REAL chat link (normalised) + the owned origin, never a bare
    // "/store/slug" that only resolves inside our own tab.
    const waLink = whatsappLinkFrom(store?.whatsappNumber) ?? "";
    const storeUrl = store?.storeSlug
      ? `${publicAppUrl()}/store/${store.storeSlug}`
      : null;

    const dm = buildLikerIntroDm({
      likerName: lead.likerName ?? "there",
      productName: row.productName ?? lead.productName ?? null,
      waLink,
      storeUrl,
      distributorName: row.user?.name ?? undefined,
    });

    const transport = await ctx.runQuery(internal.likeLeadsStore._getTransport, {
      userId: lead.userId,
      platform: lead.platform,
    });
    const sent = await deliverDm(ctx, transport, lead.likerId, dm);
    if (!sent) {
      // Back to pending — retried next sweep; _markStale fails it after 7 days.
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: { status: "pending" },
      });
      return false;
    }
    await ctx.runMutation(_internal.zernioConnect._recordDmLedger, {
      userId: lead.userId,
      commenterId: lead.likerId,
      productName: row.productName ?? null,
      kind: "likeIntro" as const,
    });
    await ctx.runMutation(internal.likeLeadsStore._patchLead, {
      leadId: lead._id,
      patch: { status: "dmed", dmText: dm, dmedAt: Date.now(), notBefore: 0 },
    });
    return true;
  },
});

/** Public maintenance entry (crons): stale-sweep + DM sweep. */
export const cronDmLikers = internalAction({
  args: {},
  handler: async (ctx) => {
    await ctx.runMutation(internal.likeLeadsStore._markStale, {});
    return await ctx.runAction(internal.likeLeads._dmQueuedLikers, {});
  },
});

// ─── THE ONE FOLLOW-UP (owner's rule) ─────────────────────────────────────

/**
 * Day-2 cadence action: sends the ONE follow-up DM to a lead that got its
 * intro, stayed silent a full day, and never refused. The ledger's like-
 * followup kind enforces "once per product ever" and the 24h-only-after-
 * intro cadence — this action never has to be trusted.
 */
export const _sendLikerFollowup = internalAction({
  args: { leadId: v.id("likeLeads") },
  handler: async (ctx, args) => {
    const row = await ctx.runQuery(internal.likeLeadsStore._getLeadWithPost, { leadId: args.leadId });
    if (!row || !row.lead) return { sent: false as const, skipped: "gone" };
    const lead = row.lead;

    // The like-lead DM cadence is premium-only, live on every step.
    const tier = await tierFor(ctx, lead.userId);
    if (tier !== "premium") {
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: { status: "failed", followUpQueued: false },
      });
      return { sent: false as const, skipped: "not-premium" };
    }

    // Never to a refusal (honored forever) — and never past the ledger.
    const optOut = await ctx.runQuery(internal.fbFollowUps.hasOptOut, {
      userId: lead.userId,
      commenterId: lead.likerId,
    });
    if (optOut || lead.whatsappRefused) {
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: { status: "declined", followUpQueued: false },
      });
      return { sent: false as const, skipped: "opted-out" };
    }

    const gate = await ctx.runMutation(_internal.zernioConnect._checkDmLedger, {
      userId: lead.userId,
      commenterId: lead.likerId,
      productName: row.productName ?? null,
      kind: "likeFollowup" as const,
    });
    if (!gate.allowed) {
      // Something already touched this account in the last 24h (one DM per
      // account per day) or the follow-up already went out. Stand down —
      // the message budget for this product is spent.
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: { followUpQueued: false, followUpClaimedAt: Date.now() },
      });
      return { sent: false as const, skipped: "ledger-cap" };
    }

    // Quiet hours: the nudge waits for the morning rather than waking
    // anyone — the exact humility the distributor paging already keeps.
    if (isQuietHoursNairobi()) {
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: { followUpQueued: false, followUpClaimedAt: Date.now() },
      });
      return { sent: false as const, skipped: "quiet-hours" };
    }

    const store = await ctx.runQuery(_internal.igEngagement._getStoreByUser, { userId: lead.userId });
    const waLink = whatsappLinkFrom(store?.whatsappNumber) ?? "";
    const dm = buildLikerFollowupDm({
      likerName: lead.likerName ?? "there",
      productName: row.productName ?? lead.productName ?? null,
      waLink,
      distributorName: row.user?.name ?? undefined,
    });

    const transport = await ctx.runQuery(internal.likeLeadsStore._getTransport, {
      userId: lead.userId,
      platform: lead.platform,
    });
    const sent = await deliverDm(ctx, transport, lead.likerId, dm);
    if (!sent) {
      // Claim released — the retry stamp keeps the next sweep away for 2h.
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: { followUpQueued: false, followUpClaimedAt: Date.now() },
      });
      return { sent: false as const, skipped: "transport" };
    }
    await ctx.runMutation(_internal.zernioConnect._recordDmLedger, {
      userId: lead.userId,
      commenterId: lead.likerId,
      productName: row.productName ?? null,
      kind: "likeFollowup" as const,
    });
    // The ONE follow-up went out — stamped forever. No third message.
    await ctx.runMutation(internal.likeLeadsStore._patchLead, {
      leadId: lead._id,
      patch: {
        followUpSentAt: Date.now(),
        followUpQueued: false,
        messages: [...(lead.messages ?? []), { role: "ai" as const, message: dm, timestamp: Date.now() }],
      },
    });
    return { sent: true as const };
  },
});

/** Crons: claim + send follow-ups (a couple per run keeps the human cadence). */
export const cronFollowupLikers = internalAction({
  args: {},
  handler: async (ctx) => {
    const claimed = await ctx.runMutation(internal.likeLeadsStore._claimFollowupDue, {
      limit: LIKER_DMS_PER_SWEEP,
    });
    let sent = 0;
    for (const lead of claimed) {
      try {
        const res = await ctx.runAction(internal.likeLeads._sendLikerFollowup, { leadId: lead._id });
        if (res.sent) sent++;
      } catch (err) {
        console.warn("[like-leads] followup failed:", err instanceof Error ? err.message : err);
      }
    }
    return { claimed: claimed.length, sent };
  },
});

// ─── Reply brain: the liker answered the DM ─────────────────────────────────

/**
 * Called for every inbound DM whose sender is a known liker lead (routed from
 * the Zernio `message.received` lane and the native Messenger webhook).
 * Returns handled:false for strangers — the existing engines own those.
 */
export const processLikerReply = internalAction({
  args: {
    userId: v.id("users"),
    senderId: v.string(),
    text: v.string(),
    senderName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const lead = await ctx.runQuery(internal.likeLeadsStore._findLeadByLiker, {
      userId: args.userId,
      likerId: args.senderId,
    });
    if (!lead) return { handled: false as const };
    // LIVE TIER GATE (Mini AI rule): the like-lead brain is premium-only. A
    // user who downgraded after the lead was created must not keep receiving
    // premium DM handling — hand the conversation back to the standard
    // plan-appropriate engines instead.
    const tier = await tierFor(ctx, args.userId);
    if (tier !== "premium") return { handled: false as const };
    await ctx.runMutation(internal.likeLeadsStore._appendLikerMessage, {
      leadId: lead._id,
      message: args.text,
      senderName: args.senderName ?? null,
    });
    await ctx.runAction(internal.likeLeads._replyForLead, {
      leadId: lead._id,
      text: args.text,
    });
    return { handled: true as const };
  },
});

export const _replyForLead = internalAction({
  args: { leadId: v.id("likeLeads"), text: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.runQuery(internal.likeLeadsStore._getLeadWithPost, { leadId: args.leadId });
    if (!row || !row.lead) return { ok: false };
    const lead = row.lead;

    const { decision, smartFlip } = classifyLikerReply(args.text, {
      alreadyRefused: lead.whatsappRefused === true,
    });
    const phone = extractKenyanPhoneLoose(args.text);
    const location = extractKenyanLocation(args.text);

    // DECLINED: they refused contact or the number — respect it forever (RULE).
    if (decision === "declined") {
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: {
          status: "declined",
          whatsappRefused: true,
          escalation: lead.escalation === "needs_confirmation" ? "needs_confirmation" : "closed",
        },
      });
      return { ok: true, decision };
    }

    // PHONE CAPTURED → converted; the distributor closes personally.
    // escalation stays needs_confirmation until the WhatsApp page actually
    // lands: a quiet-hours deferral or a failed page must be re-fired by
    // cronEscalateFlagged, never silently lost (owner's mandate).
    if (phone) {
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: {
          status: "converted",
          phone,
          ...(location ? { location } : {}),
          escalation: "needs_confirmation",
        },
      });
      await ctx.runAction(internal.likeLeads._shipToDistributor, {
        leadId: lead._id,
        reason: "phone",
      });
      return { ok: true, decision: "converted" as const };
    }

    // Build the catalog-grounded AI reply.
    let reply = "";
    let mustFlag = decision === "confirm_flag";
    try {
      const apiKey = process.env.GOOGLE_API_KEY;
      if (!apiKey) throw new Error("GOOGLE_API_KEY not configured");
      const model = chainedModel(volumeChain(), { temperature: 0.8, maxOutputTokens: 180 });
      const products: any[] = await ctx.runQuery(_api.products.list as any);
      const productContext = (products || [])
        .slice(0, 30)
        .map((p: any) =>
          `- ${p.name}${p.category ? ` (${p.category})` : ""}: ${(p.benefits || []).join(", ")}` +
          `${p.usage ? ` | Usage: ${p.usage}` : ""}${p.price ? ` | Price: ${p.price}` : ""}`,
        )
        .join("\n");
      const store = await ctx.runQuery(_internal.igEngagement._getStoreByUser, { userId: lead.userId });
      const waLink = whatsappLinkFrom(store?.whatsappNumber) ?? "";
      const storeUrl = store?.storeSlug ? `${publicAppUrl()}/store/${store.storeSlug}` : null;
      const product = row.productName ?? lead.productName ?? "the product";
      const transcript = ((lead.messages ?? []) as any[])
        .slice(-10)
        .map((m) => `${m.role === "liker" ? "CUSTOMER" : "YOU"}: ${m.message}`)
        .join("\n");

        // AI COST GUARD — refuse to spend past the budget (kill switch / daily caps),
        // then record the attempted call (conservative: failures still count).
        await ctx.runQuery(internal.aiBudget.preflightGate, { userId: (args as any).userId ?? undefined });
        await ctx.runMutation(internal.aiBudget.recordSpend, { userId: (args as any).userId ?? undefined, calls: 1 });
      const result = await Promise.race([
        model.generateContent({
          contents: [{
            role: "user",
            parts: [{
              text: `You are ${row.user?.name ?? "a warm Kenyan supplement seller"} continuing a PRIVATE DM with someone who liked your post about ${product}.

${LIKE_REPLY_RULES}

PRODUCT KNOWLEDGE (the ONLY source of product facts):
${productContext || "(no catalog loaded — say you'll confirm)"}

LINKS: WhatsApp: ${waLink || "(none)"} | Online store: ${storeUrl ?? "(none — do not mention one)"}
${lead.phoneAskedAt ? "PHONE WAS ALREADY ASKED ONCE — never ask again." : "You may ask for their number ONCE, gently, at the right moment."}
${smartFlip ? "THE CUSTOMER ASKED FOR OUR NUMBER — do NOT give it. Use the smart flip: ask for THEIR number so we call them right away." : ""}
${lead.whatsappRefused ? "THIS CUSTOMER ALREADY DECLINED TO SHARE THEIR NUMBER OR TALK — stay warm, never ask for anything again." : ""}

CONVERSATION SO FAR:
${transcript}

Return ONLY the message text, nothing else.`,
            }],
          }],
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 20_000)),
      ]);
      reply = result.response.text()?.trim() ?? "";
      // The AI's honest uncertainty (it was told to say "let me confirm").
      if (/let me (confirm|check)|ngoja nikucheki|nitakucheki|let me check/i.test(reply)) mustFlag = true;
    } catch (err) {
      console.warn("[like-leads] AI failed:", err instanceof Error ? err.message : err);
    }

    // Deterministic fallbacks — the conversation never dead-ends.
    if (!reply) {
      if (smartFlip) {
        reply = `Sure thing 😊 share your number and we call you right away — faster than typing!`;
      } else if (mustFlag) {
        reply = `Please let me confirm that for you — I'll get back to you shortly 🙏`;
      } else {
        const store = await ctx.runQuery(_internal.igEngagement._getStoreByUser, { userId: lead.userId });
        // No usable number → NO link. "https://wa.me/" is a dead tap, not a CTA.
        const waLink = whatsappLinkFrom(store?.whatsappNumber);
        reply = waLink
          ? `Hi! I can arrange ${row.productName ?? lead.productName ?? "it"} for you — pay on delivery, countrywide. WhatsApp me: ${waLink} 😊`
          : `Hi! I can arrange ${row.productName ?? lead.productName ?? "it"} for you — pay on delivery, countrywide. Send me your number here and I'll call you 😊`;
      }
    }

    const transport = await ctx.runQuery(internal.likeLeadsStore._getTransport, { userId: lead.userId });
    const sent = await deliverDm(ctx, transport, lead.likerId, reply);
    if (!sent) {
      // The liker DID reply — the lead is an ACTIVE conversation, never
      // "failed". Keep "replied" (recovered on their next message); if the
      // AI had to flag, still arm the escalation so cronEscalateFlagged
      // pages the distributor instead of silently dropping the flag (RULE).
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: {
          status: "replied",
          escalation: mustFlag ? "needs_confirmation" : (lead.escalation ?? "none"),
        },
      });
      await ctx.runMutation(internal.likeLeadsStore._appendAiMessage, { leadId: lead._id, message: reply });
      return { ok: false, decision };
    }
    await ctx.runMutation(internal.likeLeadsStore._appendAiMessage, { leadId: lead._id, message: reply });
    await ctx.runMutation(internal.likeLeadsStore._patchLead, {
      leadId: lead._id,
      patch: {
        status: "replied",
        ...(smartFlip || (!lead.phoneAskedAt && /number|namba|simu/i.test(reply))
          ? { phoneAskedAt: Date.now() }
          : {}),
        ...(location ? { location } : {}),
        escalation: mustFlag ? "needs_confirmation" : lead.escalation ?? "none",
      },
    });

    // THE RULE: AI doesn't know → "please let me confirm" → flag + ship NOW.
    if (mustFlag) {
      await ctx.runAction(internal.likeLeads._shipToDistributor, {
        leadId: lead._id,
        reason: "needs_confirmation",
      });
    }
    return { ok: true, decision, mustFlag };
  },
});

// ─── Escalation: page the distributor via WhatsApp ──────────────────────────

/**
 * Ships a flagged/converted like-lead to the distributor's WhatsApp with
 * product, phone, location and the DM context. Quiet-hours aware: flagged
 * leads are re-paged by cronEscalateFlagged until the page lands.
 */
export const _shipToDistributor = internalAction({
  args: {
    leadId: v.id("likeLeads"),
    reason: v.union(v.literal("needs_confirmation"), v.literal("phone")),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; deferred?: boolean; reason?: string; error?: string }> => {
    const row = await ctx.runQuery(internal.likeLeadsStore._getLeadWithPost, { leadId: args.leadId });
    if (!row || !row.lead) return { ok: false };
    const lead = row.lead;

    const distributorNumber = row.user?.whatsappNumber ?? null;
    if (!distributorNumber) return { ok: false, reason: "no_distributor_number" };
    if (isQuietHoursNairobi()) {
      // Never paged at night, never lost — the escalation cron re-fires this.
      return { ok: false, deferred: true };
    }

    const first = (lead.likerName ?? "A liker").split(" ")[0];
    const product = row.productName ?? lead.productName ?? "your product";
    const conv = ((lead.messages ?? []) as any[])
      .slice(-6)
      .map((m) => `${m.role === "liker" ? "They" : "You"}: ${m.message}`)
      .join("\n")
      .slice(0, 900);
    const header =
      args.reason === "phone"
        ? `🎉 *HOT LIKE-LEAD — ${first} shared their number!*\n`
        : `🔔 *LIKE-LEAD NEEDS YOUR CONFIRMATION*\n`;
    const body =
      header +
      `They liked your post on *${product}* and replied.\n` +
      (lead.phone ? `📞 Number: ${lead.phone}\n` : "") +
      (lead.location ? `📍 Area: ${lead.location}\n` : "") +
      `💬 DM conversation (most recent last):\n${conv}\n\n` +
      `Open the DM on your page and close the sale.`;
    const res = await ctx.runAction(_internal.waRouter.sendWhatsApp, {
      to: distributorNumber,
      body,
    });
    if (res.ok) {
      await ctx.runMutation(internal.likeLeadsStore._patchLead, {
        leadId: lead._id,
        patch: {
          escalation: "closed",
          ...(args.reason === "phone" ? { status: "converted" } : { status: "flagged" }),
        },
      });
      return { ok: true };
    }
    return { ok: false, error: res.error };
  },
});

/** Re-pages flagged leads (and quiet-hours deferrals) until shipped. */
export const cronEscalateFlagged = internalAction({
  args: {},
  handler: async (ctx) => {
    const flagged = await ctx.runQuery(internal.likeLeadsStore._listFlagged, { limit: 25 });
    let shipped = 0;
    for (const lead of flagged) {
      const res = await ctx.runAction(internal.likeLeads._shipToDistributor, {
        leadId: lead._id,
        reason: lead.status === "converted" ? "phone" : "needs_confirmation",
      });
      if (res.ok) shipped++;
    }
    return { considered: flagged.length, shipped };
  },
});
