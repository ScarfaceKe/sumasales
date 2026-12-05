/**
 * Pure policy for the owner's RELEVANCE RULE — who gets an AI answer, and
 * from where. Dependency-free so unit tests pin every contract (same pattern
 * as knowledgeBookPolicy / securityPolicy).
 *
 * The rule (owner's words):
 *  - Comment/DM (outside the system), unrelated to BF Suma products,
 *    supplements, or documented health problems → NO RESPONSE AT ALL.
 *  - Product Recommendation Engine (paid, inside the system), unrelated
 *    question → polite decline that steers back to BF Suma topics.
 *  - BF Suma product or relevant health question → CHECK THE CATALOG /
 *    HEALTH GUIDE (Main Book) FIRST, then answer from that information.
 *    No guessing.
 *
 * Design: a DETERMINISTIC gate decides relevance without spending AI credits
 * (silence/decline for the clear cases), and the AI prompts carry the same
 * rule as a second layer for borderline messages.
 */

import { MEDICAL_CONDITIONS } from "./medicalKnowledge";
import { BOOK_SYMPTOM_INDEX, BOOK_NATURAL_PHRASES, matchAnyProductSpelling } from "./mainBookKnowledge";
import { looksLikeHealthMessage } from "./learnedAnswerPolicy";
import {
  SLANG_BUY_INTENT,
  SLANG_PRODUCT_INTEREST,
  SLANG_GREETINGS,
  SLANG_CONDITIONS,
  hasSlangBuyIntent,
  hasSlangProductInterest,
  isSlangBareGreeting,
} from "./slangKenya";

/** Sentinel a field lane must treat as "do not send anything". */
export const FIELD_SILENCE_TOKEN = "[NO_REPLY]";

/** Polite in-system decline — paid users always get an answer, never silence. */
export const ENGINE_DECLINE_MESSAGE =
  "I can only help with BF Suma products and the health problems they support 😊 " +
  "Try asking about a health goal (like joint pain, energy, immunity, skin, digestion) " +
  "or about one of our BF Suma supplements — and I'll match you with the right products.\n\n" +
  "(Kiswahili/Sheng sawa kabisa: uliza kuhusu viungo, nguvu, ngozi, tumbo, bei, au " +
  "product yoyote ya BF Suma 😊)";

/** Friendly answer for a bare greeting on the paid engine — never a decline. */
export const ENGINE_GREETING_MESSAGE =
  "Hello! 👋 I'm your BF Suma product assistant. Tell me a health problem or goal — " +
  "like headache, malaria, immunity, joints, energy, skin — or ask about any BF Suma " +
  "product, and I'll match you with the right products.\n\n" +
  "(Kiswahili/Sheng sawa kabisa: kichwa, homa ya mbu, viungo, nguvu, ngozi, bei — niaje, " +
  "sema, uliza tu 😊)";

// ─── Signal lists (checked on normalized text) ──────────────────────────────

/**
 * Pure chat/troll phrases → ALWAYS silence on the field, even on product posts
 * and mid-conversation (owner's literal examples).
 * NOTE: patterns are stored NORMALIZED (apostrophes stripped) because the
 * matcher strips apostrophes from inbound text ("it's" → "its").
 */
const ALWAYS_SILENCE_PATTERNS = [
  "i love you", "i love u", "love you", "love u",
  "i hate you", "i hate u", "hate you", "hate u",
  "you are a bot", "youre a bot", "ur a bot", "ure a bot", "u are a bot",
  "are you a bot", "are you ai", "are you an ai", "are u a bot", "are u ai",
  "is this ai", "is this a bot", "is this a robot", "is this an ai",
  "its ai made", "ai made", "ai generated", "ai generated", "chatgpt",
  "you are ai", "youre ai", "you are an ai", "youre an ai", "robot",
];

/**
 * Objection phrases ("fake", "scam") → silence ONLY when the message shows no
 * product intent (no catalog name, no product words, not on a product post).
 * "Is ArthroXtra fake?" is a product question — objection handling, not a troll.
 */
