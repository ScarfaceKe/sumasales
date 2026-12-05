import { describe, expect, it } from "vitest";
import {
  BOOK_SYMPTOM_INDEX,
  BOOK_KNOWN_PRODUCT_NAMES,
  BOOK_ALIASES,
} from "../convex/mainBookKnowledge";
import {
  classifyInboundMessage,
  isBareGreeting,
} from "../convex/relevancePolicy";
import {
  buildEngineAnswer,
  detectEngineSignals,
  detectSafetyQuestion,
  type EngineProduct,
} from "../convex/engineBrain";

/**
 * THE OWNER'S SCREENSHOT REGRESSIONS — pinned forever.
 *
 * Every case below is a live failure the owner captured and reported:
 *   1. "I have malaria" / "I have asthma" / "I have headaches" /
 *      "I have HIV and AIDS" / "HELLO" all got the off-topic decline.
 *   2. Swahili fumbled: "anaumwa na kichwa" produced YouthEver (anti-aging).
 *   3. "CAN A PREGNANT WOMAN TAKE GINSENG COFFEE" led with "I recommend:"
 *      and a price, with the pregnancy warning appended at the very end.
 *
 * THE RULE: the system must UNDERSTAND English AND Swahili. The BOOK is the
 * final authority. Safety questions are answered FIRST, never sales-first.
 */

/** A slim catalog mirroring the live one's names and forms. */
const CATALOG: EngineProduct[] = [
  {
    name: "Quad-Reishi",
    category: "Immunity",
    description: "Immune balance from four Ganoderma-family extracts.",
    benefits: ["immunity"],
    usage: "",
    keyIngredients: [],
    price: "KES 4,000",
    faqs: [],
  },
  {
    name: "Pure & Broken Ganoderma Spores",
    category: "Immunity",
    description: "Advanced immune modulation.",
    benefits: ["immunity"],
    usage: "",
    keyIngredients: [],
    price: "KES 3,500",
    faqs: [],
  },
  {
    name: "MicrO2 Cycle Tablets",
    category: "Cardio",
    description: "Cardiovascular and circulation support.",
    benefits: ["circulation"],
    usage: "",
    keyIngredients: [],
    price: "KES 2,900",
    faqs: [],
  },
  {
    name: "Relivin Tea",
    category: "Wellness",
    description: "Calming herbal tea.",
    benefits: ["relaxation"],
    usage: "",
    keyIngredients: [],
    price: "KES 1,200",
    faqs: [],
  },
  {
    name: "4 in 1 Ginseng Coffee",
    category: "Energy",
    description: "Daily energy and vitality coffee.",
    benefits: ["energy"],
    usage: "",
    keyIngredients: [],
    price: "KES 1,500",
    faqs: [],
  },
  {
    name: "Cerebrain",
    category: "Brain",
    description: "Cognitive function and memory support.",
    benefits: ["brain"],
    usage: "",
    keyIngredients: [],
    faqs: [],
  },
  {
    name: "Detoxilive Pro Oil Capsules",
    category: "Digestive",
    description: "Liver protection and detoxification.",
    benefits: ["detox"],
    usage: "",
    keyIngredients: [],
    price: "KES 2,000",
    faqs: [],
  },
  {
    name: "YouthEver",
    category: "Beauty",
    description: "Youthful skin and anti-aging.",
    benefits: ["skin"],
    usage: "",
    keyIngredients: [],
    price: "KES 2,700",
    faqs: [],
  },
];

const find = (n: string) => CATALOG.find((p) => p.name === n)!;

