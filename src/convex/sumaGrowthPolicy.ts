/**
 * SUMAGROWTH AI — PURE GROWTH-WORKFORCE POLICY
 *
 * This module owns the contract between the real business data and the model:
 *   context in → one strict campaign plan out → ready-to-publish record.
 *
 * It is deliberately pure so the prompt, JSON parsing, health-claim gate,
 * hashtag normalisation and UTM builder are testable without a deployment or
 * a Gemini key. The Convex module only reads rows, calls AI, and persists.
 */
import { v } from "convex/values";
import { extractJsonObject } from "./postCopyPolicy";
import { WHATSAPP_TAP_NOTE } from "../lib/visitorPolicy";

export type GrowthProduct = {
  id: string;
  name: string;
  category: string;
  description?: string;
  benefits: string[];
  price?: string;
  usage?: string;
};

export type GrowthMetrics = {
  windowDays: number;
  posts: number;
  views: number;
  engagement: number;
  linkTaps: number;
  leads: number;
  convertedLeads: number;
  storeViews: number;
  orderTaps: number;
  confirmedRevenueKes: number;
  confirmedPayments: number;
  topProducts: Array<{ name: string; taps: number }>;
};

export type GrowthContext = {
  businessName: string;
  storeName: string;
  storeSlug: string;
  storeUrl: string;
  product: GrowthProduct;
  products: GrowthProduct[];
  metrics: GrowthMetrics;
};

export type GrowthContentItem = {
  day: number;
  channel: "facebook" | "instagram" | "whatsapp_status";
  format: "feed" | "story" | "message";
  hook: string;
  caption: string;
  cta: string;
};

export type GrowthFaq = {
  question: string;
  answer: string;
};

export type GrowthWhatsappKit = {
  firstReply: string;
  qualify: string;
  offer: string;
  objections: Array<{ objection: string; response: string }>;
  followUp: string;
  close: string;
};

export type GrowthAdAngle = {
  angle: string;
  audience: string;
  hook: string;
};

export type GrowthPlan = {
  marketBrief: string;
  objective: string;
  audience: string;
  platform: "facebook" | "instagram";
  caption: string;
  hashtags: string[];
  creativeBrief: string;
  seoRecommendation: string;
  paidAdsRecommendation: string;
  salesFollowUp: string;
  complianceNotes: string;
  budgetKes: number;
  successMetric: string;
  whyThisWillWork: string;
  // The launch kit. These make the campaign a complete selling system rather
  // than a caption: a focused offer page, a seven-day distribution sprint, the
  // exact WhatsApp conversation, and testable paid angles.
  offerHeadline: string;
  offerSubheadline: string;
  offerCta: string;
  landingBenefits: string[];
  faq: GrowthFaq[];
  seoKeywords: string[];
  contentPlan: GrowthContentItem[];
  whatsappKit: GrowthWhatsappKit;
  adAngles: GrowthAdAngle[];
};

export type GrowthStep = {
  agent: string;
  title: string;
  output: string;
  status: "done" | "failed";
};

/**
 * Every Premium seller's $0 campaign is hands-free. A complete seven-day plan
 * skips the approval click and arms its organic lane immediately. Paid budgets
 * never auto-approve: the owner must still authorise spend separately.
 */
export function shouldAutoApproveGrowthCampaign(input: {
  budgetKes: number;
  contentPlanLength: number;
}): boolean {
  return input.budgetKes === 0 && input.contentPlanLength >= 7;
}

export const growthContentItemValidator = v.object({
  day: v.number(),
  channel: v.union(
    v.literal("facebook"),
    v.literal("instagram"),
    v.literal("whatsapp_status"),
  ),
  format: v.union(
    v.literal("feed"),
    v.literal("story"),
    v.literal("message"),
  ),
  hook: v.string(),
  caption: v.string(),
  cta: v.string(),
});

export const growthFaqValidator = v.object({
  question: v.string(),
  answer: v.string(),
});

