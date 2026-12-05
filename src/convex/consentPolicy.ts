/**
 * CONSENT & RETENTION (P2-4) — Kenya Data Protection Act 2019.
 *
 * Sumasales is a DATA CONTROLLER for the phone numbers and locations it
 * collects in DMs. Two obligations, both auditors' first questions:
 *
 *  1. NOTICE AT COLLECTION. Every template that asks for a number carries
 *     the consent line: what the number is for, how long we keep it, and
 *     that "DELETE" erases it. A number the customer never saw a notice for
 *     is a number we cannot prove we were allowed to hold.
 *
 *  2. A RETENTION SCHEDULE, ENFORCED. Each PII-bearing table below names the
 *     field(s), the activity anchor and the days it may be held. After that
 *     the sweep either REDACTS the fields (row survives as an anonymised
 *     activity record — dashboards and counters keep working) or DELETES the
 *     row (when the row IS the PII, e.g. the phone-keyed ledger).
 *
 * The map is deliberately the same ownership shape as purgeTestData's
 * USER_OWNED_TABLES: retention and account deletion are two schedules over
 * one ownership model, and a test pins that every rule's table is also in
 * the purge map — a table that only one of the two knows about is a leak.
 *
 * Pure and dependency-free, so a test pins the schedule without a harness.
 */

// ─── 1. Notice at collection ────────────────────────────────────────────────

/**
 * The consent line, appended to every outbound ask for a phone number.
 * Short enough to sit inside a 640-char DM, bilingual because the ask is,
 * and specific on the three things a data subject must know: purpose,
 * retention, withdrawal.
 */
export const PHONE_CONSENT_NOTICE =
  "ℹ️ Namba yako ni kwa mawasiliano ya oda hii tu, kwa miezi 12 — " +
  'andika "DELETE" wakati wowote na tutaitondoa. (Your number is used only ' +
  "to contact you about this order, kept 12 months — reply DELETE any time " +
  "and we erase it. Kenya Data Protection Act 2019.)";

/** The ask, with the notice attached — one function, every template agrees. */
export function withConsentNotice(ask: string): string {
  return `${ask}\n\n${PHONE_CONSENT_NOTICE}`;
}

/** The consent stamp written when a number is captured (proof of notice). */
export function consentStamp(now: number = Date.now()): number {
  return now;
}

// ─── 2. The schedule ────────────────────────────────────────────────────────

/** Contact PII (phone/location) kept for 12 months from last activity. */
export const CONTACT_RETENTION_DAYS = 365;
/** Free-text message bodies (comment/DM copy) kept for 6 months. */
export const MESSAGE_TEXT_RETENTION_DAYS = 180;
/** Opt-out ledger: the ROW is suppression (kept forever), the text is not. */
export const OPT_OUT_TEXT_RETENTION_DAYS = 365;
/**
 * Payment records (M-Pesa receipts, amounts, references) are KEPT — financial
 * records under Kenyan tax law run 7 years, so the sweep never touches them.
 */
export const PAYMENT_RETENTION_DAYS = 7 * 365;

/** Has this anchor passed its retention deadline? */
export function isPastRetention(
  anchorMs: number | string | undefined | null,
  days: number,
  now: number = Date.now(),
): boolean {
  const ms = toMs(anchorMs);
  if (ms === null) return false; // no anchor → not provable → not deleted
  return now - ms > days * 24 * 60 * 60 * 1000;
}

/** Number | ISO string | undefined → epoch ms, or null when unparseable. */
export function toMs(value: number | string | undefined | null): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || !value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export type RetentionRule = {
  /** Table name (must also exist in purgeTestData's USER_OWNED_TABLES). */
  table: string;
  /** redact = clear `fields` and keep the row; delete = remove the row. */
  mode: "redact" | "delete";
  /** Fields cleared on redact (empty for delete). */
  fields: string[];
  /** The activity anchor: newest activity decides, not creation. */
  dayField: string;
  /** Preferred anchor for contact PII (falls back to `dayField`). */
  consentField?: string;
  days: number;
  why: string;
};

/**
 * THE SCHEDULE. Order matters only for readability — the sweep runs each
 * independently. Anchors are `updatedAt` / `createdAt` so an ACTIVE customer
 * is never redacted mid-conversation; only quiet rows age out.
 */
export const PII_RETENTION_RULES: readonly RetentionRule[] = [
  {
    table: "igInterestThreads",
    mode: "redact",
    fields: ["phone", "location"],
    dayField: "updatedAt",
    consentField: "phoneConsentAt",
    days: CONTACT_RETENTION_DAYS,
    why: "contact PII on comment/DM threads — 12 months from last activity",
  },
  {
    table: "leads",
    mode: "redact",
    fields: ["phone", "location"],
    dayField: "updatedAt",
    consentField: "phoneConsentAt",
    days: CONTACT_RETENTION_DAYS,
    why: "contact PII on forwarded leads — 12 months from last activity",
  },
  {
    table: "likeLeads",
    mode: "redact",
    fields: ["phone", "location"],
    dayField: "updatedAt",
    consentField: "phoneConsentAt",
    days: CONTACT_RETENTION_DAYS,
    why: "contact PII on like-led DM leads — 12 months from last activity",
  },
  {
    table: "followUpLedger",
    mode: "delete",
    fields: [],
    dayField: "updatedAt",
    days: CONTACT_RETENTION_DAYS,
    // The row IS the phone (its key), so it cannot be redacted in place.
    why: "phone-keyed follow-up ledger — row deleted 12 months after last send",
  },
  {
    table: "silencedComments",
    mode: "delete",
    fields: [],
    dayField: "createdAt",
    days: MESSAGE_TEXT_RETENTION_DAYS,
    why: "raw comment text held for the silence audit — 6 months",
  },
  {
    table: "contactOptOuts",
    mode: "redact",
    fields: ["message"],
    dayField: "createdAt",
    days: OPT_OUT_TEXT_RETENTION_DAYS,
    why: "opt-out ROW kept forever (suppression), its free text kept 12 months",
  },
  {
    table: "messengerConversations",
    mode: "delete",
    fields: [],
    dayField: "lastActivity",
    days: MESSAGE_TEXT_RETENTION_DAYS,
    why: "full DM transcripts — 6 months after last activity",
  },
];

/**
 * What the sweep clears on a redact: only fields that actually hold a value,
 * so a patch is never written for an already-clean row (and the sweep stays
 * idempotent — run it every day, touch nothing twice).
 */
export function redactPatch(
  rule: RetentionRule,
  row: Record<string, unknown>,
): Record<string, string | string[]> {
  const patch: Record<string, string | string[]> = {};
  for (const field of rule.fields) {
    const value = row[field];
    if (value === null || value === undefined || value === "") continue;
    // Validators here are v.optional(v.string()) — `null` is NOT valid, so a
    // cleared scalar becomes "" and a cleared array becomes []. The empty
    // value is also what every reader already treats as "no value".
    patch[field] = Array.isArray(value) ? [] : "";
  }
  return patch;
}

/** The anchor a rule actually uses (consent stamp when present). */
export function retentionAnchor(
  rule: RetentionRule,
  row: Record<string, unknown>,
): number | string | undefined | null {
  const consent = rule.consentField ? row[rule.consentField] : undefined;
  return (consent ?? row[rule.dayField]) as number | string | undefined | null;
}
