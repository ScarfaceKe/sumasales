/**
 * KENYAN SLANG / SHENG COMPREHENSION — OWNER'S RULE.
 *
 * The owner sells in Kenya. Customers do not write textbook Swahili on
 * Facebook comments, Instagram DMs or WhatsApp: they write SHENG and Kenyan
 * slang ("ushasoma" = educated, "hii kitu ina nguvu" = this thing is strong,
 * "bei ya mzunguko" = price of the cycle). The book writes formal Swahili,
 * so the book matcher never sees those words — the customer got silence on
 * the field and an off-topic answer in the engine.
 *
 * This file is the SLANG→MEANING layer, pure and testable:
 *   1. SLANG_CONDITIONS — everyday slang → the Main Book's condition page id.
 *      matchBookConditions() consumes it, so a slang message lands on the
 *      SAME book page and products as its formal equivalent. The BOOK stays
 *      the final authority; slang only fixes the UNDERSTANDING of the words.
 *   2. SLANG_BUY_INTENT — slang buying/interest signals for the relevance
 *      gate, so "nioneeshe bei" is never treated as noise on any lane.
 *   3. SLANG_GREETINGS — street greetings that deserve the same friendly
 *      welcome as "mambo".
 *   4. expandSlangToPlain() — one normalizer every lane can run so slang
 *      phrases reach the book matcher in a form it understands.
 *
 * NO slang term invents product facts. Slang maps to CONDITIONS; conditions
 * resolve to products ONLY through the book's own index.
 */

// ─── 1. Slang → book condition ───────────────────────────────────────────────
// bookId must match a RAW_INDEX id in mainBookKnowledge.ts. Phrases are
// matched on the same normalized text the book matcher uses (lowercase,
// punctuation collapsed). Both a slang term and its plain-Swahili/English
// reading are kept together so the mapping is auditable.

