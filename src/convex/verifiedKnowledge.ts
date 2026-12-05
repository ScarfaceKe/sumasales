/**
 * VERIFIED PRODUCT KNOWLEDGE — the only dosage and safety facts the AI is
 * allowed to quote.
 *
 * WHY THIS IS ITS OWN MODULE
 * --------------------------
 * It used to live inside `ai.ts`, where exactly one caller (the product
 * recommender) could reach it. The comment-reply and DM paths build their
 * knowledge base from `catalogContext.renderCatalog()`, which read the
 * `dosage` column straight out of the database — the column AI Sync fills in
 * by asking Gemini to recall the label. That produced a bot that quoted
 * invented dosages to customers with total confidence, while a table of 30
 * genuinely verified products sat unread in the same repository.
 *
 * Extracting it here means BOTH paths resolve facts through one lookup, and a
 * product absent from this table has no dosage to quote at all.
 *
 * SAFETY-CRITICAL: never add an entry unless the dosage is confirmed from
 * official material. A wrong dosage, or a wrong "safe for children" answer,
 * can genuinely harm a customer — that is not a rounding error, it is the
 * failure that ends a distributor relationship.
 */

export const VERIFIED_KNOWLEDGE: Record<string, { dosage: string; whenToUse: string; howToTake: string; safety: string[] }> = {
  "ArthroXtra": {
    dosage: "2 tablets twice daily (morning and evening — 4 tablets in total per day)",
    whenToUse: "with meals, morning and evening",
    howToTake: "swallow with water",
    safety: [
      "Do NOT use during pregnancy",
      "not for children",
      "avoid if allergic to shellfish (contains glucosamine)",
      "use consistently for at least 3 weeks for initial effects",
    ],
  },
  "Quad-Reishi": {
    dosage: "2 capsules daily",
    whenToUse: "in the morning; use consistently for at least 3 weeks",
    howToTake: "swallow with warm water, before or with food",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "consult a doctor if taking blood-thinning medication",
      "children under 12: only on professional advice",
    ],
  },
  "Pure & Broken Ganoderma Spores": {
    dosage: "2 capsules daily",
    whenToUse: "with meals",
    howToTake: "swallow with warm water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "consult a doctor if taking blood-thinning medication",
      "children under 12: only on professional advice",
    ],
  },
  "EyeHealth Formula": {
    dosage: "1 capsule daily",
    whenToUse: "with meals",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "consult a doctor if you have eye conditions",
    ],
  },
  "Femicalcium D3 Tablet": {
    dosage: "1-2 tablets daily",
    whenToUse: "with meals",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "consult a doctor if you have kidney problems or high blood calcium",
    ],
  },
  "GymEffect": {
    dosage: "2 capsules 30 minutes before workout",
    whenToUse: "before exercise",
    howToTake: "swallow with water",
    safety: [
      "not for children",
      "consult a doctor if you have heart conditions",
    ],
  },
  "Pure & Broken Ganoderma Spores Oil": {
    dosage: "1-2 capsules daily",
    whenToUse: "with meals",
    howToTake: "twist off the capsule head and squeeze the oil into the mouth or into water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "consult a doctor if taking blood-thinning medication",
    ],
  },
  "Refined Yunzhi Essence": {
    dosage: "2 capsules daily",
    whenToUse: "with meals",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "children: only on professional advice",
    ],
  },
  "NMN DUO RELEASE": {
    dosage: "1 tablet daily",
    whenToUse: "same time each day, morning preferred",
    howToTake: "swallow with water, with or without food",
    safety: [
      "not recommended during pregnancy or nursing",
      "adults only — not for children",
    ],
  },
  "NMN SHARP MIND": {
    dosage: "1 capsule daily",
    whenToUse: "in the morning",
    howToTake: "swallow with water",
    safety: [
      "not recommended during pregnancy or nursing",
      "adults only — not for children",
    ],
  },
  "ZaminoCal Plus": {
    dosage: "2 capsules daily",
    whenToUse: "with meals",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "consult a doctor if you have kidney problems or high blood calcium",
    ],
  },
  "ZaminoCal": {
    dosage: "2 capsules daily",
    whenToUse: "with meals",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "consult a doctor if you have kidney problems or high blood calcium",
    ],
  },
  "Cerebrain": {
    dosage: "2 tablets, 3 times daily",
    whenToUse: "after meals — morning, afternoon and evening",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "consult a doctor if taking blood-thinning medication (contains Ginkgo)",
      "children: only on professional advice",
    ],
  },
  "Probio 3+": {
    dosage: "adults: 1 sachet daily; children: 1 sachet daily under adult supervision",
    whenToUse: "with or after meals",
    howToTake: "mix into cool or room-temperature water or milk — never hot liquids (heat destroys the live cultures)",
    safety: [
      "generally well tolerated",
      "if on antibiotics, take at least 2 hours apart",
    ],
  },
  "ConstiRelax": {
    dosage: "1 sachet twice daily",
    whenToUse: "before meals",
    howToTake: "take directly from the sachet or mix with water; drink plenty of water during the day",
    safety: [
      "children: half the adult dose",
      "not recommended during pregnancy without medical advice",
      "stop use if diarrhea occurs",
    ],
  },
  "Feminergy": {
    dosage: "1 capsule daily",
    whenToUse: "30 minutes after a meal",
    howToTake: "swallow with water; do not exceed the recommended dose",
    safety: [
      "not recommended during pregnancy or nursing",
      "adults only",
    ],
  },
  "Relivin Tea": {
    dosage: "1 tea bag per cup, 1-2 cups daily",
    whenToUse: "any time of day; evening suits relaxation and sleep",
    howToTake: "steep in hot water for 5-7 minutes and drink warm",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "consult a doctor if taking blood pressure medication",
    ],
  },
  "Detoxilive": {
    dosage: "1-2 sachets daily",
    whenToUse: "in the morning before breakfast",
    howToTake: "mix with 150-200ml of water and drink",
    safety: [
      "not recommended during pregnancy or nursing",
      "consult a doctor if you have a liver condition or take regular medication",
    ],
  },
  "4 in 1 Ginseng Coffee": {
    dosage: "1 sachet per cup, 1-2 cups daily",
    whenToUse: "morning or early afternoon",
    howToTake: "mix with hot water, stir well and drink warm",
    safety: [
      "not for children",
      "contains caffeine — pregnant women and anyone sensitive to caffeine should limit use",
    ],
  },
  "4 in 1 Reishi Coffee": {
    dosage: "1 sachet per cup, 1-2 cups daily",
    whenToUse: "morning or early afternoon",
    howToTake: "mix with hot water, stir well and drink warm",
    safety: [
      "not for children",
      "contains caffeine — consult a doctor first if pregnant",
    ],
  },
  "4 in 1 Cordyceps Coffee": {
    dosage: "1 sachet per cup daily, or before workouts",
    whenToUse: "morning, or 30-60 minutes before exercise",
    howToTake: "mix with hot water, stir well and drink warm",
    safety: [
      "not for children",
      "contains caffeine — consult a doctor first if pregnant",
    ],
  },
  "GymEase Tea": {
    dosage: "1 tea bag per cup, 1-2 cups daily",
    whenToUse: "any time of day, preferably with meals",
    howToTake: "steep in hot water for 5-7 minutes and drink warm",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "consult a doctor if taking blood sugar medication",
    ],
  },
  "Femibiotics": {
    dosage: "1 capsule daily",
    whenToUse: "with or after meals",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "generally well tolerated",
    ],
  },
  "FemiVitamins Tablet": {
    dosage: "1 tablet daily",
    whenToUse: "with meals",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "do not exceed recommended dose",
    ],
  },
  "Sharp Vision Chewable Tablet": {
    dosage: "1 tablet daily",
    whenToUse: "with meals",
    howToTake: "chew thoroughly before swallowing",
    safety: [
      "suitable for children and adults",
      "consult a doctor for children under 4",
    ],
  },
  "Dr Cow Smart Gummies": {
    dosage: "2 gummies daily",
    whenToUse: "with meals",
    howToTake: "chew thoroughly",
    safety: [
      "for children aged 3 and above",
      "supervise young children while eating",
    ],
  },
  "YouthEver": {
    dosage: "1-2 capsules daily",
    whenToUse: "with meals",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "adults only",
    ],
  },
  "ProstatRelax": {
    dosage: "2 capsules daily",
    whenToUse: "with meals, morning and evening",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "adults only — not for children",
    ],
  },
  "Xpower Man Plus": {
    dosage: "2 capsules daily",
    whenToUse: "with meals",
    howToTake: "swallow with water",
    safety: [
      "consult a doctor first if pregnant or nursing",
      "adults only — not for children",
    ],
  },
  "Xpower Man Coffee": {
    dosage: "1 sachet per cup, 1 cup daily",
    whenToUse: "30 minutes before activity",
    howToTake: "mix with hot water, stir well and drink warm",
    safety: [
      "not for children",
      "contains caffeine — consult a doctor first if pregnant",
    ],
  },
};