export const growthWhatsappKitValidator = v.object({
  firstReply: v.string(),
  qualify: v.string(),
  offer: v.string(),
  objections: v.array(
    v.object({
      objection: v.string(),
      response: v.string(),
    }),
  ),
  followUp: v.string(),
  close: v.string(),
});

export const growthAdAngleValidator = v.object({
  angle: v.string(),
  audience: v.string(),
  hook: v.string(),
});

export const growthPlanValidator = v.object({
  marketBrief: v.string(),
  objective: v.string(),
  audience: v.string(),
  platform: v.union(v.literal("facebook"), v.literal("instagram")),
  caption: v.string(),
  hashtags: v.array(v.string()),
  creativeBrief: v.string(),
  seoRecommendation: v.string(),
  paidAdsRecommendation: v.string(),
  salesFollowUp: v.string(),
  complianceNotes: v.string(),
  budgetKes: v.number(),
  successMetric: v.string(),
  whyThisWillWork: v.string(),
  offerHeadline: v.string(),
  offerSubheadline: v.string(),
  offerCta: v.string(),
  landingBenefits: v.array(v.string()),
  faq: v.array(growthFaqValidator),
  seoKeywords: v.array(v.string()),
  contentPlan: v.array(growthContentItemValidator),
  whatsappKit: growthWhatsappKitValidator,
  adAngles: v.array(growthAdAngleValidator),
});

export const growthStepValidator = v.object({
  agent: v.string(),
  title: v.string(),
  output: v.string(),
  status: v.union(v.literal("done"), v.literal("failed")),
});

/**
 * Customer-facing copy must never carry a cure/treat/heal/prevent claim.
 * The model is told this in the prompt; this is the hard second gate that
 * refuses to save a campaign if the instruction was ignored.
 */
const FORBIDDEN_HEALTH_CLAIM =
  /\b(cures?|cured|curing|treats?|treated|treating|treatment|heals?|healed|healing|prevents?|prevented|preventing|reverses?|reversed|reversing)\b|inaponya|inatibu|kuponya|kutibu|tiba\b|tibu\b|inaondoa ugonjwa|dawa ya ugonjwa/i;

export function findForbiddenHealthClaim(text: string): string | null {
  const match = text.match(FORBIDDEN_HEALTH_CLAIM);
  return match ? match[0] : null;
}

function requireText(
  source: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): string {
  const raw = source[key];
  const value = typeof raw === "string" ? raw.trim() : "";
  if (value.length < min) {
    throw new Error(`The AI response is missing a usable "${key}".`);
  }
  return value.slice(0, max).trim();
}

function normaliseHashtag(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^#+/, "")
    .replace(/[^A-Za-z0-9_]/g, "");
  return cleaned ? `#${cleaned}` : "";
}

function normaliseHashtags(raw: unknown): string[] {
  const values = Array.isArray(raw) ? raw : [];
  const seen = new Set<string>();
  const hashtags: string[] = [];
  for (const value of values) {
    if (typeof value !== "string") continue;
    const tag = normaliseHashtag(value);
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    hashtags.push(tag);
    if (hashtags.length >= 8) break;
  }
  return hashtags.length > 0 ? hashtags : ["#SumaSales"];
}

function parseBudget(raw: unknown): number {
  const value = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1_000_000, Math.round(value)));
}

/**
 * Model JSON is not always strict JSON: a caption occasionally contains a
 * literal newline or tab inside a quoted string, which JSON.parse rejects even
 * though the object is complete. Repair only control characters that occur
 * INSIDE strings, and drop trailing commas, so a real campaign is not thrown
 * away for a formatting quirk. Truncated JSON still fails closed.
 */
function escapeControlCharactersInsideStrings(text: string): string {
  let out = "";
  let inString = false;
  let escaped = false;
  for (const char of text) {
    if (escaped) {
      out += char;
      escaped = false;
      continue;
    }
    if (char === "\\" && inString) {
      out += char;
      escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      out += char;
      continue;
    }
    if (inString && char.charCodeAt(0) < 0x20) {
      if (char === "\n") out += "\\n";
      else if (char === "\r") out += "\\r";
      else if (char === "\t") out += "\\t";
      else out += `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`;
      continue;
    }
    out += char;
  }
  return out;
}

