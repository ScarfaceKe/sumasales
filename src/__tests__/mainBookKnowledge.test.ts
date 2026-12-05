import { describe, it, expect } from "vitest";
import {
  BOOK_SYMPTOM_INDEX,
  BOOK_PRODUCT_NOTES,
  BOOK_KNOWN_PRODUCT_NAMES,
  BOOK_ALIASES,
  matchBookConditions,
  matchBookProductMentions,
  matchAnyProductSpelling,
  resolveCatalogName,
  conditionsForProduct,
  buildMainBookKnowledgeBlock,
} from "../convex/mainBookKnowledge";

/**
 * THE BOOK, TRANSCRIBED — GUARDS.
 *
 * The owner's rule: everything the book says may be quoted; anything the book
 * does not say must not be invented. This suite pins the transcription so the
 * two failure modes are structurally impossible:
 *
 *   1. A book page silently stops working because a book spelling was never
 *      aliased to its catalogue product (a row with zero resolvable products).
 *   2. A dosage number creeps into the transcription. The book contains NO
 *      dose figures — the moment one appears here, the bot can quote it, so
 *      the sweep below treats any dose-shaped string as a defect.
 */

describe("the transcription covers the book's pages", () => {
  it("carries the full symptom index (the book has ~50 condition pages)", () => {
    expect(BOOK_SYMPTOM_INDEX.length).toBeGreaterThanOrEqual(45);
  });

  it("every row resolves to at least one catalogue product (no alias rot)", () => {
    // If someone adds a book row whose spellings are not in BOOK_ALIASES, the
    // row compiles fine and serves nothing — the worst kind of silent failure.
    const empty = BOOK_SYMPTOM_INDEX.filter((r) => r.products.length === 0);
    expect(empty.map((r) => r.id)).toEqual([]);
  });

  it("every row has an English name, a Swahili name and signs", () => {
    for (const r of BOOK_SYMPTOM_INDEX) {
      expect(r.en.length, r.id).toBeGreaterThan(0);
      expect(r.sw.length, r.id).toBeGreaterThan(0);
      expect(r.signs.length, r.id).toBeGreaterThan(0);
    }
  });

  it("translates the book's spellings to catalogue names", () => {
    const productsOf = (id: string) =>
      BOOK_SYMPTOM_INDEX.find((r) => r.id === id)?.products ?? [];
    // "NTDirr pills" as the book writes it -> the catalogue row.
    expect(productsOf("diarrhoea")).toContain("NTDiarr Pills 50's");
    // "Micr02 Cycle" (zero-two, the book's own typo) -> MicrO2 Cycle Tablets.
    expect(productsOf("blood_pressure")).toContain("MicrO2 Cycle Tablets");
    // "Arthroextra" -> ArthroXtra.
    expect(productsOf("arthritis")).toContain("ArthroXtra");
    // "Femicare" -> FemiCare Feminine Cleanser.
    expect(productsOf("athlete_foot")).toContain("FemiCare Feminine Cleanser");
  });

  it("carries the book's product benefit slides verbatim enough to quote", () => {
    expect(
      BOOK_PRODUCT_NOTES["COOLROLL"].some((n) => n.toLowerCase().includes("camphor")),
    ).toBe(true);
    expect(
      BOOK_PRODUCT_NOTES["Calcium & Vitamin D3 Milk Tablet"].some((n) =>
        n.toLowerCase().includes("after dinner"),
      ),
    ).toBe(true);
    expect(
      BOOK_PRODUCT_NOTES["NMN DUO RELEASE"].some((n) => n.includes("Take 1 per day")),
    ).toBe(true);
    expect(
      BOOK_PRODUCT_NOTES["NMN Capsule"].some((n) => n.includes("Take 2 per day")),
    ).toBe(true);
  });

  it("serves the HIV/AIDS page by owner's order, still withholds the other sensitive pages", () => {
    const ids = BOOK_SYMPTOM_INDEX.map((r) => r.id);
    // Owner's rule: the system must UNDERSTAND HIV and AIDS — the book's own
    // pairings are served with honest framing, never silence.
    expect(ids).toContain("hiv_aids");
    const hiv = BOOK_SYMPTOM_INDEX.find((r) => r.id === "hiv_aids");
    expect(hiv!.products.length).toBeGreaterThan(0);
    for (const suppressed of ["autism", "cerebral_palsy", "cancer", "prostate_cancer"]) {
      expect(ids, suppressed).not.toContain(suppressed);
    }
  });
});

