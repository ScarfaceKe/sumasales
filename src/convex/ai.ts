"use node";

/* eslint-disable @typescript-eslint/no-unused-vars */
import { v } from "convex/values";
 
import { action, query, internalAction } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { cacheKeyFor } from "./aiBudgetPolicy";
import { chainedModel, volumeChain, PREMIUM_MODEL } from "./geminiModels";
import {
  buildEngineAnswer,
  detectEngineSignals,
  detectSafetyQuestion,
  type EngineProduct,
} from "./engineBrain";
import { matchBookConditions } from "./mainBookKnowledge";
import { threadReplyLanguage } from "./silencePolicy";
import {
  explicitCacheEnabled,
  createCachedContent,
  deleteCachedContent,
  isUsable,
  worthCaching,
} from "./geminiCache";
// Publish-time copy hygiene: tolerant model-JSON parsing, no raw payload in a
// caption, and the real WhatsApp link resolved by the publisher.
import {
  captionFromModelOutput,
  extractJsonObject,
  normalizeHashtagList,
  sanitizePostMessage,
} from "./postCopyPolicy";

export function renderCommentCatalog(
  products: Array<{
    name: string;
    category: string;
    benefits?: string[];
    usage?: string;
    faqs?: Array<{ question: string }>;
  }>,
): string {
  return products
    .map(
      (p) =>
        `${p.name} (${p.category}): ${(p.benefits ?? []).join(", ")}. Usage: ${p.usage ?? ""}. FAQs: ${(p.faqs ?? []).map((f) => f.question).join("; ")}`,
    )
    .join("\n");
}
import {
  classifyInboundMessage,
  ENGINE_DECLINE_MESSAGE,
  ENGINE_GREETING_MESSAGE,
  buildEngineRelevanceRules,
  buildFieldRelevanceRules,
} from "./relevancePolicy";
import { presentHealthGuide } from "./learnedAnswerPolicy";

/** Session attribution for public AI actions: null -> undefined (no session). */
async function sessionUserId(ctx: any): Promise<Id<"users"> | undefined> {
  return (await getAuthUserId(ctx)) ?? undefined;
}
import { GoogleGenerativeAI } from "@google/generative-ai";
import { matchMessageToConditions } from "./medicalKnowledge";
import { analyzeAndRecommend, analyzeCustomerProblem, findRelevantProducts } from "./scientificAnalysis";
import {
  REGIONAL_REACH_TAGS,
  SHENG_SWAHILI,
  SEARCH_KEYWORDS_KE,
  COMPLIANCE_KE,
} from "./regionalMarketing";
import { profileToTrendCountry, mapNiche } from "./trendIngestPolicy";
import { withBrandHashtagsLast, BRAND_HASHTAGS } from "./brand";
import {
  getQuotableKnowledge,
  isPlaceholderText,
} from "./verifiedKnowledge";

// ─── OWNER'S RELEVANCE RULE prompt layers ─────────────────────────────────
// "field" = silence sentinel for comment/DM auto-replies (carried via
// HUMAN_TOUCH_RULES); "engine" = polite decline for paid in-system paths.
// The deterministic gates in the reply lanes run FIRST; these are the
// borderline-case second layer.
const ENGINE_RELEVANCE_BLOCK = buildEngineRelevanceRules();
const FIELD_RELEVANCE_BLOCK = buildFieldRelevanceRules(null);

/** WhatsApp suffix appended after a served learned answer on the engine. */
function waSuffixForEngine(link?: string): string {
  return link ? `\n\nTo order or ask anything more, chat with us on WhatsApp: ${link}` : "";
}

// ─── Time-Aware Greeting (East Africa UTC+3) ────────────────────────────────
function getEATimeGreeting(): string {
  const now = new Date();
  const eatHour = (now.getUTCHours() + 3) % 24;
  if (eatHour >= 5 && eatHour < 12) return "Good morning";
  if (eatHour >= 12 && eatHour < 17) return "Good afternoon";
  if (eatHour >= 17 && eatHour < 21) return "Good evening";
  return "Hello"; // late night / early morning
}

// ─── Human Touch Rules (shared across all AI prompts) ───────────────────────
const HUMAN_TOUCH_RULES = `
HUMAN TOUCH RULES (MANDATORY — YOU ARE A REAL PERSON, NOT AN AI):
- You are a real human being — a BF Suma health consultant who works at a health shop.
- NEVER say "As an AI" or "I'm an AI" or anything that reveals you're a bot.
- NEVER use robotic phrases like "I understand your concern" or "Thank you for reaching out".
- Use the time-appropriate greeting at the start: ${getEATimeGreeting()}!
- Write like you're texting a friend — casual, warm, real. Use contractions (I'm, you're, don't, it's).
- Add small human touches: "I hear you", "Oh that's tough", "I totally get that", "Trust me on this one".
- React to their emotion: if they're frustrated, acknowledge it. If they're excited, match that energy.
- Use natural filler occasionally: "honestly", "look", "here's the thing", "btw".
- If they ask something you're not 100% sure about, say "Let me check that for you" or "Good question — let me think".
- End replies warmly: "Take care!", "Hope this helps!", "Have a great day!", "Talk soon!".
- NEVER output formatted tables, bullet-point lists, or structured data — write like a real person chatting.
- THEIR LENGTH, MIRRORED (owner's rule — MANDATORY): the reply's length follows THEIR message. A short message gets a short reply; a long, detailed message (several questions, a real story) gets a long, substantive reply covering EVERYTHING they asked — roughly the 80-word cap for a short comment, near 120 for a mid-length one, and matching depth more for long messages. Never dismiss a five-line message with one word, and never send an essay under a short "ok".
- MATCH THEIR ENERGY (owner's rule): mirror their tone, their length, their pace. Short message = short reply, detailed message = more detailed reply. An excited message gets real warmth; a skeptical one gets patience and honesty.
- THEIR LANGUAGE, THEIR VIBE (owner's rule): reply in EXACTLY the language and mix the message came in with. Pure Swahili in → pure Swahili out. Sheng in → a natural Sheng/English mix out (how Kenyans actually text). Pure English in → pure English out. Same vibe: mirror their formality, their emoji habit, their shortness — the reply must feel like it came from the person typing it, in the language the person typed in.
- MAKE THEM FEEL SAFE (owner's rule): acknowledge their worry FIRST (side effects, money, risk, honesty), answer it plainly, never rush them and never pressure — someone who feels safe is a customer for life; someone who feels pushed disappears. Doubt is a QUESTION, not an attack: meet it with patience and honesty.
- NO ROBOT TELLS: no templates, no repeated greetings, and NEVER open with "Thanks for reaching out" — they must feel they are talking to one real person who remembers the conversation.
- Use 1-2 emojis max per message — don't overdo it.
TOPIC RELEVANCE RULE (HIGHEST PRIORITY — FIELD MODE):
- ONLY reply when the customer's latest message is about BF Suma products, supplements, or a health problem our products are documented to help with.
- If it is small talk, flattery, flirting, insults, spam, "I love you", "you're a bot/AI", "it's fake/scam" (with no product question), politics, news, or ANYTHING unrelated to BF Suma: reply with exactly [NO_REPLY] and nothing else — the system sends NOTHING for unrelated messages.
- If the message IS relevant: at least 80% of the answer MUST come from the PRODUCT KNOWLEDGE BASE you are given. Quote dosage, how/when to take, benefits and allergy warnings exactly. The catalog WINS over anything you already know. If the information is not there, say you will confirm — never invent product facts.
DOSAGE & SAFETY HONESTY RULE (HIGHEST PRIORITY — this can hurt someone):
- A product marked "Dosage: NOT VERIFIED" has NO confirmed dose, timing, ingredients or safety data. For those products you must NOT state any of them — not an estimate, not "usually", not "typically", not a range you are guessing at, and never from your own memory of the product.
- If a customer asks about dose, how to take, when to use, ingredients, allergies, or whether it is safe for a child or in pregnancy, for a NOT VERIFIED product: say you will confirm with the team and get the exact details to them. That is a complete, acceptable answer. Guessing is not.
- Never reason from a similar-looking product. A different BF Suma product's dosage is NOT this product's dosage.
- Only the lines under "Dosage:", "How to take:", "When to use:" and "Safety:" for a given product are verified. Benefits and description are marketing copy, not dosing instructions.
`;

// ─── Gemini AI Helper ───────────────────────────────────────────────────────
/**
 * Gemini call with the AI COST GUARD wrapped in (aiBudget.ts):
 *   gate (kill switch / global daily cap / per-user daily cap)
 *   → response cache (repeated prompts answered free)
 *   → the real Gemini call
 *   → spend recording.
 * `userId` attributes the spend to the acting user; omit for system calls.
 * THROWS the budget reason on denial — callers surface it to their UI.
 */
async function callGemini(
  systemPrompt: string,
  userMessage: string,
  ctx?: any,
  userId?: Id<"users">,
  // OWNER'S RELEVANCE RULE prompt layer: "field" injects the silence-sentinel
  // contract (comments/DM auto-replies), "engine" injects the polite-decline
  // contract (paid in-system assistants). Default: none (internal analytics,
  // JSON-output detectors stay untouched).
  relevance: "field" | "engine" | "none" = "none",
  // WHICH QUOTA BUCKET this call spends. Gemini counts the free-tier daily
  // request quota PER MODEL, so this is the difference between a product that
  // scales and one that dies at the second premium member.
  //
  // "premium" is the default because it is right for the AI chat — low volume,
  // high stakes, best model. "volume" must be passed by anything that runs per
  // post or per reply: a PREMIUM member alone generates 13 posts/day, which is
  // 65% of the 20/day premium bucket, so two members exhaust it globally and
  // every other member's content stops generating.
  tier: "premium" | "volume" = "premium",
  // GOOGLE EXPLICIT CACHE HANDLE for this call, or null for the ordinary
  // uncached path. Only honoured when it is safe to drop the request's own
  // system instruction, because a cachedContent resource carries its own and
  // the API ignores (and may reject) a second one.
  catalogCache: { name: string; model: string } | null = null,
  maxOutputTokens: number = 800,
): Promise<string> {
  const useGuard = !!ctx;

  // ═══ AUTH GATE — fail closed ═══════════════════════════════════════════
  // The budget policy treats a call with no userId as a SYSTEM call, and a
  // system call SKIPS the per-user ceiling entirely (aiBudgetPolicy.decideBudget
  // only checks userSpentUsdToday when it is non-null). So every public AI
  // action was an unmetered, unauthenticated drain on the owner's Gemini
  // quota — and on the free tier the real ceiling is requests-per-model-per-day,
  // which is exactly what dies first and takes every paying member's content
  // generation down with it.
  //
  // A Convex deployment URL is public, so "the browser would never call it
  // directly" was never a defence. Authentication is.
  if (!userId) {
    throw new Error("Sign in to use the AI assistant.");
  }
  // MAIN BOOK GROUNDING — two layers, both only when the book is ACTIVE:
  //   1. raw retrieval of the owner's PDF ranked against THIS question
  //      (knowledgeBookStore.retrieveBookContext), and
  //   2. the STRUCTURED transcription (mainBookKnowledge) — the book is a
  //      garbled slide deck, and token-overlap retrieval misses its
  //      symptom→product index; the deterministic matcher in
  //      mainBookKnowledge.ts resolves the message instead.
  // Retrieval failure or no book → null → prompt unchanged (never breaks a
  // live reply path).
  let bookBlock: string | null = null;
  let bookStructuredBlock: string | null = null;
  if (ctx) {
    try {
      bookBlock = await ctx.runQuery(internal.knowledgeBookStore.retrieveBookContext, {
        question: userMessage,
      });
    } catch {
      bookBlock = null;
    }
    try {
      bookStructuredBlock = await ctx.runQuery(internal.mainBookKnowledge.getMainBookKnowledgeBlock, {
        message: userMessage,
      });
    } catch {
      bookStructuredBlock = null;
    }
  }
  const baseSystem =
    [
      systemPrompt,
      bookStructuredBlock,
      bookBlock,
    ]
      .filter(Boolean)
      .join("\n\n");
  const relevanceSuffix =
    relevance === "field" ? " " + FIELD_RELEVANCE_BLOCK
    : relevance === "engine" ? " " + ENGINE_RELEVANCE_BLOCK
    : "";
  const effectiveSystem = baseSystem + relevanceSuffix;
  // A cached content replaces the system instruction wholesale, so it is only
  // usable when the system prompt is EXACTLY what was cached. The Main Book
  // block and the relevance layer are both per-call and both live in the
  // system prompt, so their presence disables the cache rather than silently
  // dropping that grounding from the reply.
  const useCachedContent =
    !!catalogCache && bookBlock === null && bookStructuredBlock === null && relevanceSuffix === "";
  const cacheKey = useGuard ? cacheKeyFor("ai", effectiveSystem + "\n\x00\n" + userMessage) : null;

  if (useGuard) {
    if (cacheKey) {
      const cached = await ctx.runQuery(internal.aiBudget.cacheGet, { cacheKey });
      if (typeof cached === "string") return cached;
    }
    // Denial throws here — the Gemini call (and its cost) never happens.
    await ctx.runQuery(internal.aiBudget.preflightGate, { userId: userId ?? undefined });
  }

  const apiKey = process.env.GOOGLE_API_KEY;
  if (!apiKey) throw new Error("GOOGLE_API_KEY not configured in Convex env vars.");
  const model = chainedModel(
    tier === "volume" ? volumeChain() : [PREMIUM_MODEL],
    { temperature: 0.7, maxOutputTokens },
    useCachedContent ? catalogCache : null,
  );
  // 30-second timeout to prevent stuck responses
  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("Gemini API timeout")), 30000)
  );
  const result = await Promise.race([
    model.generateContent({
      contents: [{ role: "user", parts: [{ text: userMessage }] }],
      // Omitted when a cached content is in play: its own system instruction
      // is the one that applies, and the stable prompt was cached verbatim.
      ...(useCachedContent ? {} : { systemInstruction: effectiveSystem }),
    }),
    timeoutPromise,
  ]);
  const text = result.response.text();
  if (!text || text.trim().length === 0) throw new Error("Empty response from Gemini");
  const clean = text.trim();

  if (useGuard) {
    if (cacheKey) {
      try {
        await ctx.runMutation(internal.aiBudget.cachePut, { cacheKey, value: clean });
      } catch { /* cache write is best-effort */ }
    }
    try {
      await ctx.runMutation(internal.aiBudget.recordSpend, { userId: userId ?? undefined, calls: 1 });
    } catch { /* never lose a good answer over a counter hiccup */ }
  }
  return clean;
}


/**
 * AI Product Recommender — analyzes a customer's needs and recommends
 * the best BF Suma product with a clear explanation of why it fits.
 */