export const SLANG_CONDITIONS: Array<{ bookId: string; phrases: string[]; plain: string }> = [
  // Alcohol/drugs gone through the body — the book's alcoholism/smoking
  // recovery page. "Kiridy" = drank a lot, "ushaskia" slurs "ushaskia
  // hangover"-style complaints, "kukata mateso" = heavy drinking spree.
  {
    bookId: "alcoholism",
    phrases: [
      "kiridy", "kiridi", "nimekiridy", "kumeza kichwa",
      "kukata mateso", "amekata mateso", "kumeza sanity",
      "kuwa higher", "hangoover", "hangover kichwa",
      "meds za kubaridi", "kubaridi",
    ],
    plain: "Alcoholism / smoking recovery (Ulevi na uvutaji wa sigara)",
  },
  // Appetite gone — the book's anorexia/loss-of-appetite page.
  {
    bookId: "anorexia",
    phrases: ["hamu ya chakula haipo", "sili", "hasili", "hali chakula", "hakuli", "hali kitu", "hamu imetoweka"],
    plain: "Loss of appetite (Kukosa hamu ya chakula)",
  },
  // Acne/pimples — "chinuzi" is already formal book Swahili; Sheng adds
  // "mende" (never the insect here — face spots), "nzi/gote" dots, "breakout".
  {
    bookId: "acne",
    phrases: ["mende usoni", "mende kwa uso", "nzi usoni", "gote usoni", "uso una mende", "breakout", "break out", "pimples zimejaa", "rash ya uso"],
    plain: "Acne / pimples (Chinuzi)",
  },
  // Anaemia — low blood. "Damu chini", "mwenye damu kidogo", "kutokwa damu mingi".
  {
    bookId: "anaemia",
    phrases: ["damu chini", "damu kidogo", "ana damu kidogo", "ninadamu kidogo", "damu imepungua", "hanna damu"],
    plain: "Anaemia (Upungufu wa damu)",
  },
  // Arthritis/joints — Sheng wraps the formal "viungo" in street phrasing.
  {
    bookId: "arthritis",
    phrases: ["magoti yangu", "vishingo", "vishingo vinauma", "kama babu", "magoti kama za mzee", "bones zinauma", "joints zinauma"],
    plain: "Arthritis (Baridi ya viungo)",
  },
  // Asthma/breathing — "anapumua kwa maskio" = breathing with audible effort.
  {
    bookId: "asthma",
    phrases: ["kupumua kwa maskio", "napumua kwa maskio", "anapumua kwa maskio", "kupumua kwa mdomo", "anakaba", "kabagi", "hewa haitoshi"],
    plain: "Asthma (Pumu)",
  },
  // Bedwetting (children/women) — "kukojoa kitandani" formal; Sheng "kumwagilia".
  {
    bookId: "enuresis_women",
    phrases: ["kumwagilia kitanda", "anamwagilia kitanda", "namwagilia kitanda", "kumwagilia"],
    plain: "Bedwetting (Kukojoa kitandani)",
  },
  // Chest pain — "kifua" already mapped; Sheng "kifua inaingia", "kazongo".
  {
    bookId: "angina",
    phrases: ["kifua inaingia", "kinaingia kifua", "kazongo", "kifua kazongo"],
    plain: "Chest pains / angina (Kuziba mishipa ya moyo)",
  },
  // Cold/flu/cough — the most common Sheng health lane.
  {
    bookId: "cold_flu_cough",
    phrases: [
      "nina flu", "fluu", "nachoa", "anachoa", "choa", "kuchoa",
      "nimekaza kwake", "nikikaza", "kaza", "amenikaza",
      "kamata kamata", "nikikamata", "amenikamata", "kamati",
      "mafua mbaya", "mafua ya kutokwa", "kikohozi cha kawaida",
    ],
    plain: "Cold, flu, cough (Homa, mafua, kikohozi)",
  },
  // Constipation — "choo kinakera" formal; Sheng "hana choo" / "sifeee" /
  // "nimefungwa". Careful: "hana choo" is already in the natural layer.
  {
    bookId: "constipation",
    phrases: ["nimefungwa", "amefungwa", "choo imefungwa", "sifee", "hana mkojo", "tumbo imefungwa", "hachoo"],
    plain: "Constipation (Kutopata choo)",
  },
  // Diabetes — "sukari" street shorthand is unambiguous with a possessive.
  {
    bookId: "diabetes",
    phrases: ["sukari kichwani", "sukari imepanda", "sukari imepungua", "ukesha sukari", "sukari nyingi mwilini", "kimwili kina sukari"],
    plain: "Diabetes (Kiwango cha sukari)",
  },
  // Diarrhoea — "kuhara" is THE street word (formal "kuharisha" only the
  // infinitive form many customers never write).
  {
    bookId: "diarrhoea",
    phrases: ["kuhara", "nahara", "anahara", "anaharisha", "ninahara", "kuingishana choo", "choo cha maji maji", "kufyeka"],
    plain: "Diarrhoea (Kuharisha)",
  },
  // Fatigue/weakness — "mwenye siagi" etc. Note "hauna nguvu" stays in the
  // natural layer; Sheng adds "amekaa kama mzima", "hanna nguvu kabisa".
  {
    bookId: "fatigue",
    phrases: ["hanna nguvu", "sina nguvu kabisa", "amekaa kama mzima", "mwili uko chini", "siagi", "hanna siagi", "uchovu wa mtaani"],
    plain: "Fatigue (Uchovu wa mwili)",
  },
  // Women's period problems — Sheng wraps "hedi" (period). These go to the
  // menstrual page, NOT the infertility page: "hedi zangu zinauma" is period
  // pain, and naming it infertility would be both wrong and frightening.
  {
    bookId: "menstrual_disorders",
    phrases: ["hedi", "hedhi", "hedi zangu", "hedi na maumivu", "siku za mwezi", "siku zangu", "mwezi wangu"],
    plain: "Menstrual problems (Matatizo ya hedhi)",
  },
  // Goitre — Sheng keeps the formal "tezi".
  {
    bookId: "goiter",
    phrases: ["tezi kichwa", "kitu shingoni", "shingo imevimba"],
    plain: "Goiter (Tezi)",
  },
  // Herpes/STIs — careful, non-judgmental: Sheng "usraill" (from "rail"),
  // "ukimwi wa ngozi" is a common (incorrect but common) street label for
  // persistent skin infections; it must land on the skin-infection page,
  // NEVER on the HIV page.
  {
    bookId: "herpes",
    phrases: ["usraill", "usarail", "usirail", "donda la pembe", "vidonda vya pembe", "ukimwi wa ngozi"],
    plain: "Herpes simplex / persistent skin sores (Ugonjwa wa ngozi)",
  },
  // Memory/brain — "kichwa hakiki", "sahau haraka".
  {
    bookId: "alzheimers",
    phrases: ["kichwa hakiki", "kichwa haikiki", "sahau haraka", "anasahau haraka", "kisahau", "kichwa kimesahau", "pale kichwa"],
    plain: "Memory loss (Kukosa fahamu / kumbukumbu)",
  },
  // Migraine — Sheng "kichwa kinasema", "kichwa cha kusonga".
  {
    bookId: "migraine",
    phrases: ["kichwa kinasema", "kichwa kinapiga mto", "kichwa kinasonga", "kichwa cha kuzunguka", "kipandauso"],
    plain: "Migraine (Kipandauso)",
  },
  // Malaria — "mbu" (mosquito) illness in street speech.
  {
    bookId: "malaria",
    phrases: ["mbu", "homa ya mbu", "nimengatwa mbu", "amenogatwa mbu", "mbu ilanigata", "homa ya kawaida mbu"],
    plain: "Malaria (Homa ya malaria)",
  },
  // Acid/stomach burn — "kiungulia" formal; Sheng "kiwasha kifuani" /
  // "asidi nyingi".
  {
    bookId: "heartburn",
    phrases: ["asidi nyingi", "asidi mwilini", "kiwasha kifuani", "maji asidi", "kichungululu"],
    plain: "Heartburn (Kiungulia)",
  },
  // Intestinal parasites — "minyoo" is the common word for worms.
  {
    bookId: "intestinal_parasite",
    phrases: ["minyoo", "ana minyoo", "nina minyoo", "minyoo tumboni", "kichocho", "ana kichocho", "tumbo la minyoo"],
    plain: "Intestinal parasites (Kichocho cha tumbo)",
  },
  // Kidney — "figo" formal; Sheng "kidini" (corruption), "maji mwilini mengi".
  {
    bookId: "kidney_disease",
    phrases: ["kidini", "figo zangu", "figo inauma", "maji mwilini mengi", "vimba za maji"],
    plain: "Chronic kidney disease (Ugonjwa wa figo)",
  },
  // Impotence/male performance — street phrasing, answer stays respectful.
  {
    bookId: "impotence",
    phrases: ["nguvu za kiume", "nguvu za kitandani", "sijabojoa", "hashindwi", "kitandani hana nguvu", "chini kabisa kitandani"],
    plain: "Impotence / male performance (Kukosa nguvu za kiume)",
  },
  // Sleep problems — "somalanga usiku" = staring at the ceiling all night.
  {
    bookId: "sleep_support",
    phrases: ["somalanga usiku", "husoma usiku", "usingizi umenitoka", "usingizi haukui", "napata usingizi shida", "meh wota usingizi"],
    plain: "Sleep support (Kusaidia usingizi)",
  },
  // Sore throat — "koo" street forms.
  {
    bookId: "sore_throat",
    phrases: ["koo linauma", "koo inauma", "umwa koo", "inakera koo", "koo kali"],
    plain: "Sore throat (Kuchubuka koo)",
  },
  // Skin problems generally (eczema page) — "ngozi" street wrapping.
  {
    bookId: "eczema",
    phrases: ["ngozi kuhara", "mwasho mwilini", "inawasha vibaya", "ngozi inachubua", "ngozi kali"],
    plain: "Eczema / skin trouble (Ugonjwa wa ngozi)",
  },
  // Stroke recovery — Sheng "mgonjwa wa kiharusi" wrapping.
  {
    bookId: "stroke",
    phrases: ["kiharusi", "husaru", "pembeni imelema", "mwili umekatika", "uliolema"],
    plain: "Stroke recovery (Kiharusi)",
  },
  // Typhoid — "matumbo" formal; Sheng "homa ya tumbo".
  {
    bookId: "typhoid",
    phrases: ["homa ya tumbo", "tumbo la homa", "matumbo yangu", "homa matumbo"],
    plain: "Typhoid fever (Homa ya matumbo)",
  },
  // Weight/appetite loss — the anorexia page also carries "amenyonda".
  {
    bookId: "anorexia",
    phrases: ["amenyonda", "namyonda", "nimeyonda", "kuonya", "hana mwili", "mwili umeisha"],
    plain: "Weight loss / loss of appetite (Kukosa hamu ya chakula)",
  },
];

