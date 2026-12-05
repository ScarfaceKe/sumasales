import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isRepelled, buildOneWeekTerminalFollowUp, findMatchingCatalogProduct } from "../convex/commentConversation";

/**
 * THE LAST MESSAGE MATTERS (owner's rule) — regression contracts:
 *   1. A repelling LAST inbound ("leave me alone", "sitaki uanipigie simu")
 *      replaces the day+1/+3/+7 ladder with ONE terminal check-in a week out.
 *   2. If they repeat the no-contact after that week, they are lost forever.
 *   3. Follow-ups ALWAYS hit the DM, never the comment section.
 *   4. Cross-product: a commenter on product X's post whose conversation
 *      revealed product Y carries product Y into the digest.
 *   5. Phone numbers come from the lead record (name+product+location+phone
 *      per contact) in every digest section.
 */

const CONV = readFileSync(resolve(__dirname, "../convex/commentConversation.ts"), "utf8");
const FU = readFileSync(resolve(__dirname, "../convex/followUps.ts"), "utf8");
const FFU = readFileSync(resolve(__dirname, "../convex/fbFollowUps.ts"), "utf8");
const ZC = readFileSync(resolve(__dirname, "../convex/zernioConnect.ts"), "utf8");
const ZA = readFileSync(resolve(__dirname, "../convex/zernioAccounts.ts"), "utf8");
const LEADS = readFileSync(resolve(__dirname, "../convex/leads.ts"), "utf8");

