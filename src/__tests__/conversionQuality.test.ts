import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  detectCommentLanguage,
  isBorderlineReason,
  worstLanguageRatio,
  weeklySampleSize,
  LANGUAGE_SILENCE_ALARM_RATIO,
} from "../convex/silencePolicy";
import { ignorableReason, isIgnorableComment, extractAgreedPrice, caseAThreadTail } from "../convex/commentConversation";
import { classifyInboundDetailed, inboundSilenceReason } from "../convex/relevancePolicy";
import {
  clampToEatSendWindow,
  isWithinEatSendWindow,
  formatKshPrice,
  productAnchor,
  kenyanNextQuestions,
  buildStepBrief,
  orderLadder,
  angleIndexForSlot,
  rungScore,
} from "../convex/followUpCopy";
import { normalizeKenyanPhone, remainingBudget, GLOBAL_LIFETIME_FOLLOW_UP_CAP } from "../convex/followUpIdentity";

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const HOUR = 60 * 60 * 1000;

/** A timestamp whose EAT wall-clock hour is `eatHour` on the given UTC day. */
function atEatHour(utcDay: number, eatHour: number): number {
  return Date.UTC(2026, 9, utcDay, eatHour - 3, 0, 0); // EAT = UTC+3
}

// ─── P1-8 — silence reason codes + language slicing ─────────────────────────

describe("P1-8 — every silence carries a reason code", () => {
  it("Case D reports WHICH rule fired, not just 'ignore'", () => {
    expect(ignorableReason("umbwa wewe")).toBe("insult");
    expect(ignorableReason("this is ai")).toBe("ai_accusation");
    expect(ignorableReason("herbalife is better")).toBe("competitor_mention");
    expect(ignorableReason("check my shop https://bit.ly/x")).toBe("link_spam");
    expect(ignorableReason("🔥🔥🔥")).toBe("emoji_only");
    expect(ignorableReason("hello")).toBe("single_word_no_question");
    expect(ignorableReason("bei ni ngapi?")).toBeNull();
  });

  it("isIgnorableComment is exactly the reason-code wrapper", () => {
    for (const text of ["umbwa", "🔥", "https://x.co", "nataka bei ngapi?", "hii ni poa sana"]) {
      expect(isIgnorableComment(text)).toBe(ignorableReason(text) !== null);
    }
  });

  it("the relevance gate explains its own silence", () => {
    expect(classifyInboundDetailed("")).toEqual({ verdict: "irrelevant", reason: "empty" });
    expect(classifyInboundDetailed("I love you").reason).toBe("always_silence_phrase");
    expect(classifyInboundDetailed("it is a scam").reason).toBe("objection_no_product_context");
    expect(classifyInboundDetailed("hello").reason).toBe("bare_greeting");
    expect(classifyInboundDetailed("who will win the World Cup").reason).toBe("off_topic");
    // …and never claims a reason when it actually answered.
    expect(classifyInboundDetailed("bei ni ngapi").reason).toBe("product_or_health_intent");
    expect(inboundSilenceReason("bei ni ngapi")).toBeNull();
    expect(inboundSilenceReason("hello")).toBe("bare_greeting");
    // A greeting is silence on the field but answered on the paid engine.
    expect(inboundSilenceReason("hello", { lane: "engine" })).toBeNull();
  });
});

describe("P1-8 — silence rate by platform AND language", () => {
  it("labels English, Swahili and Sheng apart", () => {
    expect(detectCommentLanguage("Hello, how much is the price?")).toBe("english");
    expect(detectCommentLanguage("nataka hii bei")).toBe("swahili");
    expect(detectCommentLanguage("inafanyaje kazi hii")).toBe("swahili");
    // Sheng marker…
    expect(detectCommentLanguage("sasa nikaambiwa bei ni ngapi")).toBe("sheng");
    // …and plain code-switching, the common Kenyan case.
    expect(detectCommentLanguage("hi, how much is bei").toLowerCase()).toBe("sheng");
    expect(detectCommentLanguage("niko interested, nipe price")).toBe("sheng");
  });

  it("flags the reasons a cheap second opinion is worth spending on", () => {
    expect(isBorderlineReason("off_topic")).toBe(true);
    expect(isBorderlineReason("bare_greeting")).toBe(true);
    // Spam is obviously right — reviewing it is pure noise.
    expect(isBorderlineReason("link_spam")).toBe(false);
    expect(isBorderlineReason("emoji_only")).toBe(false);
    expect(isBorderlineReason("competitor_mention")).toBe(false);
  });

  it("reports the 3x Sheng-vs-English alarm the owner asked for", () => {
    const rates = {
      english: { total: 100, silenced: 10 },
      sheng: { total: 100, silenced: 30 },
    };
    const ratio = worstLanguageRatio(rates)!;
    expect(ratio.worst).toBe("sheng");
    expect(ratio.best).toBe("english");
    expect(ratio.ratio).toBeCloseTo(3, 5);
    expect(ratio.ratio).toBeGreaterThanOrEqual(LANGUAGE_SILENCE_ALARM_RATIO);
  });

  it("never raises an alarm on a token sample", () => {
    expect(worstLanguageRatio({ english: { total: 2, silenced: 0 }, sheng: { total: 1, silenced: 1 } })).toBeNull();
    expect(worstLanguageRatio({ english: { total: 50, silenced: 10 } })).toBeNull();
  });

  it("the weekly sample scales with volume but stays reviewable", () => {
    expect(weeklySampleSize(0)).toBe(0);
    expect(weeklySampleSize(6)).toBe(5);
    expect(weeklySampleSize(100)).toBe(10);
    expect(weeklySampleSize(10_000)).toBe(25);
  });
});

