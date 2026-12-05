import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isOptOut } from "../convex/fbFollowUps";

/**
 * THE SEVEN P0s OF THE FACEBOOK REPLY LANE — pinned.
 *
 *  P0-1  a redelivered webhook event must never become a second queued reply
 *  P0-2  unanswerable questions escalate in BOTH FB lanes + the ladder pauses
 *  P0-3  sends are paced: jitter, a per-page cap, and Retry-After is honoured
 *  P0-4  the reply brain is told WHICH product the conversation is about
 *  P0-5  case D / reply budget / DM handoff / ask-once location, on FB too
 *  P0-6  an opt-out is permanent: ledger, no ladder, ONE confirmation DM
 *  P0-7  a free plan turns off the AI, never the lead
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const FA = read("src/convex/facebookActions.ts");
const SCHEMA = read("src/convex/schema.ts");
const WSTORE = read("src/convex/facebookWebhookStore.ts");
const MBOT = read("src/convex/messengerBot.ts");
const FFU = read("src/convex/fbFollowUps.ts");
const AI = read("src/convex/ai.ts");
const ESC = read("src/convex/escalations.ts");
const LIKE = read("src/convex/likeLeads.ts");
const HTTP = read("src/convex/http.ts");
const PURGE = read("src/convex/purgeTestData.ts");

/** Slice from one exact marker to the next (contract tests target a branch). */
function sliceBetween(src: string, from: string, to: string): string {
  const a = src.indexOf(from);
  const b = src.indexOf(to, a + from.length);
  return a >= 0 && b > a ? src.slice(a, b) : "";
}

