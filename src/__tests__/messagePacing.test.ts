import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  BASIC_DIGEST_HOURS_UTC,
  BASIC_LOOKBACK_MINUTES,
  CLOSING_DIGEST_HOUR_UTC,
  DIGEST_WINDOW_END_UTC,
  DIGEST_WINDOW_START_UTC,
  DIGEST_SLOT_MINUTES,
  OVERNIGHT_LOOKBACK_MINUTES,
  deferIfQuietHours,
  digestLookbackStart,
  digestWindowLabel,
  isBasicDigestHour,
  isDigestHourForPlan,
  isWithinDigestWindow,
  msUntilWindowOpens,
} from "../convex/digestWindow";

/**
 * WHATSAPP MESSAGE-PACING CONTRACTS (owner's rules):
 *  - ONE summary message per distributor per 3-hour window (leads + AI
 *    progress merged in a single WhatsApp).
 *  - Sends only 06:00–21:00 Nairobi (03:00–18:00 UTC). At night NOTHING goes
 *    out — overnight activity is collected and reported at 06:00.
 *  - The 06:00 Nairobi digest collects the whole night (since 21:00).
 *  - Weekly report: Monday 06:00 Nairobi, paid members only.
 *  - Free users NEVER receive any WhatsApp.
 */

/** Build a UTC timestamp from Nairobi wall-clock parts of a given day. */
function nairobiHourToUtc(dayUtc: number, nairobiHour: number): number {
  // Nairobi = UTC+3, so 06:00 Nairobi = 03:00 UTC the same UTC day.
  return Date.UTC(2026, 8, dayUtc, nairobiHour - 3, 0, 0, 0);
}

describe("digestWindow — the 06:00–21:00 Nairobi send window", () => {
  it("allows sending at 06:00 Nairobi exactly", () => {
    expect(isWithinDigestWindow(nairobiHourToUtc(17, 6))).toBe(true);
  });

  it("allows sending mid-day and just before close", () => {
    expect(isWithinDigestWindow(nairobiHourToUtc(17, 12))).toBe(true);
    expect(isWithinDigestWindow(nairobiHourToUtc(17, 20))).toBe(true);
  });

  it("BLOCKS 21:00 Nairobi sharp (window end is exclusive)", () => {
    expect(isWithinDigestWindow(nairobiHourToUtc(17, 21))).toBe(false);
  });

  it("blocks the whole night: 22:00, 01:00, 05:00 Nairobi", () => {
    expect(isWithinDigestWindow(nairobiHourToUtc(17, 22))).toBe(false);
    expect(isWithinDigestWindow(nairobiHourToUtc(18, 1))).toBe(false);
    expect(isWithinDigestWindow(nairobiHourToUtc(18, 5))).toBe(false);
  });

  it("window constants are the documented UTC hours", () => {
    expect(DIGEST_WINDOW_START_UTC).toBe(3); // 06:00 Nairobi
    expect(DIGEST_WINDOW_END_UTC).toBe(18); // 21:00 Nairobi
  });
});

