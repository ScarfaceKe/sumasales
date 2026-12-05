/**
 * POST COPY POLICY — pure (non-Convex) publish-time copy hygiene.
 *
 * TWO BUGS THE OWNER SAW IN HIS OWN FEED, both traced to the same missing
 * layer: nothing stood between the model's output and the published post.
 *
 * 1. RAW JSON IN THE POST. `generateDailyPost` asked Gemini for JSON and then
 *    did `JSON.parse(content)`. `callGemini` returns the RAW text — no fence
 *    stripping — so a ```json fenced answer (the common case) threw, and the
 *    `catch` shipped `caption: content.slice(0, 500)` … i.e. the literal model
 *    payload `{"caption":"…","hashtags":["#…"],"whatsappCTA":"…"}` straight to
 *    Facebook. THIS IS THE "JSON CHARACTERISTICS" IN THE POST.
 *
 * 2. NO REAL WHATSAPP LINK. The prompt told Gemini to write the literal
 *    placeholder `[WHATSAPP_LINK]`, and NOTHING EVER REPLACED IT. The post
 *    shipped "... chat with us on WhatsApp here: [WHATSAPP_LINK]" — the
 *    "not a real link" complaint, and dead for the customer.
 *
 * Everything here is deterministic and side-effect free so the rules can be
 * unit-tested (see src/__tests__/postCopyPolicy.test.ts).
 */

/** The token the copy prompt asks the model for. Never shipped as-is. */
export const WHATSAPP_PLACEHOLDER = "[WHATSAPP_LINK]";

/** Standard CTA line used when a post has no CTA of its own. */
export const DEFAULT_WHATSAPP_CTA = "💬 Order now on WhatsApp";

/**
 * NO "LINK IN BIO" INSTRUCTION (owner's rule, 23 Oct 2026).
 *
 * Every post carries a link to the distributor's REAL WhatsApp chat with the
 * order message already written — exactly like the store's Order Now button.
 * Paid plans (2 Nov 2026) put the tracked `/r/<postId>` hop in front of that
 * same chat so every genuine tap is counted against the post it came from;
 * free plans keep the direct `wa.me` address. Pointing a customer at a profile
 * bio instead was rejected outright: the address the customer needs must be
 * in the post, not somewhere else. There is deliberately no bio constant here
 * to append any more.
 */

/**
 * Fallback wording for the TikTok CTA when the distributor wrote none.
 *
 * Deliberately free of the words the dangling-CTA stripper removes ("order …
 * WhatsApp") — the real link is appended right after it, so this line must
 * survive the gate instead of being eaten and leaving a bare emoji.
 */
export const DEFAULT_DM_CTA = "💬 Tap here to chat and order.";

/**
 * Remove WhatsApp URLs from a TikTok caption. Only WhatsApp hosts are
 * touched: a store link, a product URL or any other address the owner wrote
 * on purpose is left alone.
 */
