import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildTrackedWhatsAppLink,
  trackedWhatsAppPath,
} from "@/lib/trackedLinks";
import { whatsappPostCtaLink } from "../convex/postCopyPolicy";

const read = (p: string) =>
  readFileSync(resolve(__dirname, "..", "convex", p), "utf8");
const readPage = (p: string) =>
  readFileSync(resolve(__dirname, "..", p), "utf8");

/**
 * The tracked WhatsApp link is the only thing standing between a real click
 * and a counter nobody writes. Its shape is pinned here: the redirect route
 * (`/r/:postId` in main.tsx) and the post id the mutation needs must match
 * exactly, or every click lands on a dead page.
 */
describe("tracked WhatsApp links", () => {
  it("builds the in-app redirect path from the post id", () => {
    expect(trackedWhatsAppPath("abc123")).toBe("/r/abc123");
  });

  it("puts the redirect on the public site, not the backend deployment", () => {
    expect(buildTrackedWhatsAppLink("https://sumasales.co.ke", "abc123")).toBe(
      "https://sumasales.co.ke/r/abc123",
    );
  });

  it("never doubles the slash when the site URL has a trailing slash", () => {
    expect(buildTrackedWhatsAppLink("https://sumasales.co.ke/", "abc123")).toBe(
      "https://sumasales.co.ke/r/abc123",
    );
    expect(buildTrackedWhatsAppLink("https://sumasales.co.ke///", "abc123")).toBe(
      "https://sumasales.co.ke/r/abc123",
    );
  });

  it("keeps the post id verbatim — the counter is keyed on it", () => {
    const id = "jd7f9s2k4m1n8p6q5r3t0v";
    expect(buildTrackedWhatsAppLink("https://sumasales.co.ke", id)).toContain(
      `/r/${id}`,
    );
  });

  it("paid posts carry the tracked link; free posts keep the direct chat", () => {
    // OWNER'S RULE (2 Nov 2026): a paying distributor must SEE the WhatsApp
    // taps their posts earn. A bare wa.me address reports nothing back, so
    // basic/premium posts carry `/r/<postId>` — one honest hop that counts
    // the tap on that exact post, then opens the distributor's real chat with
    // the order message. Free posts keep the direct wa.me address.
    const input = {
      digits: "254712345678",
      postId: "abc123",
      baseUrl: "https://sumasales.co.ke/",
      productName: "Feminergy",
    };
    expect(whatsappPostCtaLink({ ...input, tier: "basic" })).toBe(
      "https://sumasales.co.ke/r/abc123",
    );
    expect(whatsappPostCtaLink({ ...input, tier: "premium" })).toBe(
      "https://sumasales.co.ke/r/abc123",
    );
    const free = whatsappPostCtaLink({ ...input, tier: "free" });
    expect(free).toMatch(/^https:\/\/wa\.me\/254712345678\?text=/);
    expect(decodeURIComponent(free.split("?text=")[1])).toContain("Feminergy");
    // A missing public origin must not produce "/r/<id>" — the direct chat
    // still works.
    expect(
      whatsappPostCtaLink({ ...input, baseUrl: "  ", tier: "premium" }),
    ).toMatch(/^https:\/\/wa\.me\/254712345678\?text=/);
  });

  it("every post lane builds its link through the tier-aware helper", () => {
    const publisher = read("facebookActions.ts");
    expect(publisher).toContain("whatsappPostCtaLink(");
    expect(publisher).not.toContain("buildTrackedWhatsAppLink");
    // …and the publish loop passes the post it is about to send, plus the
    // live plan tier that decides whether the tap can be measured.
    expect(publisher).toMatch(
      /resolveWhatsappLink\(\s*ctx,\s*internal,\s*post\.userId,\s*post\._id,\s*productName,\s*tier,/,
    );
    const tiktok = read("tiktokActions.ts");
    expect(tiktok).toContain("whatsappPostCtaLink(");
    expect(tiktok).not.toContain("buildTrackedWhatsAppLink");
  });

  it("the route and the page agree on /r/:postId and on the mutation", () => {
    const router = readPage("main.tsx");
    expect(router).toContain('path="/r/:postId"');
    const page = readPage("pages/ClickRedirect.tsx");
    expect(page).toContain("api.postMetrics.recordWhatsAppClick");
  });
});
