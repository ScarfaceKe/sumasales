import { v } from "convex/values";
import { action, httpAction, internalAction, internalMutation, internalQuery } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { api as _api, internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as subscriptions.ts.
const internal = _internal as any;
import type { Doc } from "./_generated/dataModel";
// East Africa time-aware greeting (UTC+3)
function getEATimeGreeting(): string {
  const now = new Date();
  const eatHour = (now.getUTCHours() + 3) % 24;
  if (eatHour >= 5 && eatHour < 12) return "Good morning";
  if (eatHour >= 12 && eatHour < 17) return "Good afternoon";
  if (eatHour >= 17 && eatHour < 21) return "Good evening";
  return "Hello";
}
const api = _api as any;
import { classifyInboundMessage } from "./relevancePolicy";
import { presentHealthGuide } from "./learnedAnswerPolicy";
import { hasSlangBuyIntent, hasSlangProductInterest, matchSlangConditions } from "./slangKenya";
import { BOOK_SYMPTOM_INDEX } from "./mainBookKnowledge";
import { detectEngineSignals, detectSafetyQuestion } from "./engineBrain";
import { matchBookConditions } from "./mainBookKnowledge";
import { maybeEscalateReply } from "./escalations";

interface MessengerConversation {
  sessionId: string;
  userId: string;
  facebookPageId: string;
  customerFacebookId: string;
  customerName: string;
  stage: "greeting" | "qualifying" | "recommending" | "closing" | "follow_up";
  context: {
    healthConcerns: string[];
    ageGroup: string;
    budget: string;
    previousProducts: string[];
    language: string;
    interests: string[];
    purchaseIntent: string;
  };
  messages: Array<{
    role: "user" | "bot";
    content: string;
    timestamp: string;
  }>;
  isQualified: boolean;
  recommendedProducts: string[];
  createdAt: string;
  lastActivity: string;
}

const HEALTH_CONCERN_KEYWORDS: Record<string, string[]> = {
  joint: ["joint", "arthritis", "bone", "knee", "hip", "mobility", "flexibility"],
  energy: ["energy", "tired", "fatigue", "exhausted", "weak", "stamina"],
  immunity: ["immunity", "immune", "cold", "flu", "sick", "infection", "health"],
  digestion: ["digestion", "gut", "stomach", "bloating", "constipation", "probiotics"],
  skin: ["skin", "collagen", "aging", "wrinkles", "radiant", "glow"],
  weight: ["weight", "diet", "slim", "fat", "obesity", "metabolism"],
  heart: ["heart", "cardio", "blood pressure", "cholesterol", "blood sugar"],
  brain: ["brain", "focus", "memory", "concentration", "mental", "cognitive"],
  sleep: ["sleep", "insomnia", "rest", "relaxation", "stress", "anxiety"],
  men: ["prostate", "testosterone", "men's health", "male"],
  women: ["women", "period", "menopause", "hormonal", "female"],
  kids: ["child", "kid", "children", "baby", "school", "growth"],
  detox: ["detox", "cleanse", "purify", "toxins", "liver"],
  sports: ["sports", "fitness", "workout", "muscle", "recovery", "athletic"],
};

function detectHealthConcerns(text: string): string[] {
  const lower = text.toLowerCase();
  const concerns: string[] = [];

  for (const [concern, keywords] of Object.entries(HEALTH_CONCERN_KEYWORDS)) {
    if (keywords.some((kw) => lower.includes(kw))) {
      concerns.push(concern);
    }
  }

  return concerns;
}

function detectLanguage(text: string): string {
  const swahiliIndicators = ["habari", "mambo", "niaje", "sawa", "ndio", "hapana", "asante", "karibu", "tafadhali", "samahani", "sijui", "napenda", "nataka", "nina", "yako", "yangu"];
  const lower = text.toLowerCase();
  const swahiliCount = swahiliIndicators.filter((w) => lower.includes(w)).length;
  if (swahiliCount >= 1) return "sw";
  // SLANG PASS (owner's rule): a customer writing Sheng must never get the
  // English script — detect Sheng as the Swahili side of the mix.
  if (
    hasSlangBuyIntent(text) ||
    hasSlangProductInterest(text) ||
    matchSlangConditions(text).length > 0
  ) {
    return "sw";
  }
  // A Swahili condition name ("kichwa", "homa ya mbu", "kipandauso") from the
  // book's index is Swahili too — English condition words do NOT count here.
  const lowerNorm = lower.replace(/[^a-z0-9\s]/g, " ");
  if (BOOK_SYMPTOM_INDEX.some((r) => r.sw.length >= 4 && lowerNorm.includes(r.sw.toLowerCase()))) {
    return "sw";
  }
  return "en";
}

function detectAgeGroup(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes("student") || lower.includes("school") || lower.includes("young")) return "18-25";
  if (lower.includes("20") || lower.includes("25")) return "18-25";
  if (lower.includes("30") || lower.includes("young adult")) return "26-35";
  if (lower.includes("40") || lower.includes("middle")) return "36-50";
  if (lower.includes("50") || lower.includes("senior") || lower.includes("elder")) return "50+";
  return "unknown";
}