// ─── 2a. Slang BUYING intent (wants the product — may fire DM pipelines) ────
// STRICTLY want-to-buy / transactional wording: price asks, availability,
// delivery/payment. These may start a paid DM journey, exactly like the
// English intents "how do I get" and "where can I buy" already do.
// Results/doubt/benefit QUESTIONS live in SLANG_PRODUCT_INTEREST below —
// they are real interest but must never fire a buying pipeline on their own
// ("hii inafanyaje kazi" is a browsing question, not a purchase).

export const SLANG_BUY_INTENT: string[] = [
  "nioneeshe", "nionesh", "nionyeshe", "show me",
  "bei gani", "bei ya", "bei ngapi", "ngapi", "pesa ngapi",
  "nataka", "nahitaji", "naomba", "nitumie", "nitume", "nitumieni",
  "niletee", "kuletea", "leta", "nilete", "mnaletea",
  "weka kando", "weka aside", "nibakie", "nadhulumiwa",
  "inapatikana", "ipo", "iko wapi", "wapi", "naweza pata",
  "naweza kupata", "naweza kuipata", "ninapataje", "nipate",
  "nitiaje", "nitia", "kuchukua aje", "nachukua aje", "nitumiaje",
  "deliver", "nidelivered", "nideliveriwe", "nideliverie",
  "mpesa", "till number", "pochi la biashara", "paybill",
  "how much", "how do i get", "how do i buy", "can i get",
  "kwanza nianzie", "nianzie", "dm price", "inbox price",
];

