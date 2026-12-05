import { v } from "convex/values";
import { internalQuery, internalMutation, httpAction, internalAction } from "./_generated/server";
import { api as _api, internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as sms.ts / messengerBot.ts / storeAI.ts.
const api = _api as any;
const internal = _internal as any;
import { getQuotableKnowledge } from "./verifiedKnowledge";
import { chainedModel, volumeChain } from "./geminiModels";
import { rankBookChunks, buildBookGroundingBlock } from "./knowledgeBookPolicy";
import { detectEscalationNeed } from "./escalations";
import {
  classifyInboundDetailed,
  FIELD_SILENCE_TOKEN,
  buildFieldRelevanceRules,
} from "./relevancePolicy";
import { ignorableReason } from "./commentConversation";
// COMPULSORY COMMENT REPLY (owner's rule): every comment on a system post is
// answered — the deterministic acknowledgement replaces every silence exit.
import { buildCommentAcknowledgement } from "./commentReplyPolicy";
import { describeError } from "../lib/friendlyErrors";
import { scrubStoreLinks } from "./posts";
import { linkPhoneToPerson, noteCaseAConversion, normalizeKenyanPhone } from "./followUpIdentity";
import { hasSlangBuyIntent } from "./slangKenya";
import { threadReplyLanguage } from "./silencePolicy";

/**
 * AI INTEREST ENGINE — Instagram comment sweet-talk (OpenReply side).
 *
 * Flow: a commenter shows ANY interest or asks ANY question on a distributor's
 * post → OpenReply forwards the comment (webhook below) → the AI classifies
 * the commenter's stage and interest score (0-100) and crafts ONE natural,
 * human, non-spammy reply that moves them one small step closer to buying —
 * never jumping stages, never sounding AI-ish. The fork posts the reply text
 * back as a comment/DM reply. When the commenter shares a phone number, the
 * thread converts and the distributor is alerted immediately.
 *
 * The thread history accumulates so every subsequent reply continues exactly
 * from the stage the conversation is in ("sweet-talk slowly").
 *
 * Interest scores and stages feed the 3-hour WhatsApp report (cron below).
 */

const HUMAN_TOUCH_RULES = `
HOW YOU SOUND (CRITICAL):
- You are a real Kenyan supplement seller on Instagram. Warm, confident, brief.
- NEVER sound like a bot: no bullet lists in replies, no "As an AI", no corporate
  phrases, no exclamation-mark stacking, no repeating the product name 3 times.
- Match the commenter's language: if they write in Sheng/Swahili, reply with a
  natural Sheng/Swahili line. Otherwise casual Kenyan English.
- THEIR LANGUAGE, THEIR VIBE (owner's rule): reply in EXACTLY the language
  and mix the comment came in with. Pure Swahili in → pure Swahili out.
  Sheng in → a natural Sheng/English mix out (how Kenyans actually text).
  Pure English in → pure English out. Same vibe: mirror their formality,
  their emoji habit, their shortness — the reply must feel like it came
  from the person typing it, in the language the person typed in.
- SLANG RULE: Kenyan street language ("ushasoma", "nimekaza kwake", "hedi zangu
  zinauma", "nioneeshe", "sifee", "nachoa", "mbu") is UNDERSTOOD, never declined —
  it is a real question or a real condition; answer from the book in their language.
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
- MATCH THEIR ENERGY (owner's rule): mirror the commenter's tone and
  pace. A short casual comment gets a short casual answer. An excited
  comment gets real warmth. A skeptical comment gets patience,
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
- Subtly steer toward getting their phone number so you can call them —
  but only once the conversation has reached the offer stage.

THE SALES LADDER (meet them exactly where they are — "home" = buying):
1. CURIOUS (below 40%): they asked a soft question. Answer warmly, mirror their
   words, ask what made them curious. NO price push yet, no links.
2. INTERESTED (40-69%): they asked price/usage/benefits. Answer fully, add ONE
   benefit hook, ask a small next question (location, what they need it for).
3. SERIOUS (70-89%): they're comparing, doubting side effects, or objecting to
   price. Handle the exact worry honestly (dosage, natural ingredients, who
   should ask a doctor first, pay-on-delivery = zero risk), then invite the
   phone number gently: "nikupigie simu nikueleshee vizuri?"
4. READY (90%+ or phone shared): stop selling. Confirm, arrange delivery,
   thank them. If asked, share how to get it — the fork/system appends the
   WhatsApp or store link; never invent URLs yourself.
REPLY TO THE LATEST MESSAGE SPECIFICALLY. A side-effect question NEVER gets a
price answer; a price question NEVER gets a lecture. One stage at a time.
`;

const STAGES = [
  "needs_screening",
  "asked_price",
  "asked_benefits",
  "asked_how_to_take",
  "asked_availability",
  "asked_side_effects",
  "asked_about_results",
  "objection_price",
  "asked_offer",
  "phone_shared",
] as const;
type Stage = (typeof STAGES)[number];

const STAGE_HINTS: Record<Stage, string> = {
  needs_screening: "Their situation (e.g. sciatica, multiple combined symptoms) needs MORE products than you may recommend — per policy, do NOT dump a product list. Recommend ONE clear next step: a full body screening with us (state the exact screening price given, pay on delivery, countrywide), point to WhatsApp to book, and ask for their number in the DM for safety.",
  asked_price: "They asked the price. Answer it naturally, add one hook about the benefit, and ask a light question back (e.g. where they'd deliver to).",
  asked_benefits: "They asked what it does. Explain simply in one breath, no medical claims, then ask what they're hoping it helps with.",
  asked_how_to_take: "They asked usage. Give the dosage briefly and confidently, then ask if morning or evening works better for them.",
  asked_availability: "They asked if it's available. Confirm stock warmly and ask where to deliver.",
  asked_side_effects: "They're worried about side effects (\"ikona side effects?\"). Reassure with honesty: it's a natural supplement, follow the dosage, note who should check with a doctor first (pregnant/nursing). NEVER say it has zero side effects. Then ask what they're currently taking or what they're hoping to improve.",
  asked_about_results: "They asked whether it really works (\"inafanyaje kazi\", \"nishawai kuitumia na ikunisaidia\"). Share how it works in one simple line + a relatable outcome people report, then ask how long they've had the problem — this pulls their story out and builds trust.",
  objection_price: "They said it's expensive / too much (\"bei ni mingi\", \"inaresa\"). Never argue. Acknowledge, reframe value per day (a cup of tea), mention pay-on-delivery so risk feels zero, then ask if they'd want it this week.",
  asked_offer: "They're negotiating/considering. Mention the current offer (pay on delivery, delivery countrywide), then invite them to leave their number so you can call and arrange everything.",
  phone_shared: "They shared a phone number. Confirm warmly you'll call them, thank them, keep it very short.",
};

/**
 * Fast keyword classifier — catches the common Sheng/Swahili/English intents
 * BEFORE the AI call so stage selection never depends on the AI's mood. The
 * AI can still override with better judgement; this is the floor, not the
 * ceiling.
 */
/**
 * PURCHASE-INTENT DETECTOR (language-agnostic).
 * The mandate: ANY phrase — Swahili, Sheng, or English — that shows the
 * commenter WANTS the product must fire the pipeline. This is the gate the
 * zernioConnect comment handler checks after keywords miss: it doesn't try
 * to pick a stage, it only answers "is this person shopping?" Keyword lists
 * can never cover every human phrasing, so this errs toward YES for anything
 * resembling want/buy/get-it, and defers everything else to the AI's own
 * classification (which reads meaning, not vocabulary).
 */
export function hasPurchaseIntent(text: string): boolean {
  const t = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ");
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  if (words.length > 25) return false; // long posts/announcements aren't intent
  // SLANG floor (owner's rule): street BUYING signals ("nioneeshe", "bei ya",
  // "weka kando", "nitumie") count exactly like English intent — one shared
  // slang source for every lane. Results/benefit questions ("ushasoma",
  // "inafanyaje kazi") are real interest but stay OUT of the buy-fire net:
  // they pass the relevance gate instead, like the English "does it work".
  if (hasSlangBuyIntent(text)) return true;
  const has = (...pats: string[]) => pats.some((p) => t.includes(p));
  // English + Swahili/Sheng want-to-buy vocabulary, incl. common typos.
  return has(
    "i want", "i need", "i'd like", "id like", "i'll take", "ill take", "i'll buy", "ill buy",
    "i'll pay", "ill pay", "i'm buying", "im buying", "want it", "need it", "get it for me",
    "how can i get", "how do i get", "where can i buy", "where do i buy", "i'm interested", "im interested",
    "nataka", "nitaka", "ninataka", "nahitaji", "naomba", "tnaomba", "naweza kupata", "nikipata",
    "ninaweza", "nawez", "nimeamua", "nitumie", "nitume", "nioneeshe", "nionyeshe", "niletee",
    "kunikalia", "let me get", "weka kando", "nataka ile", "nataka hiyo", "hiyo ni ya kwangu",
  );
}

export function classifyIntent(text: string): Stage | null {
  const t = text.toLowerCase();
  const has = (...words: string[]) => words.some((w) => t.includes(w));
  // MULTI-SYMPTOM / CHRONIC CONDITIONS — per the owner's Case-4 rule these
  // situations need several products, so they route to the full-body
  // screening recommendation (never a product dump).
  if (has(
    "sciatica", "saitika", "shida nyingi", "matatizo mengi", "maradhi mengi",
    "diabetes na", "bp na", "ulcer na", "arthritis na", "knee na back",
    "multiple problems", "so many problems", "full body",
  )) return "needs_screening";
  if (extractKenyanPhone(t)) return "phone_shared";
  if (has("side effect", "sideeffect", "madohado", "madhara", "effects", "harm")) return "asked_side_effects";
  if (has("inafanya", "inafanyaje", "inafanya kazi", "does it work", "kazi kweli", "functional", "nis tombwa")) return "asked_about_results";
  if (has("nishawai", "nimeitumia", "wewe ulitumia", "umeitumia", "it works?", "did it help")) return "asked_about_results";
  if (has("expensive", "bei ni mingi", "bei mingi", "inaresa", "too much", "punguza", "discount", "nayo ni ghali", "ghali")) return "objection_price";
  if (has("how much", "ngapi", "bei", "price", "cost", "kiasi gani")) return "asked_price";
  if (has("nitaipata", "nipate", "inapatikana", "ipo", "available", "stock", "wapi")) return "asked_availability";
  if (has("dosage", "chukul", "nachukul", "how do i take", "how to use", "matumizi", "kuchukua")) return "asked_how_to_take";
  if (has("benefit", "fanya nini", "saidia", "inashpa", "inapea", "benefits", "what does it do")) return "asked_benefits";
  return null;
}

/** Kenyan phone regex — shared with the fork's extractor. */
export function extractKenyanPhone(text: string): string | null {
  const match = text.replace(/[()\s-]/g, "").match(/(\+?254|0)(7|1)\d{8}\b/);
  return match ? match[0] : null;
}

// ─── Webhook: comment received → AI reply + thread upsert ───────────────────

export const handleCommentEvent = httpAction(async (ctx, request) => {
  const secret = process.env.OPENREPLY_WEBHOOK_SECRET;
  if (!secret) return new Response(JSON.stringify({ error: "Webhook not configured" }), { status: 503 });

  const raw = await request.text();
  const signature = request.headers.get("X-OpenReply-Signature") ?? "";
  const valid = await verifyHmac(raw, signature, secret);
  if (!valid) return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 401 });

  let event: {
    type?: string;
    workspaceRef?: string;
    instagramUsername?: string;
    commenterId?: string;
    commenterName?: string;
    message?: string;
    campaignKey?: string;
    campaignName?: string;
    productName?: string;
    postId?: string;
  };
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response(JSON.stringify({ error: "Bad JSON" }), { status: 400 });
  }
  if (event.type !== "comment.received" || !event.commenterId) {
    return new Response(JSON.stringify({ ok: true, ignored: true }));
  }

  // Resolve the distributor: explicit workspaceRef, else the IG handle the
  // fork attaches (it has no Sumasales user ids). Sumasales-side resolution
  // keeps the fork patch migration-free.
  let userId: any = event.workspaceRef ?? null;
  if (!userId && event.instagramUsername) {
    const resolved = await ctx.runQuery(internal.storeAI._getUserByInstagram, {
      username: event.instagramUsername,
    });
    userId = resolved?._id ?? null;
  }
  if (!userId) {
    return new Response(JSON.stringify({ ok: true, ignored: "unknown_workspace" }));
  }
  const workspaceRef: string = userId;

  // ═══ OWNER'S MANDATORY RULE — watch & reply ONLY on system posts ═══
  // The AI engages exclusively on posts Sumasales itself published. Every
  // inbound event must name the post it landed on, and that id is matched
  // against the published-post watch-list (posts.isSystemPost). Comments on
  // anything else — the distributor's old posts, hand-made posts, or any
  // post ever made outside this system — are ignored forever.
  // FAIL-CLOSED: an event with no post id is NOT proof of a system post,
  // so it gets no reply either. No proof → no reply.
  const targetPostId =
    typeof event.postId === "string" && event.postId.length > 0 ? event.postId : null;
  if (!targetPostId) {
    return new Response(
      JSON.stringify({ ok: true, reply: null, ignored: "missing_post_id" }),
      { headers: { "Content-Type": "application/json" } },
    );
  }
  const owned = await ctx.runQuery(internal.posts.isSystemPost, {
    userId: workspaceRef as any,
    platformPostId: targetPostId,
  });
  if (!owned) {
    return new Response(
      JSON.stringify({ ok: true, reply: null, ignored: "not_a_system_post" }),
      { headers: { "Content-Type": "application/json" } },
    );
  }

  // Look up existing thread (same commenter + same distributor).
  const existing = await ctx.runQuery(internal.igEngagement._getThread, {
    userId: workspaceRef,
    commenterId: event.commenterId,
  });

  // ═══ CASE D (parity with the Zernio/Facebook lanes — P1-13) ═════════════
  // Both IG comment entry points must run the SAME silence gates, or the
  // behaviour of an account depends on which bridge a distributor happens to
  // run. Insults, competitor plugs, URLs and emoji-only noise are ignored by
  // BOTH, and both log why (P1-8).
  const caseD = ignorableReason(event.message ?? "");
  if (caseD) {
    // COMPULSORY REPLY (owner's rule): a troll/emoji/URL comment is still a
    // customer's comment. The deterministic ack answers it — no AI call, no
    // claims, no links — and the audit records that it WAS answered.
    await ctx.runMutation(internal.silenceAudit.recordVerdict, {
      userId: workspaceRef,
      platform: "instagram",
      text: event.message ?? "",
      silenced: false,
      source: "compulsory_ack",
      reason: caseD,
      commenterId: event.commenterId,
      commenterName: event.commenterName,
    });
    return new Response(
      JSON.stringify({
        ok: true,
        reply: buildCommentAcknowledgement({
          message: event.message ?? "",
          kind: "off_topic",
          productName: event.productName ?? existing?.productName ?? null,
        }),
        acked: "case_d",
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  }

  // Capture location when the commenter shares one (for the WhatsApp reports).
  const locationMatch = (event.message ?? "").match(
    /\b(nairobi|mombasa|kisumu|nakuru|eldoret|thika|malindi|kakamega|meru|nyeri|kitengela|ngong|ruaka|kikuyu|kiambu|machakos|embu|kericho|bungoma|kilifi|garisse|garissa|vodacom|ujuja|kibera|umoja|embakasi|kasarani|roysambu|zimmerman|south b|south c|langata|lavington|karen|kilimani|westlands|runda|syokimau|ngara|pangani|donholm|buru buru|mathare|kawangware|kibera)\b/i,
  );

  // ═══ OWNER'S RELEVANCE RULE — deterministic field silence ═══
  // Off-topic messages ("I love you", "it's AI made", bare greetings, spam)
  // get NO response at all: no AI call, no reply, no lead score inflation.
  let relevanceBlocked = false;
  let silenceReason: string | null = null;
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
    // HARVESTED SLANG (P2-1): phrases approved from the weekly harvest, so a
    // Sheng wording the static corpus has never seen still gates as intent.
    // Best-effort — without it the static corpus still does its job.
    let extraSlang: string[] = [];
    try {
      extraSlang = (await ctx.runQuery(internal.slangHarvest.approvedPhrases, {})) ?? [];
    } catch {
      // harvest list unavailable → gate on the static corpus alone
    }
    const { verdict, reason } = classifyInboundDetailed(event.message ?? "", {
      catalogProductNames: catalogNames,
      hasProductContext: !!event.productName,
      hasAnyPriorCustomerMessage: priorCustomerMsgs,
      extraSlangPhrases: extraSlang,
    });
    // Only a clearly relevant message is answered: greetings and off-topic
    // noise alike stay silent on the field lane.
    if (verdict !== "relevant") {
      relevanceBlocked = true;
      silenceReason = reason;
    }
  } catch {
    // Gate failure must never break the lane — the AI prompt layer still applies.
  }
  if (relevanceBlocked) {
    // COMPULSORY REPLY (owner's rule): an off-topic verdict skips the AI, not
    // the customer. The deterministic ack goes out and the audit counts it as
    // answered (the reason code still records which gate wanted silence).
    await ctx.runMutation(internal.silenceAudit.recordVerdict, {
      userId: workspaceRef,
      platform: "instagram",
      text: event.message ?? "",
      silenced: false,
      source: "compulsory_ack",
      reason: silenceReason ?? "off_topic",
      commenterId: event.commenterId,
      commenterName: event.commenterName,
    });
    return new Response(
      JSON.stringify({
        ok: true,
        reply: buildCommentAcknowledgement({
          message: event.message ?? "",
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
    { role: "customer", message: event.message ?? "", timestamp: Date.now() },
  ];

  // MANDATORY PLAN GATE: only premium distributors' AI replies may mention
  // the online store. Everyone else gets sweet-talk with zero store links.
  const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: workspaceRef });
  const storeUnlocked = !!access?.unlocked;

  // MANDATORY IDENTITY: the field name is the distributor's signup name.
  const ownerIgLane = await ctx.runQuery(internal.users.getById, { userId: workspaceRef });

  // Generate the natural sweet-talk reply + updated stage/score.
  const ai = await ctx.runAction(internal.igEngagement._generateReply, {
    userId: workspaceRef as any,
    ownerName: ownerIgLane?.name ?? undefined,
    commenterName: event.commenterName ?? "friend",
    productName: event.productName ?? existing?.productName ?? null,
    stage: existing?.stage ?? null,
    currentScore: existing?.interestScore ?? 0,
    history,
    storeUnlocked,
  });

  // Defense in depth: scrub any store URL from the reply for non-premium.
  // OWNER'S SILENCE RULE: a [NO_REPLY] answer is NEVER sent as text —
  // the customer gets nothing (sentinel can't leak to Instagram).
  const aiReply = storeUnlocked ? ai.reply : scrubStoreLinks(ai.reply).caption;
  const finalReply = aiReply === FIELD_SILENCE_TOKEN ? "" : aiReply;
  if (finalReply === "") {
    // COMPULSORY REPLY (owner's rule): the model refused, the customer is
    // still owed an answer. The sentinel never ships — the deterministic ack
    // does, and the audit counts it as answered.
    await ctx.runMutation(internal.silenceAudit.recordVerdict, {
      userId: workspaceRef,
      platform: "instagram",
      text: event.message ?? "",
      silenced: false,
      source: "compulsory_ack",
      reason: "ai_refused",
      commenterId: event.commenterId,
      commenterName: event.commenterName,
    });
    return new Response(
      JSON.stringify({
        ok: true,
        reply: buildCommentAcknowledgement({
          message: event.message ?? "",
          kind: "ai_refused",
          productName: event.productName ?? existing?.productName ?? null,
        }),
        acked: "ai_refused",
      }),
      { headers: { "Content-Type": "application/json" } },
    );
  }

  // Answered — still counted, so the silence rate has a denominator.
  await ctx.runMutation(internal.silenceAudit.recordVerdict, {
    userId: workspaceRef,
    platform: "instagram",
    text: event.message ?? "",
    silenced: false,
    source: "relevance",
    commenterId: event.commenterId,
    commenterName: event.commenterName,
  });

  // Persist the thread.
  const phone = extractKenyanPhone(event.message ?? "");
  const stage = phone ? "phone_shared" : ai.stage;
  const newHistory = [
    ...history,
    { role: "ai" as const, message: finalReply, timestamp: Date.now() },
  ];

  const capturedLocation = locationMatch ? locationMatch[0] : undefined;

  if (existing) {
    await ctx.runMutation(internal.igEngagement._updateThread, {
      threadId: existing._id,
      stage,
      interestScore: phone ? Math.max(ai.interestScore, 85) : ai.interestScore,
      lastAiReply: finalReply,
      messages: newHistory,
      phone: phone ?? existing.phone ?? undefined,
      productName: event.productName ?? existing.productName ?? undefined,
      location: capturedLocation ?? existing.location ?? undefined,
      status: phone ? "converted" : "active",
    });
  } else {
    await ctx.runMutation(internal.igEngagement._createThread, {
      userId: workspaceRef as any,
      commenterId: event.commenterId,
      commenterName: event.commenterName ?? "friend",
      productName: event.productName ?? undefined,
      stage,
      interestScore: phone ? Math.max(ai.interestScore, 85) : ai.interestScore,
      lastAiReply: finalReply,
      messages: newHistory,
      phone: phone ?? undefined,
      location: capturedLocation,
      campaignKey: event.campaignKey ?? undefined,
      status: phone ? "converted" : "active",
    });
  }

  // ESCALATION HOOK (owner's rule): if the customer asked something the book
  // does not answer (price off file, unverified dose/safety, or the bot
  // deferred), record the person and WhatsApp the distributor. Comment AND
  // DM replies both pass through this lane, so one hook covers the platform.
  try {
    if (ai.escalate) {
      await ctx.runMutation(internal.escalations.recordEscalationAndNotify, {
        userId: workspaceRef as any,
        platform: "instagram",
        customerName: event.commenterName ?? undefined,
        customerPhone: phone ?? undefined,
        platformHandle: event.commenterId,
        commenterId: event.commenterId,
        productName: event.productName ?? existing?.productName ?? undefined,
        question: event.message ?? "",
        reason: ai.escalateReason,
      });
    }
  } catch {
    // never break the reply lane on escalation issues
  }

  // Update/create the lead with the AI-measured interest metrics.
  await ctx.runMutation(internal.igEngagement._upsertLead, {
    userId: workspaceRef as any,
    commenterId: event.commenterId,
    commenterName: event.commenterName ?? "friend",
    productName: event.productName ?? existing?.productName ?? null,
    message: event.message ?? "",
    interestScore: phone ? Math.max(ai.interestScore, 85) : ai.interestScore,
    stage,
    phone: phone ?? existing?.phone ?? undefined,
    location: capturedLocation ?? existing?.location ?? undefined,
  });

  // Owner's rule: NO instant WhatsApp pings — a phone capture is reported in
  // the next 3-hour digest (leads.ts), one message, 06:00–21:00 only. The
  // thread/lead row already carries the phone for the digest builders.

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

// ─── AI reply generation ────────────────────────────────────────────────────

export const _generateReply = internalAction({
  args: {
    userId: v.id("users"),
    commenterName: v.string(),
    productName: v.optional(v.union(v.string(), v.null())),
    stage: v.optional(v.union(v.string(), v.null())),
    currentScore: v.number(),
    history: v.array(v.object({ role: v.union(v.literal("customer"), v.literal("ai")), message: v.string(), timestamp: v.number() })),
    storeUnlocked: v.optional(v.boolean()),
    // Comment-conversation conduct rules (ignore policy, reply budget,
    // location ask, phone-privacy, catalog-only) — injected by the lanes
    // that run the conversation engine.
    conductRules: v.optional(v.string()),
    // The distributor's OWN full-body screening price (from Settings) —
    // each distributor sets theirs; the AI states it verbatim when the
    // situation needs the screening recommendation (Case 4).
    screeningFee: v.optional(v.string()),
    // MANDATORY IDENTITY (owner's rule): on the field (comments/DMs) the AI
    // IS the distributor — if anyone asks "what's your name", it answers
    // with this signup name. It NEVER says it's an AI.
    ownerName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const productContext = await ctx.runQuery(internal.igEngagement._getProductContext, {
      userId: args.userId,
      productName: args.productName ?? undefined,
    });

    // OWNER'S RELEVANCE RULE (second layer): borderline off-topic messages
    // must self-censor with the silence token; relevant ones stay book-grounded.
    const relevanceRules = buildFieldRelevanceRules(null);

    // MAIN BOOK for THIS message (message-level): a commenter under a product
    // post may describe a DIFFERENT condition ("nina malaria", "anaumwa na
    // kichwa") — thread-product grounding alone would miss it. The structured
    // matcher understands English AND natural Swahili. Fail-open.
    let messageBookBlock = "";
    try {
      const lastMsg = [...args.history].reverse().find((m) => m.role === "customer");
      const messageBook = await ctx.runQuery(internal.mainBookKnowledge.getMainBookKnowledgeBlock, {
        message: lastMsg?.message ?? "",
      });
      if (messageBook) messageBookBlock = messageBook;
    } catch {
      messageBookBlock = "";
    }

    const stage = (args.stage as Stage) ?? "asked_price";
    // Deterministic intent floor: keyword classifier on the latest message
    // overrides the stored stage when the commenter clearly moved (e.g. asked
    // price, now asks about side effects). The AI can still refine below.
    const lastCustomer = [...args.history].reverse().find((m) => m.role === "customer");
    const detected = lastCustomer ? classifyIntent(lastCustomer.message) : null;
    const stageHint = STAGE_HINTS[(detected ?? stage) as Stage] ?? STAGE_HINTS.asked_price;
    const feeLine = args.screeningFee
      ? `SCREENING PRICE (state it verbatim when recommending the screening): ${args.screeningFee}.`
      : `SCREENING PRICE: if you recommend the full body screening and no price was provided, say you will confirm the price — never invent one.`;
    const activeStage = detected ?? stage;
    const transcript = args.history
      .slice(-8)
      .map((m) => `${m.role === "customer" ? "CUSTOMER" : "YOU"}: ${m.message}`)
      .join("\n");
    // THREAD LANGUAGE (P2-1): the WHOLE conversation decides the reply
    // language. "ok" after three Swahili messages is still a Swahili
    // conversation — answering that in English breaks the thread.
    const replyLanguage = threadReplyLanguage(args.history.map((m) => m.message));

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
${args.conductRules ?? ""}

${relevanceRules}

You are selling BF Suma health supplements on Instagram.

YOUR NAME (MANDATORY): ${args.ownerName ? `You are ${args.ownerName}. If anyone asks your name, that is the name you give — ${args.ownerName}. NEVER say you are AI, a bot, or an assistant; you are the seller.` : `Never say you are AI, a bot, or an assistant — you are the seller. If asked your name, give a natural first name and keep it consistent.`}

PRODUCT CONTEXT (only mention the product they asked about):
${productContext}
${messageBookBlock ? `\nMAIN BOOK (the owner's book — its product pairings for the customer's condition WIN over your own judgement; quote its wording, never go outside it):\n${messageBookBlock}\n` : ""}

CONVERSATION SO FAR:
${transcript}

LANGUAGE: reply in ${replyLanguage} — decided from the WHOLE conversation above, not just their last message. Product names stay in English.

CURRENT STAGE: ${activeStage}
${stageHint}
${feeLine}

PRICE RULE (owner's rule): if the customer asks how much ("bei gani", "how much", "price") and the price is NOT in the product context, do NOT guess and do not give a range — say you will confirm the exact price with them and leave it there.
STORE LINK POLICY: ${args.storeUnlocked ? `The distributor is PREMIUM — when the conversation reaches the offer/availability stage, you may naturally mention they can also order online (the fork appends the link; do NOT invent URLs yourself).` : `The distributor is NOT premium — NEVER mention any website, online store, or link. Sell through conversation only and steer to the phone number.`}

Rate the customer's buying intent 0-100 based on their words and behaviour
(price question ≈ 40-55, usage question ≈ 55-70, negotiating/asking delivery ≈ 70-85,
sharing phone number ≈ 90+). Returning customers trend higher.

Return ONLY valid JSON:
{"reply": "<your 1-3 sentence natural reply>", "interestScore": <0-100>, "stage": "<${STAGES.join("|")}>"}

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
        if (parsed.stage && (STAGES as readonly string[]).includes(parsed.stage)) {
          nextStage = parsed.stage;
        } else {
          nextStage = activeStage; // keep the detected floor when AI omits stage
        }
      } else {
        throw new Error("No JSON in AI response");
      }
    } catch (err) {
      console.warn("[igEngagement] AI reply unavailable, using warm fallback:", describeError(err).title);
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
        asked_side_effects: `${p} is a natural supplement — taken as directed it's gentle. If you're pregnant or nursing, check with your doctor first. What are you mainly looking to improve?`,
        asked_about_results: `Many people feel the difference within weeks of consistent use 😊 how long have you been dealing with this? I'll tell you honestly if it fits.`,
        objection_price: `I hear you! Broken down daily it costs less than a cup of tea — and we do pay-on-delivery, so you only pay when it reaches you. Want me to arrange one this week?`,
        asked_offer: `We do pay-on-delivery countrywide 🙌 share your number and I'll call you to sort everything out.`,
        needs_screening: `Hey${name ? ` ${name}` : ""}! Your situation needs a proper look — one product won't cover it. Visit us for a full body screening and we'll find the exact products for you${args.screeningFee ? ` (screening: ${args.screeningFee})` : ""}. Where are you located?`,
        phone_shared: `Perfect, thank you! I'll call you shortly to arrange everything 🙏`,
      };
      reply = fallbacks[activeStage] ?? fallbacks.asked_price;
    }

    // ESCALATION DETECTION (owner's rule): the action has the product
    // context with its sentinel lines, so this is where "cannot answer" is
    // decided. The lane turns the flag into a dashboard record + WhatsApp.
    const need = detectEscalationNeed({
      customerMessage: lastCustomer?.message ?? "",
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

    // STRUCTURED BOOK LAYER — the book's own product notes and condition
    // pairings for this product (the raw slides above are a garbled slide
    // deck; this is the transcribed, reliable form). Same fail-open rule.
    try {
      const structured = await ctx.runQuery(internal.mainBookKnowledge.getProductBookBlock, {
        productName: args.productName ?? "",
      });
      if (structured) {
        bookBlock = bookBlock ? `${bookBlock}\n\n${structured}` : structured;
      }
    } catch {
      // never break the reply path on book issues
    }

    if (!args.productName) {
      return `${bookBlock ? `${bookBlock}\n\n` : ""}General catalog — distributor sells BF Suma supplements. Keep replies general and ask what they need.`;
    }
    const products = await ctx.db.query("products").collect();
    const target = products.find(
      (p) => p.name.toLowerCase() === args.productName!.toLowerCase(),
    );
    // DOSAGE & SAFETY COME FROM THE VERIFIED TABLE ONLY.
    // This string is injected into the comment-reply prompt, so anything read
    // straight off the product row is an AI-recalled guess presented to a
    // customer as fact. `as directed` is worse than useless here: it reads as
    // an answer while saying nothing.
    const verified = target ? getQuotableKnowledge(target.name, target) : undefined;
    const base = !target
      ? `Product "${args.productName}" — general wellness supplement.`
      : [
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
    return bookBlock ? `${bookBlock}\n\nPRODUCT CONTEXT (only mention the product they asked about):\n${base}` : base;
  },
});

// ─── Thread persistence ─────────────────────────────────────────────────────

export const _getThread = internalQuery({
  args: { userId: v.id("users"), commenterId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("igInterestThreads")
      .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
      .first();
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
    await ctx.db.insert("igInterestThreads", { ...args, updatedAt: Date.now() });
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
    productName: v.optional(v.string()),
    status: v.union(v.literal("active"), v.literal("converted"), v.literal("lost")),
  },
  handler: async (ctx, args) => {
    const before = await ctx.db.get(args.threadId);
    await ctx.db.patch(args.threadId, {
      stage: args.stage,
      interestScore: args.interestScore,
      lastAiReply: args.lastAiReply,
      messages: args.messages,
      status: args.status,
      updatedAt: Date.now(),
      ...(args.phone !== undefined ? { phone: args.phone } : {}),
      // CONSENT (P2-4): the first number to land on this thread stamps the
      // notice date — consentPolicy's retention clock runs from HERE.
      ...(args.phone && !before?.phoneConsentAt ? { phoneConsentAt: Date.now() } : {}),
      ...(args.productName !== undefined ? { productName: args.productName } : {}),
    });
    // CASE A (P1-11): the thread just flipped to converted — credit the rung
    // that was in flight so the ladder can re-order itself per product.
    // Only on the flip: a repeat write of the same status teaches nothing.
    if (before && args.status === "converted" && before.status !== "converted") {
      await noteCaseAConversion(ctx, {
        userId: before.userId,
        threadId: args.threadId,
        commenterId: before.commenterId ?? null,
        productName: args.productName ?? before.productName ?? null,
      });
      // The number is now known — key the follow-up budget to the PERSON.
      if (normalizeKenyanPhone(args.phone)) {
        await linkPhoneToPerson(ctx, {
          userId: before.userId,
          phone: args.phone ?? null,
          commenterId: before.commenterId ?? null,
        });
      }
    }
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
    // Which social lane the lead came from — TikTok/FB lanes pass their own;
    // IG callers omit it (default instagram).
    platform: v.optional(v.union(v.literal("instagram"), v.literal("facebook"), v.literal("tiktok"))),
  },
  handler: async (ctx, args) => {
    const platform = args.platform ?? "instagram";
    const existing = await ctx.db
      .query("leads")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const lead = existing.find(
      (l) => l.platform === platform && l.name === args.commenterName && l.status !== "converted",
    );

    const intentLevel: "ready" | "interested" | "curious" =
      args.stage === "phone_shared" ? "ready" : args.interestScore >= 60 ? "interested" : "curious";

    const patch = {
      interestScore: args.interestScore,
      interestStage: args.stage,
      ...(args.phone !== undefined ? { phone: args.phone } : {}),
      // CONSENT (P2-4): same stamp for a lead row — see consentPolicy.
      ...(args.phone && !lead?.phoneConsentAt ? { phoneConsentAt: Date.now() } : {}),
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
        platform,
        message: args.message || `Instagram comment about ${args.productName ?? "products"}`,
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

// ─── 3-hour interest report → MERGED into the single WhatsApp digest ────────
//
// The owner's rule is ONE summary message per distributor per 3-hour window:
// open leads (with % interest) AND the AI's conversation progress, sent only
// between 06:00 and 21:00 Nairobi time, paid plans only. That digest lives in
// leads.ts (cronSendLeadBatches) — this cron remains as a registered no-op so
// older deployments keep working; it schedules nothing.
export const cronSendInterestReports = internalMutation({
  args: {},
  handler: async () => ({
    reportsSent: 0,
    mergedInto: "leads.cronSendLeadBatches" as const,
  }),
});
