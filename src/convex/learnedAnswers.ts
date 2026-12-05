/**
 * LEARNED ANSWERS — the owner's master loop for the 100k-user scale.
 *
 * THE RULE: when a text reaches the system and we have no answer, but the
 * situation is one BF Suma's products should solve, that question is FLAGGED
 * and its answer RESEARCHED in the Main Book AUTOMATICALLY. The admin never
 * needs to know. The researched answer is stored permanently in ENGLISH.
 * The next time the SAME question arrives — past tense, passive voice,
 * future, Swahili, Sheng — the recommendation engine serves the researched
 * answer INSTANTLY, because the question's identity is its CONDITION, not
 * its sentence (see learnedAnswerPolicy.ts).
 *
 * FLOW (all automatic, no admin step):
 *   engine/FB gate → buildEngineAnswer misses → ensureLearnedAnswer():
 *     1. exact/condition-key lookup — a READY answer is returned instantly;
 *     2. nothing stored → flag as "researching" (idempotent: one row per
 *        question key, concurrent callers see the same row);
 *     3. a background internal action researches the book (retrieval-ranked
 *        chunks + the transcription layer) via Gemini and stores the answer;
 *     4. from the next message on, the answer is served verbatim.
 *
 * SAFETY: research is book-grounded only. The research prompt quotes the
 * book's own lines; if the book has no answer the row is marked "failed"
 * and the engine keeps its honest "I'll confirm" behaviour — never a guessed
 * answer.
 */

import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  normalizeQuestionKey,
  extractConditionKeys,
  namesKnownHealthProblem,
  pickLearnedAnswer,
  sanitizeResearchedAnswer,
  isAttemptStale,
} from "./learnedAnswerPolicy";

const RESEARCH_MODEL = "gemini-3.8-flash";
const MAX_RESEARCH_PER_RUN = 8;

// ─── Lookup ──────────────────────────────────────────────────────────────────

/**
 * All stored rows that could serve this message: the exact key first, then
 * any row sharing a condition key. Small scan — the table holds questions,
 * not customers.
 */
/**
 * The one call the engine makes: returns a researched answer for this
 * message when we have one (exact or condition-key bridge), else null.
 * Also bumps usage when an answer is served.
 */
export const _bumpUsage = internalMutation({
  args: { keyText: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("learnedAnswers")
      .withIndex("by_keyText", (q) => q.eq("keyText", args.keyText))
      .unique();
    if (!row) return;
    await ctx.db.patch(row._id, {
      usageCount: row.usageCount + 1,
      lastServedAt: Date.now(),
    });
  },
});

// ─── Flagging (idempotent) ───────────────────────────────────────────────────

/**
 * Flag a question for research. Returns "existing" when a row for this key
 * already exists (concurrent or repeat callers never double-research).
 */
export const flagQuestion = internalMutation({
  args: { message: v.string() },
  handler: async (ctx, args) => {
    const key = normalizeQuestionKey(args.message);
    if (!key) return { created: false as const };
    const existing = await ctx.db
      .query("learnedAnswers")
      .withIndex("by_keyText", (q) => q.eq("keyText", key))
      .unique();
    if (existing) {
      // A failed row may be retried when the question comes in again —
      // the book may have been re-uploaded meanwhile.
      if (existing.status === "failed") {
        await ctx.db.patch(existing._id, { status: "researching", updatedAt: Date.now() });
        return { created: true as const, rowId: existing._id };
      }
      return { created: false as const, rowId: existing._id };
    }
    const now = Date.now();
    const rowId = await ctx.db.insert("learnedAnswers", {
      keyText: key,
      keys: extractConditionKeys(args.message),
      questionExample: args.message.slice(0, 300),
      answer: "",
      status: "researching",
      usageCount: 0,
      createdAt: now,
      updatedAt: now,
    });
    return { created: true as const, rowId };
  },
});

// ─── Research + store ────────────────────────────────────────────────────────

