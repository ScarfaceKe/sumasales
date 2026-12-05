/**
 * TRIAL-END REPORT — the one place that turns a finished trial into a real
 * message with REAL numbers and a way to pay.
 *
 * Why this file exists
 * --------------------
 * The trial used to end in two separate places that contradicted each other:
 * the hourly guardian sent a generic "your trial ended, upgrade anytime"
 * note, and the daily report cron sent a second message with a few numbers
 * hours later. New distributors got two messages, the first one promising a
 * report that was not in it, and neither one proved what the AI had actually
 * done that week.
 *
 * A trial is a seven-day sales argument. The moment it ends the distributor
 * should see exactly what those seven days produced on their own pages —
 * posts, views, likes and comments, WhatsApp link taps, real customer
 * conversations — and one obvious button that starts a paid plan now.
 *
 * Everything here is derived from rows we already store (posts, leads). No
 * number is estimated, rounded up, or invented: when the trial produced
 * nothing, the message says so and explains why. That honesty is the product.
 *
 * A TAP IS NOT A CHAT: the WhatsApp counter is a link-open count, so the
 * scorecard labels it as taps and says what would make a customer.
 */

import { WHATSAPP_TAP_NOTE } from "../lib/visitorPolicy";

/** Trial length. Kept in sync with subscriptions.TRIAL_DURATION_MS. */
export const TRIAL_REPORT_DAYS = 7;
export const TRIAL_REPORT_WINDOW_MS = TRIAL_REPORT_DAYS * 24 * 60 * 60 * 1000;

/** Where the pay-now CTA lands. The Chamber takes M-Pesa. */
export const CHAMBER_PATH = "/chamber";

/**
 * How long the in-app trial-end card stays worth showing. The day-7 message
 * belongs to the week after the trial; reviving a months-old "your trial has
 * ended" panel on an abandoned free account is noise, not a CTA.
 */
export const TRIAL_END_VISIBLE_MS = 30 * 24 * 60 * 60 * 1000;

export function chamberUrl(siteUrl?: string | null): string {
  const base = (siteUrl || "https://sumasales.co.ke").replace(/\/+$/, "");
  return `${base}${CHAMBER_PATH}`;
}

/** Pricing shown in the trial-end ask. Passed in so pricing has one source. */
export type TrialPlanPrices = { basic: number; premium: number };

/** The subset of a post row this report reads. */
export type TrialPostRow = {
  platform: string;
  mediaType?: "image" | "video" | null;
  publishedAt?: number | null;
  views?: number | null;
  engagement?: number | null;
  whatsappClicks?: number | null;
  imageUrl?: string | null;
};

/** The subset of a lead row this report reads. */
export type TrialLeadRow = {
  createdAt: number;
  status?: string | null;
  intentLevel?: string | null;
};

export type TrialStats = {
  /** Posts that actually went live inside the trial window. */
  posts: number;
  videos: number;
  photos: number;
  views: number;
  engagement: number;
  whatsappClicks: number;
  /** Real conversations started by those posts (leads table). */
  leads: number;
  hotLeads: number;
  convertedLeads: number;
  /** Human labels, e.g. ["Facebook", "Instagram"]. */
  platforms: string[];
  topPlatform: string | null;
  bestPost: { platform: string; views: number; engagement: number } | null;
};

const PLATFORM_LABELS: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
};

export function platformLabel(platform: string): string {
  return PLATFORM_LABELS[platform] ?? platform;
}

const HOT_INTENTS = new Set(["interested", "ready", "converted"]);
const CONVERTED_STATUSES = new Set(["converted"]);

/**
 * Pure: build the trial's scorecard from the rows inside [start, end].
 *
 * A post counts only when it was actually PUBLISHED inside the window —
 * scheduled-but-never-sent and failed posts are not wins. A lead counts by
 * when the conversation started, which is the moment the context is created,
 * not when it was last touched.
 */