export function stripWhatsappUrls(text: string | null | undefined): string {
  if (!text) return "";
  return text
    // scheme optional: a bare "chat.whatsapp.com/…" pasted into a caption is
    // just as dead on TikTok as a full URL
    .replace(/(?:https?:\/\/)?(?:www\.)?(?:wa\.me|api\.whatsapp\.com|chat\.whatsapp\.com)\/\S*/gi, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Turn a distributor's stored WhatsApp number into a real, clickable
 * wa.me link. Kenyan local numbers (07… / 01…) are normalised to 254… because
 * wa.me rejects a leading 0. Returns null when there is nothing usable, so
 * callers can drop the CTA instead of shipping a broken link.
 */
export function normalizeWhatsappDigits(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let digits = raw.replace(/\D/g, "");
  if (!digits) return null;
  if (digits.startsWith("00")) digits = digits.slice(2);
  // Kenyan local: 07XXXXXXXX / 01XXXXXXXX -> 2547XXXXXXXX / 2541XXXXXXXX
  if (/^0[71]\d{8}$/.test(digits)) digits = `254${digits.slice(1)}`;
  // COUNTRY CODE + LOCAL 0 — how people actually type it ("+254 0722 000 111",
  // "254-0722-000111"). Left alone, the extra 0 makes a 13-digit number that
  // wa.me accepts and then fails to find, so the buyer lands on "phone number
  // shared via link is invalid". Dropping that one digit fixes the chat.
  digits = digits.replace(/^(25[0-9])0(\d{9})$/, "$1$2");
  // Anything already carrying a country code is left exactly as the owner set it.
  if (digits.length < 8) return null;
  return digits;
}

export function whatsappLinkFor(raw: string | null | undefined): string | null {
  const digits = normalizeWhatsappDigits(raw);
  return digits ? `https://wa.me/${digits}` : null;
}

/**
 * The chat URL from the FIRST usable number among the candidates (shop row,
 * then the number given at registration). Same normalisation as posts — a
 * local "0722…" becomes 254722… instead of the dead "wa.me/0722…" a naive
 * digit-strip produced in every DM, reply and follow-up.
 */
export function whatsappLinkFrom(
  ...candidates: (string | null | undefined)[]
): string | null {
  const digits = resolveWhatsappDigits(...candidates);
  return digits ? `https://wa.me/${digits}` : null;
}

/**
 * The digits to send a customer to, from the first source that HAS a usable
 * number. The store row is the one the distributor edits; the user row is the
 * number they gave at signup. A post used to lose its CTA entirely whenever
 * the mini-store row existed without a number (older accounts, a store created
 * before the profile save), which is exactly the "no WhatsApp CTA" report —
 * so both sources are consulted, in that order.
 */
export function resolveWhatsappDigits(
  ...candidates: (string | null | undefined)[]
): string | null {
  for (const candidate of candidates) {
    const digits = normalizeWhatsappDigits(candidate ?? null);
    if (digits) return digits;
  }
  return null;
}

/**
 * The chat URL a customer lands in: `wa.me/<digits>`, optionally with the
 * first message already typed. wa.me opens whichever WhatsApp is installed —
 * the normal app or WhatsApp Business — so nothing here prefers one over the
 * other, and the same URL works on desktop (Web/App prompt).
 */
export function whatsappChatUrl(
  digits: string,
  prefill?: string | null,
): string {
  const base = `https://wa.me/${digits}`;
  const text = (prefill ?? "").trim();
  if (!text) return base;
  // STRICT ENCODING: encodeURIComponent leaves ! ' ( ) * ~ raw, and a raw
  // apostrophe or parenthesis cuts a caption link off in some platform
  // linkifiers — the customer then taps a truncated address. Percent-encode
  // them too so the whole wa.me URL survives as one link.
  const encoded = encodeURIComponent(text).replace(
    /[!'()*~]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${base}?text=${encoded}`;
}

/**
 * THE LINK A PUBLISHED POST CARRIES.
 *
 * Basic and Premium distributors are paying for measurable WhatsApp interest:
 * their posts carry `/r/<postId>` on the public site, which records the tap
 * against that exact post and forwards the visitor straight into the
 * distributor's real `wa.me` chat — same number, same pre-filled order
 * message. Free accounts keep the direct `wa.me` link: there is no paid result
 * to account for, and nothing about their post changes.
 *
 * Both links open the same chat; only the first hop differs. A tap cannot be
 * counted on a bare wa.me address (WhatsApp reports nothing back), which is
 * why paid plans get the one-hop version and free plans keep the direct one.
 */
export function whatsappPostCtaLink(input: {
  digits: string;
  postId: string;
  baseUrl: string;
  productName?: string | null;
  tier: "free" | "basic" | "premium";
}): string {
  const direct = whatsappChatUrl(input.digits, whatsappPrefill(input.productName));
  if (input.tier === "free") return direct;
  const base = input.baseUrl.trim().replace(/\/+$/, "");
  // No public origin configured → the direct chat is still better than a
  // relative link that opens nothing.
  return base ? `${base}/r/${input.postId}` : direct;
}

/**
 * The message a click opens the distributor's chat with, so the customer does
 * not have to type anything and the seller instantly knows where they came
 * from.
 */
export function whatsappPrefill(productName?: string | null): string {
  const name = (productName ?? "").trim();
  return name
    ? `Hi! I saw your post about ${name} and I'd like to order 🙌`
    : "Hi! I saw your post and I'd like to order 🙌";
}

/** Does this text look like a raw model payload rather than human copy? */
export function looksLikeJsonPayload(text: string | null | undefined): boolean {
  const t = (text ?? "").trim();
  if (!t) return false;
  if (t.startsWith("```")) return true;
  if (/"(caption|hashtags|whatsappCTA|postType|benefits)"\s*:/i.test(t)) return true;
  if (/^[[{]/.test(t) && /["'][\w\s]+["']\s*:/.test(t)) return true;
  return false;
}

function tryParseObject<T>(text: string): T | null {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value as T;
  } catch {
    /* not JSON — caller falls through */
  }
  return null;
}

/**
 * Tolerant model-JSON extraction: direct parse, then the contents of a
 * ```json fence, then the first balanced {...} run in the text.
 */
export function extractJsonObject<T = Record<string, unknown>>(raw: string | null | undefined): T | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!text) return null;

  const direct = tryParseObject<T>(text);
  if (direct) return direct;

  const fence = text.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  if (fence?.[1]) {
    const inner = tryParseObject<T>(fence[1].trim());
    if (inner) return inner;
  }

  const start = text.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return tryParseObject<T>(text.slice(start, i + 1));
    }
  }
  return null;
}

/** Remove balanced `{...}` / `[...]` runs that are JSON payloads, not prose. */
function removeJsonRuns(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === "{" || ch === "[") {
      let depth = 0;
      let inString = false;
      let escaped = false;
      let end = -1;
      for (let j = i; j < text.length; j++) {
        const c = text[j];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (c === "\\") {
          escaped = true;
          continue;
        }
        if (c === '"') {
          inString = !inString;
          continue;
        }
        if (inString) continue;
        if (c === ch) depth++;
        else if (c === (ch === "{" ? "}" : "]")) {
          depth--;
          if (depth === 0) {
            end = j;
            break;
          }
        }
      }
      if (end !== -1) {
        const run = text.slice(i, end + 1);
        // Only strip when it actually reads as data (quoted key/value pairs or
        // a quoted-string list) — prose braces survive untouched.
        if (/["'][\w\s]+["']\s*:/.test(run) || /^\[\s*["']/.test(run)) {
          i = end + 1;
          continue;
        }
      }
    }
    out += ch;
    i++;
  }
  return out;
}

/** Drop fenced code blocks and every raw JSON run inside the text. */
export function stripJsonLeak(text: string | null | undefined): string {
  if (typeof text !== "string") return "";
  let t = text.replace(/```(?:json|JSON)?[\s\S]*?```/g, " ");
  t = removeJsonRuns(t);
  // Any leftover model-payload key line ("hashtags: [...]") goes too.
  t = t.replace(/^\s*"?[A-Za-z]+"?\s*:\s*\[[^\]]*\]\s*$/gm, " ");
  return t.replace(/[ \t]{2,}/g, " ").trim();
}