describe("engineBrain — gate vocabulary (the malaria/HIV/asthma/headache screenshots)", () => {
  it("every owner-tested condition PASSES the relevance gate", () => {
    for (const text of [
      "I have malaria",
      "I have asthma",
      "I have headaches",
      "I have headache",
      "I have HIV and AIDS",
      "i have arthritis and my joints are painful",
      "my child has convulsion",
      "i cant give birth as a man",
    ]) {
      expect(classifyInboundMessage(text), text).toBe("relevant");
    }
  });

  it("a bare greeting is a greeting, not an off-topic decline", () => {
    expect(isBareGreeting("HELLO")).toBe(true);
    expect(isBareGreeting("Hello!")).toBe(true);
    expect(classifyInboundMessage("HELLO")).toBe("greeting");
  });

  it("genuine off-topic chatter is still declined", () => {
    for (const text of ["Who will win the World Cup?", "write me a poem about mountains", "what is the capital of France"]) {
      expect(classifyInboundMessage(text), text).toBe("irrelevant");
    }
  });

  it("the book's index carries the pages behind the owner's tests", () => {
    expect(BOOK_SYMPTOM_INDEX.find((r) => r.id === "malaria")).toBeDefined();
    expect(BOOK_SYMPTOM_INDEX.find((r) => r.id === "hiv_aids")).toBeDefined();
    expect(BOOK_SYMPTOM_INDEX.find((r) => r.id === "asthma")).toBeDefined();
    expect(BOOK_SYMPTOM_INDEX.find((r) => r.id === "migraine")).toBeDefined();
  });
});

describe("engineBrain — Swahili understanding (THE OWNER'S RULE)", () => {
  it("anaumwa na kichwa lands on the book's head-pain page — NEVER YouthEver", () => {
    for (const phrase of ["anaumwa na kichwa", "naumwa na kichwa", "kichwa inauma", "maumivu ya kichwa"]) {
      const out = buildEngineAnswer({ customerMessage: phrase, products: CATALOG });
      expect(out, phrase).not.toBeNull();
      expect(out!, phrase).toContain("Kipandauso");
      expect(out!, phrase).not.toContain("YouthEver");
    }
  });

  it("homa ya malaria answers with the book's malaria pairings", () => {
    const out = buildEngineAnswer({ customerMessage: "nina homa ya malaria", products: CATALOG });
    expect(out).not.toBeNull();
    expect(out!).toContain("Malaria");
    expect(out!).toContain("Quad-Reishi");
    expect(out!).not.toContain("YouthEver");
  });

  it("natural Swahili phrasing for other everyday conditions", () => {
    const diarr = buildEngineAnswer({ customerMessage: "naharisha", products: CATALOG });
    expect(diarr).not.toBeNull();
    expect(diarr!).toContain("Kuharisha");

    const pumu = buildEngineAnswer({ customerMessage: "ana pumu", products: CATALOG });
    expect(pumu).not.toBeNull();
    expect(pumu!).toContain("Pumu");
  });

  it("English condition questions still answer from the book", () => {
    const malaria = buildEngineAnswer({ customerMessage: "I have malaria", products: CATALOG });
    expect(malaria).not.toBeNull();
    expect(malaria!).toContain("Quad-Reishi");
    expect(malaria!).toContain("Health Guide");

    const headaches = buildEngineAnswer({ customerMessage: "I have headaches", products: CATALOG });
    expect(headaches).not.toBeNull();
    expect(headaches!).toContain("Kipandauso");
    expect(headaches!).not.toContain("YouthEver");
  });

  it("HIV and AIDS get understanding and honest framing — never a decline, never a cure claim", () => {
    for (const text of ["I have HIV and AIDS", "nina vvu"]) {
      const out = buildEngineAnswer({ customerMessage: text, products: CATALOG });
      expect(out, text).not.toBeNull();
      expect(out!, text).toContain("HIV and AIDS");
      expect(out!, text).toContain("not a cure");
      expect(out!, text).toContain("Quad-Reishi");
      expect(out!, text).toContain("doctor");
    }
  });
});

