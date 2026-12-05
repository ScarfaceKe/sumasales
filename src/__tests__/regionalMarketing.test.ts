import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Contract tests for the Kenya / East Africa market-intelligence layer:
 * - researched data pools (tags, hooks, keywords, audiences, times, offers)
 * - the getMarketKit action (never dead-ends, AI is optional)
 * - wiring into the auto-posting engines (generateSmartHashtags, generateDailyPost)
 * - dashboard exposure (Smart Insights "Kenya Market Kit" card)
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("regional marketing data pools", () => {
  it("module exists and exports the full intelligence surface", async () => {
    const mod = await import("../convex/regionalMarketing");
    expect(mod.REGIONAL_REACH_TAGS).toBeDefined();
    expect(mod.SHENG_SWAHILI).toBeDefined();
    expect(mod.SEARCH_KEYWORDS_KE).toBeDefined();
    expect(mod.AUDIENCE_SEGMENTS_KE).toBeDefined();
    expect(mod.POSTING_TIMES_EAT).toBeDefined();
    expect(mod.COMPLIANCE_KE).toBeDefined();
    expect(mod.OFFER_PATTERNS_KE).toBeDefined();
  });

  it("Kenya reach tags are non-empty and all valid hashtags", async () => {
    const { REGIONAL_REACH_TAGS } = await import("../convex/regionalMarketing");
    expect(REGIONAL_REACH_TAGS.kenya.length).toBeGreaterThanOrEqual(8);
    expect(REGIONAL_REACH_TAGS.eastAfrica.length).toBeGreaterThanOrEqual(4);
    expect(REGIONAL_REACH_TAGS.healthKenya.length).toBeGreaterThanOrEqual(4);
    for (const tag of [
      ...REGIONAL_REACH_TAGS.kenya,
      ...REGIONAL_REACH_TAGS.eastAfrica,
      ...REGIONAL_REACH_TAGS.healthKenya,
    ]) {
      expect(tag.startsWith("#")).toBe(true);
      expect(tag).not.toContain(" ");
    }
  });

  it("includes the researched high-value Kenya discovery tags", async () => {
    const { REGIONAL_REACH_TAGS } = await import("../convex/regionalMarketing");
    const all = [
      ...REGIONAL_REACH_TAGS.kenya,
      ...REGIONAL_REACH_TAGS.healthKenya,
    ].join(" ");
    // These came from live research on where Kenyan buyers actually are.
    expect(all).toMatch(/#Nairobi/);
    expect(all).toMatch(/#254|#KOT/);
    expect(all).toMatch(/HealthKenya|WellnessKenya/);
  });

  it("Sheng/Swahili hooks read native (non-empty, non-English boilerplate)", async () => {
    const { SHENG_SWAHILI } = await import("../convex/regionalMarketing");
    expect(SHENG_SWAHILI.captionHooks.length).toBeGreaterThanOrEqual(5);
    // At least one hook should be Swahili/Sheng, not English.
    expect(SHENG_SWAHILI.captionHooks.join(" ")).toMatch(/afya|wasee|usikose|bwana/i);
  });

  it("search keywords capture buying intent beyond hashtags", async () => {
    const { SEARCH_KEYWORDS_KE } = await import("../convex/regionalMarketing");
    const all = JSON.stringify(SEARCH_KEYWORDS_KE);
    expect(all).toMatch(/kenya/i);
    expect(SEARCH_KEYWORDS_KE.productIntent?.length ?? 0).toBeGreaterThanOrEqual(3);
  });

  it("audience segments each define who, tone, and hashtags", async () => {
    const { AUDIENCE_SEGMENTS_KE } = await import("../convex/regionalMarketing");
    expect(AUDIENCE_SEGMENTS_KE.length).toBeGreaterThanOrEqual(4);
    for (const seg of AUDIENCE_SEGMENTS_KE) {
      expect(seg.id).toBeTruthy();
      expect(seg.label).toBeTruthy();
      expect(seg.tone).toBeTruthy();
      expect(Array.isArray(seg.hashtags)).toBe(true);
    }
  });

  it("posting times reflect East Africa Time with a rationale", async () => {
    const { POSTING_TIMES_EAT } = await import("../convex/regionalMarketing");
    expect(POSTING_TIMES_EAT).toBeDefined();
    const text = JSON.stringify(POSTING_TIMES_EAT);
    // Kenyan social-commerce peaks: lunch + evening commute + Sunday planning.
    expect(text).toMatch(/12|13|19|20/);
  });

  it("compliance rules forbid disease-cure claims (Kenyan wellness framing)", async () => {
    const { COMPLIANCE_KE } = await import("../convex/regionalMarketing");
    const text = JSON.stringify(COMPLIANCE_KE).toLowerCase();
    expect(text).toMatch(/cure|treat|disease|claim/);
  });

  it("offer patterns match Kenyan buying behaviour (M-Pesa, delivery, kuanzia)", async () => {
    const { OFFER_PATTERNS_KE } = await import("../convex/regionalMarketing");
    const text = JSON.stringify(OFFER_PATTERNS_KE).toLowerCase();
    expect(
      text.includes("m-pesa") || text.includes("mpesa") || text.includes("delivery"),
    ).toBe(true);
  });
});

describe("getMarketKit action", () => {
  it("is registered, server-only, with platform + goal validation", () => {
    // It has no caller (no UI, no module) and it spends AI per request, so it
    // is an internal action rather than a public one waiting to be found.
    const content = read("src/convex/regionalMarketing.ts");
    expect(content).toContain("export const getMarketKit = internalAction({");
    expect(content).not.toContain("export const getMarketKit = action({");
    expect(content).toContain('v.literal("facebook")');
    expect(content).toContain('v.literal("tiktok")');
    expect(content).toContain('v.literal("sales")');
    expect(content).toContain('v.literal("recruit")');
  });

  it("never dead-ends: caption has a deterministic template fallback", () => {
    const content = read("src/convex/regionalMarketing.ts");
    // AI layer is wrapped in try/catch and the kit completes without it.
    expect(content).toMatch(/catch \(err\)/);
    expect(content).toContain('captionSource: "ai" | "template"');
    expect(content).toContain("Order on WhatsApp");
  });

  it("uses the same Gemini key + model as the rest of the AI engine", () => {
    const content = read("src/convex/regionalMarketing.ts");
    expect(content).toContain("GOOGLE_API_KEY");
    expect(content).toContain("gemini-3.8-flash");
  });

  it("blends regional tags FIRST in the hashtag mix (regional-first rule)", () => {
    const content = read("src/convex/regionalMarketing.ts");
    expect(content).toContain("REGIONAL_REACH_TAGS.kenya");
    expect(content).toContain("REGIONAL_REACH_TAGS.healthKenya");
    expect(content).toContain("platformBudget");
  });

  it("enforces Kenyan compliance inside the AI prompt", () => {
    const content = read("src/convex/regionalMarketing.ts");
    expect(content).toContain("COMPLIANCE_KE");
    expect(content).toContain("COMPLIANCE (mandatory)");
  });
});

describe("wiring into the auto-posting engines", () => {
  const ai = read("src/convex/ai.ts");

  it("ai.ts imports the regional intelligence", () => {
    expect(ai).toContain('from "./regionalMarketing"');
    expect(ai).toContain("REGIONAL_REACH_TAGS");
  });

  it("generateSmartHashtags mandates Kenya reach tags", () => {
    expect(ai).toMatch(/KENYA \/ EAST AFRICA REACH TAGS[\s\S]{0,200}EVERY set/);
    expect(ai).toMatch(/zero Kenya tags reaches nobody in Nairobi/);
  });

  it("generateDailyPost (cron auto-poster) mandates regional targeting too", () => {
    expect(ai).toMatch(/EVERY post/);
    expect(ai).toMatch(/MARKET TARGETING \(CRITICAL\)/);
  });
});

describe("dashboard exposure", () => {
  it("Smart Insights tab is REMOVED (AI automation replaces manual reports)", () => {
    // Owner's rule: the manual Smart Insights page is gone; the AI's weekly
    // report cron delivers insights to the distributor automatically.
    expect(existsSync(resolve(root, "src/components/dashboard/SmartInsightsTab.tsx"))).toBe(false);
    // The Kenya Market Kit data still exists server-side for the automation.
    expect(read("src/convex/regionalMarketing.ts")).toContain("getMarketKit");
  });
});