/** Normalize product names so "Quad-Reishi" matches "Quad-Reishi Capsules™" */
export const normalizeProductName = (n: string): string =>
  n
    .toLowerCase()
    .replace(/[™®©]/g, "")
    .replace(/\b(capsules?|tablets?|soft ?gels?|sachets?|solution|oral|drink|powder|gummies|candy|tea|coffee)\b/g, "")
    .replace(/[^a-z0-9]/g, "");

/** Detect generic placeholder usage text that carries no real dosage info */
export const isPlaceholderText = (s?: string): boolean =>
  !s || /as directed|as advised|product label|packaging|follow the (dosage|usage)/i.test(s);

/**
 * A trailing flavour descriptor: the catalogue stores "Sharp Vision Chewable
 * Tablet Blueberry Flavour" while the table keys "Sharp Vision Chewable
 * Tablet". A flavour decorates a product; it does not make it a different
 * product — but a plain normalizer sees two different strings and the
 * verified entry silently stops answering for the product it was checked for.
 */
const FLAVOUR_SUFFIX =
  /\s*[-–—]?\s*(blueberry|strawberry|orange|lemon|vanilla|chocolate|mint|berry|apple|mango|pineapple|grape|peach|honey)\s*(flavou?r(ed)?)?\s*[-–—)]?\s*$/i;