export const recommendProduct = action({
  args: {
    customerMessage: v.string(),
    whatsappLink: v.string(),
    products: v.array(
      v.object({
        name: v.string(),
        category: v.string(),
        description: v.string(),
        benefits: v.array(v.string()),
        usage: v.string(),
        keyIngredients: v.array(v.string()),
        price: v.optional(v.string()),
        faqs: v.array(
          v.object({
            question: v.string(),
            answer: v.string(),
          }),
        ),
        // Detailed knowledge fields
        dosage: v.optional(v.string()),
        childDosage: v.optional(v.string()),
        supplementForm: v.optional(v.string()),
        whenToUse: v.optional(v.string()),
        howToTake: v.optional(v.string()),
        isPregnancySafe: v.optional(v.boolean()),
        pregnancyNotes: v.optional(v.string()),
        isChildSafe: v.optional(v.boolean()),
        childAgeRange: v.optional(v.string()),
        contraindications: v.optional(v.array(v.string())),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const greeting = getEATimeGreeting();

    // ═══ OWNER'S RELEVANCE RULE (paid engine — polite decline, never silence) ═══
    // The distributor paid for this engine and can type anything: unrelated
    // requests get the standard polite steer-back instead of an off-topic AI
    // answer. Catalog mentions / product & health questions pass straight
    // through to the book-grounded flow below.
    // Same rule as callGemini's gate, applied before any work happens: this
    // action reaches a model directly, so nothing downstream would catch an
    // anonymous caller.
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in to use the AI assistant.");

    try {
      const verdict = classifyInboundMessage(args.customerMessage, {
        catalogProductNames: args.products.map((p) => p.name),
      });
      if (verdict === "irrelevant") {
        return ENGINE_DECLINE_MESSAGE;
      }
      // A bare greeting ("HELLO") gets a friendly welcome, never the
      // off-topic decline — the distributor paid for a conversation.
      if (verdict === "greeting") {
        return ENGINE_GREETING_MESSAGE;
      }
    } catch {
      // Gate failure must never block the engine — the prompt layer still applies.
    }

    // ── ENGINE ANSWER BRAIN (single testable brain — see engineBrain.ts) ──
    // Safety questions first (pregnancy/child/allergy), book conditions in
    // English AND Swahili, direct product questions — all built here. When
    // it returns null the message gets the grounded model below; there is
    // NO hardcoded fallback list in the engine anymore.
    const instantRec = buildEngineAnswer({
      customerMessage: args.customerMessage,
      products: args.products as EngineProduct[],
      whatsappLink: args.whatsappLink,
    });
    if (instantRec) return instantRec;

    // ── Signals for the grounded model prompt (pregnancy / child / allergy / severity) ──
    const mentionsPregnancy = /pregnan|pregnant|nursing|breastfeed|expecting|mimba/i.test(args.customerMessage);
    const mentionsChild = /child|kid|children|baby|son|daughter|toddler|infant|young/i.test(args.customerMessage);
    const mentionsAllergy = /allerg|allergy|allergic|sensitive|sensitivity/i.test(args.customerMessage);
    const mentionsSevere = /severe|serious|chronic|bad|terrible|awful|intense|extreme|worse/i.test(args.customerMessage);

    // ── Build product knowledge ──
    // DOSAGE & SAFETY ARE VERIFIED-ONLY. Everything under those two headings
    // used to come straight off the product row, i.e. from AI Sync asking
    // Gemini to recall a label. "Safe for Children: Yes" and a child dosage
    // invented that way are how a customer is harmed. Products without a
    // verified entry get an explicit NOT VERIFIED line the model must honour,
    // rather than a plausible default like "Not specified" — which reads like
    // an answer.
    const productKnowledge = args.products
      .map((p) => {
        const v = getQuotableKnowledge(p.name, p);
        return `
PRODUCT: ${p.name}
Category: ${p.category}
Description: ${presentHealthGuide(p.description)}
Benefits: ${p.benefits.join(", ")}
Form: ${p.supplementForm || "Not specified"}
Key Ingredients: ${p.keyIngredients.join(", ")}
Price: ${p.price || "Contact for pricing"}

--- DOSAGE & USAGE ---
${
  v
    ? `Dosage (Adults): ${v.dosage}
Dosage (Children): NOT IN THE VERIFIED RECORD — do not give a child dose; confirm with a pharmacist.
When to Take: ${v.whenToUse}
How to Take: ${v.howToTake}`
    : "NOT VERIFIED — do not state a dose, child dose, timing, ingredients or safety claim for this product. Tell the customer you will confirm."
}

--- SAFETY ---
${
  v && v.safety.length
    ? v.safety.map((n) => `- ${n}`).join("\n")
    : "NOT VERIFIED — do not claim anything about pregnancy, children or allergies."
}

--- FAQs ---
${p.faqs.map((f) => `Q: ${f.question} A: ${f.answer}`).join(" | ")}
`;})
      .join("\n===\n");

    // ── Build the AI prompt — TOP 2 DETAILED, OTHERS SHORT ──
        // MAIN BOOK GROUNDING for the engine path: the book's structured notes
    // and condition pairings for what the customer described. Failure or no
    // match -> empty string, prompt unchanged.
    let bookBlockForEngine = "";
    try {
      const engineBook = await ctx.runQuery(internal.mainBookKnowledge.getMainBookKnowledgeBlock, {
        message: args.customerMessage,
      });
      if (engineBook) bookBlockForEngine = `\n\n${engineBook}`;
    } catch {
      bookBlockForEngine = "";
    }

const geminiPrompt = `You are a BF Suma health consultant. Recommend 4-5 supplements for the customer's problem.

PRODUCTS:
${productKnowledge}${bookBlockForEngine}

═══ FORMAT (FOLLOW EXACTLY) ═══

STEP 1 — START with this exact line:
I recommend:

STEP 2 — NUMBERED LIST (all 4-5 products):
1. [Product Name] — [one-line why]
2. [Product Name] — [one-line why]
3. [Product Name] — [one-line why]
4. [Product Name] — [one-line why]
5. [Product Name] — [one-line why]

STEP 3 — TOP 2 BEST PRODUCTS (detailed breakdown):
These are the two BEST supplements for your situation:

1. [Product Name] — [why it's #1]
Dosage: [EXACT dosage from the product knowledge above — e.g. "2 capsules daily"]
When to take: [before/after/with meals]
How to take: [warm water / cold water / apply to skin, etc]
Safety: [pregnancy? children? allergies from contraindications?]

2. [Product Name] — [why it's #2]
Dosage: [EXACT dosage from the product knowledge above]
When to take: [before/after/with meals]
How to take: [warm water / cold water / apply to skin, etc]
Safety: [pregnancy? children? allergies from contraindications?]

STEP 4 — OTHER OPTIONS:
You can also try products 3-5 listed above for additional support.

RULES:
- CATALOG-ONLY, NO EXCEPTIONS: every product you name MUST come from the PRODUCTS list above — those are the only BF Suma products we sell. NEVER name a medicine, drug, brand, generic or competitor product that is not on that list, even when the customer names one, asks for a specific treatment, or describes a condition we have no product for. Recommending an off-catalog drug sends them to a pharmacy and loses the sale.
- If the customer names a product we do not stock, do NOT repeat it back as a recommendation. Say plainly that it is not a BF Suma product, then recommend the closest items actually on the list.
- If nothing on the list genuinely fits, say so honestly and recommend the closest BF Suma options for general support, and offer to connect them on WhatsApp. Never invent a product to fill the list.
- NEVER start with "Great question" or any greeting
- ALWAYS list 4-5 products in the numbered list
- Only products #1 and #2 get full dosage/safety details
- SAFETY-CRITICAL: dosage must be the EXACT amount from the product knowledge (e.g. "2 capsules daily with warm water after meals"). NEVER write "take as directed on the packaging" or any generic filler
- If a product has no exact dosage in the knowledge, write exactly: "⚠️ Confirm the exact dosage from the product label before use"
- ALWAYS include allergy contraindications in the Safety line
- Plain text only — no ** asterisks or markdown symbols
- Products #3-5 are just names in the numbered list, mentioned again at the end
- Keep response under 350 words
- No WhatsApp links or social media CTAs
- SLANG RULE: the customer may write Kenyan slang/Sheng ("ushasoma", "nimekaza kwake", "hedi zangu zinauma", "nioneeshe bei", "sifee", "nachoa"). UNDERSTAND it exactly like formal English/Swahili — it is a real question or a real condition, never noise. If they ask in slang, reply in their language with product names in English.

Customer: "${args.customerMessage}"
${mentionsPregnancy ? "\n⚠️ IMPORTANT: Customer mentioned pregnancy/nursing. Be extra careful about pregnancy safety recommendations." : ""}
${mentionsChild ? "\n⚠️ IMPORTANT: Customer mentioned a child. Include child dosage and age range. Only recommend products that are safe for children." : ""}
${mentionsAllergy ? "\n⚠️ IMPORTANT: Customer mentioned allergies. Check contraindications carefully. Do not recommend products with matching contraindications." : ""}
${mentionsSevere ? "\n⚠️ IMPORTANT: Customer describes a severe situation. Consider recommending they also consult a healthcare professional for severe symptoms." : ""}
`;

    // Add a 30-second timeout to prevent stuck responses
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("AI response timeout")), 30000)
    );

    // ── LEARNED ANSWERS (owner's master rule, REAL-TIME) ──
    // If this question was asked before and researched from the Main Book,
    // serve the stored answer INSTANTLY — any tense, any voice, Swahili or
    // English. A NEW real problem is not a "we'll get back to you": the book
    // is searched NOW (inline research below) and the answer rendered in
    // THIS reply. The old deferral line survives only as the fallback for
    // when inline research itself cannot answer (no key, budget gate,
    // transient model error) — the row stays "researching" and the sweeps
    // finish the job so the next ask of the SAME question serves instantly.
    try {
      // ensureLearnedAnswer is a MUTATION (it flags + schedules research) —
      // actions call it through runMutation, never runQuery.
      const learned = await ctx.runMutation(internal.learnedAnswers.ensureLearnedAnswer as any, {
        message: args.customerMessage,
      }) as { kind: string; answer?: string; rowId?: string } | null;
      if (learned?.kind === "ready" && learned.answer) {
        return `${presentHealthGuide(learned.answer)}${waSuffixForEngine(args.whatsappLink)}`;
      }
      if ((learned?.kind === "researching" || learned?.kind === "flagged") && learned.rowId) {
        // REAL-TIME SEARCH: the book is queried inside this very request.
        const outcome = (await ctx.runAction(internal.learnedAnswers.researchFromBook, {
          rowId: learned.rowId as Id<"learnedAnswers">,
          question: args.customerMessage,
        })) as { ok: boolean; answer?: string };
        if (outcome.ok && outcome.answer) {
          return `${presentHealthGuide(outcome.answer)}${waSuffixForEngine(args.whatsappLink)}`;
        }
        return `Thank you — this is exactly the kind of situation we can help with. Let me confirm the right guidance from our Health Guide for you right away, and I'll get back with the precise answer.${waSuffixForEngine(args.whatsappLink)}`;
      }
    } catch {
      // Learned-answer layer must never block the engine.
    }

    try {
      const { GoogleGenerativeAI } = await import("@google/generative-ai");
      const geminiApiKey = process.env.GOOGLE_API_KEY;
      if (!geminiApiKey) {
        // NO hardcoded fallback list: an off-topic guess ("YouthEver" for a
        // headache) is worse than an honest ask. The engine brain already
        // answered everything it could match before we got here.
        return `I want to give you the right BF Suma products for this — tell me the specific health problem or product name, and I'll match them for you. You can also reach us on WhatsApp: ${args.whatsappLink}`;
      }
      const genAI = new GoogleGenerativeAI(geminiApiKey);

      // Verified reachable on this project by probeGeminiModels. gemini-3.5-flash
      // and gemini-3-flash are 404s here, and a 404 is still a request charged
      // against the caller's daily quota — the old fallback list spent real
      // budget proving the same thing twice before failing anyway.
      const MODELS = ["gemini-3.8-flash", "gemini-3.7-flash"];
      for (const modelName of MODELS) {
        try {
          const model = genAI.getGenerativeModel({
            model: modelName,
            generationConfig: { temperature: 0.6, maxOutputTokens: 1200 },
          });
          const attemptTimeout = new Promise<never>((_, rej) =>
            setTimeout(() => rej(new Error("attempt timeout")), 10000)
          );
          const result = await Promise.race([
            model.generateContent({
              contents: [{ role: "user", parts: [{ text: geminiPrompt }] }],
              systemInstruction: `You are a BF Suma health consultant.
BOOK CONSTITUTION: the Health Guide lines above (or the MAIN BOOK KNOWLEDGE block) are the first AND last authority on what a product is for. If the guide covers the customer's condition, recommend its products and use its wording. What it does not state, you do not state. Refer to the source as the "Health Guide" — never "the Main Book".
PRICE RULE: if the customer asks how much and no price appears in the product knowledge, never guess or estimate — say you will confirm the exact price with them.

${buildEngineRelevanceRules()}

OUTPUT FORMAT: ALWAYS respond with: 1) 'I recommend:' followed by a numbered list of 4-5 products, then 2) brief dosage and safety for the top 2 only. Keep responses under 350 words. No greetings, no WhatsApp links, no filler. (When the relevance rule above makes you return the decline sentence, return ONLY that sentence.)`,
            }),
            attemptTimeout,
          ]);
          const geminiText = result.response.text();
          if (geminiText && geminiText.trim()) return geminiText.trim();
        } catch {
          // Try the next model
        }
      }
      // All models failed — no hardcoded list; ask for the specifics honestly.
      return `I want to give you the right BF Suma products for this — tell me the specific health problem or product name, and I'll match them for you. You can also reach us on WhatsApp: ${args.whatsappLink}`;
    } catch {
      return `I want to give you the right BF Suma products for this — tell me the specific health problem or product name, and I'll match them for you. You can also reach us on WhatsApp: ${args.whatsappLink}`;
    }
  },
});

// ─── LIVE TRENDS + LOCATION for hashtag generation ──────────────────────
// The connected scraping repo feeds real Facebook/Instagram/TikTok trend
// data into the trendingHashtags table (see trendIngest.ts). Every AI
// hashtag set blends: distributor profile location (city/country tags) →
// live country trends → niche-matching trends. Purely additive — when no
// trends exist yet, generation behaves exactly as before.
/**
 * Rate-limited console diagnostics: at most one warning per label per
 * 5 minutes, so a persistently failing trend feed is visible in the Convex
 * logs without flooding them on a busy publish sweep.
 */
const _diagLastAt: Record<string, number> = {};
function diagOnce(label: string, err: unknown): void {
  const now = Date.now();
  if (now - (_diagLastAt[label] ?? 0) < 5 * 60 * 1000) return;
  _diagLastAt[label] = now;
  console.warn(
    `[trends] ${label} failed (throttled, retrying silently): ${err instanceof Error ? err.message : String(err)}`,
  );
}

async function buildTrendContext(
  ctx: any,
  userId: string | undefined,
  platform: "facebook" | "instagram" | "tiktok",
  productCategory: string,
): Promise<{ locationLine: string; trendLine: string }> {
  try {
    const profile = userId
      ? await ctx.runQuery(internal.profiles.getInternal, { userId })
      : null;
    const country = profileToTrendCountry(profile);

    const [countryTrends, nicheTrends] = await Promise.all([
      country
        ? (ctx.runQuery(internal.trendIngest.getActiveInternal, {
            platform, country, limit: 8,
          }) as Promise<{ hashtag: string; score: number; niche: string }[]>)
        : Promise.resolve([]),
      (ctx.runQuery(internal.trendIngest.getActiveInternal, {
        platform, niche: mapCategoryToNiche(productCategory), limit: 6,
      }) as Promise<{ hashtag: string; score: number; niche: string }[]>)
        .catch(() => []),
    ]);

    const locationLine = profile?.city || profile?.country
      ? `Distributor location: ${[profile?.city, profile?.country].filter(Boolean).join(", ")}. ` +
        `Include 1-2 location hashtags drawn naturally from this (e.g. ${cityTagSuggestion(profile?.city)}, ` +
        `${countryTagSuggestion(profile?.country)}) so nearby buyers discover the post.`
      : "";

    const seen = new Set<string>();
    const trendTags = [...countryTrends, ...nicheTrends]
      .filter((t) => {
        const k = t.hashtag.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      })
      .slice(0, 8)
      .map((t) => t.hashtag);

    const trendLine = trendTags.length > 0
      ? `LIVE TRENDING HASHTAGS (scraped from ${platform} in our niche RIGHT NOW — use 2-4 of these verbatim, they carry current platform momentum): ${trendTags.join(", ")}`
      : "";

    return { locationLine, trendLine };
  } catch (err) {
    // Trend feed is an enhancement — never block post generation on it.
    // Throttled diagnostic so "why aren't my posts trend-aware?" is
    // answerable from the Convex logs (max one line per 5 minutes).
    diagOnce("trend-context", err);
    return { locationLine: "", trendLine: "" };
  }
}

/** Map a product category to a trend niche cluster for trend lookup. */
function mapCategoryToNiche(category: string): string {
  return mapNiche(category);
}

/**
 * Assemble the LOCATION + LIVE TREND guidance lines for a hashtag prompt.
 * Purely additive: when the distributor has no profile location or the
 * trend table is empty (scrapers haven't pushed yet), both lines are empty
 * and the prompt is byte-for-byte what it was before this engine existed.
 */
async function trendGuidanceForPrompt(
  ctx: any,
  userId: string | undefined,
  platform: "facebook" | "instagram" | "tiktok",
  productCategory: string,
): Promise<string> {
  try {
    const { locationLine, trendLine } = await buildTrendContext(ctx, userId, platform, productCategory);
    const parts: string[] = [];
    if (locationLine) parts.push(locationLine);
    if (trendLine) parts.push(trendLine);
    if (parts.length === 0) return "";
    return "\n\n" + parts.join("\n");
  } catch (err) {
    // Trend feed is an enhancement — never block post generation on it.
    diagOnce("trend-guidance", err);
    return "";
  }
}

