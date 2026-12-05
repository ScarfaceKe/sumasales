import { describe, it, expect } from "vitest";

// Replicate the health guide matching logic from src/convex/ai.ts
// This tests that the keyword matching and threshold work correctly

const HEALTH_KEYWORDS: Record<
  string,
  { products: string[]; keywords: string[] }
> = {
  joint_pain: {
    products: ["ArthroXtra", "ZaminoCal Plus"],
    keywords: [
      "joint",
      "joint pain",
      "arthritis",
      "knee",
      "knee pain",
      "back",
      "back pain",
      "stiffness",
      "stiff",
      "cartilage",
      "bone pain",
      "mobility",
      "pain",
      "painful",
      "hurt",
      "hurts",
      "aching",
      "ache",
      "sore",
    ],
  },
  bone_health: {
    products: ["ZaminoCal Plus", "Femicalcium D3 Tablet"],
    keywords: [
      "bone",
      "bone health",
      "osteoporosis",
      "calcium",
      "bone density",
      "fracture",
      "weak bones",
    ],
  },
  heart_health: {
    products: ["MicrO2 Cycle", "NMN DUO RELEASE"],
    keywords: [
      "heart",
      "blood pressure",
      "cholesterol",
      "circulation",
      "blood flow",
      "cardiovascular",
    ],
  },
  energy_fatigue: {
    products: [
      "NMN DUO RELEASE",
      "4 in 1 Ginseng Coffee",
      "4 in 1 Cordyceps Coffee",
      "GymEffect",
    ],
    keywords: [
      "energy",
      "tired",
      "fatigue",
      "exhaustion",
      "stamina",
      "weakness",
      "no energy",
      "weak",
      "exhausted",
      "low energy",
    ],
  },
  immune_support: {
    products: [
      "Quad-Reishi",
      "Pure & Broken Ganoderma Spores",
      "Refined Yunzhi Essence",
    ],
    keywords: [
      "immune",
      "immunity",
      "sick",
      "infection",
      "virus",
      "cold",
      "flu",
      "cancer",
      "hiv",
      "immune system",
    ],
  },
  digestive_health: {
    products: ["Probio 3+", "ConstiRelax", "Veggie Veggie", "Detoxilive"],
    keywords: [
      "digestion",
      "stomach",
      "constipation",
      "bloating",
      "gut",
      "ulcer",
      "detox",
      "liver",
      "digestive",
      "gas",
      "bloat",
    ],
  },
  weight_management: {
    products: ["Ez-Xlim", "Veggie Veggie", "Elements"],
    keywords: [
      "weight",
      "fat",
      "obese",
      "diet",
      "slim",
      "metabolism",
      "belly",
      "overweight",
      "losing weight",
      "lose weight",
    ],
  },
  diabetes: {
    products: ["Relivin Tea", "GymEase Tea", "NMN DUO RELEASE"],
    keywords: [
      "diabetes",
      "blood sugar",
      "sugar",
      "glucose",
      "insulin",
      "diabetic",
    ],
  },
  stress_sleep: {
    products: ["Relivin Tea", "4 in 1 Ginseng Coffee", "4 in 1 Reishi Coffee"],
    keywords: [
      "stress",
      "anxiety",
      "sleep",
      "insomnia",
      "relax",
      "calm",
      "cant sleep",
      "trouble sleeping",
      "worried",
    ],
  },
  beauty_skin: {
    products: ["YouthEver", "Anatic", "Derma-Repair"],
    keywords: [
      "skin",
      "beauty",
      "wrinkles",
      "aging",
      "glow",
      "acne",
      "hair",
      "nails",
      "collagen",
      "complexion",
    ],
  },
  childrens_health: {
    products: [
      "Dr Cow Smart Gummies",
      "Dr Cow Calcium Milk Candy",
      "Vitamin C Chewable Tablet",
      "Calcium & Vitamin D3 Milk Tablet",
    ],
    keywords: [
      "child",
      "kid",
      "children",
      "baby",
      "growing",
      "son",
      "daughter",
    ],
  },
};

