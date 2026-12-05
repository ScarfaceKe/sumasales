import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { renderCatalog, fingerprintProducts } from "../convex/catalogContext";
import { VERIFIED_KNOWLEDGE } from "../convex/verifiedKnowledge";

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

/**
 * Two cost mechanisms shipped together:
 *   1. a fingerprinted cache for the 41-product catalogue block
 *   2. an owner-written caption library that bypasses AI entirely
 *
 * The fingerprint tests are the important ones. A cache that can serve a
 * catalogue from before a product existed is worse than no cache at all — the
 * owner's explicit requirement was that a new product must be known to the
 * system immediately.
 */

type Row = {
  name: string;
  category: string;
  description?: string;
  dosage?: string;
  usage?: string;
  benefits?: string[];
  keyIngredients?: string[];
  frequentlyAskedQuestions?: Array<{ question: string; answer: string }>;
};

const base: Row[] = [
  {
    name: "ArthroXtra",
    category: "Joints",
    description: "Joint support formula.",
    dosage: "2 tablets daily",
    usage: "With meals",
    benefits: ["Supports joints"],
    keyIngredients: ["Glucosamine"],
    frequentlyAskedQuestions: [{ question: "How long?", answer: "4-6 weeks." }],
  },
  { name: "Probio 3+", category: "Digestive", description: "Probiotic blend." },
];

describe("catalogue fingerprint invalidation (unit)", () => {
  it("is stable when nothing changed", () => {
    // Must be deterministic across processes — a random or time-based stamp
    // would miss the cache on every single call.
    expect(fingerprintProducts(base)).toBe(fingerprintProducts([...base]));
  });

  it("is stable when product ORDER is preserved but objects are new", () => {
    const copy = base.map((p) => ({ ...p }));
    expect(fingerprintProducts(copy)).toBe(fingerprintProducts(base));
  });

  it("CHANGES when a NEW product is added", () => {
    const withNew = [...base, { name: "NewThing", category: "Energy", description: "x" }];
    expect(fingerprintProducts(withNew)).not.toBe(fingerprintProducts(base));
  });

  it("CHANGES when a product is removed", () => {
    expect(fingerprintProducts([base[0]])).not.toBe(fingerprintProducts(base));
  });

  it("CHANGES when a description is edited", () => {
    const edited = [{ ...base[0], description: "Joint support formula. Now with MSM." }, base[1]];
    expect(fingerprintProducts(edited)).not.toBe(fingerprintProducts(base));
  });

  it("does NOT change when AI Sync rewrites a product's dosage column", () => {
    // The rendered catalogue no longer reads that column, so invalidating on
    // it would rebuild an identical string on every sync write.
    const enriched = [{ ...base[0], dosage: "2 tablets daily with breakfast" }, base[1]];
    expect(fingerprintProducts(enriched)).toBe(fingerprintProducts(base));
  });

  it("CHANGES when a VERIFIED dosage is corrected", () => {
    // The safety-critical invalidation: a corrected dose must reach the model
    // immediately, not after some unrelated edit busts the cache.
    const before = fingerprintProducts(base);
    const original = VERIFIED_KNOWLEDGE["ArthroXtra"].dosage;
    try {
      VERIFIED_KNOWLEDGE["ArthroXtra"] = {
        ...VERIFIED_KNOWLEDGE["ArthroXtra"],
        dosage: "CORRECTED DOSE",
      };
      expect(fingerprintProducts(base)).not.toBe(before);
    } finally {
      VERIFIED_KNOWLEDGE["ArthroXtra"] = {
        ...VERIFIED_KNOWLEDGE["ArthroXtra"],
        dosage: original,
      };
    }
  });

  it("CHANGES when a FAQ is added", () => {
    const withFaq = [
      { ...base[0], frequentlyAskedQuestions: [...(base[0].frequentlyAskedQuestions ?? []), { question: "Safe?", answer: "Yes." }] },
      base[1],
    ];
    expect(fingerprintProducts(withFaq)).not.toBe(fingerprintProducts(base));
  });

  it("CHANGES when only the category changes", () => {
    const recat = [{ ...base[0], category: "Sports" }, base[1]];
    expect(fingerprintProducts(recat)).not.toBe(fingerprintProducts(base));
  });

  it("CHANGES when a benefit is added", () => {
    const more = [{ ...base[0], benefits: [...(base[0].benefits ?? []), "Improves mobility"] }, base[1]];
    expect(fingerprintProducts(more)).not.toBe(fingerprintProducts(base));
  });

  it("does NOT collide on a product-count coincidence", () => {
    // Guards against a hash that ignores the count: two different sets of the
    // same length must not render the same fingerprint.
    const a = [{ name: "X", category: "C", description: "1" }];
    const b = [{ name: "Y", category: "C", description: "2" }];
    expect(fingerprintProducts(a)).not.toBe(fingerprintProducts(b));
  });
});

