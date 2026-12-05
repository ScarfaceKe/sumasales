import { describe, expect, it } from "vitest";
import {
  buildGrowthLinks,
  buildGrowthPrompt,
  buildGrowthSteps,
  findForbiddenHealthClaim,
  friendlyGrowthError,
  growthCampaignCode,
  parseGrowthPlan,
  shouldAutoApproveGrowthCampaign,
  type GrowthContext,
} from "../convex/sumaGrowthPolicy";

const launchKit = {
  offerHeadline: "A simpler daily routine for busy Nairobi professionals",
  offerSubheadline:
    "If long desk days leave you feeling flat, explore GymEffect Tablets and ask us the questions that matter before you order.",
  offerCta: "Chat with us on WhatsApp",
  landingBenefits: [
    "A simple addition to a busy desk routine",
    "Made for adults who want to stay consistent with their wellness goals",
    "Order directly from a real distributor on WhatsApp",
  ],
  faq: [
    {
      question: "How do I order GymEffect Tablets?",
      answer:
        "Tap the WhatsApp button and tell us what you want to improve. We will confirm the product details before you order.",
    },
    {
      question: "How much does it cost?",
      answer:
        "The price shown on this page is the price supplied by the seller. Confirm delivery details in WhatsApp before paying.",
    },
    {
      question: "Can I ask about the ingredients?",
      answer:
        "Yes. Ask us on WhatsApp and we will share only the product facts supplied in the catalogue.",
    },
  ],
  seoKeywords: [
    "GymEffect Tablets Kenya",
    "buy GymEffect Tablets",
    "BF Suma GymEffect",
    "GymEffect price Nairobi",
    "BF Suma distributor Kenya",
  ],
  contentPlan: Array.from({ length: 7 }, (_, index) => ({
    day: index + 1,
    channel: index === 2 ? "instagram" : index === 5 ? "whatsapp_status" : "facebook",
    format: index === 5 ? "message" : index === 2 ? "story" : "feed",
    hook: `Day ${index + 1}: a practical reason to start`,
    caption:
      "Your routine does not need to be complicated. GymEffect Tablets are part of the supplied BF Suma range; tap the offer link to see the facts and chat with a real distributor on WhatsApp before you order.",
    cta: "Tap the offer link and chat with us on WhatsApp.",
  })),
  whatsappKit: {
    firstReply:
      "Hi! Thanks for reaching out. I can help you with GymEffect Tablets. What would you like to improve first?",
    qualify:
      "Are you looking for something to support your current routine, and have you used a similar supplement before?",
    offer:
      "GymEffect Tablets are in the supplied BF Suma range at the price shown on the offer page. I can confirm what is included before you decide.",
    objections: [
      {
        objection: "I am not sure it is right for me",
        response:
          "That is fair. Tell me what you are looking for and I will share the supplied facts. If I cannot confirm something, I will check before you order.",
      },
      {
        objection: "I want to think about it",
        response:
          "No pressure at all. Take your time. I can send the product details and the offer link so you have everything in one place.",
      },
      {
        objection: "How does delivery work?",
        response:
          "Send me your location and I will confirm the delivery options that are actually available before you pay.",
      },
    ],
    followUp:
      "Hi! Just checking in on the GymEffect question. Would it help if I sent the product facts again or answered one concern?",
    close:
      "Great. I will confirm the product, price and delivery first, then share the payment step with you. Does that work?",
  },
  adAngles: [
    {
      angle: "The desk-day reset",
      audience: "Nairobi professionals aged 30-55",
      hook: "Long desk days should not derail your routine.",
    },
    {
      angle: "Ask before you order",
      audience: "First-time supplement buyers",
      hook: "Get the product facts before you decide.",
    },
    {
      angle: "A real distributor, not a bot",
      audience: "Buyers who want a conversation",
      hook: "Chat directly with the person selling the product.",
    },
  ],
};