function extractLooseGrowthJson(raw: string | null | undefined): Record<string, unknown> | null {
  const direct = extractJsonObject<Record<string, unknown>>(raw);
  if (direct) return direct;
  if (typeof raw !== "string") return null;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  const candidate = raw
    .slice(start, end + 1)
    // The model occasionally drops a stray CJK token into an English string
    // (seen live: `"hook":了解 Signs...`). It sits where the opening quote
    // should be, so restore the quote before removing the ideographic ranges.
    .replace(/("[A-Za-z][A-Za-z0-9_]*"\s*:\s*)[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g, '$1"')
    .replace(/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g, "")
    // Trailing commas are another common model slip. The replacement only
    // touches commas directly before a closing brace/bracket.
    .replace(/,\s*([}\]])/g, "$1");
  try {
    const value = JSON.parse(escapeControlCharactersInsideStrings(candidate));
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function textList(
  raw: unknown,
  label: string,
  minItems: number,
  maxItems: number,
  minLength: number,
  maxLength: number,
): string[] {
  const values = Array.isArray(raw) ? raw : [];
  const cleaned = values
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter((value) => value.length >= minLength)
    .slice(0, maxItems)
    .map((value) => value.slice(0, maxLength).trim());
  if (cleaned.length < minItems) {
    throw new Error(`The AI response is missing a usable "${label}".`);
  }
  return cleaned;
}

function parseContentPlan(raw: unknown): GrowthContentItem[] {
  if (!Array.isArray(raw) || raw.length < 7) {
    throw new Error('The AI response is missing a usable "contentPlan" (7-day sprint).');
  }
  return raw.slice(0, 7).map((entry, index) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`The AI response has an unusable contentPlan item on day ${index + 1}.`);
    }
    const source = entry as Record<string, unknown>;
    const channel =
      source.channel === "instagram" || source.channel === "whatsapp_status"
        ? source.channel
        : "facebook";
    const format =
      source.format === "story" || source.format === "message"
        ? source.format
        : "feed";
    return {
      day: index + 1,
      channel,
      format: channel === "whatsapp_status" ? "message" : format,
      hook: requireText(source, "hook", 8, 180),
      caption: requireText(source, "caption", 20, 800),
      cta: requireText(source, "cta", 5, 120),
    };
  });
}

function parseFaq(raw: unknown): GrowthFaq[] {
  if (!Array.isArray(raw) || raw.length < 3) {
    throw new Error('The AI response is missing a usable "faq".');
  }
  return raw.slice(0, 5).map((entry, index) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`The AI response has an unusable FAQ item ${index + 1}.`);
    }
    const source = entry as Record<string, unknown>;
    return {
      question: requireText(source, "question", 8, 180),
      answer: requireText(source, "answer", 20, 500),
    };
  });
}

function parseWhatsappKit(raw: unknown): GrowthWhatsappKit {
  if (!raw || typeof raw !== "object") {
    throw new Error('The AI response is missing a usable "whatsappKit".');
  }
  const source = raw as Record<string, unknown>;
  const objectionsRaw = Array.isArray(source.objections) ? source.objections : [];
  const objections = objectionsRaw
    .slice(0, 5)
    .map((entry, index) => {
      if (!entry || typeof entry !== "object") {
        throw new Error(`The AI response has an unusable WhatsApp objection ${index + 1}.`);
      }
      const row = entry as Record<string, unknown>;
      return {
        objection: requireText(row, "objection", 8, 220),
        response: requireText(row, "response", 20, 600),
      };
    });
  if (objections.length < 3) {
    throw new Error('The AI response is missing usable WhatsApp objections.');
  }
  return {
    firstReply: requireText(source, "firstReply", 20, 700),
    qualify: requireText(source, "qualify", 20, 500),
    offer: requireText(source, "offer", 20, 600),
    objections,
    followUp: requireText(source, "followUp", 20, 600),
    close: requireText(source, "close", 10, 500),
  };
}