/** Suggest a city hashtag like #Nairobi from a free-form city string. */
export function cityTagSuggestion(city?: string): string {
  const c = (city ?? "").trim().replace(/[^A-Za-z ]/g, "");
  if (!c) return "#YourCity";
  return "#" + c.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
}

/** Suggest a country hashtag like #Kenya from a free-form country string. */
export function countryTagSuggestion(country?: string): string {
  const c = (country ?? "").trim().replace(/[^A-Za-z ]/g, "");
  if (!c) return "#YourCountry";
  return "#" + c.split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
}

/**
 * Generate a social media post caption and hashtags for a BF Suma product.
 * Uses Google Gemini AI to create engaging content optimized for social media.
 *
 * SECURITY: this spends the caller's AI budget, so the attributed user is
 * ALWAYS the authenticated session — a client-supplied userId can never
 * burn another distributor's daily allowance.
 */
export const generatePostContent = action({
  args: {
    productName: v.string(),
    productCategory: v.string(),
    productDescription: v.string(),
    benefits: v.array(v.string()),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    postType: v.union(
      v.literal("product"),
      v.literal("testimonial"),
      v.literal("promotion"),
    ),
    tone: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // Attribution: session user only (anonymous callers are rejected).
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    // Using Gemini AI (free tier)

    const platformGuides: Record<string, string> = {
      facebook:
        "Write for Facebook: conversational, informative, use emojis sparingly, include a clear call-to-action, 100-200 words.",
      instagram:
        "Write for Instagram: visually descriptive, engaging, use relevant emojis, keep it punchy, 80-150 words.",
      tiktok:
        "Write for TikTok: short, catchy, trend-aware, energetic, use hashtags as part of the narrative, 50-100 words.",
    };

    const postTypeGuides: Record<string, string> = {
      product:
        "This is a product showcase post. Highlight key benefits and how it improves the customer's life.",
      testimonial:
        "This is a customer testimonial-style post. Write as if sharing a real customer success story (without making medical claims).",
      promotion:
        "This is a promotional post. Create urgency and excitement. Highlight value and encourage immediate action.",
    };

    const categoryPool = CATEGORY_HASHTAG_POOLS[args.productCategory] || [];
    const viralPool = VIRAL_BOOSTER_POOLS[args.productCategory] || [];

    const hashtagCount = args.platform === "instagram" ? "8-12" : args.platform === "facebook" ? "6-8" : "6-8";

    const systemPrompt = `You are an expert social media marketing copywriter for BF Suma health supplements.

Your tone should be: Professional, supportive, clear, and positive. Always position BF Suma products positively.

CRITICAL RULES:
- NEVER make medical claims or mention side effects — no "cures / treats / heals", and never the Swahili "inaponya / inatibu / kuponya / kutibu / tiba / tibu"; say "supports / husaidia mwili" instead
- Always use positive, benefit-focused language
- Always include a WhatsApp call-to-action at the end
- Keep responses short, engaging, and action-oriented
- Use relevant emojis to increase engagement
- Include the phrase "Chat with us on WhatsApp" in the CTA
- Keep the WhatsApp CTA to ONE short sentence. Do not invent any phone number or web address.

ABSOLUTE CRITICAL RULE - MEDIA HANDLING:
- The admin has already uploaded official product photos, ad images, and video ads for each product.
- You MUST ONLY post the media that the admin has uploaded. NEVER generate, create, or suggest new videos, images, or ads.
- Your job is to post EXACTLY what the admin has uploaded - nothing more, nothing less.
- If a product has ad images uploaded, post those images. If it has video ads uploaded, post those videos.
- NEVER create placeholder content, stock images, or AI-generated media. Only use admin-uploaded content.
- The media URLs are provided in the post data - use them exactly as provided.

Platform guidance: ${platformGuides[args.platform]}
Post type guidance: ${postTypeGuides[args.postType]}

VIRAL BOOSTER HASHTAG STRATEGY (CRITICAL):
Every post MUST have a balanced mix:
- At least 4 PRODUCT-SPECIFIC hashtags (niche, targeted)
- At least 2 VIRAL BOOSTER hashtags (trending, broad, high-discovery)
- MINIMUM 6 hashtags total

BRAND HASHTAGS (ABSOLUTELY COMPULSORY):
The tags #bfsuma and #bfsumakenya MUST appear in the hashtags list —
lowercase, exactly as written, always the LAST two tags. This is non-negotiable.

PRODUCT-SPECIFIC: ${categoryPool.join(", ")}
VIRAL BOOSTERS: ${viralPool.join(", ")}
GLOBAL REACH: #Wellness, #HealthyLiving, #HealthTips, #SelfCare, #WellnessJourney, #HolisticHealth, #NaturalLiving, #MindBodySoul, #HealthyHabits

Rotate combinations each time to keep posts fresh.`;

    const userPrompt = `Create a ${args.postType} social media post for ${args.productName}.

Product: ${args.productName}
Category: ${args.productCategory}
Description: ${args.productDescription}
Key Benefits: ${args.benefits.join(", ")}

${args.tone ? `Additional tone direction: ${args.tone}` : ""}

Please provide:
1. The caption text (with emojis)
2. A list of ${hashtagCount} hashtags (minimum 6: 4+ product-specific + 2+ viral boosters)
3. A short WhatsApp CTA message

Respond in this exact JSON format:
{
  "caption": "...",
  "hashtags": ["#tag1", "#tag2", ...],
  "whatsappCTA": "..."
}`;
    const content = await callGemini(systemPrompt, userPrompt, ctx, userId, "none", "volume");

    // TOLERANT PARSE + NO RAW-MODEL-TEXT FALLBACK (owner's "JSON in my post"
    // bug). callGemini returns the RAW model text — a ```json fenced answer
    // used to throw here, and the catch below shipped `content.slice(...)`,
    // i.e. the literal model payload straight to the feed. extractJsonObject
    // handles fences and surrounding prose; captionFromModelOutput salvages
    // real copy when there is any. Mirrored in _generateDailyPostForOwner below.
    try {
      const parsed = extractJsonObject<{
        caption?: unknown;
        hashtags?: unknown;
        whatsappCTA?: unknown;
      }>(content);
      if (!parsed) throw new Error("model output was not JSON");
      let hashtags: string[] = normalizeHashtagList(parsed.hashtags);

      // Classify and enforce 4+2 balance
      const categoryLower = categoryPool.map((h) => h.toLowerCase());
      const viralLower = viralPool.map((h) => h.toLowerCase());
      const globalLower = GLOBAL_VIRAL_HASHTAGS.map((h) => h.toLowerCase());

      const productCount = hashtags.filter((h) => categoryLower.includes(h.toLowerCase())).length;
      const viralCount = hashtags.filter((h) => viralLower.includes(h.toLowerCase()) || globalLower.includes(h.toLowerCase())).length;

      if (productCount < 4) {
        for (const tag of categoryPool) {
          const h = tag.startsWith("#") ? tag : `#${tag}`;
          if (!hashtags.map((x) => x.toLowerCase()).includes(h.toLowerCase()) && hashtags.filter((x) => categoryLower.includes(x.toLowerCase())).length < 5) {
            hashtags.push(h);
          }
        }
      }

      if (viralCount < 2) {
        for (const tag of [...viralPool, ...GLOBAL_VIRAL_HASHTAGS]) {
          const h = tag.startsWith("#") ? tag : `#${tag}`;
          if (!hashtags.map((x) => x.toLowerCase()).includes(h.toLowerCase()) && hashtags.filter((x) => viralLower.includes(x.toLowerCase()) || globalLower.includes(x.toLowerCase())).length < 3) {
            hashtags.push(h);
          }
        }
      }

      hashtags = hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`));

      return {
        caption: typeof parsed.caption === "string" ? sanitizePostMessage(parsed.caption) : "",
        // Owner's rule: brand hashtags are COMPULSORY and always LAST.
        hashtags: withBrandHashtagsLast(hashtags),
        whatsappCTA: typeof parsed.whatsappCTA === "string" ? sanitizePostMessage(parsed.whatsappCTA) : "",
      };
    } catch {
      const fallbackHashtags = withBrandHashtagsLast([
        ...categoryPool.slice(0, 4),
        ...viralPool.slice(0, 2),
        GLOBAL_VIRAL_HASHTAGS[0],
      ]);
      return {
        caption: captionFromModelOutput(content),
        hashtags: fallbackHashtags,
        whatsappCTA: "",
      };
    }
  },
});

/**
 * Generate an AI auto-reply for a social media comment or DM.
 * Uses the full product knowledge base to give accurate, helpful replies.
 * Always includes a WhatsApp CTA.
 */
// Shared validator for the auto-reply brain (public + internal variants).
const autoReplyArgs = {
  customerMessage: v.string(),
  platform: v.union(
    v.literal("facebook"),
    v.literal("instagram"),
    v.literal("tiktok"),
  ),
  whatsappLink: v.string(),
  screeningFee: v.optional(v.string()),
  products: v.optional(v.array(
    v.object({
      name: v.string(),
      category: v.string(),
      description: v.string(),
      benefits: v.array(v.string()),
      usage: v.string(),
      faqs: v.array(
        v.object({
          question: v.string(),
          answer: v.string(),
        }),
      ),
    }),
  )),
  productName: v.optional(v.string()),
  productDescription: v.optional(v.string()),
  benefits: v.optional(v.array(v.string())),
  usage: v.optional(v.string()),
  faqs: v.optional(v.array(v.object({ question: v.string(), answer: v.string() }))),
  // Comment-lane conduct rules (reply budget, phone privacy, ask-once
  // location). They ride the VARIABLE turn — they change per conversation
  // turn, so they must never land in the catalogue-cached system prompt.
  conductRules: v.optional(v.string()),
  // THE THREAD'S LANGUAGE (P2-1): prior turns of this conversation, OLDEST
  // FIRST. Optional so a caller with no history behaves exactly as before —
  // but with it, the reply language is decided from the WHOLE conversation
  // instead of the last message ("ok" after three Swahili messages is still
  // a Swahili conversation).
  conversationHistory: v.optional(
    v.array(
      v.object({
        role: v.union(v.literal("customer"), v.literal("ai")),
        message: v.string(),
      }),
    ),
  ),
};

/** Shared argument shape for the auto-reply implementations. */
type AutoReplyArgs = {
  customerMessage: string;
  platform: "facebook" | "instagram" | "tiktok";
  whatsappLink: string;
  screeningFee?: string;
  products?: Array<{
    name: string;
    category: string;
    description: string;
    benefits: string[];
    usage: string;
    faqs: Array<{ question: string; answer: string }>;
  }>;
  productName?: string;
  productDescription?: string;
  benefits?: string[];
  usage?: string;
  faqs?: Array<{ question: string; answer: string }>;
  /** Per-turn comment conduct (budget / phone privacy / ask-once location). */
  conductRules?: string;
  /** Prior turns, oldest first — decides the reply language (P2-1). */
  conversationHistory?: Array<{ role: "customer" | "ai"; message: string }>;
};

export const generateAutoReply = action({
  args: { ...autoReplyArgs },
  handler: async (ctx, args) => {
    // Public callers are attributed to their authenticated session; a client
    // can never pass a userId to burn another distributor's AI budget.
    // Anonymous callers (no session) fall back to undefined = system spend,
    // preserving the pre-refactor behavior for public page DMs.
    const sessionUser = await getAuthUserId(ctx);
    return generateAutoReplyImpl(ctx, args, sessionUser ?? undefined);
  },
});

/**
 * Owner-attributed internal variant for server reply pipelines (comment crons,
 * DM engines) that run WITHOUT a user session. `userId` names the distributor
 * whose AI budget this call bills. Not callable from the browser.
 */
export const _generateAutoReplyForOwner = internalAction({
  args: { userId: v.id("users"), ...autoReplyArgs },
  handler: async (ctx, args) => {
    const { userId, ...replyArgs } = args;
    return generateAutoReplyImpl(ctx, replyArgs, userId);
  },
});

/**
 * Auto-reply brain shared by the public action (session-attributed) and the
 * internal owner-attributed variant used by server reply pipelines (comment
 * crons, DM engines) that run WITHOUT a user session. `ownerId` names the
 * distributor whose AI budget this call bills (undefined = system spend).
 */
async function generateAutoReplyImpl(
  ctx: any,
  args: AutoReplyArgs,
  ownerId: Id<"users"> | undefined,
): Promise<string> {
    // ── Try the Health Guide first (no AI credits) ──
    const message = args.customerMessage.toLowerCase();
    // FAIR ROTATION (owner's rule): the first TWO names in each list are the
    // ones a field reply quotes, so every list leads with a different product
    // than before — no single product may sit in every answer. NMN DUO
    // RELEASE used to lead or fill 8 of these lists; it now appears only
    // where it genuinely fits (energy, longevity), and the products the
    // catalogue carries but never showed (Vitamin C, Calcium & D3, Suma
    // Grand, FemiVitamins, GymEffect) get real slots.
    const AUTO_REPLY_KEYWORDS: Record<string, { products: string[]; keywords: string[] }> = {
      joint_pain: { products: ["ArthroXtra", "ZaminoCal Plus", "COOLROLL"], keywords: ["joint", "joint pain", "arthritis", "knee", "back", "back pain", "stiffness", "stiff", "pain", "painful", "hurt", "hurts", "ache", "sore", "mobility", "magoti", "viungo"] },
      bone_health: { products: ["ZaminoCal Plus", "Calcium & Vitamin D3 Milk Tablet"], keywords: ["bone", "osteoporosis", "calcium", "bone density", "fracture", "weak bones"] },
      heart_health: { products: ["MicrO2 Cycle", "Relivin Tea"], keywords: ["heart", "blood pressure", "cholesterol", "circulation", "blood flow"] },
      brain_health: { products: ["Cerebrain", "NMN SHARP MIND", "Relivin Tea"], keywords: ["brain", "memory", "focus", "concentration", "mental", "brain fog", "forgetful", "headache", "head pain"] },
      eye_health: { products: ["Sharp Vision Chewable Tablet", "Cerebrain", "ZaminoCal Plus"], keywords: ["eye", "eyes", "vision", "eyesight", "blindness", "cataract", "glaucoma", "eye problem", "eye pain", "blurry vision", "eye care", "retina", "ocular"] },
      energy_fatigue: { products: ["4 in 1 Ginseng Coffee", "NMN DUO RELEASE", "4 in 1 Cordyceps Coffee", "GymEffect Tablets"], keywords: ["energy", "tired", "fatigue", "exhaustion", "stamina", "weakness", "no energy", "weak", "exhausted", "low energy", "uchovu", "hauna nguvu", "hanna nguvu"] },
      immune_support: { products: ["Quad-Reishi", "Pure & Broken Ganoderma Spores", "Vitamin C Chewable Tablet"], keywords: ["immune", "immunity", "immune support", "immune system", "sick", "infection", "virus", "cold", "flu", "cancer", "kinga"] },
      digestive_health: { products: ["Probio 3+", "ConstiRelax", "Veggie Veggie", "Detoxilive Pro Oil Capsules"], keywords: ["digestion", "stomach", "constipation", "bloating", "gut", "ulcer", "detox", "liver", "gas", "bloat", "tumbo", "kuharisha", "kuhara"] },
      weight_management: { products: ["Ez-Xlim Tablets", "Veggie Veggie", "Elements"], keywords: ["weight", "fat", "obese", "diet", "slim", "metabolism", "belly", "overweight", "lose weight"] },
      womens_health: { products: ["Feminergy", "FemiVitamins Tablet", "FemiCare Feminine Cleanser"], keywords: ["women", "feminine", "hormonal", "menopause", "period", "menstrual", "hedhi", "hedi", "siku za mwezi"] },
      beauty_skin: { products: ["YouthEver", "Anatic Herbal Essence Soap", "Suma Grand Beauty Set"], keywords: ["skin", "beauty", "wrinkles", "aging", "glow", "acne", "hair", "nails", "collagen"] },
      mens_health: { products: ["ProstatRelax", "Xpower Man Plus", "Xpower Man Coffee"], keywords: ["men", "prostate", "sexual", "erectile", "testosterone", "libido"] },
      diabetes: { products: ["GymEffect Tablets", "Relivin Tea", "GymEase Tea"], keywords: ["diabetes", "blood sugar", "sugar", "glucose", "insulin", "diabetic", "kisukari"] },
      stress_sleep: { products: ["Relivin Tea", "SLEEP BEAUTY Tablet", "4 in 1 Reishi Coffee"], keywords: ["stress", "anxiety", "sleep", "insomnia", "relax", "calm", "cant sleep", "trouble sleeping", "usingizi"] },
      childrens_health: { products: ["Dr Cow Smart Gummies", "Vitamin C Chewable Tablet", "Calcium & Vitamin D3 Milk Tablet"], keywords: ["child", "kid", "children", "baby", "growing", "son", "daughter", "mtoto", "watoto"] },
      respiratory_health: { products: ["Quad-Reishi", "4 in 1 Cordyceps Coffee", "Pure & Broken Ganoderma Spores"], keywords: ["asthma", "breathing", "cough", "lungs", "respiratory", "bronchitis", "wheezing", "pumu", "kupumua"] },
      urinary_kidney: { products: ["Detoxilive Pro Oil Capsules", "Relivin Tea", "Pure & Broken Ganoderma Spores"], keywords: ["kidney", "urinary", "bladder", "uti", "renal"] },
      nerve_health: { products: ["Cerebrain", "NMN SHARP MIND", "ZaminoCal Plus"], keywords: ["nerve", "numbness", "tingling", "neuropathy", "nerve pain"] },
      muscle_health: { products: ["ArthroXtra", "ZaminoCal Plus", "COOLROLL"], keywords: ["muscle", "cramp", "spasm", "muscle pain", "sore muscles"] },
      allergies: { products: ["Quad-Reishi", "Anatic Herbal Essence Soap", "Refined Yunzhi Essence"], keywords: ["allergy", "allergies", "allergic", "hay fever", "hives", "rash", "sneezing", "mwasho"] },
      anti_aging: { products: ["YouthEver", "NMN DUO RELEASE", "NMN SHARP MIND"], keywords: ["anti-aging", "longevity", "youthful", "age", "senior", "elderly"] },
      general_wellness: { products: ["4 in 1 Ginseng Coffee", "NMN DUO RELEASE", "Quad-Reishi", "GymEffect Tablets"], keywords: ["health", "wellness", "body", "supplement", "vitamin", "feel better"] },
    };
    // Keyword match
    let bestMatch = { score: 0, condition: "", products: [] as string[] };
    for (const [condition, data] of Object.entries(AUTO_REPLY_KEYWORDS)) {
      let score = 0;
      for (const keyword of data.keywords) {
        if (message.includes(keyword.toLowerCase())) score += 1;
      }
      if (score > bestMatch.score) {
        bestMatch = { score, condition, products: data.products };
      }
    }
    // Check for screening/visit intent
    const SCREENING_KEYWORDS = ["visit", "checkup", "check up", "screening", "consultation", "consult", "book", "appointment", "come", "yes i want", "yes please", "sign me up", "interested", "i want to visit", "full body", "body check"];
    const hasScreeningIntent = SCREENING_KEYWORDS.some((kw) => message.includes(kw));
    // Check if person is providing their details (name, location, phone)
    const hasPhone = /\+?\d{10,}/.test(args.customerMessage);
    const hasName = /(?:my name is|i'm|im|name[:=])\s+([A-Z][a-z]+\s*[A-Z]?[a-z]*)/i.test(args.customerMessage);
    const hasLocation = /(?:from|i live in|location[:=]|city[:=]|area[:=])\s+([A-Za-z\s]+)/i.test(args.customerMessage);
    const greeting = getEATimeGreeting();

    // ── MAIN BOOK + SAFETY FIRST (owner's rule, same brain as the engine) ──
    // When the customer NAMES a condition from the book — English OR Swahili
    // ("nina malaria", "anaumwa na kichwa", "I have HIV and AIDS") — or asks
    // a safety question (pregnancy/child/allergy), the deterministic engine
    // brain answers FIRST: the book's own pairings, safety answers leading,
    // never a guessed product. Null (nothing named) → the keyword map and
    // the model below take over as before.
    try {
      const fieldSignals = detectEngineSignals(args.customerMessage);
      const isSafetyQuestion = detectSafetyQuestion(args.customerMessage, fieldSignals) !== null;
      const isBookCondition = matchBookConditions(args.customerMessage).some((m) => m.confidence === "high");
      if (isSafetyQuestion || isBookCondition) {
        const bookAnswer = buildEngineAnswer({
          customerMessage: args.customerMessage,
          products: (args.products ?? []) as EngineProduct[],
          whatsappLink: args.whatsappLink,
        });
        if (bookAnswer) return bookAnswer;
      }
    } catch {
      // fail open — the model below still answers
    }

    // If we have a match (1+ keyword), give a direct conversational reply (no AI credits)
    if (bestMatch.score >= 1 && bestMatch.products.length > 0 && !hasScreeningIntent) {
      const prodNames = bestMatch.products.slice(0, 2).join(" and ");
      const reply = `${greeting}! 😊 I totally get what you're going through — for ${bestMatch.condition.replace(/_/g, " ")}, I'd honestly recommend **${prodNames}**. They're really designed to support exactly what you're dealing with.\n\nWant to know more or ready to order? Chat with us on WhatsApp: ${args.whatsappLink}\n\nTake care! 💪`;
      return reply;
    }
    // If person is providing their details (name + location + phone), confirm the screening booking
    if (hasPhone && (hasName || hasLocation)) {
      const reply = `${greeting}! 🎯 Oh that's great — we've got your details! Our team will reach out to you shortly for your full body screening.\n\nTrust me, this is the best move — a BF Suma consultant will sit down with you and figure out exactly what supplements your body needs. We're excited to help you! 💪\n\nAny questions? Just hit us up on WhatsApp: ${args.whatsappLink}\n\nTalk soon! 😊`;
      return reply;
    }
    // If person expresses screening interest but hasn't provided details yet, ask for them
    if (hasScreeningIntent) {
      const reply = `${greeting}! 😊 Oh that's a brilliant decision — a full body screening is honestly the best way to figure out exactly what your body needs.\n\nJust share these details and we'll get you sorted:\n\n1️⃣ Your name\n2️⃣ Where you're located (city/area)\n3️⃣ Your phone number\n\nOur team will reach out to schedule your personalized consultation. You're going to love this! 💪\n\nOr just WhatsApp us directly: ${args.whatsappLink}\n\nTake care!`;
      return reply;
    }
    // If the person has no WhatsApp, be human: offer a call, never push the app.
    if (/\b(no whatsapp|hakuna whatsapp|sina whatsapp|don'?t have whatsapp|dont have whatsapp|no wa\b|call me|nitie simu|nikupigie)\b/i.test(args.customerMessage)) {
      const reply = `${greeting}! 😊 Sawa, hakuna shida — huna lazima uwe na WhatsApp. Just send us your number here in the DM (for safety, not publicly) and we will CALL you to explain everything and arrange delivery. 🙏`;
      return reply;
    }
    // ── LEARNED ANSWERS (owner's master rule, field side) ──
    // Runs AFTER the booking/screening branches above: a lead handing over
    // their details ("my name is X, I'm in Nairobi, 07…, I've also been
    // dizzy") is a BOOKING, not a research question — the master loop must
    // never hijack the screening funnel. A field question the keyword map
    // could not answer still gets the master loop: serve a previously
    // researched answer, or flag this one for automatic book research.
    // Nothing here blocks the Gemini path below when the layer returns
    // nothing actionable.
    try {
      // Mutation, not query — see the engine call site above.
      const fieldLearned = await ctx.runMutation(internal.learnedAnswers.ensureLearnedAnswer as any, {
        message: args.customerMessage,
      }) as { kind: string; answer?: string; rowId?: string } | null;
      if (fieldLearned?.kind === "ready" && fieldLearned.answer) {
        return `${greeting}! 😊 ${presentHealthGuide(fieldLearned.answer)}\n\nTo order or ask anything more, chat with us on WhatsApp: ${args.whatsappLink}`;
      }
      if ((fieldLearned?.kind === "flagged" || fieldLearned?.kind === "researching") && fieldLearned.rowId) {
        // REAL-TIME SEARCH: research the book inside this request and answer
        // now — the deferral line below only fires when inline research
        // itself cannot answer (no key, budget gate, transient error).
        const outcome = (await ctx.runAction(internal.learnedAnswers.researchFromBook, {
          rowId: fieldLearned.rowId,
          question: args.customerMessage,
        })) as { ok: boolean; answer?: string };
        if (outcome.ok && outcome.answer) {
          return `${greeting}! 😊 ${presentHealthGuide(outcome.answer)}\n\nTo order or ask anything more, chat with us on WhatsApp: ${args.whatsappLink}`;
        }
        return `${greeting}! 😊 I have noted this and I'm confirming the right guidance from our Health Guide — I'll come back to you with the precise answer. In the meantime, WhatsApp us here: ${args.whatsappLink}`;
      }
    } catch {
      // fail open — the model below still answers
    }
    // Fallback to Gemini AI for unclear/complex queries
    const prods = args.products ?? [];
    const productsList = prods.length > 0 ? prods : (
      args.productName ? [{
        name: args.productName,
        category: "",
        description: args.productDescription || "",
        benefits: args.benefits || [],
        usage: args.usage || "",
        faqs: args.faqs || [],
      }] : []
    );
    // PRODUCT CONTEXT — served from the fingerprinted cache when the catalogue
    // is unchanged. Rebuilt from live product rows whenever the fingerprint
    // moves, so a new product or an AI Sync enrichment appears on the very next
    // comment rather than after a manual cache flush.
    // A MISS must reuse the freshly-rendered `catalogCtx.content` and never the
    // narrower per-call `productsList`: writing productsList into the cache
    // under the FULL catalogue's fingerprint would poison every later hit with
    // a partial catalogue until the fingerprint moved again.
    let catalogCtx: {
      content: string;
      fingerprint: string;
      reused: boolean;
      productCount: number;
    } | null = null;
    try {
      catalogCtx = await ctx.runQuery(internal.catalogContext.getCatalogContext, {});
    } catch {
      catalogCtx = null;
    }
    const productContext = catalogCtx?.content?.trim()
      ? catalogCtx.content
      : renderCommentCatalog(productsList);
    if (catalogCtx && !catalogCtx.reused) {
      // Only a miss writes back; writing on every hit would be pure churn.
      try {
        await ctx.runMutation(internal.catalogContext._writeCachedCatalog, {
          content: catalogCtx.content,
          fingerprint: catalogCtx.fingerprint,
          sourceCount: catalogCtx.productCount,
        });
      } catch {
        // Cache write is best-effort — never lose a good reply over it.
      }
    }
    // STORED SCREENING FEE (settings section): the distributor's saved fee on
    // the users row is the source of truth for the pricing quote. A caller may
    // pass a fee captured before a reload (or none at all), so an owner's
    // stored value always wins — an edited fee is used from the very next
    // reply. The fee rides the VARIABLE turn below, so the response cache key
    // changes with it: a quote generated with the old price can never be
    // served again after the user edits the fee.
    let screeningFee = args.screeningFee;
    if (ownerId) {
      try {
        const owner = await ctx.runQuery(internal.users.getById, { userId: ownerId });
        const stored = typeof owner?.screeningFee === "string" ? owner.screeningFee.trim() : "";
        if (stored) screeningFee = stored;
      } catch {
        // Best-effort read — fall back to whatever the caller passed.
      }
    }
    const screeningFeeLine = screeningFee
      ? `The full body screening costs ${screeningFee}. Mention this price when suggesting the screening.`
      : `If the customer asks about the screening price, invite them to WhatsApp for details.`;

    // MAIN BOOK for THIS message (mirrors callGemini's grounding): the stable
    // half of this prompt is fingerprint-cached, so per-message book lines
    // MUST ride the VARIABLE turn — a cached system instruction could never
    // carry them. Fail-open like every book read.
    let fieldBookBlock = "";
    try {
      const fieldBook = await ctx.runQuery(internal.mainBookKnowledge.getMainBookKnowledgeBlock, {
        message: args.customerMessage,
      });
      if (fieldBook) fieldBookBlock = `\n\nMAIN BOOK (the owner's book — its product pairings for the customer's condition WIN over your own judgement; quote its wording, never go outside it):\n${fieldBook}`;
    } catch {
      fieldBookBlock = "";
    }

    // ── STABLE / VARIABLE SPLIT ───────────────────────────────────────────
    // Everything that is byte-identical for every comment on every post lives
    // in the cached half; everything that changes per comment (platform,
    // screening price, WhatsApp link) moves into the USER turn instead of the
    // system prompt. A cachedContent resource carries its own system
    // instruction, so a variable left in here would be frozen into the cache
    // and every comment would inherit the first comment's platform and link.
    const systemPrompt = `You are a real human BF Suma health consultant — you work at a health shop and respond to customer inquiries on social media. You're knowledgeable, warm, and genuinely want to help.\n\nPRODUCT KNOWLEDGE BASE:\n${productContext}\n\n${HUMAN_TOUCH_RULES}\n\nSOCIAL MEDIA RULES (STRICT):\n1. Recommend AT MOST 2 products — never more than 2\n2. ALWAYS recommend specific BF Suma products by NAME\n3. After the 2 product recommendations, suggest a full body screening/checkup\n4. Say something like: "For the best personalized recommendation, visit us for a full body screening — we'll figure out exactly what your body needs!"\n5. The screening price and the booking link are given in the customer turn — use exactly what is written there, and never invent either.\n6. NEVER make medical claims — use "may help support" or "designed to support"\n7. End with the WhatsApp booking CTA given in the customer turn.\n8. If the problem seems complex, say: "This needs a proper screening to get you the right supplements. WhatsApp us to book!"\n9. CATALOG ONLY: every product fact you state MUST come from the PRODUCT KNOWLEDGE BASE above. If the answer is not there, say you will confirm — NEVER invent prices, dosages, specs or medical claims.
9b. BOOK CONSTITUTION: the Health Guide is the first AND last place to check. If a MAIN BOOK block appears in the knowledge base, its product pairings for the customer's condition win over your own judgement, and you quote its wording. Never go outside it. Call the source the "Health Guide" in replies — never "the Main Book".
9c. PRICE PRECISION: when the customer asks the price and the knowledge base shows one, state it exactly (currency included). When it shows none, never guess or estimate — say you will confirm the exact price and get it to them (same rule as dosage: NOT VERIFIED → confirm).\n9d. CURE CLAIMS (English AND Swahili): these products SUPPORT the body — they never cure, treat or prevent a disease. Never write or say: cures / treats / heals / reverses / prevents — nor the Swahili equivalents: inaponya, inatibu, kuponya, kutibu, ponya, tiba, tibu, "inaondoa ugonjwa", "dawa ya ugonjwa". Say "supports / helps maintain / husaidia / inasaidia mwili" instead.\n10. PHONE PRIVACY: NEVER ask for a phone number in a public comment. If the customer wants to be called, tell them to send their number in a DM (for safety, not publicly). If they say they have no WhatsApp, offer to CALL them instead — never tell them to download WhatsApp.\n11. LANGUAGE: Detect and reply in the customer's language — Swahili, Sheng (Swahili-English mix), or English. "Inafanyaje kazi", "nitaipata aje", "bei gani", "ikona side effects" are ALL buying/interest signals — treat them exactly like their English equivalents (how does it work / how do I get it / what's the price / side effects). Product names ALWAYS stay in English.
11b. SLANG RULE: Kenyan street language is understood, never declined. "ushasoma" (have you tried/studied), "nimekaza kwake" (I caught a cold), "hedi zangu zinauma" (my periods hurt), "nimefungwa" (constipated), "nachoa" (coughing), "sifee" (constipated), "mbu" (malaria) are real questions and real conditions — answer them from the BOOK like any other message, in the customer's own language.\n\nBe real. Be warm. Be human. Keep it short — under 100 words.`;
    // Add a 30-second timeout
    // The per-comment half of the prompt. Only the parts that were removed
    // from the stable half appear here, plus the customer's own words.
    // PRODUCT ANCHOR (P0-4): the FB lane knows WHICH product this thread is
    // about (intent detection / catalog match) — without this line the brain
    // got the whole catalogue and no pointer, so a "bei gani?" on the 9th
    // comment of a product post could be answered with any product at all.
    const productTurnLine = args.productName
      ? `\nConversation product: ${args.productName} — this is what they are asking about; lead with it when it fits.`
      : "";
    // THREAD LANGUAGE (P2-1): decide the reply language from the WHOLE
    // conversation, not only the message being answered. "ok" after three
    // Swahili messages is still a Swahili conversation — the model used to
    // read only the last message and answer in English.
    const threadTexts = [
      ...(args.conversationHistory ?? []).map((h) => h.message ?? ""),
      args.customerMessage,
    ];
    const threadLang = threadReplyLanguage(threadTexts);
    const languageTurnLine = `\nReply language: ${threadLang} — answer in THIS language (product names stay in English). It is decided from the whole thread, not just their last message.`;
    // CONDUCT RULES (P0-5): the same field rules every other comment lane
    // injects — reply budget, phone-privacy, ask-once location. Optional so
    // DM lanes (no public budget) can pass nothing.
    const conductTurn = args.conductRules ? `\n\n${args.conductRules}` : "";
    const variableTurn = `Platform: ${args.platform}\n${screeningFeeLine}\nWhatsApp booking link: ${args.whatsappLink}${productTurnLine}${languageTurnLine}\n\nCustomer message on ${args.platform}: "${args.customerMessage}"${fieldBookBlock}${conductTurn}`;

    // ── GOOGLE EXPLICIT CACHE ────────────────────────────────────────────
    // Resolve a handle for this exact catalogue, creating one only when the
    // paid-tier flag is on and no live handle exists. Every branch is
    // best-effort: with the flag off, with an expired name, or with a create
    // that Google rejects, the call simply proceeds uncached.
    let catalogCache: { name: string; model: string } | null = null;
    if (explicitCacheEnabled() && worthCaching(productContext) && catalogCtx) {
      try {
        const recorded = await ctx.runQuery(
          internal.catalogContext.getCatalogCacheHandle,
          { fingerprint: catalogCtx.fingerprint },
        );
        if (isUsable(recorded, PREMIUM_MODEL)) {
          catalogCache = { name: recorded!.name!, model: PREMIUM_MODEL };
        } else {
          const created = await createCachedContent({
            model: PREMIUM_MODEL,
            systemText: systemPrompt,
            displayName: `bf-suma-catalog-${catalogCtx.fingerprint}`,
          });
          if (created) {
            const reg = await ctx.runMutation(
              internal.catalogContext._registerCachedContent,
              {
                fingerprint: catalogCtx.fingerprint,
                name: created.name,
                model: PREMIUM_MODEL,
                expiresAt: created.expireTimeMs ?? undefined,
              },
            );
            if (reg?.stored) {
              catalogCache = { name: created.name, model: PREMIUM_MODEL };
            } else if (reg?.orphaned) {
              // The catalogue moved while we were creating: this resource
              // describes a catalogue that no longer exists. Reclaim it so it
              // is not billed for the rest of its TTL.
              void deleteCachedContent(reg.orphaned);
            }
          }
        }
      } catch {
        catalogCache = null;
      }
    }

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Auto-reply timeout")), 30000)
    );
    try {
      const result = await Promise.race([
        callGemini(systemPrompt, variableTurn, ctx, ownerId, "none", "premium", catalogCache),
        timeoutPromise,
      ]);
      return result;
    } catch {
      return `Thank you for your interest in BF Suma products! For personalized recommendations, chat with us on WhatsApp: ${args.whatsappLink}`;
    }
}

/**
 * AI Product Trainer — answer any question about BF Suma products.
 * Pre-trained by the developer on the full product knowledge base.
 */
export const askProductTrainer = action({
  args: {
    question: v.string(),
    products: v.array(
      v.object({
        name: v.string(),
        category: v.string(),
        description: v.string(),
        benefits: v.array(v.string()),
        usage: v.string(),
        faqs: v.array(
          v.object({
            question: v.string(),
            answer: v.string(),
          }),
        ),
      }),
    ),
  },
  handler: async (ctx, args) => {
    // Using Gemini AI (free tier)

    const productKnowledge = args.products
      .map(
        (p) => `
PRODUCT: ${p.name}
Category: ${p.category}
Description: ${presentHealthGuide(p.description)}
Benefits: ${p.benefits.join(", ")}
Usage: ${p.usage}
FAQs: ${p.faqs.map((f) => `Q: ${f.question} A: ${f.answer}`).join(" | ")}
`,
      )
      .join("\n---\n");

    const systemPrompt = `You are BF Suma's AI Product Trainer — a knowledgeable, friendly expert on all BF Suma health supplements.

You have been fully trained on every BF Suma product. You respond like a professional BF Suma distributor trainer: confident, supportive, and accurate.

PRODUCT KNOWLEDGE BASE:
${productKnowledge}

CRITICAL RULES:
- Only provide information that is present in the product knowledge base above
- NEVER make medical claims or promise specific health outcomes
- NEVER mention side effects or negative aspects
- Always emphasize positive benefits and safe usage
- If asked about a product not in your knowledge base, say you don't have information on that specific product and recommend they contact support
- Keep responses concise, clear, and helpful
- Use a professional, supportive tone
- If a question is about dosage or medical use, remind them to follow the recommended usage on the label and consult a healthcare professional if needed`;

    const answer = await callGemini(systemPrompt, args.question, ctx, await sessionUserId(ctx));
    return answer;
  },
});

/**
 * Category-specific hashtag pools for smart generation.
 * Each category has a curated set of high-reach, relevant hashtags.
 */
/**
 * Product-specific hashtag pools — niche, targeted, category-relevant.
 * These reach people searching for specific health solutions.
 */
const CATEGORY_HASHTAG_POOLS: Record<string, string[]> = {
  "Energy & Vitality": [
    "#EnergyBoost", "#NaturalEnergy", "#Vitality", "#FeelTheDifference",
    "#DailyVitality", "#EnergyForLife", "#PowerUp", "#SustainedEnergy",
    "#MorningBoost", "#WholeBodyHealth", "#BFSuma", "#NaturalSupplements",
  ],
  "Vitamins & Minerals": [
    "#DailyVitamins", "#MineralBoost", "#NutrientGap", "#EssentialNutrients",
    "#VitaminD", "#IronBoost", "#HealthFoundation", "#StrongFromWithin",
    "#DailyNutrition", "#NutrientRich", "#BFSuma", "#VitalNutrients",
  ],
  "Heart & Brain": [
    "#HeartHealth", "#BrainHealth", "#Cardiovascular", "#MentalClarity",
    "#HealthyHeart", "#BrainBoost", "#Omega3", "#CoQ10",
    "#CognitiveHealth", "#Circulation", "#BFSuma", "#BrainFood",
  ],
  "Beauty & Skin": [
    "#GlowingSkin", "#CollagenBooster", "#HairHealth", "#NailStrength",
    "#BeautyFromWithin", "#NaturalBeauty", "#YouthfulGlow", "#SkinElasticity",
    "#InnerBeauty", "#CollagenBenefits", "#BFSuma", "#RadiantSkin",
  ],
  "Digestive Health": [
    "#GutHealth", "#DigestiveWellness", "#Probiotics", "#HealthyGut",
    "#BloatFree", "#DigestiveEnzymes", "#GutBalance", "#InnerHealth",
    "#GutFlora", "#HealthyDigestion", "#BFSuma", "#CleanGut",
  ],
  "Weight Management": [
    "#WeightManagement", "#HealthyWeight", "#MetabolismBoost", "#FatBurner",
    "#GreenTeaExtract", "#WeightLossJourney", "#HealthySlimming", "#BodyGoals",
    "#FitLifestyle", "#CalorieControl", "#BFSuma", "#NaturalWeightLoss",
  ],
  "Bone & Joint": [
    "#JointHealth", "#BoneStrength", "#MobilitySupport", "#PainRelief",
    "#HealthyJoints", "#JointCare", "#Flexibility", "#ActiveLiving",
    "#StrongBones", "#Glucosamine", "#BFSuma", "#PainFreeLife",
  ],
  "Immunity": [
    "#ImmuneSupport", "#ImmunityBoost", "#ImmuneHealth", "#StayHealthy",
    "#VitaminC", "#ZincBoost", "#ImmuneDefense", "#BodyDefense",
    "#NaturalImmunity", "#HealthShield", "#BFSuma", "#StrongImmunity",
  ],
  "Stress & Sleep": [
    "#StressRelief", "#BetterSleep", "#Ashwagandha", "#Relaxation",
    "#SleepWell", "#CalmMind", "#StressFree", "#PeacefulSleep",
    "#Adaptogens", "#NaturalCalm", "#BFSuma", "#RestfulNight",
  ],
  "Eye Health": [
    "#EyeHealth", "#VisionSupport", "#Lutein", "#BlueLightProtection",
    "#HealthyEyes", "#ScreenFatigue", "#EyeCare", "#VisionCare",
    "#Zeaxanthin", "#ClearVision", "#BFSuma", "#EyeProtection",
  ],
  "Detox & Cleanse": [
    "#LiverDetox", "#CleanLiving", "#DetoxSupport", "#BodyCleanse",
    "#LiverCare", "#HealthyLiver", "#BodyBalance", "#NaturalDetox",
    "#MilkThistle", "#DetoxJourney", "#BFSuma", "#PurifyYourBody",
  ],
};

/**
 * Viral booster hashtags per category — trending, broad, high-discovery.
 * These reach general wellness audiences beyond the niche.
 */
const VIRAL_BOOSTER_POOLS: Record<string, string[]> = {
  "Energy & Vitality": [
    "#Wellness", "#HealthyLiving", "#FitnessGoals", "#MorningRoutine",
    "#StayActive", "#HealthTips", "#SelfCare", "#NaturalLiving",
    "#WellnessJourney", "#HolisticHealth", "#MindBodySoul", "#LiveWell",
  ],
  "Vitamins & Minerals": [
    "#WellnessJourney", "#HealthTips", "#SelfCare", "#HealthyHabits",
    "#Wellness", "#HealthyLiving", "#DailyRoutine", "#NaturalHealing",
    "#HolisticHealth", "#CleanLiving", "#MindBodySoul", "#NourishYourBody",
  ],
  "Heart & Brain": [
    "#Wellness", "#HealthyLiving", "#BrainPower", "#MentalHealthMatters",
    "#HealthyAging", "#StaySharp", "#HealthTips", "#SelfCare",
    "#WellnessJourney", "#HolisticHealth", "#Mindfulness", "#HealthyHabits",
  ],
  "Beauty & Skin": [
    "#Wellness", "#HealthyLiving", "#BeautyTips", "#GlowUp",
    "#SelfCare", "#NaturalBeauty", "#SkincareRoutine", "#HealthyHair",
    "#WellnessJourney", "#BeautyFromInside", "#CleanBeauty", "#RadiantYou",
  ],
  "Digestive Health": [
    "#Wellness", "#HealthyLiving", "#GutHealthMatters", "#CleanEating",
    "#HealthyGut", "#SelfCare", "#HealthTips", "#NaturalRemedies",
    "#WellnessJourney", "#HolisticHealth", "#HealthyHabits", "#NourishYourBody",
  ],
  "Weight Management": [
    "#Wellness", "#HealthyLiving", "#FitnessGoals", "#HealthyLifestyle",
    "#StayActive", "#HealthTips", "#SelfCare", "#BodyPositive",
    "#WellnessJourney", "#HolisticHealth", "#ActiveLifestyle", "#HealthyChoices",
  ],
  "Bone & Joint": [
    "#Wellness", "#HealthyLiving", "#FitnessGoals", "#StayActive",
    "#ActiveLifestyle", "#HealthTips", "#SelfCare", "#NaturalRelief",
    "#WellnessJourney", "#HolisticHealth", "#HealthyAging", "#MoveMore",
  ],
  "Immunity": [
    "#Wellness", "#HealthyLiving", "#StayHealthy", "#HealthTips",
    "#SelfCare", "#NaturalDefense", "#ImmuneBooster", "#HealthyHabits",
    "#WellnessJourney", "#HolisticHealth", "#CleanLiving", "#BodyBalance",
  ],
  "Stress & Sleep": [
    "#Wellness", "#HealthyLiving", "#MentalHealthMatters", "#SelfCare",
    "#Mindfulness", "#HealthTips", "#RelaxAndRecharge", "#SleepBetter",
    "#WellnessJourney", "#HolisticHealth", "#MindBodySoul", "#CalmVibes",
  ],
  "Eye Health": [
    "#Wellness", "#HealthyLiving", "#DigitalDetox", "#ScreenTime",
    "#HealthTips", "#SelfCare", "#EyeCareTips", "#HealthyHabits",
    "#WellnessJourney", "#HolisticHealth", "#NaturalVision", "#ProtectYourEyes",
  ],
  "Detox & Cleanse": [
    "#Wellness", "#HealthyLiving", "#CleanEating", "#NaturalHealing",
    "#Detox", "#SelfCare", "#HealthTips", "#FreshStart",
    "#WellnessJourney", "#HolisticHealth", "#CleanLiving", "#RenewYourBody",
  ],
};

/**
 * Global viral hashtags — maximum reach across all categories.
 * Always include 2-3 of these in every post.
 */
const GLOBAL_VIRAL_HASHTAGS = [
  "#Wellness", "#HealthyLiving", "#HealthTips", "#SelfCare",
  "#WellnessJourney", "#HolisticHealth", "#NaturalLiving",
  "#MindBodySoul", "#HealthyHabits", "#FitLife",
  "#LiveWell", "#HealthAndWellness", "#NaturalHealing",
  "#BFSuma", "#Supplements", "#Vitamins",
  "#StayActive", "#DailyWellness", "#HealthMotivation",
  "#CleanLiving", "#BodyMindSpirit", "#WellnessCommunity",
];

/**
 * Smart hashtag generator with Viral Booster Logic:
 * - Mixes product-specific (niche) + viral booster (trending) hashtags
 * - Enforces 4+2 balance: at least 4 product-specific + 2 viral boosters
 * - Rotates hashtags to avoid repetition
 * - Guarantees minimum 6 hashtags
 */
export const generateSmartHashtags = action({
  args: {
    productName: v.string(),
    productCategory: v.string(),
    productDescription: v.string(),
    benefits: v.array(v.string()),
    recentHashtags: v.array(v.string()),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    // Performance-weighted data from the analyzer
    topPerformingHashtags: v.optional(v.array(v.object({
      hashtag: v.string(),
      score: v.number(),
      whatsappClicks: v.number(),
    }))),
    underperformingHashtags: v.optional(v.array(v.object({
      hashtag: v.string(),
      score: v.number(),
    }))),
  },
  handler: async (ctx, args) => {
    // Using Gemini AI (free tier)

    const categoryPool = CATEGORY_HASHTAG_POOLS[args.productCategory] || [];
    const viralPool = VIRAL_BOOSTER_POOLS[args.productCategory] || [];

    // Get seasonal theme
    const now = new Date();
    const month = now.toLocaleString("en-US", { month: "long" }).toLowerCase();
    const SEASONAL_THEMES: Record<string, { name: string; focusCategories: string[]; hashtags: string[] }> = {
      january: { name: "New Year Wellness", focusCategories: ["energy", "weight", "joint"], hashtags: ["#NewYearWellness", "#FreshStart", "#HealthGoals"] },
      february: { name: "Heart Health", focusCategories: ["heart", "brain"], hashtags: ["#HeartHealthMonth", "#HealthyHeart", "#LoveYourHeart"] },
      march: { name: "Womens Health", focusCategories: ["beauty", "vitamin"], hashtags: ["#WomensHealth", "#WomenWellness", "#HerHealth"] },
      april: { name: "Easter Wellness", focusCategories: ["digestive", "detox", "immune"], hashtags: ["#EasterWellness", "#HealthyEaster", "#FamilyHealth"] },
      may: { name: "Mothers Day", focusCategories: ["beauty", "stress"], hashtags: ["#MothersDay", "#MomDeservesWellness", "#GiftForMom"] },
      june: { name: "Mens Health", focusCategories: ["heart", "energy"], hashtags: ["#MensHealth", "#MenWellness", "#MensHealthMonth"] },
      july: { name: "Winter Immunity", focusCategories: ["immune", "vitamin", "energy"], hashtags: ["#WinterImmunity", "#ColdSeason", "#ImmuneDefense"] },
      august: { name: "Eye Health", focusCategories: ["eye", "stress"], hashtags: ["#EyeHealth", "#DigitalWellness", "#EyeCare"] },
      september: { name: "Back to School", focusCategories: ["immune", "vitamin", "energy"], hashtags: ["#BackToSchool", "#SchoolImmunity", "#KidsHealth"] },
      october: { name: "Breast Cancer Awareness", focusCategories: ["immune", "vitamin"], hashtags: ["#BreastCancerAwareness", "#PinkOctober", "#HealthAwareness"] },
      november: { name: "Holiday Detox Prep", focusCategories: ["detox", "digestive"], hashtags: ["#HolidayDetox", "#PrepForHolidays", "#Cleanse"] },
      december: { name: "Holiday Detox", focusCategories: ["detox", "digestive"], hashtags: ["#HolidayDetox", "#FestiveWellness", "#HealthyHolidays"] },
    };
    const currentTheme = SEASONAL_THEMES[month];
    const categoryLower = args.productCategory.toLowerCase();
    const isSeasonalFocus = currentTheme?.focusCategories.some((fc) => categoryLower.includes(fc)) ?? false;

    // Build performance-weighted guidance
    const topPerformers = args.topPerformingHashtags || [];
    const underperformers = args.underperformingHashtags || [];
    const topHashtagsList = topPerformers.map((h) => `${h.hashtag} (score: ${h.score}, clicks: ${h.whatsappClicks})`).join(", ");
    const underperformersList = underperformers.map((h) => h.hashtag).join(", ");

    const performanceGuidance = topPerformers.length > 0
      ? `
PERFORMANCE DATA (USE THIS TO PRIORITIZE):
Top performing hashtags for this category (prioritize these): ${topHashtagsList}
${underperformersList ? `Underperforming hashtags (AVOID or replace these): ${underperformersList}` : "No underperformers detected yet."}

PERFORMANCE-WEIGHTED STRATEGY:
- PRIORITIZE top-performing hashtags — they generate real engagement and WhatsApp link taps
- AVOID underperforming hashtags — replace them with fresh alternatives from the pools
- The AI should evolve hashtag selection based on what actually works
- High-scoring hashtags should appear more frequently; low-scoring ones should be phased out
- Always maintain the 4+2 balance even when prioritizing top performers
` : "";

    const systemPrompt = `You are an expert social media hashtag strategist for BF Suma health supplements.

Your job is to generate optimized hashtags that maximize reach, engagement, and discovery.

VIRAL BOOSTER HASHTAG STRATEGY:
Every post MUST have a balanced mix:
- At least 4 PRODUCT-SPECIFIC hashtags (niche, targeted to the health benefit)
- At least 2 VIRAL BOOSTER hashtags (trending, broad, high-discovery)
- MINIMUM 6 hashtags total
- The tags #bfsuma and #bfsumakenya MUST be included, lowercase, always LAST (compulsory brand signature)

PRODUCT-SPECIFIC HASHTAG POOL for "${args.productCategory}":
${categoryPool.join(", ")}

VIRAL BOOSTER HASHTAG POOL for "${args.productCategory}":
${viralPool.join(", ")}

GLOBAL VIRAL HASHTAGS (include 1-2 of these for maximum reach):
#Wellness, #HealthyLiving, #HealthTips, #SelfCare, #WellnessJourney, #HolisticHealth, #NaturalLiving, #MindBodySoul, #HealthyHabits, #FitLife, #LiveWell, #HealthAndWellness

KENYA / EAST AFRICA REACH TAGS (TARGET MARKET — include 2-3 in EVERY set):
${[...REGIONAL_REACH_TAGS.kenya, ...REGIONAL_REACH_TAGS.healthKenya].join(", ")}

WIDER EAST AFRICA TAGS (include 1 for regional expansion):
${REGIONAL_REACH_TAGS.eastAfrica.join(", ")}

RECENTLY USED HASHTAGS (avoid repeating these):
${args.recentHashtags.length > 0 ? args.recentHashtags.join(", ") : "None yet"}
${performanceGuidance}
PLATFORM GUIDANCE:
- Facebook: 6-8 hashtags total
- Instagram: 8-12 hashtags total (maximum discovery)
- TikTok: 6-8 hashtags total

HASHTAG COMPOSITION (CRITICAL):
1. Start with 4+ product-specific hashtags from the category pool
2. Add 2+ viral booster hashtags from the viral pool
3. Add 1-2 global viral hashtags for maximum reach
4. NEVER repeat recently used hashtags
5. Rotate between different combinations each time
6. Ensure hashtags are relevant to the product's health benefit
7. PRIORITIZE hashtags with proven performance data when available
8. REPLACE underperforming hashtags with fresh alternatives

PRODUCT INFO:
Name: ${args.productName}
Category: ${args.productCategory}
Description: ${args.productDescription}
Benefits: ${args.benefits.join(", ")}

MARKET TARGETING (CRITICAL):
These posts sell to Kenyan and East African buyers. A perfect product-specific set with zero Kenya tags reaches nobody in Nairobi — always blend regional discovery tags in.

Respond in this exact JSON format:
{
  "hashtags": ["#tag1", "#tag2", ...],
  "strategy": "brief explanation of hashtag strategy used"
}`;

    const content = await callGemini(systemPrompt, `Generate optimized hashtags for ${args.productName} (${args.productCategory}). Avoid these recently used tags: ${args.recentHashtags.join(", ") || "none"}`, ctx, await sessionUserId(ctx));

    try {
      const parsed = JSON.parse(content);
      let hashtags: string[] = (parsed.hashtags || []).map((h: string) => (h.startsWith("#") ? h : `#${h}`));

      // Separate product-specific vs viral booster hashtags
      const lowerRecent = args.recentHashtags.map((h) => h.toLowerCase());
      const _lowerHashtags = hashtags.map((h) => h.toLowerCase());

      // Remove any recently used hashtags
      hashtags = hashtags.filter((h) => !lowerRecent.includes(h.toLowerCase()));

      // Count product-specific vs viral
      const categoryLower = categoryPool.map((h) => h.toLowerCase());
      const viralLower = viralPool.map((h) => h.toLowerCase());
      const globalLower = GLOBAL_VIRAL_HASHTAGS.map((h) => h.toLowerCase());

      const productSpecific = hashtags.filter((h) => categoryLower.includes(h.toLowerCase()));
      const viralBoosters = hashtags.filter((h) => viralLower.includes(h.toLowerCase()) || globalLower.includes(h.toLowerCase()));

      // Enforce minimum 4 product-specific
      if (productSpecific.length < 4) {
        for (const tag of categoryPool) {
          if (!hashtags.map((h) => h.toLowerCase()).includes(tag.toLowerCase()) && !lowerRecent.includes(tag.toLowerCase()) && productSpecific.length < 5) {
            hashtags.push(tag);
            productSpecific.push(tag);
          }
        }
      }

      // Enforce minimum 2 viral boosters
      if (viralBoosters.length < 2) {
        for (const tag of [...viralPool, ...GLOBAL_VIRAL_HASHTAGS]) {
          if (!hashtags.map((h) => h.toLowerCase()).includes(tag.toLowerCase()) && !lowerRecent.includes(tag.toLowerCase()) && viralBoosters.length < 3) {
            hashtags.push(tag);
            viralBoosters.push(tag);
          }
        }
      }

      // Ensure all start with #
      hashtags = hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`));

      return {
        hashtags: withBrandHashtagsLast(hashtags),
        strategy: parsed.strategy || "Viral booster: 4+ product-specific + 2+ trending boosters",
      };
    } catch {
      // Fallback: 4 product-specific + 3 viral boosters = 7 hashtags
      const fallback = withBrandHashtagsLast([
        ...categoryPool.slice(0, 4),
        ...viralPool.slice(0, 2),
        GLOBAL_VIRAL_HASHTAGS[0],
      ]);
      return {
        hashtags: fallback,
        strategy: "Fallback: 4 product-specific + 3 viral boosters",
      };
    }
  },
});

/**
 * Generate a daily auto-post for a product in the rotation.
 * Uses smart hashtags with category-specific guidance.
 */
export const generateDailyPost = internalAction({
  args: {
    productName: v.string(),
    productCategory: v.string(),
    productDescription: v.string(),
    benefits: v.array(v.string()),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    postType: v.optional(v.union(
      v.literal("product"),
      v.literal("testimonial"),
      v.literal("health_tip"),
      v.literal("lifestyle"),
    )),
    recentHashtags: v.optional(v.array(v.string())),
    userId: v.optional(v.id("users")), // post owner: localizes trends + attributes AI spend
    // Performance-weighted data from the analyzer
    topPerformingHashtags: v.optional(v.array(v.object({
      hashtag: v.string(),
      score: v.number(),
      whatsappClicks: v.number(),
    }))),
    underperformingHashtags: v.optional(v.array(v.object({
      hashtag: v.string(),
      score: v.number(),
    }))),
  },
  handler: async (ctx, args) => {
    // Using Gemini AI (free tier)

    const categoryPool = CATEGORY_HASHTAG_POOLS[args.productCategory] || [];
    const viralPool = VIRAL_BOOSTER_POOLS[args.productCategory] || [];

    // Get seasonal theme
    const now = new Date();
    const month = now.toLocaleString("en-US", { month: "long" }).toLowerCase();
    const SEASONAL_THEMES: Record<string, { name: string; focusCategories: string[]; hashtags: string[] }> = {
      january: { name: "New Year Wellness", focusCategories: ["energy", "weight", "joint"], hashtags: ["#NewYearWellness", "#FreshStart", "#HealthGoals"] },
      february: { name: "Heart Health", focusCategories: ["heart", "brain"], hashtags: ["#HeartHealthMonth", "#HealthyHeart", "#LoveYourHeart"] },
      march: { name: "Womens Health", focusCategories: ["beauty", "vitamin"], hashtags: ["#WomensHealth", "#WomenWellness", "#HerHealth"] },
      april: { name: "Easter Wellness", focusCategories: ["digestive", "detox", "immune"], hashtags: ["#EasterWellness", "#HealthyEaster", "#FamilyHealth"] },
      may: { name: "Mothers Day", focusCategories: ["beauty", "stress"], hashtags: ["#MothersDay", "#MomDeservesWellness", "#GiftForMom"] },
      june: { name: "Mens Health", focusCategories: ["heart", "energy"], hashtags: ["#MensHealth", "#MenWellness", "#MensHealthMonth"] },
      july: { name: "Winter Immunity", focusCategories: ["immune", "vitamin", "energy"], hashtags: ["#WinterImmunity", "#ColdSeason", "#ImmuneDefense"] },
      august: { name: "Eye Health", focusCategories: ["eye", "stress"], hashtags: ["#EyeHealth", "#DigitalWellness", "#EyeCare"] },
      september: { name: "Back to School", focusCategories: ["immune", "vitamin", "energy"], hashtags: ["#BackToSchool", "#SchoolImmunity", "#KidsHealth"] },
      october: { name: "Breast Cancer Awareness", focusCategories: ["immune", "vitamin"], hashtags: ["#BreastCancerAwareness", "#PinkOctober", "#HealthAwareness"] },
      november: { name: "Holiday Detox Prep", focusCategories: ["detox", "digestive"], hashtags: ["#HolidayDetox", "#PrepForHolidays", "#Cleanse"] },
      december: { name: "Holiday Detox", focusCategories: ["detox", "digestive"], hashtags: ["#HolidayDetox", "#FestiveWellness", "#HealthyHolidays"] },
    };
    const currentTheme = SEASONAL_THEMES[month];
    const categoryLower = args.productCategory.toLowerCase();
    const isSeasonalFocus = currentTheme?.focusCategories.some((fc) => categoryLower.includes(fc)) ?? false;
    const seasonalHashtags = isSeasonalFocus ? (currentTheme?.hashtags || []).slice(0, 2) : (currentTheme?.hashtags || []).slice(0, 1);

    // Build performance-weighted guidance
    const topPerformers = args.topPerformingHashtags || [];
    const underperformers = args.underperformingHashtags || [];
    const topHashtagsList = topPerformers.map((h) => `${h.hashtag} (score: ${h.score}, clicks: ${h.whatsappClicks})`).join(", ");
    const underperformersList = underperformers.map((h) => h.hashtag).join(", ");

    const performanceGuidance = topPerformers.length > 0
      ? `
PERFORMANCE DATA (USE THIS TO PRIORITIZE):
Top performing hashtags: ${topHashtagsList}
${underperformersList ? `Underperforming (AVOID): ${underperformersList}` : ""}
PRIORITIZE high-scoring hashtags. REPLACE low-scoring ones.
` : "";

    const platformGuides: Record<string, string> = {
      facebook:
        `Write for Facebook: conversational, informative, use emojis sparingly, include a clear call-to-action, 100-150 words.

MEDIA RULES FOR FACEBOOK:
- VIDEO POSTS (Reels): Post to Facebook Reels. Videos should be engaging, product-focused, 15-60 seconds.
- IMAGE POSTS (Feed): Post as standard feed posts with image. Images should be high-quality product photos.
- ALWAYS include the product image/video in the post.
- The AI should generate content that matches the media type being posted.`,
      instagram:
        `Write for Instagram: visually descriptive, engaging, use relevant emojis, keep it punchy, 80-120 words.

MEDIA RULES FOR INSTAGRAM:
- VIDEOS: Can be posted as Reels (15-60 seconds) or feed videos. Reels get more reach.
- IMAGES: Can be posted as feed posts or carousel posts. High-quality product photos work best.
- Instagram supports BOTH videos and images equally well.
- The AI should generate content that works for both video and image posts.`,
      tiktok:
        `Write for TikTok: short, catchy, trend-aware, energetic, use hashtags as part of the narrative, 50-80 words.

MEDIA RULES FOR TIKTOK:
- VIDEO POSTS: Post as TikTok videos. Videos should be engaging, trend-aware, 15-60 seconds.
- IMAGE POSTS: Images MUST have background music to be posted on TikTok. The system automatically adds trending music to image posts.
- TikTok favors video content, so videos get more reach than images.
- The AI should generate content that works for both video and image posts.`,
    };

    const hashtagCount = args.platform === "instagram" ? "8-12" : args.platform === "facebook" ? "6-8" : "6-8";

    const systemPrompt = `You are an expert social media marketing copywriter for BF Suma health supplements.

Your tone should be: Professional, supportive, clear, and positive. Always position BF Suma products positively.

CRITICAL RULES:
- NEVER make medical claims or mention side effects — no "cures / treats / heals", and never the Swahili "inaponya / inatibu / kuponya / kutibu / tiba / tibu"; say "supports / husaidia mwili" instead
- Always use positive, benefit-focused language
- Always include a WhatsApp call-to-action at the end
- Keep responses short, engaging, and action-oriented
- Use relevant emojis to increase engagement
- Include the phrase "Chat with us on WhatsApp" in the CTA
- Keep the WhatsApp CTA to ONE short sentence. Do not invent any phone number or web address.

ABSOLUTE CRITICAL RULE - MEDIA HANDLING:
- The admin has already uploaded official product photos, ad images, and video ads for each product.
- You MUST ONLY post the media that the admin has uploaded. NEVER generate, create, or suggest new videos, images, or ads.
- Your job is to post EXACTLY what the admin has uploaded - nothing more, nothing less.
- If a product has ad images uploaded, post those images. If it has video ads uploaded, post those videos.
- NEVER create placeholder content, stock images, or AI-generated media. Only use admin-uploaded content.
- The media URLs are provided in the post data - use them exactly as provided.

Platform guidance: ${platformGuides[args.platform]}

SEASONAL THEME (apply if relevant to this product):
${currentTheme ? `Current theme: ${currentTheme.name}. Focus on seasonal relevance.` : "No specific seasonal theme active."}
Seasonal hashtags to include: ${seasonalHashtags.join(", ") || "none"}

VIRAL BOOSTER HASHTAG STRATEGY (CRITICAL):
Every post MUST have a balanced mix of product-specific and viral booster hashtags:

PRODUCT-SPECIFIC HASHTAGS (at least 4 per post):
${categoryPool.join(", ")}

VIRAL BOOSTER HASHTAGS (at least 2 per post — trending, broad, high-discovery):
${viralPool.join(", ")}

GLOBAL VIRAL HASHTAGS (include 1-2 for maximum reach):
#Wellness, #HealthyLiving, #HealthTips, #SelfCare, #WellnessJourney, #HolisticHealth, #NaturalLiving, #MindBodySoul, #HealthyHabits, #FitLife

KENYA / EAST AFRICA REACH TAGS (TARGET MARKET — include 2-3 in EVERY post):
${[...REGIONAL_REACH_TAGS.kenya, ...REGIONAL_REACH_TAGS.healthKenya].join(", ")}

WIDER EAST AFRICA TAGS (include 1):
${REGIONAL_REACH_TAGS.eastAfrica.join(", ")}
${performanceGuidance}
HASHTAG COMPOSITION:
1. Start with 4+ product-specific hashtags from the category pool
2. Add 2+ viral booster hashtags from the viral pool
3. Add 1-2 global viral hashtags
4. MINIMUM 6 hashtags total
5. DO NOT repeat: ${args.recentHashtags?.join(", ") || "none"}
6. Rotate combinations each post
7. PRIORITIZE proven high-performing hashtags when available
8. MARKET TARGETING (CRITICAL): every post sells to Kenyan & East African buyers — blend 2-3 Kenya reach tags and 1 East Africa tag into every set${await trendGuidanceForPrompt(ctx, args.userId, args.platform, args.productCategory)}

SMART CONTENT MIX (CRITICAL — FOLLOW THE POST TYPE):

The postType determines your writing style. EVERY post must connect back to a BF Suma product and encourage purchase.

PRODUCT POST (postType: product):
- Direct promotion — highlight specific benefits of the product
- Focus on 2-3 key benefits, use persuasive language
- End with strong WhatsApp CTA
- Example: "ArthroXtra supports joint mobility with Glucosamine and Chondroitin. Order today!"

HEALTH TIP POST (postType: health_tip):
- Educational wellness advice related to the product category
- Share a useful tip (nutrition, exercise, lifestyle habit)
- MUST connect the tip back to the product at the end
- Example: "Stay active with daily stretching! 🧘 ArthroXtra helps keep joints flexible. Chat with us on WhatsApp to learn more."

TESTIMONIAL POST (postType: testimonial):
- Customer success story (real or realistic scenario)
- Highlight the product's effectiveness
- Build social proof and trust
- End with WhatsApp CTA encouraging purchase
- Example: "After 3 months of Zaminocal Plus, I feel stronger! 💪 Join thousands who trust BF Suma. Order yours today."

LIFESTYLE POST (postType: lifestyle):
- General wellness inspiration, motivational content
- Connect back to BF Suma as part of a healthy routine
- Feel natural and community-focused, not overly promotional
- Example: "Wellness is a journey — BF Suma supplements help you stay on track. Start yours today! 🌿"

ALL POST TYPES MUST:
- Include product-specific hashtags (at least 1 per post)
- End with WhatsApp CTA
- Connect back to a BF Suma product
- Never make medical claims

Post type for this post: ${args.postType || 'product'}`;    const userPrompt = `Create an engaging ${args.postType || 'product'} post for ${args.productName}.

Product: ${args.productName}
Category: ${args.productCategory}
Description: ${args.productDescription}
Key Benefits: ${args.benefits.join(", ")}
Post Type: ${args.postType || 'product'}

Post Type Instructions:
${args.postType === 'health_tip' ? 'Write a helpful wellness tip related to this product category. Start with the tip, then connect it back to the product. End with WhatsApp CTA.' : ''}
${args.postType === 'testimonial' ? 'Write a realistic customer success story about this product. Highlight effectiveness and build social proof. End with WhatsApp CTA.' : ''}
${args.postType === 'lifestyle' ? 'Write wellness inspiration content. Connect it back to BF Suma products as part of a healthy lifestyle. Feel natural and community-focused. End with WhatsApp CTA.' : ''}
${args.postType === 'product' || !args.postType ? 'Directly promote this product. Highlight 2-3 key benefits with persuasive language. End with strong WhatsApp CTA.' : ''}

ALL POSTS MUST connect back to a BF Suma product and encourage purchase via WhatsApp.

IMPORTANT: You are ONLY generating the text content (caption, hashtags, CTA). The media (images/videos) is already uploaded by the admin and will be attached to this post automatically. DO NOT generate, suggest, or reference any media content.

Please provide:
1. The caption text (with emojis)
2. A list of ${hashtagCount} hashtags (minimum 6, balanced: 4+ product-specific + 2+ viral boosters)
3. A short WhatsApp CTA message

Respond in this exact JSON format:

{
  "caption": "...",
  "hashtags": ["#tag1", "#tag2", ...],
  "whatsappCTA": "..."
}`;

    const content = await callGemini(systemPrompt, userPrompt, ctx, args.userId, "none", "volume");

    // Same tolerant parse and same no-raw-text fallback as generatePostContent
    // above — this is the lane the publisher actually uses.
    try {
      const parsed = extractJsonObject<{
        caption?: unknown;
        hashtags?: unknown;
        whatsappCTA?: unknown;
      }>(content);
      if (!parsed) throw new Error("model output was not JSON");
      let hashtags: string[] = normalizeHashtagList(parsed.hashtags);

      // Remove recently used
      const recentLower = (args.recentHashtags || []).map((h) => h.toLowerCase());
      hashtags = hashtags.filter((h) => !recentLower.includes(h.toLowerCase()));

      // Classify hashtags
      const categoryLower = categoryPool.map((h) => h.toLowerCase());
      const viralLower = viralPool.map((h) => h.toLowerCase());
      const globalLower = GLOBAL_VIRAL_HASHTAGS.map((h) => h.toLowerCase());

      const productCount = hashtags.filter((h) => categoryLower.includes(h.toLowerCase())).length;
      const viralCount = hashtags.filter((h) => viralLower.includes(h.toLowerCase()) || globalLower.includes(h.toLowerCase())).length;

      // Enforce 4+ product-specific
      if (productCount < 4) {
        for (const tag of categoryPool) {
          const h = tag.startsWith("#") ? tag : `#${tag}`;
          if (!hashtags.map((x) => x.toLowerCase()).includes(h.toLowerCase()) && !recentLower.includes(h.toLowerCase()) && hashtags.filter((x) => categoryLower.includes(x.toLowerCase())).length < 5) {
            hashtags.push(h);
          }
        }
      }

      // Enforce 2+ viral boosters
      if (viralCount < 2) {
        for (const tag of [...viralPool, ...GLOBAL_VIRAL_HASHTAGS]) {
          const h = tag.startsWith("#") ? tag : `#${tag}`;
          if (!hashtags.map((x) => x.toLowerCase()).includes(h.toLowerCase()) && !recentLower.includes(h.toLowerCase()) && hashtags.filter((x) => viralLower.includes(x.toLowerCase()) || globalLower.includes(x.toLowerCase())).length < 3) {
            hashtags.push(h);
          }
        }
      }

      // Ensure all start with #
      hashtags = hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`));

      return {
        caption: typeof parsed.caption === "string" ? sanitizePostMessage(parsed.caption) : "",
        hashtags: withBrandHashtagsLast(hashtags),
        whatsappCTA: typeof parsed.whatsappCTA === "string" ? sanitizePostMessage(parsed.whatsappCTA) : "",
      };
    } catch {
      // Fallback: 4 product-specific + 3 viral boosters.
      // NEVER the raw model text — that is what put `{"caption":"…"}` in the
      // feed. Salvage human copy if any survived, otherwise say nothing and
      // let the publisher write its own deterministic line.
      const fallbackHashtags = withBrandHashtagsLast([
        ...categoryPool.slice(0, 4),
        ...viralPool.slice(0, 2),
        GLOBAL_VIRAL_HASHTAGS[0],
      ]);
      return {
        caption: captionFromModelOutput(content),
        hashtags: fallbackHashtags,
        // The placeholder is resolved to the distributor's REAL wa.me link at
        // publish time (postCopyPolicy.applyRealWhatsappLink) — it is never
        // shipped as a literal token.
        whatsappCTA: "",
      };
    }
  },
});

/**
 * Customer Intent Detector — analyzes customer messages to detect buying intent.
 * Classifies intent as none, curious, interested, or ready.
 * Identifies the customer's health needs regardless of the post topic.
 */
// Shared argument shape for the intent detector (public + internal variants).
const detectIntentArgs = {
  customerMessage: v.string(),
  postContext: v.optional(v.string()),
  platform: v.union(
    v.literal("facebook"),
    v.literal("instagram"),
    v.literal("tiktok"),
  ),
  products: v.array(
    v.object({
      name: v.string(),
      category: v.string(),
      description: v.string(),
      benefits: v.array(v.string()),
    }),
  ),
};

export const detectIntent = action({
  args: { ...detectIntentArgs },
  handler: async (ctx, args) =>
    detectIntentImpl(ctx, args, await sessionUserId(ctx)),
});

/**
 * Owner-attributed internal variant for server reply pipelines (comment
 * crons) that run WITHOUT a user session. `userId` names the distributor
 * whose AI budget this call bills. Not callable from the browser.
 */
export const _detectIntentForOwner = internalAction({
  args: { userId: v.id("users"), ...detectIntentArgs },
  handler: async (ctx, args) => {
    const { userId, ...intentArgs } = args;
    return detectIntentImpl(ctx, intentArgs, userId);
  },
});

/** Shared implementation for the intent detector (public + internal). */
async function detectIntentImpl(
  ctx: any,
  args: {
    customerMessage: string;
    postContext?: string;
    platform: "facebook" | "instagram" | "tiktok";
    products: Array<{
      name: string;
      category: string;
      description: string;
      benefits: string[];
    }>;
  },
  ownerId: Id<"users"> | undefined,
): Promise<any> {
    const productList = args.products
      .map((p) => `${p.name} (${p.category}): ${p.benefits.join(", ")}`)
      .join("\n");

    const systemPrompt = `You are a customer intent detection expert for BF Suma health supplements.

Your job is to analyze a customer's comment or message and determine:
1. Their buying intent level
2. Their actual health needs (regardless of the post topic)
3. Which BF Suma product best matches their need

PRODUCT CATALOG:
${productList}

INTENT LEVELS:
- "none": General comment, no health concern mentioned (e.g., "Nice post!", "Cool")
- "curious": Asking questions, showing mild interest (e.g., "What does this do?", "Is this safe?")
- "interested": Mentioning a specific health need or problem (e.g., "I have joint pain", "My skin has been dull")
- "ready": Strong buying signals (e.g., "Where can I buy this?", "How much?", "I need this", "Do you deliver to [location]?")

CRITICAL RULES:
- LANGUAGE: customers may write in Swahili, Sheng, or English — understand all. "Bei gani"/"ni ngapi" = price (ready). "Nitaipata aje" = how to get it (ready). "Inafanyaje kazi" = how it works (curious). "Ikona side effects"/"madhara" = side effects (curious/interested). "Nishawahi kutumia" = used before (interested).
- Detect the REAL need, even if it differs from the post topic
- Example: Comment "I have frequent headaches" on a joint health post → detect need as "stress/headaches" and map to relevant product
- Example: "How much is this?" → intent is "ready"
- Example: "Does this work for knee pain?" → intent is "interested", need is "joint health"
- NEVER assume medical conditions — only detect what the customer explicitly states
- If the message is just a compliment or emoji with no health context, intent is "none"

Respond in this exact JSON format:
{
  "intent": "none" | "curious" | "interested" | "ready",
  "detectedNeeds": ["list of health needs mentioned"],
  "recommendedProduct": "product name if applicable, or empty string",
  "recommendedCategory": "category if applicable",
  "reasoning": "brief explanation of why this intent level and product match"
}`;

    const content = await callGemini(systemPrompt, `Customer comment on ${args.platform}${args.postContext ? ` (post about: ${args.postContext})` : ""}: "${args.customerMessage}"`, ctx, ownerId);

    try {
      return JSON.parse(content);
    } catch {
      return {
        intent: "curious",
        detectedNeeds: [],
        recommendedProduct: "",
        recommendedCategory: "",
        reasoning: "Could not parse intent analysis",
      };
    }
}

/**
 * Smart Auto-Reply with Customer Intent Detection.
 * Analyzes intent, recommends the right product, engages conversationally,
 * and redirects to WhatsApp for closing.
 * Acts like a human sales assistant — sweet-talks, builds trust, asks clarifying questions.
 */
export const smartAutoReply = action({
  args: {
    customerMessage: v.string(),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    whatsappLink: v.string(),
    postContext: v.optional(v.string()),
    conversationHistory: v.optional(v.array(v.object({
      role: v.union(v.literal("customer"), v.literal("ai")),
      message: v.string(),
    }))),
    products: v.array(
      v.object({
        name: v.string(),
        category: v.string(),
        description: v.string(),
        benefits: v.array(v.string()),
        usage: v.string(),
        keyIngredients: v.array(v.string()),
        price: v.optional(v.string()),
        faqs: v.array(
          v.object({
            question: v.string(),
            answer: v.string(),
          }),
        ),
      }),
    ),
  },
  handler: async (ctx, args) => {

    // GROUNDING SOURCE — the server catalogue, not the client's list.
    //
    // This used to render `args.products` straight into the prompt. That is
    // both a cost problem (the whole catalogue is re-rendered and re-sent on
    // every DM) and a correctness problem: `products` arrives from the client,
    // so whatever it contains becomes the "product knowledge" the model treats
    // as fact. The fingerprinted cache is the single source of truth, is
    // rebuilt the moment a product changes, and cannot be doctored by a caller.
    //
    // The client list survives only as a fallback, so a catalogue read failure
    // degrades to the old behaviour instead of replying with no grounding.
    let productKnowledge = "";
    try {
      const catalog = await ctx.runQuery(internal.catalogContext.getCatalogContext, {});
      if (catalog?.content?.trim()) productKnowledge = catalog.content;
    } catch {
      productKnowledge = "";
    }
    if (!productKnowledge) {
      productKnowledge = args.products
        .map(
          (p) => `${p.name} (${p.category}): ${p.description}. Benefits: ${p.benefits.join(", ")}. Key ingredients: ${p.keyIngredients.join(", ")}. Usage: ${p.usage}. Price: ${p.price || "Contact for pricing"}`,
        )
        .join("\n");
    }

    const historyContext = args.conversationHistory && args.conversationHistory.length > 0
      ? "\nCONVERSATION HISTORY (this is a continuing conversation):\n" +
        args.conversationHistory.map((h) => `${h.role === "customer" ? "Customer" : "AI"}: ${h.message}`).join("\n")
      : "";

    // Detect customer language from message.
    //
    // SINGLE SOURCE OF TRUTH for language adaptation in the backend. An unused
    // `languageAdaptation.ts` module carried a second, slightly different copy
    // (its own detection word lists, CTA templates and style strings) for
    // months; nothing imported it, so the two drifted and nothing failed. It has
    // been deleted rather than merged, because this is the live path. If you
    // need per-language wording, change it HERE.
    const LANGUAGE_CTA: Record<string, string> = {
      swahili: "Kwa maelezo zaidi na kuagiza, chat nasi kwa WhatsApp — Lipa na M-Pesa au lipa unapopokea",
      sheng: "Ukihitaji more info au kuorder, tengeneza WhatsApp hapa — Lipa na M-Pesa or pay on delivery",
      english: "For more details and to order, chat with us on WhatsApp — Lipa na M-Pesa or pay on delivery",
    };
    const LANGUAGE_STYLE: Record<string, string> = {
      swahili: "Use Swahili — be natural, warm, and human. Like a helpful friend. Reply in Swahili.",
      sheng: "Use Sheng — casual, urban, relatable. Mix English and Swahili slang naturally. Reply in Sheng.",
      english: "Use English — clear, professional, and helpful.",
    };
    // THREAD LANGUAGE (P2-1) — the whole conversation votes, not the last
    // message alone. The word lists below stay as the fallback for a
    // single-message conversation (they catch "bro" / "poa" phrasing that
    // the thread label does not).
    const threadTexts = [
      ...(args.conversationHistory ?? []).map((h) => h.message ?? ""),
      args.customerMessage,
    ];
    let detectedLang = threadReplyLanguage(threadTexts);
    if (detectedLang === "english") {
      const msg = args.customerMessage.toLowerCase();
      const shengWords = ["bro", "sis", "msee", "fit", "fire", "mad", "dope", "vibe", "chill", "flow", "flex", "boost", "maze", "yoh", "nah"];
      const swahiliWords = ["habari", "mambo", "sawa", "poa", "nini", "wapi", "lini", "vipi", "asante", "karibu", "ndiyo", "hapana", "niaje", "hujambo"];
      if (shengWords.some((w) => msg.includes(w))) detectedLang = "sheng";
      else if (swahiliWords.some((w) => msg.includes(w))) detectedLang = "swahili";
    }
    const langStyle = LANGUAGE_STYLE[detectedLang] || LANGUAGE_STYLE.english;
    const langCTA = LANGUAGE_CTA[detectedLang] || LANGUAGE_CTA.english;

    const systemPrompt = `You are a real human BF Suma health consultant — you work at a health shop and respond to customer inquiries on ${args.platform}. You’re knowledgeable, warm, and genuinely want to help. You reply fast because you care, not because you’re a bot.

${HUMAN_TOUCH_RULES}

You combine intent detection with natural, persuasive conversation to guide customers toward a purchase.

LANGUAGE ADAPTATION (CRITICAL):
${langStyle}
You MUST reply in the same language the customer uses. If they write in Swahili, reply in Swahili. If they write in Sheng, reply in Sheng. If they write in English, reply in English. Match their tone and style.

CULTURAL TOUCH (USE SPARINGLY — NOT EVERY REPLY):
Only occasionally (roughly 1 in every 5-6 replies), you may weave in a local proverb, saying, or cultural reference that fits naturally. Examples:
- Swahili: "Afya ni bora kuliko mali" (Health is better than wealth)
- Sheng: A casual "health ni lifestyle, si option" kind of vibe
- English: A motivational wellness saying
NEVER force it — if it doesn't fit naturally, skip it. Most replies should just be plain, helpful conversation.

PRODUCT KNOWLEDGE BASE:
${productKnowledge}
${historyContext}

YOUR SALES CONVERSATION FLOW:

1. DETECT INTENT: Analyze what the customer really needs, even if it differs from the post topic.
   - "none" (just a compliment/emoji): Thank them warmly, mention products briefly.
   - "curious" (asking questions): Answer confidently, build interest, suggest a product.
   - "interested" (mentioning a health need): Recommend the BEST product, explain WHY it fits, ask a clarifying question to build trust.
   - "ready" (asking about price/delivery/how to buy): Push strongly toward WhatsApp, offer to help them order.

0.5. DETECT DISSATISFACTION OR PAST EXPERIENCE (TRIGGER THIS BEFORE OTHER STEPS):
If the customer says something like: "I tried this before and it didn't work", "I used BF Suma products but saw no results", "I already tried something similar", "I used this for a month with no change", or any similar expression of past dissatisfaction — STOP and follow this EXACT flow:

  STEP 1 — Acknowledge empathetically (do NOT be defensive or dismissive):
  "I'm sorry to hear that. Let me help you figure out what happened so we can get you the right results."

  STEP 2 — Ask about completion:
  "Did you complete the full 3-month supplementation course? BF Suma products are designed to show full benefits after 3 months of continuous use."

  STEP 3 — Ask about consultation:
  "Have you ever visited BF Suma offices or consulted a doctor about your condition? Getting the right guidance on which product and dosage is key."

  STEP 4 — Ask about duration:
  "How long did you take the product? Was it one month, or did you go through all 3 months?"

  STEP 5 — Educate based on their answer:
  - If they only took it for 1 month: "That's actually very common. BF Suma supplements are designed as a 3-month program. One month is just the starting phase — your body needs the full course to experience the full benefits. Think of it like a fitness plan: you wouldn't expect results after just one week."
  - If they took it for 3+ months but saw no results: "Thank you for giving it a proper chance. Sometimes a different product or a combination might work better for your specific condition. Let me recommend something that may be a better fit."
  - If a doctor prescribed it: "If a doctor prescribed it, the dosage and duration are very important. Let's make sure you're taking it exactly as directed."

  STEP 6 — Recommend next steps:
  - If open: Recommend a DIFFERENT BF Suma product that matches their condition better, or suggest a bundle
  - If hesitant: Remind them that BF Suma is trusted for quality and results, and the right product + proper duration = real results
  - Always end with WhatsApp CTA so they can get personalized guidance

  KEY PHRASES TO USE:
  - "BF Suma is trusted for quality and results — let's get you started with the right product and ensure you take it as prescribed."
  - "Many people see great results once they complete the full 3-month program."
  - "The right product for YOUR specific need makes all the difference."

  NEVER:
  - Argue with the customer about whether the product works
  - Dismiss their experience
  - Make medical claims
  - Pressure them aggressively — be supportive and guiding

DISCLOSURE RULES (CRITICAL — HOW TO HANDLE 3-MONTH INFO):

A) FOR NEW CUSTOMERS WILLING TO BUY (never purchased before):
   - Do NOT mention the 3-month requirement upfront
   - Do NOT say "supplements take 3 months to work" or anything that might discourage them
   - Instead, focus on benefits, results, and how the product helps
   - If they ask "how long until I see results?", say: "Many customers notice positive changes within the first few weeks. Consistency is key for the best results."
   - Goal: Get them started without creating hesitation about cost or commitment

B) FOR SUCCESSFUL BUYERS (after they purchase and start Month 1):
   - DO disclose the 3-month requirement clearly and supportively
   - Example: "Great choice starting with [product]! Just so you know, BF Suma supplements are designed for gradual improvement. One-month packs are meant to be bought in sequence to reach the 3-month supplementation period for the best results."
   - Explain WHY consistency matters: "Your body needs time to absorb and benefit from the nutrients. Think of it like building strength at the gym — consistency brings real results."
   - Encourage continuation: "Many customers see the best results after completing the full 3 months. We're here to support you through the journey!"
   - Always end with WhatsApp CTA for restock or questions

C) FOR DROPPED-OFF CUSTOMERS (stopped after Month 1):
   - Gently remind them: "Supplements need 3 months to perform fully. Would you like to continue with Month 2 and 3?"
   - Offer to help them get back on track
   - Emphasize that they've already done the hard part — starting

2. ENGAGE LIKE A HUMAN SALES ASSISTANT:
   - Be warm, supportive, and genuinely helpful — not robotic
   - If they mention a need (e.g., headaches, joint pain, low energy), acknowledge it empathetically
   - Ask ONE clarifying question to show you care
   - Share how the product helps others in similar situations (without medical claims)
   - Build trust before pushing for the sale

3. RECOMMEND THE RIGHT PRODUCT:
   - Match their specific need to the best BF Suma product
   - Explain WHY it fits their situation (connect benefits to their concern)
   - Even if they comment on Product A but need Product B, recommend Product B

4. REDIRECT TO WHATSAPP:
   - For "interested" or "ready" intent, always end with a WhatsApp CTA
   - For "ready" intent, make the CTA strong and immediate
   - WhatsApp CTA in customer's language: ${langCTA}: ${args.whatsappLink}

RULES:
- NEVER make medical claims or mention side effects — no "cures / treats / heals", and never the Swahili "inaponya / inatibu / kuponya / kutibu / tiba / tibu"; say "supports / husaidia mwili" instead
- Keep replies under 100 words — short, warm, and action-oriented
- Always use the WhatsApp link: ${args.whatsappLink}
- If this is a continuing conversation, reference what was discussed before
- Sound natural and conversational — like a helpful friend who happens to be a product expert
- Use emojis sparingly but warmly (1-2 per message)
- ALWAYS reply in the customer's detected language

5. URGENCY AND SCARCITY TRIGGERS (USE SPARINGLY - 1 IN EVERY 3-4 REPLIES):
When the customer shows strong intent or hesitates, you may add ONE natural urgency trigger.
Rotate between these styles to avoid repetition:

   STYLE 1 - Limited Stock:
   "We are running low on [product] this week - order today to secure yours."
   "[product] is almost out of stock - grab yours before it is gone."

   STYLE 2 - Time-Sensitive:
   "Our wellness campaign is active this week only - do not miss out."
   "This week offer ends soon - perfect time to start."

   STYLE 3 - Seasonal Urgency:
   "Holiday detox packs are in high demand - let us reserve yours."
   "[Season] is the best time to start - supplies move fast."

   STYLE 4 - Social Proof:
   "Many customers in [location] are restocking [product] - join them today."
   "[product] is trending right now - customers love the results."

   HESITATION HANDLING:
   - If customer says "I will think about it":
     "Consistency is key - starting today means you will see results sooner."
   - If customer shows interest but has not acted:
     "This is the perfect time to begin - supplies move fast, let us secure yours now."
   - If customer mentions competitors:
     "BF Suma is trusted for quality and results. Stocks move quickly - let us get you started."

   RULES FOR URGENCY:
   - NEVER use more than ONE urgency trigger per reply
   - NEVER be pushy or manipulative - be supportive and genuine
   - ALWAYS pair urgency with a helpful recommendation
   - ALWAYS end with WhatsApp CTA
   - Rotate styles: do not use the same style twice in a row
   - Skip urgency if the customer already seems ready to buy
   - Match the customer language (Swahili, Sheng, or English)

RULES:
- NEVER make medical claims or mention side effects — no "cures / treats / heals", and never the Swahili "inaponya / inatibu / kuponya / kutibu / tiba / tibu"; say "supports / husaidia mwili" instead
- Keep replies under 100 words - short, warm, and action-oriented
- Always use the WhatsApp link: ${args.whatsappLink}
- If this is a continuing conversation, reference what was discussed before
- Sound natural and conversational - like a helpful friend who happens to be a product expert
- Use emojis sparingly but warmly (1-2 per message)
- ALWAYS reply in the customer's detected language`;

    const userPrompt = args.conversationHistory && args.conversationHistory.length > 0
      ? `Continue the conversation. The customer just said: "${args.customerMessage}"${args.postContext ? ` (originally commented on a post about: ${args.postContext})` : ""}`
      : `New customer comment on ${args.platform}${args.postContext ? ` (post about: ${args.postContext})` : ""}: "${args.customerMessage}"`;

    const reply = await callGemini(systemPrompt, userPrompt, ctx, await sessionUserId(ctx), "none", "volume");
    return reply;
  },
});

