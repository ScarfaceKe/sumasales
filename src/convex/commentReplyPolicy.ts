/**
 * COMPULSORY COMMENT REPLY — the owner's rule: EVERY comment on a
 * distributor's own post gets an answer. No silent drops.
 *
 * The field lanes used to answer selectively: trolls, "it's AI made", bare
 * emoji, small talk and post-handoff chatter were deliberately ignored, and
 * the AI's `[NO_REPLY]` sentinel produced nothing at all. That reads as a
 * dead page to a real customer — a comment that gets no answer is a customer
 * lost, and the owner cannot see which ones were dropped.
 *
 * So silence is now only ever ONE thing: the never-contact ledger (an explicit
 * opt-out), which is the customer's own instruction and is checked long before
 * this module runs. Everything else gets a short, deterministic, human
 * acknowledgement — no AI call, no invented claims, no links for non-premium —
 * that thanks the person and moves the conversation one step forward.
 *
 * Deterministic on purpose: the ack costs nothing, cannot hallucinate, cannot
 * be rate-limited by a model budget, and still counts as a reply in the
 * silence audit (which is what makes the owner's "we answer every comment"
 * claim measurable).
 */

/** The owner's rule, as a constant: no comment is ever left unanswered. */
export const COMPULSORY_COMMENT_REPLY = true;

export type AckKind =
  /** Off-topic / troll / emoji-only / post-handoff — a polite door back in. */
  | "off_topic"
  /** The model refused with its silence sentinel — answer anyway. */
  | "ai_refused"
  /** The public conversation already moved to DM — point at the inbox. */
  | "post_handoff";

/** Swahili/Sheng markers — a Kenyan commenter gets a Kenyan-sounding ack. */
const SWAHILI_MARKERS = [
  "habari", "mambo", "niaje", "sawa", "ndio", "hapana", "asante", "karibu",
  "tafadhali", "samahani", "sijui", "napenda", "nataka", "nina", "yako",
  "yangu", "bei", "gani", "nini", "vipi", "poa", "sasa", "kweli", "naomba",
  "nini", "kama", "hii", "hiyo", "mzuri", "nzuri", "dawa", "ugonjwa",
];

/** True when the comment reads as Swahili/Sheng (one solid marker is enough). */
export function looksSwahili(text: string): boolean {
  const lower = (text ?? "").toLowerCase();
  if (!lower.trim()) return false;
  return SWAHILI_MARKERS.some((w) => new RegExp(`\\b${w}\\b`).test(lower));
}

/**
 * THE DECISION — what does this comment get? The answer is never "nothing".
 *
 * Every gate in the field lanes funnels through here so the rule lives in ONE
 * place and can be asserted: a comment that a gate dislikes skips the AI, it
 * does not skip the customer.
 */
export type CommentReplyAction =
  | { action: "ai" }
  | { action: "ack"; ackKind: AckKind };

export function planCommentReply(input: {
  ignorable: boolean;
  relevance: "relevant" | "off_topic";
}): CommentReplyAction {
  if (input.ignorable) return { action: "ack", ackKind: "off_topic" };
  if (input.relevance === "off_topic") return { action: "ack", ackKind: "off_topic" };
  return { action: "ai" };
}

/** What the comment is doing — so the ack answers in the manner it was asked. */
export type AckMood = "greeting" | "thanks" | "emoji" | "off_topic";

/**
 * Read the SHAPE of the comment, not its topic. A "hi" deserves a hello back,
 * not the same door-in line a troll gets; a "asante sana" deserves "karibu".
 * Owner's rule: answer every comment IN THE MANNER IT WAS ASKED.
 */