describe("digestWindow — overnight collection", () => {
  it("the 06:00 Nairobi run looks back to 21:00 the previous evening", () => {
    const now = nairobiHourToUtc(18, 6); // 06:00 Nairobi day 18
    const start = digestLookbackStart(now);
    const prevEvening = nairobiHourToUtc(17, 21); // 21:00 Nairobi day 17
    // Lookback = 9h + slot (180min) — anchored at the morning run.
    expect(start).toBeLessThanOrEqual(prevEvening);
    // And it must cover a customer message sent at 02:00 Nairobi.
    const twoAm = nairobiHourToUtc(18, 2);
    expect(twoAm).toBeGreaterThan(start);
  });

  it("mid-day runs look back exactly one cadence (no blind spot)", () => {
    const noon = nairobiHourToUtc(17, 12);
    expect(digestLookbackStart(noon)).toBe(noon - DIGEST_SLOT_MINUTES * 60 * 1000);
    expect(DIGEST_SLOT_MINUTES).toBe(180); // matches the 3h cron cadence
  });

  it("OVERNIGHT_LOOKBACK_MINUTES covers the evening gap + the full night", () => {
    // 21:10 run is SKIPPED by the window gate, so the morning run must reach
    // back past the last reported slice (18:10 Nairobi) through the night.
    expect(OVERNIGHT_LOOKBACK_MINUTES).toBe(12 * 60);
  });

  it("the morning digest window is continuous with the last evening digest", () => {
    // Last evening run: 18:10 Nairobi = 15:10 UTC. Morning: 06:00 Nairobi.
    const morning = nairobiHourToUtc(18, 6) + 10 * 60 * 1000; // cron at :10
    const start = digestLookbackStart(morning);
    const lastEveningRun = nairobiHourToUtc(17, 18) + 10 * 60 * 1000;
    // No gap between what the 18:10 run reported and what the morning reports.
    expect(start).toBeLessThanOrEqual(lastEveningRun);
    // And it still covers the deep night (02:00 Nairobi).
    expect(nairobiHourToUtc(18, 2)).toBeGreaterThan(start);
  });

  it("the morning digest label says 'overnight summary' in Nairobi time", () => {
    const label = digestWindowLabel(nairobiHourToUtc(18, 6));
    expect(label).toContain("overnight summary");
    expect(label).toContain("Nairobi time");
  });

  it("mid-day labels show Nairobi wall-clock (not UTC) times", () => {
    // 09:10 Nairobi = 06:10 UTC → label start/end must read Nairobi hours.
    const label = digestWindowLabel(nairobiHourToUtc(17, 9) + 10 * 60 * 1000);
    // start = 06:10 Nairobi (09:10 minus one cadence); end = 09:10 Nairobi.
    expect(label).toContain("06:10");
    expect(label).toContain("09:10");
    expect(label).not.toContain("Nairobi time (overnight summary)");
  });
});

describe("digestWindow — quiet-hours defer for non-digest sends", () => {
  it("sends immediately inside the window", () => {
    expect(deferIfQuietHours(nairobiHourToUtc(17, 12))).toEqual({ defer: false });
  });

  it("defers a 23:00 Nairobi send to exactly 06:00 next morning", () => {
    const at23 = nairobiHourToUtc(17, 23);
    const gate = deferIfQuietHours(at23);
    expect(gate.defer).toBe(true);
    if (gate.defer) {
      const deliverAt = at23 + gate.runAfterMs;
      // Delivered exactly at 06:00 Nairobi next morning.
      expect(new Date(deliverAt).getUTCHours()).toBe(DIGEST_WINDOW_START_UTC);
      expect(new Date(deliverAt).getUTCMinutes()).toBe(0);
      // ≈ 7 hours later (23:00 → 06:00), not clamped shorter.
      expect(gate.runAfterMs).toBe(7 * 60 * 60 * 1000);
    }
  });

  it("defers a 02:00 Nairobi send to 06:00 the same morning", () => {
    const at02 = nairobiHourToUtc(18, 2);
    const gate = deferIfQuietHours(at02);
    expect(gate.defer).toBe(true);
    if (gate.defer) {
      expect(gate.runAfterMs).toBe(4 * 60 * 60 * 1000);
    }
  });

  it("msUntilWindowOpens from 21:00 Nairobi lands on next-day 06:00", () => {
    const at21 = nairobiHourToUtc(17, 21);
    const wait = msUntilWindowOpens(at21);
    expect(new Date(at21 + wait).getUTCHours()).toBe(3); // 06:00 Nairobi
  });
});

describe("router — central quiet-hours enforcement", () => {
  const router = readFileSync(resolve(__dirname, "../convex/waRouter.ts"), "utf8");

  it("sendWhatsApp defers non-digest sends during quiet hours", () => {
    expect(router).toContain("deferIfQuietHours");
    expect(router).toContain("!args.isDigest");
    expect(router).toContain("ctx.scheduler.runAfter(gate.runAfterMs");
  });

  it("digests bypass the defer (they gate on the window upstream)", () => {
    expect(router).toContain("isDigest: v.optional(v.boolean())");
    expect(router).toContain("isDigest: false"); // deferred jobs stay non-digest
  });

  it("deferred sends still route through the normal bridge path later", () => {
    // The deferred re-schedule targets the same action with the same body.
    expect(router).toContain("internal.waRouter.sendWhatsApp");
  });
});

