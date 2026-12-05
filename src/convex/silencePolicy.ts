/**
 * SILENCE AUDIT POLICY (P1-8) — pure, dependency-free, unit-tested.
 *
 * THE PROBLEM THIS SOLVES: the relevance gate decides TOTAL SILENCE with
 * deterministic rules, and a sale lost through silence is invisible — nobody
 * ever sees the comment that never got an answer. Sheng ("sasa, nikaambiwa
 * bei ni ngapi") is exactly where a deterministic English/Swahili rule
 * misfires, so the damage concentrates in one language while the dashboard
 * shows a healthy overall reply rate.
 *
 * Three things this module provides, in plain terms:
 *  1. A reason code for EVERY silence, so "why did we say nothing?" is a
 *     query instead of a guess.
 *  2. A language label (english / swahili / sheng) so silence can be sliced
 *     per language — the owner's rule: if Sheng silence runs ~3x English,
 *     the gate is eating revenue, not the customers.
 *  3. A "borderline" flag: the reasons a cheap second opinion (one flash
 *     call) is worth spending on, versus the ones that are obviously right
 *     (link spam, an emoji-only comment, a competitor plug).
 */

import type { CaseDReason } from "./commentConversation";
import type { InboundReason } from "./relevancePolicy";

/** Every reason code a field lane may record for staying quiet. */
export type SilenceReason = CaseDReason | InboundReason;

/**
 * Which gate produced the silence:
 *  - relevance  — classifyInboundMessage (the owner's relevance rule)
 *  - case_d     — isIgnorableComment (trolls / spam / competitor plugs)
 *  - ai_refused — the model itself returned the [NO_REPLY] sentinel
 *  - budget     — reply budget exhausted (post-handoff), no more public replies
 */
// "compulsory_ack" = the gate would have silenced, but the owner's compulsory
// reply rule answered with the deterministic acknowledgement instead. It is a
// source so the audit keeps BOTH sides: how often a gate wanted to stay quiet,
// and that the customer was answered anyway.
export type SilenceSource =
  | "relevance"
  | "case_d"
  | "ai_refused"
  | "budget"
  | "compulsory_ack";

export type CommentLanguage = "english" | "swahili" | "sheng";

/**
 * STANDARD SWAHILI — function and everyday words that never appear in plain
 * English. Only whole words count.
 */
const SWAHILI_WORDS = [
  "nataka", "nahitaji", "nitataka", "singetaka", "sitaki", "hatuki", "hatutaki",
  "nina", "nime", "niko", "nitatoa", "nipe", "let", "lete", "nisaidie",
  "bei", "ngapi", "gani", "pesa", "shilingi", "kiasi", "nunua", "kununua",
  "muuzaji", "unauza", "mnauza", "inapatikana", "ipo", "habari", "mambo",
  "niaje", "vipi", "sema", "sawa", "asante", "karibu", "tafadhali", "ndio",
  "hapana", "bado", "sasa", "hii", "hiyo", "hicho", "kitu", "vitu", "siri",
  "ujumbe", "simu", "namba", "afya", "dawa", "matumizi", "madhara", "mazoezi",
  "inafanyaje", "inafanya", "kazi", "matokeo", "muda", "gani", "wapi", "lini",
  "kwa", "na", "ya", "wa", "za", "la", "hadi", "ila", "lakini", "kwa sababu",
  "maumivu", "uchungu", "tumbo", "kichwa", "homa", "malaria", "kikohozi",
  "kushiba", "uchovu", "usingizi", "mzigo", "mzima", "watoto", "mimba",
];

/**
 * SHENG / STREET MARKERS — vocabulary that is Sheng rather than textbook
 * Swahili. A hit here means the customer is speaking street language, which
 * is precisely the population the deterministic gate historically misses.
 */
const SHENG_WORDS = [
  "aki", "ake", "manze", "banja", "chapaa", "mbogi", "sherehe", "tuko",
  "hatuna", "tunataka", "wasee", "msee", "mzee", "noma", "kumbe", "sijui",
  "woiye", "kibande", "nduru", "jamaa", "buda", "kolee", "mzinga", "doh",
  "tano", "kibet", "eeh", "aya", "vituko", "kivitu", "kwani", "kabisa",
  "mazee", "sasa", "poa", "niaje", "mambo", "vipi", "sema",
];

/** English stopwords — a hit is what makes code-switched text "Sheng". */
const ENGLISH_WORDS = [
  "the", "and", "is", "are", "was", "were", "you", "your", "this", "that",
  "with", "for", "have", "has", "how", "what", "when", "where", "why",
  "want", "need", "price", "cost", "delivery", "please", "thanks", "okay",
  "about", "from", "they", "them", "there", "would", "could", "should",
  "much", "many", "give", "take", "order", "buy", "stock",
];

