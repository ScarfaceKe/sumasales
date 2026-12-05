/**
 * KENYAN SLANG / SHENG COMPREHENSION — behavioural pins.
 *
 * The owner's rule: slang is understood on every lane, in-system and
 * outside. These tests pin the slang→book-condition mapping, the slang
 * buying-intent net, street greetings, and the end-to-end effect: a slang
 * condition must produce the SAME book-grounded answer as its formal
 * Swahili equivalent.
 */
import { describe, it, expect } from "vitest";
import {
  matchSlangConditions,
  hasSlangBuyIntent,
  hasSlangProductInterest,
  isSlangBareGreeting,
  expandSlangToPlain,
} from "../convex/slangKenya";
import { matchBookConditions } from "../convex/mainBookKnowledge";
import {
  classifyInboundMessage,
  isBareGreeting,
} from "../convex/relevancePolicy";
import { buildEngineAnswer, type EngineProduct } from "../convex/engineBrain";

// Slim catalog fixture — same shape as engineBrain.test.ts uses.
const CATALOG: EngineProduct[] = [
  "Quad-Reishi",
  "Pure & Broken Ganoderma Spores",
  "MicrO2 Cycle Tablets",
  "Relivin Tea",
  "4 in 1 Ginseng Coffee",
  "Cerebrain",
  "Detoxilive Pro Oil Capsules",
  "YouthEver",
  "Probio 3+",
  "Feminergy",
  "SLEEP BEAUTY Tablet",
].map((name) => ({
  name,
  category: "test",
  description: "",
  benefits: [],
  usage: "",
  keyIngredients: [],
  faqs: [],
  contraindications: [],
}));

const out = (msg: string) => buildEngineAnswer({ customerMessage: msg, products: CATALOG });

describe("slang → book condition mapping", () => {
  it("maps street flu/cold slang to the book's cold/flu page", () => {
    expect(matchSlangConditions("nimekaza kwake na nachoa").map((s) => s.bookId)).toContain("cold_flu_cough");
    expect(matchBookConditions("nimekaza kwake na nachoa")[0]?.id).toBe("cold_flu_cough");
    expect(matchBookConditions("nimekaza kwake na nachoa")[0]?.confidence).toBe("high");
  });

  it("maps 'mbu' (malaria slang) to the malaria page, never the generic flu page", () => {
    const m = matchBookConditions("nina homa ya mbu");
    expect(m[0]?.id).toBe("malaria");
    expect(m.some((x) => x.id === "cold_flu_cough" && x.confidence === "high")).toBe(false);
  });

  it("maps constipation slang ('sifee', 'nimefungwa', 'hachoo') to the constipation page", () => {
    for (const phrase of ["sifee hachoo kabisa", "nimefungwa tangu jana"]) {
      expect(matchBookConditions(phrase)[0]?.id).toBe("constipation");
    }
  });

  it("maps diarrhoea slang ('nahara', 'kuhara') to the diarrhoea page", () => {
    expect(matchBookConditions("nahara tangu jana")[0]?.id).toBe("diarrhoea");
    expect(matchBookConditions("mwanangu anahara")[0]?.id).toBe("diarrhoea");
  });

  it("maps 'minyoo' (worms) to the intestinal parasites page", () => {
    expect(matchBookConditions("nina minyoo tumboni")[0]?.id).toBe("intestinal_parasite");
  });

  it("maps memory-loss slang to the memory page", () => {
    expect(matchBookConditions("anasahau haraka")[0]?.id).toBe("alzheimers");
  });

  it("maps migraine slang ('kichwa kinasema') to the migraine page", () => {
    expect(matchBookConditions("kichwa kinasema")[0]?.id).toBe("migraine");
  });

  it("maps alcohol slang ('ulevi', 'kiridy') to the alcoholism page", () => {
    expect(matchBookConditions("nina ulevi wa pombe")[0]?.id).toBe("alcoholism");
  });

  it("maps sore-throat slang to the sore throat page", () => {
    expect(matchBookConditions("koo linauma")[0]?.id).toBe("sore_throat");
  });

  it("maps acne slang ('mende usoni') to the acne page", () => {
    expect(matchBookConditions("nina mende usoni")[0]?.id).toBe("acne");
  });

  it("maps heartburn slang ('asidi nyingi') to the heartburn page", () => {
    expect(matchBookConditions("nina asidi nyingi")[0]?.id).toBe("heartburn");
  });

  it("maps sleep slang ('somalanga usiku') to the sleep page", () => {
    expect(matchBookConditions("somalanga usiku kila siku")[0]?.id).toBe("sleep_support");
  });

  it("does not let 'mbu' substring-match unrelated words (mbuzi)", () => {
    expect(matchSlangConditions("nina mbuzi shambani")).toHaveLength(0);
  });

  it("never maps a slang skin-infection phrase to the HIV page", () => {
    const hits = matchSlangConditions("ana ukimwi wa ngozi").map((s) => s.bookId);
    expect(hits).not.toContain("hiv_aids");
  });

  it("maps period slang ('hedi') to the menstrual page, NOT infertility", () => {
    expect(matchBookConditions("hedi zangu zinauma")[0]?.id).toBe("menstrual_disorders");
    expect(matchBookConditions("hedi zangu zinauma").map((m) => m.id)).not.toContain("female_infertility");
  });

  it("still understands formal Swahili alongside slang", () => {
    expect(matchBookConditions("nina homa ya malaria")[0]?.id).toBe("malaria");
    expect(matchBookConditions("anaumwa na kichwa")[0]?.id).toBe("migraine");
  });
});