const OBJECTION_SILENCE_PATTERNS = [
  "its fake", "it is fake", "this is fake", "thats fake", "so fake",
  "fake product", "fake products", "fake ones", "fakes",
  "its a scam", "it is a scam", "this is a scam", "scam alert",
  "just scam", "money scam", "total scam", "big scam", "scammers",
  "scam", "fake",
];

/** Buying / product intent — any hit makes the message relevant. */
const PRODUCT_INTENT_WORDS = [
  "product", "products", "supplement", "supplements", "capsule", "capsules",
  "tablet", "tablets", "sachet", "sachets", "gummies", "tea", "coffee", "soap",
  "roll on", "cream", "baps", "bf suma", "bfsuma",
  "price", "prices", "how much", "cost", "costs", "buy", "purchase", "order",
  "deliver", "delivery", "pay on delivery", "mpesa", "in stock", "available",
  "dosage", "dose", "doses", "how many", "how do i take", "how to take",
  "when to take", "cycles", "cycle", "serving", "servings",
  "benefit", "benefits", "side effect", "side effects", "allergic", "allergy",
  "allergies", "contraindication", "contraindications", "pregnant", "pregnancy",
  "nursing", "breastfeeding", "ingredients", "ingredient", "genuine", "original",
  "recommend", "recommendation", "suggest", "help with", "for what",
  "bei", "bei gani", "ngapi", "unauza", "nataka", "nahitaji", "matumizi",
];

/**
 * Health-problem intent — the manual seeds the gate must never lose. Every
 * other term is DERIVED from MEDICAL_CONDITIONS (all 56 conditions' scientific
 * + layman vocabulary) and the Main Book's English + Swahili index and its
 * natural-phrase layer, so the gate can no longer rot: when a new condition
 * or book page teaches new words, the gate learns them automatically and a
 * real condition can never again be declined while an unknown one is.
 */
const HEALTH_INTENT_WORDS = [
  "pain", "pains", "painful", "ache", "aching", "hurt", "hurting", "sick", "sickness",
  "ill", "illness", "disease", "symptom", "symptoms", "diagnosed",
  "diabetes", "sugar", "blood pressure", "bp", "hypertension", "cholesterol",
  "arthritis", "joint", "joints", "knee", "knees", "back pain", "neck", "sciatica",
  "headache", "migraine", "ulcer", "ulcers", "stomach", "tumbo", "gastritis",
  "digestion", "digestive", "constipation", "bloating", "gut", "h-pylori", "h pylori",
  "immune", "immunity", "kinga", "flu", "cold", "cough", "covid", "hiv", "aids",
  "cd4", "cancer", "tumor", "fibroid", "fibroids", "infection", "infections",
  "uti", "std", "sti", "candida", "yeast",
  "skin", "acne", "pimple", "pimples", "eczema", "rash", "wrinkles", "hair", "nails",
  "weight", "obese", "obesity", "slim", "belly", "lose weight", "fat",
  "energy", "tired", "fatigue", "weak", "weakness", "stamina",
  "stress", "anxiety", "sleep", "insomnia", "depression", "mood",
  "memory", "forgetful", "focus", "brain", "dementia", "fog",
  "fertility", "libido", "menopause", "period", "periods", "menstrual", "cramps",
  "prostate", "urine", "urination", "man power", "erectile",
  "eyes", "eye", "vision", "cataract", "teeth", "bone", "bones", "osteoporosis",
  "wound", "wounds", "wound healing", "swelling", "anemia", "dawa", "maumivu",
  "uchungu", "homa", "kichwa", "shida", "mgonjwa", "maradhi",
  "malaria", "asthma", "typhoid", "pneumonia", "tb", "gout", "pumu",
  "vvu", "ukimwi", "kisukari", "mafua", "kikohozi", "kuharisha",
  // Everyday symptom words customers actually type (owner's rule: a real
  // situation is never declined because the textbook word differs).
  "dizzy", "dizziness", "dizzy spells", "lightheaded", "faint", "fainted",
  "nausea", "nauseous", "vomit", "vomiting", "kutapika", "kichefuchefu",
  "diarrhea", "diarrhoea",
];

