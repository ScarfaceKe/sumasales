import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

// Test the FEATURE_REGISTRY and feature access logic from FeatureGate.tsx
// We replicate the logic here since the component uses Convex queries

type FeatureId =
  | "product-recommender"
  | "dosage-tracker"
  | "ad-manager"
  | "auto-reply"
  | "video-posts"
  | "video-library"
  | "weekly-report"
  | "qualified-leads";

const FEATURE_REGISTRY: Record<
  FeatureId,
  {
    name: string;
    shortDesc: string;
    requiredPlan: "basic" | "premium";
  }
> = {
  "product-recommender": {
    name: "AI Product Recommender",
    shortDesc: "Get AI-powered recommendations on what to post and when",
    requiredPlan: "premium",
  },
  "dosage-tracker": {
    name: "Dosage & Compliance Tracker",
    shortDesc: "Track customer dosage courses and send timely reminders",
    requiredPlan: "basic",
  },
  "ad-manager": {
    name: "Ad Campaign Manager",
    shortDesc: "Create and manage Facebook, Instagram, and TikTok ad campaigns",
    requiredPlan: "basic",
  },
  "auto-reply": {
    name: "AI Auto-Reply",
    shortDesc: "Automatically respond to every comment and message with AI",
    requiredPlan: "basic",
  },
  "video-posts": {
    name: "AI Video Posts",
    shortDesc: "AI creates professional video posts with a virtual salesperson",
    requiredPlan: "premium",
  },
  "video-library": {
    name: "My Videos — Upload Your Own",
    shortDesc: "Upload your own product videos — posted only on YOUR accounts",
    requiredPlan: "premium",
  },
  "weekly-report": {
    name: "Weekly WhatsApp Report",
    shortDesc: "Get a detailed business summary sent to your WhatsApp every week",
    requiredPlan: "basic",
  },
  "qualified-leads": {
    name: "Qualified Leads to WhatsApp",
    shortDesc: "AI finds interested customers and sends their details to your WhatsApp",
    requiredPlan: "basic",
  },
};

// Test-only helpers that mirror the AI filler selection logic from ai.ts.
// Replicates the condition-aware inclusion check from ai.ts without touching
// Convex server code in the test environment.
const hasMatchingCondition = (
  fillerConditions: string[],
  bestCondition: string,
): boolean => {
  if (bestCondition === "general_wellness") return true;
  return fillerConditions.some(
    (c) => bestCondition.includes(c) || c.includes(bestCondition),
  );
};

type FillerEntry = { name: string; reason: string; conditions: string[] };

const conditionAwareFillers = (
  allFillers: FillerEntry[],
  usedNames: Set<string>,
  findProduct: (name: string) => boolean | undefined,
  bestCondition: string,
): FillerEntry[] =>
  allFillers.filter(
    (f) =>
      findProduct(f.name) &&
      !usedNames.has(f.name.toLowerCase()) &&
      hasMatchingCondition(f.conditions, bestCondition),
  );

// Whitelist of filler products with their condition tags, mirroring
// src/convex/medicalKnowledge.ts:EXPANDED_FILLER_PRODUCTS
const FILLER_PRODUCTS: FillerEntry[] = [
  // Beauty & Skin
  {
    name: "Anatic Herbal Essence Soap",
    reason: "natural skin care",
    conditions: ["skin", "beauty", "soap", "cleansing", "dull skin"],
  },
  {
    name: "Derma-Repair Moisture Lock",
    reason: "skin nourishment",
    conditions: ["skin", "moisture", "dry skin", "healing", "dull skin"],
  },
  // Digestive / metabolic
  {
    name: "GymEase Tea",
    reason: "metabolic health tea",
    conditions: ["diabetes", "blood sugar", "metabolism", "tea"],
  },
  // Dental
  {
    name: "Dr.Ts Toothpaste",
    reason: "oral health",
    conditions: ["teeth", "gum", "dental", "oral"],
  },
  // Pain & Inflammation
  {
    name: "COOLROLL",
    reason: "topical pain relief",
    conditions: ["pain", "headache", "muscle", "topical"],
  },
  {
    name: "NTDiarr Pills 50's",
    reason: "digestive relief",
    conditions: ["diarrhea", "digestion", "stomach"],
  },
  // Hair Support
  {
    name: "Novel-Depile Capsules",
    reason: "hair growth support",
    conditions: ["hair", "growth", "biotin"],
  },
];