describe("engineBrain — pregnancy question is answered SAFETY-FIRST", () => {
  it("CAN A PREGNANT WOMAN TAKE GINSENG COFFEE never leads with I recommend", () => {
    const out = buildEngineAnswer({
      customerMessage: "CAN A PREGNANT WOMAN TAKE GINSENG COFFEE",
      products: CATALOG,
    });
    expect(out).not.toBeNull();
    // The safety ruling comes FIRST — the answer must not open with the
    // sales list, and the safety warning must sit in the top section.
    expect(out!.startsWith("I recommend:")).toBe(false);
    expect(out!.indexOf("afety first")).toBeLessThan(out!.indexOf("Ginseng"));
    expect(out!).toContain("doctor");
    expect(out!).toContain("4 in 1 Ginseng Coffee");
  });

  it("an unverified product gets an honest not-guessed ruling, product info after", () => {
    const out = buildEngineAnswer({
      customerMessage: "is Test Tonic X good for a pregnant woman?",
      products: [...CATALOG, { ...find("YouthEver"), name: "Test Tonic X" }],
    });
    expect(out).not.toBeNull();
    expect(out!).toContain("does not give a pregnancy ruling");
    expect(out!.startsWith("I recommend:")).toBe(false);
  });

  it("a row marked not-pregnancy-safe rules it out up front", () => {
    const notSafe = { ...find("Quad-Reishi"), isPregnancySafe: false as const };
    const out = buildEngineAnswer({
      customerMessage: "can I take Quad-Reishi while pregnant?",
      products: [notSafe, ...CATALOG.filter((p) => p.name !== "Quad-Reishi")],
    });
    expect(out).not.toBeNull();
    expect(out!).toContain("NOT recommended during pregnancy");
    expect(out!.startsWith("I recommend:")).toBe(false);
  });

  it("detects the safety question behind English and Swahili phrasing", () => {
    expect(detectSafetyQuestion("can a pregnant woman take ginseng coffee")).toEqual({ kind: "pregnancy" });
    expect(detectSafetyQuestion("Is this good for a pregnant mother?")).toEqual({ kind: "pregnancy" });
    expect(detectSafetyQuestion("mimba iko, naeza take hii?")).toEqual({ kind: "pregnancy" });
    expect(detectSafetyQuestion("is it safe for my baby?")).toEqual({ kind: "child" });
    expect(detectSafetyQuestion("I am allergic, can I use it?")).toEqual({ kind: "allergy" });
    // Not safety questions:
    expect(detectSafetyQuestion("price of ginseng coffee")).toBeNull();
    expect(detectSafetyQuestion("I have a headache")).toBeNull();
  });

  it("signal detection stays anchored (pregnancy, child, allergy)", () => {
    const s = detectEngineSignals("my mtoto has a cough and I am pregnant");
    expect(s.pregnancy).toBe(true);
    expect(s.child).toBe(true);
  });
});

describe("engineBrain — direct product questions stay direct", () => {
  it("a keyword-map hit lists map products, resolved through the live catalog only", () => {
    // "nmn" is a standalone token in the scientific vocabulary — on a catalog
    // without the NMN range the answer can only contain products that exist.
    const out = buildEngineAnswer({ customerMessage: "what about nmn for energy?", products: CATALOG });
    if (out) {
      for (const name of ["NMN DUO RELEASE", "NMN SHARP MIND", "NMN Capsule", "NMN Coffee"]) {
        expect(out).not.toContain(name);
      }
    }
  });

  it("a catalog product question answers that product", () => {
    const out = buildEngineAnswer({ customerMessage: "what is Quad-Reishi", products: CATALOG });
    expect(out).not.toBeNull();
    expect(out!).toContain("Quad-Reishi");
    expect(out!).toContain("KES 4,000");
  });

  it("a book spelling of a product resolves to the catalog row", () => {
    const out = buildEngineAnswer({ customerMessage: "is Detoxilive good for the liver?", products: CATALOG });
    expect(out).not.toBeNull();
    expect(out!).toContain("Detoxilive Pro Oil Capsules");
  });

  it("nothing matched returns null — never a hardcoded filler list", () => {
    expect(buildEngineAnswer({ customerMessage: "xyzzy nothing here", products: CATALOG })).toBeNull();
  });
});