function parseAdAngles(raw: unknown): GrowthAdAngle[] {
  if (!Array.isArray(raw) || raw.length < 3) {
    throw new Error('The AI response is missing a usable "adAngles".');
  }
  return raw.slice(0, 4).map((entry, index) => {
    if (!entry || typeof entry !== "object") {
      throw new Error(`The AI response has an unusable ad angle ${index + 1}.`);
    }
    const source = entry as Record<string, unknown>;
    return {
      angle: requireText(source, "angle", 5, 120),
      audience: requireText(source, "audience", 10, 250),
      hook: requireText(source, "hook", 10, 300),
    };
  });
}

/**
 * Parse the model's JSON into the exact plan we allow to be stored. Throws a
 * human-readable error instead of writing half a campaign.
 */
export function parseGrowthPlan(raw: string | null | undefined): GrowthPlan {
  const source = extractLooseGrowthJson(raw);
  if (!source) {
    throw new Error("The AI did not return a usable campaign plan. Please run the cycle again.");
  }

  const plan: GrowthPlan = {
    marketBrief: requireText(source, "marketBrief", 40, 1400),
    objective: requireText(source, "objective", 10, 300),
    audience: requireText(source, "audience", 10, 500),
    platform: source.platform === "instagram" ? "instagram" : "facebook",
    caption: requireText(source, "caption", 40, 2200),
    hashtags: normaliseHashtags(source.hashtags),
    creativeBrief: requireText(source, "creativeBrief", 20, 1400),
    seoRecommendation: requireText(source, "seoRecommendation", 20, 1000),
    paidAdsRecommendation: requireText(source, "paidAdsRecommendation", 20, 1200),
    salesFollowUp: requireText(source, "salesFollowUp", 20, 1000),
    complianceNotes: requireText(source, "complianceNotes", 10, 1000),
    budgetKes: parseBudget(source.budgetKes),
    successMetric: requireText(source, "successMetric", 10, 300),
    whyThisWillWork: requireText(source, "whyThisWillWork", 20, 1000),
    offerHeadline: requireText(source, "offerHeadline", 8, 140),
    offerSubheadline: requireText(source, "offerSubheadline", 20, 320),
    offerCta: requireText(source, "offerCta", 5, 80),
    landingBenefits: textList(source.landingBenefits, "landingBenefits", 3, 5, 10, 220),
    faq: parseFaq(source.faq),
    seoKeywords: textList(source.seoKeywords, "seoKeywords", 5, 8, 2, 50),
    contentPlan: parseContentPlan(source.contentPlan),
    whatsappKit: parseWhatsappKit(source.whatsappKit),
    adAngles: parseAdAngles(source.adAngles),
  };

  // The internal market brief is allowed to discuss what not to claim. Every
  // piece of customer-facing copy — not just the caption — goes through the
  // hard gate before a campaign can be saved.
  const customerFacing: Array<[string, string]> = [
    ["caption", plan.caption],
    ["creativeBrief", plan.creativeBrief],
    ["paidAdsRecommendation", plan.paidAdsRecommendation],
    ["salesFollowUp", plan.salesFollowUp],
    ["offerHeadline", plan.offerHeadline],
    ["offerSubheadline", plan.offerSubheadline],
    ["offerCta", plan.offerCta],
    ...plan.landingBenefits.map((text, index) => [`landingBenefits[${index}]`, text] as [string, string]),
    ...plan.faq.flatMap((item, index) => [
      [`faq[${index}].question`, item.question] as [string, string],
      [`faq[${index}].answer`, item.answer] as [string, string],
    ]),
    ...plan.contentPlan.flatMap((item) => [
      [`contentPlan[${item.day}].hook`, item.hook] as [string, string],
      [`contentPlan[${item.day}].caption`, item.caption] as [string, string],
      [`contentPlan[${item.day}].cta`, item.cta] as [string, string],
    ]),
    ...[
      ["whatsappKit.firstReply", plan.whatsappKit.firstReply] as [string, string],
      ["whatsappKit.qualify", plan.whatsappKit.qualify] as [string, string],
      ["whatsappKit.offer", plan.whatsappKit.offer] as [string, string],
      ["whatsappKit.followUp", plan.whatsappKit.followUp] as [string, string],
      ["whatsappKit.close", plan.whatsappKit.close] as [string, string],
    ],
    // A buyer's question may legitimately contain the word "cure" ("does this
    // cure diabetes?"). Gate the SELLER's answer, never the customer's concern.
    ...plan.whatsappKit.objections.map(
      (item, index) =>
        [`whatsappKit.objections[${index}].response`, item.response] as [string, string],
    ),
    ...plan.adAngles.flatMap((item, index) => [
      [`adAngles[${index}].angle`, item.angle] as [string, string],
      [`adAngles[${index}].audience`, item.audience] as [string, string],
      [`adAngles[${index}].hook`, item.hook] as [string, string],
    ]),
  ];

  for (const [label, text] of customerFacing) {
    const claim = findForbiddenHealthClaim(text);
    if (claim) {
      throw new Error(
        `The AI returned a health claim ("${claim}") in ${label}. The campaign was not saved. Please run it again.`,
      );
    }
  }

  return plan;
}

