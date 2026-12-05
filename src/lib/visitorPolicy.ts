/**
 * VISITOR POLICY — who is allowed to move a "WhatsApp click" counter.
 *
 * THE BUG THIS FIXES: every published post's counter climbed to 3+ within
 * minutes of going live, on every account, with no WhatsApp conversations
 * behind it. Those hits are link unfurlers — Facebook/Instagram/Meta, Google,
 * Slack, Telegram and the publishing pipeline itself fetch a URL found in a
 * caption to build a preview, and each fetch ran the SPA's redirect page and
 * bumped the post. The distributor saw "53 WhatsApp clicks" and not one
 * customer in their inbox.
 *
 * Two rules, both pure and unit-testable:
 *   1. An automated visitor never counts (browser crawlers, unfurl services,
 *      scripts). Real in-app browsers DO count — an Instagram or WhatsApp
 *      webview is where genuine customers tap.
 *   2. A hit in the first few minutes after publishing never counts. Feed
 *      distribution is not instant, but unfurlers fetch immediately, so the
 *      settle window removes the burst without touching a real tap later.
 *
 * Deliberately NOT filtered: "Instagram" and "WhatsApp" user agents. Those
 * are the in-app BROWSERS real customers use to open the link — filtering
 * them would erase every genuine click instead of the fake ones.
 *
 * HOUSE RULE, used by every report that prints this counter: a tap is a
 * deliberate link open, not a WhatsApp message. The redirect records it only
 * after the visitor presses "Open WhatsApp" — merely loading the page, a
 * refresh, a preview fetch or an old cached bundle writes nothing. A customer
 * counts only when they send a message.
 */

/** The one sentence every WhatsApp report reuses, so no report ever implies
 *  that a link tap is a customer. */
export const WHATSAPP_TAP_NOTE =
  "a tap opens your chat; a customer counts when they send you a message";

/** Unambiguous crawler / unfurl / automation tokens (lower-case). */
const AUTOMATED_UA_TOKENS = [
  // Meta link unfurlers
  "facebookexternalhit",
  "facebookcatalog",
  "facebot",
  "meta-externalagent",
  // Other unfurl / preview services
  "telegrambot",
  "twitterbot",
  "linkedinbot",
  "slackbot",
  "discordbot",
  "pinterestbot",
  "redditbot",
  "embedly",
  "quora link preview",
  "skypeuripreview",
  "iframely",
  "zernio",
  // Search engine crawlers (Googlebot renders JavaScript)
  "googlebot",
  "google-inspectiontool",
  "googleother",
  "adsbot-google",
  "mediapartners-google",
  "bingbot",
  "bingpreview",
  "yandexbot",
  "baiduspider",
  "duckduckbot",
  "applebot",
  "ia_archiver",
  // Headless browsers, audits and scripts
  "headlesschrome",
  "phantomjs",
  "selenium",
  "puppeteer",
  "playwright",
  "lighthouse",
  "pagespeed",
  "curl/",
  "wget/",
  "python-requests",
  "python-urllib",
  "aiohttp",
  "go-http-client",
  "okhttp",
  "java/",
  "axios/",
  "node-fetch",
  "undici",
  "postmanruntime",
];

/** Whole-word automation words — never a substring ("CUBOT" is a phone). */
const AUTOMATED_UA_WORDS = /\b(bot|crawler|spider|scraper)\b/i;

/**
 * How long after publishing a hit is treated as an unfurler. Unfurls arrive
 * within seconds (the measured burst ends inside 2.5 minutes); real customers
 * cannot see a brand-new post that fast.
 */
export const LINK_SETTLE_MS = 3 * 60 * 1000;

export function isAutomatedVisitor(
  userAgent: string | null | undefined,
  opts?: { webdriver?: boolean },
): boolean {
  // A real browser always sends a user agent; a script that omits one does not
  // get to be counted as a customer.
  if (opts?.webdriver === true) return true;
  const ua = (userAgent ?? "").trim();
  if (!ua) return true;
  const lower = ua.toLowerCase();
  if (AUTOMATED_UA_TOKENS.some((token) => lower.includes(token))) return true;
  return AUTOMATED_UA_WORDS.test(ua);
}

/**
 * True while a link is still inside the unfurl burst after publishing. The
 * caller records nothing, but still redirects the visitor — a preview fetch
 * must not break the post, and it must not count either.
 */
export function isWithinLinkSettleWindow(
  publishedAt: number | undefined | null,
  now: number = Date.now(),
): boolean {
  if (typeof publishedAt !== "number" || publishedAt <= 0) return false;
  const elapsed = now - publishedAt;
  return elapsed >= 0 && elapsed < LINK_SETTLE_MS;
}