// ─── 2b. Slang PRODUCT INTEREST (talking about the product — never buy-fire)
// The customer is asking about results, side effects, benefits or usage —
// genuine product conversation that must pass the relevance gate and get an
// answer, but that must NOT by itself start a buying pipeline. Mirrors how
// the existing keyword lanes treat "does it work" / "side effects" as their
// own stage, distinct from want-to-buy.

export const SLANG_PRODUCT_INTEREST: string[] = [
  "inafanyaje kazi", "inafanya kazi", "nafanyaje", "kazi kweli",
  "inaresa", "sidhani", "inaresaga", "inaresaka",
  "nimesoma", "ushasoma", "ushasom", "wasee wamesoma",
  "faida", "faida zake", "manufaa",
  "madhara", "side effects zake", "ina side effects",
  "dawa ya", "dawa yake", "hii dawa", "gawi dawa",
  "mnieleze", "eleza", "nizidi kujua",
  "more info", "mtumishe info", "nitumie details",
  "inbox", "tuma dm", "dm nikuulize",
];

// ─── 3. Street greetings (same welcome as "mambo") ───────────────────────────
// Matched after normalization: apostrophes stripped, punctuation collapsed.

export const SLANG_GREETINGS: string[] = [
  "niaje", "niaje msee", "niaje mresh", "vipi", "vipi msee", "vipi mdomo",
  "sasa", "sasa msee", "sema", "sema wasee", "sema msee", "sema ukweli",
  "mambo", "mambo vipi", "mambo poa", "poa", "fiti", "freshi", "mzuka",
  "hipa", "hipa msee", "ehh msee", "yoo", "yooo", "sasa bwana",
  "habari yako", "habari za mchana", "habari za jioni", "habari gani",
  "manze", "eih", "aya", "wemm", "niaje wasee",
];

// ─── 4. The normalizer every lane runs ───────────────────────────────────────

/** Normalized (lowercase, punctuation→space) form used for all matching. */
const normText = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();

/** A synonym that, when the customer writes it, must read as the plain word. */
type SlangToPlain = { slang: string; plain: string };

/**
 * Word-level slang→plain Swahili/English dictionary. Used by
 * expandSlangToPlain() so slang words inside a longer message reach the book
 * matcher in a form it understands. Whole-word swaps only — no substring
 * collisions ("mbu" must not rewrite "mbuzi").
 */
