/**
 * ENGINE ANSWER BRAIN — the single brain behind the Product Recommendation
 * Engine's instant answers.
 *
 * WHY THIS EXISTS
 * ---------------
 * The recommender's answer logic used to live inline inside the `ai.ts`
 * action, where it was untestable and had grown three bugs the owner caught
 * in live tests:
 *
 *   1. A safety question ("Can a pregnant woman take Ginseng Coffee?") was
 *      answered SALES-FIRST — "I recommend:" + price — with the pregnancy
 *      warning appended at the very END. The engine must FIRST understand
 *      and answer the safety question, then give product info.
 *   2. When the instant path had no match and Gemini failed (or no key),
 *      a hardcoded "1. NMN DUO RELEASE … 5. YouthEver" list was returned for
 *      ANY message — a head-ache question got an anti-aging product. This
 *      module has no fallback list: when nothing matches, it returns null
 *      and the caller either grounds Gemini properly or says it will check.
 *   3. Serious conditions (HIV/AIDS) got the off-topic decline. The book
 *      matcher now understands them (see mainBookKnowledge.ts) and this
 *      module answers with honest framing: name the condition, list the
 *      book's immunity-support pairings, never claim a cure.
 *
 * SWAHILI IS AN OWNER RULE: matching runs through the book's natural-phrase
 * layer ("anaumwa na kichwa" → the head-pain page), so a Swahili customer
 * gets the same grounded answer as an English one.
 *
 * This file is PURE (no Convex, no network, no env) so every contract here
 * is unit-testable — see engineBrain.test.ts.
 */

import {
  matchBookConditions,
  matchBookProductMentions,
  isSensitiveConditionId,
  resolveCatalogName,
} from "./mainBookKnowledge";
import {
  getQuotableKnowledge,
  normalizeProductName,
  type OwnerKnowledge,
} from "./verifiedKnowledge";
import { expandSlangToPlain } from "./slangKenya";
import { presentHealthGuide } from "./learnedAnswerPolicy";
import {
  MEDICAL_CONDITIONS,
  EXPANDED_FILLER_PRODUCTS,
} from "./medicalKnowledge";

/** The slice of a catalog product row the engine needs to answer. */
export type EngineProduct = OwnerKnowledge & {
  name: string;
  category: string;
  description: string;
  benefits: string[];
  usage: string;
  keyIngredients: string[];
  price?: string;
  faqs: Array<{ question: string; answer: string }>;
  supplementForm?: string;
};

export type EngineSignals = {
  pregnancy: boolean;
  child: boolean;
  allergy: boolean;
  severe: boolean;
};

// ─── Signal detection (same intent nets the engine always used) ─────────────