describe("catalogue rendering (unit)", () => {
  it("takes dosage from the VERIFIED table, not the product row", () => {
    // The row says "2 tablets daily" because AI Sync asked Gemini to recall a
    // label. The verified table says something different, and IT is what the
    // model must be told — see honestProductAnswers.test.ts for the full
    // reasoning.
    const out = renderCatalog(base);
    expect(out).toContain("ArthroXtra");
    expect(out).toContain(`Dosage: ${VERIFIED_KNOWLEDGE["ArthroXtra"].dosage}`);
    expect(out).toContain(`How to take: ${VERIFIED_KNOWLEDGE["ArthroXtra"].howToTake}`);
    expect(out).toContain("Q: How long? A: 4-6 weeks.");
  });

  it("does not put the row's AI-written ingredients in front of the model", () => {
    // There is no verified ingredients field, so the only source would be the
    // fabricated column. An invented ingredient list reaches customers as
    // fact, so it is withheld even for products whose dose IS verified.
    expect(renderCatalog(base)).not.toContain("Ingredients: Glucosamine");
  });

  it("renders an empty catalogue as an empty string, not a crash", () => {
    expect(renderCatalog([])).toBe("");
  });
});

describe("catalogue cache wiring (contract)", () => {
  const content = read("src/convex/catalogContext.ts");

  it("reuses only when the fingerprint matches", () => {
    // A cache that ignored the fingerprint would keep selling a catalogue
    // from before a new product was added.
    expect(content).toContain("cached.fingerprint === fingerprint");
    expect(content).toContain("if (cached && cached.fingerprint === fingerprint)");
  });

  it("returns reused:false on a miss so callers can rebuild", () => {
    expect(content).toContain("reused: false");
    expect(content).toContain("reused: true");
  });

  it("rebuilds from live product rows, never from the cache", () => {
    expect(content).toContain('ctx.db.query("products").collect()');
  });
});

