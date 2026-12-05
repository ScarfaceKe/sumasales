/**
 * FOLLOW-UP LADDER COPY + SCHEDULING POLICY (P1-9) and the LEARNED ORDER
 * (P1-11) — pure, dependency-free, unit-tested. Same split as
 * adRotationPolicy / postCopyPolicy / relevancePolicy: the rules live here so
 * a test can pin them without a Convex harness.
 *
 * P1-9 fixes three concrete bugs in the day+1/+3/+7 ladder:
 *
 *  1. GENERIC COPY. Each rung said something true about "the product" and
 *     nothing about THE product this person asked about, or what it costs.
 *     Every step now carries a product + price anchor built from the thread's
 *     own context, so the message reads like the salesperson remembers them.
 *
 *  2. THE THREE QUESTIONS EVERY KENYAN ASKS NEXT. Pay-on-delivery,
 *     countrywide delivery, and county timing (Nairobi same-day, upcountry
 *     24-48h). A ladder that answers those before the customer has to ask is
 *     the difference between "still deciding" and "send it".
 *
 *  3. A 1am CHAT SCHEDULING A 1am FOLLOW-UP. The delays are relative
 *     (now + 24h), so an evening comment produced an evening-midnight DM.
 *     The schedule is now clamped into 08:00-20:00 EAT AT SCHEDULE TIME —
 *     not only checked at send time — so the row itself never points at a
 *     sleeping customer.
 *
 * P1-11 is the second half: the three rungs used to be static for everybody.
 * We now record which step actually converted each product into a Case A, and
 * re-rank the rungs per product so the winning angle fires first.
 */

/** The ladder's three angles, indexed 0..2 (step 1/2/3 by default). */
export const STEP_ANGLES = [
  "gentle value reminder — share one NEW benefit or usage tip about THE PRODUCT below (not repeating earlier points), keep it light, end with one soft question",
  "honest reassurance — address the likely hesitation (price, side effects, does-it-work) in one warm line, then answer the three Kenyan next questions below so risk feels zero, ask if they'd like it arranged",
  "polite last check-in — one short friendly line: no pressure, stock or offer may change, they can reply anytime. Still name the product and its price, and still give delivery in one clause.",
] as const;

// ─── P1-9 (a) — EAT 08:00-20:00 send window, clamped at SCHEDULE time ───────

/** East Africa Time is UTC+3, year round — no DST, ever. */
export const EAT_OFFSET_MS = 3 * 60 * 60 * 1000;
/** Window open, EAT hour (inclusive). */
export const SEND_WINDOW_OPEN_EAT = 8;
/** Window close, EAT hour (exclusive) — 20:00 EAT is the last legal slot. */
export const SEND_WINDOW_CLOSE_EAT = 20;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Is this instant inside the 08:00-20:00 EAT follow-up window? */
export function isWithinEatSendWindow(ts: number): boolean {
  const h = new Date(ts + EAT_OFFSET_MS).getUTCHours();
  return h >= SEND_WINDOW_OPEN_EAT && h < SEND_WINDOW_CLOSE_EAT;
}

/**
 * Push a scheduled timestamp into the 08:00-20:00 EAT window WITHOUT ever
 * moving it earlier — a follow-up must not fire before its delay elapsed.
 *
 *   01:00 EAT → 08:00 EAT the same morning (never 1am)
 *   14:00 EAT → unchanged
 *   21:30 EAT → 08:00 EAT the next morning (never a late-night DM)
 */
export function clampToEatSendWindow(ts: number): number {
  const shifted = ts + EAT_OFFSET_MS;
  const d = new Date(shifted);
  const h = d.getUTCHours();
  if (h >= SEND_WINDOW_OPEN_EAT && h < SEND_WINDOW_CLOSE_EAT) return ts;
  // Midnight EAT of that same day, as an absolute ms value.
  const midnightEatMs = shifted - (h * HOUR_MS + d.getUTCMinutes() * 60_000 + d.getUTCSeconds() * 1000 + d.getUTCMilliseconds());
  const openToday = midnightEatMs + SEND_WINDOW_OPEN_EAT * HOUR_MS - EAT_OFFSET_MS;
  // Before the window → this morning's opening. After it → tomorrow's.
  return h < SEND_WINDOW_OPEN_EAT ? openToday : openToday + DAY_MS;
}

// ─── P1-9 (b) — the product + price anchor ───────────────────────────────────

/** Renders a catalogue price into the form a Kenyan customer recognises. */
export function formatKshPrice(price: string | null | undefined): string | null {
  const raw = (price ?? "").trim();
  if (!raw) return null;
  if (/ask|contact|on file|n\/a|^-$/i.test(raw)) return null;
  // Drop any currency prefix ("KSh", "KES", "K Sh") and keep the figure.
  const cleaned = raw.replace(/^(k\s?sh|kes|k\s?sh\.)\s*/i, "");
  const digits = cleaned.match(/\d[\d,]*(?:\.\d+)?/);
  if (!digits) return null;
  const bare = digits[0].replace(/,/g, "");
  const [int, dec] = bare.split(".");
  if (!int || int.length === 0) return null;
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `KSh ${dec ? `${grouped}.${dec}` : grouped}`;
}