export function detectEngineSignals(message: string): EngineSignals {
  const m = message ?? "";
  // "i cant get pregnant" / "trying to get pregnant" are FERTILITY asks —
  // flagging them as a pregnancy would stamp a "for a pregnant/nursing
  // mother" warning onto a customer who is trying to conceive, not carrying
  // a child. The exclusion is deliberately tight: "can't I take this while
  // pregnant?" is still a pregnancy safety question and keeps its signal.
  const conceivingNotCarrying =
    /(?:can'?t|cannot|unable\s+to|trying\s+to)\s+(?:get\s+)?(?:my\s+)?(?:wife|partner|spouse|hubby\s+)?pregnan/i.test(m);
  return {
    pregnancy:
      /pregnan|nursing|breastfeed|expecting|mimba/i.test(m) && !conceivingNotCarrying,
    child: /\b(child|kid|children|kids|baby|son|daughter|toddler|infant|mtoto|watoto)\b/i.test(m),
    allergy: /allerg|allergy|allergic|sensitive|sensitivity/i.test(m),
    severe: /severe|serious|chronic|bad|terrible|awful|intense|extreme|worse/i.test(m),
  };
}

export type SafetyQuestionKind = "pregnancy" | "child" | "allergy";

/**
 * Detect the QUESTION BEHIND the message: is the customer really asking
 * whether something is safe for a sensitive group? "Can a pregnant woman
 * take Ginseng Coffee?" is not a buying request — it is a safety question
 * and must be answered as one, first, before any product information.
 */
export function detectSafetyQuestion(
  message: string,
  signals: EngineSignals = detectEngineSignals(message),
): { kind: SafetyQuestionKind } | null {
  const m = message ?? "";
  // Question-shaped: a question mark, or opens with a modal/auxiliary verb
  // (customers often skip the "?").
  const questionShaped =
    m.includes("?") ||
    /^\s*(can|could|should|may|might|would|will|is|are|do|does|did|has|have|had)\b/i.test(m);
  // Safety-shaped: good/safe/allowed/take/use/harmful vocabulary.
  const safetyShaped =
    /\b(good|safe|safety|okay|ok|fine|alright|allowed|suitable|recommended|recommendable|take|taking|use|using|harmful|bad|dangerous|risk|risky|affect|okay)\b/i.test(m);
  if (!questionShaped || !safetyShaped) return null;
  if (signals.pregnancy) return { kind: "pregnancy" };
  if (signals.child) return { kind: "child" };
  if (signals.allergy) return { kind: "allergy" };
  return null;
}

// ─── Product helpers ─────────────────────────────────────────────────────────

const makeFindProduct = (products: EngineProduct[]) => (name: string) => {
  const wanted = resolveCatalogName(name);
  const exact = products.find((p) => p.name.toLowerCase() === wanted.toLowerCase());
  if (exact) return exact;
  const target = normalizeProductName(wanted);
  return products.find((p) => normalizeProductName(p.name) === target);
};

function resolveMentionedProducts(message: string, products: EngineProduct[]): EngineProduct[] {
  const findProduct = makeFindProduct(products);
  const out: EngineProduct[] = [];
  const push = (p: EngineProduct | undefined) => {
    if (p && !out.some((x) => x.name === p.name)) out.push(p);
  };
  const normMsg = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  const msg = normMsg(message);
  const msgTight = msg.replace(/\s+/g, "");
  for (const name of matchBookProductMentions(message)) push(findProduct(name));
  // Any live catalog name counts too — spaced-out or not ("youth ever" →
  // YouthEver). Without this a bare product name only matched if the book
  // happened to teach it, and everything else fell through the engine.
  for (const p of products) {
    const n = normMsg(p.name);
    if (n.length < 4) continue;
    const t = n.replace(/\s+/g, "");
    if (msg.includes(n) || (t.length >= 4 && msgTight.includes(t))) push(p);
  }
  return out;
}

/** One entry per REAL product: two book spellings (or a condition filler)
 *  can resolve to the same catalogue row — listing it twice in one answer
 *  reads like a bug (the owner's liver answer showed Detoxilive twice). */
const resolvedKeyOf = (
  name: string,
  findProduct: (n: string) => EngineProduct | undefined,
): string => {
  const p = findProduct(name);
  return normalizeProductName(p ? p.name : name);
};

const dedupeByResolved = (
  names: string[],
  findProduct: (n: string) => EngineProduct | undefined,
): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    const key = resolvedKeyOf(name, findProduct);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
};

/**
 * The safety lines for ONE product: verified-table entries win; the row's
 * own pregnancy/child flags only ever make the answer MORE conservative.
 * Without any verified entry the honest floor is "confirm with a doctor" —
 * never a made-up clearance.
 */
function productSafetyLines(p: EngineProduct): string[] {
  const kb = getQuotableKnowledge(p.name, p);
  const safety: string[] = kb ? [...kb.safety] : [];
  if (p.isPregnancySafe === false) {
    if (!safety.some((s) => /pregnan/i.test(s))) safety.push("NOT recommended during pregnancy");
  }
  if (p.isChildSafe === false) {
    if (!safety.some((s) => /child/i.test(s))) safety.push("not for children");
  }
  if (!kb) {
    safety.push("consult a doctor if pregnant/nursing");
    safety.push("not established for children — confirm with a pharmacist before use");
  }
  return safety;
}

/** Price line the engine always shows when the catalog has one. */
const priceLine = (p: EngineProduct) =>
  p.price ? `Price: ${p.price}` : "Price: I'll confirm the current price for you right away";

