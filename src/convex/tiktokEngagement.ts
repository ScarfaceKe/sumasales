import { v } from "convex/values";
import { httpAction, internalAction, internalMutation, internalQuery, mutation } from "./_generated/server";
import { api as _api, internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as sms.ts / messengerBot.ts / storeAI.ts / igEngagement.ts.
const api = _api as any;
const internal = _internal as any;
import { getAuthUserId } from "@convex-dev/auth/server";
import { getQuotableKnowledge } from "./verifiedKnowledge";
import { chainedModel, volumeChain } from "./geminiModels";
import { describeError } from "../lib/friendlyErrors";
import { scrubStoreLinks } from "./posts";
import { extractKenyanPhone } from "./igEngagement";
import { publicAppUrl } from "./publicUrl";
import { rankBookChunks, buildBookGroundingBlock } from "./knowledgeBookPolicy";
import { detectEscalationNeed } from "./escalations";
import { buildCommentAcknowledgement } from "./commentReplyPolicy";
import {
  classifyInboundMessage,
  FIELD_SILENCE_TOKEN,
  buildFieldRelevanceRules,
} from "./relevancePolicy";

/**
 * TIKTOK INTEREST ENGINE — bridge side of the classic IG treatment.
 *
 * TikTok has NO official API for organic comments or DMs (the Business API is
 * ads-only; the Shop API is commerce-only). This engine therefore accepts
 * comment/DM events from ANY TikTok bridge a distributor runs (a self-hosted
 * scraper bridge, etc.) and applies the exact
 * same sweet-talk treatment as Instagram and Facebook:
 *
 *   event in → plan gate → AI classifies stage + interest 0-100 → natural
 *   reply out → thread persisted (platform "tiktok") → unified 3-hour
 *   WhatsApp report (📸 Instagram + 📘 Facebook + 🎵 TikTok in ONE message)
 *
 * The MANDATORY store-link lock applies identically: non-premium distributors
 * never get a store URL in any AI reply, and synced bridge keyword replies
 * deactivate entirely while the store is locked.
 */

const HUMAN_TOUCH_RULES = `
HOW YOU SOUND (CRITICAL):
- You are a real Kenyan supplement seller on TikTok. Warm, confident, brief.
- NEVER sound like a bot: no bullet lists in replies, no "As an AI", no corporate
  phrases, no exclamation-mark stacking, no repeating the product name 3 times.
- Match the commenter's language: Sheng/Swahili gets a natural Sheng/Swahili
  line. Otherwise casual Kenyan English.
- THEIR LANGUAGE, THEIR VIBE (owner's rule): reply in EXACTLY the language
  and mix the comment came in with. Pure Swahili in → pure Swahili out.
  Sheng in → a natural Sheng/English mix out (how Kenyans actually text).
  Pure English in → pure English out. Same vibe: mirror their formality,
  their emoji habit, their shortness — the reply must feel like it came
  from the person typing it, in the language the person typed in.
- SLANG RULE: Kenyan street language ("ushasoma", "nimekaza kwake", "hedi zangu
  zinauma", "nioneeshe", "sifee", "nachoa") is UNDERSTOOD, never declined — it is
  a real question or a real condition; answer from the book in their language.
- THEIR LENGTH, MIRRORED (owner's rule — MANDATORY): the reply's length
  follows THEIR message. A one-liner gets a one-to-two-line reply. A two- or
  three-line comment gets exactly that depth. A long comment (a real story,
  several questions, real detail) gets a long, substantive reply answering
  EVERYTHING they asked — never a two-line dismissal of a five-line
  message, and never an essay under a short "nice". Read how much they
  wrote, then match it.
- Ask at most ONE question per reply (two only when their long message left
  several unanswered).
- Move the conversation ONE stage at a time. Never pitch harder than their stage.
- Never make medical claims — "supports", "helps with" only.
- Subtly steer toward getting their phone number so you can call them —
  but only once the conversation has reached the offer stage.
- MATCH THEIR ENERGY (owner's rule): mirror the commenter's tone and
  pace. A short casual comment gets a short casual answer.
  An excited comment gets real warmth. A skeptical comment gets patience,
  honesty and zero defensiveness (doubt is a QUESTION, not an attack).
  A formal question gets a calm, composed answer. Read the person, then
  sound like them.
- MAKE THEM FEEL SAFE: acknowledge the worry FIRST (side effects, money,
  risk, honesty), answer it plainly with support-language, never rush them
  and never pressure. A person who feels safe stays; a person who feels
  pushed disappears. Curious non-buyers stay welcome — friendly, never
  lectured.
- NO ROBOT TELLS: no templates, no repeated greetings to the same person,
  no "Thanks for reaching out", no corporate perfect copy. They must feel
  they are talking to ONE real person who remembers them — the thread
  history below is exactly what that person remembers.
`;

const TT_STAGES = [
  "asked_price",
  "asked_benefits",
  "asked_how_to_take",
  "asked_availability",
  "asked_offer",
  "phone_shared",
] as const;
type TtStage = (typeof TT_STAGES)[number];

const TT_STAGE_HINTS: Record<TtStage, string> = {
  asked_price: "They asked the price. Answer it naturally, add one hook about the benefit, and ask a light question back (e.g. where they'd deliver to).",
  asked_benefits: "They asked what it does. Explain simply in one breath, no medical claims, then ask what they're hoping it helps with.",
  asked_how_to_take: "They asked usage. Give the dosage briefly and confidently, then ask if morning or evening works better for them.",
  asked_availability: "They asked if it's available. Confirm stock warmly and ask where to deliver.",
  asked_offer: "They're negotiating/considering. Mention the current offer (pay on delivery, delivery countrywide), then invite them to leave their number so you can call and arrange everything.",
  phone_shared: "They shared a phone number. Confirm warmly you'll call them, thank them, keep it very short.",
};

/** Kenyan location detection — same list as the IG engine's report. */
const KE_LOCATIONS = /\b(nairobi|mombasa|kisumu|nakuru|eldoret|thika|malindi|kakamega|meru|nyeri|kitengela|ngong|ruaka|kikuyu|kiambu|machakos|embu|kericho|bungoma|kilifi|garissa|kibera|umoja|embakasi|kasarani|roysambu|zimmerman|south b|south c|langata|lavington|karen|kilimani|westlands|runda|syokimau|ngara|pangani|donholm|buru buru|mathare|kawangware)\b/i;

// ─── Bridge webhook: comment/DM received → AI reply + thread upsert ─────────

export const handleTikTokBridgeEvent = httpAction(async (ctx, request) => {
  const secret = process.env.TIKTOK_BRIDGE_WEBHOOK_SECRET;
  if (!secret) {
    return new Response(JSON.stringify({ error: "Webhook not configured" }), { status: 503 });
  }

  const raw = await request.text();
  const signature = request.headers.get("X-TikTok-Bridge-Signature") ?? "";
  const valid = await verifyHmac(raw, signature, secret);
  if (!valid) {
    return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 401 });
  }

  let event: {
    type?: string; // "comment.received" | "dm.received"
    workspaceRef?: string; // Sumasales userId
    commenterId?: string;
    commenterName?: string;
    message?: string;
    productName?: string;
  };
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response(JSON.stringify({ error: "Bad JSON" }), { status: 400 });
  }
  if (
    !event.workspaceRef ||
    !event.commenterId ||
    !event.message ||
    !["comment.received", "dm.received"].includes(event.type ?? "")
  ) {
    return new Response(JSON.stringify({ ok: true, ignored: true }));
  }

  // Look up existing thread (same commenter + same distributor, tiktok).
  const existing = await ctx.runQuery(internal.tiktokEngagement._getThread, {
    userId: event.workspaceRef,
    commenterId: event.commenterId,
  });

  // Capture location when the commenter shares one (for the WhatsApp reports).
  const locationMatch = event.message.match(KE_LOCATIONS);
  const capturedLocation = locationMatch ? locationMatch[0] : undefined;

  // ═══ OWNER'S RELEVANCE RULE — deterministic field silence ═══
  // Off-topic messages ("I love you", "it's AI made", bare greetings, spam)
  // get NO response at all: no AI call, no reply, no lead score inflation.
  let relevanceBlocked = false;
  try {
    let catalogNames: string[] = [];
    try {
      const catalog = await ctx.runQuery(api.products.list);
      catalogNames = (catalog ?? []).map((p: any) => p.name as string);
    } catch {
      // Catalog read is best-effort; the classifier still works on intent words.
    }
    const priorCustomerMsgs = ((existing?.messages ?? []) as { role: string }[]).some(
      (m) => m.role === "customer",
    );
    const verdict = classifyInboundMessage(event.message, {
      catalogProductNames: catalogNames,
      hasProductContext: !!event.productName,
      hasAnyPriorCustomerMessage: priorCustomerMsgs,
    });
    // Only a clearly relevant message is answered: greetings and off-topic
    // noise alike stay silent on the field lane.
    if (verdict !== "relevant") {
      relevanceBlocked = true;
    }
  } catch {
    // Gate failure must never break the lane — the AI prompt layer still applies.
  }
  if (relevanceBlocked) {
    // COMPULSORY REPLY (owner's rule): off-topic skips the AI, not the
    // customer — the deterministic ack goes back to the bridge.
    return new Response(
      JSON.stringify({
        ok: true,
        reply: buildCommentAcknowledgement({
          message: event.message,
          kind: "off_topic",
          productName: event.productName ?? existing?.productName ?? null,
        }),
        acked: "off_topic",
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  }

  const history: { role: "customer" | "ai"; message: string; timestamp: number }[] = [
    ...((existing?.messages ?? []) as { role: "customer" | "ai"; message: string; timestamp: number }[]),
    { role: "customer", message: event.message, timestamp: Date.now() },
  ];

  // MANDATORY PLAN GATE: only premium distributors' replies may mention the
  // online store. Everyone else gets sweet-talk with zero store links.
  const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: event.workspaceRef });
  const storeUnlocked = !!access?.unlocked;

  // MANDATORY IDENTITY: the field name is the distributor's signup name.
  const ownerTt = await ctx.runQuery(internal.users.getById, { userId: event.workspaceRef });

  // Generate the natural sweet-talk reply + updated stage/score.
  const ai = await ctx.runAction(internal.tiktokEngagement._generateReply, {
    userId: event.workspaceRef,
    ownerName: ownerTt?.name ?? undefined,
    commenterName: event.commenterName ?? "friend",
    productName: event.productName ?? existing?.productName ?? null,
    stage: existing?.stage ?? null,
    currentScore: existing?.interestScore ?? 0,
    history,
    storeUnlocked,
  });

  // Defense in depth: scrub any store URL from the reply for non-premium.
  // OWNER'S SILENCE RULE: a [NO_REPLY] answer is NEVER sent as text —
  // the customer gets nothing (sentinel can't leak to TikTok).
  const aiReply = storeUnlocked ? ai.reply : scrubStoreLinks(ai.reply).caption;
  const finalReply = aiReply === FIELD_SILENCE_TOKEN
    ? // COMPULSORY REPLY (owner's rule): the sentinel never ships, but the
      // customer is still answered — the deterministic ack takes its place.
      buildCommentAcknowledgement({
        message: event.message,
        kind: "ai_refused",
        productName: event.productName ?? existing?.productName ?? null,
      })
    : aiReply;

  // Phone capture for the reports + instant alert.
  const phone = extractKenyanPhone(event.message);
  const stage = phone ? "phone_shared" : ai.stage;
  const score = phone ? Math.max(ai.interestScore, 85) : ai.interestScore;
  const newHistory = [
    ...history,
    { role: "ai" as const, message: finalReply, timestamp: Date.now() },
  ];

  if (existing) {
    await ctx.runMutation(internal.tiktokEngagement._updateThread, {
      threadId: existing._id,
      stage,
      interestScore: score,
      lastAiReply: finalReply,
      messages: newHistory,
      phone: phone ?? existing.phone ?? undefined,
      productName: event.productName ?? existing.productName ?? undefined,
      location: capturedLocation ?? existing.location ?? undefined,
      status: phone ? "converted" : "active",
    });
  } else {
    await ctx.runMutation(internal.tiktokEngagement._createThread, {
      userId: event.workspaceRef,
      commenterId: event.commenterId,
      commenterName: event.commenterName ?? "friend",
      productName: event.productName ?? undefined,
      stage,
      interestScore: score,
      lastAiReply: finalReply,
      messages: newHistory,
      phone: phone ?? undefined,
      location: capturedLocation,
      campaignKey: event.type === "dm.received" ? "dm" : "comment",
      status: phone ? "converted" : "active",
    });
  }

  // ESCALATION HOOK (owner's rule): unanswerable price/dose/safety questions
  // are flagged to the distributor with the customer's name/number, on both
  // comments and DMs (this single lane handles both event types).
  try {
    if (ai.escalate) {
      await ctx.runMutation(internal.escalations.recordEscalationAndNotify, {
        userId: event.workspaceRef,
        platform: "tiktok",
        customerName: event.commenterName ?? undefined,
        customerPhone: phone ?? undefined,
        platformHandle: event.commenterId,
        commenterId: event.commenterId,
        productName: event.productName ?? existing?.productName ?? undefined,
        question: event.message,
        reason: ai.escalateReason,
      });
    }
  } catch {
    // never break the reply lane on escalation issues
  }

  // Lead pipeline (same leads table; intentLevel mirrors the IG engine).
  await ctx.runMutation(internal.tiktokEngagement._upsertLead, {
    userId: event.workspaceRef,
    commenterId: event.commenterId,
    commenterName: event.commenterName ?? "friend",
    productName: event.productName ?? existing?.productName ?? null,
    message: event.message,
    interestScore: score,
    stage,
    phone: phone ?? existing?.phone ?? undefined,
    location: capturedLocation ?? existing?.location ?? undefined,
  });

  // Owner's rule: NO instant WhatsApp pings — a phone capture is reported
  // in the next 3-hour digest (leads.ts): ONE message per distributor,
  // 06:00–21:00 Nairobi only. The thread/lead row carries the phone.

  return new Response(
    JSON.stringify({ ok: true, reply: finalReply, stage: ai.stage, interestScore: ai.interestScore }),
    { headers: { "Content-Type": "application/json" } },
  );
});

