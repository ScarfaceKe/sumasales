/**
 * LEARNED ANSWER POLICY — the owner's master rule for the 100k-user scale.
 *
 * THE PROBLEM: BF Suma's book can ground thousands of conditions, but no
 * static table can hold every wording a customer will type. When a message
 * names a real, solvable situation ("i have nausea", "nina kutapika") and
 * the system has no answer, the OLD behaviour was the off-topic decline —
 * the worst possible outcome on a paid engine.
 *
 * THE MASTER RULE: such a question is FLAGGED and RESEARCHED against the
 * Main Book AUTOMATICALLY — the admin never has to know. The researched
 * answer is stored permanently in ENGLISH. The next time the SAME question
 * arrives — past tense, passive voice, future, Swahili, Sheng — the system
 * recognizes it and serves the researched answer INSTANTLY.
 *
 * HOW RECOGNITION SURVIVES REWORDING: a question's identity is its
 * CONDITION, not its sentence. normalizeQuestionKey() strips tense/time
 * framing ("have been", "lately", "for weeks") so "i have been vomiting
 * lately" and "i have diarrhea" today → "nilitapika jana" tomorrow all
 * resolve to the same key family. extractConditionKeys() attaches every
 * condition id the wording touches (book page, slang page, keyword map), so
 * a stored answer for "vomiting" also serves "anatapika" — and vice versa.
 *
 * This file is PURE (no Convex, no network) so every contract is pinned by
 * unit tests.
 */

import { matchBookConditions, BOOK_SYMPTOM_INDEX } from "./mainBookKnowledge";
import { matchSlangConditions, expandSlangToPlain } from "./slangKenya";
import { MEDICAL_CONDITIONS } from "./medicalKnowledge";

// ─── Question key normalization ──────────────────────────────────────────────

/**
 * Filler that changes tense/time/voice but NOT what the customer is asking
 * about. Stripped before hashing so "i have been vomiting lately",
 * "i vomited yesterday" and "i will vomit" land near the same key.
 */
const TENSE_TIME_FILLER = [
  // English auxiliary/tense/time framing
  "i have been", "she has been", "he has been", "have been", "has been",
  "had been", "will be", "am being", "was being", "keep getting",
  "keeps getting", "kept getting", "used to", "i am", "i'm", "im", "i was",
  "i will", "i would", "i feel", "feeling", "felt", "i keep", "i kept",
  "experiencing", "suffering from", "suffer from", "dealing with",
  // Bare auxiliaries — possession verbs carry no question identity
  // ("i have diarrhea" = "diarrhea", "she has malaria" = "malaria").
  "have", "has", "had", "do", "does", "did", "am", "is", "are", "was",
  "were", "be", "been", "being", "get", "gets", "got",
  "lately", "recently", "these days", "nowadays", "now", "today",
  "yesterday", "last night", "since morning", "for weeks", "for days",
  "for a while", "a lot", "so much", "always", "often", "sometimes",
  "again", "still", "already", "just", "please help", "help me",
  "what should i do", "what can i take", "what do i take",
  // Swahili/Sheng tense/time framing
  "nina", "niko nayo", "nimekuwa na", "nimekuwa nikiona", "nimeona",
  "nimeanza kuona", "tangu jana", "tangu wiki", "kwa muda", "sasa hivi",
  "siku hizi", "kila wakati", "maradhi", "nahisi", "napata", "amenipata",
  "ana", "amekuwa na", "amekuwa akiona", "ameanza", "kwanza",
  // Pronouns/determiners — WHO has the problem is irrelevant to the answer.
  "i", "my", "me", "we", "us", "she", "he", "they", "it", "his", "her",
  "their", "its", "na", "ya", "za", "wa", "ni", "ako", "yangu", "zangu",
  "wake", "wangu",
];

/**
 * Normalize a customer question into its stable key form: lowercase,
 * punctuation collapsed, filler removed, tokens sorted for order
 * independence ("vomiting i have" = "i have vomiting").
 */