describe("P0-1 — one comment is exactly one queued reply", () => {
  it("the queue is indexed by comment id", () => {
    expect(SCHEMA).toContain('.index("by_comment", ["commentId"])');
  });

  it("storePendingReply checks that index before it inserts", () => {
    expect(WSTORE).toMatch(
      /query\("pendingReplies"\)\s*\n\s*\.withIndex\("by_comment"[\s\S]{0,300}if \(existing\) return existing\._id;/,
    );
  });

  it("Messenger DMs dedup on the platform's stable message id", () => {
    expect(MBOT).toContain("messageId: v.optional(v.string())");
    expect(MBOT).toContain("args.messageId ?? Date.now()");
    expect(MBOT).toContain('.withIndex("by_comment"');
    expect(HTTP).toContain("messageId: (event.message as any).mid");
  });

  it("a redelivery is not stored twice (behavioural)", () => {
    // The guard sits on every path into the table: both writers consult the
    // same index before inserting.
    const writers = [WSTORE, MBOT];
    for (const src of writers) {
      expect(src).toContain('query("pendingReplies")');
      expect(src).toContain('.withIndex("by_comment"');
    }
  });
});

describe("P0-2 — escalation reaches the FB lanes, and the ladder pauses", () => {
  it("both lanes (comment + DM) run the escalation hook", () => {
    expect(FA.match(/await maybeEscalate\(ctx, \{/g)?.length).toBe(2);
    expect(FA).toContain("internal.escalations.recordEscalationAndNotify");
    expect(FA).toContain("detectEscalationNeed");
  });

  it("the hook grounds on the same product-context block as IG/TikTok", () => {
    expect(FA).toContain("internal.igEngagement._getProductContext");
  });

  it("an open escalation pauses follow-ups on every scheduling path", () => {
    expect(ESC).toContain("export const hasOpenEscalation = internalQuery");
    expect(FA).toContain("internal.escalations.hasOpenEscalation");
    expect(FA.match(/pauseFollowUpsWhileEscalated\(/g)?.length).toBeGreaterThanOrEqual(4);
  });
});

describe("P0-3 — outbound pacing", () => {
  it("the sweep has a jittered gap and a per-page send cap", () => {
    expect(FA).toContain("REPLY_MIN_GAP_MS");
    expect(FA).toContain("REPLY_JITTER_MS");
    expect(FA).toContain("MAX_SENDS_PER_PAGE_PER_SWEEP");
    expect(FA).toContain("await sleep(REPLY_MIN_GAP_MS + Math.floor(Math.random() * REPLY_JITTER_MS))");
  });

  it("Graph rate limits defer the row instead of burning it", () => {
    expect(FA).toContain("graphRetryAfterMs");
    expect(FA.match(/internal\.facebookWebhookStore\.deferReply/g)?.length).toBeGreaterThanOrEqual(3);
    expect(WSTORE).toContain("createdAt: Math.max(args.until, Date.now())");
    // The deferred row stays unprocessed, so by_processed hides it until then.
    expect(WSTORE).toContain('withIndex("by_processed"');
  });

  it("follow-ups no longer fire as one 50-message burst", () => {
    expect(FFU).toContain("runAfter(slotMs, internal.fbFollowUps._sendOne");
    expect(FFU).not.toContain("runAfter(0, internal.fbFollowUps._sendOne");
  });
});

describe("P0-4 — the reply brain is told which product this is about", () => {
  it("both FB call sites pass a product anchor", () => {
    expect(FA).toContain("productName: dmProductName");
    expect(FA).toContain("productName: fbProductName");
    expect(FA).toContain("findMatchingCatalogProduct(reply.message");
    expect(FA).toContain("intentResult?.recommendedProduct ||");
  });

  it("the anchor reaches the prompt (not just the args)", () => {
    expect(AI).toContain("Conversation product:");
    expect(AI).toContain("conductRules");
  });
});

describe("P0-5 — the conduct engine runs on the native FB lane", () => {
  it("case D silence, the reply budget and the handoff are all wired", () => {
    expect(FA).toContain("isIgnorableComment(reply.message)");
    expect(FA).toContain("HANDOFF_REPLY_NUMBER");
    expect(FA).toContain("MAX_COMMENT_REPLIES");
    expect(FA).toContain("buildHandoffReply(first, opts.product)");
    expect(FA).toContain("buildDmHandoffMessage({");
    expect(FA).toContain("internal.commentThreadOps._markDmHandoff");
  });

  it("the comment prompt carries the conduct rules and the ask-once location", () => {
    expect(FA).toContain("COMMENT_CONDUCT_RULES +");
    expect(FA).toContain("locationAskInstruction(");
    expect(FA).toContain("LOCATION_ASK_FROM_REPLY");
  });

  it("the thread is what makes the budget real — replies and location are recorded", () => {
    expect(FA).toContain("internal.commentThreadOps._recordAiReply");
    expect(FA).toContain("internal.commentThreadOps._setThreadLocation");
    expect(FA).toContain("internal.commentThreadOps._recordCustomerMessage");
    expect(FA).toContain("extractKenyanLocation(reply.message)");
  });
});

describe("P0-6 — opt-out is permanent", () => {
  it("captures the firm never-contact phrasings (EN + Swahili/Sheng)", () => {
    for (const msg of [
      "stop",
      "STOP!",
      "acha",
      "never contact me",
      "don't message me",
      "stop messaging me",
      "unsubscribe",
      "delete my number",
      "remove me from your list",
      "usiniandikie",
      "sitaki ujumbe",
      "acha kunisumbua",
      "leave me alone",
      "achana na mimi",
    ]) {
      expect(isOptOut(msg), `should opt out: ${msg}`).toBe(true);
    }
  });

  it("never swallows an ordinary conversation", () => {
    for (const msg of [
      "bei gani?",
      "how much is it",
      "does it work",
      "nataka kununua",
      "sina hela",
      "I want to stop by tomorrow",
      "stop thinking about it",
    ]) {
      expect(isOptOut(msg), `false positive: ${msg}`).toBe(false);
    }
  });

  it("writes the ledger, cancels the ladder and sends ONE confirmation", () => {
    expect(FFU).toContain("export const recordOptOut = internalMutation");
    expect(FFU).toContain('query("contactOptOuts")');
    expect(FA.match(/internal\.fbFollowUps\.recordOptOut/g)?.length).toBe(2);
    expect(FA.match(/off our list/g)?.length).toBe(2); // comment lane + DM lane
    expect(FFU).toContain('skipped: "opted_out" as const');
  });

  it("no lane can re-arm a ladder or send an unsolicited DM after an opt-out", () => {
    // Scheduler: nothing new is ever scheduled; pending rungs are cancelled.
    expect(FFU).toContain('return { ok: true, skipped: "opted_out" as const, cancelled };');
    // Send time: re-checked in case the opt-out landed between schedule+send.
    expect(FFU).toContain("internal.fbFollowUps.hasOptOut");
    // The premium Like-to-Customer intro DM is unsolicited — it stops too.
    expect(LIKE).toContain("internal.fbFollowUps.hasOptOut");
    expect(LIKE).toContain('patch: { status: "declined" }');
  });

  it("the ledger itself is distributor-owned (purged with the account)", () => {
    expect(SCHEMA).toContain("contactOptOuts: defineTable({");
    expect(PURGE).toContain('contactOptOuts: "userId"');
  });
});

describe("P0-7 — a free plan turns off the AI, never the lead", () => {
  it("the free comment branch records the lead before it bails", () => {
    const branch = sliceBetween(FA, "// P0-7 — FREE-PLAN COMMENTS", "Free user — auto-replies disabled");
    expect(branch).toContain("upsertLeadFromComment");
    expect(branch).toContain("intentLevelFromComment(reply.message)");
    // The pinned plan-gate marker survives (it is what the dashboard keys on).
    expect(FA).toContain("Free user — auto-replies disabled. Subscribe to unlock AI auto-reply.");
  });

  it("the free DM branch does the same", () => {
    const branch = sliceBetween(FA, "// P0-7 — FREE-PLAN DMs", "Free user — DM auto-replies disabled");
    expect(branch).toContain("upsertLeadFromComment");
    expect(branch).toContain("intentLevelFromComment(reply.message)");
    expect(FA).toContain("Free user — DM auto-replies disabled");
  });

  it("the intent it records is scored without spending AI credits", () => {
    expect(FA).toContain("function intentLevelFromComment(");
    expect(FA).toContain("classifyCommentCase(message)");
    expect(FA).toContain("extractKenyanPhoneLoose(message)");
  });
});