const plan = {
  ...launchKit,
  marketBrief:
    "Busy Nairobi professionals want a simple daily supplement that fits a desk routine. The store already has measured interest in GymEffect Tablets.",
  objective: "Generate qualified WhatsApp enquiries for GymEffect Tablets.",
  audience: "Nairobi adults aged 30-55 who already follow health and wellness pages.",
  platform: "facebook",
  caption:
    "Your desk day deserves a simpler wellness routine. GymEffect Tablets are part of the SumaSales range — tap through to see the product and chat with us on WhatsApp for the details you need before ordering.",
  hashtags: ["#SumaSales", "#BFSuma", "#GymEffect"],
  creativeBrief:
    "Use a clean desk scene, morning light and the product pack. Keep the text short and let the caption carry the WhatsApp invitation.",
  seoRecommendation:
    "Add the product name, category and 'buy in Kenya' language to the product page title and description.",
  paidAdsRecommendation:
    "Start with a small Facebook test budget, one audience and the organic caption. Increase only after qualified WhatsApp conversations are confirmed.",
  salesFollowUp:
    "When someone taps, ask what they want to improve and whether they have used a similar supplement before. Share only the supplied product facts.",
  complianceNotes:
    "Do not promise a cure, treatment or prevention. Use the supplied product facts only.",
  budgetKes: 2500,
  successMetric: "Five qualified WhatsApp conversations in seven days.",
  whyThisWillWork:
    "The campaign uses a real product from the store, a measured audience and a single WhatsApp action that the owner can verify.",
};

const context: GrowthContext = {
  businessName: "Tom Daktari",
  storeName: "Tom Daktari Store",
  storeSlug: "tomdaktari",
  storeUrl: "https://sumasales.co.ke/store/tomdaktari",
  product: {
    id: "product_123",
    name: "GymEffect Tablets",
    category: "BF Suma",
    description: "A BF Suma supplement.",
    benefits: ["Supports an active lifestyle"],
    price: "K.sh 2,500.00",
    usage: "As directed on the pack.",
  },
  products: [
    {
      id: "product_123",
      name: "GymEffect Tablets",
      category: "BF Suma",
      benefits: ["Supports an active lifestyle"],
    },
  ],
  metrics: {
    windowDays: 30,
    posts: 27,
    views: 202,
    engagement: 11,
    linkTaps: 12,
    leads: 0,
    convertedLeads: 0,
    storeViews: 8,
    orderTaps: 3,
    confirmedRevenueKes: 0,
    confirmedPayments: 0,
    topProducts: [{ name: "GymEffect Tablets", taps: 1 }],
  },
};

describe("SumaGrowth plan parsing", () => {
  it("parses direct and fenced JSON into a complete campaign", () => {
    for (const raw of [
      JSON.stringify(plan),
      "```json\n" + JSON.stringify(plan) + "\n```",
    ]) {
      const parsed = parseGrowthPlan(raw);
      expect(parsed.platform).toBe("facebook");
      expect(parsed.budgetKes).toBe(2500);
      expect(parsed.hashtags).toEqual(["#SumaSales", "#BFSuma", "#GymEffect"]);
      expect(parsed.caption).toContain("WhatsApp");
      expect(parsed.contentPlan).toHaveLength(7);
      expect(parsed.contentPlan[2].channel).toBe("instagram");
      expect(parsed.contentPlan[5].format).toBe("message");
      expect(parsed.whatsappKit.objections).toHaveLength(3);
      expect(parsed.adAngles).toHaveLength(3);
      expect(parsed.offerHeadline).toContain("simpler daily routine");
    }
  });

  it("normalises hashtags and falls back to the brand tag", () => {
    const parsed = parseGrowthPlan(
      JSON.stringify({ ...plan, hashtags: ["  ", "#one", "one", "#two!"] }),
    );
    expect(parsed.hashtags).toEqual(["#one", "#two"]);
  });

  it("refuses a customer-facing cure claim", () => {
    expect(findForbiddenHealthClaim("This product cures diabetes.")).toBe("cures");
    expect(() =>
      parseGrowthPlan(
        JSON.stringify({
          ...plan,
          caption:
            "This product cures diabetes and replaces the need for your current routine, so order today.",
        }),
      ),
    ).toThrow(/health claim/i);
    expect(() =>
      parseGrowthPlan(
        JSON.stringify({
          ...plan,
          paidAdsRecommendation:
            "Tell the audience this supplement treats infections and heals the underlying condition.",
        }),
      ),
    ).toThrow(/health claim/i);
    expect(() =>
      parseGrowthPlan(
        JSON.stringify({
          ...plan,
          contentPlan: [
            { ...plan.contentPlan[0], caption: "This product treats the underlying condition and replaces your routine, so order today." },
            ...plan.contentPlan.slice(1),
          ],
        }),
      ),
    ).toThrow(/health claim/i);
    expect(() =>
      parseGrowthPlan(
        JSON.stringify({
          ...plan,
          whatsappKit: {
            ...plan.whatsappKit,
            close: "This product heals you, so send the money now.",
          },
        }),
      ),
    ).toThrow(/health claim/i);
  });

  it("repairs a stray CJK token where a JSON string quote should be", () => {
    const broken = JSON.stringify(plan).replace(
      '"hook":"Day 5: a practical reason to start"',
      '"hook":了解 Signs of blood sugar challenges"',
    );
    const parsed = parseGrowthPlan(broken);
    expect(parsed.contentPlan[4].hook).toContain("Signs of blood sugar challenges");
  });

  it("allows a buyer question to mention cure while gating the seller's answer", () => {
    const parsed = parseGrowthPlan(
      JSON.stringify({
        ...plan,
        whatsappKit: {
          ...plan.whatsappKit,
          objections: [
            {
              objection: "Does this product cure diabetes?",
              response:
                "The product is designed to support your wellness routine. I will confirm the supplied facts with you before you decide.",
            },
            ...plan.whatsappKit.objections.slice(1),
          ],
        },
      }),
    );
    expect(parsed.whatsappKit.objections[0].objection).toContain("cure");
  });

  it("allows the internal compliance note to discuss what not to claim", () => {
    const parsed = parseGrowthPlan(
      JSON.stringify({
        ...plan,
        complianceNotes: "Never say the product cures, treats or prevents disease.",
      }),
    );
    expect(parsed.complianceNotes).toContain("cures");
  });

  it("rejects a malformed or incomplete model answer", () => {
    expect(() => parseGrowthPlan("not json")).toThrow(/usable campaign plan/i);
    expect(() =>
      parseGrowthPlan(JSON.stringify({ ...plan, objective: "" })),
    ).toThrow(/objective/i);
  });
});