const SLANG_TO_PLAIN: SlangToPlain[] = [
  { slang: "sifee", plain: "nimefungwa" },          // constipated
  { slang: "hachoo", plain: "hana choo" },          // cannot pass stool
  { slang: "nahara", plain: "naharisha" },          // diarrhoea
  { slang: "ninahara", plain: "naharisha" },
  { slang: "anahara", plain: "anaharisha" },
  { slang: "kuhara", plain: "kuharisha" },
  { slang: "kufyeka", plain: "kuharisha" },
  { slang: "hanna", plain: "hauna" },               // "hauna nguvu"
  { slang: "meds", plain: "dawa" },
  { slang: "fluu", plain: "mafua" },
  { slang: "choa", plain: "kikohozi" },             // cough
  { slang: "nachoa", plain: "nina kikohozi" },
  { slang: "anachoa", plain: "ana kikohozi" },
  { slang: "kamata", plain: "homa" },               // caught a cold
  { slang: "nikikaza", plain: "nina homa" },
  { slang: "nimekaza", plain: "nina homa" },
  { slang: "amenikaza", plain: "nina homa" },
  { slang: "kaza", plain: "homa" },
  { slang: "kikaza", plain: "homa" },
  { slang: "sahau", plain: "kumbukumbu" },          // memory loss
  { slang: "somalanga usiku", plain: "hapati usingizi" },
  { slang: "husoma usiku", plain: "hapati usingizi" },
  { slang: "usingizi umenitoka", plain: "kukosa usingizi" },
  { slang: "minyoo", plain: "kichocho" },
  { slang: "kidini", plain: "figo" },
  { slang: "hedi", plain: "hedhi" },                // period
  { slang: "siku zangu", plain: "hedhi" },
  { slang: "mwezi wangu", plain: "hedhi" },
  { slang: "amenyonda", plain: "kupungua uzito" },
  { slang: "namyonda", plain: "kupungua uzito" },
  { slang: "nimeyonda", plain: "kupungua uzito" },
  { slang: "kuonya", plain: "kupungua uzito" },
  { slang: "husaru", plain: "kiharusi" },
  { slang: "donda la pembe", plain: "vidonda vya ngozi" },
  { slang: "usraill", plain: "vidonda vya ngozi" },
  { slang: "usarail", plain: "vidonda vya ngozi" },
  { slang: "usirail", plain: "vidonda vya ngozi" },
  { slang: "kiridy", plain: "ulevi" },
  { slang: "kiridi", plain: "ulevi" },
  { slang: "kubaridi", plain: "ulevi" },
  { slang: "hangover", plain: "kumaliza ulevi" },
  { slang: "mbu", plain: "malaria" },
  { slang: "matumbo", plain: "homa ya matumbo" },
  { slang: "tumbo la homa", plain: "homa ya matumbo" },
  { slang: "kichwa hakiki", plain: "kupoteza kumbukumbu" },
  { slang: "kichwa kinasema", plain: "kipandauso" },
  { slang: "asidi nyingi", plain: "kiungulia" },
  { slang: "kazongo", plain: "maumivu ya kifua" },
  { slang: "kifua inaingia", plain: "maumivu ya kifua" },
  { slang: "chini kabisa", plain: "kukosa nguvu" },
  { slang: "chini kabisa kitandani", plain: "kukosa nguvu za kiume" },
];

// Longest-first so "chini kabisa kitandani" wins over its own prefix.
const SORTED_SLANG_TO_PLAIN = [...SLANG_TO_PLAIN].sort(
  (a, b) => b.slang.length - a.slang.length,
);

/**
 * Rewrite well-known slang into the plain Swahili/English words the book's
 * natural-phrase layer already understands. Idempotent, whole-phrase swaps
 * only, longest match first. A message with no slang comes back unchanged;
 * a slang message comes back readable by matchBookConditions().
 */
export function expandSlangToPlain(message: string): string {
  const raw = message ?? "";
  if (!raw.trim()) return raw;
  // Collapse punctuation to spaces so multi-word slang matches reliably.
  const normed = normText(raw);
  // A message with NO slang must come back untouched (case, punctuation and
  // all): callers feed the result onward to question-shaped detectors and
  // price askers that read the original wording.
  const hit = SORTED_SLANG_TO_PLAIN.some(({ slang }) => normed.includes(normText(slang)));
  if (!hit) return raw;
  let out = normed;
  for (const { slang, plain } of SORTED_SLANG_TO_PLAIN) {
    const nSlang = normText(slang);
    const nPlain = normText(plain);
    // Whole-phrase boundary-safe replacement.
    const re = new RegExp(`(^|\\s)${nSlang.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$)`, "g");
    out = out.replace(re, (_m, p1) => `${p1}${nPlain}`);
  }
  return out;
}

