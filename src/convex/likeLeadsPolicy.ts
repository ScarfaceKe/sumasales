/**
 * LIKE-LEAD POLICY — pure, testable rules for the premium-only
 * Like-to-Customer engine (see likeLeads.ts for the runtime engine).
 *
 * The owner's mandate, encoded here so code can never drift from it:
 *
 *   • The intro DM is word-for-word the owner's message structure: the like,
 *     the product, the WhatsApp link, the online store link, the open door.
 *   • When the liker replies, the AI answers ONLY from the catalog. Anything
 *     unknown → NO GUESSING → "please let me confirm" → the lead is flagged
 *     and shipped to the distributor's WhatsApp immediately.
 *   • Phone rules: ask once, never force, never spam. A refusal, a "can't
 *     share", or "I'll call you instead" is RESPECTED and never asked again.
 *   • If THEY ask for OUR number: never give it — the smart flip instead:
 *     "share your number and we call you right away".
 *   • Nairobi quiet hours: distributors are never paged at night.
 */

import { isRepelled } from "./commentConversation";

// ─── Tunables ───────────────────────────────────────────────────────────────

/** Intro DMs sent per 5-minute sweep (two per run = human cadence, no burst). */
export const LIKER_DMS_PER_SWEEP = 2;
/** Likers read per post per poll (reactions endpoint page size). */
export const LIKERS_PER_POST = 200;
/** How far back the poller looks for likes (Facebook serves likers on demand). */
export const LIKE_POLL_DAYS = 7;
/** One intro DM per liker per product in this window — dedupe in days. */
export const LIKE_LEAD_DEDUPE_DAYS = 30;
/**
 * Pending leads older than this fail honestly instead of rotting. Seven
 * days, not two: a like must survive a weekend-long token/Zernio outage —
 * the owner's rule is that EVERY like gets its DM, and 48h dropped likes
 * whose lane came back on Monday.
 */
export const LIKE_LEAD_STALE_HOURS = 7 * 24;
/** Users scanned per poller page-chase (premium only; paginate underneath). */
export const PREMIUM_USERS_PER_POLL = 10;
/** Posts per premium user per poll. */
export const POSTS_PER_USER_PER_POLL = 3;

/**
 * THE ONE-DM-PER-ACCOUNT-PER-DAY RULE (owner's, forever):
 *
 *   "…only one dm per account for a day and then we have a second follow
 *    up incase they didnt reply…"
 *
 * A liker account receives AT MOST ONE like-engine DM in any rolling 24h —
 * the intro OR the follow-up, never both inside a day. The follow-up is the
 * ONE second message the account ever gets for that product, and it only
 * fires after a full day of silence. Reply → the conversation engine takes
 * over; no third message ever comes from the cadence.
 */
export const LIKE_DM_PER_DAY_HOURS = 24;
/** Wait this long after a silent intro before the ONE follow-up goes out. */
export const FOLLOWUP_AFTER_HOURS = 24;

// ─── The ONE follow-up DM (owner's rule) ─────────────────────────────────

/**
 * The day-2 nudge: sent ONCE, exactly 24h after a silent intro. Human, brief,
 * zero pressure, zero robot speak — the product name it was about, the same
 * open door. Never sent if they replied (the conversation owns it) or
 * declined (nobody owns it).
 */
export function buildLikerFollowupDm(opts: {
  likerName: string;
  productName: string | null;
  waLink: string;
  distributorName?: string;
}): string {
  const first = (opts.likerName || "there").split(" ")[0];
  const product = opts.productName || "that product";
  // No usable number → no link at all ("https://wa.me/" is a dead tap).
  let msg =
    `Hey ${first}, just floating in gently 😊 how have you been? If you have any other questions about ${product}, we're right here to answer.\n\n` +
    (opts.waLink
      ? `💬 Same WhatsApp if you'd like: ${opts.waLink}`
      : `💬 Just reply here — I'll see it myself.`);
  if (opts.distributorName) msg += `\n— ${opts.distributorName}`;
  return msg.slice(0, 640);
}

