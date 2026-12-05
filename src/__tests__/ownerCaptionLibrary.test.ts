import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  DEFAULT_DM_CTA,

  buildPostMessage,
  normalizeHashtagList,
  stripWhatsappUrls,
  whatsappLinkFor,
} from "../convex/postCopyPolicy";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");

const captionLibrary = read("../convex/captionLibrary.ts");
const facebookActions = read("../convex/facebookActions.ts");
const tiktokActions = read("../convex/tiktokActions.ts");
const zernioConnect = read("../convex/zernioConnect.ts");

/**
 * OWNER'S CAPTION LIBRARY CONTRACT — "make sure they will be used, I don't
 * wanna spend too much on AI bills".
 *
 * The owner uploads, per product: a caption, a line of hashtags typed as
 * "bfsuma bfsumakenya natural-energy" (space separated, no "#", no commas),
 * and a WhatsApp CTA. Two things must hold for that to save him money and
 * still look right in the feed:
 *
 *   1. The uploaded row is what gets published — caption, hashtags and CTA —
 *      in every lane, including the native TikTok fallback used when Zernio
 *      is down. A fallback that re-derives the text from the post row throws
 *      the upload away.
 *   2. When a row exists, no Gemini call is made. That is the whole saving.
 *
 * The hashtag line has to be SPLIT, not stripped: the old normaliser removed
 * whitespace in place, turning "bfsuma bfsumakenya" into the single invalid
 * tag "#bfsumakenya" (or "#bfsumabfsumakenya"), which no feed ever indexes.
 */

describe("owner caption library — hashtag input format", () => {
  it("splits a space-separated line into real tags", () => {
    expect(normalizeHashtagList(["bfsuma bfsumakenya natural-energy"])).toEqual([
      "#bfsuma",
      "#bfsumakenya",
      "#natural-energy",
    ]);
  });

  it("splits comma-separated too, and keeps single tags unchanged", () => {
    expect(normalizeHashtagList(["bfsuma, bfsumakenya", "#Feminergy"])).toEqual([
      "#bfsuma",
      "#bfsumakenya",
      "#Feminergy",
    ]);
  });

  it("still strips stray '#', empties and duplicates", () => {
    expect(normalizeHashtagList(["##x", "##x", "", null, 4, "#BFSUMA"])).toEqual([
      "#x",
      "#BFSUMA",
    ]);
    expect(normalizeHashtagList(undefined)).toEqual([]);
  });

  it("buildPostMessage renders the owner's caption, tags, CTA and one link", () => {
    const message = buildPostMessage({
      caption: "Ladies, your wellness routine deserves an upgrade.",
      hashtags: ["#BFSuma #Feminergy", "#Feminergy"],
      cta: "DM NOW to order Feminergy.",
      whatsappLink: "https://wa.me/254720754565",
      productName: "Feminergy",
    });

    expect(message).toContain("Ladies, your wellness routine deserves an upgrade.");
    expect(message).toContain("#BFSuma");
    expect(message).toContain("#Feminergy");
    // split, not glued: a space-separated entry never ships as one tag
    expect(message).not.toContain("#BFSuma#Feminergy");
    expect(message).toContain("DM NOW to order Feminergy.");
    expect((message.match(/wa\.me/g) ?? []).length).toBe(1);
    expect(/[{}]/.test(message)).toBe(false);
  });
});

describe("owner caption library — upload path splits before storing", () => {
  it("upsertProductCaption splits each entry on spaces and commas", () => {
    expect(captionLibrary).toContain(".flatMap((h) => h.split(/[\\s,]+/))");
    // and prefixes exactly one '#' per resulting tag
    expect(captionLibrary).toContain(".map((h) => `#${h}`)");
  });
});

describe("owner caption library — the publisher uses it and skips the AI", () => {
  it("takes caption, hashtags and CTA from the picked row", () => {
    expect(facebookActions).toContain("captionPart = picked.caption ?? \"\";");
    expect(facebookActions).toContain("tagPart = picked.hashtags ?? post.hashtags ?? [];");
    expect(facebookActions).toContain("ctaPart = picked.whatsappCta ?? \"\";");
    expect(facebookActions).toContain("usedLibraryCaption = { captionId: picked._id };");
  });

  it("the Gemini call sits in the ELSE of usedLibraryCaption — zero AI when a row exists", () => {
    const guard = facebookActions.indexOf("if (usedLibraryCaption) {");
    const skipComment = facebookActions.indexOf("nothing further to do; the copy is already the owner's");
    const aiCall = facebookActions.indexOf("internal.ai.generateDailyPost");
    expect(guard).toBeGreaterThan(-1);
    expect(skipComment).toBeGreaterThan(guard);
    expect(aiCall).toBeGreaterThan(guard);

    // The else-branch must open between the guard and the AI call.
    const between = facebookActions.slice(guard, aiCall);
    expect(between).toContain("} else {");
  });
});

