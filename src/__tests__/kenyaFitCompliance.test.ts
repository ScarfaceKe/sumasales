import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  BANNED_CURE_CLAIMS_SW,
  CURE_CLAIM_RULE,
  PRICE_HONESTY_RULE,
  hasCureClaim,
  priceIsVerified,
  statesUnverifiedPrice,
} from "../convex/complianceKe";
import { COMPLIANCE_KE } from "../convex/regionalMarketing";
import {
  COMMENT_CONDUCT_RULES,
  buildDmHandoffMessage,
  buildNoWhatsAppDmReply,
  buildScreeningDmMessage,
} from "../convex/commentConversation";
import { kenyanNextQuestions } from "../convex/followUpCopy";
import {
  PHONE_CONSENT_NOTICE,
  PII_RETENTION_RULES,
  CONTACT_RETENTION_DAYS,
  isPastRetention,
  redactPatch,
  withConsentNotice,
} from "../convex/consentPolicy";
import { USER_OWNED_TABLES } from "../convex/purgeTestData";
import { threadReplyLanguage } from "../convex/silencePolicy";
import { harvestSlangCandidates, AUTO_APPROVE_COUNT } from "../convex/slangHarvest";
import { knownSlangPhrases } from "../convex/slangKenya";
import { median, renderOperatorDigest, type DigestStats } from "../convex/operatorDigest";

