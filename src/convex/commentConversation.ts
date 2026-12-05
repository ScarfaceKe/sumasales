import { brandFooter, brandMorningHeader, firstName } from "./brand";
import { formatKshPrice } from "./followUpCopy";
import { CURE_CLAIM_RULE, PRICE_HONESTY_RULE } from "./complianceKe";
import { withConsentNotice } from "./consentPolicy";

// ─── CASE A HANDOFF (P1-12) — the distributor closes in ONE message ─────────

/**
 * The figure that was actually agreed. The CUSTOMER's own number always wins
 * — that is what they said they would pay — and the catalogue price is only
 * the fallback when nobody has named a figure yet. `null` means nothing was
 * agreed, and the digest says so instead of inventing a price.
 */
export function extractAgreedPrice(
  messages: Array<{ role: string; message: string }> | undefined,
  productPrice?: string | null,
): string | null {
  const customers = (messages ?? []).filter((m) => m.role === "customer").reverse();
  for (const m of customers) {
    const t = (m.message ?? "").replace(/\s+/g, " ").trim();
    if (!/\d/.test(t)) continue;
    // A message carrying a whole Kenyan number is a CONTACT message, not a
    // price — never report someone's phone as the figure they agreed to.
    if (/(?:\+?254|0)[71]\d{8}/.test(t.replace(/[()\s-]/g, ""))) continue;
    // Comma-grouped figure first ("2,700"), then a plain 3-7 digit one
    // ("2700"). Both are bounded so they can never slice a longer number.
    const grouped = t.match(/(?<![\d,])\d{1,3}(?:,\d{3})+(?![\d,])/);
    const plain = t.match(/(?<![\d])\d{3,7}(?!\d)/);
    const hit = grouped ?? plain;
    if (!hit) continue;
    const value = Number(hit[0].replace(/,/g, ""));
    if (!Number.isFinite(value) || value < 100) continue; // sub-100 is never a price
    return formatKshPrice(String(value));
  }
  return formatKshPrice(productPrice);
}

/**
 * The last few turns of the conversation, marked by who spoke. This is what
 * lets the distributor open WhatsApp and answer from the middle of the chat
 * instead of re-asking everything the AI already collected.
 */
export function caseAThreadTail(
  messages: Array<{ role: string; message: string }> | undefined,
  limit = 6,
): string {
  const all = messages ?? [];
  return all
    .slice(-limit)
    .map((m) => `${m.role === "customer" ? "THEM" : "YOU"}: ${(m.message ?? "").replace(/\s+/g, " ").trim().slice(0, 160)}`)
    .join("\n");
}

/**
 * COMMENT CONVERSATION ENGINE — the AI salesperson's conduct rules in the
 * comment section (owner's mandate, all three platforms).
 *
 * A human seller online does NOT reply to everybody. They are serious only
 * with people who want to buy or seem interested. This module encodes that:
 *
 *   CASE A — HOT BUYER: went straight to the point (price, "how do I get it").
 *     Answer immediately and concisely. No lectures, no extra questions beyond
 *     the required location ask. Move them to WhatsApp/DM fast.
 *
 *   CASE B — GENUINELY CURIOUS: asked how it works / benefits / side effects.
 *     Worth a real conversation. Sweet-talk gently, one stage at a time,
 *     answer everything they ask — from the catalog only.
 *
 *   CASE C — VAGUE/EMOTIONAL REACTOR: "hii ni poa", "wow", short reactions.
 *     One friendly line max. Only push further if they engage again.
 *
 *   CASE D — IGNORE LIST: nonsense, insults, spam, competitor mentions,
 *     "this is AI" accusations, tagging friends with no question. NEVER
 *     replied to. Never counted. Silence is the human behaviour here.
 *
 * REPLY BUDGET: at most MAX_COMMENT_REPLIES (5) public AI replies per
 * commenter per post conversation. If they still reply after the 5th, reply
 * number HANDOFF_REPLY_NUMBER (6) invites them to continue in DM — and an
 * immediate DM with the plan-tier links goes out. A phone in the thread flips
 * them to converted (Case A → the distributor closes personally).
 *
 * LOCATION RULE: from public reply 3 onward, every reply weaves in a natural
 * request for their location — WHILE still answering their actual question
 * first. Never ignore their question to ask ours.
 *
 * PHONE PRIVACY RULE (MANDATORY): the AI NEVER asks for a phone number in
 * the public comments. Numbers are collected in DM only ("for safety, send
 * it in the DM, not publicly"). If the commenter has no WhatsApp, offer a
 * phone call instead — never push them to install anything.
 *
 * CATALOG RULE (MANDATORY): every product fact the AI states comes from the
 * distributor's uploaded catalog (the products table / AI sync). If it is
 * not in the catalog, the AI says it will check — it never invents specs,
 * prices, or medical claims.
 */