export function normalizeQuestionKey(message: string): string {
  let t = (message ?? "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return "";
  // Strip filler tokens (longest first so "nimekuwa nikiona" goes before "na").
  const filler = TENSE_TIME_FILLER
    .map((f) => f.replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  for (const f of filler) {
    const re = new RegExp(`(^|\\s)${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$)`, "g");
    t = t.replace(re, " ");
  }
  const tokens = t.split(" ").map((w) => w.trim()).filter((w) => w.length > 0);
  if (tokens.length === 0) return "";
  // Light stemming so tenses collapse onto one token: vomiting/vomited →
  // vomit, aches → ache. Swahili roots are unaffected (kutapika stays).
  const stemmed = tokens.map((w) => {
    if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
    if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
    if (w.length > 4 && w.endsWith("es")) return w.slice(0, -2);
    if (w.length > 4 && w.endsWith("s")) return w.slice(0, -1);
    return w;
  });
  // Order-independent signature.
  return stemmed.sort().join(" ");
}

/**
 * Every condition id this wording touches — the bridge that lets one
 * researched answer serve every variant of the same situation:
 *   - book pages (formal Swahili or English names/signs),
 *   - slang pages (street wording),
 *   - the keyword map's scientific + layman vocabulary.
 * "i have been vomiting lately" and "nina kutapika" both resolve to
 * intestinal_parasite + vomiting-adjacent ids, so whichever gets researched
 * first answers both.
 */
export function extractConditionKeys(message: string): string[] {
  const expanded = expandSlangToPlain(message);
  const out = new Set<string>();

  for (const m of matchBookConditions(message)) out.add(`book:${m.id}`);
  if (expanded !== message) {
    for (const m of matchBookConditions(expanded)) out.add(`book:${m.id}`);
  }
  for (const s of matchSlangConditions(message)) out.add(`book:${s.bookId}`);

  const lower = `${message} ${expanded}`.toLowerCase();
  for (const [cond, data] of Object.entries(MEDICAL_CONDITIONS)) {
    for (const term of [...data.scientificTerms, ...data.laymanTerms]) {
      if (term.length >= 4 && lower.includes(term.toLowerCase())) {
        out.add(`kw:${cond}`);
        break;
      }
    }
  }
  return [...out].sort();
}

/**
 * True when the message is a REAL health situation the system currently
 * cannot answer — the exact case the master rule covers. Requirements:
 *   - it names a concrete problem (a condition/symptom word anywhere), and
 *   - the deterministic brain finds nothing for it (caller checks that).
 * The vocabulary net: every book sign, condition term, slang condition
 * phrase and keyword-map term counts as "naming a problem".
 */
export function namesKnownHealthProblem(message: string): boolean {
  const text = `${message} ${expandSlangToPlain(message)}`.toLowerCase();
  if (!text.trim()) return false;
  if (extractConditionKeys(message).length > 0) return true;
  // Any book sign or symptom-ish word at all ("i feel dizzy", "mwili unauma").
  for (const row of BOOK_SIGNS_CACHE) {
    if (text.includes(row)) return true;
  }
  // THE NEVER-MISS NET (owner's rule): even a disease missing from every
  // table above — new wording, rare condition, another language — must
  // still qualify for research. A generic illness/symptom signal counts.
  return looksLikeHealthMessage(text);
}

// Signs are static data; build the searchable list once.
const BOOK_SIGNS_CACHE: string[] = BOOK_SYMPTOM_INDEX
  .flatMap((r) => r.signs.map((s) => s.toLowerCase()))
  .filter((s) => s.length >= 4);

// ─── The never-miss net ─────────────────────────────────────────────────────
// The owner's rule: the system must never miss anything to do with a
// DISEASE. No static table can hold every condition in every language, so
// beyond the book/keyword/slang tables above, ANY generic illness or
// symptom signal — English, Swahili, or Sheng — marks a message as health.
// Deliberately generous: a borderline message should be researched (and
// then honestly answered from the book), never dropped.

const HEALTH_SIGNAL_WORDS = [
  // English
  "illness", "disease", "infection", "inflammation", "symptoms", "symptom",
  "chronic", "fever", "feverish", "swollen", "swelling", "bleeding", "blood",
  "cancer", "tumor", "tumour", "migraine", "diabetes", "ulcer", "ulcers",
  "rashes", "itchy", "itching", "sickness", "vomiting", "diarrhea",
  "diarrhoea", "malaria", "typhoid", "pneumonia", "asthma", "hiv", "aids",
  "stroke", "pressure", "weakness", "dizzy", "dizziness", "nausea",
  "headache", "backache", "stomachache", "immune", "immunity", "pain",
  "pains", "sore", "sores", "wound", "wounds", "rash", "cough",
  // Named conditions a customer may know better than any table
  "leukemia", "anemia", "anaemia", "sickle", "fibroid", "fibroids",
  "arthritis", "hernia", "epilepsy", "piles", "hemorrhoid", "haemorrhoid",
  "thyroid", "goiter", "goitre", "cholesterol", "hypertension", "paralysis",
  // Swahili / Sheng
  "mgonjwa", "ugonjwa", "maradhi", "maumivu", "homa", "mafua", "kikohozi",
  "kichocho", "minyoo", "kutapika", "kuharisha", "kuhara", "kichefuchefu",
  "kizunguzungu", "kichangachi", "kichungu", "mwasho", "vimba", "imevimba",
  "amevimba", "upele", "vidonda", "donda", "upungufu", "kupumua", "kizazi",
  "hana afya", "sina afya", "afya mbaya", "anaumia", "unaumia", "nimeumia",
  "ameumia", "kichwa", "tiba", "hututu", "upaaji", "mwili", "damu",
  "nguvu", "upara", "kilwati", "kichiriku",
];

/**
 * Open-ended stems (prefix-safe): catch families of words, incl. unknown
 * ones. NO substring that leaks into everyday English ("achi" used to match
 * "achieve" and flag marketing spam) — Swahili short roots live in the
 * whole-word net below instead.
 */
const HEALTHISH_STEM_RES =
  /(inflam|infect|diseas|cancer|tumou?r|viru|bacteri|feveri|swelli|swollen|bleedi|ache[dy]?\b|itchi|ulcer|wound|leukem|lymphom|fibroid|epilep|arthrit|hepatit|tubercul|herni|hemorrh|haemorrh|thyroid|goitr|cholester|anemi|diabet|hyperten|paraly|paralys|numbn|blister|mgonjw|ugonjw|maradh|vimba|kicho|maumiv|kuhar|kutapik|kupap|upele|vidonda|hututu|upaaji|upara|kizungu)/i;

/** Whole-word illness signals (short words that must not substring-match). */
const HEALTHISH_WORD_RES = new RegExp(
  `\\b(${[
    "sick", "ill", "hurt", "ache", "aches", "rash", "itch", "tb", "hiv",
    "aids", "uma", "damu", "homa", "mwili", "nguvu", "kichwa",
    "sina afya", "hana afya", "piles",
  ].join("|")})\\b`,
  "i",
);

/**
 * HELP-SEEKING ask net: "my uncle has leukemia — what can help" names a
 * condition no table holds AND asks for a remedy. The ask itself is the
 * solvable-question signal the master rule flags: help words in English,
 * Swahili and Sheng count as health-comprehension on every lane.
 */
const HELP_ASK_RES = new RegExp(
  `\\b(${[
    "help", "msaada", "saidia", "nisaidie", "nisaidiwe", "nusaidie",
    "tibu", "tiba", "cure", "cured", "remedy", "treatment", "prescribe",
    "prescription", "dawa", "madawa", "nipatie", "nipe", "niambie",
    "unajua dawa", "kuna dawa", "kuna kitu", "kitu gani", "kuna msaada",
    "what can", "what should", "how can", "how do i",
  ].join("|")})\\b`,
  "i",
);

/**
 * Generous health-signal check shared by the research qualifier AND the
 * relevance gate: a message carrying ANY illness/symptom signal must never
 * be treated as noise. Input may be raw or pre-normalized text.
 */
export function looksLikeHealthMessage(message: string): boolean {
  const text = (message ?? "").toLowerCase().replace(/\s+/g, " ");
  if (!text.trim()) return false;
  return (
    HEALTH_SIGNAL_WORDS.some((w) => text.includes(w)) ||
    HEALTHISH_STEM_RES.test(text) ||
    HEALTHISH_WORD_RES.test(text) ||
    HELP_ASK_RES.test(text)
  );
}

// ─── Research-loop reliability guarantees ────────────────────────────────────

/** Retry cooldown between research attempts on the same row (10 minutes). */
export const RETRY_COOLDOWN_MS = 10 * 60 * 1000;

/** Minimum length of a servable researched answer. */
const MIN_ANSWER_CHARS = 40;

export type SanitizedAnswer =
  | { ok: true; answer: string }
  | { ok: false; reason: string };

/**
 * Guard the RESEARCHED answer before it is stored forever: a learnt answer
 * is served verbatim on every lane from that moment on, so a corrupted,
 * sentinel-leaking or too-short model output must NEVER enter the table.
 * Returns cleaned plain text, or the reason the row must be marked failed
 * (it self-heals — re-enters research — the next time anyone asks).
 */
export function sanitizeResearchedAnswer(raw: string): SanitizedAnswer {
  const text = (raw ?? "")
    .replace(/\*\*/g, "") // markdown bold → plain text
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (text.length < MIN_ANSWER_CHARS) return { ok: false, reason: "too-short" };
  if (/book[\s._-]*has[\s._-]*no[\s._-]*answer/i.test(text)) {
    return { ok: false, reason: "book-has-no-answer" };
  }
  if (/\[NO_REPLY\]/i.test(text)) return { ok: false, reason: "silence-sentinel" };
  if (/\b(as an ai|i'm an ai|im an ai|i am an ai|language model)\b/i.test(text)) {
    return { ok: false, reason: "ai-leak" };
  }
  // A CUT-OFF answer must never be stored or served (the owner's smoking
  // question came back ending mid-sentence: "…According to the official BF
  // Suma"). A servable answer closes its last sentence; anything else is a
  // truncated generation — reject it and let the research loop retry.
  // (Curly closing quotes included — a valid answer ending in …"” must not
  // be misread as truncated.)
  if (!/[.!?…][)"'”\]]*$/.test(text)) return { ok: false, reason: "truncated" };
  return { ok: true, answer: text };
}

/**
 * PRESENTATION RENAME (owner's rule): on the site the knowledge source is
 * called the HEALTH GUIDE — never the Main Book. Rows stored before the
 * rename are served through here, so legacy answers read the same as new
 * ones. Pure and idempotent.
 */
export function presentHealthGuide(text: string): string {
  return (text ?? "")
    .replace(/MAIN BOOK/g, "HEALTH GUIDE")
    .replace(/Main Book/g, "Health Guide")
    .replace(/main book/g, "health guide");
}

/**
 * True when a row may be researched again: never attempted, or its last
 * attempt is older than the cooldown. A failing row therefore retries
 * FOREVER (the loop never gives up) while staggering its attempts and
 * never head-of-line blocking fresh questions behind it.
 */
export function isAttemptStale(
  lastAttemptAt: number | undefined | null,
  now: number,
): boolean {
  if (!lastAttemptAt) return true;
  return now - lastAttemptAt >= RETRY_COOLDOWN_MS;
}

// ─── Serving a learned answer ────────────────────────────────────────────────

export type LearnedAnswerRow = {
  keyText: string;
  keys: string[];
  answer: string;
  status: "researching" | "ready" | "failed";
  usageCount: number;
};

/**
 * Pick the stored answer for a message:
 *   1. exact key match wins,
 *   2. else the READY row sharing the most condition keys (min 1 shared),
 *   3. "researching" rows are surfaced so the caller knows an answer is
 *      already being prepared for this exact question (and can wait or
 *      respond generically without double-researching).
 */
export function pickLearnedAnswer(
  message: string,
  rows: LearnedAnswerRow[],
): { row: LearnedAnswerRow; exact: boolean } | null {
  const key = normalizeQuestionKey(message);
  const msgKeys = new Set(extractConditionKeys(message));
  if (!key && msgKeys.size === 0) return null;

  let best: { row: LearnedAnswerRow; exact: boolean; shared: number } | null = null;
  for (const row of rows) {
    const exact = !!key && row.keyText === key;
    const shared = row.keys.filter((k) => msgKeys.has(k)).length;
    if (!exact && shared === 0) continue;
    if (!best || (exact && !best.exact) || shared > best.shared) {
      best = { row, exact, shared };
    }
  }
  return best ? { row: best.row, exact: best.exact } : null;
}