export function formatKes(value: number): string {
  return `KES ${Math.max(0, Math.round(value)).toLocaleString("en-KE")}`;
}

/** Keep infrastructure/provider noise out of the distributor's approval UI. */
export function friendlyGrowthError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/503|service unavailable|high demand|429|rate limit|quota/i.test(message)) {
    return "The AI model is busy right now. The run was saved as failed — please try again in a minute.";
  }
  if (/GOOGLE_API_KEY|not configured/i.test(message)) {
    return "SumaGrowth AI is not configured yet. Ask the admin to add the Google API key.";
  }
  if (/health claim/i.test(message)) {
    return message;
  }
  if (/usable campaign plan|missing a usable/i.test(message)) {
    return message;
  }
  return "The growth cycle could not finish. The run was saved as failed; please try again.";
}

function productBlock(product: GrowthProduct): string {
  const description = product.description?.trim().slice(0, 1000) || "Not supplied.";
  const benefits = product.benefits.length > 0 ? product.benefits.join("; ") : "Not supplied.";
  const usage = product.usage?.trim().slice(0, 300) || "Not supplied.";
  return [
    `Name: ${product.name}`,
    `Category: ${product.category}`,
    `Price: ${product.price?.trim() || "Not set"}`,
    `Description: ${description}`,
    `Documented benefits: ${benefits}`,
    `How it is used: ${usage}`,
  ].join("\n");
}

function metricsBlock(metrics: GrowthMetrics): string {
  const top =
    metrics.topProducts.length > 0
      ? metrics.topProducts.map((p) => `${p.name} (${p.taps} taps)`).join("; ")
      : "No product-click data yet";
  return [
    `Window: last ${metrics.windowDays} days`,
    `Published posts: ${metrics.posts}`,
    `Views: ${metrics.views}`,
    `Likes/comments/shares: ${metrics.engagement}`,
    `WhatsApp link taps: ${metrics.linkTaps} (taps are not chats)`,
    `Leads: ${metrics.leads}`,
    `Leads marked converted: ${metrics.convertedLeads}`,
    `Store views (all time): ${metrics.storeViews}`,
    `Store order taps (all time): ${metrics.orderTaps}`,
    `Confirmed M-Pesa payments: ${metrics.confirmedPayments}`,
    `Confirmed revenue: ${formatKes(metrics.confirmedRevenueKes)}`,
    `Top products by store taps: ${top}`,
  ].join("\n");
}

/**
 * The prompt deliberately gives the model ONLY measured business facts and
 * the chosen product's supplied facts. It writes copy ready to publish, never
 * claims something is already live, and never invents a URL.
 */