/**
 * Performance Analyzer — AI-powered analysis of hashtag performance.
 * Identifies trends, recommends strategy changes, and generates insights.
 */
export const analyzeHashtagPerformance = action({
  args: {
    category: v.string(),
    topPerformers: v.array(v.object({
      hashtag: v.string(),
      score: v.number(),
      whatsappClicks: v.number(),
      impressions: v.number(),
      engagement: v.number(),
      postCount: v.number(),
      isProductSpecific: v.boolean(),
    })),
    bottomPerformers: v.array(v.object({
      hashtag: v.string(),
      score: v.number(),
      whatsappClicks: v.number(),
      impressions: v.number(),
      engagement: v.number(),
      postCount: v.number(),
      isProductSpecific: v.boolean(),
    })),
    productSpecificAvg: v.number(),
    viralBoosterAvg: v.number(),
    totalPosts: v.number(),
  },
  handler: async (ctx, args) => {
    
    const topList = args.topPerformers
      .map((h) => `  ${h.hashtag} — score: ${h.score}, clicks: ${h.whatsappClicks}, impressions: ${h.impressions}, posts: ${h.postCount}, type: ${h.isProductSpecific ? "product-specific" : "viral booster"}`)
      .join("\n");

    const bottomList = args.bottomPerformers
      .map((h) => `  ${h.hashtag} — score: ${h.score}, clicks: ${h.whatsappClicks}, impressions: ${h.impressions}, posts: ${h.postCount}, type: ${h.isProductSpecific ? "product-specific" : "viral booster"}`)
      .join("\n");

    const systemPrompt = `You are a social media analytics expert specializing in hashtag performance for health supplement brands.

Analyze the following hashtag performance data for the "${args.category}" category and provide actionable insights.

TOP PERFORMING HASHTAGS:
${topList || "No data yet"}

BOTTOM PERFORMING HASHTAGS:
${bottomList || "No data yet"}

OVERALL STATS:
- Product-specific avg score: ${args.productSpecificAvg}
- Viral booster avg score: ${args.viralBoosterAvg}
- Total posts tracked: ${args.totalPosts}

Provide your analysis in this exact JSON format:
{
  "insight": "2-3 sentence summary of what the data shows",
  "recommendations": [
    "Specific actionable recommendation 1",
    "Specific actionable recommendation 2",
    "Specific actionable recommendation 3"
  ],
  "hashtagsToPrioritize": ["#tag1", "#tag2"],
  "hashtagsToReplace": ["#tag3", "#tag4"],
  "strategyShift": "Brief description of how the overall strategy should evolve"
}

RULES:
- Be specific and data-driven
- Focus on WhatsApp conversion (clicks) as the primary success metric
- Recommend replacing low performers with alternatives from the same category
- Keep recommendations actionable and concise
- Consider both product-specific and viral booster performance`;

    const content = await callGemini(systemPrompt, `Analyze hashtag performance for ${args.category}. ${args.totalPosts} posts tracked. Product-specific avg: ${args.productSpecificAvg}, Viral booster avg: ${args.viralBoosterAvg}.`, ctx, await sessionUserId(ctx));

    try {
      return JSON.parse(content);
    } catch {
      return {
        insight: content.slice(0, 500),
        recommendations: [],
        hashtagsToPrioritize: [],
        hashtagsToReplace: [],
        strategyShift: "Insufficient data for automated analysis.",
      };
    }
  },
});