describe("SumaGrowth prompt and workflow", () => {
  it("sends only supplied business facts and measured numbers", () => {
    const prompt = buildGrowthPrompt(context);
    expect(prompt).toContain("Tom Daktari");
    expect(prompt).toContain("GymEffect Tablets");
    expect(prompt).toContain("WhatsApp link taps: 12");
    expect(prompt).toContain("KES 0");
    expect(prompt).toContain("customer counts when they send you a message");
    expect(prompt).toContain("ready to launch");
    expect(prompt).toContain("paid spend and discounts still require");
    expect(prompt).not.toContain("draft for owner approval");
    expect(prompt).not.toContain("undefined");
  });

  it("creates one honest step for every specialist", () => {
    const steps = buildGrowthSteps(context, parseGrowthPlan(JSON.stringify(plan)));
    expect(steps.map((step) => step.agent)).toEqual([
      "director",
      "research",
      "seo",
      "creative",
      "paid_ads",
      "sales",
      "analytics",
    ]);
    expect(steps.every((step) => step.status === "done")).toBe(true);
    expect(steps[4].output).toContain("spend requires owner approval");
    expect(steps[3].output).toContain("Seven-day content sprint: 7");
    expect(steps[5].output).toContain("First reply");
  });

  it("turns provider noise into an actionable message", () => {
    expect(friendlyGrowthError(new Error("503 Service Unavailable"))).toMatch(/busy right now/i);
    expect(friendlyGrowthError(new Error("GOOGLE_API_KEY not configured"))).toMatch(/not configured/i);
    expect(friendlyGrowthError(new Error("Useful parse detail"))).toMatch(/could not finish/i);
  });

  it("auto-approves complete $0 campaigns for every seller", () => {
    expect(
      shouldAutoApproveGrowthCampaign({ budgetKes: 0, contentPlanLength: 7 }),
    ).toBe(true);
    expect(
      shouldAutoApproveGrowthCampaign({ budgetKes: 2500, contentPlanLength: 7 }),
    ).toBe(false);
    expect(
      shouldAutoApproveGrowthCampaign({ budgetKes: 0, contentPlanLength: 6 }),
    ).toBe(false);
  });

  it("builds the storefront landing and tracked UTM links", () => {
    const code = growthCampaignCode("product_123", Date.UTC(2026, 10, 2), () => 0.5);
    expect(code).toMatch(/^sg_/);
    const links = buildGrowthLinks({
      baseUrl: "https://sumasales.co.ke/",
      storeSlug: "tomdaktari",
      campaignCode: code,
      productId: "product_123",
    });
    expect(links.landingUrl).toBe(`https://sumasales.co.ke/g/${code}`);
    expect(links.trackingUrl).toContain("utm_source=sumagrowth");
    expect(links.trackingUrl).toContain(`utm_campaign=${code}`);
    expect(links.trackingUrl).toContain("utm_content=product_123");
    expect(links.storeUrl).toContain("/store/tomdaktari");
    expect(links.storeUrl).toContain(`utm_campaign=${code}`);
  });
});
