import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Contract tests for the TikTok layer:
 * - social-studio content engine (official Content Posting API, ban-safe)
 * - the PARKED replying bot that activates with zero code when a safe
 *   TikTok bridge exists (engine already built, env-gated inert webhook)
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("social-studio content engine (TikTok video briefs)", () => {
  const ss = read("src/convex/socialStudio.ts");

  it("builds one brief per SELECTED product only", () => {
    expect(ss).toContain("selectedProducts");
    expect(ss).toContain("for (const pid of productIds)");
  });

  it("enforces the mandatory premium-only store-link lock", () => {
    expect(ss).toContain("internal.storeAI.getStoreAccess");
    expect(ss).toContain("storeUrl = access.unlocked");
    expect(ss).toContain("Do NOT mention any website or online store");
  });

  it("feeds Kenya market knowledge into every brief", () => {
    expect(ss).toContain("REGIONAL_REACH_TAGS");
    expect(ss).toContain("SHENG_SWAHILI");
    expect(ss).toContain("COMPLIANCE_KE");
    expect(ss).toContain("POSTING_TIMES_EAT");
  });

  it("uses wellness-compliant language rules in the video topic", () => {
    expect(ss).toContain("never cure claims");
    expect(ss).toContain("wellness language ONLY");
  });

  it("pushes briefs to social-studio's official script endpoint", () => {
    expect(ss).toContain("/scripts/generate");
    expect(ss).toContain("SOCIAL_STUDIO_URL");
    expect(ss).toContain("SOCIAL_STUDIO_CHANNEL_ID");
  });

  it("is graceful when social-studio is not configured", () => {
    expect(ss).toContain("not_configured");
    expect(ss).toContain("skipped: true");
  });

  it("briefs flow automatically when a distributor connects TikTok", () => {
    const sc = read("src/convex/socialConnections.ts");
    expect(sc).toContain('args.platform === "tiktok"');
    expect(sc).toContain("internal.socialStudio.sendVideoBriefsForUser");
  });
});

describe("parked TikTok replying bot (zero-code later activation)", () => {
  const tt = read("src/convex/tiktokEngagement.ts");

  it("the webhook route is registered but env-gated inert", () => {
    const http = read("src/convex/http.ts");
    expect(http).toContain('"/tiktok/event"');
    expect(http).toContain("PARKED TikTok replying bot");
    // 503 until the secret exists — no events processed while parked.
    expect(tt).toContain("TIKTOK_BRIDGE_WEBHOOK_SECRET");
    expect(tt).toContain('status: 503');
  });

  it("carries the same sweet-talk brain as IG/FB", () => {
    expect(tt).toContain("NEVER sound like a bot");
    expect(tt).toContain('"asked_price"');
    expect(tt).toContain('"phone_shared"');
    expect(tt).toContain("interestScore");
  });

  it("enforces the same three-layer store-link lock", () => {
    expect(tt).toContain("MANDATORY PLAN GATE");
    expect(tt).toContain("scrubStoreLinks(ai.reply).caption");
    expect(tt).toContain("NOT premium");
  });

  it("knows the BF Suma catalog from the products table", () => {
    expect(tt).toContain('_getProductContext');
    expect(tt).toContain('query("products")');
    expect(tt).toContain("Benefits:");
    expect(tt).toContain("Dosage:");
  });

  it("threads land in the unified 3-hour report table", () => {
    expect(tt).toContain("igInterestThreads");
    expect(tt).toContain('platform: "tiktok"');
  });

  it("phone captures fold into the 3-hour digest — no instant WhatsApp ping", () => {
    expect(tt).toContain("extractKenyanPhone");
    // Owner's one-message rule: the digest is the only distributor channel.
    expect(tt).toContain("NO instant WhatsApp pings");
    expect(tt).not.toContain("waRouter.sendWhatsApp");
  });

  it("uses real newlines in outbound message templates", () => {
    expect(tt).not.toMatch(/\\\\n/);
  });
});