async function verifyHmac(body: string, signature: string, secret: string): Promise<boolean> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  const expected = Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return expected === signature;
}

// ─── AI reply generation (same brain as IG/FB) ──────────────────────────────

export const _generateReply = internalAction({
  args: {
    userId: v.id("users"),
    commenterName: v.string(),
    productName: v.optional(v.union(v.string(), v.null())),
    stage: v.optional(v.union(v.string(), v.null())),
    currentScore: v.number(),
    history: v.array(v.object({ role: v.union(v.literal("customer"), v.literal("ai")), message: v.string(), timestamp: v.number() })),
    storeUnlocked: v.optional(v.boolean()),
    // MANDATORY IDENTITY (owner's rule): the AI answers to the distributor's
    // signup name on the field and NEVER says it's an AI.
    ownerName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const productContext = await ctx.runQuery(internal.tiktokEngagement._getProductContext, {
      userId: args.userId,
      productName: args.productName ?? undefined,
    });

    // MAIN BOOK GROUNDING — the owner's book, in its structured transcribed
    // form: product notes + the book's condition pairings when a product is
    // in play, otherwise the symptom index matched against the customer's
    // latest message. Failure → prompt unchanged (never breaks the lane).
    let ttBookBlock: string | null = null;
    try {
      ttBookBlock = args.productName
        ? await ctx.runQuery(internal.mainBookKnowledge.getProductBookBlock, {
            productName: args.productName,
          })
        : await ctx.runQuery(internal.mainBookKnowledge.getMainBookKnowledgeBlock, {
            message:
              [...args.history].reverse().find((m) => m.role === "customer")?.message ?? "",
          });
    } catch {
      ttBookBlock = null;
    }

    // OWNER'S RELEVANCE RULE (second layer): borderline off-topic messages
    // must self-censor with the silence token; relevant ones stay book-grounded.
    const relevanceRules = buildFieldRelevanceRules(null);

    const stage = (args.stage as TtStage) ?? "asked_price";
    const stageHint = TT_STAGE_HINTS[stage] ?? TT_STAGE_HINTS.asked_price;
    const transcript = args.history
      .slice(-8)
      .map((m) => `${m.role === "customer" ? "CUSTOMER" : "YOU"}: ${m.message}`)
      .join("\n");

    let reply = "";
    let interestScore = Math.min(95, args.currentScore + 8);
    let nextStage: string = stage;

    try {
      const apiKey = process.env.GOOGLE_API_KEY;
      if (!apiKey) throw new Error("GOOGLE_API_KEY not configured");
      const model = chainedModel(volumeChain(), { temperature: 0.85, maxOutputTokens: 220 });
      const timeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("Gemini API timeout")), 20_000),
      );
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
                text: `${HUMAN_TOUCH_RULES}

${relevanceRules}

You are selling BF Suma health supplements on TikTok.

YOUR NAME (MANDATORY): ${args.ownerName ? `You are ${args.ownerName}. If anyone asks your name, that is the name you give — ${args.ownerName}. NEVER say you are AI, a bot, or an assistant; you are the seller.` : `Never say you are AI, a bot, or an assistant — you are the seller. If asked your name, give a natural first name and keep it consistent.`}

PRODUCT CONTEXT (only mention the product they asked about):
${productContext}${ttBookBlock ? `\n\n${ttBookBlock}` : ""}

CONVERSATION SO FAR:
${transcript}

CURRENT STAGE: ${stage}
${stageHint}

PRICE RULE (owner's rule): if the customer asks how much ("bei gani", "how much", "price") and the price is NOT in the product context, do NOT guess and do not give a range — say you will confirm the exact price with them and leave it there.
STORE LINK POLICY: ${args.storeUnlocked ? `The distributor is PREMIUM — when the conversation reaches the offer/availability stage, you may naturally mention they can also order online (the bridge appends the link; do NOT invent URLs yourself).` : `The distributor is NOT premium — NEVER mention any website, online store, or link. Sell through conversation only and steer to the phone number.`}

Rate the customer's buying intent 0-100 based on their words and behaviour
(price question ≈ 40-55, usage question ≈ 55-70, negotiating/asking delivery ≈ 70-85,
sharing phone number ≈ 90+). Returning customers trend higher.

Return ONLY valid JSON:
{"reply": "<your 1-3 sentence natural reply>", "interestScore": <0-100>, "stage": "<${TT_STAGES.join("|")}>"}

The reply MUST respond to their latest message specifically, NOT a generic pitch.`,
              }],
            },
          ],
        }),
        timeoutPromise,
      ]);
      const text = result.response.text()?.trim() ?? "";
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        const parsed = JSON.parse(jsonMatch[0]) as { reply?: string; interestScore?: number; stage?: string };
        if (parsed.reply && parsed.reply.length > 2) reply = parsed.reply.trim();
        if (typeof parsed.interestScore === "number") {
          interestScore = Math.max(0, Math.min(100, Math.round(parsed.interestScore)));
        }
        if (parsed.stage && (TT_STAGES as readonly string[]).includes(parsed.stage)) {
          nextStage = parsed.stage;
        }
      } else {
        throw new Error("No JSON in AI reply");
      }
    } catch (err) {
      console.warn("[tiktokEngagement] AI reply unavailable, using warm fallback:", describeError(err).title);
    }

    // Deterministic fallback (never dead-ends): stage-aware warm reply.
    if (!reply) {
      const name = args.commenterName.split(" ")[0];
      const p = args.productName ?? "it";
      const fallbacks: Record<string, string> = {
        asked_price: `Hey${name ? ` ${name}` : ""}! ${p} is available — let me get you the exact price for your delivery area. Where are you located?`,
        asked_benefits: `${p} supports energy and overall wellness 😊 what are you mainly looking to help with?`,
        asked_how_to_take: `It's simple — I'll share the full usage guide. Do you prefer taking supplements morning or evening?`,
        asked_availability: `Yes, it's in stock! Where can we deliver for you?`,
        asked_offer: `We do pay-on-delivery countrywide 🙌 share your number and I'll call you to sort everything out.`,
        phone_shared: `Perfect, thank you! I'll call you shortly to arrange everything 🙏`,
      };
      reply = fallbacks[stage] ?? fallbacks.asked_price;
    }

    const need = detectEscalationNeed({
      customerMessage: [...args.history].reverse().find((h) => h.role === "customer")?.message ?? "",
      reply,
      productContext,
    });
    return { reply, interestScore, stage: nextStage, escalate: need.escalate, escalateReason: need.reason };
  },
});

