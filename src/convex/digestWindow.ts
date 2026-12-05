/**
 * WHATSAPP WINDOWS — the single source of truth for WHEN distributors hear
 * from Sumasales (owner's rules):
 *
 *  1. Lead digests: ONE merged message per distributor per window, only
 *     between 06:00 and 21:00 Nairobi time. At night NOTHING is sent —
 *     the AI keeps watching and replying 24/7, and every overnight lead is
 *     collected and reported in the 06:00 morning digest.
 *       • PREMIUM (and trials / Inner Circle): every 3-hour window
 *         (06:00, 09:00, 12:00, 15:00 Nairobi) PLUS one closing digest at
 *         21:00 carrying the 18:00–21:00 activity, which ends with the
 *         goodnight + the italic brand motto.
 *       • BASIC: cost-controlled 3 messages/day — 06:00 (everything the AI
 *         met overnight), 12:00 (06:00–12:00) and the 21:00 closing digest
 *         (12:00–21:00, also the goodnight). Each basic digest looks back
 *         far enough that the day is covered with no blind spot.
 *  2. Weekly report: Monday 08:00 Nairobi — a LEADLESS summary of what the
 *     AI did that week on the distributor's OWN connected platforms.
 *     Basic reports close with a premium upgrade teaser (A–E).
 *  3. Paid plans only: free users never receive any WhatsApp.
 *  4. All senders route through deferIfQuietHours() so no module can
 *     accidentally ping a distributor during the night.
 *
 * Nairobi is UTC+3 year-round (no DST), so:
 *   06:00 Nairobi = 03:00 UTC
 *   21:00 Nairobi = 18:00 UTC
 */

/** Earliest hour (inclusive, UTC) a WhatsApp may be sent. */
export const DIGEST_WINDOW_START_UTC = 3; // 06:00 Nairobi
/** Latest hour (exclusive, UTC) a WhatsApp may be sent. */
export const DIGEST_WINDOW_END_UTC = 18; // 21:00 Nairobi

/** Is `now` inside the allowed WhatsApp window (Nairobi 06:00–21:00)? */
export function isWithinDigestWindow(now: number = Date.now()): boolean {
  const hourUtc = new Date(now).getUTCHours();
  return hourUtc >= DIGEST_WINDOW_START_UTC && hourUtc < DIGEST_WINDOW_END_UTC;
}

/**
 * The digest crons run every 3 hours at :10 and :40 (offset avoids the :00
 * traffic spike of other daily crons). The PREMIUM thread lookback matches
 * the full cadence (180 min) so consecutive windows are EXACTLY continuous —
 * no blind spot where a customer's message goes unreported. (A thread active
 * right at a boundary may appear in two adjacent digests; that's a status
 * summary, not a notification, so a repeat line is harmless.)
 */
export const DIGEST_SLOT_MINUTES = 180; // full 3-hour cadence

/**
 * BASIC-PLAN PACING (cost-control rule): basic distributors get their day in
 * THREE messages — 06:00 (everything the AI met overnight), 12:00 (the
 * morning's leads) and the 21:00 closing digest (everything from 12:00 to
 * 21:00 — which doubles as their goodnight). Nairobi = UTC+3 year-round, so
 * the day anchors are 03:00 and 09:00 UTC; the 18:00 UTC closing digest is
 * shared with premium. Premium runs the full 3-hour cadence and is untouched
 * by this.
 */
export const BASIC_DIGEST_HOURS_UTC = [3, 9]; // 06:00, 12:00 Nairobi
/**
 * Each basic day-window covers the 6 hours since the previous basic message
 * (the 12:00 message collects 06:00–12:00; the 21:00 closing collects the
 * long stretch 12:00–21:00, see DIGEST_SLOT_MINUTES below).
 */
export const BASIC_LOOKBACK_MINUTES = 360;
/**
 * CLOSING DIGEST (21:00 Nairobi / 18:00 UTC) — the last message of the day
 * for every paid plan. Premium's collects the 18:00–21:00 gap; basic's
 * collects 12:00–21:00 (their third and final message, also the goodnight).
 * Both end with the goodnight + the italic brand motto.
 */
export const CLOSING_DIGEST_HOUR_UTC = 18; // 21:00 Nairobi

/**
 * How far back the 06:00 Nairobi morning digest collects. The window gate
 * SKIPS the 21:10 Nairobi run (past window end), so the last in-window run
 * is 18:10 Nairobi (15:10 UTC). For the windows to be CONTINUOUS the
 * morning run must reach back those 3 unreported evening hours PLUS the 9h
 * night (21:00 Nairobi → 06:00 Nairobi) = 12 hours. Everything the AI did
 * from 18:10 yesterday evening through the night is in the morning digest.
 */
export const OVERNIGHT_LOOKBACK_MINUTES = 12 * 60;

/** Is `now` (ms) inside one of the basic plan's day-time digest hours? */
export function isBasicDigestHour(now: number = Date.now()): boolean {
  return BASIC_DIGEST_HOURS_UTC.includes(new Date(now).getUTCHours());
}

/**
 * Plan-aware digest gating for the digest cron (owner's rules):
 *  - premium / trial / inner-circle: EVERY digest hour (03..18 UTC on the
 *    3-hour cadence) plus the 21:00 closing digest.
 *  - basic: only 06:00 and 12:00 Nairobi, plus the shared 21:00 closing
 *    digest — exactly 3 messages a day.
 *  - the `basicPlan` flag is computed by the caller; this helper just tells
 *    whether a given UTC hour may send.
 */