/**
 * KENYA FIT & COMPLIANCE (P2) + the observability piece (P3).
 * Behavioural pins for the parts an auditor or a Kenyan customer notices
 * first: what the bot may claim, what it says when it does not know, how it
 * asks for a number, how long it keeps it, which language it answers in,
 * and whether the operator can see any of it.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

// ─── 1. Regulatory line: supports, never cures — in BOTH languages ─────────

describe("cure claims are banned in English AND Swahili", () => {
  it("the Swahili equivalents are named explicitly", () => {
    for (const phrase of ["inaponya", "inatibu", "kutibu", "tiba", "tibu"]) {
      expect(BANNED_CURE_CLAIMS_SW).toContain(phrase);
      expect(hasCureClaim(`Hii inaponya sugar ${phrase}`)).toBe(true);
    }
    expect(hasCureClaim("This cures diabetes in one week")).toBe(true);
    expect(hasCureClaim("it treats high blood pressure")).toBe(true);
  });

  it("safe wording is never flagged", () => {
    // The bot's own disclaimer and the seasonal quote must survive the check.
    expect(hasCureClaim("these are immunity-support supplements, not a cure")).toBe(false);
    expect(hasCureClaim("Prevention is better than cure")).toBe(false);
    expect(hasCureClaim("")).toBe(false);
    expect(hasCureClaim(undefined)).toBe(false);
  });

  it("the rule reaches every copy of the outbound rules", () => {
    const rules = `${COMPLIANCE_KE.rules.join(" ")} ${COMMENT_CONDUCT_RULES}`;
    expect(rules).toContain("inaponya");
    expect(COMMENT_CONDUCT_RULES).toContain(CURE_CLAIM_RULE);
    expect(COMPLIANCE_KE.rules.join(" ")).toMatch(/inaponya/);
    // and the reply prompt itself
    expect(read("src/convex/ai.ts")).toContain("CURE CLAIMS (English AND Swahili)");
  });
});

describe("price-not-verified → say confirm (mirrors the dosage rule)", () => {
  it("detects a price the catalog does not carry", () => {
    expect(priceIsVerified("Price: KSh 1,500")).toBe(true);
    expect(priceIsVerified("Price: ask distributor")).toBe(false);
    expect(priceIsVerified("")).toBe(false);
    expect(
      statesUnverifiedPrice({ reply: "It is KSh 1,500 only", productContext: "Price: ask distributor" }),
    ).toBe(true);
    expect(
      statesUnverifiedPrice({ reply: "It is KSh 1,500 only", productContext: "Price: KSh 1,500" }),
    ).toBe(false);
    // No figure quoted → nothing to verify.
    expect(statesUnverifiedPrice({ reply: "I'll confirm the price for you", productContext: "" })).toBe(false);
  });

  it("the rule text is in the comment conduct block, next to the dosage rule", () => {
    expect(COMMENT_CONDUCT_RULES).toContain(PRICE_HONESTY_RULE);
    expect(COMMENT_CONDUCT_RULES).toContain("NEVER invent prices, specs, dosages");
  });
});

// ─── 2. Money rails: "Lipa na M-Pesa" in the outbound copy ────────────────

describe("outbound templates say Lipa na M-Pesa", () => {
  it("the follow-up ladder names the rail", () => {
    expect(kenyanNextQuestions(1)).toMatch(/Lipa na M-Pesa/);
    expect(kenyanNextQuestions(2)).toMatch(/Lipa na M-Pesa/);
  });

  it("the DM handoff says it", () => {
    const dm = buildDmHandoffMessage({
      first: "Amina",
      product: "ArthroXtra",
      waLink: "https://wa.me/254700000000",
      storeUrl: null,
    });
    expect(dm).toMatch(/Lipa na M-Pesa|pay on delivery/);
    // and the consent notice rides the phone ask (see below)
    expect(dm).toContain(PHONE_CONSENT_NOTICE);
  });

  it("the language-matched CTA says it too", () => {
    const ai = read("src/convex/ai.ts");
    expect(ai).toContain("Lipa na M-Pesa au lipa unapopokea");
    expect(ai).toContain("Lipa na M-Pesa or pay on delivery");
  });
});

// ─── 3. Consent at collection (Data Protection Act 2019) ───────────────────

describe("phone collection carries a consent line", () => {
  it("the notice states purpose, retention and withdrawal", () => {
    expect(PHONE_CONSENT_NOTICE).toMatch(/DELETE/);
    expect(PHONE_CONSENT_NOTICE).toMatch(/12 months|miezi 12/);
    expect(PHONE_CONSENT_NOTICE).toMatch(/Data Protection Act 2019/);
    expect(withConsentNotice("send your number")).toContain(PHONE_CONSENT_NOTICE);
    expect(withConsentNotice("send your number")).toContain("send your number");
  });

  it("every template that asks for a number carries the notice", () => {
    expect(
      buildDmHandoffMessage({ first: "", product: "X", waLink: "", storeUrl: null }),
    ).toContain(PHONE_CONSENT_NOTICE);
    expect(buildNoWhatsAppDmReply("")).toContain(PHONE_CONSENT_NOTICE);
    expect(
      buildScreeningDmMessage({ first: "", screeningFee: "KSh 2,000", waLink: "" }),
    ).toContain(PHONE_CONSENT_NOTICE);
    // …and never truncates it away (the DM cap trims the description first).
    expect(
      buildDmHandoffMessage({
        first: "Barack",
        product: "Calcium & Vitamin D3 Milk Tablet",
        waLink: "https://wa.me/254700000000",
        storeUrl: "https://shop.example/very/long/store/path/that/keeps/going/on",
      }).length,
    ).toBeLessThanOrEqual(640);
    expect(
      buildDmHandoffMessage({
        first: "Barack",
        product: "Calcium & Vitamin D3 Milk Tablet",
        waLink: "https://wa.me/254700000000",
        storeUrl: "https://shop.example/very/long/store/path/that/keeps/going/on",
      }),
    ).toContain(PHONE_CONSENT_NOTICE);
  });

  it("the capture points stamp the consent date", () => {
    const ig = read("src/convex/igEngagement.ts");
    const zernio = read("src/convex/zernioAccounts.ts");
    expect(ig).toContain("phoneConsentAt: Date.now()");
    expect(zernio).toContain("phoneConsentAt: Date.now()");
    const schema = read("src/convex/schema.ts");
    expect(schema.match(/phoneConsentAt/g)?.length ?? 0).toBeGreaterThanOrEqual(4);
  });
});

// ─── 4. Retention schedule, wired to the purge tooling ────────────────────

describe("retention schedule (DPA 2019)", () => {
  it("contact PII has a defined window", () => {
    expect(CONTACT_RETENTION_DAYS).toBe(365);
    expect(PII_RETENTION_RULES.length).toBeGreaterThan(0);
    const now = Date.now();
    expect(isPastRetention(now - 400 * 86_400_000, CONTACT_RETENTION_DAYS, now)).toBe(true);
    expect(isPastRetention(now - 10 * 86_400_000, CONTACT_RETENTION_DAYS, now)).toBe(false);
    // No anchor → not provable → never deleted.
    expect(isPastRetention(undefined, CONTACT_RETENTION_DAYS, now)).toBe(false);
    // ISO strings (messengerConversations.lastActivity) parse too.
    expect(isPastRetention(new Date(now - 400 * 86_400_000).toISOString(), CONTACT_RETENTION_DAYS, now)).toBe(true);
  });

  it("redaction clears the PII and leaves a valid row", () => {
    const rule = PII_RETENTION_RULES.find((r) => r.table === "igInterestThreads")!;
    const patch = redactPatch(rule, { phone: "0712345678", location: "Nairobi" });
    expect(patch).toEqual({ phone: "", location: "" });
    // Already clean → nothing to write (the sweep is idempotent).
    expect(redactPatch(rule, { phone: "", location: undefined })).toEqual({});
  });

  it("every table in the schedule is also in the purge tooling", () => {
    // Retention and account deletion are two schedules over ONE ownership
    // model: a table only one of them knows about is a leak.
    for (const rule of PII_RETENTION_RULES) {
      expect(
        (USER_OWNED_TABLES as Record<string, string>)[rule.table],
        `${rule.table} has a retention rule but no owner field in purgeTestData`,
      ).toBeTruthy();
    }
  });

  it("the sweep runs on a cron and payment records are excluded", () => {
    const crons = read("src/convex/crons.ts");
    expect(crons).toContain("data-retention-sweep");
    expect(crons).toContain("retentionSweep.cronDailySweep");
    const tables = PII_RETENTION_RULES.map((r) => r.table);
    expect(tables).not.toContain("subscriptions"); // 7-year financial records
    expect(read("src/convex/retentionSweep.ts")).toContain("cronDailySweep");
  });
});

// ─── 5. Language: the THREAD's language, not the last message ──────────────

describe("thread language (P2-1)", () => {
  it("an explicit switch to Swahili/Sheng wins", () => {
    expect(threadReplyLanguage(["hello", "nataka bei"])).toBe("swahili");
    expect(threadReplyLanguage(["ok", "poa sasa"])).toBe("sheng");
  });

  it("a neutral last message does NOT break the thread's language", () => {
    // The bug this fixes: three Swahili messages then "ok" → English reply.
    expect(threadReplyLanguage(["nataka bei", "ni ngapi", "ok"])).toBe("swahili");
    expect(threadReplyLanguage(["sawa", "1000"])).toBe("swahili");
  });

  it("a genuinely English thread stays English", () => {
    expect(threadReplyLanguage(["hello", "how much is it", "thanks"])).toBe("english");
    expect(threadReplyLanguage([])).toBe("english");
    expect(threadReplyLanguage(["ok"])).toBe("english");
    // One stray street word mid-thread does not flip a solid English thread
    // (rule 2 needs at least half the earlier messages to be non-English).
    expect(threadReplyLanguage(["hello", "poa", "how much", "thanks"])).toBe("english");
  });

  it("the reply lanes feed it the whole conversation", () => {
    expect(read("src/convex/igEngagement.ts")).toContain("threadReplyLanguage(");
    expect(read("src/convex/ai.ts")).toContain("threadReplyLanguage(");
    expect(read("src/convex/ai.ts")).toContain("conversationHistory");
  });
});

// ─── 6. Slang harvest: the corpus is a living dataset ─────────────────────

describe("weekly slang harvest (P2-1)", () => {
  it("skips everything the corpus already knows", () => {
    const known = knownSlangPhrases();
    expect(known.size).toBeGreaterThan(50);
    expect(known.has("niaje")).toBe(true);
    expect(known.has("nimekaza")).toBe(true);

    const alreadyKnown = harvestSlangCandidates({
      texts: ["niaje msee", "niaje msee"],
      known,
    });
    expect(alreadyKnown).toEqual([]);
  });

  it("finds genuinely new phrases, with frequency and an example", () => {
    const found = harvestSlangCandidates({
      texts: [
        "vipi dada niko na fluu sasa",
        "dada yetu ameenda sokoni",
      ],
      known: new Set(["vipi"]),
    });
    const phrases = found.map((c) => c.phrase);
    expect(phrases).toContain("dada");
    expect(found.find((c) => c.phrase === "dada")?.count).toBeGreaterThanOrEqual(2);
    expect(found.find((c) => c.phrase === "dada")?.example).toContain("dada");
  });

  it("one typo in one comment never enters the review list", () => {
    const found = harvestSlangCandidates({ texts: ["xyzzyq only once"], known: new Set() });
    expect(found).toEqual([]);
  });

  it("strong candidates auto-approve; the gates consume the list", () => {
    expect(AUTO_APPROVE_COUNT).toBeGreaterThan(1);
    const crons = read("src/convex/crons.ts");
    expect(crons).toContain("slang-harvest-weekly");
    expect(crons).toContain("slangHarvest.cronWeeklyHarvest");
    // The gates pass the approved phrases into the classifier.
    expect(read("src/convex/igEngagement.ts")).toContain("extraSlangPhrases");
    expect(read("src/convex/zernioConnect.ts")).toContain("extraSlangPhrases");
    expect(read("src/convex/relevancePolicy.ts")).toContain("extraSlangPhrases");
  });
});

// ─── 7. Weekly operator digest (P3) ───────────────────────────────────────

const SAMPLE_STATS: DigestStats = {
  windowDays: 7,
  fromDay: "2026-10-01",
  toDay: "2026-10-08",
  comments: {
    total: 1000,
    replied: 960,
    silenced: 40,
    byPlatform: { instagram: { total: 700, silenced: 20 }, facebook: { total: 300, silenced: 20 } },
    byLanguage: { english: { total: 400, silenced: 4 }, sheng: { total: 400, silenced: 36 } },
  },
  queue: { processed: 402, errored: 3, p50LatencyMs: 4200, graphErrors: 1 },
  followUps: { fired: 120, cancelled: 14, converted: 9 },
  aiSpend: [{ label: "sumasales", usd: 1.234 }],
  aiSpendTotalUsd: 3.42,
};

describe("weekly operator digest (P3)", () => {
  it("renders every number the operator asked for", () => {
    const text = renderOperatorDigest(SAMPLE_STATS);
    expect(text).toContain("1000 seen · 960 replied · 40 silenced (4.0%)");
    expect(text).toContain("instagram 680/700");
    expect(text).toContain("p50 latency 4.2s");
    expect(text).toContain("3 errored");
    expect(text).toContain("Graph/rate-limit errors 1");
    expect(text).toContain("120 fired · 14 cancelled · 9 converted");
    expect(text).toContain("$3.42");
    expect(text).toContain("sumasales");
    // The P1-8 alarm rides along when one language is silenced much harder.
    expect(text).toContain("LANGUAGE ALARM");
  });

  it("p50 is the median, and empty samples are honest", () => {
    expect(median([])).toBeNull();
    expect(median([100])).toBe(100);
    expect(median([100, 200])).toBe(150);
    expect(median([100, 200, 5000])).toBe(200);
  });

  it("an empty week still renders (never a blank surface)", () => {
    const empty = renderOperatorDigest({
      ...SAMPLE_STATS,
      comments: { total: 0, replied: 0, silenced: 0, byPlatform: {}, byLanguage: {} },
      queue: { processed: 0, errored: 0, p50LatencyMs: null, graphErrors: 0 },
      followUps: { fired: 0, cancelled: 0, converted: 0 },
      aiSpend: [],
      aiSpendTotalUsd: 0,
    });
    expect(empty).toContain("0 seen");
    expect(empty).toContain("p50 latency n/a");
    expect(empty).toContain("$0.00");
  });

  it("ships on its own cron and lands in the admin feed", () => {
    const crons = read("src/convex/crons.ts");
    expect(crons).toContain("weekly-operator-digest");
    expect(crons).toContain("operatorDigest.cronWeeklyDigest");
    const digest = read("src/convex/operatorDigest.ts");
    expect(digest).toContain('alertType: "operator_digest"');
    expect(digest).toContain('severity: "info"');
    expect(read("src/convex/schema.ts")).toContain('v.literal("operator_digest")');
  });
});

// ─── 8. STK rails take customer payments, not just subscriptions (P2-2) ───

describe("customer STK payments (M-Pesa rails reused)", () => {
  it("a customer reference can never collide with a plan", async () => {
    const { newCustomerReference, validateCustomerPayment, MAX_CUSTOMER_AMOUNT_KSH } = await import(
      "../convex/customerPayments"
    );
    const { isCustomerReference, CUSTOMER_REFERENCE_PREFIX } = await import("../convex/subscriptions");

    const ref = newCustomerReference();
    expect(ref.startsWith(CUSTOMER_REFERENCE_PREFIX)).toBe(true);
    expect(ref).toMatch(/^CUST-[A-Z2-9]{6}$/);
    expect(isCustomerReference(ref)).toBe(true);
    // Subscription references always start SUMA- → the webhook branch can
    // never shadow a plan activation.
    expect(isCustomerReference("SUMA-7F3K2Q")).toBe(false);

    // Validation: a bad number, a zero amount and an over-ceiling amount are
    // all refused before any prompt can be sent.
    expect(validateCustomerPayment({ phone: "12345", amount: 100 }).ok).toBe(false);
    expect(validateCustomerPayment({ phone: "0712345678", amount: 0 }).ok).toBe(false);
    expect(validateCustomerPayment({ phone: "0712345678", amount: MAX_CUSTOMER_AMOUNT_KSH + 1 }).ok).toBe(false);
    const good = validateCustomerPayment({ phone: "0712345678", amount: 1500 });
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.phone).toBe("254712345678");
  });

  it("the webhook routes CUST- BEFORE the subscription lookup", () => {
    const subs = read("src/convex/subscriptions.ts");
    // Scope to the handler: the file reads the subscriptions table in plenty
    // of other queries (getCurrentPlan & co.), and those say nothing about
    // webhook routing — what must hold is that INSIDE handleMegapayWebhook
    // the customer branch is checked before any plan lookup runs.
    const handler = subs.slice(subs.indexOf("export const handleMegapayWebhook"));
    expect(handler, "the webhook handler must exist").not.toBe("");
    const branch = handler.indexOf("isCustomerReference(referenceCode)");
    const subscriptionLookup = handler.indexOf('query("subscriptions")');
    expect(branch, "the customer-payment branch must exist").toBeGreaterThan(-1);
    expect(subscriptionLookup).toBeGreaterThan(-1);
    expect(branch).toBeLessThan(subscriptionLookup);
    // …and the confirmation is hash-gated exactly like a plan activation.
    expect(subs).toContain("verifyPaymentCallbackSecret");
    expect(subs).toContain("applyCustomerPaymentWebhook");
  });

  it("nothing charges a customer without being asked", () => {
    const cp = read("src/convex/customerPayments.ts");
    expect(cp).toContain("export const initiateCustomerStk = action({");
    expect(cp).toContain("getAuthUserId");
    // No cron reaches this module: prompts are distributor-initiated only.
    expect(read("src/convex/crons.ts")).not.toContain("customerPayments");
    // A payment row is user-owned, so account deletion takes it too.
    expect(USER_OWNED_TABLES).toHaveProperty("customerPayments", "userId");
  });
});
