import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  COMPULSORY_COMMENT_REPLY,
  buildCommentAcknowledgement,
  looksSwahili,
  planCommentReply,
  type AckKind,
} from "../convex/commentReplyPolicy";

/**
 * COMPULSORY COMMENT REPLY — the owner's rule.
 *
 * Every comment on a distributor's own post is answered. Before this, the
 * field lanes deliberately stayed quiet in four places (case-D noise, the
 * relevance gate, the post-handoff budget, and the model's silence sentinel)
 * and threw away the row. A comment with no answer is a customer lost, and the
 * owner had no way to see it happen.
 *
 * The rule now: silence is only ever the customer's own opt-out (handled by
 * the never-contact ledger before any of these gates). Everything else gets a
 * short deterministic acknowledgement — no AI call, no invented claims, no
 * links for non-premium — and it is logged as ANSWERED.
 */

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
const policy = read("convex/commentReplyPolicy.ts");
const fb = read("convex/facebookActions.ts");
const ig = read("convex/igEngagement.ts");
const zc = read("convex/zernioConnect.ts");
const store = read("convex/facebookWebhookStore.ts");
const schema = read("convex/schema.ts");
const crons = read("convex/crons.ts");

const KINDS: AckKind[] = ["off_topic", "ai_refused", "post_handoff"];

describe("the acknowledgement itself", () => {
  it("is declared as the rule, not a setting", () => {
    expect(COMPULSORY_COMMENT_REPLY).toBe(true);
    expect(policy).toContain("EVERY comment");
  });

  it("answers in every kind — never an empty string", () => {
    for (const kind of KINDS) {
      const ack = buildCommentAcknowledgement({ message: "hello", kind });
      expect(ack.length, kind).toBeGreaterThan(20);
      expect(ack).not.toContain("[NO_REPLY]");
      expect(ack).not.toContain("{");
    }
  });

  it("names the product when it knows it", () => {
    const ack = buildCommentAcknowledgement({
      message: "nice",
      kind: "off_topic",
      productName: "BF Suma Ginkgo",
    });
    expect(ack).toContain("BF Suma Ginkgo");
  });

  it("answers a Kenyan commenter in Swahili/Sheng, everyone else in English", () => {
    expect(looksSwahili("habari, bei gani?")).toBe(true);
    expect(looksSwahili("nataka hii dawa")).toBe(true);
    expect(looksSwahili("hello price please")).toBe(false);
    const sw = buildCommentAcknowledgement({ message: "habari, bei gani?", kind: "off_topic" });
    expect(sw).toContain("Asante");
    const en = buildCommentAcknowledgement({ message: "hello price please", kind: "off_topic" });
    expect(en).toContain("Thanks");
  });

  it("never ships a dead WhatsApp link", () => {
    // "https://wa.me/" with no number (the old fallback) is not a link.
    expect(
      buildCommentAcknowledgement({ message: "hi", kind: "ai_refused", whatsappLink: "https://wa.me/" }),
    ).not.toContain("wa.me");
    expect(
      buildCommentAcknowledgement({
        message: "hi",
        kind: "ai_refused",
        whatsappLink: "https://wa.me/254712345678",
      }),
    ).toContain("wa.me/254712345678");
  });

  it("post-handoff points at the inbox instead of going quiet", () => {
    const ack = buildCommentAcknowledgement({ message: "hi", kind: "post_handoff" });
    expect(ack.toLowerCase()).toContain("dm");
  });

  it("greets a greeting back — the sweet talk a bare 'comment info' lacked", () => {
    const en = buildCommentAcknowledgement({ message: "hi there 👋", kind: "off_topic" });
    expect(en).toMatch(/Hey|Hello/i);
    expect(en).not.toContain('comment "info"');
    const sw = buildCommentAcknowledgement({ message: "habari", kind: "off_topic" });
    expect(sw).toContain("Habari");
  });

  it("says karibu to thanks", () => {
    expect(
      buildCommentAcknowledgement({ message: "asante sana", kind: "off_topic" }),
    ).toContain("Karibu");
    expect(
      buildCommentAcknowledgement({ message: "thank you!", kind: "off_topic" }),
    ).toContain("welcome");
  });

  it("treats a greeting that also asks something as the question it is", () => {
    // "habari, bei gani?" is a price question with a hello attached — it must
    // not be answered with a hello back.
    const ack = buildCommentAcknowledgement({
      message: "habari, bei gani?",
      kind: "off_topic",
    });
    expect(ack).toContain("Asante kwa kuandika");
    expect(ack).not.toContain("Karibu sana");
  });

  it("carries the distributor's real chat link when there is one", () => {
    const ack = buildCommentAcknowledgement({
      message: "hi",
      kind: "off_topic",
      whatsappLink: "https://wa.me/254712345678",
    });
    expect(ack).toContain("https://wa.me/254712345678");
  });
});