/** Maximum public AI replies on one comment conversation. */
export const MAX_COMMENT_REPLIES = 5;
/** The reply number that invites the commenter into DM. */
export const HANDOFF_REPLY_NUMBER = MAX_COMMENT_REPLIES + 1; // 6
/** From this public reply onward, ask for location alongside the answer. */
export const LOCATION_ASK_FROM_REPLY = 3;

export type CommentCase = "a_hot_buyer" | "b_genuinely_curious" | "c_vague" | "d_ignore";

/**
 * Reason codes for the Case-D silence (P1-8). Declared here (not in
 * silencePolicy) so this module keeps owning its own detector; silencePolicy
 * imports the type only, which keeps the import graph acyclic.
 */
export type CaseDReason =
  | "empty"
  | "too_long"
  | "emoji_only"
  | "mention_only"
  | "single_word_no_question"
  | "insult"
  | "ai_accusation"
  | "competitor_mention"
  | "link_spam"
  | "troll_doubt";

// ─── CASE D: the ignore list ─────────────────────────────────────────────────

const INSULTS = [
  "ng'ombe", "ngombe", "kichwa mbaya", "umbwa", "kaffir", "stupid", "idiot",
  "fool", "nonsense", "foolish", "madman", "scammer", "thief", "mwizi",
  "wizi", "fake products", "fake product", "bufake", "hii ni ufala",
  "ufala", "upuzi", "wachana na hii", "stop spamming", "spam", "trash",
  "garbage", "useless", "hate this", "kill yourself", "kafa",
];

const AI_ACCUSATIONS = [
  "this is ai", "hii ni ai", "you're a bot", "you are a bot", "ni bot",
  "robot", "ai generated", "chatgpt", "gpt", "automated reply",
  "auto reply", "copy paste", "copied", "broadcast", "spam bot",
];

const COMPETITOR_PATTERNS = [
  "forever living", "flp", "aurum", "eternl", "swissgarde", "gnld", "neolife",
  "herbalife", "minerals for life", "m4l", "aim global", "longrich",
  "greenworld", "tiens", "organo", "modere", "isagenix", "usana",
  "where did you buy", "wapi ya kununua ya kwenu",
];

/** Pure noise: emojis only, or a single word with no question. */
const NOISE_EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{P}|\p{Zs}|\u200d|\uFE0F)+$/u;

/**
 * CASE D detector — should the AI stay SILENT on this comment?
 * SILENCE is a feature: a real seller ignores trolls, spam and nonsense.
 * False positives are worse than false negatives, so each rule is explicit.
 *
 * P1-8: the reason code is kept (not thrown away) so every silence can be
 * written to the audit ledger and reviewed. `isIgnorableComment` is now a
 * thin wrapper — the two can never disagree.
 */
export function isIgnorableComment(text: string): boolean {
  return ignorableReason(text) !== null;
}