describe("Rule: the last message decides the follow-up", () => {
  it("detects no-contact refusals in Swahili, Sheng and English", () => {
    expect(isRepelled("leave me alone please")).toBe(true);
    expect(isRepelled("stop texting me")).toBe(true);
    expect(isRepelled("sitaki uanipigie simu tena")).toBe(true);
    expect(isRepelled("acha kunisumbua")).toBe(true);
    expect(isRepelled("usinisumbue")).toBe(true);
    // Normal messages are NOT repels — even hesitant ones.
    expect(isRepelled("let me think about it")).toBe(false);
    expect(isRepelled("bei gani?")).toBe(false);
    expect(isRepelled("sina hela sahi")).toBe(false);
  });

  it("IG engine: repelled last message → ONE terminal follow-up a week out", () => {
    // scheduleForCommenter arms the terminal follow-up instead of the ladder.
    expect(FU).toContain("isRepelledByLastMessage(thread)");
    expect(FU).toContain("REPELLED_TERMINAL_DELAY_HOURS * 60 * 60 * 1000");
    // Terminal send: the message must be the gentle one-week-later line.
    expect(FU).toContain("terminalRepelled");
    expect(FU).toContain("SPECIAL CASE — THE CUSTOMER PREVIOUSLY TOLD US TO STOP CONTACTING THEM");
  });

  it("IG engine: after the terminal follow-up, the thread is LOST FOREVER", () => {
    // _recordSent marks the thread lost when the terminal follow-up completes.
    expect(FU).toMatch(/terminalRepelled[\s\S]{0,240}status: "lost"/);
    // And a lost thread whose last message still repels is never re-armed.
    expect(FU).toContain('"lost_forever"');
  });

  it("IG engine: only the MARKED week-later terminal row may fire when repelled", () => {
    // Send-time re-check in the cron — a normal ladder rung scheduled BEFORE
    // the repel must never fire early; the terminal flag gates it.
    expect(FU).toMatch(/isRepelledByLastMessage\(thread\) && !f\.terminalRepelled/);
    // The terminal row is explicitly marked at schedule time.
    expect(FU).toMatch(/terminalRepelled: true/);
  });

  it("FB engine: a second refusal after the terminal check-in is final", () => {
    expect(FFU).toContain('"lost_forever"');
  });

  it("FB/TikTok engine: same repel → terminal → silence rules", () => {
    expect(FFU).toContain("isRepelled");
    expect(FFU).toContain("REPELLED_TERMINAL_DELAY_HOURS");
    // repelled flag rides on the schedule record (schema-backed).
    expect(FFU).toContain("repelled: true");
    // Terminal check-ins are NOT forwarded to the digest.
    expect(FFU).toMatch(/if \(!f\.repelled\) \{[\s\S]{0,200}upsertLeadFromComment/);
  });

  it("FB call sites pass the repel signal from the commenter's last words", () => {
    expect(ZC).toContain("repelled: fbRepelled");
    expect(ZC).toContain("fbFu.isRepelled(args.text)");
  });

  it("terminal follow-up copy is short, warm, zero-pressure", () => {
    const msg = buildOneWeekTerminalFollowUp("Grace");
    expect(msg).toContain("Grace");
    expect(msg).toContain("no pressure");
    expect(msg.length).toBeLessThan(200);
  });
});

describe("Rule: follow-ups hit the DM only (all platforms)", () => {
  it("IG follow-up engine only sends via the Zernio DM transport", () => {
    expect(FU).toContain("_sendZernioDm");
    expect(FU).not.toContain("_sendZernioCommentReply");
  });
  it("FB/TikTok follow-up engine never posts a public comment", () => {
    expect(FFU).toContain("_sendZernioDm");
    expect(FFU).not.toContain("_sendZernioCommentReply");
    expect(FFU).toContain("DM — NEVER a public comment");
  });
});

describe("Rule: every contact carries the RIGHT product (cross-product X→Y)", () => {
  it("matches the catalog product named in the customer's own words", () => {
    const catalog = [{ name: "BF Suma Reishi Coffee" }, { name: "Gamma-PGZ Capsules" }, { name: "Cordyceps Tea" }];
    expect(findMatchingCatalogProduct("i think i need the gamma-pgz capsules", catalog)).toBe("Gamma-PGZ Capsules");
    expect(findMatchingCatalogProduct("does reishi coffee help sleep?", catalog)).toBe("BF Suma Reishi Coffee");
    expect(findMatchingCatalogProduct("hello", catalog)).toBeNull();
  });

  it("IG lane re-points the thread product when the catalog matches", () => {
    expect(ZC).toContain("findMatchingCatalogProduct");
    expect(ZC).toContain("_patchProduct");
    // Lead row gets the cross-product, not the post's product.
    expect(ZC).toContain("productName: crossProduct");
  });

  it("FB/TikTok lane re-points the thread via the AI recommendation", () => {
    const crossIdx = ZC.indexOf("intentResult.recommendedProduct !== fbThread.productName");
    const patchIdx = ZC.indexOf("_patchProduct", Math.max(crossIdx, 0));
    expect(crossIdx).toBeGreaterThan(0);
    expect(patchIdx).toBeGreaterThan(crossIdx);
    expect(patchIdx - crossIdx).toBeLessThan(300);
  });

  it("webhook lead upsert accepts and persists the cross-product", () => {
    const WS = readFileSync(resolve(__dirname, "../convex/facebookWebhookStore.ts"), "utf8");
    expect(WS).toContain("interestedProducts: v.optional");
    expect(WS).toContain("patchData.interestedProducts = args.interestedProducts");
  });
});

describe("Rule: the four digest-eligible contact cases", () => {
  it("Case 1 — post-handoff contacts (phone via DM) reach the digest", () => {
    // The DM brain forwards a captured number as a hot lead with the product.
    expect(ZA).toMatch(/leadForwarded: "phone_shared"/);
    expect(ZA).toContain("productName: threadRow?.productName ?? null");
    expect(ZA).toContain("interestScore: 95");
  });

  it("Case 2/3 — asked-price-then-bought and sure-interested reach the digest", () => {
    // Open ready/interested leads are re-reported every 3-hour window until
    // they convert — a lead is never lost between digests. (The paginated
    // cron filters per-user with an inverted guard — same semantics.)
    expect(LEADS).toContain('l.intentLevel !== "ready" && l.intentLevel !== "interested"');
    expect(LEADS).toContain('if (l.status === "converted") return false;');
  });

  it("Case 4 — screening leads appear in their own digest section", () => {
    expect(LEADS).toContain('needsScreening');
    expect(CONV).toContain("FULL BODY SCREENING");
  });

  it("digest shows name + product + location + phone in EVERY section", () => {
    // Phone comes from the lead record (or history fallback), not scrape-only.
    expect(LEADS).toMatch(/l\.phone\s*\|\|/);
    // The digest builder renders 📍 location | 📱 phone on every lead line.
    expect(CONV).toContain("📍 ${l.location || \"location pending\"} | 📱 ${l.phone || \"pending\"}");
  });

  it("public comments NEVER ask for the number — DM only (safety rule)", () => {
    expect(ZC).toContain("COMMENT_CONDUCT_RULES");
    expect(CONV).toMatch(/PHONE PRIVACY[\s\S]{0,300}(DM|direct message)/i);
  });
});