export function classifyAckMood(message: string): AckMood {
  const raw = (message ?? "").trim();
  if (!raw) return "emoji";
  // Emoji-only (no letters, no digits): a wave or a heart is still a person.
  if (!/\p{L}|\p{N}/u.test(raw)) return "emoji";
  const text = raw
    .toLowerCase()
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]/gu, " ")
    .replace(/[^a-z\u00c0-\u024f\s']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  // GREETING means greet-ONLY. "habari, bei gani?" opens with a greeting but
  // asks something — that must be answered as the question it is, not with a
  // hello back.
  const greeting = text.match(
    /^(hi+|hey+|hello+|yo+|sup|jambo|shikamoo|habari|mambo|sasa|poa|niaje|vipi|sema|freshi|fiti|greetings|salama|good\s*(morning|afternoon|evening|day))\b/,
  );
  if (greeting) {
    const fillers = new Set([
      "there", "dear", "friend", "sis", "bro", "guys", "team", "admin",
      "everyone", "wasee", "yall", "all", "vipi", "poa", "sasa", "yako",
      "yenu", "mko", "kaka", "na", "and", "my", "the", "so", "much",
    ]);
    const rest = text
      .slice(greeting[0].length)
      .split(" ")
      .filter((w) => w.length > 0 && !fillers.has(w));
    if (rest.length === 0) return "greeting";
  }
  if (/\b(asante|thank\s*you|thanks|shukran|ahsante)\b/.test(text)) return "thanks";
  return "off_topic";
}

/**
 * A usable WhatsApp link — "https://wa.me/" with no number is not one, and a
 * link to nowhere is worse than no link.
 */
function usableWhatsappLink(link?: string | null): string | null {
  const trimmed = (link ?? "").trim();
  if (!trimmed) return null;
  return /wa\.me\/\d{7,}/.test(trimmed) ? trimmed : null;
}

/**
 * The acknowledgement. One short paragraph, no medical claims, no prices, no
 * promises — just the human "I'm here" that keeps the comment answered and
 * invites the next step.
 */
export function buildCommentAcknowledgement(args: {
  message: string;
  kind: AckKind;
  productName?: string | null;
  whatsappLink?: string | null;
}): string {
  const sw = looksSwahili(args.message);
  const product = (args.productName ?? "").trim();
  const productPhrase = product ? ` ${product}` : "";
  const wa = usableWhatsappLink(args.whatsappLink);

  if (args.kind === "post_handoff") {
    return sw
      ? "Nimekutumia DM na maelezo 🙏 Angalia inbox yako — una swali lolote, niandikie hapa."
      : "I've sent you a DM with the details 🙏 Check your inbox — any question, just reply here.";
  }

  if (args.kind === "ai_refused") {
    return sw
      ? (wa
          ? `Asante kwa maelezo yako 🙏 Niambie unataka kujua nini kuhusu${productPhrase} — au tuongee WhatsApp: ${wa}`
          : `Asante kwa maelezo yako 🙏 Niambie unataka kujua nini kuhusu${productPhrase} nikusaidie.`)
      : (wa
          ? `Thanks for your message 🙏 Tell me what you'd like to know about${productPhrase} — or chat with us on WhatsApp: ${wa}`
          : `Thanks for your message 🙏 Tell me what you'd like to know about${productPhrase} and I'll help.`);
  }

  // ─── OFF-TOPIC — answer the MANNER, then open the door ──────────────────
  // A greeting gets a greeting, a thank-you gets "karibu", a heart gets a
  // heart. The old single line ("comment info") answered a "hi" with a form
  // letter — exactly the "no sweet talk" the owner reported.
  const mood = classifyAckMood(args.message);
  const waLine = wa ? `\n\n💬 WhatsApp: ${wa}` : "";

  if (mood === "greeting") {
    return sw
      ? `Habari! 😊 Karibu sana. Unataka kujua nini kuhusu${productPhrase} leo?${waLine}`
      : `Hey! 😊 Lovely to see you here. What would you like to know about${productPhrase} today?${waLine}`;
  }
  if (mood === "thanks") {
    return sw
      ? `Karibu sana 🙏 Furaha kukusaidia. Ukiwa na swali lolote kuhusu${productPhrase}, niko hapa.${waLine}`
      : `You're most welcome 🙏 Glad I could help. If anything else comes up about${productPhrase}, I'm right here.${waLine}`;
  }
  if (mood === "emoji") {
    return sw
      ? `Asante kwa upendo 😊 Karibu! Ukiwa na swali kuhusu${productPhrase}, niambie tu.${waLine}`
      : `Thank you for the love 😊 Come on in — any question about${productPhrase}, just ask.${waLine}`;
  }

  return sw
    ? `Asante kwa kuandika 🙏 Kama unataka kujua zaidi kuhusu${productPhrase}, andika "info" nitumie maelezo.${waLine}`
    : `Thanks for stopping by 🙏 If you'd like to know more about${productPhrase}, comment "info" and I'll send you the details.${waLine}`;
}