const allFillerNames = new Set(FILLER_PRODUCTS.map((f) => f.name));

// Replicate the useFeatureAccess logic
function canAccessFeature(
  featureId: FeatureId,
  userPlan: string,
  isDevMode: boolean
): boolean {
  if (isDevMode) return true;
  const feature = FEATURE_REGISTRY[featureId];
  if (userPlan === "premium") return true;
  if (userPlan === "basic" && feature.requiredPlan === "basic") return true;
  return false;
}

// Replicate the GatedTab logic from Dashboard.tsx
function isGated(
  featureId: FeatureId,
  userPlan: string,
  isBusinessMode: boolean
): boolean {
  if (!isBusinessMode) return false;
  return !canAccessFeature(featureId, userPlan, false);
}

describe("Feature Registry", () => {
  it("has 8 features registered (manual analytics tabs + Smart Rotation removed — AI is automated; video-library added)", () => {
    expect(Object.keys(FEATURE_REGISTRY)).toHaveLength(8);
  });

  it("all features have valid requiredPlan", () => {
    for (const feature of Object.values(FEATURE_REGISTRY)) {
      expect(["basic", "premium"]).toContain(feature.requiredPlan);
    }
  });

  it("product-recommender requires premium", () => {
    expect(FEATURE_REGISTRY["product-recommender"].requiredPlan).toBe(
      "premium"
    );
  });

  it("dosage-tracker requires basic", () => {
    expect(FEATURE_REGISTRY["dosage-tracker"].requiredPlan).toBe("basic");
  });

  it("ad-manager is on BOTH paid plans (basic floor) — owner's rule", () => {
    expect(FEATURE_REGISTRY["ad-manager"].requiredPlan).toBe("basic");
  });

  it("video-library (upload your own videos) is premium-only", () => {
    expect(FEATURE_REGISTRY["video-library"].requiredPlan).toBe("premium");
  });
});

describe("Feature Access Logic (useFeatureAccess)", () => {
  describe("Dev mode (business mode OFF)", () => {
    it("all features accessible for free users in dev mode", () => {
      for (const featureId of Object.keys(FEATURE_REGISTRY) as FeatureId[]) {
        expect(canAccessFeature(featureId, "free", true)).toBe(true);
      }
    });

    it("all features accessible for basic users in dev mode", () => {
      for (const featureId of Object.keys(FEATURE_REGISTRY) as FeatureId[]) {
        expect(canAccessFeature(featureId, "basic", true)).toBe(true);
      }
    });
  });

  describe("Business mode ON", () => {
    it("premium users can access all features", () => {
      for (const featureId of Object.keys(FEATURE_REGISTRY) as FeatureId[]) {
        expect(canAccessFeature(featureId, "premium", false)).toBe(true);
      }
    });

    it("basic users can access basic features", () => {
      expect(canAccessFeature("dosage-tracker", "basic", false)).toBe(true);
      expect(canAccessFeature("auto-reply", "basic", false)).toBe(true);
      expect(canAccessFeature("weekly-report", "basic", false)).toBe(true);
      expect(canAccessFeature("qualified-leads", "basic", false)).toBe(true);
      expect(canAccessFeature("ad-manager", "basic", false)).toBe(true);
    });

    it("basic users CANNOT access premium features", () => {
      expect(canAccessFeature("product-recommender", "basic", false)).toBe(
        false
      );
      expect(canAccessFeature("video-library", "basic", false)).toBe(false);
      expect(canAccessFeature("video-posts", "basic", false)).toBe(false);
    });

    it("free users CANNOT access basic features", () => {
      expect(canAccessFeature("dosage-tracker", "free", false)).toBe(false);
      expect(canAccessFeature("auto-reply", "free", false)).toBe(false);
    });

    it("free users CANNOT access premium features", () => {
      expect(canAccessFeature("product-recommender", "free", false)).toBe(
        false
      );
      expect(canAccessFeature("ad-manager", "free", false)).toBe(false);
    });
  });
});