/**
 * True when the message contains one of the table's slang condition phrases
 * — the book matcher consumes this to make slang naming of a condition
 * count as naming the condition (confidence "high").
 */
export function matchSlangConditions(message: string): Array<{
  bookId: string;
  plain: string;
  phrase: string;
}> {
  const normed = normText(message);
  if (!normed) return [];
  const out: Array<{ bookId: string; plain: string; phrase: string }> = [];
  for (const group of SLANG_CONDITIONS) {
    for (const phrase of group.phrases) {
      const n = normText(phrase);
      if (!n) continue;
      // Whole-phrase match on word boundaries.
      const re = new RegExp(`(^|\\s)${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\s|$)`, "i");
      if (re.test(normed)) {
        out.push({ bookId: group.bookId, plain: group.plain, phrase });
        break; // one hit per condition is enough
      }
    }
  }
  return out;
}

/**
 * True when the message carries slang BUYING intent — the want-to-buy net
 * that may fire DM pipelines ("nioneeshe bei", "weka kando", "nitumie").
 */
export function hasSlangBuyIntent(message: string, extraPhrases: readonly string[] = []): boolean {
  const normed = normText(message);
  if (!normed) return false;
  if (SLANG_BUY_INTENT.some((p) => normed.includes(normText(p)))) return true;
  return matchesExtraSlang(normed, extraPhrases);
}

/**
 * True when the message carries slang product INTEREST — results, side
 * effects, benefits, usage questions ("hii inafanyaje kazi", "ina madhara",
 * "ushasoma"). Gate-relevant but never a buying signal on its own.
 */
export function hasSlangProductInterest(message: string, extraPhrases: readonly string[] = []): boolean {
  const normed = normText(message);
  if (!normed) return false;
  if (SLANG_PRODUCT_INTEREST.some((p) => normed.includes(normText(p)))) return true;
  return matchesExtraSlang(normed, extraPhrases);
}

/**
 * HARVESTED PHRASES (P2-1): the weekly slang harvest promotes phrases this
 * corpus has never seen. They ride in as `extraPhrases` — never as edits to
 * the static lists — so the owner can reject a bad candidate without a code
 * change, and a rejected phrase stops matching immediately.
 */
function matchesExtraSlang(normed: string, extraPhrases: readonly string[]): boolean {
  for (const phrase of extraPhrases) {
    const n = normText(phrase);
    // 3+ characters: a 1-2 letter "slang" would match inside every word.
    if (n.length >= 3 && normed.includes(n)) return true;
  }
  return false;
}

/**
 * EVERYTHING this corpus already knows (P2-1). The weekly harvest diffs new
 * comment text against this set, so a candidate that reaches the review list
 * is genuinely new — never a phrase we already answer.
 */
export function knownSlangPhrases(): Set<string> {
  const out = new Set<string>();
  const push = (phrase: string) => {
    const n = normText(phrase);
    if (!n) return;
    out.add(n);
    // Every WORD of a known phrase is known vocabulary too: "niaje msee"
    // already proves "msee" is in the corpus, so the harvest must never
    // propose it as a new find.
    for (const word of n.split(" ")) {
      if (word.length >= 3) out.add(word);
    }
  };
  for (const group of SLANG_CONDITIONS) group.phrases.forEach(push);
  SLANG_BUY_INTENT.forEach(push);
  SLANG_PRODUCT_INTEREST.forEach(push);
  SLANG_GREETINGS.forEach(push);
  for (const { slang, plain } of SLANG_TO_PLAIN) {
    push(slang);
    push(plain);
  }
  return out;
}

/**
 * True when the message is a bare street greeting ("niaje", "sema", "poa")
 * — the field stays silent, the engine welcomes, exactly like "hello".
 */
export function isSlangBareGreeting(message: string): boolean {
  const normed = normText(message);
  if (!normed) return false;
  // 1–3 words, all of them greeting words.
  const words = normed.split(" ");
  if (words.length > 3) return false;
  const greetWords = new Set(SLANG_GREETINGS.flatMap((g) => normText(g).split(" ")));
  return words.every((w) => greetWords.has(w));
}
