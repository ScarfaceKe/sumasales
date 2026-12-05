/**
 * ONE MESSAGE PER NUMBER PER WINDOW — the pure policy behind the idempotency
 * key every outbound WhatsApp carries.
 *
 * WHAT WENT WRONG (owner, 21 Oct): distributors got TWO or THREE identical
 * "good morning" digests, and the Monday report arrived as more than one
 * message saying the same thing.
 *
 * ROOT CAUSE, measured on the live deployment: the bridge sends ONE message
 * at a time with a 3–9s human-like gap, and `/send` only answers when ITS
 * message has actually gone out. A digest run schedules a send for every
 * distributor at once, so the 5th–11th requests each wait behind several
 * earlier sends — longer than the router's 12s HTTP timeout. Convex saw a
 * timeout (ok:false), the retry ladder re-sent the SAME body, and because the
 * first job had already left the bridge's queue the bridge's pending-only
 * dedupe could not catch the copy. Three attempts → up to three identical
 * good mornings.
 *
 * THE FIX: every scheduled message carries a deterministic key —
 * `<number>:<family>:<slot>` — and the key is what dedupe runs on:
 *
 *   • the bridge refuses to deliver a key it has already sent (persisted, so
 *     a restart does not forget), and
 *   • a retry of the same window resolves as "already delivered" instead of
 *     becoming a second message.
 *
 * SLOTS (all Nairobi wall-clock, UTC+3 year-round):
 *   • digest / closing_digest → the 3-hour WINDOW (06, 09, 12, 15, 21). The
 *     06:00 slot IS the good morning and the 21:00 slot IS the goodnight, so
 *     each number gets exactly one of each per day — and exactly one message
 *     per 3-hour interval.
 *   • the Monday reports (weekly_report, upgrade_pitch, trial_weekly_report,
 *     monday_report) → the WEEK. Every Monday path shares this slot, so a
 *     distributor can never receive two different "Monday reports".
 *   • everything else → the DAY, so a notice that gets scheduled twice (or
 *     deferred out of quiet hours three times) still lands once.
 *
 * Kept pure and dependency-free so the whole rule is unit-testable without a
 * deployment, and additive: a send with no key behaves exactly as before.
 */

/** Nairobi is UTC+3 all year (no DST). */
export const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;

/**
 * WhatsApp-family buckets. The family — not the raw `kind` — decides the
 * slot, which is what makes two different code paths collide on purpose.
 */
export type OutboundFamily = "digest" | "monday" | "daily";

/** Kinds that are the 3-hour window reports (morning / interval / goodnight). */
const DIGEST_KINDS = new Set(["digest", "closing_digest"]);

/** Kinds that are "the Monday report" — ONE per distributor per week. */
const MONDAY_KINDS = new Set([
  "weekly_report",
  "upgrade_pitch",
  "trial_weekly_report",
  "monday_report",
]);

/**
 * Normalise a number exactly the way the bridge does (worker/whatsapp-bridge.mjs
 * `toJid`), so the key built here and the JID the bridge sends to can never
 * disagree about who the recipient is.
 */
export function normalizeWaDigits(phone: string): string {
  const digits = String(phone ?? "").replace(/[^0-9]/g, "");
  if (!digits) return "";
  return digits.startsWith("0")
    ? `254${digits.slice(1)}`
    : digits.startsWith("7") || digits.startsWith("1")
      ? `254${digits}`
      : digits;
}

function nairobi(ms: number): Date {
  return new Date(ms + NAIROBI_OFFSET_MS);
}

/** `2026-10-21` — the Nairobi calendar day `ms` falls on. */
export function nairobiDayKey(ms: number): string {
  const d = nairobi(ms);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate(),
  ).padStart(2, "0")}`;
}

/** `06` — the Nairobi hour `ms` falls in (zero-padded). */
export function nairobiHourKey(ms: number): string {
  return String(nairobi(ms).getUTCHours()).padStart(2, "0");
}

/** `2026-10-19` — the Nairobi date of the Monday that opened `ms`'s week. */
export function nairobiWeekKey(ms: number): string {
  const d = nairobi(ms);
  // getUTCDay: 0 = Sunday. A Sunday belongs to the week that opened 6 days
  // earlier, which is why the Monday reports can share one key all week.
  const day = d.getUTCDay();
  const back = day === 0 ? 6 : day - 1;
  const monday = new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back),
  );
  return `${monday.getUTCFullYear()}-${String(monday.getUTCMonth() + 1).padStart(
    2,
    "0",
  )}-${String(monday.getUTCDate()).padStart(2, "0")}`;
}

/** Which dedupe family a message kind belongs to. */
export function outboundFamily(kind: string): OutboundFamily {
  const k = String(kind ?? "").trim().toLowerCase();
  if (DIGEST_KINDS.has(k)) return "digest";
  if (MONDAY_KINDS.has(k)) return "monday";
  return "daily";
}

/** The slot string for one kind at one moment (see the header table). */
export function outboundSlot(
  kind: string,
  now: number = Date.now(),
): string {
  const family = outboundFamily(kind);
  if (family === "digest") return `${nairobiDayKey(now)}T${nairobiHourKey(now)}`;
  if (family === "monday") return `w${nairobiWeekKey(now)}`;
  return `d${nairobiDayKey(now)}`;
}

/**
 * The idempotency key for one outbound message:
 *   `254712345678:digest:2026-10-21T06`
 *   `254712345678:monday:w2026-10-19`
 *   `254712345678:daily:d2026-10-21` (+ an optional caller tag)
 *
 * `tag` narrows the key when the caller legitimately sends several DIFFERENT
 * messages of one kind in a day (e.g. two different customers' restock
 * alerts): the tag makes them distinct, while a repeat of the SAME one still
 * collapses. Returns undefined for an unusable number — the caller then sends
 * keyless (the bridge rejects the JID anyway).
 */
export function outboundIdempotencyKey(
  phone: string,
  kind: string,
  now: number = Date.now(),
  tag?: string | null,
): string | undefined {
  const digits = normalizeWaDigits(phone);
  if (!digits) return undefined;
  const family = outboundFamily(kind);
  const base = `${digits}:${family}:${outboundSlot(kind, now)}`;
  const cleanTag = String(tag ?? "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "")
    .slice(0, 64);
  return cleanTag ? `${base}:${cleanTag}` : base;
}