/** The reason this comment gets total silence, or null when it is answerable. */
export function ignorableReason(text: string): CaseDReason | null {
  const t = text.toLowerCase().trim();
  if (!t) return "empty";
  if (t.length > 400) return "too_long"; // pasted essays/link dumps — not a comment
  if (NOISE_EMOJI_ONLY.test(t)) return "emoji_only";
  // Emojis are stripped for the word checks below.
  const words = t.replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter(Boolean);
  // "@someone" tag with no words, or ≤1 word and no question mark — "🔥", "wow", "sawa"
  const mentionsOnly = /^(@\w+[\s,!.]*)+$/u.test(t);
  if (mentionsOnly) return "mention_only";
  if (words.length <= 1 && !t.includes("?") && !hasBuyingWords(t)) return "single_word_no_question";

  for (const insult of INSULTS) if (t.includes(insult)) return "insult";
  for (const acc of AI_ACCUSATIONS) if (t.includes(acc)) return "ai_accusation";
  for (const comp of COMPETITOR_PATTERNS) if (t.includes(comp)) return "competitor_mention";
  // URLs in comments (advertising their own thing)
  if (/https?:\/\/|www\.|\bwa\.me\/|bit\.ly\//i.test(t)) return "link_spam";
  // Common troll/doubt phrasings that never lead anywhere
  if (/\b(hii ni uongo|ni uongo|scamming people|ponzi|pyramid)\b/.test(t)) return "troll_doubt";
  return null;
}

function hasBuyingWords(t: string): boolean {
  return /\b(price|bei|how much|ngapi|nataka|nahitaji|buy|order|nunua|get it|pata)\b/.test(t);
}

// ─── Case classification ─────────────────────────────────────────────────────

const HOT_BUYER = [
  // English
  "how much", "price", "price?", "cost", "how do i get", "how can i get",
  "where do i buy", "where can i buy", "i want to buy", "i'll buy", "ill buy",
  "take it", "order", "delivery", "deliver", "in stock", "available",
  // Swahili / Sheng
  "ni ngapi", "bei gani", "bei", "ngapi", "pesa ngapi", "nitaipataje",
  "nitaipata aje", "nitaipata", "nawezaje kupata", "ninawezaje", "inapatikana",
  "ipo?", "ipo", "nataka", "nahitaji", "nitunulie", "nitumie", "niletee",
  "doza ngapi", "dozi", "nitanunua", "tuma", "nipe price", "send price",
];

const GENUINE_CURIOUS = [
  "inafanyaje kazi", "inafanya kazi", "how does it work", "does it work",
  "kazi kweli", "benefits", "fanya nini", "inasaidia", "saidia nini",
  "side effects", "side effect", "madhara", "safe", "uso", "dosage",
  "how to use", "matumizi", "nashawai", "nishawai", "used it", "umeitumia",
  "results", "matokeo", "how long", "muda gani", "genuine", "original",
];

/**
 * Classify a non-ignored comment into its conversation case. The AI's own
 * judgement stays the ceiling; this deterministic floor guarantees a hot
 * buyer is never treated like a vague reactor.
 */
export function classifyCommentCase(text: string): CommentCase {
  const t = text.toLowerCase();
  const has = (...pats: string[]) => pats.some((p) => t.includes(p));
  if (extractKenyanPhoneLoose(t)) return "a_hot_buyer"; // phone in comments = ready
  if (has(...HOT_BUYER)) return "a_hot_buyer";
  if (has(...GENUINE_CURIOUS)) return "b_genuinely_curious";
  return "c_vague";
}

/** Loose phone capture shared by the case logic (Kenyan numbers). */
export function extractKenyanPhoneLoose(text: string): string | null {
  // (?!)\d) instead of \b: digits followed by text ("0712345678niko") still
  // match — a customer who types their number mid-sentence must not be lost.
  const match = text.replace(/[()\s-]/g, "").match(/(\+?254|0)(7|1)\d{8}(?!\d)/);
  return match ? match[0] : null;
}

/**
 * Kenyan location extractor — mirrors the pattern the IG webhook lane uses.
 * Captured whenever a commenter/DM sender mentions their area, so the
 * WhatsApp lead digest always has 📍 where available.
 */
const KENYAN_PLACES = [
  "nairobi", "mombasa", "kisumu", "nakuru", "eldoret", "thika", "malindi",
  "kakamega", "meru", "nyeri", "kitengela", "ngong", "ruaka", "kikuyu",
  "kiambu", "machakos", "embu", "kericho", "bungoma", "kilifi", "garissa",
  "kibera", "umoja", "embakasi", "kasarani", "roysambu", "zimmerman",
  "south b", "south c", "langata", "lavington", "karen", "kilimani",
  "westlands", "runda", "syokimau", "ngara", "pangani", "donholm",
  "buru buru", "mathare", "kawangware", "vihiga", "siaya", "homabay",
  "homa bay", "migori", "kisii", "nyamira", "trans nzoia", "uasin gishu",
  "nandi", "bomet", "narok", "kajiado", "makueni", "kitui", "mwingi",
  "marsabit", "isiolo", "moyale", "lodwar", "turkana", "west pokot",
  "samburu", "chuano", "mtito andei", "voi", "taita", "kwale", "lamu",
  "manda", "watamu", "diani", "ukunda", "mavoko", "athiriver", "mlolongo",
];

export function extractKenyanLocation(text: string): string | null {
  const t = text.toLowerCase();
  for (const place of KENYAN_PLACES) {
    if (new RegExp(`\\b${place.replace(/ /g, "\\s")}\\b`).test(t)) return place.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return null;
}

// ─── Copy builders ───────────────────────────────────────────────────────────

/**
 * Prompt instruction for the location ask (owner's ASK-ONCE rule):
 *  - Before reply 3: nothing.
 *  - Reply 3 onward, first time: weave in ONE natural location ask.
 *  - After the ask already happened (locationAskedAt stamped): NEVER ask
 *    again. If they shared it, use it; if not, drop it — a real seller asks
 *    once and remembers, they never nag.
 */
export function locationAskInstruction(
  replyNumber: number,
  alreadyAsked = false,
): string {
  if (alreadyAsked) {
    return `
LOCATION RULE (STRICT — ASK-ONCE): this person was ALREADY asked for their
location/area in an earlier reply. NEVER ask again. If they already shared it,
use it naturally; if they did not, continue without it — the delivery details
come later, in the DM.`;
  }
  if (replyNumber < LOCATION_ASK_FROM_REPLY) return "";
  return `
LOCATION RULE (this is reply ${replyNumber}): your reply MUST still answer their
latest question FIRST, in the same breath, and then weave in ONE natural ask for
their location/area (e.g. "ukiwa wapi?" / "which area are you in?"). Never make
them feel their question was ignored to ask ours — answer, then ask. This is
the ONLY time you ask — never repeat it.`;
}

/** Deterministic handoff reply (#6): the conversation moves to DM. */
export function buildHandoffReply(first: string, product: string): string {
  const name = first ? `${first}, ` : "";
  return (
    `${name}nimefurahi kuzungumza na wewe 🙏 hii conversation imekuwa ndefu hapa comments — ` +
    `tumalize kwa DM ili nikueleshee vizuri zaidi kuhusu ${product} na nipangie delivery yako. ` +
    `Nimekutumia message, angalia DM yako 😊`
  );
}

/** Immediate DM after they agree to move (or after the handoff). */
export function buildDmHandoffMessage(opts: {
  first: string;
  product: string;
  waLink: string;
  storeUrl: string | null;
  // ASK-ONCE rule: when the number was already asked (or shared), the
  // handoff DM must NOT ask for it again.
  alreadyAskedPhone?: boolean;
}): string {
  const { first, product, waLink, storeUrl } = opts;
  const name = first ? `${first}, ` : "";
  // A DEAD CTA IS WORSE THAN NONE: "https://wa.me/" with no number opens a
  // broken chat. With no usable number the same message asks them to reply
  // here so the distributor can call them instead.
  let msg =
    `${name}asante for the chat 🙌 Here's everything about ${product} — ` +
    `I can arrange delivery for you (pay on delivery, countrywide).\n\n` +
    (waLink
      ? `💬 WhatsApp me here: ${waLink}`
      : `💬 Reply here with your number and I'll call you — no WhatsApp needed.`);
  if (storeUrl) msg += `\n🛒 Or order online: ${storeUrl}`;
  if (!opts.alreadyAskedPhone) {
    // CONSENT AT COLLECTION (P2-4): the ask for the number carries the DPA
    // notice — purpose, 12 months, "DELETE" withdraws it — in the same
    // message, so a number we collect is a number we can prove notice for.
    // The length cap trims the DESCRIPTION, never the notice.
    const ask = `\n\n${withConsentNotice("Au niombe number yako nikupigie simu nikupeleke kila kitu? 😊")}`;
    return msg.slice(0, Math.max(0, 640 - ask.length)) + ask;
  }
  return msg.slice(0, 640);
}

/** Public reply when the commenter says they have no WhatsApp. */
export function buildNoWhatsAppReply(first: string): string {
  const name = first ? `${first}, ` : "";
  return (
    `${name}sawa, hakuna shida — huna lazima uwe na WhatsApp 😊 ` +
    `Niombe tu number yako kwa DM (for safety, usiweke publicly hapa) ` +
    `na nitakupigia simu nikueleshee kila kitu 🙏`
  );
}

/** DM follow-through when they say "no whatsapp" in the DM conversation. */
export function buildNoWhatsAppDmReply(first: string): string {
  const name = first ? `${first}, ` : "";
  return withConsentNotice(
    `${name}no problem at all 😊 share your number here (DM ni private) ` +
    `and I'll call you to explain everything and arrange delivery 🙏`,
  );
}

// ─── Shared AI conduct rules (injected into every reply prompt) ─────────────

export const COMMENT_CONDUCT_RULES = `
COMMENT SECTION CONDUCT (STRICT — like a real human seller online):
- You are serious ONLY with people who want to buy or seem genuinely interested.
  Everyone else gets a friendly one-liner at most. Trolls, spam, nonsense and
  competitor talk: total silence (the system filters those before you).
- ANSWER WHAT THEY ASKED. A price question gets a price answer. A how-it-works
  question gets a short how-it-works. Never lecture, never switch topics.
- ONE question per reply, maximum. Sweet-talk one stage at a time.
- THEIR LENGTH, MIRRORED (owner's rule — MANDATORY): a short comment gets
  a short reply; a long comment (a real story, several questions) gets a
  long, substantive reply answering EVERYTHING they asked. Never dismiss a
  five-line message with two words, and never lecture a short "nice".
- If the info is NOT in the product catalog given to you, say you'll confirm
  ("ngoja nikucheki") — NEVER invent prices, specs, dosages or medical claims.
- ${CURE_CLAIM_RULE}
- ${PRICE_HONESTY_RULE}
- PHONE PRIVACY RULE: NEVER ask for a phone number in the public comments.
  If they want to be called, tell them to send the number in the DM "for
  safety, not publicly here". Numbers are collected in DM only.
- If they say they don't have WhatsApp: never push them to download it. Offer
  a phone call instead — ask them to DM their number so you can call them.
- MATCH THEIR ENERGY (owner's rule): mirror the commenter's tone, length and
  pace. A short casual comment gets a short casual answer — never an essay.
  An excited comment gets real warmth. A skeptical comment gets patience,
  honesty and zero defensiveness (doubt is a QUESTION, not an attack).
  A formal question gets a calm, composed answer. Read the person, then
  sound like them.
- MAKE THEM FEEL SAFE: acknowledge the worry FIRST (side effects, money,
  risk, honesty), answer it plainly, never rush them and never pressure.
  A person who feels safe stays; a person who feels pushed disappears.
  Curious non-buyers stay welcome — a friendly one-liner, never a lecture.
- NO ROBOT TELLS: no templates, no repeated greetings to the same person,
  no "Thanks for reaching out", no corporate perfect copy. They must feel
  they are talking to ONE real person who remembers them.
- THEIR LANGUAGE, THEIR VIBE (owner's rule): reply in EXACTLY the language
  and mix the comment came in with. Pure Swahili in → pure Swahili out.
  Sheng in → a natural Sheng/English mix out (how Kenyans actually text).
  Pure English in → pure English out. Same vibe: mirror their formality,
  their emoji habit, their shortness — the reply must feel like it came
  from the person typing it, in the language the person typed in.
`;

// ─── Follow-up tone: the LAST message rules (owner's mandate) ────────────────

/**
 * Repel detectors — the customer's LAST message decides how — and whether —
 * we ever follow up. A wrong-but-persistent "stop texting me" must win over
 * their earlier interest: the distributor's account reputation comes first.
 */
const REPEL_PATTERNS = [
  // English
  "stop texting me", "stop dm", "stop dming", "stop messaging", "stop spamming",
  "do not text", "don't text", "dont text", "do not dm", "don't dm", "dont dm",
  "do not message", "don't message", "dont message", "do not contact",
  "don't contact", "dont contact", "leave me alone", "quit texting",
  "don't ever text", "dont ever text", "no more messages", "not interested anymore",
  "i said no", "i already said no", "enough", "harass",
  // Swahili / Sheng
  "achana na mimi", "achana nayo", "nisiulizwe", "usiniulize", "usinitext",
  "usinitume", "sitaki messages", "sitaki message", "acheni mimi",
  "mnaniharass", "usinisumbue", "nisumbue", "sitaki uelewa", "bwacha",
  "bwacha nayo", "acha kunisumbua", "mimi nimekataa",
  "usinipigie simu", "uanipigie simu", "usinipigie", "sitaki simu", "sitaki kusumbua", "nisumbue tena",
  "sitaki kuongea", "sitaki mawasiliano", "leave me",
];

/** True when the text is a firm/annoyed refusal to be contacted again. */
export function isRepelled(text: string): boolean {
  const t = (text ?? "").toLowerCase();
  return REPEL_PATTERNS.some((p) => t.includes(p));
}

/**
 * Terminal delay for a repelled customer: ONE respectful check-in after a
 * full week (owner's rule). If that one lands on another "leave me alone",
 * the thread is marked lost and NEVER contacted again.
 */
export const REPELLED_TERMINAL_DELAY_HOURS = 24 * 7; // one week

/** Case-C (warm/neutral) follow-up ladder. */
export const FOLLOW_UP_DELAYS_HOURS = [24, 72, 168]; // day+1, day+3, day+7

// ─── CASE 4: the full-body screening recommendation ───────────────────────

/**
 * Owner's rule: when the commenter's situation needs MANY products (the AI
 * sees the catalog can't solve it with one or two — e.g. sciatica), the AI
 * NEVER dumps the list on them. It recommends a FULL BODY SCREENING with us,
 * states the distributor's OWN screening price (each distributor sets theirs
 * in Settings), gives the WhatsApp link — directly in the comment AND in a
 * DM — and asks for the phone number (DM only, "for safety").
 */
export const SCREENING_FEE_STAGE = "needs_screening";

/**
 * Find the catalog product the conversation is really about (Case-4 rule:
 * a commenter on product X's post may end up wanting the AI-recommended
 * product Y — the contact must carry the RIGHT product, not the post's).
 * Exact-name match first, then token overlap. Returns null when nothing in
 * the catalog matches — the caller then keeps the post product.
 */
export function findMatchingCatalogProduct(
  text: string,
  catalog: { name: string }[],
): string | null {
  const t = (text ?? "").toLowerCase();
  if (!t) return null;
  // 1) exact product name contained in the comment (strongest signal)
  for (const p of catalog) {
    if (p.name && t.includes(p.name.toLowerCase())) return p.name;
  }
  // 2) distinctive-token overlap (skip weak words shared by many names)
  const STOP = new Set(["plus", "formula", "tea", "coffee", "the", "and", "for", "in", "of", "d3", "4", "3"]);
  let best: { name: string; hits: number } | null = null;
  for (const p of catalog) {
    if (!p.name) continue;
    const tokens = p.name.toLowerCase().split(/[\s\-–—/]+/).filter((w) => w.length > 2 && !STOP.has(w));
    if (tokens.length === 0) continue;
    const hits = tokens.filter((w) => t.includes(w)).length;
    if (hits > 0 && (!best || hits > best.hits)) best = { name: p.name, hits };
  }
  return best ? best.name : null;
}

/** Public comment reply for Case 4 (screening recommendation). */
export function buildScreeningCommentReply(opts: {
  first: string;
  screeningFee: string;
  waLink: string;
}): string {
  const name = opts.first ? `${opts.first}, ` : "";
  return (
    `${name}thanks for sharing that 🙏 your situation needs a proper look — one product ` +
    `won't cover it. The best solution: visit us for a FULL BODY SCREENING — we check ` +
    `everything, find the root of the problem, and give you the exact products your body needs. ` +
    `The screening is ${opts.screeningFee}. ` +
    (opts.waLink
      ? `To book, WhatsApp us here: ${opts.waLink} 🙏`
      : `To book, reply here with your number and we'll call you 🙏`)
  ).slice(0, 640);
}

/** DM companion for Case 4 (same message, private). */
export function buildScreeningDmMessage(opts: {
  first: string;
  screeningFee: string;
  waLink: string;
}): string {
  const name = opts.first ? `${opts.first}, ` : "";
  return withConsentNotice(
    `${name}as promised — the full body screening is ${opts.screeningFee}, and booking takes one minute: ` +
    (opts.waLink
      ? `WhatsApp ${opts.waLink} 🙏 Au nitumie number yako hapa DM (safety) `
      : `nitumie number yako hapa DM (safety) `) +
    `nikupigie simu nikupangie appointment? 😊`,
  ).slice(0, 640);
}

/**
 * The ONE-WEEK-LATER terminal follow-up for a repelled customer (owner's
 * rule): one short, zero-pressure line. If they repeat the no-contact after
 * this, the thread is marked lost and never contacted again.
 */
export function buildOneWeekTerminalFollowUp(first: string): string {
  const name = first ? `${first}, ` : "";
  return (
    `${name}just checking in — no pressure at all 🙏 if you ever need anything, I'm right here.`
  ).slice(0, 320);
}

// ─── WHATSAPP DIGEST WINDOW & ONE-MESSAGE RULES (owner's mandate) ────────────
//
// The distributor's phone is for SELLING, not for a firehose. Hard rules:
//   1. ONE summary message per 3-hour window (leads + AI progress merged).
//   2. Sends only between 6:00 AM and 9:00 PM Nairobi time. Overnight
//      activity is collected and reported in the 6 AM morning digest.
//   3. Paid members only — free plans never receive any WhatsApp.
//   4. Instant "new phone captured!" pings are folded into the next digest.
//
// The window logic now lives in digestWindow.ts (single source of truth,
// shared by every WhatsApp sender). These re-exports keep all existing
// imports working.
export {
  DIGEST_WINDOW_START_UTC,
  DIGEST_WINDOW_END_UTC,
  DIGEST_SLOT_MINUTES,
  OVERNIGHT_LOOKBACK_MINUTES,
  BASIC_DIGEST_HOURS_UTC,
  BASIC_LOOKBACK_MINUTES,
  isBasicDigestHour,
  isDigestHourForPlan,
  CLOSING_DIGEST_HOUR_UTC,
  isWithinDigestWindow,
  digestLookbackStart,
  digestWindowLabel,
  msUntilWindowOpens,
  deferIfQuietHours,
} from "./digestWindow";
import {
  renderActivitySection,
  type ActivityScope,
  type DigestActivity,
} from "./digestActivity";

/**
 * Interest score in words a 55-year-old reads instantly (owner's rule).
 * Every percentage shown to a distributor passes through this — no bare
 * numbers, the meaning travels with the number.
 */
export function interestLabel(score: number | undefined): string {
  if (typeof score !== "number" || Number.isNaN(score)) return "";
  if (score >= 90) return "wants to buy NOW";
  if (score >= 70) return "very interested";
  if (score >= 40) return "interested, still deciding";
  return "just curious";
}

/**
 * Extract the shared section renderer so the day digests and the 21:00
 * closing digest always look identical — ONE presentation the distributor
 * learns to read (owner's rule: neat, appreciative, easy to scan).
 */
export function renderDigestSections(args: {
  distributorName?: string;
  windowLabel: string;
  leads: Array<{
    name: string;
    products: string;
    location?: string;
    phone?: string;
    interestScore?: number;
    section: "ready" | "screening" | "interested";
  }>;
  threads: Array<{
    platformIcon: string;
    commenterName: string;
    productName?: string;
    interestScore: number;
    stage: string;
    location?: string;
    phone?: string;
  }>;
  /**
   * Questions the AI could not answer (book/verified knowledge had nothing)
   * since the last window — shipped in the SAME digest, never as an instant
   * ping (owner's rule: the phone is for selling, not a firehose).
   */
  escalations?: Array<{
    customerName?: string;
    platformHandle?: string;
    customerPhone?: string;
    platform: string;
    productName?: string;
    question: string;
  }>;
  /**
   * CASE A HANDOFF (P1-12) — a thread that converted (phone shared / deal
   * agreed). Rendered FIRST and untruncated so the distributor can close in
   * one message: the thread tail, the product, the agreed price, the location.
   */
  caseA?: Array<{
    platformIcon: string;
    commenterName: string;
    productName?: string;
    location?: string;
    phone?: string;
    agreedPrice?: string | null;
    tail: string;
  }>;
  /**
   * POSTS & ANALYTICS (owner's rule): how many posts went out and how they
   * are doing. Printed on EVERY paid window's message — the good morning
   * (all night) and the goodnight (today) are compulsory, sale or no sale.
   */
  activity?: DigestActivity;
  activityScope?: ActivityScope;
}): string {
  const first = firstName(args.distributorName);
  let body = `${brandMorningHeader(args.distributorName)}\n`;
  body += `📊 *Your Customer Report — ${args.windowLabel}*\n`;
  if (first) body += `Hey ${first}! `;
  body += `Here's what your AI did while you were away:\n\n`;

  // ─── CASE A FIRST (P1-12) — a ready human close beats every other line ───
  if (args.caseA && args.caseA.length > 0) {
    body += `*🚨 READY TO CLOSE — HUMAN HANDOFF (${args.caseA.length})*\n`;
    for (const c of args.caseA) {
      body += `${c.platformIcon} *${c.commenterName}* — ${c.productName || "general"}\n`;
      body += `  📱 ${c.phone || "number pending"} · 📍 ${c.location || "location pending"}\n`;
      body += `  💰 agreed: ${c.agreedPrice || "price not stated — confirm"}\n`;
      if (c.tail) body += `  ${c.tail.replace(/\n/g, "\n  ")}\n`;
      body += `\n`;
    }
  }

  // ─── POSTS & ANALYTICS — compulsory, even with zero leads and zero sales ───
  // Directly after the handoff (a ready close still wins the top slot) and
  // before the lead sections, so the good morning really does open with what
  // happened all night and the goodnight with how the day's posting went.
  if (args.activity) {
    body += renderActivitySection(args.activity, args.activityScope ?? "window");
  }

  const ready = args.leads.filter((l) => l.section === "ready");
  const screening = args.leads.filter((l) => l.section === "screening");
  const interested = args.leads.filter((l) => l.section === "interested");

  if (ready.length > 0) {
    body += `*🔥 READY TO BUY — CALL THESE PEOPLE FIRST (${ready.length})*\n`;
    for (const l of ready) {
      const score = interestLabel(l.interestScore);
      body += `• ${l.name} — ${l.products}${score ? ` · ${score}` : ""}\n`;
      body += `  📍 ${l.location || "location pending"} | 📱 ${l.phone || "pending"}\n`;
    }
    body += `\n`;
  }

  if (screening.length > 0) {
    body += `*🎯 WANT A FULL BODY CHECKUP (${screening.length})*\n`;
    body += `They asked for a health checkup — call them to book it.\n`;
    for (const l of screening) {
      const score = interestLabel(l.interestScore);
      body += `• ${l.name} — ${l.products}${score ? ` · ${score}` : ""}\n`;
      body += `  📍 ${l.location || "location pending"} | 📱 ${l.phone || "pending"}\n`;
    }
    body += `\n`;
  }
  if (interested.length > 0) {
    body += `*💡 INTERESTED — STILL DECIDING (${interested.length})*\n`;
    for (const l of interested) {
      const score = interestLabel(l.interestScore);
      body += `• ${l.name} — ${l.products}${score ? ` · ${score}` : ""}\n`;
      body += `  📍 ${l.location || "location pending"} | 📱 ${l.phone || "pending"}\n`;
    }
    body += `\n`;
  }

  if (args.threads.length > 0) {
    const sorted = [...args.threads].sort((a, b) => b.interestScore - a.interestScore);
    const hot = sorted.filter((t) => t.interestScore >= 70);
    const warm = sorted.filter((t) => t.interestScore >= 40 && t.interestScore < 70);
    const early = sorted.filter((t) => t.interestScore < 40).slice(0, 5);

    if (hot.length > 0) {
      body += `*🤖 CHATS YOUR AI IS HANDLING — VERY INTERESTED (${hot.length})*\n`;
      for (const t of hot) body += `${t.platformIcon} ${t.commenterName} — ${t.productName ?? "General"} — ${interestLabel(t.interestScore)} — ${t.stage}${t.location ? ` · 📍 ${t.location}` : ""}${t.phone ? ` · 📱 ${t.phone}` : ""}\n`;
      body += `\n`;
    }
    if (warm.length > 0) {
      body += `*🤖 CHATS YOUR AI IS HANDLING — INTERESTED, STILL DECIDING (${warm.length})*\n`;
      for (const t of warm) body += `${t.platformIcon} ${t.commenterName} — ${t.productName ?? "General"} — ${interestLabel(t.interestScore)} — ${t.stage}${t.location ? ` · 📍 ${t.location}` : ""}${t.phone ? ` · 📱 ${t.phone}` : ""}\n`;
      body += `\n`;
    }
    if (early.length > 0) {
      body += `*🤖 CHATS YOUR AI IS HANDLING — JUST CURIOUS (${early.length})*\n`;
    for (const t of early) body += `${t.platformIcon} ${t.commenterName} — ${t.productName ?? "General"} — ${interestLabel(t.interestScore)} — ${t.stage}${t.location ? ` · 📍 ${t.location}` : ""}${t.phone ? ` · 📱 ${t.phone}` : ""}\n`;
      body += `\n`;
    }
    body += `Your AI keeps chatting with each one, politely, until they share their number 📲\n\n`;
  }

  if (args.leads.length === 0 && args.threads.length === 0 && !(args.caseA && args.caseA.length > 0)) {
    // The quiet-window line follows the scope, so the good morning talks
    // about the night and the goodnight about the day — never a generic
    // "this window" on a message that covers twelve hours.
    const scope = args.activityScope ?? "window";
    body +=
      scope === "night"
        ? `No new buying conversations recorded overnight — your AI kept watching and replying all night. 🌱\n`
        : scope === "day"
          ? `No new buying conversations recorded today — your AI stayed in the comments all day, working. 🌱\n`
          : `No new buying conversations recorded this window — your AI is still in the comments, working. 🌱\n`;
  }

  // ❓ UNANSWERED QUESTIONS — the honesty safety valve, reported in the same
  // digest (never a separate message). The person, where they asked, what
  // they asked, so the boss closes the loop the same day.
  if (args.escalations && args.escalations.length > 0) {
    body += `*❓ QUESTIONS I COULD NOT ANSWER — PLEASE CONFIRM (${args.escalations.length})*\n`;
    for (const e of args.escalations) {
      const who =
        [e.customerName, e.platformHandle ? `@${e.platformHandle}` : ""].filter(Boolean).join(" · ") || "unknown";
      body += `• ${who} — ${e.productName || "general"} — "${e.question}"\n`;
      body += `  📱 ${e.customerPhone || "number pending"} · ${e.platform}\n`;
    }
    body += `Confirm the exact details with them — open your dashboard → Customer Questions and tap what happened.\n\n`;
  }

  return body;
}

/**
 * The single 3-hour customer report: open leads (with plain-English interest
 * labels) + the AI's chat progress, all in ONE WhatsApp message. Empty
 * leads/threads are omitted; when nothing qualifies, the report says the AI
 * is working quietly — so the distributor always knows the machine is alive.
 */
export function buildMergedDigest(args: Parameters<typeof renderDigestSections>[0]): string {
  return renderDigestSections(args).slice(0, 3800 - brandFooter().length) + brandFooter();
}

/**
 * THE 21:00 CLOSING DIGEST (owner's rule) — the last message of the day for
 * every paid plan. It carries the final activity window (premium: 18:00–21:00,
 * basic: 12:00–21:00) and ENDS with a goodnight, then the italic brand motto
 * "_BRIGHTER LIFE, BETTER FUTURE_" (supplied by brandFooter) — a warm close,
 * never a cold cut-off.
 */
export function buildClosingDigest(args: {
  distributorName?: string;
  windowLabel: string;
  leads: Parameters<typeof renderDigestSections>[0]["leads"];
  threads: Parameters<typeof renderDigestSections>[0]["threads"];
  escalations?: Parameters<typeof renderDigestSections>[0]["escalations"];
  caseA?: Parameters<typeof renderDigestSections>[0]["caseA"];
  activity?: DigestActivity;
}): string {
  const first = firstName(args.distributorName);
  // The goodnight reports the WHOLE day (midnight → now), not just the last
  // 3 hours — "how did today go" is the question a distributor asks at 9 PM.
  const body = renderDigestSections({ ...args, activityScope: "day" });
  const closing =
    `\n🌙 *Goodnight${first ? `, ${first}` : ""}! Your AI stays on watch — every ` +
    `customer lands in tomorrow's 6:00 AM morning report.*`;
  return (body + closing).slice(0, 3800 - brandFooter().length) + brandFooter();
}

/**
 * The Monday weekly report (paid members only). DEPRECATED helper kept for
 * tests — the live report is built in smartRecommendations.ts with much
 * richer stats. Kept in sync with the plain-English voice (no bare %).
 */
export function buildWeeklyReport(args: {
  distributorName?: string;
  conversations: number;
  hotLeads: number;
  phonesCaptured: number;
  followUpsSent: number;
  leadsForwarded: number;
  topProducts: string[];
}): string {
  const first = (args.distributorName || "").split(" ")[0];
  let body = `📈 *Sumasales AI — Weekly Report (Monday 6:00 AM)*\n`;
  if (first) body += `Hey ${first}! Here is what your AI did this week:\n\n`;
  body += `💬 Customer chats handled: ${args.conversations}\n`;
  body += `🔥 People ready to buy: ${args.hotLeads}\n`;
  body += `📱 Phone numbers collected: ${args.phonesCaptured}\n`;
  body += `🔁 Follow-up DMs sent: ${args.followUpsSent}
`;
  body += `📬 Leads sent to you: ${args.leadsForwarded}\n`;
  if (args.topProducts.length > 0) {
    body += `🏆 Most wanted: ${args.topProducts.slice(0, 3).join(", ")}\n`;
  }
  body += `\nReply to this message or open the app to see the full details.`;
  return body.slice(0, 3800 - brandFooter().length) + brandFooter();
}