export const _storeResearchedAnswer = internalMutation({
  args: { rowId: v.id("learnedAnswers"), answer: v.string(), keys: v.optional(v.array(v.string())) },
  handler: async (ctx, args) => {
    const clean = args.answer.trim();
    if (!clean) return;
    // keys stays UNTOUCHED when not supplied: a Convex patch treats an
    // `undefined` value as DELETE-THE-FIELD, and keys is a required column —
    // writing undefined here used to invalidate every researched row.
    await ctx.db.patch(
      args.rowId,
      args.keys === undefined
        ? { answer: clean, status: "ready", updatedAt: Date.now() }
        : { answer: clean, status: "ready", keys: args.keys, updatedAt: Date.now() },
    );
  },
});

export const _markResearchFailed = internalMutation({
  args: { rowId: v.id("learnedAnswers") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.rowId, { status: "failed", updatedAt: Date.now() });
  },
});

/**
 * Pending rows for the background researcher (cron sweep too). Stale-attempt
 * rows come first: a row whose last research attempt is still inside the
 * retry cooldown is deferred (and drops out of the batch), so ONE hard
 * question can never head-of-line block fresh ones — the loop never
 * wedges, it just stagger-retries the stubborn rows.
 */
export const pendingResearch = internalQuery({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const limit = Math.min(args.limit ?? MAX_RESEARCH_PER_RUN, 25);
    const now = Date.now();
    const rows = await ctx.db
      .query("learnedAnswers")
      .withIndex("by_status", (q) => q.eq("status", "researching"))
      .order("asc")
      .take(50);
    const ready = rows
      .filter((r) => isAttemptStale(r.lastAttemptAt, now))
      .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
      .slice(0, limit);
    return ready.map((r) => ({
      rowId: r._id,
      questionExample: r.questionExample,
      keyText: r.keyText,
    }));
  },
});

/** Stamp the attempt BEFORE the work so a crash mid-research also cools down. */
export const _markResearchAttempt = internalMutation({
  args: { rowId: v.id("learnedAnswers") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.rowId);
    if (!row) return;
    await ctx.db.patch(args.rowId, {
      attempts: (row.attempts ?? 0) + 1,
      lastAttemptAt: Date.now(),
    });
  },
});

/**
 * The book-grounded research prompt: the retrieval-ranked book context plus
 * the transcription layer for the question, with hard honesty rules. The
 * answer is ALWAYS English (owner's rule) even when the question came in
 * Swahili.
 */
export function buildResearchPrompt(question: string, bookBlock: string | null): string {
  return `You are researching the owner's official BF Suma Health Guide to prepare a PERMANENT answer.

A customer asked (language as sent — understand it fully; Swahili and Sheng count):
"${question}"

${bookBlock ?? "HEALTH GUIDE STATUS: transcription index active. Use ONLY the pairings listed below."}

RESEARCH RULES (MANDATORY):
- Answer ONLY from the Health Guide material above. Never invent products, prices, dosages or medical claims.
- Call the source the "Health Guide" in the answer — never "the Main Book".
- Name the condition first ("I understand — <condition> (<Swahili name>).") so the customer knows they were understood.
- List the Health Guide's OWN product suggestions for that condition, by their catalogue names, with its reasons.
- If the Health Guide gives no dosage for a product, say the dosage will be confirmed — never guess.
- Close with: confirm with a doctor for severe or persistent symptoms.
- If the Health Guide genuinely has NO pairing for this situation, reply exactly: BOOK_HAS_NO_ANSWER
- Write the answer in ENGLISH regardless of the question's language. Keep it under 180 words. Plain text.`;
}