export const _getProductContext = internalQuery({
  args: { userId: v.id("users"), productName: v.optional(v.string()) },
  handler: async (ctx, args) => {
    // MAIN BOOK GROUNDING — the owner's uploaded PDF is the primary source.
    // Queries can't runQuery, so read the book tables directly and rank with
    // the same pure policy the other AI paths use.
    let bookBlock = "";
    try {
      const book = await ctx.db
        .query("knowledgeBooks")
        .withIndex("by_status", (q) => q.eq("status", "ready"))
        .order("desc")
        .first();
      if (book) {
        const chunks = await ctx.db
          .query("knowledgeChunks")
          .withIndex("by_book", (q) => q.eq("bookId", book._id))
          .collect();
        const question = args.productName
          ? `${args.productName} benefits dosage how to take when to take allergies contraindications`
          : "BF Suma products benefits dosage how to take when to take";
        const ranked = rankBookChunks(
          question,
          chunks.map((c) => ({ index: c.index, text: c.text })),
        );
        if (ranked.length > 0) {
          bookBlock = buildBookGroundingBlock(ranked.map((r) => r.text).join("\n\n"));
        }
      }
    } catch {
      bookBlock = ""; // never break the reply path on book issues
    }

    if (!args.productName) {
      return `${bookBlock ? `${bookBlock}\n\n` : ""}General catalog — distributor sells BF Suma supplements. Keep replies general and ask what they need.`;
    }
    const products = await ctx.db.query("products").collect();
    const target = products.find(
      (p) => p.name.toLowerCase() === args.productName!.toLowerCase(),
    );
    if (!target) {
      const unknown = `Product "${args.productName}" — general wellness supplement.`;
      return bookBlock ? `${bookBlock}\n\n${unknown}` : unknown;
    }
    // Verified table only — this string reaches a real customer's DMs, and a
    // row-sourced dose is an AI-recalled guess wearing a uniform.
    const verified = getQuotableKnowledge(target.name, target);
    const base = [
      `Name: ${target.name}`,
      `Price: ${target.price ?? "ask distributor"}`,
      `Benefits: ${target.benefits.slice(0, 4).join(", ")}`,
      verified
        ? `Dosage: ${verified.dosage} (${verified.whenToUse})`
        : "Dosage: NOT VERIFIED — do not state a dose, timing, ingredients or safety claim. Tell the customer you will confirm.",
      verified && verified.safety.length
        ? `Safety: ${verified.safety.join("; ")}`
        : "Safety: NOT VERIFIED — do not claim anything about pregnancy, children or allergies.",
    ].join("\n");
    return bookBlock ? `${bookBlock}\n\n${base}` : base;
  },
});