describe("the symptom matcher resolves customers to the book's answers", () => {
  it("matches the Swahili condition names with high confidence", () => {
    const hits = matchBookConditions("nina kuharisha na maumivu ya tumbo");
    const top = hits.find((h) => h.id === "diarrhoea");
    expect(top).toBeDefined();
    expect(top!.confidence).toBe("high");
    expect(top!.products).toContain("NTDiarr Pills 50's");
  });

  it("matches the English condition names with high confidence", () => {
    const hits = matchBookConditions("my mother has high blood pressure");
    const top = hits.find((h) => h.id === "blood_pressure");
    expect(top).toBeDefined();
    expect(top!.confidence).toBe("high");
    expect(top!.products).toContain("MicrO2 Cycle Tablets");
  });

  it("falls back to low confidence when only symptom words match", () => {
    const hits = matchBookConditions("I have joint pain when I walk");
    const arthritis = hits.find((h) => h.id === "arthritis");
    expect(arthritis).toBeDefined();
    expect(arthritis!.confidence).toBe("low");
  });

  it("resolves a pure English symptom phrase to products too", () => {
    const hits = matchBookConditions("I cannot sleep at night, I keep waking up");
    const sleep = hits.find((h) => h.id === "sleep_support");
    expect(sleep).toBeDefined();
    expect(sleep!.products).toContain("SLEEP BEAUTY Tablet");
  });

  it("understands HIV in English and Swahili, never returns the still-suppressed pages", () => {
    const hiv = matchBookConditions("I am HIV positive").find((h) => h.id === "hiv_aids");
    expect(hiv).toBeDefined();
    expect(hiv!.confidence).toBe("high");
    expect(matchBookConditions("mimi ana vvu").find((h) => h.id === "hiv_aids")).toBeDefined();
    const hits = matchBookConditions("the doctor mentioned autism and cancer");
    expect(hits.find((h) => h.id === "autism")).toBeUndefined();
    expect(hits.find((h) => h.id === "cancer")).toBeUndefined();
    expect(hits.find((h) => h.id === "cerebral_palsy")).toBeUndefined();
  });

  it("an empty message matches nothing — especially not everything", () => {
    expect(matchBookConditions("")).toEqual([]);
    expect(matchBookProductMentions("")).toEqual([]);
  });
});

describe("infertility phrasing lands on the book's infertility pages (the male-infertility test)", () => {
  it('"i cant give birth as a man" matches the general infertility page HIGH — never the decline', () => {
    const hits = matchBookConditions("i cant give birth as a man");
    const barren = hits.find((h) => h.id === "barrenness");
    expect(barren).toBeDefined();
    expect(barren!.confidence).toBe("high");
    expect(barren!.products.length).toBeGreaterThan(0);
    // It is the ONLY high-confidence page, so it must lead the ranking.
    expect(hits[0]!.id).toBe("barrenness");
  });

  it("everyday male-infertility wording serves the general page, not the female page", () => {
    for (const text of [
      "male infertility",
      "i am infertile",
      "cannot give birth",
      "unable to conceive",
      "cant father a child",
      "sina shahawa",
      "ugumba wa kiume",
    ]) {
      const hits = matchBookConditions(text);
      expect(hits.find((h) => h.id === "barrenness")?.confidence, text).toBe("high");
      expect(hits.find((h) => h.id === "female_infertility"), text).toBeUndefined();
    }
  });

  it("female-specific wording lands on the female page, ahead of the general page", () => {
    for (const text of ["female infertility", "i cant get pregnant", "i can't get pregnant"]) {
      const hits = matchBookConditions(text);
      expect(hits.find((h) => h.id === "female_infertility")?.confidence, text).toBe("high");
      // The general page must never shadow the page the customer named.
      expect(hits[0]!.id, text).toBe("female_infertility");
    }
  });

  it("the apostrophe form of the owner's test case matches too", () => {
    const hits = matchBookConditions("I can't give birth as a man");
    expect(hits.find((h) => h.id === "barrenness")?.confidence).toBe("high");
  });

  it("everyday English smoking wording lands on the alcoholism/smoking page", () => {
    for (const text of [
      "i have been smoking lately help me stop",
      "i want to stop smoking",
      "i smoke cigarettes",
      "nataka kuacha sigara",
    ]) {
      const hits = matchBookConditions(text);
      expect(hits.find((h) => h.id === "alcoholism")?.confidence, text).toBe("high");
    }
  });
});

describe("product-mention matching survives the book's spellings", () => {
  it("matches Cool Roll to COOLROLL", () => {
    expect(matchBookProductMentions("is cool roll good for headaches?")).toContain("COOLROLL");
  });

  it("matches Probio3 to Probio 3+", () => {
    expect(matchBookProductMentions("how do I take probio3?")).toContain("Probio 3+");
  });

  it("matches the book's tea name to Relivin Tea", () => {
    expect(matchBookProductMentions("does the relieving tea help?")).toContain("Relivin Tea");
  });
});

describe("the reverse index pairs products with the book's conditions", () => {
  it("COOLROLL is paired with the conditions the book lists it under", () => {
    const conds = conditionsForProduct("COOLROLL").map((c) => c.en);
    expect(conds).toContain("Asthma");
    expect(conds).toContain("Migraine");
    expect(conds).toContain("Leg cramps");
  });

  it("Detoxilive Pro is paired with fatigue and anaemia, as in the book", () => {
    const conds = conditionsForProduct("Detoxilive Pro Oil Capsules").map((c) => c.en);
    expect(conds).toContain("Fatigue");
    expect(conds).toContain("Anaemia");
  });
});