/**
 * One background-research outcome:
 *  - ok          → the researched answer is ready to store/serve;
 *  - "unusable"  → the model's output failed the store guard (sanitiser);
 *                  the row is marked failed and self-heals on re-ask;
 *  - "truncated" → the generation was cut off mid-sentence — a TRANSIENT
 *                  model hiccup, not a book verdict: the row stays
 *                  "researching" and the sweeps retry it;
 *  - "budget" / "no-key" / "error" → transient: the row stays "researching"
 *                  and the sweeps retry with backoff (never a false "no
 *                  answer" — a budget hiccup must not kill the loop).
 */
export type InlineResearchResult =
  | { ok: true; answer: string }
  | { ok: false; reason: "unusable" | "truncated" | "budget" | "no-key" | "error" };

/**
 * RESEARCH FROM BOOK — the research step itself, callable INLINE.
 *
 * WHY: the owner's real-time rule — when a customer asks something we do not
 * know, the book is searched NOW and the answer rendered in the SAME reply,
 * not "we'll get back to you". The engine/field/DM lanes are actions, so
 * they run this directly and serve the answer immediately; the background
 * researcher (researchOne below) is the same code path for the cron sweeps,
 * and remains the fallback when the inline call cannot answer (no key,
 * budget gate, transient model error — the row then stays "researching" and
 * the sweeps finish the job).
 *
 * Stamps the research attempt FIRST (same cooldown convention as the sweep):
 * a stamped row drops out of pendingResearch for the retry window, so the
 * scheduled post-flag sweep does not burn a duplicate model call on a row
 * the inline path just answered.
 */
export const researchFromBook = internalAction({
  args: {
    rowId: v.id("learnedAnswers"),
    question: v.string(),
  },
  handler: async (ctx, args): Promise<InlineResearchResult> => {
    // Stamp the attempt before any work so a crash mid-research also cools
    // the row down instead of spinning hot retries.
    await ctx.runMutation(internal.learnedAnswers._markResearchAttempt, { rowId: args.rowId });

    // 1) Book context: retrieval-ranked PDF chunks (if the scan is readable)
    //    PLUS the structured transcription layer for the same question.
    let bookBlock: string | null = null;
    try {
      bookBlock = await ctx.runQuery(internal.knowledgeBookStore.retrieveBookContext, {
        question: args.question,
      });
      // retrieveBookContext returns the FULL grounding block; when the book
      // has no text (image-only scan) it returns the "not uploaded" block —
      // research then leans on the transcription layer alone.
      if (bookBlock && bookBlock.includes("not uploaded")) bookBlock = null;
    } catch {
      bookBlock = null;
    }
    let transcriptionBlock: string | null = null;
    try {
      transcriptionBlock = await ctx.runQuery(internal.mainBookKnowledge.getMainBookKnowledgeBlock, {
        message: args.question,
      });
    } catch {
      transcriptionBlock = null;
    }
    const combined = [bookBlock, transcriptionBlock].filter(Boolean).join("\n\n") || null;

    // 2) AI budget: research is a billable AI call like any other
    //    (system-attributed — no user session owns a learned answer).
    try {
      await ctx.runQuery(internal.aiBudget.preflightGate, { userId: undefined });
      await ctx.runMutation(internal.aiBudget.recordSpend, { userId: undefined, calls: 1 });
    } catch {
      // Budget gate failure must not end the loop; the row stays
      // "researching" and the sweeps retry later.
      return { ok: false, reason: "budget" };
    }

    // 3) Research the book.
    const apiKey = process.env.GOOGLE_API_KEY;
    if (!apiKey) return { ok: false, reason: "no-key" }; // retried when a key exists
    try {
      const { GoogleGenerativeAI } = await import("@google/generative-ai");
      const genAI = new GoogleGenerativeAI(apiKey);
      const model = genAI.getGenerativeModel({
        model: RESEARCH_MODEL,
        generationConfig: { temperature: 0.2, maxOutputTokens: 3000 },
      });
      const result = await Promise.race([
        model.generateContent(buildResearchPrompt(args.question, combined)),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("research timeout")), 45_000)),
      ]);
      const text = result.response.text().trim();
      if (!text) return { ok: false, reason: "error" };
      // GUARD THE STORE: a learnt answer is served verbatim forever, so
      // sentinel leakage, AI self-reference, markdown noise or a stub too
      // short to answer anything must never enter the table (or the live
      // reply).
      const clean = sanitizeResearchedAnswer(text);
      if (!clean.ok) {
        // A truncated generation is transient (token/stop hiccup) — surface
        // it as its own reason so researchOne keeps the row "researching"
        // for the sweeps, instead of stamping the permanent "unusable"
        // verdict (which means: the book genuinely has nothing).
        return { ok: false, reason: clean.reason === "truncated" ? "truncated" : "unusable" };
      }
      return { ok: true, answer: clean.answer };
    } catch {
      // Leave "researching" — the sweeps retry with backoff (cooldown in
      // pendingResearch); nothing here can wedge the loop.
      return { ok: false, reason: "error" };
    }
  },
});

