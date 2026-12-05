import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildPostMessage,
  whatsappChatUrl,
  whatsappLinkFrom,
  whatsappPrefill,
} from "../convex/postCopyPolicy";

/**
 * OWNER'S RULE — NO "LINK IN BIO", AND A REAL CHAT BEHIND EVERY POST LINK.
 *
 * "Each post should have a whatsapp link that is real which comes with a
 * prewritten message like that one of the online store that happens after one
 * clicks Order Now."
 *
 * Every post therefore ends in the distributor's actual
 * `wa.me/<number>?text=<order message>` chat — the same URL the store's Order
 * Now button opens. Since 2 Nov 2026 the PAID lanes put one tracked hop
 * (`/r/<postId>`) in front of it, because a paying distributor must see the
 * taps their posts earn and WhatsApp reports nothing for a bare wa.me link.
 * Free plans keep the direct wa.me address. No lane ever points at a bio.
 */

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
const publisher = read("convex/facebookActions.ts");
const tiktok = read("convex/tiktokActions.ts");
const copy = read("convex/postCopyPolicy.ts");
const overview = read("components/dashboard/OverviewTab.tsx");

describe("the link in a post is a REAL WhatsApp address", () => {
  it("opens wa.me with the order message already written", () => {
    const url = whatsappChatUrl("254712345678", whatsappPrefill("Feminergy"));
    expect(url).toMatch(/^https:\/\/wa\.me\/254712345678\?text=/);
    const text = decodeURIComponent(url.split("?text=")[1]);
    expect(text).toContain("Feminergy");
    expect(text).toContain("I'd like to order");
  });

  it("encodes punctuation that would otherwise cut the link off mid-post", () => {
    // The prefill contains an apostrophe and an emoji; some platform
    // linkifiers stop at a raw one. Everything non-alphanumeric is escaped.
    const url = whatsappChatUrl("254712345678", whatsappPrefill("Probio 3+"));
    expect(url).not.toContain("'");
    expect(url).not.toContain("!");
    expect(url).not.toContain("(");
    expect(url).not.toContain(")");
    expect(decodeURIComponent(url.split("?text=")[1])).toContain("Probio 3+");
  });

  it("a composed post carries exactly one such link and mentions no bio", () => {
    const url = whatsappChatUrl("254712345678", whatsappPrefill("Feminergy"));
    const message = buildPostMessage({
      caption: "Start your Feminergy journey today.",
      hashtags: ["#Feminergy"],
      cta: "DM NOW to order Feminergy.",
      whatsappLink: url,
      productName: "Feminergy",
    });
    expect((message.match(/wa\.me/g) ?? []).length).toBe(1);
    expect(message).toContain(url);
    expect(message.toLowerCase()).not.toContain("bio");
    // The Order Now wording survives, because that is the rule.
    expect(message).toContain("DM NOW to order Feminergy.");
  });

  it("no number on file still means NO link — never a dead one", () => {
    const message = buildPostMessage({
      caption: "Order yours.",
      hashtags: [],
      cta: "Chat with us on WhatsApp here",
      whatsappLink: null,
    });
    expect(message).not.toContain("wa.me");
    expect(message.toLowerCase()).not.toContain("bio");
  });
});

describe("every DM/reply link is a real chat, not a digit strip", () => {
  it("normalises a local Kenyan number instead of shipping a dead wa.me/07…", () => {
    expect(whatsappLinkFrom("0722 000 111")).toBe("https://wa.me/254722000111");
    expect(whatsappLinkFrom("0112 345 678")).toBe("https://wa.me/254112345678");
  });

  it("uses the first usable number: shop row, then registration", () => {
    expect(whatsappLinkFrom("", "0722 000 111")).toBe("https://wa.me/254722000111");
    expect(whatsappLinkFrom("0722 000 111", "0700 000 000")).toBe(
      "https://wa.me/254722000111",
    );
  });

  it("returns null when there is no number — callers then ship NO link", () => {
    expect(whatsappLinkFrom("", null, undefined)).toBeNull();
    expect(whatsappLinkFrom("123")).toBeNull();
  });
});

describe("the code that ships posts uses the real link", () => {
  it("the publisher resolves the link through the tier-aware helper", () => {
    expect(publisher).toContain("whatsappPostCtaLink(");
    expect(publisher).not.toContain("buildTrackedWhatsAppLink");
    // The tracked hop still ends in the same chat: the redirect resolves the
    // distributor's own number and the order message server-side.
    expect(read("pages/ClickRedirect.tsx")).toContain(
      "api.postMetrics.recordWhatsAppClick",
    );
  });

  it("the native TikTok fallback ships the same tier-aware link", () => {
    expect(tiktok).toContain("whatsappPostCtaLink(");
    expect(tiktok).not.toContain("buildTrackedWhatsAppLink");
  });

  it("no lane appends a 'whatsapp link is in our bio' line", () => {
    for (const src of [publisher, tiktok, copy]) {
      expect(src.toLowerCase()).not.toContain("whatsapp link is in our bio");
    }
  });

  it("the dashboard shows paid plans the taps their posts really earn", () => {
    expect(overview).toContain('label: "Scheduled"');
    expect(overview).toContain('label: "WhatsApp Taps"');
    expect(overview).toContain("Taps on your post links — not chats");
    // Free keeps the direct-link explanation (no counter that reads zero).
    expect(overview).toContain("Every post carries your real WhatsApp link");
  });
});