// ─── P1-9 — EAT window + Kenyan copy ────────────────────────────────────────

describe("P1-9 — 08:00-20:00 EAT, clamped at SCHEDULE time", () => {
  it("never moves a follow-up earlier, only into the window", () => {
    const oneAm = atEatHour(10, 1);
    const clamped = clampToEatSendWindow(oneAm);
    expect(clamped).toBeGreaterThanOrEqual(oneAm);
    expect(isWithinEatSendWindow(clamped)).toBe(true);
    // A 1am chat lands at 08:00 EAT the same morning — not 1am, not tomorrow.
    expect(new Date(clamped + 3 * HOUR).getUTCHours()).toBe(8);
    expect(new Date(clamped + 3 * HOUR).getUTCDate()).toBe(10);
  });

  it("leaves an in-window schedule untouched", () => {
    const twoPm = atEatHour(10, 14);
    expect(clampToEatSendWindow(twoPm)).toBe(twoPm);
    expect(isWithinEatSendWindow(twoPm)).toBe(true);
  });

  it("pushes an evening schedule to the next morning", () => {
    const ninePm = atEatHour(10, 21);
    const clamped = clampToEatSendWindow(ninePm);
    expect(clamped).toBeGreaterThan(ninePm);
    const eat = new Date(clamped + 3 * HOUR);
    expect(eat.getUTCHours()).toBe(8);
    expect(eat.getUTCDate()).toBe(11); // next day
  });

  it("boundary hours are respected exactly", () => {
    expect(isWithinEatSendWindow(atEatHour(10, 8))).toBe(true); // 08:00 open
    expect(isWithinEatSendWindow(atEatHour(10, 19))).toBe(true); // 19:59 ok
    expect(isWithinEatSendWindow(atEatHour(10, 20))).toBe(false); // 20:00 closed
    expect(isWithinEatSendWindow(atEatHour(10, 7))).toBe(false); // 07:00 too early
    // An hour inside the closed zone clamps to the open edge.
    expect(clampToEatSendWindow(atEatHour(10, 7))).toBe(atEatHour(10, 8));
  });
});

describe("P1-9 — per-step product + price anchor", () => {
  it("formats a catalogue price into the figure a Kenyan recognises", () => {
    expect(formatKshPrice("2700")).toBe("KSh 2,700");
    expect(formatKshPrice("KSh 2,700")).toBe("KSh 2,700");
    expect(formatKshPrice("KES1500")).toBe("KSh 1,500");
    expect(formatKshPrice("1,500")).toBe("KSh 1,500");
    expect(formatKshPrice("")).toBeNull();
    expect(formatKshPrice("ask distributor")).toBeNull(); // never invent a figure
    expect(formatKshPrice(null)).toBeNull();
  });

  it("names THE product they asked about, with its price when on file", () => {
    expect(productAnchor("ArthroXtra", "2700")).toBe("ArthroXtra at KSh 2,700");
    expect(productAnchor("ArthroXtra", null)).toBe("ArthroXtra");
    expect(productAnchor(undefined, undefined)).toBe("the product");
  });

  it("bakes in the three things Kenyans always ask next", () => {
    for (const step of [1, 2, 3]) {
      const copy = kenyanNextQuestions(step);
      expect(copy.toLowerCase()).toContain("countr");
      expect(copy.toLowerCase()).toContain("pay on delivery");
      expect(copy).toContain("Nairobi same-day, upcountry 24-48h");
    }
    // A distributor's own county timing replaces the default verbatim.
    expect(kenyanNextQuestions(1, "Mombasa same-day, coast 24h")).toContain("Mombasa same-day");
    expect(kenyanNextQuestions(3)).toContain("last check-in");
  });

  it("the brief every rung is handed carries angle + anchor + facts", () => {
    const brief = buildStepBrief({ step: 2, productName: "YouthEver", price: "1500" });
    expect(brief).toContain("ANGLE:");
    expect(brief).toContain("YouthEver at KSh 1,500");
    expect(brief.toLowerCase()).toContain("pay on delivery");
    // step numbers outside 1..3 are clamped rather than crashing the prompt.
    expect(buildStepBrief({ step: 9, productName: "X" })).toContain("last check-in");
  });
});

