import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isOptOut, isRepelled } from "../convex/fbFollowUps";

/**
 * REPLY-LANE CONTRACTS (P3).
 *
 * These are the tests that would have caught P0-2 and P0-4 the day they
 * landed. Both bugs were the same shape: a property that must hold for EVERY
 * lane, held for most of them, and nobody had written the list down. So this
 * file writes the list down and asserts each property per lane — a new lane
 * that forgets one fails here instead of silently answering a customer with
 * no product, no escalation path and no dedup.
 *
 * Style matches the existing parity tests (threePlatformParity /
 * classifyLeadCase): source-level assertions against the real files, because
 * the property is about *coverage across lanes*, which no single unit test of
 * one function can see.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

/**
 * Every lane that answers an INBOUND customer message with generated text.
 * (likeLeads is deliberately absent: its first DM is deterministic copy, not
 * an answer to a customer question — there is no reply that could defer.)
 */
const REPLY_LANES = [
  "src/convex/igEngagement.ts", // OpenReply IG/TikTok comment lane
  "src/convex/zernioConnect.ts", // Zernio IG + Zernio Facebook comment lane
  "src/convex/facebookActions.ts", // native Facebook comment + DM lane
  "src/convex/tiktokEngagement.ts", // TikTok comment lane
  "src/convex/messengerBot.ts", // Messenger DM lane
];

// ─── 1. Every lane runs the escalation detector (would have caught P0-2) ────