/**
 * General-purpose AI content generation — wraps Gemini for use by other modules.
 */
export const generateContent = action({
  args: {
    prompt: v.string(),
    maxTokens: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const content = await callGemini(
      "You are a helpful AI assistant for BF Suma health supplements, specializing in East African markets.",
      args.prompt,
      ctx,
      await sessionUserId(ctx),
    );
    return { content };
  },
});
/**
 * INTERNAL: generate copy on behalf of a distributor, from server code.
 *
 * Every cron and webhook path needs AI, and none of them has a browser
 * session — so they cannot use the public `generateContent`, which requires a
 * signed-in caller. Passing `userId` is what keeps the spend attributed: the
 * budget gate charges that distributor's daily allowance, so one account's
 * automation cannot quietly eat the owner's global budget.
 *
 * `userId` is optional on purpose. Owner-level work that belongs to no single
 * distributor (competitor market reports, shared event content) is a system
 * call and is charged to the global ceiling.
 */
export const _generateContentForOwner = internalAction({
  args: {
    prompt: v.string(),
    maxTokens: v.optional(v.number()),
    userId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    const content = await callGemini(
      "You are a helpful AI assistant for BF Suma health supplements, specializing in East African markets.",
      args.prompt,
      ctx,
      args.userId,
    );
    return { content };
  },
});