describe("GatedTab Logic (Dashboard)", () => {
  describe("Dev mode (isBusinessMode = false)", () => {
    it("no features are gated when business mode is off", () => {
      for (const featureId of Object.keys(FEATURE_REGISTRY) as FeatureId[]) {
        expect(isGated(featureId, "free", false)).toBe(false);
        expect(isGated(featureId, "basic", false)).toBe(false);
      }
    });
  });

  describe("Business mode ON", () => {
    it("no features gated for premium users", () => {
      for (const featureId of Object.keys(FEATURE_REGISTRY) as FeatureId[]) {
        expect(isGated(featureId, "premium", true)).toBe(false);
      }
    });

    it("premium features gated for basic users", () => {
      expect(isGated("product-recommender", "basic", true)).toBe(true);
      expect(isGated("video-library", "basic", true)).toBe(true);
      expect(isGated("video-posts", "basic", true)).toBe(true);
      // ad-manager is NOT premium anymore — it ships on every paid plan.
      expect(isGated("ad-manager", "basic", true)).toBe(false);
    });

    it("basic features NOT gated for basic users", () => {
      expect(isGated("dosage-tracker", "basic", true)).toBe(false);
      expect(isGated("auto-reply", "basic", true)).toBe(false);
    });

    it("all features gated for free users", () => {
      for (const featureId of Object.keys(FEATURE_REGISTRY) as FeatureId[]) {
        expect(isGated(featureId, "free", true)).toBe(true);
      }
    });
  });
});

describe("RecommendTab Gating (isGated logic)", () => {
  it("not gated in dev mode for free user", () => {
    const isBusinessMode = false;
    const isFree = true;
    const isGatedResult = isBusinessMode && isFree;
    expect(isGatedResult).toBe(false);
  });

  it("gated in business mode for free user", () => {
    const isBusinessMode = true;
    const isFree = true;
    const isGatedResult = isBusinessMode && isFree;
    expect(isGatedResult).toBe(true);
  });

  it("not gated in business mode for basic user", () => {
    const isBusinessMode = true;
    const isFree = false;
    const isGatedResult = isBusinessMode && isFree;
    expect(isGatedResult).toBe(false);
  });

  it("not gated in dev mode for basic user", () => {
    const isBusinessMode = false;
    const isFree = false;
    const isGatedResult = isBusinessMode && isFree;
    expect(isGatedResult).toBe(false);
  });
});