// ─── P1-10 — one person, one cap ────────────────────────────────────────────

describe("P1-10 — follow-up state keyed by phone, capped globally", () => {
  it("normalises every Kenyan way of writing one number to one person", () => {
    expect(normalizeKenyanPhone("0712345678")).toBe("254712345678");
    expect(normalizeKenyanPhone("+254 712 345 678")).toBe("254712345678");
    expect(normalizeKenyanPhone("254712345678")).toBe("254712345678");
    expect(normalizeKenyanPhone("712345678")).toBe("254712345678");
    expect(normalizeKenyanPhone("0110123456")).toBe("254110123456");
  });

  it("rejects anything that is not a Kenyan mobile number", () => {
    expect(normalizeKenyanPhone("")).toBeNull();
    expect(normalizeKenyanPhone(null)).toBeNull();
    expect(normalizeKenyanPhone("0712345")).toBeNull(); // too short
    expect(normalizeKenyanPhone("0201234567")).toBeNull(); // landline prefix
    expect(normalizeKenyanPhone("12345")).toBeNull();
    expect(normalizeKenyanPhone("nairobi")).toBeNull();
  });

  it("the lifetime cap is ONE number shared by every lane", () => {
    expect(GLOBAL_LIFETIME_FOLLOW_UP_CAP).toBe(3);
    expect(remainingBudget(0)).toBe(3);
    expect(remainingBudget(2)).toBe(1);
    expect(remainingBudget(3)).toBe(0);
    expect(remainingBudget(9)).toBe(0); // never negative — no "credit" from over-sending
  });
});

// ─── P1-11 — teach the ladder what worked ───────────────────────────────────

describe("P1-11 — the ladder re-ranks per product", () => {
  it("keeps the default order until real volume says otherwise", () => {
    expect(orderLadder({})).toEqual([1, 2, 3]);
    // One lucky conversion on one send must NOT reshuffle the ladder.
    expect(orderLadder({ 3: { sent: 1, converted: 1 } })).toEqual([1, 2, 3]);
  });

  it("moves the genuinely winning rung to day+1", () => {
    const order = orderLadder({
      1: { sent: 40, converted: 4 },
      2: { sent: 40, converted: 16 },
      3: { sent: 40, converted: 2 },
    });
    expect(order[0]).toBe(2); // reassurance wins → its angle fires first
    expect(order[order.length - 1]).toBe(3);
  });

  it("the smoothing prior is honest about small samples", () => {
    expect(rungScore(undefined)).toBeCloseTo(0.25, 5);
    expect(rungScore({ sent: 0, converted: 0 })).toBeCloseTo(0.25, 5);
    expect(rungScore({ sent: 10, converted: 9 })).toBeGreaterThan(rungScore({ sent: 10, converted: 1 }));
  });

  it("a slot resolves through the learned order, identity by default", () => {
    expect(angleIndexForSlot(1, null)).toBe(0);
    expect(angleIndexForSlot(3, null)).toBe(2);
    expect(angleIndexForSlot(1, [2, 1, 3])).toBe(1); // rung 2's angle goes first
    expect(angleIndexForSlot(2, [2, 1, 3])).toBe(0);
    // Out-of-range steps still land on a real angle.
    expect(angleIndexForSlot(9, null)).toBe(2);
    expect(angleIndexForSlot(0, null)).toBe(0);
  });
});

// ─── P1-12 — surgical Case A handoff ────────────────────────────────────────