/** Dosage line — verified figures only, honest placeholder otherwise. */
function dosageLine(p: EngineProduct): string {
  const kb = getQuotableKnowledge(p.name, p);
  return kb?.dosage
    ? `Dosage: ${kb.dosage}`
    : "Dosage: ⚠️ exact dosage not on file — confirm from the product label before use";
}

/**
 * The two-best-products detail block (verified dosage, safety, price) — the
 * same shape customers already know from the engine's answers.
 */
function productDetailsBlock(ranked: Array<{ name: string; reason: string }>, findProduct: (n: string) => EngineProduct | undefined): string {
  let out = "\nThese are the two BEST supplements for your situation:\n\n";
  ranked.slice(0, 2).forEach((r, i) => {
    const p = findProduct(r.name);
    const displayName = p ? p.name : r.name;
    out += `${i + 1}. ${displayName} — ${r.reason}\n`;
    if (p) {
      out += `${priceLine(p)}\n`;
      out += `${dosageLine(p)}\n`;
      const kb = getQuotableKnowledge(p.name, p);
      if (kb?.whenToUse) out += `When to take: ${kb.whenToUse}\n`;
      if (kb?.howToTake) out += `How to take: ${kb.howToTake}\n`;
      const safety = productSafetyLines(p);
      if (safety.length > 0) out += `Safety: ${safety.join("; ")}\n`;
    }
    out += "\n";
  });
  return out;
}

/** Shared warning suffix for pregnancy / child / severe signals. */
function signalSuffix(signals: EngineSignals): string {
  let s = "";
  if (signals.pregnancy) s += "\n\n⚠️ For a pregnant/nursing mother, confirm with a healthcare provider before starting any supplement.";
  if (signals.child) s += "\n\n⚠️ For a child, follow the child dosage on the label and confirm with a healthcare provider.";
  if (signals.severe) s += "\n\n⚠️ For severe or persistent symptoms, also consult a healthcare professional.";
  return s;
}

const whatsappLine = (link?: string) =>
  link ? `\n\nTo order or ask anything more, chat with us on WhatsApp: ${link}` : "";

// ─── FAIR ROTATION (owner's fairness rule) ──────────────────────────────────
// Every product the owner sells must get real exposure. When a condition has
// several book-sanctioned or condition-appropriate products, the FIRST one
// used to always win — the same products led every answer, every day, and
// the rest of the catalogue never showed. The candidate list is relevant in
// ANY order (all entries are book pairings / condition-matched), so the
// starting point rotates by day: today's #1 becomes tomorrow's #3, and over
// a few days every relevant product leads at least once.

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Pure rotation for tests: shift `list` forward by `day % list.length`.
 * A 1–2 item list is returned unchanged (nothing to rotate between).
 */
export function rotated<T>(list: T[], day: number): T[] {
  if (list.length <= 2) return list;
  const shift = ((day % list.length) + list.length) % list.length;
  return list.slice(shift).concat(list.slice(0, shift));
}

/** Today's rotation offset, derived once per answer build. */
function today(): number {
  return Math.floor(Date.now() / DAY_MS);
}

// ─── The answer builder ──────────────────────────────────────────────────────

export type EngineAnswerArgs = {
  customerMessage: string;
  products: EngineProduct[];
  /** wa.me link shown at the end of answers; omit for none. */
  whatsappLink?: string;
};

/**
 * Build the engine's instant answer, or null when nothing in the message
 * matches the catalog or the book (the caller then grounds the model and
 * asks it — there is NO hardcoded fallback list in this brain).
 *
 * Order of understanding (the owner's screenshot #3 rule):
 *   A. Safety question (pregnancy/child/allergy) → the SAFETY answer first,
 *      product info afterwards, never "I recommend:" leading.
 *   B. Direct product question → that product, price, verified dosage.
 *   C. Book condition (high confidence, English or Swahili) → the book's own
 *      products; sensitive conditions get honest framing.
 *   D. Medical-keyword condition → the keyword map's products.
 *   E. null → caller escalates to the grounded model.
 */