describe("TikTok copy — the real link, and no bio pointer", () => {
  const LINK = whatsappLinkFor("+254720754565")!;

  it("keeps the owner's CTA wording AND carries the real WhatsApp link", () => {
    const message = buildPostMessage({
      caption: "Start your Feminergy journey today.",
      hashtags: ["#Feminergy"],
      cta: "DM NOW to order Feminergy.",
      whatsappLink: LINK,
      productName: "Feminergy",
      ctaTarget: "tiktok",
    });
    expect(message).toContain("DM NOW to order Feminergy.");
    // Owner's rule: no post anywhere goes out without a working WhatsApp CTA.
    expect(message).toContain(LINK);
    expect((message.match(/wa\.me/g) ?? []).length).toBe(1);
    // OWNER'S RULE: never send a customer to the bio — the link itself is in
    // the post, with the order message already written.
    expect(message.toLowerCase()).not.toContain("bio");
    expect(message).toContain("#Feminergy");
    expect(/[{}]/.test(message)).toBe(false);
  });

  it("falls back to the CTA line when the owner's wording is empty", () => {
    const message = buildPostMessage({
      caption: "Order yours.",
      hashtags: [],
      cta: "",
      whatsappLink: LINK,
      productName: "Feminergy",
      ctaTarget: "tiktok",
    });
    expect(message).toContain(DEFAULT_DM_CTA);
    expect(message).toContain(LINK);
  });

  it("collapses a stray wa.me in the caption body to the ONE real link", () => {
    const message = buildPostMessage({
      caption: `Chat here ${LINK} for delivery.`,
      hashtags: ["#Feminergy"],
      whatsappLink: LINK,
      ctaTarget: "tiktok",
    });
    // One link, not a duplicate — TikTok counts every character.
    expect((message.match(/wa\.me/g) ?? []).length).toBe(1);
    expect(message).toContain("for delivery.");
  });

  it("without a number there is no link line — never a dead placeholder", () => {
    const message = buildPostMessage({
      caption: "Order yours.",
      hashtags: ["#Feminergy"],
      cta: "DM NOW to order.",
      whatsappLink: null,
      ctaTarget: "tiktok",
    });
    expect(message).not.toContain("wa.me");
    expect(message.toLowerCase()).not.toContain("bio");
  });

  it("the WhatsApp variant still behaves exactly as before", () => {
    const message = buildPostMessage({
      caption: "Order yours.",
      hashtags: ["#Feminergy"],
      cta: "DM NOW to order.",
      whatsappLink: LINK,
      ctaTarget: "whatsapp",
    });
    expect(message).toContain(LINK);
    expect(message).not.toContain(DEFAULT_DM_CTA);
  });

  it("only removes WhatsApp hosts, never other URLs the owner wrote", () => {
    const text = `See https://sumasales.co.ke/pricing and ${LINK} plus chat.whatsapp.com/AbC123`;
    const out = stripWhatsappUrls(text);
    expect(out).toContain("https://sumasales.co.ke/pricing");
    expect(out).not.toContain("wa.me");
    expect(out).not.toContain("chat.whatsapp.com");
    expect(stripWhatsappUrls("")).toBe("");
    expect(stripWhatsappUrls(null)).toBe("");
  });
});

