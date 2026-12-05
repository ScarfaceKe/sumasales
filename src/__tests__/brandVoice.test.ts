import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  BRAND_MOTTO,
  BRAND_MORNING_WISH,
  brandMorningHeader,
  brandFooter,
  buildGoodnightMessage,
  daypartGreeting,
  kenyanHolidayGreeting,
  firstName,
} from "../convex/brand";

/**
 * BRAND VOICE CONTRACTS (owner's mandatory rules).
 *
 *  1. "BRIGHTER LIFE, BETTER FUTURE" opens the day: motto FIRST, then good
 *     morning, then the report — on every morning digest and Monday report.
 *  2. The 21:00 goodnight ENDS with the flipped wish "BRIGHTER MORNING,
 *     BETTER FUTURE" (not the day motto).
 *  3. Every day-time WhatsApp message ends with the motto in italics.
 *  4. Kenyan holidays are acknowledged inside the good-morning header.
 *  5. The AI answers to the distributor's signup name on all 3 platforms
 *     (IG, FB, TikTok) and in every follow-up/DM brain — and NEVER admits
 *     to being AI.
 *  6. The AI addresses its boss (the WhatsApp reports) by that same name.
 */
const brand = readFileSync(resolve(__dirname, "../convex/brand.ts"), "utf8");
const commentConversation = readFileSync(resolve(__dirname, "../convex/commentConversation.ts"), "utf8");
const leads = readFileSync(resolve(__dirname, "../convex/leads.ts"), "utf8");
const smartRecs = readFileSync(resolve(__dirname, "../convex/smartRecommendations.ts"), "utf8");
const crons = readFileSync(resolve(__dirname, "../convex/crons.ts"), "utf8");

describe("brand.ts — motto placement rules", () => {
  it("the day motto is defined once: BRIGHTER LIFE, BETTER FUTURE", () => {
    expect(brand).toContain('export const BRAND_MOTTO = "BRIGHTER LIFE, BETTER FUTURE"');
  });

  it("the goodnight flips to BRIGHTER MORNING, BETTER FUTURE — at the END", () => {
    expect(brand).toContain('export const BRAND_MORNING_WISH = "BRIGHTER MORNING, BETTER FUTURE"');
    const goodnight = brand.slice(brand.indexOf("buildGoodnightMessage"));
    const wishAt = goodnight.indexOf("BRAND_MORNING_WISH");
    const bodyAt = goodnight.indexOf("Rest well");
    expect(wishAt).toBeGreaterThan(0);
    expect(wishAt).toBeGreaterThan(bodyAt); // wish comes AFTER the body
  });

  it("the header puts the motto FIRST, then the TIME-CORRECT greeting (output order)", () => {
    const header = brandMorningHeader("Amina Wanjiku");
    const mottoAt = header.indexOf(BRAND_MOTTO);
    // Owner's rule: the greeting matches the hour it ARRIVES — morning
    // before noon, afternoon till 5, evening after (Nairobi time). The test
    // derives the expected greeting instead of hardcoding one daypart.
    const expected = daypartGreeting();
    const greetingAt = header.indexOf(`${expected.text} Amina`);
    expect(mottoAt).toBeGreaterThan(-1);
    expect(mottoAt).toBeLessThan(greetingAt); // motto opens the day
    expect(greetingAt).toBeGreaterThan(-1);
    // Holiday line (if today is one) sits between greeting and report body.
    const holiday = kenyanHolidayGreeting();
    if (holiday) expect(header).toContain(holiday);
  });

  it("the greeting is time-aware: evening messages never say Good morning", () => {
    // The header treats its timestamp as UTC and shifts +3h to Nairobi.
    // 21:15 Nairobi = 18:15 UTC → must greet evening, never morning.
    const eveningMs = Date.UTC(2026, 5, 15, 18, 15, 0);
    const eveningHeader = brandMorningHeader("Amina", eveningMs);
    expect(eveningHeader).toContain("Good evening Amina");
    expect(eveningHeader).not.toContain("Good morning");
    // 09:15 Nairobi = 06:15 UTC → morning.
    const morningMs = Date.UTC(2026, 5, 15, 6, 15, 0);
    expect(brandMorningHeader("Amina", morningMs)).toContain("Good morning Amina");
    // 14:00 Nairobi = 11:00 UTC → afternoon.
    const afternoonMs = Date.UTC(2026, 5, 15, 11, 0, 0);
    expect(brandMorningHeader("Amina", afternoonMs)).toContain("Good afternoon Amina");
  });

  it("output-shape checks: footer italic, goodnight wish last, name first-name", () => {
    expect(brandFooter()).toBe(`\n_${BRAND_MOTTO}_`);
    const goodnight = buildGoodnightMessage("Grace Achieng");
    expect(goodnight.indexOf(BRAND_MORNING_WISH)).toBeGreaterThan(goodnight.indexOf("Rest well"));
    expect(goodnight).toContain("Grace");
    expect(firstName("Grace Achieng")).toBe("Grace");
    // The day motto never opens the goodnight — the flipped wish does.
    expect(goodnight.startsWith(`✨ *${BRAND_MOTTO}*`)).toBe(false);
  });

  it("Kenyan holidays are acknowledged inside the morning header", () => {
    expect(brand).toContain("KENYA_HOLIDAYS");
    expect(brand).toContain("Madaraka");
    expect(brand).toContain("Mashujaa");
    expect(brand).toContain("Jamhuri");
    expect(brand).toContain("kenyanHolidayGreeting");
    // The header must inject the holiday line, not just compute it.
    const header = brand.slice(brand.indexOf("brandMorningHeader"));
    expect(header).toContain("holiday");
  });

  it("Nairobi holiday matching uses UTC+3, never the server clock", () => {
    expect(brand).toContain("3 * 60 * 60 * 1000");
  });
});