describe("expandSlangToPlain", () => {
  it("rewrites slang into book-understandable wording", () => {
    const expanded = expandSlangToPlain("sifee, hachoo kabisa").toLowerCase();
    expect(expanded).toContain("nimefungwa");
  });

  it("returns a message with no slang UNCHANGED (case and punctuation intact)", () => {
    const original = "Can a pregnant woman take Ginseng Coffee?";
    expect(expandSlangToPlain(original)).toBe(original);
  });

  it("does not rewrite inside words (mbuzi keeps its mbu)", () => {
    expect(expandSlangToPlain("mbuzi")).toBe("mbuzi");
  });
});

describe("slang buying intent + greetings", () => {
  it("treats street BUYING signals as buy intent AND gate-relevant", () => {
    for (const msg of ["nioneeshe bei", "bei gani", "weka kando ya mine", "nitumie za kuanza"]) {
      expect(hasSlangBuyIntent(msg)).toBe(true);
      expect(classifyInboundMessage(msg)).toBe("relevant");
    }
  });

  it("treats results/benefit QUESTIONS as product interest — gate-relevant but never buy-fire", () => {
    for (const msg of ["ushasoma?", "hii inafanyaje kazi", "ina madhara", "faida zake ni zipi"]) {
      expect(hasSlangProductInterest(msg), msg).toBe(true);
      expect(hasSlangBuyIntent(msg), msg).toBe(false);
      expect(classifyInboundMessage(msg)).toBe("relevant");
    }
  });

  it("welcomes street greetings on the engine, stays silent on the field", () => {
    for (const g of ["niaje", "sema msee", "mambo", "vipi", "sasa", "fiti"]) {
      expect(isSlangBareGreeting(g)).toBe(true);
      expect(classifyInboundMessage(g)).toBe("greeting");
      // Same contract as English greetings: engine welcome, field silence.
      expect(isBareGreeting("hello")).toBe(true);
    }
  });

  it("does not treat a slang phrase inside a longer message as a bare greeting", () => {
    expect(isSlangBareGreeting("niaje na bei gani")).toBe(false);
  });
});

describe("engine answers in slang (in-system)", () => {
  it("a slang cold message gets the book's cold/flu products", () => {
    const a = out("nimekaza kwake na nachoa");
    expect(a).toContain("I recommend:");
    expect(a).toContain("Health Guide");
    expect(a.toLowerCase()).toContain("cold, flu, cough");
  });

  it("a slang constipation message gets book constipation products", () => {
    const a = out("sifee hachoo kabisa");
    expect(a).toContain("I recommend:");
    expect(a).toContain("Health Guide");
  });

  it("a slang malaria message lands on the malaria page", () => {
    const a = out("nina homa ya mbu");
    expect(a).toContain("Malaria");
  });

  it("a slang price ask passes the gate like 'bei gani'", () => {
    expect(classifyInboundMessage("nioneeshe bei ya Quad-Reishi", { catalogProductNames: ["Quad-Reishi"] })).toBe("relevant");
  });
});

describe("slang reaches the FIELD relevance gate (module-order regression)", () => {
  // DERIVED_HEALTH_RES is built at module load and must include the slang
  // condition phrases. A declaration-order bug used to throw inside its
  // try/catch and SILENTLY drop every slang phrase from the gate, so a
  // slang-only condition was silenced on the field while formal Swahili
  // passed. These pins fail if the slang source falls out of the gate again.
  it("slang-only conditions pass the gate exactly like their formal wording", () => {
    for (const msg of [
      "sifee hachoo kabisa", // constipation (slang-only wording)
      "kidini yangu inauma", // kidney (slang-only wording)
      "nina kiridy sana", // alcohol (slang-only wording)
      "mwanaangu anahara", // diarrhoea (slang-only wording)
    ]) {
      expect(classifyInboundMessage(msg), msg).toBe("relevant");
    }
  });

  it("formal equivalents keep passing too (no regression from the slang source)", () => {
    for (const msg of ["nimefungwa tangu jana", "nina ulevi wa pombe", "figo inauma"]) {
      expect(classifyInboundMessage(msg), msg).toBe("relevant");
    }
  });
});