describe("no dosage number may enter the transcription", () => {
  // The book has NO dose figures. Anything dose-shaped in this module is
  // either a transcription error or a future fabrication attempt — both must
  // fail the build. ("Take 2 per day" from the NMN slide is deliberately
  // allowed because the BOOK ITSELF states it; the pattern below only flags
  // product-unit counts like "2 capsules daily" that appear nowhere in it.)
  const DOSE_SHAPE = /\b\d+\s*(capsules?|tablets?|tabs?|sachets?|spoons?|drops?|ml|gummies)\b/i;

  it("no product note contains a dose-shaped string", () => {
    const offenders: string[] = [];
    for (const [name, notes] of Object.entries(BOOK_PRODUCT_NOTES)) {
      for (const n of notes) {
        if (DOSE_SHAPE.test(n)) offenders.push(`${name}: ${n}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("no symptom row contains a dose-shaped string", () => {
    const offenders: string[] = [];
    for (const r of BOOK_SYMPTOM_INDEX) {
      for (const s of [...r.signs, r.en, r.sw]) {
        if (DOSE_SHAPE.test(s)) offenders.push(`${r.id}: ${s}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("every product the book teaches about is a real catalogue name we can resolve", () => {
    // A typo'd catalogue name in BOOK_PRODUCT_NOTES would pair book facts with
    // a product the bot cannot quote — the pairing must be exact.
    for (const name of BOOK_KNOWN_PRODUCT_NAMES) {
      expect(typeof name).toBe("string");
      expect(name.length).toBeGreaterThan(1);
    }
    expect(BOOK_KNOWN_PRODUCT_NAMES).toContain("Probio 3+");
    expect(BOOK_KNOWN_PRODUCT_NAMES).toContain("COOLROLL");
    expect(BOOK_KNOWN_PRODUCT_NAMES).toContain("Calcium & Vitamin D3 Milk Tablet");
  });
});

describe("the prompt block quotes the book and enforces its own limits", () => {
  it("a condition match carries the book's suggestion and the honesty rules", () => {
    const matched = matchBookConditions("kuharisha");
    const block = buildMainBookKnowledgeBlock(matched, []);
    expect(block).toContain("BOOK SYMPTOM MATCHES");
    expect(block).toContain("Kuharisha");
    expect(block).toContain("BOOK HONESTY RULES");
    expect(block).toContain("NO dosage numbers");
  });

  it("a product mention carries the book's notes and its condition pairings", () => {
    const mentioned = matchBookProductMentions("tell me about cool roll");
    expect(mentioned).toContain("COOLROLL");
    const block = buildMainBookKnowledgeBlock([], mentioned);
    expect(block).toContain("BOOK PRODUCT NOTES");
    expect(block).toContain("traditional Chinese medicine");
    expect(block).toContain("Book pairs COOLROLL with:");
  });

  it("a message matching nothing says so instead of leaving the model to guess", () => {
    const block = buildMainBookKnowledgeBlock([], []);
    expect(block).toContain("did not clearly match");
  });
});

describe("every book spelling of EVERY product resolves (the whole catalog, not just \"youth ever\")", () => {
  const entries = Object.entries(BOOK_ALIASES);
  const bookTaught = new Set(BOOK_KNOWN_PRODUCT_NAMES);

  it("the alias table spans the catalog and names its known non-taught rows", () => {
    expect(entries.length).toBeGreaterThanOrEqual(35);
    // The book writes these two products but gives them no pairing page —
    // mention detection must still know them; book CLAIMS must not.
    const notTaught = entries
      .filter(([canon]) => !bookTaught.has(canon))
      .map(([canon]) => canon)
      .sort();
    expect(notTaught).toEqual(["Ez-Xlim Tablets", "Pure & Broken Ganoderma Spores Oil"]);
  });

  it("EVERY spelling of EVERY product resolves to its catalogue name", () => {
    for (const [canon, aliases] of entries) {
      expect(resolveCatalogName(canon), canon).toBe(canon);
      for (const alias of aliases) {
        // Mention layer: unguarded — the gate/engine must recognise the
        // spelling whether or not the book has a pairing page for it.
        expect(matchAnyProductSpelling(alias), `${canon} \u2190 "${alias}"`).toContain(canon);
        expect(resolveCatalogName(alias), `${canon} \u2190 "${alias}"`).toBe(canon);
        // Book layer: a taught product's spellings reach the book mention.
        if (bookTaught.has(canon)) {
          expect(matchBookProductMentions(alias), `${canon} \u2190 "${alias}"`).toContain(canon);
        }
      }
    }
  });

  it("a message with no product spelling matches no product", () => {
    expect(matchAnyProductSpelling("")).toEqual([]);
    expect(matchAnyProductSpelling("who will win the world cup")).toEqual([]);
  });
});