describe("condition-aware filler selection", () => {
  it("keeps filler products only when their condition tags relate to the matched condition", () => {
    const usedNames = new Set<string>(["Quad-Reishi"]);
    const findProduct = (name: string) =>
      allFillerNames.has(name) || name === "Quad-Reishi";

    expect(
      conditionAwareFillers(FILLER_PRODUCTS, usedNames, findProduct, "general_wellness"),
    ).toEqual(
      FILLER_PRODUCTS.filter((f) => f.name !== "Quad-Reishi"),
    );

    // Skin/dull skin condition: only skin-related fillers remain.
    const skinFillers = conditionAwareFillers(
      FILLER_PRODUCTS,
      usedNames,
      findProduct,
      "dull skin",
    );
    expect(skinFillers.map((f) => f.name)).toEqual([
      "Anatic Herbal Essence Soap",
      "Derma-Repair Moisture Lock",
    ]);

    // Blood sugar condition: only the metabolic tea should match.
    const sugarFillers = conditionAwareFillers(
      FILLER_PRODUCTS,
      usedNames,
      findProduct,
      "blood sugar",
    );
    expect(sugarFillers).toEqual([
      {
        name: "GymEase Tea",
        reason: "metabolic health tea",
        conditions: ["diabetes", "blood sugar", "metabolism", "tea"],
      },
    ]);

    // Unknown condition with no matching condition tags returns nothing.
    expect(
      conditionAwareFillers(
        FILLER_PRODUCTS,
        usedNames,
        findProduct,
        "unicornitis",
      ),
    ).toEqual([]);
  });

  it("renders the dynamic products 3-X line only when more than 2 ranked products exist", () => {
    const renderTailLine = (rankedCount: number): string =>
      rankedCount > 2
        ? `You can also try products 3-${rankedCount} listed above for additional support.`
        : "";

    expect(renderTailLine(0)).toBe("");
    expect(renderTailLine(1)).toBe("");
    expect(renderTailLine(2)).toBe("");
    expect(renderTailLine(3)).toBe(
      "You can also try products 3-3 listed above for additional support.",
    );
    expect(renderTailLine(5)).toBe(
      "You can also try products 3-5 listed above for additional support.",
    );
  });
});

/**
 * THE CARD MUST NOT SELL A FEATURE THAT DOES NOT EXIST.
 *
 * The Product Recommender card promised a weekly posting strategy, hashtag
 * strategy, per-platform recommendations and regional trend summaries. NONE of
 * that is implemented: recommendProduct takes a pasted customer message and
 * returns catalogue products. It fed nothing from trendingHashtags — that feed
 * drives auto-post CAPTIONS only. Advertising unimplemented features to paying
 * distributors is the defect these pins exist to stop returning.
 */
describe("product recommender claims match what ships", () => {
  const gate = readFileSync("src/components/FeatureGate.tsx", "utf8");
  const ai = readFileSync("src/convex/ai.ts", "utf8");
  const chamber = readFileSync("src/pages/Chamber.tsx", "utf8");

  it("the locked card describes product recommendation, not a marketing engine", () => {
    // Anchor inside FEATURE_REGISTRY — the same key also appears earlier in the
    // FeatureId type union, and slicing from there yields a near-empty string.
    const registryAt = gate.indexOf("FEATURE_REGISTRY");
    const card = gate.slice(
      gate.indexOf('"product-recommender"', registryAt),
      gate.indexOf('"dosage-tracker"', registryAt),
    );
    // It now says what it does.
    expect(card).toContain("BF Suma");
    expect(card.toLowerCase()).toContain("customer");
    // And no longer claims the four unimplemented capabilities.
    expect(card).not.toMatch(/weekly/i);
    expect(card).not.toMatch(/hashtag/i);
    expect(card).not.toMatch(/(facebook|instagram|tiktok)/i);
    expect(card).not.toMatch(/region/i);
    expect(card).not.toMatch(/platform-specific/i);
  });

  it("the upgrade page makes the same promise the feature keeps", () => {
    expect(chamber).not.toContain("tells you exactly what to push each week");
    expect(chamber).toContain("BF Suma products");
  });

  it("the engine is told to recommend ONLY catalogue products", () => {
    // The prompt had NO such rule, so the model was free to name a drug or a
    // competitor the moment a customer asked for something off-catalogue.
    // `timeoutPromise` is declared in more than one action in this file, so the
    // end bound must be searched FROM the prompt, not from the top.
    const promptAt = ai.indexOf("const geminiPrompt");
    const prompt = ai.slice(
      promptAt,
      ai.indexOf("const timeoutPromise", promptAt),
    );
    expect(prompt).toContain("CATALOG-ONLY");
    expect(prompt).toContain("NEVER name a medicine, drug, brand, generic or competitor");
    // And an honest fallback instead of inventing a product to fill the list.
    expect(prompt).toContain("Never invent a product to fill the list");
  });
});
