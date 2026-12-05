import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  nairobiDayEnd,
  nairobiDayStart,
  renderActivitySection,
  scopeStart,
  summarizeActivity,
  type ActivityPost,
} from "../convex/digestActivity";

/**
 * COMPULSORY MORNING + GOODNIGHT (owner's rule):
 *
 *   "The 3-hour message must happen in real time, and the good morning and
 *    the goodnight are compulsory even if the distributor didn't sell. The
 *    morning carries everything that happened all night; the goodnight says
 *    how many posts went out and how the analytics went."
 *
 * The digest used to return early on an empty window, so a quiet night meant
 * NO message — no report, no good morning, no goodnight. These tests pin the
 * fix: the walk always sends, and every message carries the post/analytics
 * report.
 */

const read = (p: string) => readFileSync(resolve(__dirname, "../..", p), "utf8");
const leads = read("src/convex/leads.ts");
const crons = read("src/convex/crons.ts");
const commentConversation = read("src/convex/commentConversation.ts");
const dispatch = read("src/convex/digestDispatch.ts");

const HOUR = 60 * 60 * 1000;

/** Nairobi 2026-10-20 06:10 as a UTC ms timestamp. */
const MORNING = Date.UTC(2026, 9, 20, 3, 10);
/** Nairobi 2026-10-20 21:10. */
const NIGHT = Date.UTC(2026, 9, 20, 18, 10);

function post(over: Partial<ActivityPost>): ActivityPost {
  return {
    platform: "facebook",
    status: "published",
    _creationTime: MORNING - 5 * HOUR,
    ...over,
  };
}

describe("the report compiles the real numbers", () => {
  it("counts only what went live inside the window, per platform", () => {
    const a = summarizeActivity(
      [
        post({ platform: "facebook", publishedAt: MORNING - 6 * HOUR, views: 120, engagement: 9, metricsUpdatedAt: MORNING - HOUR, whatsappClicks: 3 }),
        post({ platform: "instagram", publishedAt: MORNING - 2 * HOUR, views: 80, engagement: 4, metricsUpdatedAt: MORNING - HOUR }),
        post({ platform: "tiktok", publishedAt: MORNING - 30 * 60 * 1000 }),
        // Yesterday's post — outside the overnight window, never counted.
        post({ platform: "facebook", publishedAt: MORNING - 30 * HOUR, views: 9999 }),
      ],
      { since: MORNING - 12 * HOUR, now: MORNING },
    );
    expect(a.posted).toBe(3);
    expect(a.byPlatform).toEqual({ facebook: 1, instagram: 1, tiktok: 1 });
    // Only the measured rows contribute — no invented numbers.
    expect(a.views).toBe(200);
    expect(a.engagement).toBe(13);
    expect(a.whatsappClicks).toBe(3);
    expect(a.measured).toBe(2);
  });

  it("counts failures and what is still queued for the rest of today", () => {
    const a = summarizeActivity(
      [
        post({ status: "failed", scheduledAt: MORNING - HOUR }),
        post({ status: "scheduled", scheduledAt: MORNING + 2 * HOUR }),
        post({ status: "scheduled", scheduledAt: MORNING + 10 * HOUR }),
        // Tomorrow morning is a different day — not "still scheduled today".
        post({ status: "scheduled", scheduledAt: MORNING + 26 * HOUR }),
      ],
      { since: MORNING - 12 * HOUR, now: MORNING },
    );
    expect(a.failed).toBe(1);
    expect(a.scheduledToday).toBe(2);
  });

  it("the day scope starts at Nairobi midnight, the night scope at the window start", () => {
    // 21:10 Nairobi is 18:10 UTC; midnight EAT that day is 21:00 UTC the day before.
    expect(nairobiDayStart(NIGHT)).toBe(Date.UTC(2026, 9, 19, 21, 0));
    expect(nairobiDayEnd(NIGHT)).toBe(Date.UTC(2026, 9, 20, 21, 0));
    expect(scopeStart("day", NIGHT, NIGHT - 3 * HOUR)).toBe(nairobiDayStart(NIGHT));
    expect(scopeStart("night", MORNING, MORNING - 12 * HOUR)).toBe(MORNING - 12 * HOUR);
    expect(scopeStart("window", MORNING, MORNING - 3 * HOUR)).toBe(MORNING - 3 * HOUR);
  });
});

