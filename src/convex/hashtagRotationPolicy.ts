/**
 * HASHTAG ROTATION — pure (non-Convex) policy.
 *
 * THE GAP THIS CLOSES. Every auto-scheduled post was written with
 * `withBrandHashtagsLast([])` — the same two brand tags, on every post, for
 * every product, forever. Instagram and TikTok both down-rank repetitive tag
 * sets, so a distributor's feed looked identical day to day and the tags
 * carried no discovery value at all.
 *
 * FOUR LAYERS, BLENDED PER POST:
 *   1. ALWAYS-ON  — the compulsory brand pair. Never rotated away.
 *   2. PRODUCT    — the product's own name plus its health cluster.
 *   3. DISCOVERY  — condition/disease tags a real customer would search, and
 *                   SPORTS tags for products that suit joints, recovery or
 *                   fitness. A joint supplement belongs under #RunningInjury
 *                   and #FootballRecovery, not just #JointPain.
 *   4. SEASONAL   — health awareness days (World Heart Day, World AIDS Day,
 *                   World Diabetes Day...) activated ONLY inside a short
 *                   window around their real date, and only for products that
 *                   genuinely relate to them. The owner's rule: tag the day,
 *                   but NEVER the day alone — a World Diabetes Day post still
 *                   carries its product and condition tags underneath.
 *
 * Rotation is deterministic: the same product on the same day yields the same
 * set (reproducible, testable, no post-to-post flicker), but consecutive days
 * and consecutive posts move through the pool instead of repeating it.
 */

/** Minimal product shape this policy needs. */
export interface RotationProduct {
  name?: string | undefined;
  category?: string | undefined;
  benefits?: string[] | undefined;
  keyIngredients?: string[] | undefined;
}

/** A health awareness day, with the window it is relevant in. */
export interface AwarenessDay {
  hashtag: string;
  /** 1-12. */
  month: number;
  /** 1-31. */
  day: number;
  /** Product signals that make this day relevant to us at all. */
  relatesTo: string[];
}

/**
 * Awareness days. `relatesTo` is matched against the product's name,
 * category, benefits and ingredients — so #WorldDiabetesDay only ever appears
 * on a diabetes-relevant product, never on an unrelated one.
 */
export const AWARENESS_DAYS: AwarenessDay[] = [
  { hashtag: "#WorldHeartDay", month: 9, day: 29, relatesTo: ["heart", "blood pressure", "cholesterol", "cardio"] },
  { hashtag: "#WorldAidsDay", month: 12, day: 1, relatesTo: ["immune", "immunity", "vitamin", "antioxidant"] },
  { hashtag: "#WorldDiabetesDay", month: 11, day: 14, relatesTo: ["diabetes", "blood sugar", "metabolic", "insulin"] },
  { hashtag: "#WorldCancerDay", month: 2, day: 4, relatesTo: ["immunity", "antioxidant", "immune", "detox"] },
  { hashtag: "#WorldMentalHealthDay", month: 10, day: 10, relatesTo: ["stress", "sleep", "anxiety", "calm", "mood", "focus"] },
  { hashtag: "#WorldOsteoporosisDay", month: 10, day: 20, relatesTo: ["bone", "calcium", "joint", "collagen", "vitamin d"] },
  { hashtag: "#WorldArthritisDay", month: 10, day: 12, relatesTo: ["joint", "arthritis", "arthritis pain", "inflammation", "mobility"] },
  { hashtag: "#WorldSightDay", month: 10, day: 8, relatesTo: ["eye", "vision", "sight", "carotenoid"] },
  { hashtag: "#WorldStrokeDay", month: 10, day: 29, relatesTo: ["blood pressure", "heart", "cholesterol", "circulation"] },
  { hashtag: "#WorldHepatitisDay", month: 7, day: 28, relatesTo: ["liver", "detox", "cleanse"] },
  { hashtag: "#WorldAlzheimersDay", month: 9, day: 21, relatesTo: ["brain", "memory", "focus", "concentration", "omega"] },
  { hashtag: "#WorldPharmacistsDay", month: 9, day: 25, relatesTo: ["medicine", "pharmacy", "supplement", "dosage"] },
  { hashtag: "#InternationalMensDay", month: 11, day: 19, relatesTo: ["men", "male", "man's", "mens", "prostate", "performance"] },
  { hashtag: "#InternationalWomensDay", month: 3, day: 8, relatesTo: ["women", "female", "hormone", "feminine", "womens"] },
  { hashtag: "#WorldSleepDay", month: 3, day: 18, relatesTo: ["sleep", "insomnia", "rest", "relaxation"] },
  { hashtag: "#WorldGutHealthDay", month: 5, day: 29, relatesTo: ["gut", "digest", "probiotic", "bloat", "constipation"] },
  { hashtag: "#WorldNutritionDay", month: 7, day: 20, relatesTo: ["nutrition", "vitamin", "diet", "mineral", "protein"] },
  { hashtag: "#WorldPhysicalActivityDay", month: 6, day: 21, relatesTo: ["fitness", "energy", "stamina", "workout", "sport", "muscle", "recovery"] },
];