export const getVerifiedKnowledge = (name: string) => {
  const target = normalizeProductName(name);
  for (const [alias, k] of Object.entries(VERIFIED_KNOWLEDGE)) {
    if (normalizeProductName(alias) === target) return k;
  }
  // Fallback only: stripping the flavour can never change an existing exact
  // match, it can only rescue a decorated name. An unknown product with a
  // flavour word stays unknown — see the guard test.
  const stripped = normalizeProductName(name.replace(FLAVOUR_SUFFIX, ""));
  if (stripped && stripped !== target) {
    for (const [alias, k] of Object.entries(VERIFIED_KNOWLEDGE)) {
      if (normalizeProductName(alias) === stripped) return k;
    }
  }
  return undefined;
};


/**
 * WHERE A PRODUCT'S DOSING FACTS CAME FROM.
 *
 * Two sources are quotable, and only two:
 *
 *   - the hand-checked table in this file, and
 *   - a product row the OWNER filled in (`knowledgeSource: "owner"`), which
 *     they read off a real label.
 *
 * `knowledgeSource: "ai"` is a Gemini guess and is never quotable, however
 * confident it looks. Absent means unknown provenance, which is treated as
 * unverified — so a brand-new product is silent by default and becomes
 * quotable the moment you type its dosage, with no code change.
 */
export type KnowledgeSource = "owner" | "ai" | "none";

/** The minimum a product row must carry to be quotable from owner input. */
export type OwnerKnowledge = {
  knowledgeSource?: KnowledgeSource;
  dosage?: string;
  usage?: string;
  whenToUse?: string;
  howToTake?: string;
  keyIngredients?: string[];
  childDosage?: string;
  isChildSafe?: boolean;
  childAgeRange?: string;
  contraindications?: string[];
  isPregnancySafe?: boolean;
  pregnancyNotes?: string;
};

/** Text that carries no real dosing information. */
const isGenericUsage = (s?: string): boolean =>
  !s || /^\s*$/.test(s) || /as directed|as advised|product label|packaging|enter manually|research failed|not found/i.test(s);

/**
 * The single place that decides whether a product's dosing facts may be
 * quoted. Every customer-facing path must go through this — that is the whole
 * point of having it, because the alternative is each path re-deciding whether
 * it trusts the row, and one of them will get it wrong.
 *
 * Owner input is only accepted when it is BOTH marked as owner-sourced AND
 * actually filled in: a row can be flagged "owner" while its dosage is still
 * an empty string or a leftover "AI: research failed" placeholder, and
 * quoting that would be worse than saying nothing.
 */
export function getQuotableKnowledge(name: string, row?: OwnerKnowledge) {
  const table = getVerifiedKnowledge(name);
  if (table) return { source: "table" as const, ...table };

  if (row?.knowledgeSource === "owner") {
    const hasDose = !isGenericUsage(row.dosage) || !isGenericUsage(row.usage);
    if (!hasDose) return undefined;
    const safety: string[] = [];
    if (row.isPregnancySafe === false) {
      safety.push(row.pregnancyNotes || "NOT recommended during pregnancy");
    } else {
      safety.push("consult a doctor if pregnant/nursing");
    }
    if (row.isChildSafe === false) {
      safety.push("not for children");
    } else if (!isGenericUsage(row.childDosage) && row.childDosage) {
      safety.push(`children: ${row.childDosage}`);
    } else if (row.childAgeRange) {
      safety.push(`children: confirm suitability for ages ${row.childAgeRange} with a pharmacist`);
    }
    for (const c of row.contraindications ?? []) {
      if (c && !/^\s*$/.test(c)) safety.push(`avoid if allergic to: ${c}`);
    }
    return {
      source: "owner" as const,
      // The owner's own words, only the fields they actually filled in. No
      // defaults are invented for a missing one.
      dosage: isGenericUsage(row.dosage) ? (row.usage ?? "") : row.dosage!,
      whenToUse: isGenericUsage(row.whenToUse) ? "" : row.whenToUse!,
      howToTake: isGenericUsage(row.howToTake) ? "" : row.howToTake!,
      safety,
    };
  }

  return undefined;
}
