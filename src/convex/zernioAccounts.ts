import { v } from "convex/values";
import { internalMutation, internalAction } from "./_generated/server";
import { internal as _internal, api as _api } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as sms.ts / messengerBot.ts / storeAI.ts / igEngagement.ts.
const internal = _internal as any;
const api = _api as any;
import { GoogleGenerativeAI } from "@google/generative-ai";
import { extractKenyanPhoneLoose, extractKenyanLocation, buildNoWhatsAppDmReply } from "./commentConversation";
import { linkPhoneToPerson, noteCaseAConversion, normalizeKenyanPhone } from "./followUpIdentity";
import { whatsappLinkFrom } from "./postCopyPolicy";
import { publicAppUrl } from "./publicUrl";

/**
 * ZERNIO ACCOUNT ROWS + INCOMING-DM EVENTS (three-platform parity).
 *
 * Why this file exists: the schema's zernioAccounts table always allowed
 * platform "tiktok", but the original _upsertAccount args validator accepted
 * only instagram|facebook — so ticking a TikTok account during connect threw
 * a Convex ValidatorError and the account was never persisted. Every TikTok
 * webhook event was then dropped with account_not_active, which silently
 * disabled the entire TikTok lane (posting quota worked, replies never came).
 *
 * This module is the single source of truth for:
 *   1. _upsertAccountAny        — account-row upsert for ALL three platforms.
 *   2. _updateThreadByCommenter — find/patch an IG thread by commenter id.
 *   3. _processIncomingDm       — the LIVE DM conversation brain: catalog-
 *      grounded AI replies, no-WhatsApp → call offer, location capture,
 *      phone → converted (Case A) + follow-up cancellation.
 *
 * A customer DM is ALWAYS a live human conversation:
 *   • Phone shared → thread flips to converted (CASE A): the distributor
 *     closes personally; the lead flows to the 3-hour WhatsApp digest.
 *   • Any customer DM cancels every pending follow-up (IG + FB) so the AI
 *     never talks over the customer.
 *   • Every product fact comes from the distributor's uploaded catalog — the
 *     AI never invents prices, specs, dosages or medical claims.
 *   • No WhatsApp? Never push them to download it — offer a phone call.
 * Outgoing echoes of the bot's own messages never reach this handler (the
 * webhook dispatch filters on direction === "incoming").
 */

export const _upsertAccountAny = internalMutation({
  args: {
    userId: v.id("users"),
    connectionId: v.id("zernioConnections"),
    zernioAccountId: v.string(),
    platformUserId: v.string(),
    platform: v.union(v.literal("instagram"), v.literal("facebook"), v.literal("tiktok")),
    username: v.string(),
    displayName: v.optional(v.string()),
    isActive: v.boolean(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("zernioAccounts")
      .withIndex("by_account", (q) => q.eq("connectionId", args.connectionId).eq("zernioAccountId", args.zernioAccountId))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, { ...args });
      return existing._id;
    }
    return await ctx.db.insert("zernioAccounts", args);
  },
});

export const _updateThreadByCommenter = internalMutation({
  args: {
    userId: v.id("users"),
    commenterId: v.string(),
    phone: v.optional(v.string()),
    location: v.optional(v.string()),
    lastAiReply: v.optional(v.string()),
    messagesAppend: v.optional(v.array(v.object({
      role: v.union(v.literal("customer"), v.literal("ai")),
      message: v.string(),
      timestamp: v.number(),
    }))),
    status: v.optional(v.union(v.literal("active"), v.literal("converted"), v.literal("lost"))),
  },
  handler: async (ctx, args) => {
    const thread = await ctx.db
      .query("igInterestThreads")
      .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
      .first();
    if (!thread) return { ok: false as const };
    // ONE PERSON, ONE CAP (P1-10): the DM is where numbers are collected, so
    // this is the moment a commenter becomes a phone-keyed person. Link it
    // BEFORE anything else can happen to the thread.
    if (normalizeKenyanPhone(args.phone)) {
      await linkPhoneToPerson(ctx, {
        userId: args.userId,
        phone: args.phone ?? null,
        commenterId: args.commenterId,
      });
    }
    await ctx.db.patch(thread._id, {
      ...(args.phone !== undefined ? { phone: args.phone } : {}),
      // CONSENT (P2-4): the DM is where the notice-carrying ask went out, so
      // the first number captured here stamps the retention clock.
      ...(args.phone && !thread.phoneConsentAt ? { phoneConsentAt: Date.now() } : {}),
      ...(args.location !== undefined ? { location: args.location } : {}),
      ...(args.lastAiReply !== undefined ? { lastAiReply: args.lastAiReply } : {}),
      ...(args.messagesAppend && args.messagesAppend.length > 0
        ? { messages: [...(thread.messages ?? []), ...args.messagesAppend].slice(-60) }
        : {}),
      ...(args.status !== undefined ? { status: args.status } : {}),
      updatedAt: Date.now(),
    });
    // CASE A (P1-11): the thread just became a close. Credit the ladder rung
    // that was in flight, so per-product rung re-ordering has real signal.
    if (args.status === "converted") {
      await noteCaseAConversion(ctx, {
        userId: args.userId,
        threadId: thread._id,
        commenterId: args.commenterId,
        productName: thread.productName ?? null,
      });
    }
    return { ok: true as const };
  },
});