// ─── Thread persistence (platform "tiktok", shared table) ───────────────────

export const _getThread = internalQuery({
  args: { userId: v.id("users"), commenterId: v.string() },
  handler: async (ctx, args) => {
    const threads = await ctx.db
      .query("igInterestThreads")
      .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
      .collect();
    return threads.find((t) => t.platform === "tiktok") ?? null;
  },
});

export const _createThread = internalMutation({
  args: {
    userId: v.id("users"),
    commenterId: v.string(),
    commenterName: v.string(),
    productName: v.optional(v.string()),
    stage: v.string(),
    interestScore: v.number(),
    lastAiReply: v.string(),
    messages: v.array(v.object({ role: v.union(v.literal("customer"), v.literal("ai")), message: v.string(), timestamp: v.number() })),
    phone: v.optional(v.string()),
    location: v.optional(v.string()),
    campaignKey: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("converted"), v.literal("lost")),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("igInterestThreads", { ...args, platform: "tiktok", updatedAt: Date.now() });
    return { ok: true };
  },
});

export const _updateThread = internalMutation({
  args: {
    threadId: v.id("igInterestThreads"),
    stage: v.string(),
    interestScore: v.number(),
    lastAiReply: v.string(),
    messages: v.array(v.object({ role: v.union(v.literal("customer"), v.literal("ai")), message: v.string(), timestamp: v.number() })),
    phone: v.optional(v.string()),
    location: v.optional(v.string()),
    productName: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("converted"), v.literal("lost")),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.threadId, {
      stage: args.stage,
      interestScore: args.interestScore,
      lastAiReply: args.lastAiReply,
      messages: args.messages,
      status: args.status,
      updatedAt: Date.now(),
      ...(args.phone !== undefined ? { phone: args.phone } : {}),
      ...(args.location !== undefined ? { location: args.location } : {}),
      ...(args.productName !== undefined ? { productName: args.productName } : {}),
    });
    return { ok: true };
  },
});