describe("crons — pacing schedule", () => {
  const crons = readFileSync(resolve(__dirname, "../convex/crons.ts"), "utf8");

  it("lead digests fire every 3 hours at :10", () => {
    expect(crons).toMatch(/"lead-batch-notifications",\s*"10 \*\/3 \* \* \*"/);
  });

  it("the weekly report fires Monday 05:00 UTC = 08:00 Nairobi (owner's rule)", () => {
    expect(crons).toMatch(/"weekly-whatsapp-report",\s*"0 5 \* \* 1"/);
  });
});

describe("weekly report — paid-only delivery + AI activity summary", () => {
  const smartRecs = readFileSync(resolve(__dirname, "../convex/smartRecommendations.ts"), "utf8");
  const crons = readFileSync(resolve(__dirname, "../convex/crons.ts"), "utf8");

  it("free users get EXACTLY ONE WhatsApp — the Monday upgrade pitch (owner's rule)", () => {
    const freeBlock = smartRecs.slice(
      smartRecs.indexOf("FREE USERS GET EXACTLY ONE WHATSAPP PER WEEK"),
      // +1600: the block also carries the Growth Meter P.S. (the honest
      // rating invite) before the send — the window must reach the guard.
      smartRecs.indexOf("FREE USERS GET EXACTLY ONE WHATSAPP PER WEEK") + 1600,
    );
    // The pitch goes out through the Mini AI tier guard (which schedules the
    // router send) — audience "free", so a paying user can never get it.
    expect(freeBlock).toContain("internal.miniAi.sendForAgent");
    expect(freeBlock).toContain('audience: "free"');
    // It carries the brand voice (motto header + footer) and the plan ladder.
    expect(freeBlock).toContain("brandMorningHeader");
    // The free report names the plan ladder in the format every tier uses.
    expect(smartRecs).toContain("Basic — KES 999/month");
    expect(smartRecs).toContain("Your plan: FREE");
    expect(smartRecs).toContain("Premium — KES 2,999/month");
    // No digests for free users: the free block must not mark isDigest.
    expect(freeBlock).not.toContain("isDigest");
  });

  it("the paid report opens with what the AI did (chats, ready-to-buy, phones, posts)", () => {
    expect(smartRecs).toContain("WHAT YOUR AI DID THIS WEEK");
    expect(smartRecs).toContain("Customer chats handled");
    expect(smartRecs).toContain("Ready to buy right now");
    expect(smartRecs).toContain("Phone numbers collected");
    expect(smartRecs).toContain("Posts published for you");
    // Owner's rule: the report is plan-aware — it addresses basic and
    // premium bosses in their own voice.
    expect(smartRecs).toContain("Your plan: BASIC");
    expect(smartRecs).toContain("Your plan: PREMIUM");
  });

  it("the Monday report comment pins Nairobi 08:00", () => {
    expect(crons).toContain("Monday 08:00 Nairobi");
  });

  it("the Monday report carries NO leads — evidence summary only (owner's rule)", () => {
    // The report text is built from AI-activity counters and strategy, never
    // from a lead list; the only lead data it touches are aggregate counts.
    const reportBlock = smartRecs.slice(smartRecs.indexOf("const reportText = brandMorningHeader"));
    expect(reportBlock).toContain("YOUR WEEKLY REPORT");
    expect(reportBlock).not.toContain("leads.map");
    expect(reportBlock).toContain("Your platforms");
  });

  it("the report names ONLY the distributor's connected platforms", () => {
    expect(smartRecs).toContain("socialAccounts");
    expect(smartRecs).toContain("isConnected");
    expect(smartRecs).toContain("*Your platforms:* ${platformNames}");
  });

  it("basic reports end with the A–E premium teaser; premium reports carry none", () => {
    expect(smartRecs).toContain("WHY STOP AT BASIC?");
    // The re-planned premium day: 13 posts = 8 videos + 5 photos + 2 stories.
    expect(smartRecs).toContain("8 VIDEOS every day");
    // Owner's rule: the likes benefit is outlined in the weekly basic pitch —
    // likes would have been dealt with to produce customers.
    expect(smartRecs).toContain("LIKES TURNED INTO CUSTOMERS");
    expect(smartRecs).toContain("would have been dealt with");
    expect(smartRecs).toContain("paidPlan === \"basic\"");
    // Owner's rule: the follow-up explainer lives in every paid report.
    expect(smartRecs).toContain("HOW FOLLOW-UPS ARE WORKING FOR YOU");
    expect(smartRecs).toContain("doesn't forget anyone");
  });
});