export function isDigestHourForPlan(
  now: number,
  basicPlan: boolean,
): boolean {
  const hour = new Date(now).getUTCHours();
  if (hour === CLOSING_DIGEST_HOUR_UTC) return true; // 21:00 closing — all paid plans
  if (basicPlan) return BASIC_DIGEST_HOURS_UTC.includes(hour);
  return hour >= DIGEST_WINDOW_START_UTC && hour < DIGEST_WINDOW_END_UTC && hour % 3 === 0;
}

/**
 * Start of the collection window for the digest run at `now` (ms).
 *
 * The 3-hour crons run at 03:00, 06:00, 09:00 … 18:00 UTC (= 06:00, 09:00,
 * … 21:00 Nairobi). The 03:00 UTC run is the MORNING digest — its job is to
 * report the whole night (21:00 Nairobi → 06:00 Nairobi), so it looks back
 * 9 hours. Every other run looks back the standard half-slot, which is
 * exactly the gap to the previous run, so no lead is reported twice and no
 * lead is skipped.
 *
 * `basicPlan=true` switches to the BASIC cadence: digests fire at 06:00 and
 * 12:00 Nairobi (6h lookbacks) — and the 18:00 UTC run becomes the closing
 * digest, collecting from 12:00 Nairobi (9 hours: the long afternoon+
 * evening stretch). The three basic windows cover the whole day with zero
 * blind spots.
 */
export function digestLookbackStart(
  now: number = Date.now(),
  basicPlan: boolean = false,
): number {
  const hourUtc = new Date(now).getUTCHours();
  const morningMinutes = OVERNIGHT_LOOKBACK_MINUTES * 60 * 1000;
  const slot = DIGEST_SLOT_MINUTES * 60 * 1000;
  const basicMinutes = BASIC_LOOKBACK_MINUTES * 60 * 1000;
  const isMorningDigest = hourUtc === DIGEST_WINDOW_START_UTC; // 03:00 UTC
  const isClosingDigest = hourUtc === CLOSING_DIGEST_HOUR_UTC; // 18:00 UTC
  if (basicPlan) {
    // Closing digest (basic) = 12:00 Nairobi → 21:00 Nairobi = 9 hours.
    if (isClosingDigest) return now - 9 * 60 * 60 * 1000;
    return now - (isMorningDigest ? morningMinutes : basicMinutes);
  }
  // Premium: standard 3h windows; the 21:00 closing carries the 18:00–21:00 gap.
  return now - (isMorningDigest ? morningMinutes : slot);
}/**
 * Human-readable label for the digest header, in NAIROBI time.
 * `basicPlan=true` renders the label from the basic windows (6h day windows,
 * 9h closing window), so the header always matches the content.
 */
export function digestWindowLabel(
  now: number = Date.now(),
  basicPlan: boolean = false,
): string {
  const start = new Date(digestLookbackStart(now, basicPlan));
  const end = new Date(now);
  // Nairobi = UTC+3 fixed, so shifting by 3h renders local wall-clock time.
  const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;
  const fmt = (d: Date) => {
    const shifted = new Date(d.getTime() + NAIROBI_OFFSET_MS);
    return `${shifted.getUTCHours().toString().padStart(2, "0")}:${shifted
      .getUTCMinutes()
      .toString().padStart(2, "0")}`;
  };
  const label = `${fmt(start)} – ${fmt(end)} Nairobi time`;
  // The morning digest says so — the distributor should know their AI worked
  // all night on their behalf.
  const hourUtc = new Date(now).getUTCHours();
  return hourUtc === DIGEST_WINDOW_START_UTC ? `${label} (overnight summary)` : label;
}

/**
 * How long (ms) until the next window opens (06:00 Nairobi). Used to defer
 * night-time sends instead of dropping them.
 */
export function msUntilWindowOpens(now: number = Date.now()): number {
  const d = new Date(now);
  const hourUtc = d.getUTCHours();
  if (hourUtc >= DIGEST_WINDOW_END_UTC) {
    // After 21:00 Nairobi → next 03:00 UTC is tomorrow.
    const next = Date.UTC(
      d.getUTCFullYear(),
      d.getUTCMonth(),
      d.getUTCDate() + 1,
      DIGEST_WINDOW_START_UTC,
      0,
      0,
      0,
    );
    return next - now;
  }
  // Before 06:00 Nairobi (00:00–02:59 UTC) → next 03:00 UTC is today.
  const next = Date.UTC(
    d.getUTCFullYear(),
    d.getUTCMonth(),
    d.getUTCDate(),
    DIGEST_WINDOW_START_UTC,
    0,
    0,
    0,
  );
  return next - now;
}

/**
 * Should a non-digest WhatsApp be sent at `now`?
 * During quiet hours the send is rescheduled to exactly 06:00 Nairobi
 * instead of disturbing the distributor at night.
 *
 * Digests don't use this (they gate on the window themselves) — this is for
 * subscription notices, dosage reminders, stock check-ins, etc.
 */
export function deferIfQuietHours(
  now: number = Date.now(),
): { defer: false } | { defer: true; runAfterMs: number } {
  if (isWithinDigestWindow(now)) return { defer: false };
  return { defer: true, runAfterMs: msUntilWindowOpens(now) };
}