export const _upsertLead = internalMutation({
  args: {
    userId: v.id("users"),
    commenterId: v.string(),
    commenterName: v.string(),
    productName: v.optional(v.union(v.string(), v.null())),
    message: v.string(),
    interestScore: v.number(),
    stage: v.string(),
    phone: v.optional(v.string()),
    location: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("leads")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const lead = existing.find(
      (l) => l.platform === "tiktok" && l.name === args.commenterName && l.status !== "converted",
    );

    const intentLevel: "ready" | "interested" | "curious" =
      args.stage === "phone_shared" ? "ready" : args.interestScore >= 60 ? "interested" : "curious";

    const patch = {
      interestScore: args.interestScore,
      interestStage: args.stage,
      ...(args.phone !== undefined ? { phone: args.phone } : {}),
      ...(args.location !== undefined ? { location: args.location } : {}),
      // "ready" is an intentLevel, not a lead status — use contacted once the
      // number is shared (the distributor will call them).
      status: (args.stage === "phone_shared" ? "contacted" : "interested") as "contacted" | "interested",
      intentLevel,
      updatedAt: Date.now(),
    };

    if (lead) {
      await ctx.db.patch(lead._id, patch);
    } else {
      await ctx.db.insert("leads", {
        userId: args.userId,
        name: args.commenterName,
        platform: "tiktok",
        message: args.message || `TikTok comment about ${args.productName ?? "products"}`,
        interestedProducts: args.productName ? [args.productName] : [],
        whatsappRedirected: false,
        conversationHistory: [],
        createdAt: Date.now(),
        ...patch,
        location: args.location,
      } as any);
    }
    return { ok: true };
  },
});

