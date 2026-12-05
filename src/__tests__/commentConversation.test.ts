import { describe, expect, it } from "vitest";
import {
  isIgnorableComment,
  classifyCommentCase,
  extractKenyanPhoneLoose,
  extractKenyanLocation,
  locationAskInstruction,
  buildHandoffReply,
  buildDmHandoffMessage,
  buildNoWhatsAppReply,
  buildNoWhatsAppDmReply,
  MAX_COMMENT_REPLIES,
  HANDOFF_REPLY_NUMBER,
  LOCATION_ASK_FROM_REPLY,
} from "../convex/commentConversation";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * COMMENT CONVERSATION ENGINE CONTRACTS (owner's mandate).
 *
 * The AI salesperson in the comments must behave like a human with high EQ:
 *   • Case D (nonsense, insults, "this is AI", competitors, spam) → SILENCE.
 *   • Hot buyers get direct answers; the curious get sweet-talk; vague
 *     reactions get at most a friendly one-liner.
 *   • Max 5 public replies; reply 6 is the DM handoff + immediate DM.
 *   • From reply 3, every reply asks for the location WITHOUT ignoring the
 *     commenter's question.
 *   • Phone numbers are NEVER requested publicly — DM only ("for safety").
 *   • No WhatsApp → offer a call, never push the app.
 *   • All product facts come from the uploaded catalog — never invented.
 */

const repo = (p: string) => readFileSync(resolve(__dirname, "../../", p), "utf-8");

describe("conversation engine constants", () => {
  it("reply budget is 5 with the handoff at reply 6", () => {
    expect(MAX_COMMENT_REPLIES).toBe(5);
    expect(HANDOFF_REPLY_NUMBER).toBe(6);
    expect(LOCATION_ASK_FROM_REPLY).toBe(3);
  });
});

describe("CASE D — the ignore list (total silence)", () => {
  it("ignores insults and hostility (English + Sheng)", () => {
    expect(isIgnorableComment("stupid product")).toBe(true);
    expect(isIgnorableComment("hii ni ufala")).toBe(true);
    expect(isIgnorableComment("scammer wewe")).toBe(true);
    expect(isIgnorableComment("upuzi mtupu")).toBe(true);
  });

  it('ignores "this is AI" accusations and bot bait', () => {
    expect(isIgnorableComment("this is AI")).toBe(true);
    expect(isIgnorableComment("hii ni ai")) .toBe(true);
    expect(isIgnorableComment("you're a bot")).toBe(true);
    expect(isIgnorableComment("chatgpt reply")).toBe(true);
    expect(isIgnorableComment("spam bot")).toBe(true);
  });

  it("ignores competitor mentions", () => {
    expect(isIgnorableComment("forever living products are better")).toBe(true);
    expect(isIgnorableComment("herbalife ni poa kuliko hii")).toBe(true);
  });

  it("ignores spam, links, emoji-only noise and tag-only comments", () => {
    expect(isIgnorableComment("🔥🔥🔥")).toBe(true);
    expect(isIgnorableComment("@someone")).toBe(true);
    expect(isIgnorableComment("check my page https://example.com")).toBe(true);
    expect(isIgnorableComment("")).toBe(true);
  });

  it("NEVER ignores real buying questions", () => {
    expect(isIgnorableComment("bei gani?")).toBe(false);
    expect(isIgnorableComment("how much is this one")).toBe(false);
    expect(isIgnorableComment("nataka hii")).toBe(false);
    expect(isIgnorableComment("ikona side effects?")).toBe(false);
    expect(isIgnorableComment("hii inafanyaje kazi")).toBe(false);
    expect(isIgnorableComment("nitaipata aje")).toBe(false);
  });
});

describe("case classification (A hot buyer / B curious / C vague)", () => {
  it("Case A — straight-to-the-point buyers", () => {
    expect(classifyCommentCase("ni how much")).toBe("a_hot_buyer");
    expect(classifyCommentCase("bei gani")).toBe("a_hot_buyer");
    expect(classifyCommentCase("how do I get it")).toBe("a_hot_buyer");
    expect(classifyCommentCase("nitaipata aje")).toBe("a_hot_buyer");
    expect(classifyCommentCase("is it in stock?")).toBe("a_hot_buyer");
    expect(classifyCommentCase("my number is 0712345678")).toBe("a_hot_buyer");
  });

  it("Case B — genuinely curious questioners", () => {
    expect(classifyCommentCase("hii inafanyaje kazi")).toBe("b_genuinely_curious");
    expect(classifyCommentCase("does it have side effects?")).toBe("b_genuinely_curious");
    expect(classifyCommentCase("what are the benefits")).toBe("b_genuinely_curious");
    expect(classifyCommentCase("nishawai kuitumia")).toBe("b_genuinely_curious");
  });

  it("Case C — vague reactions stay vague (no follow-up inflation)", () => {
    expect(classifyCommentCase("wow poa")).toBe("c_vague");
    expect(classifyCommentCase("hii ni poa sana")).toBe("c_vague");
    expect(classifyCommentCase("nice")).toBe("c_vague");
  });
});

describe("capture helpers", () => {
  it("captures Kenyan phones (07/01/+254)", () => {
    expect(extractKenyanPhoneLoose("0712 345 678 niko nayo")).toBe("0712345678");
    expect(extractKenyanPhoneLoose("call me +254723456789")).toBe("+254723456789");
    expect(extractKenyanPhoneLoose("no number here")).toBeNull();
  });

  it("captures Kenyan locations for the WhatsApp digest", () => {
    expect(extractKenyanLocation("niko nairobi westlands")).toBe("Nairobi");
    expect(extractKenyanLocation("deliver to kisumu")).toBe("Kisumu");
    expect(extractKenyanLocation("no location")).toBeNull();
  });
});

describe("the location ask (from reply 3, never ignoring the question)", () => {
  it("activates from reply 3 onward", () => {
    expect(locationAskInstruction(1)).toBe("");
    expect(locationAskInstruction(2)).toBe("");
    expect(locationAskInstruction(3)).toContain("reply 3");
    expect(locationAskInstruction(5)).toContain("reply 5");
  });

  it("always instructs: answer FIRST, then ask the location", () => {
    const inst = locationAskInstruction(4);
    expect(inst).toMatch(/answer their/i);
    expect(inst).toMatch(/location/i);
  });

  it("ASK-ONCE: after the ask already happened, the prompt bans any repeat", () => {
    const inst = locationAskInstruction(4, true);
    expect(inst).toContain("ALREADY asked");
    expect(inst).toContain("NEVER ask again");
    // The ban applies no matter the reply number — even reply 3+.
    expect(locationAskInstruction(6, true)).toContain("NEVER ask again");
  });
});

describe("the DM handoff (reply 6) and no-WhatsApp humans", () => {
  it("handoff reply invites to DM and mentions the product", () => {
    const reply = buildHandoffReply("Maria", "NMN Duo Release");
    expect(reply).toContain("Maria");
    expect(reply).toContain("DM");
    expect(reply).toContain("NMN Duo Release");
  });

  it("immediate DM carries WhatsApp link; store link ONLY for premium", () => {
    const basic = buildDmHandoffMessage({
      first: "John", product: "GymEffect",
      waLink: "https://wa.me/254700000000", storeUrl: null,
    });
    expect(basic).toContain("https://wa.me/254700000000");
    expect(basic).not.toContain("store");
    // ASK-ONCE: first handoff asks for the number — but never twice.
    expect(basic).toContain("number yako");
    expect(
      buildDmHandoffMessage({
        first: "John", product: "GymEffect",
        waLink: "https://wa.me/254700000000", storeUrl: null,
        alreadyAskedPhone: true,
      }),
    ).not.toContain("number yako");

    const premium = buildDmHandoffMessage({
      first: "John", product: "GymEffect",
      waLink: "https://wa.me/254700000000",
      storeUrl: "https://app.example.com/store/marie",
    });
    expect(premium).toContain("wa.me/254700000000");
    expect(premium).toContain("/store/marie");
  });

  it("no-WhatsApp replies offer a CALL and never push the app", () => {
    const pub = buildNoWhatsAppReply("Grace");
    const dm = buildNoWhatsAppDmReply("Grace");
    for (const r of [pub, dm]) {
      expect(r.toLowerCase()).not.toContain("download");
      expect(r.toLowerCase()).toMatch(/call|simu/);
      expect(r).toMatch(/DM/i); // number goes to DM, not public comments
    }
  });
});

describe("MANDATORY RULES baked into the AI prompts (all lanes)", () => {
  it("igEngagement _generateReply injects conduct rules", () => {
    const src = repo("src/convex/igEngagement.ts");
    expect(src).toContain("args.conductRules");
    expect(src).toContain("${args.conductRules ?? \"\"}");
  });

  it("followUps goal: gather location + phone, offer a call, catalog-only", () => {
    const src = repo("src/convex/followUps.ts");
    expect(src).toContain("gather their delivery LOCATION and PHONE NUMBER");
    expect(src).toContain("offer to CALL them");
    expect(src).toContain("never invent prices, dosages or medical claims");
  });

  it("fbFollowUps goal: same rules (three-platform parity)", () => {
    const src = repo("src/convex/fbFollowUps.ts");
    expect(src).toContain("gather their delivery LOCATION and PHONE NUMBER");
    expect(src).toContain("offer to CALL them");
  });

  it("ai.ts generateAutoReply: catalog-only + phone privacy", () => {
    const src = repo("src/convex/ai.ts");
    expect(src).toContain("CATALOG ONLY");
    expect(src).toContain("PHONE PRIVACY");
    expect(src).toContain("offer to CALL them instead");
  });
});

describe("lane wiring (IG + FB/TikTok parity, on-disk verification)", () => {
  it("zernioConnect imports the conversation engine", () => {
    const src = repo("src/convex/zernioConnect.ts");
    for (const sym of [
      "isIgnorableComment",
      "classifyCommentCase",
      "extractKenyanPhoneLoose",
      "extractKenyanLocation",
      "buildHandoffReply",
      "buildDmHandoffMessage",
      "COMMENT_CONDUCT_RULES",
      "MAX_COMMENT_REPLIES",
      "HANDOFF_REPLY_NUMBER",
    ]) {
      expect(src).toContain(sym);
    }
  });

  it("IG lane: ignore gate, reply budget, handoff, phone flip all present", () => {
    const src = repo("src/convex/zernioConnect.ts");
    // COMPULSORY REPLY (owner's rule): case-D is answered with the ack, so the
    // old "case_d_ignore" (nothing sent) must be gone from every Zernio lane.
    expect(src).not.toContain("case_d_ignore");
    expect(src).toContain('acked: "case_d"');
    expect(src).toContain("post_handoff");
    expect(src).toContain("_recordAiReply");
    expect(src).toContain("_markDmHandoff");
    expect(src).toContain("_setThreadLocation");
  });

  it("commentThreadOps mutations exist and schema fields declared", () => {
    const ops = repo("src/convex/commentThreadOps.ts");
    expect(ops).toContain("_recordAiReply");
    expect(ops).toContain("_setThreadLocation");
    expect(ops).toContain("_markDmHandoff");
    const schema = repo("src/convex/schema.ts");
    expect(schema).toContain("aiReplyCount");
    expect(schema).toContain("lastAiReplyAt");
  });

  it("DM brain: live conversation with location capture + call offer", () => {
    const src = repo("src/convex/zernioAccounts.ts");
    expect(src).toContain("extractKenyanLocation");
    expect(src).toContain("buildNoWhatsAppDmReply");
    expect(src).toContain("_sendZernioDm"); // DM-only delivery
    expect(src).not.toContain("_sendZernioCommentReply"); // never a comment
  });

  it("follow-up forwarding happens only after a successful send (both engines)", () => {
    const ig = repo("src/convex/followUps.ts");
    expect(ig).toContain("FOLLOW-UP WENT THROUGH");
    expect(ig.indexOf("FOLLOW-UP WENT THROUGH")).toBeGreaterThan(
      ig.indexOf("await ctx.runAction(internal.zernioConnect._sendZernioDm"),
    );
    const fb = repo("src/convex/fbFollowUps.ts");
    expect(fb).toContain("FOLLOW-UP WENT THROUGH");
    expect(fb.indexOf("FOLLOW-UP WENT THROUGH")).toBeGreaterThan(
      fb.indexOf("[fbFollowUps] send failed"),
    );
  });
});