describe("morning digest — overnight lookback wiring", () => {
  const leads = readFileSync(resolve(__dirname, "../convex/leads.ts"), "utf8");

  it("the digest uses the window module's lookback (whole night at 06:00)", () => {
    // One call covers both plans — the window module owns all the math.
    expect(leads).toContain("digestLookbackStart(now, basicPacing)");
    expect(leads).not.toContain("DIGEST_SLOT_MINUTES * 60 * 1000"); // no local math
  });

  it("the window gate still guards every digest run", () => {
    expect(leads).toContain("isWithinDigestWindow(now)");
  });

  it("exactly ONE digest send per distributor — the closing digest replaced the standalone goodnight", () => {
    // The single send is the Mini AI tier-guarded dispatch (which schedules
    // the router internally); no direct router calls remain in the cron.
    const guardedSends = leads.match(/internal\.miniAi\.sendForAgent/g) ?? [];
    const directSends = leads.match(/internal\.waRouter\.sendWhatsApp/g) ?? [];
    expect(guardedSends.length).toBe(1);
    expect(directSends.length).toBe(0);
  });

  it("the digest is flagged isDigest so the router never defers it", () => {
    expect(leads).toContain("isDigest: true");
  });
});

describe("schema — follow-up sentAt metric for the weekly report", () => {
  const followUps = readFileSync(resolve(__dirname, "../convex/followUps.ts"), "utf8");
  const fbFollowUps = readFileSync(resolve(__dirname, "../convex/fbFollowUps.ts"), "utf8");
  const smartRecs = readFileSync(resolve(__dirname, "../convex/smartRecommendations.ts"), "utf8");

  it("both follow-up tables stamp sentAt", () => {
    expect(followUps).toContain('status: "sent", sentAt: now');
    expect(fbFollowUps).toContain('status: "sent", sentAt: now');
  });

  it("weekly report counts only follow-ups sent this week", () => {
    expect(smartRecs).toContain("f.sentAt && f.sentAt >= weekStart");
  });
});

