/**
 * SLANG HARVEST (P2-1) — the slang corpus is a LIVING dataset.
 *
 * slangKenya.ts is hand-written: phrases someone thought to add. Kenyans do
 * not stop inventing wording, and every phrase the corpus has never seen is
 * a phrase the relevance gate may treat as noise — a silent lost sale in
 * street language. So every week the captured comments of the last 7 days
 * are diffed against the corpus and whatever is genuinely NEW is harvested:
 *
 *   cronWeeklyHarvest  — Monday cron: scan this week's captured comments
 *                        (silenced ones + queued replies), extract phrases
 *                        the corpus has never seen, upsert them.
 *   candidates         — the review list: phrase, how often, one real
 *                        example comment, status.
 *   setStatus          — the owner promotes or rejects a candidate. Rejected
 *                        never matches again; approved starts matching the
 *                        moment the gates next read the list.
 *   approvedPhrases    — what the reply gates actually consume: the approved
 *                        phrases, fed into classifyInboundDetailed as
 *                        `extraSlangPhrases` so new Sheng counts as intent
 *                        instead of silence.
 *
 * The extraction itself (harvestSlangCandidates) is pure — it takes texts
 * and the known corpus and returns candidates, so a test can pin the
 * behaviour without a Convex harness.
 */

import { v } from "convex/values";
import { internalMutation, internalQuery, query, mutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { knownSlangPhrases } from "./slangKenya";

// ─── Policy constants (pure) ────────────────────────────────────────────────

/** A phrase seen this often in one week is a real word, not a typo. */
export const AUTO_APPROVE_COUNT = 5;
/** Below this a candidate is not worth a review row at all. */
export const HARVEST_MIN_COUNT = 2;
/** Hard cap so one noisy week can never flood the review list. */
export const HARVEST_LIMIT = 40;
/** Approved phrases handed to the gates (bounded read per comment). */
export const APPROVED_PHRASE_LIMIT = 120;

/**
 * Words that are simply how people type, in every language — they are never
 * the slang we are looking for. Kept small on purpose: a missing stopword
 * costs one noisy candidate, an over-grown one costs a real phrase.
 */
const STOPWORDS = new Set([
  // English
  "the", "and", "you", "your", "yes", "yeah", "okay", "ok", "please", "thanks",
  "thank", "hello", "hi", "hey", "this", "that", "these", "those", "for", "with",
  "have", "has", "had", "will", "would", "can", "could", "should", "what", "when",
  "where", "who", "why", "how", "much", "many", "more", "some", "any", "all",
  "get", "got", "give", "need", "want", "just", "now", "here", "there", "they",
  "them", "then", "than", "but", "not", "dont", "dont", "im", "ive", "its",
  "really", "very", "good", "great", "nice", "love", "like", "also", "back",
  "price", "delivery", "order", "product", "products", "stock", "available",
  "comment", "comments", "dm", "inbox", "whatsapp", "message", "messages",
  "buy", "sell", "sent", "send", "take", "make", "made", "well", "one", "two",
  // Swahili / Sheng function words
  "na", "ya", "wa", "za", "la", "kwa", "ni", "hi", "hii", "hiyo", "hicho",
  "ile", "ili", "hapa", "hapo", "sasa", "bado", "tu", "pia", "basi", "kama",
  "lakini", "ila", "hadi", "ndio", "hapana", "asante", "karibu", "tafadhali",
  "mimi", "wewe", "sisi", "nyinyi", "yeye", "wao", "hao", "hawa", "hizi",
  "nina", "nime", "niko", "nitatoa", "kwangu", "kwenu", "kwao",
]);

/** Lowercase, punctuation → space, split. Shared by extraction and matching. */
export function tokenize(text: string): string[] {
  return (text ?? "")
    .toLowerCase()
    .replace(/[^0-9a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

export type SlangCandidate = {
  phrase: string;
  count: number;
  /** One real comment that used it — what makes a review decision possible. */
  example: string;
  /** Whose comment it was (null = unattributed, never shown to anyone). */
  exampleUserId: string | null;
};

/**
 * Diff this week's captured comments against the known corpus.
 *
 *   - unigrams (one word) and bigrams (two neighbouring words) are counted,
 *     because Sheng coinage arrives in both shapes ("nimekaza", "soma wasee")
 *   - anything already in slangKenya is dropped — that is the whole point of
 *     `knownSlangPhrases()`
 *   - pure digits, sub-3-letter tokens and stopwords never become candidates
 *   - a candidate must appear in at least `minCount` DIFFERENT comments, so
 *     one typo in one comment cannot enter the review list
 */
export function harvestSlangCandidates(opts: {
  texts: Array<string | { text: string; userId?: string | null }>;
  known?: Set<string>;
  minCount?: number;
  limit?: number;
}): SlangCandidate[] {
  const known = opts.known ?? knownSlangPhrases();
  const minCount = opts.minCount ?? HARVEST_MIN_COUNT;
  const limit = opts.limit ?? HARVEST_LIMIT;

  const counts = new Map<string, number>();
  const examples = new Map<string, string>();
  const exampleUsers = new Map<string, string | null>();

  for (const entry of opts.texts ?? []) {
    const raw = typeof entry === "string" ? entry : (entry?.text ?? "");
    const owner = typeof entry === "string" ? null : (entry?.userId ?? null);
    const text = raw.trim();
    if (!text) continue;
    const words = tokenize(text).filter(
      (w) => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w),
    );
    if (words.length === 0) continue;
    const seenInThisComment = new Set<string>();
    const candidates: string[] = [...words];
    for (let i = 0; i + 1 < words.length; i++) candidates.push(`${words[i]} ${words[i + 1]}`);

    for (const phrase of candidates) {
      if (known.has(phrase)) continue;
      if (seenInThisComment.has(phrase)) continue;
      seenInThisComment.add(phrase);
      counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
      if (!examples.has(phrase)) {
        examples.set(phrase, text.slice(0, 200));
        exampleUsers.set(phrase, owner);
      } else if (!exampleUsers.get(phrase) && owner) {
        // Prefer an ATTRIBUTED example: it is the one the review list can show.
        examples.set(phrase, text.slice(0, 200));
        exampleUsers.set(phrase, owner);
      }
    }
  }

  return [...counts.entries()]
    .filter(([, count]) => count >= minCount)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([phrase, count]) => ({
      phrase,
      count,
      example: examples.get(phrase) ?? "",
      exampleUserId: exampleUsers.get(phrase) ?? null,
    }));
}

// ─── The weekly cron ────────────────────────────────────────────────────────

/** Where raw comment text sits: the silence audit rows + the reply queue. */
type SourcedText = { text: string; userId: string | null };

async function collectRecentCommentTexts(ctx: any, since: number): Promise<SourcedText[]> {
  const texts: SourcedText[] = [];
  const silenced = await ctx.db
    .query("silencedComments")
    .withIndex("by_created", (q: any) => q.gte("createdAt", since))
    .take(3000);
  // Silenced rows carry their owner — an example from them can be shown back
  // to THAT distributor only (other distributors' customer text never
  // crosses accounts).
  for (const row of silenced) if (row.text) texts.push({ text: row.text, userId: row.userId ?? null });

  // The reply queue keeps every comment that PASSED the gates — the spoken
  // half of the corpus, not just the silenced half. It has no owner field,
  // so its examples stay unattributed (counted, never shown).
  for (const processed of [true, false]) {
    const queued = await ctx.db
      .query("pendingReplies")
      .withIndex("by_processed", (q: any) =>
        q.eq("processed", processed).gte("createdAt", since),
      )
      .take(3000);
    for (const row of queued) if (row.message) texts.push({ text: row.message, userId: null });
  }
  return texts;
}

/**
 * Monday harvest: diff the last 7 days against the corpus and upsert the
 * genuinely new phrases. Counts ACCUMULATE across weeks (a phrase that keeps
 * coming back is a real word), and reaching AUTO_APPROVE_COUNT promotes it —
 * a phrase five distributors' customers used is not a typo.
 */
export const cronWeeklyHarvest = internalMutation({
  args: {},
  handler: async (ctx) => {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    const texts = await collectRecentCommentTexts(ctx, weekAgo);
    const candidates = harvestSlangCandidates({ texts });
    const now = Date.now();
    const known = knownSlangPhrases();

    let inserted = 0;
    let updated = 0;
    let autoApproved = 0;
    for (const candidate of candidates) {
      const existing = await ctx.db
        .query("slangCandidates")
        .withIndex("by_phrase", (q) => q.eq("phrase", candidate.phrase))
        .first();
      if (existing) {
        // A rejected phrase stays rejected — the owner already decided.
        const count = existing.count + candidate.count;
        const status =
          existing.status === "rejected"
            ? existing.status
            : existing.status === "approved" || count >= AUTO_APPROVE_COUNT
              ? "approved"
              : "pending";
        await ctx.db.patch(existing._id, {
          count,
          status,
          lastSeen: now,
          example: existing.example || candidate.example,
        });
        updated++;
        continue;
      }
      const status = candidate.count >= AUTO_APPROVE_COUNT ? "approved" : "pending";
      if (status === "approved") autoApproved++;
      await ctx.db.insert("slangCandidates", {
        phrase: candidate.phrase,
        count: candidate.count,
        status,
        example: candidate.example,
        // Attribution only — the review list shows an example back to the
        // distributor whose comment it came from, and nobody else.
        userId: candidate.exampleUserId ?? undefined,
        firstSeen: now,
        lastSeen: now,
      });
      inserted++;
    }
    return { texts: texts.length, candidates: candidates.length, inserted, updated, autoApproved, known: known.size };
  },
});

// ─── The review surface ─────────────────────────────────────────────────────

/**
 * The owner's review list: newest-activity first. A distributor only sees
 * the example comment from THEIR OWN corpus (other distributors' customers'
 * text never crosses accounts) — the phrase and its count are shared,
 * because the language is.
 */
export const candidates = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const rows = await ctx.db
      .query("slangCandidates")
      .withIndex("by_lastSeen", (q) => q.lte("lastSeen", Date.now()))
      .order("desc")
      .take(200);
    return rows.map((r) => ({
      phrase: r.phrase,
      count: r.count,
      status: r.status,
      example: r.userId === userId ? r.example : "",
      firstSeen: r.firstSeen,
      lastSeen: r.lastSeen,
    }));
  },
});

/** Promote or reject a candidate. Rejected stops matching immediately. */
export const setStatus = mutation({
  args: {
    phrase: v.string(),
    status: v.union(v.literal("approved"), v.literal("rejected"), v.literal("pending")),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Sign in first.");
    const row = await ctx.db
      .query("slangCandidates")
      .withIndex("by_phrase", (q) => q.eq("phrase", args.phrase))
      .first();
    if (!row) return { ok: false as const };
    await ctx.db.patch(row._id, { status: args.status });
    return { ok: true as const };
  },
});

/**
 * What the reply gates read, on every comment: the approved phrases, newest
 * first, bounded. Internal — the gates are server-side, and the phrase list
 * is not something a client needs to poll.
 */
export const approvedPhrases = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("slangCandidates")
      .withIndex("by_status", (q) => q.eq("status", "approved"))
      .order("desc")
      .take(APPROVED_PHRASE_LIMIT);
    return rows.map((r) => r.phrase);
  },
});