/** Remove `[WHATSAPP_LINK]` and any other ALL-CAPS `[PLACEHOLDER]` token. */
export function stripPlaceholders(text: string | null | undefined): string {
  if (typeof text !== "string") return "";
  return text
    .replace(/\[[A-Z][A-Z0-9_]*\]/g, " ")
    .replace(/\b[A-Z][A-Z0-9_]{3,}_LINK\b/g, " ")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([,.;:!?])/g, "$1");
}

/** Any wa.me / api.whatsapp.com / chat.whatsapp.com URL a model may invent. */
const WHATSAPP_URL_RE =
  /https?:\/\/(?:api\.whatsapp\.com|chat\.whatsapp\.com|wa\.me|web\.whatsapp\.com)\/\S+/gi;

/**
 * A TRAILING call-to-action that either promises a link which is not there
 * ("chat with us on WhatsApp here") or points somewhere useless instead
 * ("check our stories"). The owner's brief: the post must carry the REAL
 * WhatsApp link, not a hand-wave. So the vague clause is removed and (when a
 * number is on file) replaced by one real clickable link.
 */
const DANGLING_CTA_RE =
  /(?:^|[\s,;:])(?:chat|message|dm|text|order|buy|shop|reach|see|check|visit|follow|swipe|comment)[\s\S]{0,30}?(?:whatsapp|stories|highlights|our page|our profile|our posts)(?:\s+(?:here|now|for\s+\w+|on\s+our\s+\w+))?[\s,;:]*[.!]?\s*$/i;