describe("catalogue cache is actually consumed (contract)", () => {
  // Regression guard. The cache module shipped with a full fingerprint
  // invalidation story and ZERO callers: every comment rebuilt the catalogue
  // from product rows, so all of that logic was dead weight and the cost fix
  // it was meant to deliver never happened. A module that nothing imports
  // cannot fail loudly \u2014 it just quietly costs money.
  const ai = read("src/convex/ai.ts");

  it("the comment reply path calls getCatalogContext", () => {
    expect(ai).toContain("internal.catalogContext.getCatalogContext");
  });

  it("uses the cached string on a hit instead of rebuilding inline", () => {
    expect(ai).toMatch(/const productContext = catalogCtx\?\.content\?\.trim\(\)/);
  });

  it("writes back the FULL rendered catalogue on a miss", () => {
    // Writing the narrow per-call product list under the full catalogue's
    // fingerprint would poison every later hit with a partial catalogue until
    // the fingerprint moved \u2014 a stale-catalogue bug dressed up as a cache.
    const writeBack = ai.slice(ai.indexOf("_writeCachedCatalog"));
    expect(writeBack.slice(0, 400)).toContain("content: catalogCtx.content");
    expect(ai).not.toMatch(/content: productContext,/);
  });

  it("degrades to the per-call products when the cache query fails", () => {
    // A cache must never be able to block a reply.
    expect(ai).toMatch(/catch \{\s*catalogCtx = null;/);
    expect(ai).toContain("renderCommentCatalog(productsList)");
  });

  it("keeps the no-guess rule attached to the knowledge base it is grounding in", () => {
    expect(ai).toContain("CATALOG ONLY: every product fact you state MUST come from the PRODUCT KNOWLEDGE BASE above");
  });
});

describe("volume-model call sites (contract)", () => {
  // Each of these files previously constructed a GoogleGenerativeAI client that
  // nothing used, left over from the single-model era.
  const sites = [
    "src/convex/igEngagement.ts",
    "src/convex/fbFollowUps.ts",
    "src/convex/likeLeads.ts",
    "src/convex/tiktokEngagement.ts",
  ];

  for (const site of sites) {
    it(`${site} routes through the chain and builds no unused client`, () => {
      const src = read(site);
      expect(src).toContain("chainedModel(volumeChain()");
      expect(src).not.toContain("new GoogleGenerativeAI(");
      expect(src).not.toContain('from "@google/generative-ai"');
    });

    it(`${site} still fails loudly when the key is missing`, () => {
      expect(read(site)).toContain('if (!apiKey) throw new Error("GOOGLE_API_KEY not configured")');
    });
  }
});

describe("caption library (contract)", () => {
  const lib = read("src/convex/captionLibrary.ts");
  // The rotation rule itself was extracted into its own pure module (same
  // split as adRotationPolicy) so it can be tested behaviourally — the
  // contract assertions for the rule live against that file.
  const policy = read("src/convex/captionRotationPolicy.ts");
  const publisher = read("src/convex/facebookActions.ts");

  it("caps at five captions per product", () => {
    expect(lib).toContain("export const MAX_CAPTIONS_PER_PRODUCT = 5");
    expect(lib).toContain("Slot must be 0..");
  });

  it("rotates least-recently-used, not strict slot order", () => {
    // A distributor posting 13x/day on one product would hammer whichever
    // slot came first under naive round-robin.
    expect(lib).toContain("lastUsedAt");
    expect(lib).toContain("usageCount");
    expect(policy).toMatch(/aUsed\s*!==\s*bUsed/);
  });

  it("records usage so the next pick differs", () => {
    expect(lib).toContain("export const _markCaptionUsed = internalMutation");
  });

  it("returns null when a product has no captions, so the AI path still runs", () => {
    expect(policy).toContain("rows.length === 0) return null;");
  });

  it("the publisher tries the library BEFORE spending an AI call", () => {
    const libIdx = publisher.indexOf("internal.captionLibrary._pickCaption");
    const aiIdx = publisher.indexOf("internal.ai.generateDailyPost");
    expect(libIdx).toBeGreaterThan(-1);
    expect(aiIdx).toBeGreaterThan(-1);
    expect(libIdx).toBeLessThan(aiIdx);
  });

  it("falls back to AI when the library misses", () => {
    // The caption library is an optimisation, never a gate.
    expect(publisher).toContain("if (usedLibraryCaption)");
    expect(publisher).toMatch(/Library miss is never fatal/);
  });

  it("normalises hashtags so feeds never ship '##tag'", () => {
    expect(lib).toContain('replace(/^#+/, "")');
    expect(lib).toContain('`#${h}`');
  });

  it("a failed usage write never discards the owner's caption", () => {
    // _markCaptionUsed is LRU bookkeeping. If its failure escaped to the outer
    // catch, `message` was cleared while the guard stayed truthy \u2014 the AI
    // fallback was skipped and the post shipped EMPTY. The write must sit
    // inside its own try, between the caption and the outer catch.
    const at = publisher.indexOf('captionPart = picked.caption ?? "";');
    expect(at).toBeGreaterThan(-1);
    const window = publisher.slice(at, publisher.indexOf("} catch {", at));
    expect(window).toContain("_markCaptionUsed");
    expect(window).toContain("try {");
  });

  it("a library miss clears the guard, so the AI fallback still runs", () => {
    expect(publisher).toMatch(/usedLibraryCaption = null;\s*captionPart = "";/);
  });
});

describe("admin UI for the library (contract)", () => {
  const ui = read("src/components/admin/ProductCaptionLibrary.tsx");
  const admin = read("src/pages/Admin.tsx");

  it("renders five slots", () => {
    expect(ui).toContain("const SLOTS = [0, 1, 2, 3, 4]");
  });

  it("edits hashtags separately from the caption body", () => {
    expect(ui).toContain("hashtags");
    expect(ui).toContain("no # needed");
  });

  it("is mounted in the admin Products tab and password-gated", () => {
    expect(admin).toContain("ProductCaptionManager");
    expect(admin).toContain("<ProductCaptionManager adminPassword={adminPassword} />");
  });

  it("requires the admin password for every write", () => {
    expect(ui).toContain("adminPassword");
    const src = read("src/convex/captionLibrary.ts");
    expect(src).toContain("requireAdminPassword(args.adminPassword)");
  });
});