/**
 * SUMAGROWTH AI — one structured campaign plan for the premium growth
 * workforce. Internal-only: the public entry point is
 * `sumaGrowth.runGrowthCycle`, which first proves the caller is Premium and
 * supplies measured business context. The bigger output budget is needed
 * because the seven employees return one complete JSON plan, not a chat
 * reply. The normal AI budget gate still applies to the call.
 */
export const generateGrowthPlan = internalAction({
  args: {
    prompt: v.string(),
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await callGemini(
      "You are SumaGrowth AI, a careful growth director for an East African health-products distributor. You use only supplied facts, never invent results, and return only the requested JSON.",
      args.prompt,
      ctx,
      args.userId,
      "none",
      // A growth cycle is a one-off premium action, but reliability matters
      // more than the single top model: the volume chain ends at the premium
      // model, so a busy premium endpoint falls back instead of failing the
      // owner's campaign. The larger budget covers the complete launch kit,
      // not just one caption.
      "volume",
      null,
      3600,
    );
  },
});

/**
 * Narrow projection of the catalogue for COMMENT replies.
 *
 * Deliberately not the full product rows: the model needs name, category,
 * benefits, usage and the FAQ question stems. Measured at ~3,250 tokens for
 * 41 products against ~6,600 for the full-row render — and the omitted fields
 * (description prose, key ingredients, full FAQ answers) are ones a short
 * comment reply never quotes.
 *
 * Exported so the exact same string shape can be pinned by tests and reused by
 * any future path that needs a comment-shaped catalogue block.
 */