/**
 * The per-step anchor line: the exact product, and its exact price when the
 * catalogue has one. `null` price is honest — the prompt then tells the model
 * to say "I'll confirm" rather than invent a figure (catalog rule).
 */
export function productAnchor(
  productName: string | undefined | null,
  price: string | null | undefined,
): string {
  const product = (productName ?? "").trim() || "the product";
  const ksh = formatKshPrice(price);
  return ksh ? `${product} at ${ksh}` : product;
}

// ─── P1-9 (c) — the three things Kenyans always ask next ─────────────────────

/**
 * Per-run copy for the three questions every Kenyan buyer asks before paying.
 * Deliberately split per rung: rung 1 removes the payment fear, rung 2 removes
 * the logistics fear, rung 3 stays light and only repeats what matters.
 * `countyTiming` is the honest delivery promise the distributor operates by.
 */
export const COUNTY_TIMING_DEFAULT = "Nairobi same-day, upcountry 24-48h";

export function kenyanNextQuestions(step: number, countyTiming: string = COUNTY_TIMING_DEFAULT): string {
  const timing = countyTiming || COUNTY_TIMING_DEFAULT;
  switch (step) {
    case 1:
      return (
        `MANDATORY FACTS TO WEAVE IN NATURALLY (not a list — one warm sentence): ` +
        `we deliver COUNTRYWIDE, and they pay on delivery (they see the parcel first, ` +
        `then pay — Lipa na M-Pesa on the spot). ${timing}.`
      );
    case 2:
      return (
        `MANDATORY FACTS TO WEAVE IN NATURALLY: pay on delivery removes all risk for them, ` +
        `and they can Lipa na M-Pesa when the parcel arrives — delivery is COUNTRYWIDE ` +
        `with county timing — ${timing}. One line, not a paragraph.`
      );
    default:
      return (
        `IF IT FITS IN ONE CLAUSE: countrywide delivery, pay on delivery, ${timing}. ` +
        `Never turn the last check-in into a brochure.`
      );
  }
}

/** Full instruction block for one rung — anchor + Kenyan facts + angle. */
export function buildStepBrief(opts: {
  step: number;
  productName?: string | null;
  price?: string | null;
  countyTiming?: string;
}): string {
  const step = Math.min(3, Math.max(1, opts.step));
  return (
    `ANGLE: ${STEP_ANGLES[step - 1]}\n` +
    `PRODUCT THEY ASKED ABOUT: ${productAnchor(opts.productName, opts.price)}\n` +
    kenyanNextQuestions(step, opts.countyTiming)
  );
}

// ─── P1-11 — teach the ladder what worked ────────────────────────────────────

export type LadderStat = { sent: number; converted: number };

/**
 * Laplace-smoothed conversion rate for one rung. The prior (4 sends, 1
 * conversion ≈ 25%) keeps a rung's rate honest without letting one lucky
 * close look like a pattern.
 */
export function rungScore(stat: LadderStat | undefined): number {
  const sent = (stat?.sent ?? 0) + 4;
  const converted = (stat?.converted ?? 0) + 1;
  return converted / sent;
}

/**
 * A rung must have actually FIRED this many times before it gets a vote on
 * the order. Below that, its smoothed rate is pure prior — which is exactly
 * the default order — so one lucky close on one send can never reshuffle the
 * ladder a product has been running on for weeks.
 */
export const MIN_RUNG_SEND = 8;

/**
 * Rank the three rungs for THIS product: `order[0]` is the rung whose angle
 * historically converted the most people into Case A, and it becomes the
 * angle that fires at day+1. Ties keep the default order (1,2,3), so an
 * untouched product never churns — and with fewer than two rungs carrying
 * real volume we do not rank at all.
 */
export function orderLadder(stats: Partial<Record<number, LadderStat>>): number[] {
  const steps = [1, 2, 3];
  const eligible = steps.filter((s) => (stats[s]?.sent ?? 0) >= MIN_RUNG_SEND);
  if (eligible.length < 2) return steps; // not enough evidence → default order
  return [...steps].sort((a, b) => {
    const diff = rungScore(stats[b]) - rungScore(stats[a]);
    if (diff !== 0) return diff;
    return a - b; // tie → the default order wins
  });
}

/**
 * Which ANGLE fires in ladder slot `slot` (1..3) given the learned order.
 * `order` comes from `orderLadder`; the default is the identity order, so a
 * caller with no stats behaves exactly as before P1-11.
 */
export function angleIndexForSlot(slot: number, order: number[] | null | undefined): number {
  const s = Math.min(3, Math.max(1, slot));
  const step = order && order.length === 3 ? order[s - 1] : s;
  return Math.min(3, Math.max(1, step)) - 1;
}