describe("the decision — there is no skip", () => {
  it("every gate combination resolves to ai or ack", () => {
    for (const ignorable of [true, false]) {
      for (const relevance of ["relevant", "off_topic"] as const) {
        const plan = planCommentReply({ ignorable, relevance });
        expect(["ai", "ack"]).toContain(plan.action);
      }
    }
  });

  it("noise and off-topic go to the ack; real intent keeps the AI", () => {
    expect(planCommentReply({ ignorable: true, relevance: "relevant" }).action).toBe("ack");
    expect(planCommentReply({ ignorable: false, relevance: "off_topic" }).action).toBe("ack");
    expect(planCommentReply({ ignorable: false, relevance: "relevant" }).action).toBe("ai");
  });

  it("the sweep uses the shared decision, not a local boolean", () => {
    expect(fb).toContain("planCommentReply(");
    expect(fb).toContain('const caseDPlan = planCommentReply(');
  });

  it("the dry-run preview runs the SAME gates on deployed code", () => {
    const preview = fb.slice(fb.indexOf("export const previewCommentReply"));
    expect(preview.length).toBeGreaterThan(200);
    expect(preview).toContain("isIgnorableComment(");
    expect(preview).toContain("classifyInboundDetailed(");
    expect(preview).toContain("planCommentReply(");
    expect(preview).toContain("buildCommentAcknowledgement(");
    // Read-only: a preview must never post, write or call the model.
    expect(preview).not.toContain("ctx.db");
    expect(preview).not.toContain("sendMessengerMessage");
    expect(preview).not.toContain("_sendZernioCommentReply");
  });
});

describe("DM + TikTok lanes — the same rule, no exceptions", () => {
  it("an off-topic DM is answered, not dropped", () => {
    expect(fb).not.toContain("Off-topic DM — silenced by relevance rule (no response)");
    expect(fb).not.toContain("AI declined off-topic DM (no response)");
    expect(fb).toContain("dmForceAck");
    expect(fb).toContain('platform: "messenger"');
  });

  it("the TikTok bridge lane answers instead of returning null", () => {
    const tt = read("convex/tiktokEngagement.ts");
    expect(tt).not.toContain('reply: null, silenced: "off_topic"');
    expect(tt).not.toContain('reply: null, silenced: "ai_refused"');
    expect(tt).toContain("buildCommentAcknowledgement(");
    expect(tt).toContain('acked: "off_topic"');
  });
});

describe("Facebook lane — no comment is thrown away", () => {
  it("has no silence exits left in the COMMENT sweep", () => {
    // DMs are explicitly out of scope here (they are not comments and keep
    // their own relevance gate) — these are the four comment-lane exits.
    expect(fb).not.toContain("case D silenced (no response)");
    expect(fb).not.toContain("AI declined off-topic comment (no response)");
    expect(fb).not.toContain("Post-handoff — public conversation closed");
    const commentSilence = fb.match(/Off-topic comment — silenced/g) ?? [];
    expect(commentSilence).toHaveLength(0);
  });

  it("runs the deterministic ack on every gate that used to silence", () => {
    expect(fb).toContain("buildCommentAcknowledgement");
    // case D and the relevance verdict both set forceAck through the shared
    // decision; the AI is skipped, the reply is not.
    expect(fb).toContain('let forceAck = caseDPlan.action === "ack"');
    expect(fb).toContain('planCommentReply({ ignorable: false, relevance: "off_topic" })');
    expect(fb).toContain('kind: "off_topic"');
    // the model's sentinel becomes an ack, never a drop
    expect(fb).toContain('kind: "ai_refused"');
    // the post-handoff budget answers with a pointer to the DM
    expect(fb).toContain('kind: "post_handoff"');
    // every one of those is audited as ANSWERED — the silence audit's
    // denominator keeps working while the drop disappears.
    expect(fb).toContain('source: "compulsory_ack"');
    expect((fb.match(/source: "compulsory_ack"/g) ?? []).length).toBeGreaterThanOrEqual(3);
  });

  it("retries a missing page token instead of dropping the comment", () => {
    expect(fb).toContain("internal.facebookWebhookStore.retryReply");
    expect(store).toContain("export const retryReply");
    expect(store).toContain("gave up after");
    expect(schema).toContain("attempts: v.optional(v.number())");
  });

  it("still answers when the graph rate-limits it (defer, never drop)", () => {
    expect(fb).toContain("Post-handoff acknowledgement failed — retrying");
    expect(fb).toContain("deferReply");
  });

  it("keeps the never-contact ledger ahead of every reply (the only true silence)", () => {
    const optOut = fb.indexOf("isOptOut(reply.message)");
    const ack = fb.indexOf("buildCommentAcknowledgement({");
    expect(optOut).toBeGreaterThan(-1);
    expect(ack).toBeGreaterThan(optOut);
  });
});

describe("Instagram + Zernio lanes — same compulsory rule", () => {
  it("the native IG webhook returns an ack where it used to return null", () => {
    expect(ig).not.toContain('reply: null, silenced: "case_d_ignore"');
    expect(ig).not.toContain('reply: null, silenced: "off_topic"');
    expect(ig).not.toContain('reply: null, silenced: "ai_refused"');
    expect(ig).toContain('acked: "case_d"');
    expect(ig).toContain('acked: "off_topic"');
    expect(ig).toContain('acked: "ai_refused"');
  });

  it("the Zernio lanes SEND the ack through the comment API", () => {
    expect(zc).not.toContain("case_d_ignore");
    expect(zc).not.toContain('silenced: "off_topic"');
    expect(zc).not.toContain('silenced: "post_handoff"');
    expect(zc).not.toContain('silenced: "ai_refused"');
    expect(zc).toContain('acked: "case_d"');
    expect(zc).toContain('acked: "off_topic"');
    expect(zc).toContain('acked: "post_handoff"');
    expect(zc).toContain('acked: "ai_refused"');
    expect(zc).toContain("_sendZernioCommentReply");
  });

  it("the sweep is scheduled every minute and heartbeat-checked", () => {
    expect(crons).toContain('"process-pending-replies"');
    expect(crons).toContain('"* * * * *"');
    expect(fb).toContain("reply_processor");
  });
});