describe("P1-12 — the Case A handoff payload", () => {
  const thread = [
    { role: "customer", message: "bei ni ngapi ya ArthroXtra?" },
    { role: "ai", message: "Ni KSh 2,700 fafanua moja" },
    { role: "customer", message: "sawa, 2700 nitawaletea wapi" },
    { role: "ai", message: "Nairobi same-day, nikutumie wapi?" },
    { role: "customer", message: "niko Kasarani, 0712345678" },
  ];

  it("the customer's own figure wins over the catalogue price", () => {
    expect(extractAgreedPrice(thread, "9999")).toBe("KSh 2,700");
    // No figure in the thread at all → the honest catalogue fallback.
    expect(extractAgreedPrice([{ role: "customer", message: "poa" }], "2700")).toBe("KSh 2,700");
    // Nothing on file and nothing said → null, never an invented price.
    expect(extractAgreedPrice([{ role: "customer", message: "poa" }], null)).toBeNull();
    expect(extractAgreedPrice(undefined, undefined)).toBeNull();
  });

  it("ignores numbers that are not prices", () => {
    // A phone number in the thread must never be reported as an agreed price.
    expect(extractAgreedPrice([{ role: "customer", message: "call me 0712345678" }], null)).toBeNull();
  });

  it("the tail carries BOTH sides so the distributor answers mid-conversation", () => {
    const tail = caseAThreadTail(thread);
    expect(tail).toContain("THEM: bei ni ngapi ya ArthroXtra?");
    expect(tail).toContain("YOU: Nairobi same-day");
    expect(tail).toContain("THEM: niko Kasarani, 0712345678");
    expect(caseAThreadTail([])).toBe("");
    expect(caseAThreadTail(undefined)).toBe("");
  });
});

// ─── Wiring contracts — the source actually does what the policy says ───────

describe("P1-8/9/10/11/12 wiring (source contracts)", () => {
  const followUps = read("src/convex/followUps.ts");
  const fbFollowUps = read("src/convex/fbFollowUps.ts");
  const leads = read("src/convex/leads.ts");
  const digest = read("src/convex/commentConversation.ts");
  const identity = read("src/convex/followUpIdentity.ts");
  const audit = read("src/convex/silenceAudit.ts");
  const schema = read("src/convex/schema.ts");

  it("P1-9 — both ladders clamp the SCHEDULE, not just the send", () => {
    for (const src of [followUps, fbFollowUps]) {
      expect(src).toContain("clampToEatSendWindow(now +");
      expect(src).toContain("isWithinEatSendWindow(now)");
      expect(src).toContain("buildStepBrief({");
    }
  });

  it("P1-9 — both ladders price the rung from the live catalogue", () => {
    expect(followUps).toContain("internal.followUpIdentity.productPrice");
    expect(fbFollowUps).toContain("internal.followUpIdentity.productPrice");
  });

  it("P1-10 — the cap is checked at schedule time AND at send time", () => {
    for (const src of [followUps, fbFollowUps]) {
      expect(src).toContain('skipped: "global_cap"');
      expect(src).toContain("_budgetForCommenter");
      expect(src).toContain("linkPhoneToPerson");
    }
    expect(identity).toContain("GLOBAL_LIFETIME_FOLLOW_UP_CAP = 3");
    expect(schema).toContain("followUpLedger: defineTable");
  });

  it("P1-11 — sends and Case A conversions are both recorded", () => {
    expect(followUps).toContain("lane: \"ig\"");
    expect(fbFollowUps).toContain("lane: \"fb\"");
    expect(followUps).toContain("internal.followUpIdentity.ladderOrder");
    expect(fbFollowUps).toContain("internal.followUpIdentity.ladderOrder");
    expect(identity).toContain("noteCaseAConversion");
    expect(read("src/convex/igEngagement.ts")).toContain("noteCaseAConversion");
    expect(read("src/convex/zernioAccounts.ts")).toContain("noteCaseAConversion");
    expect(schema).toContain("followUpOutcomes: defineTable");
  });

  it("P1-12 — the digest carries the handoff FIRST, untruncated", () => {
    expect(schema).toContain("silencedComments: defineTable");
    expect(leads).toContain("caseARows");
    expect(leads).toContain("extractAgreedPrice");
    expect(leads).toContain("caseAThreadTail");
    const handoff = digest.indexOf("READY TO CLOSE — HUMAN HANDOFF");
    const readySection = digest.indexOf("*🔥 READY TO BUY");
    expect(handoff).toBeGreaterThan(-1);
    // Rendered before every other section, so the fixed-size slice at the end
    // of buildMergedDigest can never truncate a handoff.
    expect(handoff).toBeLessThan(readySection);
  });

  it("P1-8 — the audit writes the ledger, the counters and the weekly cron", () => {
    expect(audit).toContain("recordVerdict = internalMutation");
    expect(audit).toContain("commentVerdictDays");
    expect(audit).toContain("cronWeeklyReview");
    expect(audit).toContain("_secondOpinion");
    expect(read("src/convex/crons.ts")).toContain("internal.silenceAudit.cronWeeklyReview");
    expect(audit).toContain("byLanguage");
    expect(audit).toContain("alarm");
  });
});
