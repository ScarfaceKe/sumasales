import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { hasPurchaseIntent, classifyIntent } from "../convex/igEngagement";
import { classifyLeadCase } from "../convex/fbFollowUps";

/**
 * MANDATORY THREE-PLATFORM PARITY (owner's rule).
 * Everything the Instagram lane does — keyword DMs, the super-smart intent
 * gate (any language), plan-tier links, anti-spam, Case A/B/C follow-ups —
 * must work identically for TikTok and Facebook. Follow-ups are DM-ONLY
 * (never public comment replies) on every platform.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("super-smart intent gate (any language) — real unit tests", () => {
  it("fires on clear want-to-buy phrases in English", () => {
    expect(hasPurchaseIntent("I want it")).toBe(true);
    expect(hasPurchaseIntent("How can I get one?")).toBe(true);
    expect(hasPurchaseIntent("im interested")).toBe(true);
    expect(hasPurchaseIntent("Where do i buy this")).toBe(true);
  });

  it("fires on Swahili/Sheng want-to-buy phrases (incl. typos)", () => {
    expect(hasPurchaseIntent("nataka hii")).toBe(true);
    expect(hasPurchaseIntent("nahitaji moja")).toBe(true);
    expect(hasPurchaseIntent("naomba uniletee")).toBe(true);
    expect(hasPurchaseIntent("tnaomba hiyo")).toBe(true); // typo-tolerant
    expect(hasPurchaseIntent("nataka ile ya kawaida")).toBe(true);
  });

  it("does NOT fire on browsing/doubt comments", () => {
    expect(hasPurchaseIntent("does it work?")).toBe(false);
    expect(hasPurchaseIntent("ikona side effects?")).toBe(false);
    expect(hasPurchaseIntent("beautiful picture")).toBe(false);
    expect(hasPurchaseIntent("hii inafanyaje kazi")).toBe(false);
  });

  it("ignores long announcements and empty text", () => {
    expect(hasPurchaseIntent("")).toBe(false);
    const longPost = Array.from({ length: 30 }, (_, i) => `word${i}`).join(" ") + " nataka";
    expect(hasPurchaseIntent(longPost)).toBe(false);
  });
});

describe("Case A/B/C classification (Facebook lane — shared by TikTok)", () => {
  it("Case A — closed/bought: never followed up", () => {
    expect(classifyLeadCase("nimelipa already, thanks").leadCase).toBe("A");
    expect(classifyLeadCase("just ordered one for my mum").leadCase).toBe("A");
    expect(classifyLeadCase("nataka kununua").leadCase).toBe("A");
  });

  it("Case B — not interested / declined: never followed up", () => {
    expect(classifyLeadCase("sitaki asanteni").leadCase).toBe("B");
    expect(classifyLeadCase("ghali sana hiyo").leadCase).toBe("B");
    expect(classifyLeadCase("not interested").leadCase).toBe("B");
  });

  it("Case C — in-between: staged for the follow-up ladder", () => {
    const price = classifyLeadCase("bei ni ngapi?");
    expect(price.leadCase).toBe("C");
    expect(price.stage).toBe("asked_price");
    const effects = classifyLeadCase("ikona side effects?");
    expect(effects.leadCase).toBe("C");
    expect(effects.stage).toBe("worried_side_effects");
    const how = classifyLeadCase("inafanyaje kazi?");
    expect(how.leadCase).toBe("C");
    expect(how.stage).toBe("asked_how_it_works");
  });

  it("prior-context close overrides a chatty final message (Case A wins)", () => {
    expect(classifyLeadCase("ok cool", "I already paid for it").leadCase).toBe("A");
  });
});

describe("IG lane — intent DM path (zernioConnect)", () => {
  const zc = read("src/convex/zernioConnect.ts");

  it("runs the intent gate after keywords miss", () => {
    expect(zc).toContain("if (hasPurchaseIntent(args.text)) {");
    expect(zc).toContain("intentDm: true");
  });

  it("the intent DM carries plan-tier links and the public check-your-DM", () => {
    const block = zc.match(/if \(hasPurchaseIntent\(args\.text\)\) \{[\s\S]*?return \{ ok: true, intentDm: true \};/)?.[0] ?? "";
    expect(block).toContain("_sendZernioCommentReply"); // public pointer
    expect(block).toContain("_sendZernioPrivateReply"); // the DM
    expect(block).toContain("best.dmMessage"); // plan-shaped links included
  });

  it("the intent DM obeys the same 24h anti-spam gate as keyword DMs", () => {
    const block = zc.match(/if \(hasPurchaseIntent\(args\.text\)\) \{[\s\S]*?return \{ ok: true, intentDm: true \};/)?.[0] ?? "";
    expect(block).toContain("withinCooldown");
    expect(block).toContain("_aiPublicReply"); // warm public reply instead of spam
  });

  it("intent-DM commenters enter the follow-up pipeline with a warm score", () => {
    const block = zc.match(/if \(hasPurchaseIntent\(args\.text\)\) \{[\s\S]*?return \{ ok: true, intentDm: true \};/)?.[0] ?? "";
    expect(block).toContain("interestScore: 65");
    expect(block).toContain("followUps.scheduleForCommenter");
    expect(block).toContain("_upsertLead");
  });
});

describe("DM-ONLY follow-ups (owner's mandate — never public comments)", () => {
  it("IG follow-ups send through the Zernio DM transport only", () => {
    const fu = read("src/convex/followUps.ts");
    expect(fu).toContain("_sendZernioDm");
    expect(fu).toMatch(/Instagram DM \(NOT a public comment\)/i);
    expect(fu).not.toContain("_sendZernioCommentReply"); // no public replies in follow-ups
  });

  it("FB/TikTok follow-ups send DMs (native or Zernio), never comment replies", () => {
    const fbf = read("src/convex/fbFollowUps.ts");
    expect(fbf).toContain("_sendZernioDm");
    expect(fbf).toContain("me/messages"); // native Messenger transport
    expect(fbf).toMatch(/direct message \(DM — NEVER a public comment\)/i);
    expect(fbf).not.toContain("_sendZernioCommentReply");
  });
});

describe("Case A/B/C triage (IG lane) — only Case C gets followed up", () => {
  const fu = read("src/convex/followUps.ts");

  it("closed threads never get scheduled (Case A)", () => {
    expect(fu).toContain('if (thread.status === "converted") return { ok: true, skipped: "case_a_converted" as const };');
  });

  it("cold threads never get scheduled (Case B — anti-spam)", () => {
    expect(fu).toContain("FOLLOW_UP_MIN_SCORE = 40");
    expect(fu).toContain('if ((thread.interestScore ?? 0) < FOLLOW_UP_MIN_SCORE) {\n      return { ok: true, skipped: "case_b_cold" as const };');
  });

  it("re-checks both cases at send time too (state can change between)", () => {
    expect(fu).toContain('if (!thread || thread.status === "converted") continue; // CASE A');
    expect(fu).toContain("if ((thread.interestScore ?? 0) < FOLLOW_UP_MIN_SCORE) continue; // CASE B");
  });

  it("FB lane enforces the same Case-B floor at send time", () => {
    const fbf = read("src/convex/fbFollowUps.ts");
    expect(fbf).toContain('skipped: "case_b_cold" as const');
  });
});

describe("customer DM replies cancel follow-ups on ALL platforms", () => {
  const zc = read("src/convex/zernioConnect.ts");
  const za = read("src/convex/zernioAccounts.ts");

  it("the webhook handles incoming Zernio DMs and ignores outgoing echoes", () => {
    expect(zc).toContain('payload.message.direction === "incoming"');
    expect(zc).toContain("_processIncomingDm");
  });

  it("an incoming DM cancels IG and FB follow-ups (never talks over the customer)", () => {
    expect(za).toContain("followUps.cancelForCommenter");
    expect(za).toContain("fbFollowUps.cancelForCommenter");
  });

  it("a shared phone in a DM converts the thread (Case A — human closes)", () => {
    expect(za).toContain('status: "converted"');
    expect(za).toContain("extractKenyanPhone");
  });
});

describe("TikTok parity — the full engine reaches TikTok", () => {
  const zc = read("src/convex/zernioConnect.ts");
  const fbf = read("src/convex/fbFollowUps.ts");
  const za = read("src/convex/zernioAccounts.ts");

  it("account upsert accepts tiktok (validator bug that killed TikTok connects)", () => {
    expect(za).toContain('v.literal("tiktok")');
    expect(zc).toContain("_upsertAccountAny");
  });

  it("TikTok comment dispatch passes the REAL account id (synthetic killed follow-up DMs)", () => {
    expect(zc).toContain("pageId: account.platformUserId");
    expect(zc).not.toContain('pageId: args.commentId.slice(0, 0) + "tiktok:"');
  });

  it("TikTok follow-ups resolve the DM transport via the tiktok account row", () => {
    expect(fbf).toContain('a.platform === "tiktok" && a.platformUserId === f.pageId');
  });

  it("FB lane has the same any-language intent floor as IG", () => {
    expect(zc).toContain("const wantsIt = askedPrice || intentRank >= 2 || hasPurchaseIntent(args.text);");
  });
});

describe("intent classification floor (IG stage selection)", () => {
  it("classifies the owner's exact Sheng/Swahili examples", () => {
    expect(classifyIntent("hii inafanyaje kazi")).toBe("asked_about_results");
    expect(classifyIntent("ikona side effects?")).toBe("asked_side_effects");
    expect(classifyIntent("ni how much")).toBe("asked_price");
  });
});

describe("TWO IG ENGINES, ONE SET OF GATES (P1-13)", () => {
  // /openreply/comment (and /openreply/webhook-ai) → igEngagement.handleCommentEvent
  // /zernio/webhook/*                          → zernioConnect.zernioWebhook
  // Both are live Instagram comment entry points. Which one an account uses
  // depends only on which bridge the distributor connected — so if the two
  // disagree about ANY gate, identical customers get different treatment and
  // nobody can tell why. These tests pin the gates BOTH must enforce.
  const ig = read("src/convex/igEngagement.ts");
  const zc = read("src/convex/zernioConnect.ts");
  const httpSrc = read("src/convex/http.ts");

  it("both routes exist and stay wired to their own handlers", () => {
    expect(httpSrc).toContain('path: "/openreply/comment"');
    expect(httpSrc).toContain('path: "/openreply/webhook-ai"');
    expect(httpSrc).toContain('pathPrefix: "/zernio/webhook/"');
    expect(httpSrc).toContain("handler: handleCommentEvent");
    expect(httpSrc).toContain("handler: handleZernioWebhook");
  });

  it("GATE 1 — fail-closed system-post ownership on BOTH", () => {
    // No post id → no reply, on both. An unowned post → no reply, on both.
    expect(ig).toContain("internal.posts.isSystemPost");
    expect(ig).toContain('ignored: "missing_post_id"');
    expect(ig).toContain('ignored: "not_a_system_post"');
    expect(zc).toContain("internal.posts.isSystemPost");
    expect(zc).toContain('ignored: "not_a_system_post"');
  });

  it("GATE 2 — the Case-D silence gate runs on BOTH", () => {
    // The OpenReply lane used to skip isIgnorableComment entirely: insults,
    // competitor plugs and URLs were answered there while the Zernio bridge
    // ignored them. Both now call the SAME detector.
    expect(ig).toContain("ignorableReason(");
    expect(zc).toContain("ignorableReason(");
    expect(zc).toContain("isIgnorableComment(");
  });

  it("GATE 3 — the deterministic relevance gate runs on BOTH", () => {
    // …and the mirror-image gap: the Zernio Facebook lane used to generate a
    // reply for "I love you" / politics that the native pipeline silenced.
    expect(ig).toContain("classifyInboundDetailed(");
    expect(zc).toContain("classifyInboundDetailed(");
    // COMPULSORY REPLY (owner's rule): the relevance verdict no longer ends
    // in silence — both lanes answer with the deterministic ack instead.
    expect(ig).not.toContain('silenced: "off_topic"');
    expect(zc).not.toContain('silenced: "off_topic"');
    expect(ig).toContain('acked: "off_topic"');
    expect(zc).toContain('acked: "off_topic"');
  });

  it("GATE 4 — every silence is logged with its reason on BOTH (P1-8)", () => {
    expect(ig).toContain("silenceAudit.recordVerdict");
    expect(zc).toContain("silenceAudit.recordVerdict");
    // The gate still names itself, but the decision it records is ANSWERED
    // (compulsory_ack) — the silence columns stay for the lanes that can
    // still legitimately stay quiet (opt-out is handled before this).
    expect(ig).toContain('source: "compulsory_ack"');
    expect(zc).toContain('source: "compulsory_ack"');
    expect(ig).toContain('source: "relevance"');
    expect(zc).toContain('source: "relevance"');
  });

  it("GATE 5 — the Zernio lane runs the gate for BOTH platform brains", () => {
    // _processComment = Instagram/TikTok, _processFbComment = Facebook/TikTok.
    const fbBrain = zc.match(
      /export const _processFbComment = internalAction\([\s\S]*?\n\}\);/,
    )?.[0] ?? "";
    expect(fbBrain).toContain("classifyInboundDetailed(");
    expect(fbBrain).toContain("isIgnorableComment(");
    expect(fbBrain).toContain("silenceAudit.recordVerdict");
  });

  it("the follow-up ladder enforces the same cross-lane cap on BOTH (P1-10)", () => {
    const fu = read("src/convex/followUps.ts");
    const fbf = read("src/convex/fbFollowUps.ts");
    expect(fu).toContain("global_cap");
    expect(fbf).toContain("global_cap");
    expect(fu).toContain("clampToEatSendWindow");
    expect(fbf).toContain("clampToEatSendWindow");
  });
});