function findBestMatch(message: string) {
  const msg = message.toLowerCase();
  let bestMatch = { score: 0, condition: "", products: [] as string[] };
  for (const [condition, data] of Object.entries(HEALTH_KEYWORDS)) {
    let score = 0;
    for (const keyword of data.keywords) {
      if (msg.includes(keyword.toLowerCase())) score += 1;
    }
    if (score > bestMatch.score) {
      bestMatch = { score, condition, products: data.products };
    }
  }
  return bestMatch;
}

describe("Health Guide Keyword Matching", () => {
  describe("Joint pain queries", () => {
    it('matches "I have joint pain, what do you recommend?"', () => {
      const result = findBestMatch(
        "I have joint pain, what do you recommend?"
      );
      expect(result.condition).toBe("joint_pain");
      expect(result.score).toBeGreaterThanOrEqual(3); // "joint", "joint pain", "pain"
      expect(result.products).toContain("ArthroXtra");
    });

    it('matches "my knee hurts"', () => {
      const result = findBestMatch("my knee hurts");
      expect(result.condition).toBe("joint_pain");
      expect(result.score).toBeGreaterThanOrEqual(2); // "knee", "hurts"
    });

    it('matches "I have arthritis and my back is stiff"', () => {
      const result = findBestMatch(
        "I have arthritis and my back is stiff"
      );
      expect(result.condition).toBe("joint_pain");
      expect(result.score).toBeGreaterThanOrEqual(3); // "arthritis", "back", "stiff"
    });

    it('matches "my joints ache"', () => {
      const result = findBestMatch("my joints ache");
      expect(result.condition).toBe("joint_pain");
      expect(result.score).toBeGreaterThanOrEqual(2); // "joint", "ache"
    });
  });

  describe("Energy/fatigue queries", () => {
    it('matches "I feel tired and weak all the time"', () => {
      const result = findBestMatch("I feel tired and weak all the time");
      expect(result.condition).toBe("energy_fatigue");
      expect(result.score).toBeGreaterThanOrEqual(2); // "tired", "weak"
    });

    it('matches "I have no energy"', () => {
      const result = findBestMatch("I have no energy");
      expect(result.condition).toBe("energy_fatigue");
      expect(result.score).toBeGreaterThanOrEqual(1);
    });
  });

  describe("Single keyword matches (threshold = 1)", () => {
    it('matches "diabetes" alone', () => {
      const result = findBestMatch("diabetes");
      expect(result.condition).toBe("diabetes");
      expect(result.score).toBe(1);
    });

    it('matches "I need something for my skin"', () => {
      const result = findBestMatch("I need something for my skin");
      expect(result.condition).toBe("beauty_skin");
      expect(result.score).toBeGreaterThanOrEqual(1);
    });

    it('matches "help me lose weight"', () => {
      const result = findBestMatch("help me lose weight");
      expect(result.condition).toBe("weight_management");
      expect(result.score).toBeGreaterThanOrEqual(1);
    });
  });

  describe("Vague queries with no clear match", () => {
    it('returns score 0 for "hello"', () => {
      const result = findBestMatch("hello");
      expect(result.score).toBe(0);
    });

    it('returns score 0 for "what products do you have"', () => {
      const result = findBestMatch("what products do you have");
      expect(result.score).toBe(0);
    });
  });

  describe("Multi-condition queries", () => {
    it('matches immune when "I keep getting sick and have a cold"', () => {
      const result = findBestMatch(
        "I keep getting sick and have a cold"
      );
      expect(result.condition).toBe("immune_support");
      expect(result.score).toBeGreaterThanOrEqual(2); // "sick", "cold"
    });

    it('matches digestive for "my stomach is bloated and I have constipation"', () => {
      const result = findBestMatch(
        "my stomach is bloated and I have constipation"
      );
      expect(result.condition).toBe("digestive_health");
      expect(result.score).toBeGreaterThanOrEqual(3); // "stomach", "bloating"/"bloat", "constipation"
    });
  });
});