/**
 * Slang/Sheng vocabulary (owner's rule): the same words Kenyan customers
 * actually type. Slang condition phrases feed the gate's health derivation,
 * slang buy-intent feeds the product-intent net, and street greetings feed
 * the greeting matcher — one slang source for every lane.
 *
 * These MUST sit above buildDerivedHealthRes(): that builder runs at module
 * load and reads SLANG_CONDITION_PHRASES, so declaring it below used to hit
 * the temporal dead zone — a ReferenceError the builder's try/catch silently
 * swallowed, silently dropping every slang phrase from the gate.
 */
const SLANG_CONDITION_PHRASES: string[] = SLANG_CONDITIONS.flatMap((g) => g.phrases);
const SLANG_INTENT_RES = compileWordPatterns([
  ...SLANG_BUY_INTENT,
  ...SLANG_PRODUCT_INTEREST,
]);
const SLANG_GREETING_RE = buildSlangGreetingRe();

/**
 * Condition vocabulary assembled once at load: every MEDICAL_CONDITIONS term
 * (whole phrases only — a single word inside a phrase can mis-flag), every
 * book condition name in both languages, and every natural phrase the book
 * layer teaches. This is what makes "I have malaria", "I have asthma",
 * "I have headaches", "I have HIV and AIDS" pass the gate — they name their
 * condition exactly, so they pass even without the manual seeds above.
 */
const DERIVED_HEALTH_RES: RegExp[] = buildDerivedHealthRes();

function buildDerivedHealthRes(): RegExp[] {
  const phrases: string[] = [];
  const pushWord = (t: string) => {
    const term = t.toLowerCase().trim();
    if (term.length >= 4 && term.includes(" ")) phrases.push(term);
  };
  const pushSingle = (t: string) => {
    const term = t.toLowerCase().trim();
    if (term.length >= 4) phrases.push(term);
  };
  try {
    for (const condition of Object.values(MEDICAL_CONDITIONS)) {
      for (const t of condition.scientificTerms) pushWord(t);
      for (const t of condition.laymanTerms) pushWord(t);
    }
    for (const row of BOOK_SYMPTOM_INDEX) {
      pushSingle(row.en);
      pushSingle(row.sw);
      for (const sign of row.signs) pushWord(sign);
    }
    for (const group of BOOK_NATURAL_PHRASES) {
      for (const phrase of group.phrases) pushSingle(phrase);
    }
    // Slang/Sheng condition vocabulary — the same rule, the customer's
    // street language. A real condition typed in slang can never again be
    // declined while its formal spelling passes.
    for (const phrase of SLANG_CONDITION_PHRASES) pushSingle(phrase);
  } catch {
    // Derivation failed → the manual list above still carries the gate.
  }
  return compileWordPatterns(phrases);
}

function buildSlangGreetingRe(): RegExp {
  const alts = SLANG_GREETINGS.map((g) =>
    g.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+"),
  ).join("|");
  return new RegExp(`^\\s*(?:${alts})\\s*[!.…?]*\\s*$`, "i");
}

const ALWAYS_SILENCE_RES = compileWordPatterns(ALWAYS_SILENCE_PATTERNS);
const OBJECTION_SILENCE_RES = compileWordPatterns(OBJECTION_SILENCE_PATTERNS);
const PRODUCT_INTENT_RES = compileWordPatterns(PRODUCT_INTENT_WORDS);
const HEALTH_INTENT_RES = compileWordPatterns(HEALTH_INTENT_WORDS);

/** Bare greeting (one word + optional punctuation) — documented for tests/UI. */
export function isBareGreeting(text: string): boolean {
  const norm = normalizeForMatch(text);
  return GREETING_ONLY_RE.test(norm);
}