export const _getStoreByUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
  },
});

// ─── Bridge rule provisioning (graceful, configurable) ──────────────────────

/**
 * Sync product-knowledge keyword replies into the distributor's TikTok bridge
 * via its sync endpoint. Gracefully skips when TIKTOK_BRIDGE_* is unset.
 * Rules carry the SAME premium-only store-link policy: the store URL is only
 * included when this distributor's store is unlocked, and rules deactivate
 * entirely while the store is locked.
 */
export const syncTikTokBridgeRules = internalAction({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const payload = await ctx.runQuery(internal.tiktokEngagement._buildBridgeSync, { userId: args.userId });
    if (!payload) return { success: false, skipped: true, reason: "no_store" as const };

    const bridgeUrl = process.env.TIKTOK_BRIDGE_URL;
    const apiKey = process.env.TIKTOK_BRIDGE_API_KEY;
    if (!bridgeUrl || !apiKey) {
      return { success: false, skipped: true, reason: "not_configured" as const, ruleCount: payload.rules.length };
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20_000);
      const res = await fetch(`${bridgeUrl.replace(/\/$/, "")}/internal/rules/sync`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
          "X-Sumasales-Workspace": payload.workspaceRef,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`TikTok bridge sync failed (${res.status}): ${body.slice(0, 200)}`);
      }
      const data = (await res.json()) as { created?: number; updated?: number };
      return { success: true, ...data, active: payload.active, ruleCount: payload.rules.length };
    } catch (err) {
      const friendly = describeError(err);
      console.warn("[tiktokEngagement] bridge sync error:", friendly.title);
      return { success: false, skipped: false, error: friendly.title, ruleCount: payload.rules.length };
    }
  },
});