describe("BASIC PLAN PACING — exactly 3 messages a day (owner's cost rule)", () => {
  const window = readFileSync(resolve(__dirname, "../convex/digestWindow.ts"), "utf8");
  const leads = readFileSync(resolve(__dirname, "../convex/leads.ts"), "utf8");

  it("basic day anchors are 06:00 and 12:00 Nairobi (03/09 UTC); the 21:00 closing is shared", () => {
    expect(BASIC_DIGEST_HOURS_UTC).toEqual([3, 9]);
    expect(CLOSING_DIGEST_HOUR_UTC).toBe(18); // 21:00 Nairobi — every paid plan
  });

  it("each basic digest covers the 6 hours since the previous basic message", () => {
    expect(BASIC_LOOKBACK_MINUTES).toBe(360);
    expect(window).toContain("BASIC_LOOKBACK_MINUTES = 360");
  });

  it("the morning basic digest still swallows the whole night (12h lookback)", () => {
    // 06:00 Nairobi basic run → lookback = 12h (evening gap + night).
    const morning = nairobiHourToUtc(18, 6);
    expect(digestLookbackStart(morning, true)).toBe(morning - OVERNIGHT_LOOKBACK_MINUTES * 60 * 1000);
  });

  it("the 12:00 basic digest looks back 6 hours; the 21:00 closing looks back 9 (12:00–21:00)", () => {
    const noon = nairobiHourToUtc(17, 12);
    const closing = nairobiHourToUtc(17, 21);
    expect(digestLookbackStart(noon, true)).toBe(noon - 360 * 60 * 1000);
    expect(digestLookbackStart(closing, true)).toBe(closing - 9 * 60 * 60 * 1000);
    // Continuity: 06:00 anchor + 6h = 12:00, and the closing reaches back to 12:00.
    expect(BASIC_DIGEST_HOURS_UTC[1] - BASIC_DIGEST_HOURS_UTC[0]).toBe(6);
  });

  it("the premium closing digest keeps the standard 3h window (18:00–21:00)", () => {
    const closing = nairobiHourToUtc(17, 21);
    expect(digestLookbackStart(closing, false)).toBe(closing - DIGEST_SLOT_MINUTES * 60 * 1000);
  });

  it("isBasicDigestHour fires only on the two basic day anchors", () => {
    expect(isBasicDigestHour(nairobiHourToUtc(17, 6))).toBe(true);
    expect(isBasicDigestHour(nairobiHourToUtc(17, 12))).toBe(true);
    // 09:00, 15:00 and every other hour are premium-only day windows.
    expect(isBasicDigestHour(nairobiHourToUtc(17, 9))).toBe(false);
    expect(isBasicDigestHour(nairobiHourToUtc(17, 15))).toBe(false);
    expect(isBasicDigestHour(nairobiHourToUtc(17, 3))).toBe(false);
  });

  it("isDigestHourForPlan: basic gets 3 sends, premium gets 5 — the 21:00 closing for both", () => {
    // Basic: 06:00, 12:00 + the 21:00 closing. Nothing else.
    expect(isDigestHourForPlan(nairobiHourToUtc(17, 6), true)).toBe(true);
    expect(isDigestHourForPlan(nairobiHourToUtc(17, 12), true)).toBe(true);
    expect(isDigestHourForPlan(nairobiHourToUtc(17, 21), true)).toBe(true);
    expect(isDigestHourForPlan(nairobiHourToUtc(17, 9), true)).toBe(false);
    expect(isDigestHourForPlan(nairobiHourToUtc(17, 15), true)).toBe(false);
    expect(isDigestHourForPlan(nairobiHourToUtc(17, 18), true)).toBe(false);
    // Premium: every 3h window + the closing.
    for (const hour of [6, 9, 12, 15, 18, 21]) {
      expect(isDigestHourForPlan(nairobiHourToUtc(17, hour), false)).toBe(true);
    }
    expect(isDigestHourForPlan(nairobiHourToUtc(17, 8), false)).toBe(false);
  });

  it("the digest engine gates on the plan-aware schedule and admits the closing run", () => {
    expect(leads).toContain("isDigestHourForPlan(now, basicPacing)");
    expect(leads).toContain("hourUtc !== CLOSING_DIGEST_HOUR_UTC");
    expect(leads).toContain('plan === "basic" && !isTrialActive');
    // Basic lookback feeds the same one-message digest builder.
    expect(leads).toContain("digestLookbackStart(now, basicPacing)");
  });

  it("the 21:00 run builds the CLOSING digest (goodnight + motto) — the old separate goodnight is gone", () => {
    expect(leads).toContain("isClosingDigest");
    expect(leads).toContain("buildClosingDigest(digestArgs)");
    expect(leads).not.toContain("buildGoodnightMessage");
  });

  it("LEAD RADAR — a lead already given is never given again unless a NEW product appears", () => {
    // Radar memory lives on the lead.
    const schema = readFileSync(resolve(__dirname, "../convex/schema.ts"), "utf8");
    expect(schema).toContain("notifiedProducts: v.optional(v.array(v.string()))");
    // The filter ships only leads with unreported products.
    expect(leads).toContain("notifiedProducts ?? []");
    expect(leads).toContain("l.interestedProducts.some((p) => !notified.includes(p))");
    // Fresh (unreported) products are highlighted in the digest row.
    expect(leads).toContain("✨ NEW:");
    // After a send, every shipped product is recorded as notified.
    expect(leads).toContain("new Set([...(lead.notifiedProducts ?? []), ...lead.interestedProducts])");
  });

  it("premium keeps the full 3-hour cadence — basic changes never touch premium pacing", () => {
    // The non-basic lookback path is unchanged (slot = 180 min).
    const noon = nairobiHourToUtc(17, 12);
    expect(digestLookbackStart(noon, false)).toBe(noon - DIGEST_SLOT_MINUTES * 60 * 1000);
    // The gate only diverts `basic` plans — trials and Inner Circle stay on premium cadence.
    // Comp accounts (members + the owner's own) are exempt from basic pacing
    // through the same shared predicate the scheduler uses.
    expect(leads).toContain("!premiumGrant(distributor)");
    expect(leads).not.toContain('plan === "premium" &&');
  });
});