export function buildTrialStats(
  posts: TrialPostRow[],
  leads: TrialLeadRow[],
  window: { start: number; end: number },
): TrialStats {
  const published = posts.filter(
    (p) =>
      typeof p.publishedAt === "number" &&
      p.publishedAt >= window.start &&
      p.publishedAt <= window.end,
  );

  const trialLeads = leads.filter(
    (l) => l.createdAt >= window.start && l.createdAt <= window.end,
  );

  const views = published.reduce((sum, p) => sum + (p.views ?? 0), 0);
  const engagement = published.reduce((sum, p) => sum + (p.engagement ?? 0), 0);
  const whatsappClicks = published.reduce(
    (sum, p) => sum + (p.whatsappClicks ?? 0),
    0,
  );

  const byViews = new Map<string, number>();
  for (const post of published) {
    byViews.set(post.platform, (byViews.get(post.platform) ?? 0) + (post.views ?? 0));
  }
  const platforms = [...byViews.keys()].map(platformLabel);
  const topRaw = [...byViews.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const bestRaw = [...published].sort(
    (a, b) =>
      (b.views ?? 0) + (b.engagement ?? 0) - ((a.views ?? 0) + (a.engagement ?? 0)),
  )[0];

  return {
    posts: published.length,
    videos: published.filter((p) => p.mediaType === "video").length,
    photos: published.filter((p) => p.mediaType !== "video").length,
    views,
    engagement,
    whatsappClicks,
    leads: trialLeads.length,
    hotLeads: trialLeads.filter(
      (l) =>
        (l.intentLevel && HOT_INTENTS.has(l.intentLevel)) ||
        (l.status && CONVERTED_STATUSES.has(l.status)),
    ).length,
    convertedLeads: trialLeads.filter(
      (l) =>
        (l.status && CONVERTED_STATUSES.has(l.status)) ||
        l.intentLevel === "converted",
    ).length,
    platforms,
    topPlatform: topRaw ? platformLabel(topRaw) : null,
    bestPost: bestRaw
      ? {
          platform: platformLabel(bestRaw.platform),
          views: bestRaw.views ?? 0,
          engagement: bestRaw.engagement ?? 0,
        }
      : null,
  };
}

function n(value: number): string {
  return Math.max(0, Math.round(value)).toLocaleString("en-KE");
}

function shortDate(ms: number): string {
  try {
    return new Date(ms).toLocaleDateString("en-KE", {
      timeZone: "Africa/Nairobi",
      day: "numeric",
      month: "short",
    });
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/**
 * Pure: the trial-end WhatsApp report.
 *
 * Every line is a real number from buildTrialStats. The zero state is written
 * on purpose: a distributor whose trial produced nothing is told the truth
 * (nothing went out, here is why) instead of being shown "0 views" dressed up
 * as a success, and is still given the one action that fixes it.
 */
export function buildTrialEndMessage(input: {
  name?: string | null;
  trialStartedAt: number;
  trialEndedAt: number;
  stats: TrialStats;
  prices: TrialPlanPrices;
  chamberUrl: string;
  /** Appended at the very end (the Growth Meter invitation). */
  extraNote?: string;
}): string {
  const { stats, prices } = input;
  const first = (input.name || "there").trim().split(/\s+/)[0] || "there";
  const period = `${shortDate(input.trialStartedAt)} – ${shortDate(input.trialEndedAt)}`;

  const scorecard: string[] = [
    `📣 Posts published: ${n(stats.posts)}${
      stats.posts > 0
        ? ` (${n(stats.videos)} video${stats.videos === 1 ? "" : "s"}, ${n(
            stats.photos,
          )} photo${stats.photos === 1 ? "" : "s"})`
        : ""
    }`,
  ];
  if (stats.platforms.length > 0) {
    scorecard.push(`🌐 Posted on: ${stats.platforms.join(" + ")}`);
  }
  // ENGAGEMENT IS REPORTED ONLY WHEN IT WAS ACTUALLY MEASURED. These fields
  // are written by the platform-insights sync; until it runs, the stored 0 is
  // "not measured", not "nobody looked". Printing "0 views" as a fact would be
  // a lie dressed as analytics, so the line appears only once there is data.
  if (stats.views > 0) scorecard.push(`👀 Views: ${n(stats.views)}`);
  if (stats.engagement > 0) {
    scorecard.push(`❤️ Likes & comments: ${n(stats.engagement)}`);
  }
  if (stats.whatsappClicks > 0) {
    scorecard.push(
      `💬 WhatsApp link taps: ${n(stats.whatsappClicks)} — ${WHATSAPP_TAP_NOTE}.`,
    );
  }
  // Conversations ARE recorded for every account — a real 0 is meaningful.
  scorecard.push(
    `🧑‍🤝‍🧑 New customer conversations: ${n(stats.leads)}${
      stats.leads > 0 && stats.hotLeads > 0
        ? ` (${n(stats.hotLeads)} already asking questions)`
        : ""
    }`,
  );
  if (stats.bestPost && (stats.bestPost.views > 0 || stats.bestPost.engagement > 0)) {
    scorecard.push(
      `🏆 Best post: ${n(stats.bestPost.views)} views, ${n(
        stats.bestPost.engagement,
      )} likes & comments on ${stats.bestPost.platform}`,
    );
  }

  const verdict =
    stats.posts === 0
      ? `Nothing was published during your trial. That is not a failure of the AI — it had nowhere to post. Choose your products and connect Facebook or Instagram in the dashboard and the next reel goes out at the next 9AM, 1PM or 7PM slot.`
      : stats.leads > 0
        ? `Those ${n(
            stats.leads,
          )} conversations are real people who stopped to ask about your products. They are still in your Leads tab, and every post already out there carries your WhatsApp link — a sale can still come from it today.`
        : `Every post is still live on your page and every one of them carries your WhatsApp link, so the customers they bring are yours whether or not you continue with us.`;

  const whyBasic =
    `📱 Basic — KES ${n(prices.basic)}/month\n` +
    `3 video reels a day at 9AM, 1PM and 7PM, each posted to Facebook AND Instagram, a daily story on each, plus AI replies to every comment and these reports every Monday.`;

  const whyPremium =
    `🎬 Premium — KES ${n(prices.premium)}/month\n` +
    `16 posts a day across Facebook, Instagram AND TikTok — 8 AI videos, 5 photo posts and 3 daily stories — and every LIKE turned into a customer.`;

  return (
    `Hi ${first} — your ${TRIAL_REPORT_DAYS}-day Sumasales AI trial has ended.\n\n` +
    `*WHAT YOUR AI DID FOR YOU* (${period})\n` +
    scorecard.join("\n") +
    `\n\n${verdict}\n\n` +
    `*YOUR ACCOUNT RIGHT NOW*\n` +
    `You are on the Free plan: 1 photo per day on Facebook only. The video reels, the automatic comment replies and the daily customer reports have stopped — you will now get one weekly summary instead.\n\n` +
    `*KEEP IT GOING — PAY NOW*\n` +
    `${whyBasic}\n\n${whyPremium}\n\n` +
    `Pay in the Magic Chamber — M-Pesa, and your plan starts the moment payment is confirmed:\n` +
    `${input.chamberUrl}\n` +
    (input.extraNote ? `\n${input.extraNote}` : "")
  );
}

/**
 * Pure: the compact in-app version of the same report. The dashboard panel
 * shows these numbers next to the pay button so someone who never read the
 * WhatsApp message (or has no WhatsApp number) still sees the evidence.
 */
export function buildTrialEndHeadline(stats: TrialStats): string {
  if (stats.posts === 0) {
    return "Your trial ended with nothing published — the AI had no connected page to post to.";
  }
  const where =
    stats.platforms.length > 0 ? ` on ${stats.platforms.join(" + ")}` : "";
  const reach =
    stats.views > 0 ? `, reaching ${n(stats.views)} views` : "";
  return `In ${TRIAL_REPORT_DAYS} days your AI published ${n(stats.posts)} post${
    stats.posts === 1 ? "" : "s"
  }${where}${reach} and started ${n(stats.leads)} customer conversation${
    stats.leads === 1 ? "" : "s"
  }.`;
}