const GREETING_ONLY_RE =
  /^(hi+|hey+|hello+|yo+|sup|jambo|shikamoo|habari|mambo|sasa|poa|niaje|vipi|sema|fiti|freshi|greetings|salama|good\s*(morning|afternoon|evening|day))\b[\s!.…]*(there|dear|friend|sis|bro|guys|team|admin|everyone|wasee|yall|all|vipi|poa|sasa|yako|yenu|mko|kaka)?[\s!.…]*$/;

/** Escape regex specials inside each pattern, keep \b word boundaries. */
function compileWordPatterns(words: string[]): RegExp[] {
  return words.map((w) => {
    const escaped = w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    return new RegExp(`\\b${escaped}\\b`, "i");
  });
}

/**
 * Lowercase + collapse all non-alphanumerics EXCEPT apostrophes, which are
 * stripped without adding a space ("it's" → "its", "don't" → "dont"). This
 * keeps contractions matchable — collapsing them to "it s" previously broke
 * every pattern containing a contraction.
 */
function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[''`‛′]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * A shared phone number, product post context or follow-up short reply
 * decides differently, so detect contact info as its own signal: anyone who
 * posts a phone number is a lead, never a troll.
 */
export function containsPhoneNumber(text: string): boolean {
  const digitsOnly = normalizeForMatch(text).replace(/\s/g, "");
  return /(?:\+?254|0)?[17]\d{8}/.test(digitsOnly);
}

export type InboundClass = "relevant" | "irrelevant" | "greeting";

export type InboundOptions = {
  /** Product names from the live catalog — a mention makes the message relevant. */
  catalogProductNames?: string[];
  /** True when the message arrived on/under a specific product post or thread. */
  hasProductContext?: boolean;
  /**
   * True when this is a continuing conversation (the customer already messaged
   * before). Short follow-ups ("ok", "sawa", "yes", "and?") then count as
   * relevant instead of silence — the conversation is already a BF Suma one.
   */
  hasAnyPriorCustomerMessage?: boolean;
  /**
   * PHRASES HARVESTED FROM CAPTURED COMMENTS (P2-1) — approved candidates
   * from the weekly slang harvest, fed into the gate so a Sheng phrase no
   * static list has ever seen still counts as intent instead of silence.
   * Empty/absent behaves exactly as before.
   */
  extraSlangPhrases?: readonly string[];
};

/**
 * Why the gate reached the verdict it did — the SILENCE LEDGER's reason
 * codes (P1-8). Every string below is a stable code stored on the audit row,
 * never a human sentence, so the weekly sample can group by them.
 */
export type InboundReason =
  | "empty"
  | "catalog_mention"
  | "phone_number"
  | "always_silence_phrase"
  | "conversation_follow_up"
  | "product_or_health_intent"
  | "objection_no_product_context"
  | "objection_product_context"
  | "bare_greeting"
  | "health_message"
  | "off_topic";

export type InboundDetailed = { verdict: InboundClass; reason: InboundReason };

/**
 * Classify an inbound field message (comment/DM) or an engine question.
 * Deterministic and strict: anything not clearly about BF Suma products,
 * supplements, or the health problems they address is "irrelevant".
 * "greeting" — a bare hello: relevant on the engine (friendly welcome),
 * silence on the field (step 3 of the owner's rule).
 */
export function classifyInboundMessage(
  text: string,
  opts: InboundOptions = {},
): InboundClass {
  return classifyInboundDetailed(text, opts).verdict;
}

/**
 * Same classifier, with the reason code the silence ledger logs (P1-8).
 * The verdict is unchanged — `classifyInboundMessage` is a thin wrapper over
 * this so the two can never disagree.
 */
export function classifyInboundDetailed(
  text: string,
  opts: InboundOptions = {},
): InboundDetailed {
  const raw = (text ?? "").trim();
  if (raw.length === 0) return { verdict: "irrelevant", reason: "empty" };
  const norm = normalizeForMatch(raw);

  // 1) Catalog product mention → always relevant (even "is X fake?").
  //    Space-insensitive: customers type "youth ever" for the catalog's
  //    "YouthEver" — a spaced-out product name must still count as a mention
  //    instead of falling through to the off-topic decline.
  const names = (opts.catalogProductNames ?? [])
    .map(normalizeForMatch)
    .filter((n) => n.length >= 3);
  if (names.some((n) => norm.includes(n))) {
    return { verdict: "relevant", reason: "catalog_mention" };
  }
  const tight = (s: string) => s.replace(/\s+/g, "");
  const normTight = tight(norm);
  if (
    names.some((n) => {
      const t = tight(n);
      return t.length >= 4 && normTight.includes(t);
    })
  ) {
    return { verdict: "relevant", reason: "catalog_mention" };
  }
  // 1b) The BOOK'S OWN spelling of any product ("cool roll", "ez xlim",
  //     "gym effect", "detoxilive") is a product mention even when the live
  //     catalogue row spells it differently or does not exist yet — every
  //     lane's engine resolves these spellings, so a decline here would
  //     strand the customer before the engine ever runs (the "youth ever"
  //     bug, now for ALL products, not just one).
  if (matchAnyProductSpelling(raw).length > 0) {
    return { verdict: "relevant", reason: "catalog_mention" };
  }

  // 2) A shared phone number is a hot lead, never a troll → relevant.
  if (containsPhoneNumber(raw)) return { verdict: "relevant", reason: "phone_number" };

  // 3) Owner's literal examples ("I love you", "It's AI made", …) → silence,
  //    no matter what — even mid-conversation.
  if (ALWAYS_SILENCE_RES.some((re) => re.test(norm))) {
    return { verdict: "irrelevant", reason: "always_silence_phrase" };
  }

  // 4) Mid-conversation short follow-ups stay relevant (the conversation is
  //    already a BF Suma one). Long unrelated messages are still silenced.
  if (opts.hasAnyPriorCustomerMessage && raw.length <= 40) {
    return { verdict: "relevant", reason: "conversation_follow_up" };
  }

  // 5) Product / health intent → relevant. Slang/Sheng counts exactly like
  //    its formal equivalent ("nioneeshe bei" = price ask, "hii inafanyaje
  //    kazi" = results question, "nina minyoo" = a condition in street
  //    language).
  const productWord =
    PRODUCT_INTENT_RES.some((re) => re.test(norm)) ||
    hasSlangBuyIntent(raw, opts.extraSlangPhrases) ||
    hasSlangProductInterest(raw, opts.extraSlangPhrases);
  const extraSlang = (opts.extraSlangPhrases ?? [])
    .map((p) => normalizeForMatch(p))
    .filter((p) => p.length >= 3);
  const healthWord =
    HEALTH_INTENT_RES.some((re) => re.test(norm)) ||
    DERIVED_HEALTH_RES.some((re) => re.test(norm)) ||
    SLANG_INTENT_RES.some((re) => re.test(norm)) ||
    // Harvested candidate the owner approved → never silence it.
    extraSlang.some((p) => norm.includes(p));
  if (productWord || healthWord) {
    return { verdict: "relevant", reason: "product_or_health_intent" };
  }

  // 6) Objections with no product context → silence. On a product post (or
  //    with product words present) they are sales objections → relevant.
  const objection = OBJECTION_SILENCE_RES.some((re) => re.test(norm));
  if (objection && !opts.hasProductContext) {
    return { verdict: "irrelevant", reason: "objection_no_product_context" };
  }
  if (objection) return { verdict: "relevant", reason: "objection_product_context" };

  // 6b) THE NEVER-MISS OVERRIDE (owner's rule): a message about a real
  //    health situation can never be silenced on a field lane or met with
  //    the engine decline — not by the objection net ("scam" in a health
  //    story), the greeting net, or the catch-all silence. The slang and
  //    book vocabularies above catch most of it; this generic illness net
  //    catches whatever no table holds (a new wording, another language).
  //    The learned-answers loop then researches it from the Main Book.
  //    Sits AFTER the greeting branch: a bare street greeting must still get
  //    the friendly greeting verdict, not "relevant", so greeting-shaped
  //    messages keep their dedicated handling on every lane.
  if (isBareGreeting(raw) || isSlangBareGreeting(raw) || SLANG_GREETING_RE.test(norm)) {
    return { verdict: "greeting", reason: "bare_greeting" };
  }

  if (looksLikeHealthMessage(raw)) return { verdict: "relevant", reason: "health_message" };

  // 8) Bare greetings and everything else unrecognizable → silence (field) /
  //    polite decline (engine). Strict default per the owner's rule.
  return { verdict: "irrelevant", reason: "off_topic" };
}

/**
 * The reason the field lane stayed quiet, or null when the message was
 * answered. `greeting` counts as silence on the field (owner's rule) but is
 * answered on the paid engine — the caller says which lane it is on.
 */
export function inboundSilenceReason(
  text: string,
  opts: InboundOptions & { lane?: "field" | "engine" } = {},
): InboundReason | null {
  const { verdict, reason } = classifyInboundDetailed(text, opts);
  if (verdict === "relevant") return null;
  if (verdict === "greeting" && opts.lane === "engine") return null;
  return reason;
}

// ─── Prompt layers (second line of defense) ─────────────────────────────────

/**
 * Second-layer prompt contract for FIELD reply generation (comments/DMs):
 * even after the deterministic gate, the model must refuse borderline
 * off-topic messages with the silence token instead of chatting.
 * `bookBlock` is appended when the caller has one; when null we say nothing
 * about the book here — the grounding layer owns that status line.
 */
export function buildFieldRelevanceRules(bookBlock: string | null): string {
  const book = bookBlock ? `\n\n${bookBlock}` : "";
  return `TOPIC RELEVANCE RULE (HIGHEST PRIORITY):
- ONLY reply when the customer's latest message is about BF Suma products, supplements, or a health problem our products are documented to help with.
- If it is small talk, flattery, flirting, insults, spam, "I love you", "you're a bot/AI", "it's fake/scam" (with no product question), politics, news, or ANYTHING unrelated to BF Suma: reply with exactly ${FIELD_SILENCE_TOKEN} and nothing else — the system sends NOTHING for unrelated messages.
- When you return ${FIELD_SILENCE_TOKEN}, still return the same JSON, with the customer's interestScore unchanged.
- If the message IS relevant: at least 80% of the answer MUST come from the HEALTH GUIDE / product context you were given. Quote its dosage, how/when to take, benefits and allergy warnings exactly. The catalog WINS over anything you already know. If the information is not there, say you will confirm with the team — never invent product facts, prices, dosages or medical claims.${book}`;
}

/**
 * Second-layer contract for IN-SYSTEM engines (product recommender, DM auto
 * brains): the paid user always gets an answer — off-topic gets the polite
 * decline VERBATIM, relevant questions get the Main Book.
 */
export function buildEngineRelevanceRules(): string {
  return `TOPIC RELEVANCE RULE (HIGHEST PRIORITY):
- Answer ONLY questions about BF Suma products, supplements, or health problems our products are documented to help with.
- If the request is unrelated to BF Suma (politics, sports, coding, relationships, general chat, small talk), reply with EXACTLY this sentence and nothing else:
"${ENGINE_DECLINE_MESSAGE}"
- Never answer unrelated questions even if you know the answer.
- When the question IS relevant, at least 80% of the answer MUST come from the HEALTH GUIDE / product catalog you were given. Quote dosage, how/when to take, benefits and allergy warnings exactly. The catalog WINS over anything you already know. If the information is not there, say you will confirm with the team — never invent product facts. Call the knowledge source the "Health Guide" in the answer — never "Main Book".`;
}
