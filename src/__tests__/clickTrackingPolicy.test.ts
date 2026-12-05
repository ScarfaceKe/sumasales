import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  isAutomatedVisitor,
  isWithinLinkSettleWindow,
  LINK_SETTLE_MS,
} from "../lib/visitorPolicy";

/**
 * "53 WHATSAPP CLICKS, ZERO WHATSAPP CHATS."
 *
 * Every published post's counter climbed to ~3 within minutes of going live,
 * on every account. Those hits were link unfurls — Meta, Google, preview
 * services — each fetching the tracked URL to build a preview and running the
 * redirect page's mutation. The distributor's number was measuring crawlers.
 *
 * The repair has two halves: this policy (who may count) and the settle window
 * (when a hit is an unfurl). The real in-app browsers customers use —
 * Instagram and WhatsApp webviews — must still count.
 */

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
const clickRedirect = read("pages/ClickRedirect.tsx");
const postMetrics = read("convex/postMetrics.ts");
const posts = read("convex/posts.ts");
const planner = read("convex/postPlanner.ts");
const overview = read("components/dashboard/OverviewTab.tsx");
const digest = read("convex/digestActivity.ts");
const trialReport = read("convex/trialReport.ts");
const weeklyReport = read("convex/smartRecommendations.ts");

const IPHONE_INSTAGRAM =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 302.0.0.25.117 (iPhone14,5; iOS 17_0; en_US; en; scale=3.00; 1170x2532; 621005358)";
const ANDROID_WHATSAPP =
  "Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36 WhatsApp/2.23.20.0";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 13; SM-A536B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Mobile Safari/537.36";

describe("automated visitors never move the counter", () => {
  const bots = [
    "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
    "meta-externalagent/1.1",
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
    "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
    "TelegramBot (like TwitterBot)",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0.0.0 Safari/537.36",
    "curl/8.4.0",
    "python-requests/2.31.0",
    "Zernio/1.0",
  ];

  for (const ua of bots) {
    it(`filters ${ua.slice(0, 40)}`, () => {
      expect(isAutomatedVisitor(ua)).toBe(true);
    });
  }

  it("filters an empty user agent and a webdriver-controlled browser", () => {
    expect(isAutomatedVisitor("")).toBe(true);
    expect(isAutomatedVisitor(undefined)).toBe(true);
    expect(isAutomatedVisitor(ANDROID_CHROME, { webdriver: true })).toBe(true);
  });
});

describe("real customers still count", () => {
  const people = [
    ANDROID_CHROME,
    IPHONE_INSTAGRAM,
    ANDROID_WHATSAPP,
    "Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.120 Mobile Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1",
    // Facebook in-app browser — a real customer reading the post.
    "Mozilla/5.0 (Linux; Android 12; SM-G991B Build/SP1A.210812.016; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/119.0.0.0 Mobile Safari/537.36 [FBAN/EMA;FBAV/400.0.0.1.100;FBBV/1;FBDM/{density=2.625,width=1080,height=2200};FBLC/en_US;FBRV/0]",
  ];

  for (const ua of people) {
    it(`counts ${ua.slice(0, 45)}`, () => {
      expect(isAutomatedVisitor(ua)).toBe(false);
    });
  }
});

describe("the unfurl burst right after publishing is ignored", () => {
  const now = Date.UTC(2026, 9, 23, 9, 0, 0);

  it("a hit seconds after publishing is inside the settle window", () => {
    expect(isWithinLinkSettleWindow(now - 5_000, now)).toBe(true);
    expect(isWithinLinkSettleWindow(now - LINK_SETTLE_MS + 1, now)).toBe(true);
  });

  it("a hit after the window is a real click", () => {
    expect(isWithinLinkSettleWindow(now - LINK_SETTLE_MS, now)).toBe(false);
    expect(isWithinLinkSettleWindow(now - 60 * 60 * 1000, now)).toBe(false);
  });

  it("an unpublishable or future timestamp is never treated as an unfurl", () => {
    expect(isWithinLinkSettleWindow(undefined, now)).toBe(false);
    expect(isWithinLinkSettleWindow(0, now)).toBe(false);
    expect(isWithinLinkSettleWindow(now + 60_000, now)).toBe(false);
  });
});