describe("the section always says something true", () => {
  it("a good morning with zero posts still reports — no sale, no silence", () => {
    const text = renderActivitySection(
      { ...summarizeActivity([], { since: MORNING - 12 * HOUR, now: MORNING }) },
      "night",
    );
    expect(text).toContain("YOUR POSTS & ANALYTICS — all night");
    expect(text).toContain("No posts went live overnight");
  });

  it("a goodnight with zero posts still reports the day", () => {
    const text = renderActivitySection(summarizeActivity([], { since: NIGHT, now: NIGHT }), "day");
    expect(text).toContain("YOUR POSTS & ANALYTICS — today");
    expect(text).toContain("No posts went live today");
  });

  it("posts + analytics read plainly, with thousands separated", () => {
    const text = renderActivitySection(
      {
        posted: 14,
        failed: 0,
        scheduledToday: 6,
        byPlatform: { facebook: 6, instagram: 5, tiktok: 3 },
        views: 12400,
        engagement: 860,
        whatsappClicks: 41,
        measured: 14,
        reach: 9100,
        likes: 742,
        comments: 118,
        shares: 26,
        saves: 9,
      },
      "day",
    );
    expect(text).toContain("14 posts went live: Facebook 6 · Instagram 5 · TikTok 3");
    expect(text).toContain("Views: 12,400 · 🎯 Reach: 9,100");
    expect(text).toContain("❤️ Likes: 742 · 💬 Comments: 118 · 🔁 Shares: 26 · 🔖 Saves: 9");
    expect(text).toContain("WhatsApp link taps: 41");
    expect(text).toContain(
      "a tap opens your chat; a customer counts when they send you a message",
    );
    expect(text).toContain("6 more posts still scheduled for today");
    // Nothing failed → no scary line.
    expect(text).not.toContain("could not publish");
  });

  it("an unmeasured post never shows a fake zero — it says the platform has not reported", () => {
    const text = renderActivitySection(
      {
        posted: 2,
        failed: 0,
        scheduledToday: 0,
        byPlatform: { facebook: 2, instagram: 0, tiktok: 0 },
        views: 0,
        engagement: 0,
        whatsappClicks: 0,
        measured: 0,
        reach: 0,
        likes: 0,
        comments: 0,
        shares: 0,
        saves: 0,
      },
      "night",
    );
    expect(text).toContain("haven't reported numbers");
    expect(text).not.toContain("Views: 0");
    // Singular/plural stays human.
    expect(text).toContain("2 posts went live");
  });

  it("WhatsApp clicks are reported while platform numbers are still pending", () => {
    const text = renderActivitySection(
      {
        posted: 1,
        failed: 0,
        scheduledToday: 0,
        byPlatform: { facebook: 0, instagram: 1, tiktok: 0 },
        views: 0,
        engagement: 0,
        whatsappClicks: 4,
        measured: 0,
        reach: 0,
        likes: 0,
        comments: 0,
        shares: 0,
        saves: 0,
      },
      "day",
    );
    expect(text).toContain("WhatsApp link taps: 4");
    expect(text).toContain(
      "a tap opens your chat; a customer counts when they send you a message",
    );
  });

  it("a failed publish is surfaced, never hidden", () => {
    const text = renderActivitySection(
      {
        posted: 1,
        failed: 2,
        scheduledToday: 1,
        byPlatform: { facebook: 1, instagram: 0, tiktok: 0 },
        views: 10,
        engagement: 1,
        whatsappClicks: 0,
        measured: 1,
        reach: 8,
        likes: 1,
        comments: 0,
        shares: 0,
        saves: 0,
      },
      "window",
    );
    expect(text).toContain("2 posts could not publish");
    expect(text).toContain("last 3 hours");
  });
});

