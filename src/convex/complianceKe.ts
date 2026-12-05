/**
 * KENYA COMPLIANCE (P2) — "supports, never cures", made explicit in BOTH
 * languages, plus the price-honesty rule that mirrors the dosage rule.
 *
 * WHY THIS FILE EXISTS
 * The English rule already lived in `COMPLIANCE_KE` (regionalMarketing) and
 * in the AI prompts ("never claim to cure/treat"). Kenyan customers — and
 * therefore the AI, which mirrors the customer's language — write in Swahili
 * and Sheng. "Inaponya hii" / "hii hutibu" is exactly the same prohibited
 * claim as "this cures it", and until now no rule named it, so the model had
 * nothing to refuse with. This module is the single place that knows:
 *
 *   1. the banned cure-claim vocabulary, English AND Swahili,
 *   2. the PRICE HONESTY rule — a price that is not in the catalog gets
 *      "I'll confirm", exactly like a product marked "Dosage: NOT VERIFIED".
 *
 * Pure and dependency-free (same split as silencePolicy / followUpCopy /
 * relevancePolicy), so a test can pin the wording without a Convex harness.
 */

/**
 * Swahili / Sheng cure-claim vocabulary. These are claims, not neutral words:
 * "inaponya" = "it cures", "inatibu" = "it treats", "tiba"/"tibu" = treatment
 * offered as a product property. Never allowed in outbound copy.
 */
export const BANNED_CURE_CLAIMS_SW: readonly string[] = [
  "inaponya",
  "inatibu",
  "kuponya",
  "kutibu",
  "ponya",
  "utapona",
  "umepona",
  "utakapopona",
  "imeponya",
  "tiba",
  "tibu",
  "inasaidia kuponya",
  "inasaidia kutibu",
  "inaondoa ugonjwa",
  "dawa ya ugonjwa",
  "inaua maradhi",
];

/**
 * English cure-claim vocabulary — the same rule the owner already wrote in
 * `COMPLIANCE_KE.rules`, as matchable phrases. Deliberately phrase-shaped:
 * bare "cure" must NOT fire on the safe disclaimer the bot itself prints
 * ("…supplements from the Health Guide, not a cure") or on the seasonal
 * quote "Prevention is better than cure".
 */
export const BANNED_CURE_CLAIMS_EN: readonly string[] = [
  "cures",
  "cured",
  "cure for",
  "permanent cure",
  "100% cure",
  "treats",
  "treatment for",
  "heals",
  "healed",
  "heal you",
  "get cured",
  "reverses",
  "reverse the disease",
  "eliminates",
  "eradicates",
  "prevents disease",
  "prevents the",
];

/**
 * The rule text itself, appended to the comment-conduct block and to the
 * reply prompts so the model can quote it back to itself in either language.
 * `priceRule` mirrors the dosage-honesty rule one-for-one: NOT VERIFIED →
 * say you will confirm, never a guessed number.
 */
export const CURE_CLAIM_RULE = `CURE CLAIMS (STRICT — English AND Swahili): products are wellness, they
  SUPPORT the body — they never cure or treat a disease. Never write or say:
  cures / treats / heals / reverses / prevents a disease — nor their Swahili
  equivalents: inaponya, inatibu, kuponya, kutibu, ponya, tiba, tibu,
  "inaondoa ugonjwa", "dawa ya ugonjwa". Use "supports / helps maintain /
  boosts your natural …" — or "husaidia / inasaidia mwili".`;

export const PRICE_HONESTY_RULE = `PRICE HONESTY (same rule as dosage): if the price is NOT in the product
  catalog given to you, say you will confirm it — "ngoja nichukue bei kamili,
  nitakutumia" — NEVER state, repeat or estimate a figure you cannot see.
  An unverified price gets "confirm", exactly like "Dosage: NOT VERIFIED".`;

/** Is a price actually on file for this product context block? */
export function priceIsVerified(productContext: string | undefined | null): boolean {
  const ctx = productContext ?? "";
  // Same sentinel logic the escalation detector uses: a placeholder line
  // ("Price: ask distributor", "not on file", "Contact for pricing", or an
  // empty value) means the figure is NOT on file.
  return /Price:\s*(?!\s*$)(?!ask distributor|not on file|contact for pricing)\S/i.test(ctx);
}

/**
 * Does this outbound reply state a price the catalog does not carry?
 * The mirror image of the dosage-honesty check: the reply quotes a KSh figure
 * while the context block shows no verified price — the one thing the rule
 * above forbids. Pure; a guard or a test can call it on any drafted copy.
 */
export function statesUnverifiedPrice(opts: {
  reply: string;
  productContext?: string | null;
}): boolean {
  const reply = opts.reply ?? "";
  const mentionsFigure = /\b(?:k\s?sh|kes|ksh)\s?\.?\s*\d|\b\d{1,3}(?:,\d{3})+\b/i.test(reply);
  if (!mentionsFigure) return false;
  return !priceIsVerified(opts.productContext);
}

/**
 * True when the text carries a banned cure claim in either language.
 * Case-insensitive, word-bounded so "cures" never matches "ocures", and the
 * whole banned list is scanned — one pass per phrase, which is fine for the
 * short outbound copy this guards.
 */
export function hasCureClaim(text: string | undefined | null): boolean {
  const t = (text ?? "").toLowerCase();
  if (!t) return false;
  const words = t.replace(/[^\p{L}\p{N}\s%']/gu, " ");
  const padded = ` ${words.replace(/\s+/g, " ")} `;
  for (const phrase of [...BANNED_CURE_CLAIMS_SW, ...BANNED_CURE_CLAIMS_EN]) {
    if (padded.includes(` ${phrase} `)) return true;
    // Hyphen/percent variants ("100%-cure") collapse to spaces above; also
    // catch a phrase glued to punctuation that the strip turned into space.
    if (padded.includes(` ${phrase}`) && !/[a-z0-9]/.test(phrase.slice(-1))) return true;
  }
  return false;
}