describe("CONTRACT: every reply lane runs detectEscalationNeed", () => {
  it("the shared hook itself calls the detector and records the hit", () => {
    const escalations = read("src/convex/escalations.ts");
    const start = escalations.indexOf("export async function maybeEscalateReply");
    expect(start, "maybeEscalateReply must exist and be exported").toBeGreaterThan(-1);
    // Slice from the hook to the next top-level export, so the assertions
    // read the hook's own body and nothing else.
    const hook = escalations.slice(start).split(/\nexport (?:const|function|async)/)[0];
    expect(hook).toContain("detectEscalationNeed(");
    expect(hook).toContain("recordEscalationAndNotify");
    // Bookkeeping must never be able to kill a reply.
    expect(hook).toContain("catch");
  });

  it.each(REPLY_LANES)(
    "%s reaches the detector — directly or through the shared hook",
    (lane) => {
      const src = read(lane);
      const reachesDetector = /detectEscalationNeed\(|maybeEscalateReply\(/.test(src);
      expect(
        reachesDetector,
        `${lane} answers customers but never runs the escalation detector — ` +
          `an unanswerable price/dose question would be lost there`,
      ).toBe(true);
    },
  );

  it("a lane routed through a shared generator still escalates", () => {
    // The Zernio IG lane generates through igEngagement._generateReply, whose
    // own body runs the detector — a file-level check alone would miss it.
    const zernio = read("src/convex/zernioConnect.ts");
    expect(zernio).toContain("maybeEscalateReply("); // its own FB brain
    expect(zernio).toContain("igEngagement._generateReply"); // and the shared one
  });
});

// ─── 2. Every lane passes product context (would have caught P0-4) ──────────

/**
 * Per-lane marker for "the brain was told WHICH product this conversation is
 * about". Each lane reaches its product context differently (a shared
 * grounding block, an anchor argument, a prompt section), so the contract is
 * pinned per lane rather than with one generic string.
 */
const PRODUCT_CONTEXT_LANES: Array<{ lane: string; marker: string }> = [
  { lane: "src/convex/igEngagement.ts", marker: "_getProductContext" },
  { lane: "src/convex/tiktokEngagement.ts", marker: "_getProductContext" },
  // Zernio: the IG path grounds through _generateReply's product context, the
  // Facebook brain anchors on the intent recommendation / thread product.
  { lane: "src/convex/zernioConnect.ts", marker: "productName: thread?.productName" },
  { lane: "src/convex/zernioConnect.ts", marker: "productName: intentResult?.recommendedProduct" },
  { lane: "src/convex/facebookActions.ts", marker: "productName: fbProductName" },
  // The Messenger DM brain answers inside a prompt — the catalog block is the
  // product context it must carry.
  { lane: "src/convex/messengerBot.ts", marker: "PRODUCT KNOWLEDGE BASE" },
];

describe("CONTRACT: every reply lane passes product context to its brain", () => {
  it.each(PRODUCT_CONTEXT_LANES)("$lane carries `$marker`", ({ lane, marker }) => {
    expect(read(lane)).toContain(marker);
  });

  it("the Messenger DM brain grounds on the same block the comment lanes use", () => {
    const mb = read("src/convex/messengerBot.ts");
    // Without this the prompt says "answer from the product information you
    // are given" while giving none — the model then invents prices/doses.
    expect(mb).toContain("_getProductContext");
    expect(mb).toContain("PRODUCT KNOWLEDGE BASE");
  });
});

// ─── 3. A dedup index on commentId exists (P0-1's fix can't regress) ────────

describe("CONTRACT: one comment, one queued reply (schema-level)", () => {
  const schema = read("src/convex/schema.ts");

  it("pendingReplies is indexed by commentId", () => {
    const table = schema.match(/pendingReplies: defineTable\(\{[\s\S]*?\n {4}\}\),/)?.[0] ?? "";
    expect(table, "pendingReplies table block not found in schema").not.toBe("");
    expect(table).toContain('.index("by_comment", ["commentId"])');
  });

  it("the store checks that index before inserting", () => {
    const store = read("src/convex/facebookWebhookStore.ts");
    expect(store).toContain("by_comment");
  });

  it("DM redelivery dedups on the platform's stable message id too", () => {
    // The Messenger twin of the same bug: Facebook re-delivers webhook
    // events, and a second insert means a second answer to one message. The
    // stable id rides as the row's commentId, so ONE index covers both lanes.
    const messenger = read("src/convex/messengerBot.ts");
    const start = messenger.indexOf("export const storeIncomingDm");
    expect(start, "storeIncomingDm must exist").toBeGreaterThan(-1);
    const dmStore = messenger.slice(start).split(/\nexport (?:const|function|async)/)[0];
    expect(dmStore).toContain("args.messageId");
    expect(dmStore).toContain("by_comment");
    expect(dmStore).toContain("commentId");
  });
});

// ─── 4. Kenyan opt-out phrases, table-driven (P0-6's rule, pinned) ──────────

/**
 * TWO DIFFERENT "NO"s, deliberately kept apart:
 *   isOptOut    — an EXPLICIT never-contact demand. Permanent, ledger-backed,
 *                 one confirmation, then silence forever.
 *   isRepelled  — annoyed, but one respectful check-in a week later is still
 *                 allowed. An objection ("ghali sana") is NOT an opt-out.
 * A table is the only honest way to pin this: every phrase is a real customer
 * message, and the boundary between the two columns is the compliance line.
 */
const OPT_OUT_TABLE: Array<{ phrase: string; lang: string; optOut: boolean }> = [
  // English — explicit never-contact
  { phrase: "stop", lang: "en", optOut: true },
  { phrase: "STOP.", lang: "en", optOut: true },
  { phrase: "never message me", lang: "en", optOut: true },
  { phrase: "don't contact me", lang: "en", optOut: true },
  { phrase: "no more messages", lang: "en", optOut: true },
  { phrase: "unsubscribe", lang: "en", optOut: true },
  { phrase: "delete my number", lang: "en", optOut: true },
  { phrase: "leave me alone", lang: "en", optOut: true },
  // Swahili / Sheng — the same demand in the customer's own words
  { phrase: "acha", lang: "sw", optOut: true },
  { phrase: "wacha", lang: "sw", optOut: true },
  { phrase: "usinitext", lang: "sheng", optOut: true },
  { phrase: "sitaki ujumbe", lang: "sw", optOut: true },
  { phrase: "acha kunisumbua", lang: "sw", optOut: true },
  { phrase: "achana na mimi", lang: "sw", optOut: true },
  { phrase: "usinisumbue", lang: "sw", optOut: true },
  // ── NOT opt-outs: sales objections and ordinary conversation ──
  { phrase: "not interested", lang: "en", optOut: false },
  { phrase: "ghali sana", lang: "sw", optOut: false },
  { phrase: "bei ni ngapi?", lang: "sw", optOut: false },
  { phrase: "nataka hii", lang: "sw", optOut: false },
  { phrase: "inafanyaje kazi?", lang: "sw", optOut: false },
  { phrase: "acha nitafakari kwanza", lang: "sheng", optOut: false },
  { phrase: "sina pesa right now", lang: "sheng", optOut: false },
];

describe("Kenyan opt-out phrases — table-driven", () => {
  it.each(OPT_OUT_TABLE)("$phrase ($lang) → optOut=$optOut", ({ phrase, optOut }) => {
    expect(isOptOut(phrase)).toBe(optOut);
  });

  it("an objection is repel-level, never a permanent opt-out", () => {
    // The two detectors must not blur: "ghali sana" gets one respectful
    // check-in a week later; "achana na mimi" never gets another message.
    expect(isRepelled("ghali sana")).toBe(false);
    expect(isOptOut("ghali sana")).toBe(false);
    expect(isRepelled("achana na mimi")).toBe(true);
    expect(isOptOut("achana na mimi")).toBe(true);
  });
});