/** Days of window either side of the date. Late is better than early. */
const AWARENESS_WINDOW_DAYS = 3;

/**
 * SPORTS / ACTIVITY TAGS. A joint, recovery or fitness product should be
 * findable by an athlete, not only by someone searching a symptom — this is
 * the layer that makes a supplement visible to the fitness crowd.
 */
const SPORTS_TAGS = [
  "#RunningInjury", "#FootballRecovery", "#BasketballRecovery", "#GymLife",
  "#FitnessJourney", "#SportsNutrition", "#MarathonTraining", "#athleteRecovery",
  "#InjuryRecovery", "#ActiveLifestyle", "#SportRecovery", "#StrengthTraining",
];

/** CONDITION TAGS — what a customer in pain actually types. */
const CONDITION_TAGS = [
  "#JointPain", "#ArthritisRelief", "#BackPain", "#MuscleSoreness", "#LowEnergy",
  "#PoorSleep", "#StressRelief", "#DigestiveIssues", "#Bloating", "#WeakImmunity",
  "#HighBloodPressure", "#HighCholesterol", "#WeightManagement", "#HairLoss",
  "#MenopauseSupport", "#PcosSupport", "#FertilitySupport", "#EyeStrain",
];

/** Sports tags only make sense for products that suit sport. */
const SPORTS_SIGNALS = [
  "joint", "arthritis", "muscle", "recovery", "fitness", "sport", "athlete",
  "energy", "stamina", "protein", "collagen", "bone", "mobility", "flexibility",
];

/**
 * RELEVANCE MAP — which product signals make each discovery tag honest.
 *
 * Without this, discovery tags were picked by rotation alone and a JOINT
 * product came out tagged #DigestiveIssues / #EyeStrain. Tags nobody searches
 * for that product are worse than no tags: they dilute reach and read as
 * spam. Every candidate is scored against the product before it can be chosen.
 */
const TAG_SIGNALS: Record<string, string[]> = {
  "#JointPain": ["joint", "arthritis", "knee", "back"],
  "#ArthritisRelief": ["arthritis", "joint", "inflammation"],
  "#BackPain": ["back", "spine", "lower back"],
  "#MuscleSoreness": ["muscle", "recovery", "soreness", "cramp"],
  "#LowEnergy": ["energy", "fatigue", "tired", "stamina"],
  "#PoorSleep": ["sleep", "insomnia", "tired"],
  "#StressRelief": ["stress", "anxiety", "calm", "mood"],
  "#DigestiveIssues": ["digest", "stomach", "bloat"],
  "#Bloating": ["bloat", "digest", "gas"],
  "#WeakImmunity": ["immune", "immunity", "cold", "flu"],
  "#HighBloodPressure": ["blood pressure", "hypertension", "cardio"],
  "#HighCholesterol": ["cholesterol", "lipid"],
  "#WeightManagement": ["weight", "slim", "fat", "obesity"],
  "#HairLoss": ["hair", "alopecia"],
  "#MenopauseSupport": ["menopause", "hormone", "estrogen"],
  "#PcosSupport": ["pcos", "hormone", "ovary"],
  "#FertilitySupport": ["fertility", "conceive", "egg", "sperm"],
  "#EyeStrain": ["eye", "vision", "sight"],
  // Sports layer — a joint or recovery product should be findable by athletes.
  "#RunningInjury": ["joint", "recovery", "knee", "sport", "fitness"],
  "#FootballRecovery": ["joint", "recovery", "muscle", "sport", "fitness"],
  "#BasketballRecovery": ["joint", "recovery", "knee", "sport"],
  "#GymLife": ["muscle", "protein", "fitness", "workout", "strength"],
  "#FitnessJourney": ["fitness", "workout", "sport", "energy"],
  "#SportsNutrition": ["protein", "sport", "athlete", "fitness", "recovery"],
  "#MarathonTraining": ["endurance", "stamina", "energy", "fitness"],
  "#athleteRecovery": ["recovery", "muscle", "sport", "athlete"],
  "#InjuryRecovery": ["recovery", "joint", "injury", "healing"],
  "#ActiveLifestyle": ["fitness", "sport", "active", "energy"],
  "#SportRecovery": ["recovery", "sport", "muscle", "joint"],
  "#StrengthTraining": ["muscle", "strength", "protein", "fitness"],
};

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function toTag(raw: string): string | null {
  const words = norm(raw).split(" ").filter((w) => w.length > 1);
  if (words.length === 0) return null;
  const camel = words.slice(0, 6).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("");
  return `#${camel}`;
}