/**
 * The background researcher: one question per call (idempotent, retryable).
 * Same research core as the engine's inline path (researchFromBook) — this
 * wrapper owns the ROW lifecycle: double-fire guard, attempt stamping (in
 * the core), and storing the answer or marking the row failed.
 */
export const researchOne = internalAction({
  args: { rowId: v.id("learnedAnswers") },
  handler: async (ctx, args) => {
    const row = await ctx.runQuery(internal.learnedAnswers._getRow, { rowId: args.rowId });
    if (!row) return;
    // Double-fire guard: the flag-path sweep and the hourly cron can both
    // target the same row; only a still-researching row needs work. (Ready
    // rows are already serving answers; failed rows re-enter via flagging.)
    if (row.status !== "researching") return;
    const question = row.questionExample;
    const outcome = await ctx.runAction(internal.learnedAnswers.researchFromBook, {
      rowId: args.rowId,
      question,
    });
    if (!outcome.ok) {
      // "unusable" is a REAL verdict: the book genuinely produced nothing
      // servable → failed (self-heals via re-research when asked again).
      // Transient reasons keep the row "researching" for the sweeps.
      if (outcome.reason === "unusable") {
        await ctx.runMutation(internal.learnedAnswers._markResearchFailed, { rowId: args.rowId });
      }
      return;
    }
    await ctx.runMutation(internal.learnedAnswers._storeResearchedAnswer, {
      rowId: args.rowId,
      answer: outcome.answer,
    });
  },
});

export const _getRow = internalQuery({
  args: { rowId: v.id("learnedAnswers") },
  handler: async (ctx, args) => {
    const r = await ctx.db.get(args.rowId);
    if (!r) return null;
    return { questionExample: r.questionExample, status: r.status };
  },
});

/**
 * The always-on sweep: researches pending flagged questions (cron + called
 * after every new flag). This is what makes the loop self-driving — the
 * admin never touches anything.
 */
export const cronSweepResearch = internalAction({
  args: {},
  handler: async (ctx) => {
    // Explicit annotation breaks the generated-api self-reference inference
    // cycle (TS7022 — same convention as messengerBot's internal cast).
    const pending: Array<{
      rowId: Id<"learnedAnswers">;
      questionExample: string;
      keyText: string;
    }> = await ctx.runQuery(internal.learnedAnswers.pendingResearch, {
      limit: MAX_RESEARCH_PER_RUN,
    });
    // Parallel with allSettled: 8 sequential × 25s researches would blow
    // the action's own timeout and wedge the sweep; one failing row must
    // never cancel the others (never-fail guarantee for the whole batch).
    // Explicit annotations break the generated-api self-reference inference
    // cycle (TS7022 — same convention as the pending list above).
    const launches: Array<Promise<unknown>> = pending.map((p) =>
      ctx.runAction(internal.learnedAnswers.researchOne, { rowId: p.rowId }),
    );
    const results: Array<PromiseSettledResult<unknown>> = await Promise.allSettled(launches);
    const ok = results.filter((r) => r.status === "fulfilled").length;
    return { researched: pending.length, ok };
  },
});