describe("the wiring — page verdict in, honest counter out", () => {
  it("the redirect page decides with the policy and forwards the verdict", () => {
    expect(clickRedirect).toContain("isAutomatedVisitor(navigator.userAgent");
    expect(clickRedirect).toContain("webdriver: navigator.webdriver === true");
    expect(clickRedirect).toContain("count: !automated");
  });

  it("the mutation refuses to count anything that is not explicitly confirmed", () => {
    expect(postMetrics).toContain("count: v.optional(v.boolean())");
    expect(postMetrics).toContain("args.count === true");
    expect(postMetrics).toContain("isWithinLinkSettleWindow(post.publishedAt, Date.now())");
    // …but it still resolves the destination so the visitor is forwarded.
    expect(postMetrics).toContain("counted,");
  });

  it("resolving the page writes nothing; only the Open WhatsApp tap counts", () => {
    // The mount effect resolves the chat with count:false, so a preview fetch,
    // a refresh or a crawler running the SPA cannot move the counter.
    expect(clickRedirect).toContain("count: false");
    expect(clickRedirect).toContain("const openChat = async");
    expect(clickRedirect).toContain("onClick={() => void openChat(chat.url)}");
    // No automatic navigation on mount: the button is the deliberate act.
    expect(clickRedirect).not.toContain("window.location.replace");
  });

  it("keeps the WhatsApp Web fallback on web.whatsapp.com", () => {
    // The mutation always returns the app URL. Passing it to the web button
    // would silently undo the fallback for desktop/blocked-webview visitors.
    expect(clickRedirect).toContain("const wantsWeb =");
    expect(clickRedirect).toContain("if (res.webUrl) target = res.webUrl;");
  });

  it("a rapid double-tap cannot count twice", () => {
    // React state is not synchronous. The ref makes the hand-off single-flight
    // before the first awaited mutation resolves.
    expect(clickRedirect).toContain("const opening = useRef(false)");
    expect(clickRedirect).toContain("if (opening.current) return;");
  });

  it("the distributor's own logged-in test open never counts", () => {
    expect(postMetrics).toContain("const isSelfClick");
    expect(postMetrics).toContain("viewerId === post.userId");
  });

  it("every WhatsApp report repeats the taps-are-not-customers rule", () => {
    // The digest, the trial scorecard and the Monday report all print the
    // same counter. None of them may imply that a link tap is a customer.
    expect(digest).toContain("WHATSAPP_TAP_NOTE");
    expect(trialReport).toContain("WHATSAPP_TAP_NOTE");
    expect(weeklyReport).toContain("WHATSAPP_TAP_NOTE");
  });

  it("the inflated history was reset, not left lying on the dashboard", () => {
    expect(postMetrics).toContain("export const resetInflatedWhatsAppClicks");
  });

  it("the Scheduled card says what it counts instead of leaving a bare label", () => {
    // A premium user had to ask what "Scheduled" meant, and the owner could not
    // answer — the card now defines itself in place, and on hover.
    expect(overview).toContain("Queued to auto-post for you");
    expect(overview).toContain(
      "They publish automatically — no action needed.",
    );
  });

  it("the dashboard shows paid plans the taps their posts really earn", () => {
    // Paid posts carry a tracked link, so the count is real and tied to the
    // post it came from; the card names exactly that and says who is excluded.
    expect(overview).toContain('label: "WhatsApp Taps"');
    expect(overview).toContain("Taps on your post links — not chats");
    expect(overview).toContain("A customer counts when they send you a message");
    // Free plans keep the direct-link explanation instead of a dead zero.
    expect(overview).toContain("Every post carries your real WhatsApp link");
  });
});

describe("doomed queued posts can be cleared", () => {
  it("purges scheduled rows for platforms with no active connection", () => {
    expect(posts).toContain("export const purgeDisconnectedScheduledPosts");
    expect(posts).toContain('withIndex("by_status_scheduled"');
    expect(posts).toContain("connectedPlatforms(ctx, post.userId)");
    expect(posts).toContain("ctx.db.delete(post._id)");
    // Dry-runnable: the owner can see the damage before it happens.
    expect(posts).toContain("const dryRun = args.dryRun === true;");
    // The connection truth is the planner's own, not a second copy.
    expect(planner).toContain("export async function connectedPlatforms");
  });
});