const SW = new Set(SWAHILI_WORDS);
const SHENG = new Set(SHENG_WORDS);
const EN = new Set(ENGLISH_WORDS);

function tokens(text: string): string[] {
  return (text ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Label the language a comment was written in. Deterministic and biased
 * towards the question that actually matters — "is this customer speaking
 * street language the gate may not recognise?"
 *
 *  - any Sheng marker → sheng
 *  - Swahili AND English tokens together → sheng (code-switching, the common
 *    Kenyan case: "niko interested, bei ni ngapi")
 *  - Swahili only → swahili
 *  - otherwise → english
 */
export function detectCommentLanguage(text: string): CommentLanguage {
  const t = tokens(text);
  if (t.length === 0) return "english";
  let hasSw = false;
  let hasEn = false;
  for (const w of t) {
    if (SHENG.has(w)) return "sheng";
    if (SW.has(w)) hasSw = true;
    else if (EN.has(w)) hasEn = true;
  }
  if (hasSw && hasEn) return "sheng";
  if (hasSw) return "swahili";
  return "english";
}

/**
 * THE THREAD'S LANGUAGE — not just the latest message (P2-1).
 *
 * The failure this fixes: a customer who has been writing Swahili/Sheng all
 * along sends "ok", "1000" or a thumbs-up as their last message, the model
 * reads ONLY that message, and answers in English — breaking a conversation
 * that was three messages deep in Swahili.
 *
 * THE RULE (deterministic, in order):
 *   1. The LAST message wins when it is non-English — an explicit switch to
 *      Swahili/Sheng is the customer changing their mind, and we follow it.
 *   2. When the last message is English/neutral, fall back to the thread:
 *      if at least half of the EARLIER messages were Swahili or Sheng, reply
 *      in the most recent non-English label from the thread.
 *   3. Otherwise English.
 *
 * `texts` is the whole conversation, OLDEST FIRST, last element = the message
 * being answered now. Empty messages are skipped (an emoji is not a vote).
 */
export function threadReplyLanguage(texts: string[]): CommentLanguage {
  const clean = (texts ?? []).map((t) => (t ?? "").trim()).filter(Boolean);
  if (clean.length === 0) return "english";
  const labels = clean.map(detectCommentLanguage);
  const latest = labels[labels.length - 1];
  if (latest !== "english") return latest; // rule 1 — an explicit switch wins
  const earlier = labels.slice(0, -1);
  if (earlier.length === 0) return "english";
  const nonEnglish = earlier.filter((l) => l !== "english");
  if (nonEnglish.length * 2 < earlier.length) return "english"; // rule 3
  return nonEnglish[nonEnglish.length - 1]; // rule 2 — the thread's language
}

/**
 * Reasons where a WRONG silence costs a sale and a cheap second opinion is
 * therefore worth one flash call: the message might be a real customer the
 * deterministic rule did not recognise. Spam, emoji and competitor plugs are
 * deliberately NOT borderline — reviewing those is pure noise.
 */
const BORDERLINE_REASONS = new Set<string>([
  "off_topic",
  "bare_greeting",
  "objection_no_product_context",
  "single_word_no_question",
  "too_long",
  "health_message",
  "ai_refused",
  "conversation_follow_up",
]);

export function isBorderlineReason(reason: string): boolean {
  return BORDERLINE_REASONS.has(reason);
}

/**
 * The weekly sample's headline number: how much louder one language is being
 * silenced than another. Returns the ratio of the HIGHEST language silence
 * rate to the LOWEST (>=1), or null when there is not enough volume to call
 * it — a single comment must never look like a 3x alarm.
 */
export function worstLanguageRatio(
  byLanguage: Record<string, { total: number; silenced: number }>,
  minTotal = 5,
): { ratio: number; worst: string; best: string } | null {
  const entries = Object.entries(byLanguage).filter(([, v]) => v.total >= minTotal);
  if (entries.length < 2) return null;
  let worst: [string, number] | null = null;
  let best: [string, number] | null = null;
  for (const [lang, v] of entries) {
    const rate = v.silenced / v.total;
    if (!worst || rate > worst[1]) worst = [lang, rate];
    if (!best || rate < best[1]) best = [lang, rate];
  }
  if (!worst || !best || best[1] <= 0) return null;
  return {
    ratio: Math.round((worst[1] / best[1]) * 100) / 100,
    worst: worst[0],
    best: best[0],
  };
}

/**
 * The owner's alarm threshold: 3x means the gate is eating revenue in one
 * language rather than filtering noise evenly.
 */
export const LANGUAGE_SILENCE_ALARM_RATIO = 3;

/** Deterministic weekly sample: every Nth borderline row, newest first. */
export function weeklySampleSize(silencedThisWeek: number): number {
  if (silencedThisWeek === 0) return 0;
  return Math.min(25, Math.max(5, Math.ceil(silencedThisWeek * 0.1)));
}