export function buildGrowthPrompt(context: GrowthContext): string {
  const available =
    context.products.length > 1
      ? context.products.map((p) => p.name).join(", ")
      : "This is the only product selected.";
  return `You are SumaGrowth AI, the growth department for ${context.businessName}.

BUSINESS
- Store: ${context.storeName}
- Public storefront: ${context.storeUrl}
- Products available: ${available}

FOCUS PRODUCT (use only these supplied facts; never add medical claims)
${productBlock(context.product)}

MEASURED PERFORMANCE
${metricsBlock(context.metrics)}

YOUR JOB
Act as seven specialists and prepare ONE complete selling system ready to launch. The owner must be able to publish it without writing anything else.
1. Growth Director — choose the objective and one measurable success metric.
2. Market Intelligence Researcher — describe the audience and the buying motivation using the facts above.
3. SEO Specialist — recommend the storefront/product page improvement and the search phrases buyers actually use.
4. Creative Director — write the main caption, landing-page offer copy and a seven-day content sprint with a different angle each day.
5. Paid Advertising Specialist — recommend targeting and a conservative KES budget, plus three testable ad angles. The owner must approve any spend.
6. Sales & WhatsApp Specialist — write the exact human conversation: first reply, qualification, offer, three objection responses, follow-up and close.
7. Growth Analytics Specialist — explain the baseline steps and why this campaign can move them.

RULES
- A tap is not a customer: ${WHATSAPP_TAP_NOTE}. Treat WhatsApp taps as a top-of-funnel signal, never as a sale.
- Use ONLY the supplied product facts and measured numbers. If something is missing, say it is missing; never invent it.
- Do not claim the product cures, treats, heals, prevents or reverses any disease. Use "supports" language only when the supplied facts support it.
- Never invent testimonials, customer names, before/after results, stock levels, discounts, URLs, order counts or revenue.
- Do not claim the campaign is already live or that customers have responded. Write launch-ready copy, while paid spend and discounts still require the owner's approval.
- The main caption must be ready to post, mention ${context.product.name}, and invite the customer to chat on WhatsApp.
- Prefer organic-first: budgetKes may be 0.
- The seven-day sprint must be realistic for one person: one action per day, no two hard-sell posts in a row, and every caption ready to paste. Day 1 should use the main caption. Use at least two Instagram days, one WhatsApp Status day and one story format; do not make all seven days Facebook feed posts.
- WhatsApp replies must sound like a real Kenyan distributor: warm, short, human, never robotic or pushy. Ask before advising. Never diagnose.
- FAQ answers must use supplied facts only; when a fact is missing, say the owner will confirm it before the customer buys.
- Return ONLY valid JSON. No markdown fence, no commentary.

JSON SHAPE
{
  "marketBrief": "40-1400 characters",
  "objective": "10-300 characters",
  "audience": "10-500 characters",
  "platform": "facebook" or "instagram",
  "caption": "40-2200 characters",
  "hashtags": ["#example", "#example2"],
  "creativeBrief": "20-1400 characters",
  "seoRecommendation": "20-1000 characters",
  "paidAdsRecommendation": "20-1200 characters",
  "salesFollowUp": "20-1000 characters",
  "complianceNotes": "10-1000 characters",
  "budgetKes": 0,
  "successMetric": "10-300 characters",
  "whyThisWillWork": "20-1000 characters",
  "offerHeadline": "8-140 characters; the promise of the landing page",
  "offerSubheadline": "20-320 characters; who it is for and the next step",
  "offerCta": "5-80 characters; e.g. Chat with us on WhatsApp",
  "landingBenefits": ["three specific, supplied-fact benefits, each under 220 characters"],
  "faq": [
    {"question": "a real buyer question", "answer": "a supplied-fact answer under 500 characters"}
  ],
  "seoKeywords": ["five buyer search phrases"],
  "contentPlan": [
    {"day": 1, "channel": "facebook", "format": "feed", "hook": "short scroll-stopper", "caption": "ready-to-paste caption under 800 characters", "cta": "one clear next step"}
  ],
  "whatsappKit": {
    "firstReply": "20-700 characters, warm opening",
    "qualify": "20-500 characters, one useful question",
    "offer": "20-600 characters, the product and next step",
    "objections": [
      {"objection": "real concern", "response": "honest response under 600 characters"}
    ],
    "followUp": "20-600 characters, one respectful follow-up",
    "close": "10-500 characters, confirm the order without pressure"
  },
  "adAngles": [
    {"angle": "short angle name", "audience": "specific audience", "hook": "opening line under 300 characters"}
  ]
}

Return exactly 3 landingBenefits, 3 FAQ items, 5 seoKeywords, 7 contentPlan days (1 through 7), 3 objections and 3 adAngles.`;
}

