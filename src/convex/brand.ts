/**
 * BRAND VOICE — every distributor WhatsApp message speaks BF Suma's language.
 *
 * Owner's rules:
 *  - The motto opens the day: "BRIGHTER LIFE, BETTER FUTURE" comes FIRST,
 *    then the good morning, then the report.
 *  - The goodnight message ENDS with the motto — but flipped to the wish:
 *    "BRIGHTER MORNING, BETTER FUTURE" (we're wishing them a brighter
 *    morning tomorrow).
 *  - Day-time digests end with the motto in italics.
 *  - Kenyan holidays are acknowledged in the good-morning line.
 *  - The distributor is always addressed by their signup name — the same
 *    name the AI uses on the field (Facebook, Instagram, TikTok).
 */

export const BRAND_MOTTO = "BRIGHTER LIFE, BETTER FUTURE";
/** The goodnight variant — wishing a brighter morning, so it goes at the END. */
export const BRAND_MORNING_WISH = "BRIGHTER MORNING, BETTER FUTURE";

/** Nairobi is UTC+3 year-round — shift a timestamp to Nairobi wall-clock. */
function nairobiParts(now: number): { month: number; day: number } {
  const shifted = new Date(now + 3 * 60 * 60 * 1000);
  return { month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/**
 * Kenya's public holidays (fixed-date national observances). Variable-date
 * holidays (Easter, Eid) aren't listed — the AI never guesses.
 */
const KENYA_HOLIDAYS: Record<string, string> = {
  "1/1": "Happy New Year! 🎉 May this year bring you brighter life and a better future.",
  "5/1": "Happy Labour Day! 🛠️ Today we celebrate the hands that build Kenya.",
  "6/1": "Happy Madaraka Day! 🇰🇪 Celebrating the day Kenya attained internal self-rule.",
  "10/20": "Happy Mashujaa Day! 🇰🇪 Honouring our heroes — may their courage inspire your hustle.",
  "12/12": "Happy Jamhuri Day! 🇰🇪 Celebrating Kenya's independence in style.",
  "12/25": "Merry Christmas! 🎄 Wishing you and your family joy, peace and good health.",
  "12/26": "Happy Utamaduni Day! 🇰🇪 A quiet day to rest and celebrate our culture.",
};

/** Today's Kenyan holiday greeting, if any (Nairobi date). */
export function kenyanHolidayGreeting(now: number = Date.now()): string | undefined {
  const { month, day } = nairobiParts(now);
  return KENYA_HOLIDAYS[`${month}/${day}`];
}

/** First name of the distributor — the name their whole brand answers to. */
export function firstName(name: string | undefined | null): string {
  return (name || "").trim().split(/\s+/)[0] || "";
}

/**
 * Time-aware greeting (owner's rule): the message must match the hour it
 * ARRIVES. Nairobi is UTC+3, so shift and greet by local wall-clock:
 * morning before noon, afternoon till 5, evening after 5. A 9:00 PM closing
 * message must never open with "Good morning".
 */
export function daypartGreeting(now: number = Date.now()): { text: string; emoji: string } {
  const nairobiHour = new Date(now + 3 * 60 * 60 * 1000).getUTCHours();
  if (nairobiHour >= 5 && nairobiHour < 12) return { text: "Good morning", emoji: "☀️" };
  if (nairobiHour >= 12 && nairobiHour < 17) return { text: "Good afternoon", emoji: "🌤️" };
  return { text: "Good evening", emoji: "🌆" };
}

/**
 * The report opener: motto FIRST, then the TIME-CORRECT greeting, then (if
 * today is a Kenyan holiday) the holiday acknowledgement. The body follows.
 */
export function brandMorningHeader(name: string | undefined | null, now: number = Date.now()): string {
  const first = firstName(name);
  const { text, emoji } = daypartGreeting(now);
  const greeting = first ? `${text} ${first}!` : `${text}!`;
  const holiday = kenyanHolidayGreeting(now);
  let header = `✨ *${BRAND_MOTTO}* ✨\n${greeting} ${emoji}\n`;
  if (holiday) header += `${holiday}\n`;
  return header;
}

/** Italic motto footer for every day-time message. */
export function brandFooter(): string {
  return `\n_${BRAND_MOTTO}_`;
}

/**
 * The 21:00 Nairobi goodnight message. The motto wish comes at the END —
 * "BRIGHTER MORNING, BETTER FUTURE" — because we're speaking tomorrow's
 * promise, not today's.
 */
export function buildGoodnightMessage(name: string | undefined | null, now: number = Date.now()): string {
  const first = firstName(name);
  const address = first ? `${first}` : "there";
  const holiday = kenyanHolidayGreeting(now);
  const holidayLine = holiday ? `\n${holiday}` : "";
  return (
    `Hi ${address} 🌙\n` +
    `Your AI is signing off for the night — but it never stops: it keeps watching your posts, ` +
    `replying to every genuine customer, and collecting every lead. All of tonight's activity ` +
    `will be waiting in your 6:00 AM morning report ☀️` +
    holidayLine +
    `\n\nRest well — tomorrow we sell more. 🙏\n\n_${BRAND_MORNING_WISH}_`
  ).slice(0, 3800);
}

// ─── COMPULSORY BRAND HASHTAGS (owner's rule) ──────────────────────────────
// Every post the system publishes MUST carry #bfsuma and #bfsumakenya —
// exactly this lowercase spelling, always LAST in the hashtag block so the
// brand signs every post. Enforced server-side at every post-creation path.

export const BRAND_HASHTAGS = ["#bfsuma", "#bfsumakenya"] as const;

const BRAND_HASHTAG_SET = new Set<string>(
  BRAND_HASHTAGS.map((h) => h.toLowerCase()),
);

/**
 * True when the tag is one of the compulsory brand hashtags — any casing,
 * with or without the leading #.
 */
export function isBrandHashtag(tag: string): boolean {
  const normalized = tag.trim().toLowerCase();
  const withHash = normalized.startsWith("#") ? normalized : `#${normalized}`;
  return BRAND_HASHTAG_SET.has(withHash);
}

/**
 * Guarantees the two brand hashtags appear on a post: drops any existing
 * brand tags (any casing/#-format), de-duplicates, caps the remaining tags
 * under the limit, then appends the brand tags LAST.
 *
 * Used by every post-creation path (manual posts, AI-generated posts,
 * scheduled placeholders, video publishing, ad campaigns) so a post can
 * never go out without the brand signature.
 */
export function withBrandHashtagsLast(
  hashtags: readonly (string | undefined | null)[] | undefined | null,
  max = 12,
): string[] {
  const cleaned = (hashtags ?? [])
    .filter((h): h is string => typeof h === "string" && h.trim().length > 0)
    .map((h) => (h.startsWith("#") ? h.trim() : `#${h.trim()}`))
    .filter((h) => !BRAND_HASHTAG_SET.has(h.toLowerCase()));
  const seen = new Set<string>();
  const unique = cleaned.filter((h) => {
    const key = h.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const budget = Math.max(max - BRAND_HASHTAGS.length, 0);
  return [...unique.slice(0, budget), ...BRAND_HASHTAGS];
}