describe("engineBrain — infertility questions answer from the book, never the decline (owner's male-infertility test)", () => {
  it('"i cant give birth as a man" passes the gate AND answers from the infertility page', () => {
    expect(classifyInboundMessage("i cant give birth as a man")).toBe("relevant");
    const out = buildEngineAnswer({
      customerMessage: "i cant give birth as a man",
      products: CATALOG,
    });
    expect(out).not.toBeNull();
    expect(out!).toContain("Barrenness / infertility");
    expect(out!).toContain("Ugumba");
    expect(out!).toContain("Health Guide");
    // The book's own pairings, resolved through the slim catalog.
    expect(out!).toContain("MicrO2 Cycle Tablets");
    expect(out!).toContain("Pure & Broken Ganoderma Spores");
    // The engine must never fall back to the off-topic decline text here.
    expect(out!).not.toContain("I can only help with BF Suma products");
  });

  it("a female infertility ask lands on the female page's pairings", () => {
    expect(classifyInboundMessage("female infertility")).toBe("relevant");
    const out = buildEngineAnswer({ customerMessage: "female infertility", products: CATALOG });
    expect(out).not.toBeNull();
    expect(out!).toContain("Female infertility");
    expect(out!).toContain("Health Guide");
  });

  it('"i cant get pregnant" is a fertility ask — no "pregnant mother" warning is stamped on it', () => {
    const out = buildEngineAnswer({ customerMessage: "i cant get pregnant", products: CATALOG });
    expect(out).not.toBeNull();
    expect(out!).toContain("Female infertility");
    expect(out!).not.toContain("For a pregnant/nursing mother");
    expect(detectEngineSignals("i cant get pregnant").pregnancy).toBe(false);
    // Every other conceive phrasing is equally NOT a pregnancy warning case.
    expect(detectEngineSignals("trying to get pregnant").pregnancy).toBe(false);
    expect(detectEngineSignals("my wife can't get pregnant").pregnancy).toBe(false);
    expect(detectEngineSignals("unable to get pregnant").pregnancy).toBe(false);
    // A real pregnancy safety question keeps its signal.
    expect(detectEngineSignals("can I take this while pregnant?").pregnancy).toBe(true);
    expect(detectEngineSignals("is this safe during pregnancy?").pregnancy).toBe(true);
  });
});

describe("engineBrain — the owner's second-screenshot regressions", () => {
  it('"i have been smoking lately help me stop" is understood the FIRST time — instant book answer', () => {
    expect(classifyInboundMessage("i have been smoking lately help me stop")).toBe("relevant");
    const out = buildEngineAnswer({
      customerMessage: "i have been smoking lately help me stop",
      products: CATALOG,
    });
    expect(out).not.toBeNull();
    expect(out!).toContain("Alcoholism / smoking recovery");
    expect(out!).toContain("Health Guide");
    // No "we'll research it" deferral — the matcher answers on the first ask.
    expect(out!).not.toContain("Let me confirm the right guidance");
  });

  it('"youth ever" (spaced-out product name) passes the gate and answers that product', () => {
    expect(classifyInboundMessage("youth ever", { catalogProductNames: ["YouthEver"] })).toBe("relevant");
    const out = buildEngineAnswer({ customerMessage: "youth ever", products: CATALOG });
    expect(out).not.toBeNull();
    expect(out!).toContain("YouthEver");
    expect(out!).toContain("the product you asked about");
  });

  it("no built answer ever says \"Main Book\" — the site calls it the Health Guide", () => {
    for (const msg of [
      "i have malaria",
      "i cant give birth as a man",
      "female infertility",
      "CAN A PREGNANT WOMAN TAKE GINSENG COFFEE",
      "is Test Tonic X good for a pregnant woman?",
      "i have been smoking lately help me stop",
      "youth ever",
      "i have a liver problem",
    ]) {
      const out = buildEngineAnswer({ customerMessage: msg, products: CATALOG });
      if (!out) continue;
      expect(out, msg).not.toContain("Main Book");
    }
  });

  it("a liver question never lists the same product twice (the duplicate #3/#4 bug)", () => {
    const out = buildEngineAnswer({ customerMessage: "i have a liver problem", products: CATALOG });
    expect(out).not.toBeNull();
    // Only the FIRST numbered list (the recommendation list) — the details
    // block below it renumbers 1/2 for the top picks by design.
    const afterRecommend = out!.split("I recommend:")[1] ?? "";
    const firstList = afterRecommend.split("\n\n")[0] ?? "";
    const names = firstList
      .split("\n")
      .filter((l) => /^\d+\.\s/.test(l))
      .map((l) => l.replace(/^\d+\.\s*/, "").split(" — ")[0].trim());
    expect(names.length).toBeGreaterThan(0);
    const dupes = names.filter((n, i) => names.indexOf(n) !== i);
    expect(dupes).toEqual([]);
  });
});