function daysBetween(a: Date, b: Date): number {
  return Math.round((a.getTime() - b.getTime()) / 86_400_000);
}

/** The product's combined searchable text. */
function productHaystack(p: RotationProduct): string {
  return norm(
    [p?.name ?? "", p?.category ?? "", ...(p?.benefits ?? []), ...(p?.keyIngredients ?? [])].join(" "),
  );
}

/**
 * Awareness days in range right now — Nairobi wall clock, and ONLY inside the
 * window around the real date.
 */
export function activeAwarenessDays(now: number): AwarenessDay[] {
  // Nairobi is UTC+3 year-round.
  const nairobi = new Date(now + 3 * 60 * 60 * 1000);
  const y = nairobi.getUTCFullYear();
  return AWARENESS_DAYS.filter((d) => {
    for (const year of [y - 1, y, y + 1]) {
      const target = new Date(Date.UTC(year, d.month - 1, d.day));
      const delta = Math.abs(daysBetween(nairobi, target));
      if (delta <= AWARENESS_WINDOW_DAYS) return true;
    }
    return false;
  });
}

/**
 * Build the hashtag set for one post.
 *
 * `seed` drives rotation: pass a day number for a daily cadence, or a post
 * index for per-post variety. Same seed -> same tags (reproducible);
 * different seed -> a different slice of the pool (never repetitive).
 */
export function rotateHashtags(
  product: RotationProduct | null | undefined,
  now: number,
  seed: number,
  opts: { brand?: string[]; discoveryCount?: number } = {},
): string[] {
  const brand = opts.brand ?? [];
  const discoveryCount = opts.discoveryCount ?? 4;
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (t: string | null | undefined) => {
    if (!t) return;
    const tag = t.startsWith("#") ? t : `#${t}`;
    const key = tag.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(tag);
  };

  // 1. PRODUCT — its own name first, so the tag is always truthful.
  add(toTag(product?.name ?? ""));

  // 2. SEASONAL — awareness days in window AND relevant to this product.
  const hay = productHaystack(product ?? {});
  const active = activeAwarenessDays(now).filter((d) =>
    d.relatesTo.some((r) => hay.includes(norm(r))),
  );
  if (active.length > 0) {
    add(active[seed % active.length].hashtag);
  }

  // 3. DISCOVERY — relevance first, rotation second.
  // A tag is only a candidate if the product's own words justify it. The
  // sports layer opens up for products that genuinely suit sport. Only then
  // does the seed rotate the ORDER and pick among equally-relevant tags, so
  // consecutive days differ without any post ever carrying a tag that has
  // nothing to do with the product it is advertising.
  const sportsOk = SPORTS_SIGNALS.some((s) => hay.includes(s));
  const pool = sportsOk
    ? [...CONDITION_TAGS, ...SPORTS_TAGS]
    : [...CONDITION_TAGS];

  const scored = pool
    .map((tag) => {
      const signals = TAG_SIGNALS[tag] ?? [];
      const score = signals.reduce((n, s) => (hay.includes(norm(s)) ? n + 1 : n), 0);
      return { tag, score };
    })
    // Only tags the product actually justifies; a 0 is noise.
    .filter((t) => t.score > 0)
    .sort((a, b) => b.score - a.score);

  // Rotate WITHIN the top relevance band so neighbours vary but never drift
  // into irrelevance. The band shrinks as genuinely-relevant tags run out.
  const top = scored.filter((t) => t.score === scored[0]?.score).map((t) => t.tag);
  const rest = scored.filter((t) => t.score !== scored[0]?.score).map((t) => t.tag);
  const bandSize = Math.max(1, Math.min(top.length, discoveryCount));
  // Rotate on the NAIROBI DAY INDEX, not the raw timestamp: a timestamp seed
  // advances by 86_400_000 per day, which is divisible by every plausible band
  // size, so `seed % bandSize` never moved and consecutive days came out
  // identical. The day index advances by exactly 1, so the set genuinely turns
  // over while staying inside the relevant band.
  const dayIdx = nairobiDayIndex(now);
  const offset = (dayIdx + (Math.abs(Math.trunc(seed)) % bandSize)) % bandSize;

  for (let i = 0; i < bandSize; i++) add(top[(offset + i) % top.length]);
  for (const t of rest) {
    if (out.length - brand.length >= discoveryCount) break;
    add(t);
  }

  // 4. ALWAYS-ON brand tags last (the brand helper appends them anyway; this
  //    keeps the returned order meaningful for callers that render directly).
  for (const b of brand) add(b);

  return out;
}

/** Day index in Nairobi — the natural rotation seed for a daily cadence. */
export function nairobiDayIndex(now: number): number {
  return Math.floor((now + 3 * 60 * 60 * 1000) / 86_400_000);
}