/**
 * Final gate every post message passes through before ANY lane sends it.
 * Strips JSON payloads and placeholders, then tidies the whitespace they left.
 */
export function sanitizePostMessage(message: string | null | undefined): string {
  if (typeof message !== "string") return "";
  let text = stripJsonLeak(message);
  text = stripPlaceholders(text);
  // A CTA whose link vanished leaves dangling connectors — clean them up so the
  // caption never reads "... on WhatsApp here: ." or "chat with us on:".
  text = text
    .replace(/[:\-–]\s*(?=$|\n)/gm, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .trim();
  return text;
}

/**
 * Force ONE real WhatsApp link into the message.
 *
 * - The placeholder is replaced with the distributor's real wa.me link.
 * - Any link the model invented is replaced with the real one (an AI-invented
 *   number is worse than no number: it belongs to a stranger).
 * - When the message has no CTA at all, a real one is appended.
 * - With NO number configured, the link-bearing CTA is removed rather than
 *   shipped as a dead placeholder.
 */
export function applyRealWhatsappLink(message: string, link: string | null): string {
  // The vague "check our stories" / placeholder CTA never survives — it is
  // replaced by one real link, or dropped when there is no number on file.
  let text = sanitizePostMessage(message).replace(DANGLING_CTA_RE, "").trim();
  if (!link) return text;

  if (WHATSAPP_URL_RE.test(text)) {
    WHATSAPP_URL_RE.lastIndex = 0;
    text = text.replace(WHATSAPP_URL_RE, link);
  } else if (!new RegExp(`\\b${link.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(text)) {
    text = text.trim() ? `${text.trim()}\n\n${DEFAULT_WHATSAPP_CTA}: ${link}` : `${DEFAULT_WHATSAPP_CTA}: ${link}`;
  }
  return text.replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * Normalise a hashtag list: no bare words, no "##", no duplicates.
 *
 * Also splits an entry that still holds a whole line of tags — the owner types
 * them space-separated with no "#" and no commas, and if a path ever hands us
 * one such string the whitespace strip below would glue them into a single
 * invalid tag. Splitting first turns the line back into real tags.
 */
export function normalizeHashtagList(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== "string") continue;
    for (const piece of raw.split(/[\s,]+/)) {
      const cleaned = piece.replace(/^#+/, "").replace(/[\s#]+/g, "").trim();
      if (!cleaned) continue;
      const tag = `#${cleaned}`;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
    }
  }
  return out;
}

/**
 * The single builder for a publishable post message: caption + hashtags + CTA,
 * with no JSON and exactly one real WhatsApp link.
 */
export function buildPostMessage(input: {
  caption?: string | null;
  hashtags?: unknown;
  cta?: string | null;
  whatsappLink?: string | null;
  productName?: string | null;
  /**
   * "tiktok" builds the TikTok variant: the SAME real WhatsApp link, with any
   * address the model invented stripped first so exactly one ships. Nothing is
   * appended after the link — no bio pointer, no platform-hopping line (the
   * owner's rule). "whatsapp" is every other lane.
   */
  ctaTarget?: "whatsapp" | "tiktok";
}): string {
  const tiktok = input.ctaTarget === "tiktok";
  const link = input.whatsappLink ?? null;

  // captionFromModelOutput (not a bare sanitize) so a caption that still holds
  // a model payload contributes its real "caption" string instead of being
  // wiped out and replaced by the generic fallback.
  let caption = captionFromModelOutput(input.caption);
  if (!caption) caption = fallbackCaption(input.productName);
  // A TikTok caption never carries a SECOND WhatsApp address the model
  // invented — the real wa.me link below is the only one that ships.
  if (tiktok) caption = stripWhatsappUrls(caption);

  const hashtags = normalizeHashtagList(input.hashtags);

  let cta = captionFromModelOutput(input.cta);
  if (tiktok) cta = stripWhatsappUrls(cta).trim() || DEFAULT_DM_CTA;
  if (cta && link) {
    cta = applyRealWhatsappLink(cta, link);
  } else if (cta) {
    // No number on file — a CTA that promises a link is a broken promise.
    cta = "";
  }

  const blocks = [caption, hashtags.join(" "), cta].filter(Boolean);
  let message = blocks.join("\n\n");
  if (link) message = applyRealWhatsappLink(message, link);
  // NOTHING is appended after the link. META AND TIKTOK: no platform-hopping
  // copy, no "check the bio" — the post carries the real wa.me link with the
  // written order message, and that is the only CTA a customer needs.
  return message.trim();
}

/** Never ship an empty post: a plain, honest product line is the floor. */
export function fallbackCaption(productName?: string | null): string {
  const name = (productName ?? "").trim();
  return name
    ? `${name} — ask us how it can work for you.`
    : "Ask us how it can work for you.";
}

/**
 * Salvage usable prose out of a model response that would not parse. Returns
 * "" when the response carries no human copy at all, so the caller falls back
 * instead of publishing the raw payload.
 */
export function captionFromModelOutput(raw: string | null | undefined): string {
  if (typeof raw !== "string") return "";
  const parsed = extractJsonObject<{ caption?: unknown; text?: unknown }>(raw);
  if (parsed) {
    const value = typeof parsed.caption === "string" ? parsed.caption : parsed.text;
    if (typeof value === "string" && value.trim()) return sanitizePostMessage(value);
    return "";
  }
  // Not JSON. A fenced block that is NOT json holds real copy — unwrap it
  // rather than deleting the whole thing along with the fence.
  const fenced = raw.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  const cleaned = sanitizePostMessage(fenced ? fenced[1] : raw);
  if (!cleaned || looksLikeJsonPayload(cleaned)) return "";
  return cleaned;
}

/**
 * Tokens worth storing on a published post so comment webhooks can match them.
 * A live post URL (https://www.facebook.com/<id>) contributes its ID, never
 * "https:" or "www.facebook.com" — splitting a URL naively used to store the
 * scheme and the host as if they were post IDs.
 */
export function urlMatchTokens(url: string | null | undefined): string[] {
  if (typeof url !== "string" || !url.trim()) return [];
  const raw = url.trim();
  let path = raw;
  try {
    path = new URL(raw).pathname;
  } catch {
    // Not absolute — fall back to everything after the scheme.
    path = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  }
  return path
    .split("/")
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0)
    .filter((segment) => !/^https?:$/i.test(segment))
    // Route words are not post IDs: keep "DGx7Yk2ScAb" and
    // "107822965561794_1126768070332935", drop "p", "posts", "reel".
    .filter((segment) => /\d/.test(segment) || !/^[a-z]{1,8}$/.test(segment));
}