describe("the walk sends every window — morning and goodnight included", () => {
  it("no window is skipped for an empty lead list", () => {
    // The old bug: `if (leads.length === 0 && ...) return;` killed the
    // message — and with it the good morning and the goodnight.
    expect(leads).not.toContain("if (leads.length === 0 && threads.length === 0");
    expect(leads).toContain("COMPULSORY even when the");
  });

  it("every distributor's message is built with their OWN post numbers", () => {
    expect(leads).toContain("summarizeActivity(userPosts");
    // Per-user index read — no cross-owner analytics leak.
    expect(leads).toContain('.query("posts")\n        .withIndex("by_user", (q) => q.eq("userId", distributor._id))');
    expect(leads).toContain("activity,\n        activityScope,");
  });

  it("the morning scope is the night, the closing scope is the whole day", () => {
    expect(leads).toContain('hourUtc === DIGEST_WINDOW_START_UTC ? "night" : isClosingDigest ? "day" : "window"');
    // The digest still rides the single delivery-confirmed send (no second
    // message, no direct router call).
    expect((leads.match(/internal\.miniAi\.sendForAgent/g) ?? []).length).toBe(1);
  });

  it("the 3-hour cron is registered and fires on time, every 3 hours", () => {
    expect(crons).toContain('"lead-batch-notifications"');
    expect(crons).toContain('"10 */3 * * *"');
    expect(crons).toContain("internal.leads.cronSendLeadBatches");
  });

  it("a failed send retries on a short, bounded schedule — a window is never lost", () => {
    // A good morning comes once a day: a bridge blink at 06:10 must not eat
    // it. The retry rides the same delivery-confirmed action, so nothing is
    // committed until a send really succeeds ...
    expect(dispatch).toContain("internal.digestDispatch.deliverConfirmed");
    expect(dispatch).toContain("RETRY_DELAY_MS");
    expect(dispatch).toContain("const MAX_ATTEMPTS = 3;");
    // ... and it stops inside the horizon, so a long outage cannot land the
    // morning report in the middle of the night.
    expect(dispatch).toContain("RETRY_HORIZON_MS");
    expect(dispatch).toContain("attempt < MAX_ATTEMPTS && withinHorizon");
    const retryAt = dispatch.indexOf("internal.digestDispatch.deliverConfirmed,");
    const commitAt = dispatch.indexOf("internal.leads.commitDigestShip");
    expect(retryAt).toBeGreaterThan(-1);
    expect(commitAt).toBeGreaterThan(retryAt);
  });

  it("the renderer prints the section on every digest, closing included", () => {
    expect(commentConversation).toContain("renderActivitySection(args.activity");
    // The goodnight reports the whole day, not just the last 3 hours.
    expect(commentConversation).toContain('activityScope: "day"');
    // Posts + analytics sit above the lead sections ...
    const activityAt = commentConversation.indexOf("renderActivitySection(args.activity");
    const readyAt = commentConversation.indexOf("*🔥 READY TO BUY");
    expect(activityAt).toBeGreaterThan(-1);
    expect(activityAt).toBeLessThan(readyAt);
    // ... but a ready-to-close handoff keeps the very top slot (P1-12).
    const handoffAt = commentConversation.indexOf("READY TO CLOSE — HUMAN HANDOFF");
    expect(handoffAt).toBeLessThan(activityAt);
  });

  it("the quiet-window line speaks the scope and does not claim to read WhatsApp", () => {
    expect(commentConversation).toContain("No new buying conversations recorded overnight");
    expect(commentConversation).toContain("No new buying conversations recorded today");
    expect(commentConversation).not.toContain("No new customers overnight");
  });

  it("the goodnight still ends the day: posts report, then goodnight, then the motto", () => {
    const closing = commentConversation.slice(
      commentConversation.indexOf("export function buildClosingDigest"),
    );
    const bodyAt = closing.indexOf("renderDigestSections");
    const goodnightAt = closing.indexOf("Goodnight");
    const footerAt = closing.indexOf("brandFooter()");
    expect(bodyAt).toBeGreaterThan(-1);
    expect(goodnightAt).toBeGreaterThan(bodyAt);
    expect(footerAt).toBeGreaterThan(goodnightAt);
  });
});