// ─── Engine entry point ──────────────────────────────────────────────────────

/**
 * Called by the engine/FB lane when the deterministic brain has NO answer.
 * Order:
 *   1. serve a READY learned answer (exact or condition-key bridge), if any;
 *   2. else, when the message names a real solvable problem, flag it and
 *      kick the sweep (fire-and-forget from the caller's perspective — the
 *      action runs in the background via the scheduler);
 *   3. return what the caller should do.
 */
export const ensureLearnedAnswer = internalMutation({
  args: { message: v.string() },
  handler: async (ctx, args): Promise<
    | { kind: "ready"; answer: string }
    | { kind: "researching"; rowId?: string }
    | { kind: "flagged"; rowId?: string }
    | { kind: "not-a-question" }
  > => {
    // 1) A stored answer? The SERVING GUARANTEE: the bridge scan reads READY
    //    rows only, up to 1000 (vs the old mixed-status 500) — a researched
    //    answer must stay servable no matter how many failed/pending rows
    //    pile up around it. Exact keys always hit via the index regardless.
    const key = normalizeQuestionKey(args.message);
    const rows = [];
    if (key) {
      const exact = await ctx.db
        .query("learnedAnswers")
        .withIndex("by_keyText", (q) => q.eq("keyText", key))
        .unique();
      if (exact) rows.push(exact);
    }
    {
      const ready = await ctx.db
        .query("learnedAnswers")
        .withIndex("by_status", (q) => q.eq("status", "ready"))
        .order("desc")
        .take(1000);
      for (const r of ready) if (!rows.some((x) => x._id === r._id)) rows.push(r);
    }
    const picked = pickLearnedAnswer(args.message, rows);
    if (picked && picked.row.status === "ready") {
      // Direct db.patch — nested runMutation is not allowed inside a mutation.
      const served = await ctx.db
        .query("learnedAnswers")
        .withIndex("by_keyText", (q) => q.eq("keyText", picked.row.keyText))
        .unique();
      if (served) {
        await ctx.db.patch(served._id, {
          usageCount: served.usageCount + 1,
          lastServedAt: Date.now(),
        });
      }
      return { kind: "ready", answer: picked.row.answer };
    }
    if (picked && picked.row.status === "researching") {
      return { kind: "researching" };
    }

    // 2) Real, solvable problem we cannot answer yet → flag + research.
    //    Same-rule here: all writes are direct ctx.db operations.
    if (!namesKnownHealthProblem(args.message)) return { kind: "not-a-question" };
    const key2 = normalizeQuestionKey(args.message);
    if (!key2) return { kind: "not-a-question" };
    const existing = await ctx.db
      .query("learnedAnswers")
      .withIndex("by_keyText", (q) => q.eq("keyText", key2))
      .unique();
    if (existing) {
      // Failed rows may be retried — the book may have improved meanwhile.
      if (existing.status === "failed") {
        await ctx.db.patch(existing._id, { status: "researching", updatedAt: Date.now() });
        await ctx.scheduler.runAfter(0, internal.learnedAnswers.cronSweepResearch, {});
        return { kind: "flagged", rowId: existing._id };
      }
      // A row still mid-research means an answer for THIS question is being
      // prepared right now — say so instead of falling through to the model.
      if (existing.status === "researching") return { kind: "researching", rowId: existing._id };
      return { kind: "not-a-question" };
    }
    const now = Date.now();
    const rowId = await ctx.db.insert("learnedAnswers", {
      keyText: key2,
      keys: extractConditionKeys(args.message),
      questionExample: args.message.slice(0, 300),
      answer: "",
      status: "researching",
      usageCount: 0,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.scheduler.runAfter(0, internal.learnedAnswers.cronSweepResearch, {});
    return { kind: "flagged", rowId };
  },
});

// ─── Cron registration is in crons.ts (hourly sweep) ─────────────────────────