describe("owner caption library — TikTok lanes get the TikTok variant", () => {
  it("both TikTok transports receive tiktokMessage, not the WhatsApp one", () => {
    const zernio = facebookActions.slice(
      facebookActions.indexOf("internal.zernioConnect._publishTikTokPost"),
      facebookActions.indexOf("internal.zernioConnect._publishTikTokPost") + 300,
    );
    expect(zernio).toContain("content: tiktokMessage,");
    expect(zernio).not.toContain("content: message,");

    const native = facebookActions.slice(
      facebookActions.indexOf("internal.tiktokActions.publishToTiktok"),
      facebookActions.indexOf("internal.tiktokActions.publishToTiktok") + 400,
    );
    expect(native).toContain("content: tiktokMessage,");
    expect(native).not.toContain("content: message,");

    expect(facebookActions).toContain('ctaTarget: "tiktok",');
  });

  it("Instagram and Facebook still get the WhatsApp link", () => {
    for (const lane of ["_publishIgPost", "_publishFbPost", "_publishStoryPost"]) {
      const at = facebookActions.indexOf(`internal.zernioConnect.${lane}`);
      expect(at).toBeGreaterThan(-1);
      expect(facebookActions.slice(at, at + 300)).toContain("content: message,");
    }
  });
});

describe("TikTok quota — a failed post never eats a schedule slot", () => {
  it("refunds the reservation when both transports fail", () => {
    expect(facebookActions).toContain(
      "internal.zernioConnect._refundTiktokQuota",
    );
    // the refund sits in the TOTAL-failure branch, after both lanes tried
    const nativeFail = facebookActions.indexOf("Failed to publish post");
    expect(nativeFail).toBeGreaterThan(-1);
    expect(facebookActions.indexOf("_refundTiktokQuota")).toBeGreaterThan(nativeFail);
    // and it still reserves BEFORE either lane, so native cannot bypass
    expect(facebookActions).toContain("_consumeTiktokQuota");
    expect(
      facebookActions.indexOf("_consumeTiktokQuota"),
    ).toBeLessThan(facebookActions.indexOf("_publishTikTokPost"));
  });

  it("the refund mutation floors at zero and only touches today", () => {
    expect(zernioConnect).toContain("export const _refundTiktokQuota = internalMutation");
    expect(zernioConnect).toContain("(row.used ?? 0) <= 0");
    expect(zernioConnect).toContain("used: row.used - 1");
  });
});

describe("owner caption library — the story lane carries the copy", () => {
  it("tries the copy-carrying Zernio lane FIRST, native only as fallback", () => {
    // Meta's story containers accept an image and nothing else, so a
    // native-first story published a photo with no caption and no wa.me
    // link — the one lane where the owner's WhatsApp CTA went missing.
    expect(facebookActions).toContain("const nativeFirst = false;");
    expect(facebookActions).not.toContain('const nativeFirst = post.platform === "instagram";');
    // and the caption really is threaded into publishStory
    expect(facebookActions).toContain("message: string,\n): Promise<boolean> {");
    expect(facebookActions).toContain("internal, post as any, message);");
    // native remains available so a Zernio outage still delivers the slot
    // The native attempt list is TikTok-aware: a TikTok story has no native
    // transport, so the loop only offers [false] for it.
    expect(facebookActions).toContain("nativeFirst\n    ? nativeAllowed");
  });
});

describe("owner caption library — the native TikTok fallback keeps the copy", () => {
  it("publishToTiktok accepts the gated content", () => {
    expect(tiktokActions).toContain("content: v.optional(v.string())");
    expect(tiktokActions).toContain("const title = args.content?.trim()");
  });

  it("EVERY TikTok rebuild resolves the real link itself", () => {
    // Both branches of the fallback (placeholder and hand-written caption)
    // must ship the distributor's real WhatsApp link. Without this the direct-
    // invocation path was the one lane that published a post with no CTA.
    expect(tiktokActions.match(/ctaTarget: "tiktok"/g)).toHaveLength(2);
    expect(tiktokActions).toContain("internal.postMetrics._whatsappDigitsForUser");
    expect(tiktokActions).toContain("whatsappPostCtaLink(");
    expect(tiktokActions).toContain("whatsappLink");
  });

  it("the  WhatsApp link cache is scoped to ONE sweep", () => {
    // Module-level Map in a warm Convex runtime: without the clear, a
    // distributor who edits their number keeps posting the old link forever.
    expect(facebookActions).toContain("whatsappLinkCache.clear()");
    expect(facebookActions.indexOf("whatsappLinkCache.clear()")).toBeGreaterThan(
      facebookActions.indexOf("export const publishDuePosts"),
    );
  });

  // NOTE: which message the TikTok lanes receive changed with the owner's
  // "no links on TikTok" rule — they now get `tiktokMessage` (the DM
  // variant), not `message`. That is asserted in the "TikTok lanes get the
  // DM variant" block below; these two tests used to assert the old value and
  // would have failed against the correct behaviour.
});