export function buildGrowthSteps(
  context: GrowthContext,
  plan: GrowthPlan,
): GrowthStep[] {
  const m = context.metrics;
  const baseline =
    `Last ${m.windowDays} days: ${m.posts} posts, ${m.views} views, ` +
    `${m.linkTaps} WhatsApp taps, ${m.leads} leads, ${m.convertedLeads} marked converted. ` +
    `Confirmed revenue: ${formatKes(m.confirmedRevenueKes)}.`;
  return [
    {
      agent: "director",
      title: "Growth Director — objective set",
      output: `${plan.objective}\nSuccess metric: ${plan.successMetric}`,
      status: "done",
    },
    {
      agent: "research",
      title: "Market Intelligence — audience and motivation",
      output: `${plan.audience}\n\n${plan.marketBrief}`,
      status: "done",
    },
    {
      agent: "seo",
      title: "SEO Specialist — storefront search opportunity",
      output: plan.seoRecommendation,
      status: "done",
    },
    {
      agent: "creative",
      title: "Creative Director — offer page and seven-day sprint",
      output: `${plan.offerHeadline}\n${plan.offerSubheadline}\n\n${plan.creativeBrief}\n\nMain caption:\n${plan.caption}\n\nSeven-day content sprint: ${plan.contentPlan.length} ready-to-paste posts.`,
      status: "done",
    },
    {
      agent: "paid_ads",
      title: "Paid Ads Specialist — targeting and budget",
      output: `Suggested budget: ${formatKes(plan.budgetKes)} (spend requires owner approval)\n${plan.paidAdsRecommendation}`,
      status: "done",
    },
    {
      agent: "sales",
      title: "Sales & WhatsApp — full conversation playbook",
      output: `First reply:\n${plan.whatsappKit.firstReply}\n\nQualify:\n${plan.whatsappKit.qualify}\n\nOffer:\n${plan.whatsappKit.offer}\n\nFollow-up:\n${plan.whatsappKit.followUp}\n\nClose:\n${plan.whatsappKit.close}`,
      status: "done",
    },
    {
      agent: "analytics",
      title: "Growth Analytics — baseline and success signal",
      output: `${baseline}\n\nThe offer page records first-party views, WhatsApp taps and store taps. Only completed M-Pesa payments count as revenue; no revenue is attributed to a campaign until a payment is linked to one.\n\n${plan.whyThisWillWork}`,
      status: "done",
    },
  ];
}

/** Short, URL-safe campaign code used in the UTM parameters. */
export function growthCampaignCode(
  productId: string,
  now = Date.now(),
  random = Math.random,
): string {
  const product = productId.replace(/[^A-Za-z0-9]/g, "").slice(-6) || "product";
  const suffix = random().toString(36).slice(2, 6).padEnd(4, "0");
  return `sg_${now.toString(36)}_${product}_${suffix}`;
}

/**
 * Build the dedicated offer page and the UTM-tagged link the owner shares.
 * The page itself is campaign-specific; UTM parameters stay useful for any
 * downstream analytics and for the full-store hand-off.
 */
export function buildGrowthLinks(input: {
  baseUrl: string;
  storeSlug: string;
  campaignCode: string;
  productId: string;
}): { landingUrl: string; trackingUrl: string; storeUrl: string } {
  const base = input.baseUrl.replace(/\/+$/, "");
  const landingUrl = `${base}/g/${encodeURIComponent(input.campaignCode)}`;
  const query = new URLSearchParams({
    utm_source: "sumagrowth",
    utm_medium: "social",
    utm_campaign: input.campaignCode,
    utm_content: input.productId,
  });
  return {
    landingUrl,
    trackingUrl: `${landingUrl}?${query.toString()}`,
    storeUrl: `${base}/store/${encodeURIComponent(input.storeSlug)}?${query.toString()}`,
  };
}