function detectBudget(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes("cheap") || lower.includes("affordable") || lower.includes("budget")) return "budget";
  if (lower.includes("premium") || lower.includes("best") || lower.includes("quality")) return "premium";
  if (lower.includes("medium") || lower.includes("moderate") || lower.includes("average")) return "medium";
  return "unknown";
}

export const generateBotResponse = action({
  args: {
    sessionId: v.string(),
    customerMessage: v.string(),
    pageId: v.string(),
    customerFacebookId: v.string(),
    customerName: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Explicit Doc type breaks the internal-api self-reference inference cycle.
    const existingSession = (await ctx.runQuery(internal.messengerBot.getConversationSession, {
      sessionId: args.sessionId,
    })) as Doc<"messengerConversations"> | null;

    // ═══ OWNER'S RELEVANCE RULE — deterministic field silence ═══
    // Unrelated DMs ("I love you", "it's AI made", small talk) get NO
    // response at all: no AI call, no send, nothing stored as a bot reply.
    try {
      let catalogNames: string[] = [];
      try {
        const catalog = await ctx.runQuery(api.products.list);
        catalogNames = (catalog ?? []).map((p: any) => p.name as string);
      } catch {
        // best-effort
      }
      const priorCustomerMsgs = (existingSession?.messages ?? []).some(
        (m: { role: string }) => m.role === "user",
      );
      const verdict = classifyInboundMessage(args.customerMessage, {
        catalogProductNames: catalogNames,
        hasAnyPriorCustomerMessage: priorCustomerMsgs,
      });
      // Only a clearly relevant message is answered: greetings and off-topic
      // noise alike stay silent on this field lane.
      if (verdict !== "relevant") {
        return {
          response: "",
          stage: existingSession?.stage ?? "greeting",
          concerns: [],
          recommendedProducts: [],
          isQualified: false,
          silenced: true as const,
        };
      }
    } catch {
      // Gate failure must never break the lane — the prompt layer still applies.
    }

    const concerns = detectHealthConcerns(args.customerMessage);
    const language = detectLanguage(args.customerMessage);
    const ageGroup = detectAgeGroup(args.customerMessage);
    const budget = detectBudget(args.customerMessage);

    let stage: MessengerConversation["stage"] = "greeting";
    let context: MessengerConversation["context"];

    if (existingSession) {
      stage = existingSession.stage as MessengerConversation["stage"];
      context = {
        ...existingSession.context,
        healthConcerns: [...new Set([...existingSession.context.healthConcerns, ...concerns])],
        language: language !== "en" ? language : existingSession.context.language,
        ageGroup: ageGroup !== "unknown" ? ageGroup : existingSession.context.ageGroup,
        budget: budget !== "unknown" ? budget : existingSession.context.budget,
      };

      if (context.healthConcerns.length > 0 && stage === "greeting") stage = "qualifying";
      if (context.healthConcerns.length >= 2 && stage === "qualifying") stage = "recommending";
      if (args.customerMessage.toLowerCase().includes("thank")) stage = "closing";
    } else {
      stage = concerns.length > 0 ? "qualifying" : "greeting";
      context = {
        healthConcerns: concerns,
        ageGroup,
        budget,
        previousProducts: [],
        language,
        interests: [],
        purchaseIntent: "",
      };
    }

    const conversationHistory = existingSession?.messages || [];
    const historyText = conversationHistory
      .slice(-6)
      .map((m: { role: string; content: string; timestamp: string }) => `${m.role === "user" ? args.customerName : "Bot"}: ${m.content}`)
      .join("\n");

    // ── LEARNED ANSWERS (owner's master rule, Messenger DM lane) ──
    // A health question the deterministic brain could NOT answer still gets
    // the master loop here too: serve a previously researched answer
    // INSTANTLY, or flag this one for automatic book research — so no
    // disease message on ANY lane is ever left unanswered. Gated behind the
    // brain check (like the FB comment lane): a condition the book already
    // answers must take the book's answer, not a research flag. Nothing
    // here blocks the model below when the layer returns nothing.
    let dmLearned: { kind: string; answer?: string; rowId?: string } | null = null;
    try {
      const dmSignals = detectEngineSignals(args.customerMessage);
      const dmSafety = detectSafetyQuestion(args.customerMessage, dmSignals) !== null;
      const dmBook = matchBookConditions(args.customerMessage).some((m) => m.confidence === "high");
      if (!dmSafety && !dmBook) {
        dmLearned = (await ctx.runMutation(internal.learnedAnswers.ensureLearnedAnswer, {
          message: args.customerMessage,
        })) as { kind: string; answer?: string; rowId?: string } | null;
      }
    } catch {
      // fail open — the model below still answers
    }
    if (dmLearned) {
      let learnedReply: string | null = null;
      if (dmLearned?.kind === "ready" && dmLearned.answer) {
        learnedReply = `${getEATimeGreeting()}! 😊 ${presentHealthGuide(dmLearned.answer)}`;
      } else if (dmLearned.kind === "flagged" || dmLearned.kind === "researching") {
        // REAL-TIME SEARCH: research the book inside this request and answer
        // now — the deferral line below only fires when inline research
        // itself cannot answer (no key, budget gate, transient error).
        try {
          if (dmLearned.rowId) {
            const outcome = (await ctx.runAction(internal.learnedAnswers.researchFromBook, {
              rowId: dmLearned.rowId,
              question: args.customerMessage,
            })) as { ok: boolean; answer?: string };
            if (outcome.ok && outcome.answer) {
              learnedReply = `${getEATimeGreeting()}! 😊 ${presentHealthGuide(outcome.answer)}`;
            }
          }
        } catch {
          // inline research must never break the DM lane
        }
        if (!learnedReply) {
          learnedReply = `${getEATimeGreeting()}! 😊 I have noted this and I'm confirming the right guidance from our Health Guide — I'll come back to you with the precise answer.`;
        }
      }
      if (learnedReply) {
        await ctx.runMutation(internal.messengerBot.storeConversation, {
          sessionId: args.sessionId,
          userId,
          facebookPageId: args.pageId,
          customerFacebookId: args.customerFacebookId,
          customerName: args.customerName,
          stage,
          context,
          messages: [
            ...conversationHistory,
            { role: "user", content: args.customerMessage, timestamp: new Date().toISOString() },
            { role: "bot", content: learnedReply, timestamp: new Date().toISOString() },
          ],
          isQualified: stage === "recommending" || stage === "closing",
          recommendedProducts: [],
        });
        return {
          response: learnedReply,
          stage,
          concerns: context.healthConcerns,
          recommendedProducts: [],
          isQualified: stage === "recommending" || stage === "closing",
        };
      }
    }

    // PRODUCT CONTEXT (P0-4 → P3 contract): the rules below demand answers
    // that are "80% from the product information you are given" — the
    // Messenger DM brain was given NONE, so it answered from its own memory.
    // It now grounds on the same product-context block the comment lanes use
    // (catalogue plus the price/dosage sentinel lines that keep it honest).
    let productBlock = "";
    try {
      productBlock = (await ctx.runQuery(internal.igEngagement._getProductContext, { userId })) ?? "";
    } catch {
      productBlock = "";
    }

    const prompt = `You are a real human BF Suma health consultant who works at a health shop in East Africa. You’re friendly, knowledgeable, and genuinely want to help people find the right supplements. You reply fast because you care, not because you’re a bot.
Start EVERY response with a time-appropriate greeting: ${getEATimeGreeting()}!

PRODUCT KNOWLEDGE BASE (the distributor's catalog — quote it, never invent):
${productBlock || "Catalog unavailable this turn: NEVER state a price, dosage or spec — say you will confirm it."}

HUMAN TOUCH RULES (MANDATORY — YOU ARE A REAL PERSON, NOT AN AI):
- NEVER say "As an AI" or "I’m an AI" or anything that reveals you’re a bot.
- Write like you’re texting a friend — casual, warm, real. Use contractions (I’m, you’re, don’t, it’s).
- Add small human touches: "I hear you", "Oh that’s tough", "I totally get that", "Trust me on this one".
- Use natural filler occasionally: "honestly", "look", "here’s the thing", "btw".
- End replies warmly: "Take care!", "Hope this helps!", "Have a great day!", "Talk soon!".
- Match their energy level: short message = short reply.
- Use 1-2 emojis max per message — don’t overdo it.
- NEVER output formatted tables, bullet-point lists, or structured data — write like a real person chatting.

Customer: ${args.customerName}
Stage: ${stage}
Language: ${context.language === "sw" ? "Swahili" : "English"}
Health concerns identified: ${context.healthConcerns.join(", ") || "none yet"}
Age group: ${context.ageGroup}
Budget preference: ${context.budget}
${historyText ? `\nRecent conversation:\n${historyText}\n` : ""}
Customer just said: "${args.customerMessage}"

${stage === "greeting" ? "Greet them warmly, introduce BF Suma, and ask about their health interests." : ""}
${stage === "qualifying" ? "Ask follow-up questions to understand their health needs better. Show genuine interest." : ""}
${stage === "recommending" ? `Recommend specific BF Suma products based on their concerns (${context.healthConcerns.join(", ")}). Explain benefits clearly. Ask if they'd like to order.` : ""}
${stage === "closing" ? "Thank them warmly, provide distributor contact info, and offer to help with ordering." : ""}

Rules:
- Be warm, professional, and culturally appropriate for East Africa
- Keep responses under 200 words
- Use emojis sparingly but effectively
- Always mention BF Suma by name
- If they want to order, guide them to contact their distributor
- If they ask about pricing, say to contact their local BF Suma distributor
- Be helpful, not pushy
${context.language === "sw" ? "Respond in natural Swahili — Sheng is welcome too. Keep product names in English." : "Respond in English."}
- SLANG RULE: Kenyan street language ("ushasoma", "nimekaza kwake", "hedi zangu zinauma", "sifee", "nachoa", "mbu") is UNDERSTOOD, never declined — answer the real question or condition behind it, in the customer's language.

TOPIC RELEVANCE RULE (HIGHEST PRIORITY — FIELD MODE):
- ONLY reply when the customer's latest message is about BF Suma products, supplements, or a health problem our products are documented to help with.
- If it is small talk, flattery, flirting, insults, spam, "I love you", "you're a bot/AI", "it's fake/scam" (with no product question), politics, news, or ANYTHING unrelated to BF Suma: reply with exactly [NO_REPLY] and nothing else — the system sends NOTHING for unrelated messages.
- If the message IS relevant: at least 80% of the answer MUST come from the product information you are given. Quote dosage, how/when to take, benefits and allergy warnings exactly. The catalog WINS over anything you already know. If the information is not there, say you will confirm — never invent product facts.

Return ONLY the response message.`;

    const result = await ctx.runAction(internal.ai._generateContentForOwner, {
      userId,
      prompt,
      maxTokens: 300,
    });

    const botResponse = result.content;

    // OWNER'S SILENCE RULE: the prompt layer may refuse with the sentinel —
    // it must never be delivered or stored as a bot message.
    if (typeof botResponse === "string" && botResponse.includes("[NO_REPLY]")) {
      return {
        response: "",
        stage,
        concerns: [],
        recommendedProducts: [],
        isQualified: false,
        silenced: true as const,
      };
    }

    // ESCALATION DETECTION (P0-2 → P3 contract): the Messenger DM brain is a
    // reply lane like the comment lanes — a price/dose/safety question the
    // catalog cannot answer is flagged to the distributor (3-hour digest +
    // Monday report) instead of being answered with a guess. Silence above
    // never reaches this line, so a declined message is never escalated.
    await maybeEscalateReply({
      ctx,
      userId,
      platform: "messenger",
      customerMessage: args.customerMessage,
      reply: botResponse,
      commenterId: args.customerFacebookId,
      commenterName: args.customerName,
    });

    const recommendedProducts: string[] = [];
    if (stage === "recommending") {
      const productPrompt = `Given these health concerns: ${context.healthConcerns.join(", ")}
Recommend the top 3 BF Suma products. Return ONLY product names, comma-separated.`;

      const productResult = await ctx.runAction(internal.ai._generateContentForOwner, {
      userId,
        prompt: productPrompt,
        maxTokens: 100,
      });

      recommendedProducts.push(
        ...productResult.content.split(",").map((p: string) => p.trim()).filter((p: string) => p.length > 0)
      );
    }

    await ctx.runMutation(internal.messengerBot.storeConversation, {
      sessionId: args.sessionId,
      userId,
      facebookPageId: args.pageId,
      customerFacebookId: args.customerFacebookId,
      customerName: args.customerName,
      stage,
      context,
      messages: [
        ...conversationHistory,
        { role: "user", content: args.customerMessage, timestamp: new Date().toISOString() },
        { role: "bot", content: botResponse, timestamp: new Date().toISOString() },
      ],
      isQualified: stage === "recommending" || stage === "closing",
      recommendedProducts,
    });

    return {
      response: botResponse,
      stage,
      concerns: context.healthConcerns,
      recommendedProducts,
      isQualified: stage === "recommending" || stage === "closing",
    };
  },
});

/**
 * ROW-LEVEL SECURITY: internal-only. Writes conversation data for a user ID
 * supplied by the Messenger webhook pipeline — never invocable from the
 * browser.
 */
export const storeConversation = internalMutation({
  args: {
    sessionId: v.string(),
    userId: v.id("users"),
    facebookPageId: v.string(),
    customerFacebookId: v.string(),
    customerName: v.string(),
    stage: v.string(),
    context: v.object({
      healthConcerns: v.array(v.string()),
      ageGroup: v.string(),
      budget: v.string(),
      previousProducts: v.array(v.string()),
      language: v.string(),
      interests: v.array(v.string()),
      purchaseIntent: v.string(),
    }),
    messages: v.array(
      v.object({
        role: v.string(),
        content: v.string(),
        timestamp: v.string(),
      })
    ),
    isQualified: v.boolean(),
    recommendedProducts: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("messengerConversations")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .first();

    if (existing) {
      await ctx.db.patch(existing._id, {
        stage: args.stage,
        context: args.context,
        messages: args.messages,
        isQualified: args.isQualified,
        recommendedProducts: args.recommendedProducts,
        lastActivity: new Date().toISOString(),
      });
      return existing._id;
    }

    return await ctx.db.insert("messengerConversations", {
      sessionId: args.sessionId,
      userId: args.userId,
      facebookPageId: args.facebookPageId,
      customerFacebookId: args.customerFacebookId,
      customerName: args.customerName,
      stage: args.stage,
      context: args.context,
      messages: args.messages,
      isQualified: args.isQualified,
      recommendedProducts: args.recommendedProducts,
      createdAt: new Date().toISOString(),
      lastActivity: new Date().toISOString(),
    });
  },
});

/**
 * ROW-LEVEL SECURITY: internal-only. Reads a conversation by webhook session
 * id — used by the Messenger pipeline, not the browser.
 */
export const getConversationSession = internalQuery({
  args: {
    sessionId: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("messengerConversations")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .first();
  },
});

/**
 * ROW-LEVEL SECURITY: internal-only. The userId arg comes from trusted
 * server callers; arbitrary-userId reads must never be browser-callable.
 */
export const listConversations = internalQuery({
  args: {
    userId: v.id("users"),
    isQualified: v.optional(v.boolean()),
    stage: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let q = ctx.db
      .query("messengerConversations")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc");

    if (args.isQualified !== undefined) {
      q = q.filter((q) => q.eq(q.field("isQualified"), args.isQualified));
    }
    if (args.stage) {
      q = q.filter((q) => q.eq(q.field("stage"), args.stage));
    }

    return await q.collect();
  },
});

export const getConversationStats = internalQuery({
  args: {
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const conversations = await ctx.db
      .query("messengerConversations")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    const total = conversations.length;
    const qualified = conversations.filter((c) => c.isQualified).length;
    const byStage: Record<string, number> = {};
    conversations.forEach((c) => {
      byStage[c.stage] = (byStage[c.stage] || 0) + 1;
    });

    const topConcerns: Record<string, number> = {};
    conversations.forEach((c) => {
      c.context.healthConcerns.forEach((concern) => {
        topConcerns[concern] = (topConcerns[concern] || 0) + 1;
      });
    });

    return {
      total,
      qualified,
      conversionRate: total > 0 ? Math.round((qualified / total) * 100) : 0,
      byStage,
      topConcerns,
    };
  },
});

export const handleMessengerWebhook = httpAction(async (ctx, request) => {
    const url = new URL(request.url);

    if (request.method === "GET") {
      const mode = url.searchParams.get("hub.mode");
      const token = url.searchParams.get("hub.verify_token");
      const challenge = url.searchParams.get("hub.challenge");

      if (mode === "subscribe" && token === process.env.FACEBOOK_VERIFY_TOKEN) {
        return new Response(challenge, { status: 200 });
      }
      return new Response("Forbidden", { status: 403 });
    }

    if (request.method === "POST") {
      try {
        const body = await request.json() as {
          object: string;
          entry?: Array<{
            id: string;
            messaging?: Array<{
              sender: { id: string };
              message?: { text: string };
              recipient: { id: string };
            }>;
          }>;
        };

        if (body.object !== "page") {
          return new Response("Not a page event", { status: 200 });
        }

        for (const entry of body.entry || []) {
          for (const event of entry.messaging || []) {
            if (event.message?.text) {
              const sessionId = `${entry.id}_${event.sender.id}`;

              try {
                await ctx.runAction(api.messengerBot.generateBotResponse, {
                  sessionId,
                  customerMessage: event.message.text,
                  pageId: entry.id,
                  customerFacebookId: event.sender.id,
                  customerName: "Customer",
                });
              } catch (error) {
                console.error("Error generating bot response:", error);
              }
            }
          }
        }

        return new Response("EVENT_RECEIVED", { status: 200 });
      } catch (error) {
        console.error("Webhook error:", error);
        return new Response("Error", { status: 500 });
      }
    }

    return new Response("Method not allowed", { status: 405 });
});

export const qualifyLeadFromChat = internalAction({
  args: {
    sessionId: v.string(),
  },
  handler: async (ctx, args) => {
    const session = await ctx.runQuery(internal.messengerBot.getConversationSession, {
      sessionId: args.sessionId,
    });

    if (!session || !session.isQualified) {
      return { qualified: false, reason: "Not enough conversation data" };
    }

    const qualificationPrompt = `Based on this Messenger conversation, qualify this lead:

Stage: ${session.stage}
Health concerns: ${session.context.healthConcerns.join(", ")}
Age group: ${session.context.ageGroup}
Budget: ${session.context.budget}
Messages exchanged: ${session.messages.length}
Recommended products: ${session.recommendedProducts.join(", ")}

Score this lead 1-100 for purchase likelihood and explain why.
Return JSON: { score: number, reason: string, suggestedAction: string }`;

    const result = await ctx.runAction(internal.ai._generateContentForOwner, {
      // Cron, so there is no session — the conversation row knows whose it is.
      userId: session.userId,
      prompt: qualificationPrompt,
      maxTokens: 200,
    });

    try {
      const qualification = JSON.parse(result.content);

      await ctx.runMutation(internal.messengerBot.storeLeadFromChat, {
        sessionId: args.sessionId,
        facebookId: session.customerFacebookId,
        name: session.customerName,
        healthConcerns: session.context.healthConcerns,
        recommendedProducts: session.recommendedProducts,
        qualificationScore: qualification.score,
        qualificationReason: qualification.reason,
      });

      return qualification;
    } catch {
      return { score: 50, reason: "Unable to parse qualification", suggestedAction: "Follow up manually" };
    }
  },
});

export const storeLeadFromChat = internalMutation({
  args: {
    sessionId: v.string(),
    facebookId: v.string(),
    name: v.string(),
    healthConcerns: v.array(v.string()),
    recommendedProducts: v.array(v.string()),
    qualificationScore: v.number(),
    qualificationReason: v.string(),
  },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query("messengerConversations")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .first();

    if (!session) throw new Error("Session not found");

    return await ctx.db.insert("leads", {
      userId: session.userId,
      name: args.name,
      platform: "facebook",
      message: `Messenger chatbot: ${args.healthConcerns.join(", ")}`,
      interestedProducts: args.recommendedProducts,
      status: "interested",
      whatsappRedirected: false,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      intentLevel: "interested",
    });
  },
});

/**
 * Cron-compatible query — lists qualified conversations without auth.
 * SCALE: indexed on isQualified + bounded take — the full table can grow
 * with every DM ever handled, but the cron only ever processes a small
 * batch of qualified sessions per run.
 */
export const _listConversationsForCron = internalQuery({
  args: {},
  handler: async (ctx) => {
    return await ctx.db
      .query("messengerConversations")
      .withIndex("by_qualified", (q) => q.eq("isQualified", true))
      .take(50);
  },
});

// ===========================================================================
// MESSENGER DM ENGINE — real sending + webhook processing
// ===========================================================================

/**
 * Send a plain text message to a Facebook user via Messenger Send API.
 * Wrapped as an action so httpAction can call it. Returns success flag (never throws).
 */
export const sendMessengerMessage = internalAction({
  args: {
    recipientId: v.string(),
    text: v.string(),
    pageAccessToken: v.string(),
  },
  returns: v.object({ success: v.boolean(), error: v.optional(v.string()) }),
  handler: async (_ctx, args): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await fetch("https://graph.facebook.com/v18.0/me/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipient: { id: args.recipientId },
          message: { text: args.text },
          access_token: args.pageAccessToken,
        }),
      });
      const data = (await res.json()) as {
        recipient_id?: string;
        message_id?: string;
        error?: { message: string };
      };
      if (!res.ok || data.error) {
        return { success: false, error: data.error?.message || `Graph API error ${res.status}` };
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "Unknown error" };
    }
  },
});

/**
 * Store an incoming DM for async processing (reuses pendingReplies queue so the
 * existing every-minute cron picks DMs up with the same paid-user gating).
 */
export const storeIncomingDm = internalMutation({
  args: {
    pageId: v.string(),
    senderId: v.string(),
    senderName: v.optional(v.string()),
    text: v.string(),
    // Messenger's stable message id. It rides as the row's commentId so a
    // redelivered webhook event collides on the by_comment index and is
    // dropped instead of answered twice (P0-1). Absent → timestamp fallback.
    messageId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const commentId = `dm_${args.senderId}_${args.messageId ?? Date.now()}`;
    const existing = await ctx.db
      .query("pendingReplies")
      .withIndex("by_comment", (q) => q.eq("commentId", commentId))
      .first();
    if (existing) return existing._id;
    return await ctx.db.insert("pendingReplies", {
      platform: "facebook",
      pageId: args.pageId,
      fbPostId: `dm_${args.senderId}`, // synthetic post id — DMs skip post matching
      commentId,
      commenterName: args.senderName || "Messenger User",
      commenterId: args.senderId,
      message: args.text,
      processed: false,
      createdAt: Date.now(),
    });
  },
});

/**
 * Cron-compatible version — qualifies leads from ALL active messenger sessions.
 * Iterates over qualified sessions and calls qualifyLeadFromChat for each.
 */
export const cronQualifyLeads = internalAction({
  args: {},
  handler: async (ctx) => {
    // No auth in cron — query conversations directly from DB
    const sessions = (await ctx.runQuery(internal.messengerBot._listConversationsForCron, {})) as Doc<"messengerConversations">[] | null;

    // Filter to qualified sessions that haven't been turned into leads yet
    const qualifiedSessions = (sessions || []).filter(
      (s: any) => s.isQualified && s.stage !== "follow_up"
    );

    let processed = 0;
    for (const session of qualifiedSessions.slice(0, 10)) {
      try {
        await ctx.runAction(internal.messengerBot.qualifyLeadFromChat, {
          sessionId: session.sessionId,
        });
        processed++;
      } catch { /* skip failed sessions */ }
    }

    return { qualified: qualifiedSessions.length, processed };
  },
});