describe("every product of the catalog is understood in every spelling (the 'youth ever' rule × all 40+)", () => {
  const ALL_NAMES = BOOK_KNOWN_PRODUCT_NAMES;
  /** The live catalog shape: one row per book/catalogue name. */
  const FULL_CATALOG: EngineProduct[] = ALL_NAMES.map((name) => ({
    name,
    category: "BF Suma",
    description: `${name} — a genuine BF Suma product.`,
    benefits: [],
    usage: "",
    keyIngredients: [],
    faqs: [],
  }));
  const GATE_OPTS = { catalogProductNames: ALL_NAMES };

  /** How customers actually type a product: exact, spaced-out,
   *  punctuation-split, and run-together (the "youth ever" variants). */
  const spellingsOf = (name: string): string[] => [
    name.toLowerCase(),
    name
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/([a-z])(\d)/g, "$1 $2")
      .toLowerCase(),
    name.replace(/[^a-zA-Z0-9]+/g, " ").trim().toLowerCase(),
    name.replace(/[^a-zA-Z0-9]+/g, "").toLowerCase(),
  ];

  it("the fixture really is the owner's 40+ product catalog", () => {
    expect(ALL_NAMES.length).toBeGreaterThanOrEqual(40);
    expect(FULL_CATALOG).toHaveLength(ALL_NAMES.length);
  });

  it("gate + engine accept EVERY catalog name in EVERY customer spelling", () => {
    for (const name of ALL_NAMES) {
      for (const variant of spellingsOf(name)) {
        expect(classifyInboundMessage(variant, GATE_OPTS), `gate \u2190 "${variant}" (${name})`).toBe(
          "relevant",
        );
        const out = buildEngineAnswer({ customerMessage: variant, products: FULL_CATALOG });
        expect(out, `engine \u2190 "${variant}" (${name})`).not.toBeNull();
        expect(out!, `engine \u2190 "${variant}" (${name})`).toContain(name);
      }
    }
  });

  it("gate + engine accept the book's own spelling of EVERY product", () => {
    for (const [canon, aliases] of Object.entries(BOOK_ALIASES)) {
      const inCatalog = ALL_NAMES.includes(canon);
      for (const alias of aliases) {
        // Deliberately NO catalogProductNames: the book-spelling layer is
        // built into the gate itself, so a lane that forgets the catalog
        // option can still never decline a known product spelling.
        expect(classifyInboundMessage(alias), `gate \u2190 "${alias}" (${canon})`).toBe(
          "relevant",
        );
        if (!inCatalog) continue; // no row to quote — the grounded model handles it
        const out = buildEngineAnswer({ customerMessage: alias, products: FULL_CATALOG });
        expect(out, `engine \u2190 "${alias}" (${canon})`).not.toBeNull();
        expect(out!, `engine \u2190 "${alias}" (${canon})`).toContain(canon);
      }
    }
  });
});