/**
 * PURE eligibility for the follow-up sweep. A lead qualifies when:
 *   • it is past the intro DM (status "dmed") AND still silently so — the
 *     moment they reply the status moves off "dmed" (the reply brain
 *     patches it),
 *   • the intro went out at least FOLLOWUP_AFTER_HOURS ago (one per day),
 *   • they never refused contact (declined is honored forever).
 */
export function isFollowupEligible(
  lead: {
    status: string;
    dmedAt?: number;
    whatsappRefused?: boolean;
  } | null | undefined,
  now = Date.now(),
): boolean {
  if (!lead || lead.status !== "dmed") return false;
  if (lead.whatsappRefused) return false;
  if (typeof lead.dmedAt !== "number") return false;
  return now - lead.dmedAt >= FOLLOWUP_AFTER_HOURS * 60 * 60 * 1000;
}

// ─── The owner's exact intro DM + reply policy ────────────────────────────

/**
 * The premium benefit message, word for word as the owner mandated:
 * "i saw you recently liked a post i have posted on product Y and i wanted
 * to know how you would like us to proceed here is my whatsapp link and my
 * online store link and feel free to reach us any time" — polished to sound
 * human while keeping the exact structure: the like, the product, the two
 * links, the open door.
 */
export function buildLikerIntroDm(opts: {
  likerName: string;
  productName: string | null;
  waLink: string;
  storeUrl: string | null;
  distributorName?: string;
}): string {
  const first = (opts.likerName || "there").split(" ")[0];
  const product = opts.productName || "our product";
  let msg =
    `Hi ${first} 😊 I saw you recently liked a post I made on ${product} — ` +
    `I wanted to know how you'd like us to proceed.\n\n` +
    (opts.waLink
      ? `💬 WhatsApp me: ${opts.waLink}`
      : `💬 Reply here with your number and I'll call you.`);
  if (opts.storeUrl) msg += `\n🛒 Or order online: ${opts.storeUrl}`;
  msg += `\n\nFeel free to reach us any time.`;
  if (opts.distributorName) msg += `\n— ${opts.distributorName}`;
  return msg.slice(0, 640);
}

// ─── Reply policy (pure) ────────────────────────────────────────────────────

export type LikerReplyDecision =
  | "declined" // repelled / refused contact → respect it, stop forever
  | "confirm_flag" // AI must not guess → "please let me confirm" + ship
  | "capture_phone"; // deal talk / number capture / smart flip

/** Patterns where the liker refuses contact or the number — RESPECTED, always. */
export const LIKER_REFUSAL_PATTERNS = [
  // English
  "can't give my number", "cant give my number", "can't share my number",
  "cant share my number", "won't give my number", "wont give my number",
  "i can't share that", "i cant share that", "not giving my number",
  "i don't give numbers", "i dont give numbers", "not comfortable sharing",
  "i will call you", "i will call u", "i'll call you", "ill call you",
  "let me call you", "i will call instead", "i'd rather call", "id rather call",
  "prefer to call", "let me call instead",
  "no thanks", "no thank you", "not interested",
  // Swahili / Sheng
  "sitoa number", "sitaweka number", "siezi kupa number", "siezi kukupa number",
  "sitaki kupa number", "sitaki number", "nitakupigia mimi", "mimi nitakupigia",
  "sitaki", "hana interest",
];

export function isLikerRefusal(text: string): boolean {
  const t = (text ?? "").toLowerCase();
  return LIKER_REFUSAL_PATTERNS.some((p) => t.includes(p));
}