/**
 * CUSTOMER DM REPLY HANDLER — Zernio `message.received` (direction: incoming).
 * The DM is where numbers and locations are collected (never in public
 * comments) and where the deal is arranged. Delivery: Zernio DM — never a
 * public comment reply.
 */
export const _processIncomingDm = internalAction({
  args: {
    userId: v.id("users"),
    senderId: v.string(),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const phone = extractKenyanPhoneLoose(args.text);
    const location = extractKenyanLocation(args.text);

    // No WhatsApp / wants a call — offer to take their number and call them.
    const wantsCall = /\b(no whatsapp|hakuna whatsapp|sina whatsapp|haven't whatsapp|dont have whatsapp|don't have whatsapp|no wa|sipati whatsapp|call me|nitie simu|kupigia simu|nikupigie)\b/i.test(args.text);

    // 1) Phone captured → CASE A: converted, the distributor closes personally.
    if (phone) {
      const threadRow = await ctx.runQuery(internal.igEngagement._getThread, {
        userId: args.userId,
        commenterId: args.senderId,
      });
      await ctx.runMutation(internal.zernioAccounts._updateThreadByCommenter, {
        userId: args.userId,
        commenterId: args.senderId,
        phone,
        ...(location ? { location } : {}),
        messagesAppend: [{ role: "customer" as const, message: args.text, timestamp: now }],
        status: "converted",
      });
      await ctx.runMutation(internal.followUps.cancelForCommenter, { userId: args.userId, commenterId: args.senderId });
      await ctx.runMutation(internal.fbFollowUps.cancelForCommenter, { userId: args.userId, commenterId: args.senderId });
      // CASE 1 (owner's rule): the number lands in the distributor's 3-hour
      // WhatsApp batch — with name, product, location and the score.
      try {
        await ctx.runMutation(internal.igEngagement._upsertLead, {
          userId: args.userId,
          commenterId: args.senderId,
          commenterName: threadRow?.commenterName ?? "friend",
          productName: threadRow?.productName ?? null,
          message: args.text,
          interestScore: 95,
          stage: "phone_shared",
          phone,
          ...(location ? { location } : {}),
          platform: (threadRow?.platform as "instagram" | "facebook" | "tiktok" | undefined) ?? "instagram",
        });
      } catch {
        // Digest forwarding must never break the DM flow.
      }
      // CASE 1 confirmed: phone captured → forwarded as a phone_shared lead.
      return { ok: true, phoneCaptured: true, leadForwarded: "phone_shared" as const };
    }

    // 2) Cancel pending follow-ups — a live conversation takes over now.
    await ctx.runMutation(internal.followUps.cancelForCommenter, { userId: args.userId, commenterId: args.senderId });
    await ctx.runMutation(internal.fbFollowUps.cancelForCommenter, { userId: args.userId, commenterId: args.senderId });

    // 3) Generate the catalog-grounded reply from the thread state.
    const thread = await ctx.runQuery(internal.igEngagement._getThread, {
      userId: args.userId,
      commenterId: args.senderId,
    });
    const history = [
      ...((thread?.messages ?? []) as { role: "customer" | "ai"; message: string; timestamp: number }[]),
      { role: "customer" as const, message: args.text, timestamp: now },
    ];
    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: args.userId });
    const tier: "premium" | "basic" = access?.unlocked ? "premium" : "basic";

    let reply = "";
    try {
      // Catalog knowledge (the distributor's uploaded products + AI sync).
      const products: any[] = await ctx.runQuery(api.products.list as any);
      const productContext = (products || [])
        .slice(0, 30)
        .map((p: any) =>
          `- ${p.name}${p.category ? ` (${p.category})` : ""}: ${(p.benefits || []).join(", ")}` +
          `${p.usage ? ` | Usage: ${p.usage}` : ""}${p.price ? ` | Price: ${p.price}` : ""}`,
        )
        .join("\n");
      const store = await ctx.runQuery(internal.igEngagement._getStoreByUser, { userId: args.userId });
      // Case 4: the distributor's own screening price for the DM brain too.
      // MANDATORY IDENTITY: the DM brain also answers to the signup name.
      let screeningFeeDm: string | undefined;
      let ownerNameDm: string | undefined;
      let ownerNumberDm: string | undefined;
      try {
        const ownerDm = await ctx.runQuery(internal.users.getById, { userId: args.userId });
        screeningFeeDm = ownerDm?.screeningFee ?? undefined;
        ownerNameDm = ownerDm?.name ?? undefined;
        ownerNumberDm = (ownerDm as any)?.whatsappNumber ?? undefined;
      } catch {
        // optional
      }
      // REAL chat link — shop number, else the signup number, normalised
      // ("0722…" → 254722…) so the customer taps into a live chat.
      const waLink = whatsappLinkFrom(store?.whatsappNumber, ownerNumberDm) ?? "";
      const storeUrl = tier === "premium" && store?.storeSlug ? `${publicAppUrl()}/store/${store.storeSlug}` : null;

      const transcript = history.slice(-10)
        .map((m) => `${m.role === "customer" ? "CUSTOMER" : "YOU"}: ${m.message}`)
        .join("\n");

      // MAIN BOOK for THIS message (owner's rule — the DM brain must
      // understand English AND Swahili): the book's own condition→product
      // pairings for what the customer just described. Fail-open.
      let dmBookBlock = "";
      try {
        const dmBook = await ctx.runQuery(internal.mainBookKnowledge.getMainBookKnowledgeBlock, {
          message: args.text,
        });
        if (dmBook) dmBookBlock = `\nMAIN BOOK (the owner's book — its product pairings for the customer's condition WIN over your own judgement; quote its wording, never go outside it):\n${dmBook}\n`;
      } catch {
        dmBookBlock = "";
      }

      const apiKey = process.env.GOOGLE_API_KEY;
      if (!apiKey) throw new Error("GOOGLE_API_KEY not configured");
      const genAI = new GoogleGenerativeAI(apiKey);
      const model = genAI.getGenerativeModel({
        model: "gemini-3.8-flash",
        generationConfig: { temperature: 0.8, maxOutputTokens: 180 },
      });
        // AI COST GUARD — refuse to spend past the budget (kill switch / daily caps),
        // then record the attempted call (conservative: failures still count).
        await ctx.runQuery(internal.aiBudget.preflightGate, { userId: (args as any).userId ?? undefined });
        await ctx.runMutation(internal.aiBudget.recordSpend, { userId: (args as any).userId ?? undefined, calls: 1 });
      const result = await Promise.race([
        model.generateContent({
          contents: [{
            role: "user",
            parts: [{
              text: `You are a warm Kenyan supplement seller continuing a PRIVATE DM conversation (1-on-1, not public). The customer messaged you directly.

YOUR NAME (MANDATORY): ${ownerNameDm ? `You are ${ownerNameDm}. If anyone asks your name, that is the name you give — ${ownerNameDm}. NEVER say you are AI, a bot, or an assistant; you are the seller.` : `Never say you are AI, a bot, or an assistant — you are the seller.`}

GOAL: sweet-talk them to buy and ARRANGE the order — gather their delivery LOCATION and (if not yet shared) their PHONE NUMBER so you can call them.
ASK-ONCE RULE: if their location or number already appears in the conversation above, NEVER ask for it again — confirm it and arrange delivery. Ask for each detail at most once, ever.

PRODUCT KNOWLEDGE (from the distributor's catalog — your ONLY source of product facts):
${productContext || "(no catalog loaded — be honest that you'll confirm details)"}
${dmBookBlock}

CONVERSATION SO FAR:
${transcript}

RULES:
- 1-3 short sentences, human, warm. Match their language (Sheng/Swahili if they used it).
- Answer their exact question first, then move the sale one step forward.
- Product facts ONLY from the catalog above. If it's not there: "ngoja nikucheki" — never invent prices, dosages, specs or medical claims.
- PLAN LINKS: ${tier === "premium"
  ? `premium distributor — you may share the WhatsApp link ${waLink} AND the online store ${storeUrl ?? ""}.`
  : `basic distributor — share ONLY the WhatsApp link ${waLink}. NEVER mention an online store or website.`}
- If they have no WhatsApp: never tell them to download it. Offer to CALL them instead and ask for their number (DM is private, so it is safe here).
- If they shared their location or number already, confirm it warmly and arrange delivery (pay on delivery, countrywide).
- SCREENING: if their situation needs several products, do NOT dump a list — recommend one full body screening with us${screeningFeeDm ? ` and state the price: ${screeningFeeDm}` : " (say you will confirm the price — never invent one)"}. WhatsApp link above books it.

Return ONLY the message text, nothing else.`,
            }],
          }],
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 20_000)),
      ]);
      reply = result.response.text()?.trim() ?? "";
      // Defense in depth: non-premium DMs never carry a store link.
      if (tier !== "premium") reply = reply.replace(/https?:\/\/\S+/gi, (m) => m.includes("wa.me") ? m : "");
    } catch (err) {
      console.warn("[dm-brain] AI reply failed, using fallback:", err instanceof Error ? err.message : err);
    }

    // Deterministic fallback so the conversation never dead-ends.
    if (!reply) {
      const first = (thread?.commenterName ?? "friend").split(" ")[0];
      const product = thread?.productName ?? "the product";
      reply = wantsCall
        ? buildNoWhatsAppDmReply(first)
        : `Hey ${first}! About ${product} — I can arrange delivery for you (pay on delivery). Where are you located? 😊`;
    }

    // 4) Deliver via Zernio DM (DM-only — never a public comment).
    try {
      const accounts = await ctx.runQuery(internal.zernioConnect._listAccountsByUser, { userId: args.userId });
      const account = (accounts as any[]).find((a) => a.isActive);
      if (account) {
        await ctx.runAction(internal.zernioConnect._sendZernioDm, {
          connectionId: account.connectionId,
          accountId: account.zernioAccountId,
          recipientId: args.senderId,
          message: reply,
        });
      }
    } catch (err) {
      console.warn("[dm-brain] DM send failed:", err instanceof Error ? err.message : err);
    }

    // 5) Record the exchange on the thread (+ location capture, + lead score).
    await ctx.runMutation(internal.zernioAccounts._updateThreadByCommenter, {
      userId: args.userId,
      commenterId: args.senderId,
      ...(location ? { location } : {}),
      lastAiReply: reply.slice(0, 280),
      messagesAppend: [
        { role: "customer" as const, message: args.text, timestamp: now },
        { role: "ai" as const, message: reply.slice(0, 300), timestamp: Date.now() },
      ],
    });
    try {
      await ctx.runMutation(internal.igEngagement._upsertLead, {
        userId: args.userId,
        commenterId: args.senderId,
        commenterName: thread?.commenterName ?? "friend",
        productName: thread?.productName ?? null,
        message: args.text,
        interestScore: Math.max(thread?.interestScore ?? 0, wantsCall ? 70 : 60),
        stage: thread?.stage ?? "asked_price",
        ...(location ? { location } : {}),
        platform: (thread?.platform as "instagram" | "facebook" | "tiktok" | undefined) ?? "instagram",
      });
    } catch {
      // Lead bookkeeping must never break the conversation.
    }
    return { ok: true, phoneCaptured: false };
  },
});