export const _buildBridgeSync = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return null;
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    if (!store) return null;

    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: args.userId });
    const storeUrl = access.unlocked ? `${publicAppUrl()}/store/${store.storeSlug}` : null;

    const rules: {
      key: string;
      name: string;
      keywords: string[];
      replyText: string;
      isActive: boolean;
    }[] = [];

    for (const pid of store.selectedProducts) {
      const p = await ctx.db.get(pid);
      if (!p) continue;
      const verifiedRule = getQuotableKnowledge(p.name, p);
      const words = p.name.split(/[\s\-–—/]+/).filter((w) => w.length > 2);
      const keywords = Array.from(new Set([p.name, ...words.slice(0, 3)])).map((k) => k.toUpperCase());
      rules.push({
        key: `tt-product-${pid}`,
        name: `[sumasales-tt] ${p.name}`,
        keywords,
        replyText: [
          `✅ *${p.name}*${p.price ? ` — ${p.price}` : ""}`,
          p.benefits.length > 0 ? `\n*Benefits:* ${p.benefits.slice(0, 4).join(", ")}` : "",
          // This reply is SENT, not generated: there is no model here that
          // could decline. An unverified dose would go out word-for-word, so
          // the line is omitted entirely rather than softened.
          verifiedRule
            ? `\n*How to take:* ${verifiedRule.dosage} (${verifiedRule.whenToUse})`
            : "",
          `\nWant yours? DM us — pay on delivery, countrywide.`,
          storeUrl ? `\n🛒 Order online: ${storeUrl}` : "",
        ].filter(Boolean).join("\n"),
        isActive: access.unlocked,
      });
    }

    return {
      workspaceRef: args.userId,
      distributor: { name: user.name || store.storeName, whatsappNumber: store.whatsappNumber },
      active: access.unlocked,
      storeLocked: !access.unlocked,
      storeUrl,
      rules,
    };
  },
});

/** Session-authenticated trigger from the dashboard. */
export const requestTikTokBridgeSync = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    await ctx.scheduler.runAfter(0, internal.tiktokEngagement.syncTikTokBridgeRules, { userId });
    return { scheduled: true };
  },
});