/** The liker asked for OUR number / to be called → the smart flip (owner's rule). */
export function asksForOurNumber(text: string): boolean {
  const t = (text ?? "").toLowerCase();
  return /\b(your number|namba yako|namba yenu|number yako|number yenu|what'?s your (phone|number)|how can i call (you|u)|nipigie simu|call me|nibishie)\b/.test(t);
}

/**
 * Deterministic floor for the liker's reply. The AI still writes the words;
 * this decides the OUTCOME so the owner's rules can never be talked out of.
 */
export function classifyLikerReply(text: string, opts: { alreadyRefused: boolean }): {
  decision: LikerReplyDecision;
  smartFlip: boolean;
} {
  const t = (text ?? "").toLowerCase().trim();
  const smartFlip = !opts.alreadyRefused && asksForOurNumber(t);
  if (isRepelled(t)) return { decision: "declined", smartFlip };
  if (isLikerRefusal(t)) {
    // Refusal respected (RULE) — unless they asked for OUR number in the same
    // breath: the flip wins, because they explicitly want to talk.
    return { decision: smartFlip ? "capture_phone" : "declined", smartFlip };
  }
  if (smartFlip) return { decision: "capture_phone", smartFlip };
  if (t.length > 0) return { decision: "capture_phone", smartFlip: false };
  return { decision: "confirm_flag", smartFlip: false };
}

export const LIKE_REPLY_RULES = `
LIKE-LEAD DM RULES (STRICT — the owner's mandate):
- You are continuing a DM with someone who LIKED your post about the product.
  Answer their exact question FIRST.
- Product facts ONLY from the catalog below. If it is not there: say "please
  let me confirm" — NEVER guess, NEVER invent prices, dosages, specs or
  medical claims. The system pages the distributor with anything you flag.
- THE NUMBER RULES (never break):
  • Ask for their phone number at most ONCE EVER. If it was already asked or
    they already shared it, never ask again.
  • If they refuse, can't share it, or say THEY will call US — respect that
    completely. Never ask again. The WhatsApp link stays open for them.
  • If THEY ask for OUR number: don't give it. Smart flip — "share your number
    and we call you right away". If they then refuse, stop asking.
- Never pushy, never spammy. Default short and warm (1-3 sentences) — but
  THEIR LENGTH, MIRRORED (owner's rule — MANDATORY): a short DM gets a short
  back, and a long DM (several questions, a real story) gets a long,
  substantive reply answering EVERYTHING they asked. Never dismiss a
  five-line DM with two words, and never send an essay under a short "hi".
- MAKE THEM FEEL SAFE (owner's rule): acknowledge the worry FIRST (side
  effects, money, risk, honesty), answer it plainly, never rush them and
  never pressure. A person who feels safe stays; a person who feels pushed
  disappears. Doubt is a QUESTION, not an attack: meet it with patience
  and honesty.
- THEIR LANGUAGE, THEIR VIBE (owner's rule): reply in EXACTLY the language
  and mix the DM came in with. Pure Swahili in → pure Swahili out.
  Sheng in → a natural Sheng/English mix out (how Kenyans actually text).
  Pure English in → pure English out. Same vibe: mirror their formality,
  their emoji habit, their shortness — the reply must feel like it came
  from the person typing it, in the language the person typed in.
- MATCH THEIR ENERGY (owner's rule): mirror their tone, their length, their
  formality. A short casual "hey is dis gud?" gets a short casual answer —
  never an essay. An excited buyer gets warm enthusiasm. A formal question
  gets a polite, composed answer. Read the person, then be the person they
  want to buy from. Never sound automated: no templates, no repeated
  greetings, no "Great to hear from you" or "Thanks for reaching out"
  filler — they already replied to a human and they must stay talking WITH
  one.
`;

// ─── Quiet hours (mirrors waRouter) ─────────────────────────────────────────

/** Nairobi quiet hours mirror waRouter: distributors are never paged at night. */
export function isQuietHoursNairobi(now = Date.now()): boolean {
  const hour = (new Date(now).getUTCHours() + 3) % 24;
  return hour >= 21 || hour < 6;
}