export function buildEngineAnswer(args: EngineAnswerArgs): string | null {
  const message = args.customerMessage ?? "";
  const products = args.products ?? [];
  if (!message.trim()) return null;
  // SLANG PASS (owner's rule): match against the customer's wording AND the
  // slang-expanded reading of it ("sifee" → "nimefungwa"), so Sheng reaches
  // every matcher below. Detection of WHICH matcher fired still reads the
  // ORIGINAL message — product names stay untouched (they are always
  // English), and question-shape detectors see the real punctuation.
  const slangExpanded = expandSlangToPlain(message);
  const matchTexts = slangExpanded === message ? [message] : [message, slangExpanded];
  const lower = slangExpanded.toLowerCase();
  const signals = detectEngineSignals(message);
  // A safety question asked in slang ("naweza tumia hii nikiba mimba?")
  // must reach the safety branch too — check the original AND the expanded
  // reading, keeping the detected kind.
  const safetyQ =
    matchTexts
      .map((t) => detectSafetyQuestion(t, signals))
      .find((q) => q !== null) ?? null;
  const mentioned = resolveMentionedProducts(message, products);
  const bookMatches =
    matchTexts.length > 1
      ? matchBookConditions(message).concat(
          matchBookConditions(slangExpanded).filter(
            (m) => !matchBookConditions(message).some((o) => o.id === m.id),
          ),
        )
      : matchBookConditions(message);
  const topBook = bookMatches[0] ?? null;
  const sensitive = topBook ? isSensitiveConditionId(topBook.id) : false;
  const wa = whatsappLine(args.whatsappLink);

  // ── A. SAFETY QUESTION FIRST ────────────────────────────────────────────
  // "Can a pregnant woman take Ginseng Coffee?" must be answered as the
  // safety question it is: ruling (or honest "not verified") + a doctor
  // reminder FIRST, product information AFTER, and never "I recommend:".
  if (safetyQ) {
    const asked = mentioned[0] ?? null;
    let out = "";
    if (safetyQ.kind === "pregnancy") {
      out += "⚠️ Safety first — this is a pregnancy question, so here is the honest answer:\n\n";
      if (asked) {
        const kb = getQuotableKnowledge(asked.name, asked);
        const pregnancySafety = kb?.safety.find((s) => /pregnan/i.test(s)) ?? null;
        if (asked.isPregnancySafe === false) {
          out += `❌ ${asked.name} is NOT recommended during pregnancy.`;
          if (pregnancySafety) out += ` ${pregnancySafety}`;
        } else if (pregnancySafety) {
          out += `${asked.name}: ${pregnancySafety}`;
        } else {
          out += `The Health Guide does not give a pregnancy ruling for ${asked.name}, so I will not guess one.`;
        }
      } else {
        out += "The Health Guide does not give a pregnancy ruling for that, so I will not guess one.";
      }
      out += "\n\nPlease confirm with a doctor or clinic before starting any supplement while pregnant or nursing — your health and the baby's come first.";
    } else if (safetyQ.kind === "child") {
      out += "⚠️ Safety first — this is a children's-safety question, so here is the honest answer:\n\n";
      if (asked) {
        const kb = getQuotableKnowledge(asked.name, asked);
        const childSafety = kb?.safety.find((s) => /child/i.test(s)) ?? null;
        if (asked.isChildSafe === false) {
          out += `❌ ${asked.name} is not for children.`;
        } else if (childSafety) {
          out += `${asked.name}: ${childSafety}`;
        } else {
          out += `The Health Guide does not state a child dosage for ${asked.name}, so I will not guess one.`;
        }
      } else {
        out += "The Health Guide does not state a child ruling for that, so I will not guess one.";
      }
      out += "\n\nPlease confirm with a doctor or pharmacist before giving any supplement to a child — and only use the child dosage on the label if one is given.";
    } else {
      out += "⚠️ Safety first — this is an allergy question, so here is the honest answer:\n\n";
      if (asked) {
        const kb = getQuotableKnowledge(asked.name, asked);
        const allergies = (asked.contraindications ?? []).filter((c) => c && !/^\s*$/.test(c));
        const kbAllergy = kb?.safety.find((s) => /allerg/i.test(s)) ?? null;
        if (kbAllergy) out += `${asked.name}: ${kbAllergy}`;
        else if (allergies.length > 0) out += `${asked.name}: avoid if allergic to: ${allergies.join(", ")}`;
        else out += `The verified record does not list allergy warnings for ${asked.name}, so I will not guess one.`;
      } else {
        out += "The verified record does not list allergy warnings for that, so I will not guess one.";
      }
      out += "\n\nPlease check the label's ingredients with a pharmacist if you have a known allergy.";
    }
    // Product information comes AFTER the safety answer — informative, not
    // a sales push.
    if (asked) {
      out += `\n\nAbout ${asked.name}:\n`;
      out += `${priceLine(asked)}\n`;
      out += `${dosageLine(asked)}\n`;
      if (asked.description) out += `About: ${presentHealthGuide(asked.description)}\n`;
    }
    return out + wa;
  }

  // ── B. DIRECT PRODUCT QUESTION ───────────────────────────────────────────
  // "What is Suma Grand", "price of NMN DUO" — answer exactly what was asked:
  // that product, its price if on file, its verified dosage.
  if (mentioned.length > 0) {
    let mOut = "I recommend:\n";
    mentioned.forEach((p, i) => {
      mOut += `${i + 1}. ${p.name} — the product you asked about\n`;
    });
    mOut += "\nAbout the product you asked about:\n\n";
    mentioned.slice(0, 2).forEach((p, i) => {
      mOut += `${i + 1}. ${p.name}\n`;
      mOut += `${priceLine(p)}\n`;
      mOut += `${dosageLine(p)}\n`;
      const kb = getQuotableKnowledge(p.name, p);
      if (kb?.whenToUse) mOut += `When to take: ${kb.whenToUse}\n`;
      if (kb?.howToTake) mOut += `How to take: ${kb.howToTake}\n`;
      if (p.description) mOut += `About: ${presentHealthGuide(p.description)}\n`;
    });
    if (topBook && topBook.products.some((n) => mentioned.some((p) => normalizeProductName(p.name) === normalizeProductName(n)))) {
      mOut += `\n📚 Per the Health Guide, ${topBook.en} (${topBook.sw}) is also supported by this product.`;
    }
    mOut += signalSuffix(signals);
    return mOut + wa;
  }

  // ── C. BOOK CONDITION (English, Swahili, or Sheng) ───────────────────────
  // The book's own product list drives the answer and the answer says so.
  // The pairings rotate daily (fair-exposure rule): every product the book
  // pairs with the condition takes its turn leading the list.
  if (topBook && topBook.confidence === "high") {
    const findProduct = makeFindProduct(products);
    const resolvable = dedupeByResolved(
      topBook.products.filter((name) => findProduct(name)),
      findProduct,
    );
    const day = today();
    const ranked: { name: string; reason: string }[] = rotated(resolvable, day)
      .map((name, i) => ({
        name,
        reason: i === 0 ? `top pick for ${topBook.en}` : i === 1 ? `strong support for ${topBook.en}` : `added ${topBook.en} support`,
      }));
    if (ranked.length > 0) {
      let out = "";
      if (sensitive) {
        // HIV/AIDS and friends: understanding first, honest framing, the
        // book's pairings — never a cure claim, never an off-topic decline.
        out += `I understand — ${topBook.en} (${topBook.sw}).\n\n`;
        out += "To be honest with you: these are immunity-support supplements from the Health Guide, not a cure. Please keep taking any prescribed medication and follow your doctor's care.\n\n";
        out += `The Health Guide pairs these products with immune support for ${topBook.en}:\n`;
        ranked.slice(0, 5).forEach((r, i) => {
          const p = findProduct(r.name);
          out += `${i + 1}. ${r.name}${p?.price ? ` · Price: ${p.price}` : ""}\n`;
        });
        out += productDetailsBlock(ranked, findProduct);
        out += "Please also confirm with your doctor or clinic before adding any supplement to your treatment.";
        out += signalSuffix(signals);
        out += `\n\n📚 Guidance per the Health Guide: ${topBook.en} (${topBook.sw}).`;
        return out + wa;
      }
      out += "I recommend:\n";
      ranked.slice(0, 5).forEach((r, i) => {
        const p = findProduct(r.name);
        out += `${i + 1}. ${r.name} — ${r.reason}${p?.price ? ` · Price: ${p.price}` : ""}\n`;
      });
      out += productDetailsBlock(ranked, findProduct);
      out += ranked.length > 2 ? `You can also try products 3-${ranked.length} listed above for additional support.` : "";
      out += signalSuffix(signals);
      out += `\n\n📚 Guidance per the Health Guide: ${topBook.en} (${topBook.sw}).`;
      return out + wa;
    }
    // Book matched but nothing resolvable in the live catalog → fall through
    // to the keyword map below rather than answering with nothing.
  }

  // ── D. MEDICAL KEYWORD CONDITION ─────────────────────────────────────────
  // The scientific vocabulary map (56 conditions) when the book's own index
  // did not match. Same scoring the engine always used.
  let best = { score: 0, condition: "", products: [] as string[] };
  for (const [condition, data] of Object.entries(MEDICAL_CONDITIONS)) {
    let score = 0;
    for (const kw of [...data.scientificTerms, ...data.laymanTerms]) {
      if (lower.includes(kw.toLowerCase())) score += 1;
    }
    if (score > best.score) best = { score, condition, products: data.products };
  }
  if (best.score < 1) {
    // A low-confidence book match (symptom words only) beats no match.
    // Slang expansions of the message are scored in the same loop below via
    // `lower`, so a slang-only symptom still reaches the keyword map.
    if (topBook && topBook.confidence === "low") {
      const findProduct = makeFindProduct(products);
      const lowRanked = dedupeByResolved(
        rotated(
          topBook.products.filter((name) => findProduct(name)),
          today(),
        ),
        findProduct,
      );
      if (lowRanked.length > 0) {
        let out = "I recommend:\n";
        lowRanked.slice(0, 5).forEach((name, i) => {
          const p = findProduct(name);
          out += `${i + 1}. ${name} — ${i === 0 ? `top pick for ${topBook.en}` : `support for ${topBook.en}`}${p?.price ? ` · Price: ${p.price}` : ""}\n`;
        });
        out += signalSuffix(signals);
        out += `\n\n📚 Guidance per the Health Guide: ${topBook.en} (${topBook.sw}).`;
        return out + wa;
      }
    }
    return null;
  }

  const findProduct = makeFindProduct(products);
  const conditionLabel = best.condition.replace(/_/g, " ");
  const day = today();
  const ranked: { name: string; reason: string }[] = rotated(
    dedupeByResolved(
      best.products.filter((name) => findProduct(name)),
      findProduct,
    ),
    day,
  )
    .map((name, i) => ({
      name,
      reason: i === 0 ? `top pick for ${conditionLabel}` : i === 1 ? `strong support for ${conditionLabel}` : `added ${conditionLabel} support`,
    }));
  if (ranked.length === 0) return null;

  // Condition-aware fillers only: a filler should relate to the matched
  // condition, not be an evergreen product that shows up for every search.
  // The qualifying fillers rotate with the same daily offset, so different
  // (always condition-appropriate) products complete the list on different
  // days instead of the same tail every time.
  const usedNames = new Set(
    ranked.map((r) => resolvedKeyOf(r.name, findProduct)),
  );
  const conditionAwareFillers = rotated(
    EXPANDED_FILLER_PRODUCTS.filter(
      (f) =>
        findProduct(f.name) &&
        !usedNames.has(resolvedKeyOf(f.name, findProduct)) &&
        f.conditions.some((c) => best.condition.includes(c) || c.includes(best.condition)),
    ),
    day,
  );
  const fillers = conditionAwareFillers.slice(0, 10).map((f) => ({ name: f.name, reason: f.reason }));
  for (const f of fillers) {
    if (ranked.length >= 5) break;
    const key = resolvedKeyOf(f.name, findProduct);
    if (findProduct(f.name) && !usedNames.has(key)) {
      ranked.push(f);
      usedNames.add(key);
    }
  }
  const top5 = ranked.slice(0, 5);

  let out = "I recommend:\n";
  top5.forEach((r, i) => {
    const p = findProduct(r.name);
    out += `${i + 1}. ${p ? p.name : r.name} — ${r.reason}${p?.price ? ` · Price: ${p.price}` : ""}\n`;
  });
  out += productDetailsBlock(top5, findProduct);
  out += ranked.length > 2 ? `You can also try products 3-${ranked.length} listed above for additional support.` : "";
  out += signalSuffix(signals);
  return out + wa;
}