describe("digests + weekly report carry the brand voice", () => {
  it("the 3-hour digest opens with the brand header and ends with the italic footer", () => {
    expect(commentConversation).toContain("brandMorningHeader(args.distributorName)");
    // The footer is RESERVED room (never sliced off by the 3800 cap).
    expect(commentConversation).toContain("3800 - brandFooter().length");
  });

  it("the weekly report addresses the boss by signup name + motto header/footer", () => {
    expect(smartRecs).toContain("brandMorningHeader(paidUser?.name, nowMs)");
    expect(smartRecs).toContain("brandFooter()");
  });

  it("the free-user Monday pitch also carries the brand voice", () => {
    expect(smartRecs).toContain("brandMorningHeader(user.name, nowMs)");
  });

  it("the 21:00 closing digest IS the goodnight: leads, then goodnight, then the italic motto", () => {
    // Owner's rule: the day's LAST message carries the final leads and ends
    // with goodnight + "_BRIGHTER LIFE, BETTER FUTURE_" (brandFooter).
    const closing = commentConversation.slice(commentConversation.indexOf("export function buildClosingDigest"));
    const goodnightAt = closing.indexOf("Goodnight");
    const footerAt = closing.indexOf("brandFooter()");
    expect(goodnightAt).toBeGreaterThan(-1);
    expect(footerAt).toBeGreaterThan(goodnightAt); // the motto closes the day
  });

  it("the old standalone goodnight cron is gone — the closing digest replaced it", () => {
    expect(crons).not.toContain("wa-goodnight");
    expect(leads).not.toContain("cronSendGoodnight");
    expect(leads).toContain("buildClosingDigest");
  });
});

describe("AI identity — the signup name on the field (3 platforms, mandatory)", () => {
  const ig = readFileSync(resolve(__dirname, "../convex/igEngagement.ts"), "utf8");
  const tt = readFileSync(resolve(__dirname, "../convex/tiktokEngagement.ts"), "utf8");
  const igFu = readFileSync(resolve(__dirname, "../convex/followUps.ts"), "utf8");
  const fbFu = readFileSync(resolve(__dirname, "../convex/fbFollowUps.ts"), "utf8");
  const dmBrain = readFileSync(resolve(__dirname, "../convex/zernioAccounts.ts"), "utf8");
  const connect = readFileSync(resolve(__dirname, "../convex/zernioConnect.ts"), "utf8");

  const IDENTITY = "YOUR NAME (MANDATORY)";

  it("the live comment lanes fetch the owner and pass ownerName to the AI", () => {
    for (const [name, src] of [["ig", ig], ["tt", tt]] as const) {
      expect(src, name).toContain("users.getById");
      expect(src, name).toContain("ownerName:");
    }
  });

  it("every AI prompt carries the identity rule and the no-AI-disclosure rule", () => {
    for (const [name, src] of [
      ["ig", ig], ["tt", tt], ["igFu", igFu], ["fbFu", fbFu], ["dm", dmBrain],
    ] as const) {
      expect(src, name).toContain(IDENTITY);
      expect(src, name).toContain("NEVER say you are AI");
    }
  });

  it("the AI never says 'artificial intelligence' — disclosure ban is explicit", () => {
    expect(ig).toContain("NEVER say you are AI, a bot, or an assistant");
    expect(tt).toContain("NEVER say you are AI, a bot, or an assistant");
  });

  it("the comment-conversation engine (zernioConnect) passes the signup name", () => {
    expect(connect).toContain("ownerName: ownerNameIg");
  });

  it("follow-ups speak as the distributor too", () => {
    expect(igFu).toContain("ownerNameIgFu");
    expect(fbFu).toContain("ownerNameFbFu");
  });
});
