/**
 * WHATSAPP DIGEST — POSTS & ANALYTICS SECTION (owner's rule).
 *
 * "A good morning and a goodnight message is compulsory, even if the
 *  distributor didn't sell. The morning one carries everything that happened
 *  all night; the goodnight says how many posts went out and how the
 *  analytics went."
 *
 * That used to be impossible: the digest cron returned early when a window
 * had no leads, so a quiet night produced NO message at all — no post report,
 * no analytics, no good morning, no goodnight. Every window now greets the
 * distributor with this section, whether or not a single customer showed up.
 *
 * The numbers are MEASURED, never invented (the platform sync stamps
 * metricsUpdatedAt on each post):
 *   - views / engagement / WhatsApp clicks come from the post rows;
 *   - a post with no stamp is "not measured yet", never a fake zero.
 *
 * Pure module: no ctx, no DB. leads.ts reads the rows and hands them over.
 */

import { WHATSAPP_TAP_NOTE } from "../lib/visitorPolicy";

/** Nairobi is UTC+3 year-round — the same clock the whole product uses. */
export const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;

/**
 * Which slice of the day a report covers.
 *   night  — the 06:00 good morning: everything since last night (12h).
 *   day    — the 21:00 goodnight: today from midnight Nairobi.
 *   window — every other 3-hour message: the last 3 hours.
 */
export type ActivityScope = "night" | "day" | "window";

/** Start of TODAY in Nairobi (00:00 EAT) as an absolute UTC ms timestamp. */
export function nairobiDayStart(now: number = Date.now()): number {
  const local = new Date(now + NAIROBI_OFFSET_MS);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - NAIROBI_OFFSET_MS;
}

/** Start of TOMORROW in Nairobi (00:00 EAT next day) — the end of today. */
export function nairobiDayEnd(now: number = Date.now()): number {
  const local = new Date(now + NAIROBI_OFFSET_MS);
  return (
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) - NAIROBI_OFFSET_MS
  );
}

/** The window a report covers, in terms the distributor reads. */
export function scopeStart(scope: ActivityScope, now: number, slotStart: number): number {
  return scope === "day" ? nairobiDayStart(now) : slotStart;
}

export type DigestActivity = {
  /** Posts that actually went live inside the report window. */
  posted: number;
  /** Posts whose publish attempt FAILED inside the window (honest, never hidden). */
  failed: number;
  /**
   * WHY the failures happened, in the platform's own words (bounded). The
   * message used to say only "the reason is on your dashboard" — a trip the
   * distributor had to make to learn something we already knew. The first few
   * reasons now travel IN the message; the full list stays on the dashboard.
   */
  failedDetails?: { platform: string; reason: string }[];
  /** Posts still queued for the rest of today. */
  scheduledToday: number;
  byPlatform: { facebook: number; instagram: number; tiktok: number };
  views: number;
  engagement: number;
  whatsappClicks: number;
  /** How many of the posted rows carry REAL measured numbers. */
  measured: number;
  /** The measured breakdown behind views/engagement (Zernio snapshots). */
  reach: number;
  likes: number;
  comments: number;
  shares: number;
  saves: number;
};

/** The minimum a post row must expose — keeps this module pure and testable. */
export type ActivityPost = {
  platform: string;
  status: string;
  scheduledAt?: number;
  publishedAt?: number;
  metricsUpdatedAt?: number;
  views?: number;
  engagement?: number;
  whatsappClicks?: number;
  /** The recorded failure reason (posts.publishError). */
  publishError?: string;
  /** The platform snapshot written by zernioAnalytics.ts (real numbers). */
  platformMetrics?: {
    impressions?: number;
    reach?: number;
    likes?: number;
    comments?: number;
    shares?: number;
    saves?: number;
    clicks?: number;
    views?: number;
  };
  _creationTime: number;
};

export function emptyActivity(): DigestActivity {
  return {
    posted: 0,
    failed: 0,
    failedDetails: [],
    scheduledToday: 0,
    byPlatform: { facebook: 0, instagram: 0, tiktok: 0 },
    views: 0,
    engagement: 0,
    whatsappClicks: 0,
    measured: 0,
    reach: 0,
    likes: 0,
    comments: 0,
    shares: 0,
    saves: 0,
  };
}

/**
 * Roll one distributor's posts into the report numbers.
 * Everything is bounded by the OWNER's own rows (the caller queries by_user),
 * so this can never leak one distributor's analytics into another's message.
 */
export function summarizeActivity(
  posts: readonly ActivityPost[],
  opts: { since: number; now: number },
): DigestActivity {
  const { since, now } = opts;
  const dayEnd = nairobiDayEnd(now);
  const out = emptyActivity();

  for (const p of posts) {
    const when = p.publishedAt ?? p.scheduledAt ?? p._creationTime;
    if (p.status === "published" && when >= since && when <= now) {
      out.posted++;
      if (p.platform === "facebook") out.byPlatform.facebook++;
      else if (p.platform === "instagram") out.byPlatform.instagram++;
      else if (p.platform === "tiktok") out.byPlatform.tiktok++;
      out.views += p.views ?? 0;
      out.engagement += p.engagement ?? 0;
      out.whatsappClicks += p.whatsappClicks ?? 0;
      if (p.metricsUpdatedAt) out.measured++;
      // The measured breakdown (real platform numbers, never estimated).
      const pm = p.platformMetrics;
      if (pm) {
        out.reach += pm.reach ?? 0;
        out.likes += pm.likes ?? 0;
        out.comments += pm.comments ?? 0;
        out.shares += pm.shares ?? 0;
        out.saves += pm.saves ?? 0;
      }
    }
    // A failure is reported in the window it was attempted, not swallowed —
    // the row also carries publishError for the dashboard, and the first few
    // reasons ride this message so the distributor does not have to go
    // hunting for them.
    if (p.status === "failed" && when >= since && when <= now) {
      out.failed++;
      const details = out.failedDetails ?? [];
      if (details.length < MAX_FAILED_DETAILS && p.publishError) {
        details.push({ platform: p.platform, reason: p.publishError });
      }
      out.failedDetails = details;
    }
    // Still queued: the distributor should see the day is not empty.
    if (p.status === "scheduled" && p.scheduledAt && p.scheduledAt >= now && p.scheduledAt < dayEnd) {
      out.scheduledToday++;
    }
  }
  return out;
}

/** At most three reasons inline — a WhatsApp message stays readable. */
const MAX_FAILED_DETAILS = 3;

const PLATFORM_NAMES: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
};

/** One clean line: no newlines, no 2,000-character provider dump. */
function digestReason(reason: string): string {
  const clean = reason.replace(/\s+/g, " ").trim();
  return clean.length > 160 ? `${clean.slice(0, 157)}…` : clean;
}

/** 1234 → "1,234" — readable at a glance on a phone. */
function n(value: number): string {
  return Math.round(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** The header line for each scope. */
export function activityHeading(scope: ActivityScope): string {
  if (scope === "night") return "📣 *YOUR POSTS & ANALYTICS — all night*";
  if (scope === "day") return "📣 *YOUR POSTS & ANALYTICS — today*";
  return "📣 *YOUR POSTS & ANALYTICS — last 3 hours*";
}

/**
 * The compulsory report: how many posts went out, where, and how they are
 * doing. It is printed on EVERY morning and EVERY goodnight message even at
 * zero — the distributor must never wonder whether the machine is alive.
 */
export function renderActivitySection(
  activity: DigestActivity,
  scope: ActivityScope = "window",
): string {
  const a = activity;
  let body = `${activityHeading(scope)}\n`;

  if (a.posted > 0) {
    const where = [
      a.byPlatform.facebook > 0 ? `Facebook ${a.byPlatform.facebook}` : "",
      a.byPlatform.instagram > 0 ? `Instagram ${a.byPlatform.instagram}` : "",
      a.byPlatform.tiktok > 0 ? `TikTok ${a.byPlatform.tiktok}` : "",
    ]
      .filter(Boolean)
      .join(" · ");
    body += `✅ ${a.posted} post${a.posted === 1 ? "" : "s"} went live${where ? `: ${where}` : ""}\n`;
    // WhatsApp clicks are OUR measurement (the tracked redirect counts them
    // the moment someone taps), so they are reported even while the
    // platforms have not sent their numbers yet.
    if (a.measured > 0) {
      // The measured platform snapshot (Zernio): how many people saw it and
      // what they did. Real numbers only — a metric the platform did not
      // report is simply absent from the line.
      const reachBits = [`👀 Views: ${n(a.views)}`];
      if (a.reach > 0) reachBits.push(`🎯 Reach: ${n(a.reach)}`);
      body += `${reachBits.join(" · ")}\n`;
      const social = [
        `❤️ Likes: ${n(a.likes)}`,
        `💬 Comments: ${n(a.comments)}`,
      ];
      if (a.shares > 0) social.push(`🔁 Shares: ${n(a.shares)}`);
      if (a.saves > 0) social.push(`🔖 Saves: ${n(a.saves)}`);
      body += `${social.join(" · ")}\n`;
      if (a.whatsappClicks > 0) {
        // A tap is not a chat. Calling these "customers" set the wrong
        // expectation: the customer still has to press send in WhatsApp, and
        // the seller's own test opens are excluded server-side.
        body += `📲 WhatsApp link taps: ${n(a.whatsappClicks)} — ${WHATSAPP_TAP_NOTE}.\n`;
      }
    } else if (a.whatsappClicks > 0) {
      body += `📲 WhatsApp link taps: ${n(a.whatsappClicks)} — ${WHATSAPP_TAP_NOTE}.\n`;
    } else {
      // Honest: the platform has not reported yet — never a fake zero.
      body += `👀 Analytics: the platforms haven't reported numbers for these posts yet — they land in your next report.\n`;
    }
  } else if (scope === "night") {
    body += `✅ No posts went live overnight — nothing was lost; your timetable starts again this morning.\n`;
  } else if (scope === "day") {
    body += `✅ No posts went live today — nothing was lost; tomorrow's timetable is already set.\n`;
  } else {
    body += `✅ No posts went live in this window — your timetable continues as planned.\n`;
  }

  if (a.scheduledToday > 0) {
    body += `🕘 ${a.scheduledToday} more post${a.scheduledToday === 1 ? "" : "s"} still scheduled for today\n`;
  }
  if (a.failed > 0) {
    body += `⚠️ ${a.failed} post${a.failed === 1 ? "" : "s"} could not publish\n`;
    const details = a.failedDetails ?? [];
    for (const detail of details.slice(0, MAX_FAILED_DETAILS)) {
      const platform = PLATFORM_NAMES[detail.platform] ?? detail.platform;
      const reason = digestReason(detail.reason);
      // Publisher reasons often already start with the platform name
      // ("Instagram: …") — never print it twice.
      body += reason.toLowerCase().startsWith(platform.toLowerCase())
        ? `   • ${reason}\n`
        : `   • ${platform}: ${reason}\n`;
    }
    body +=
      details.length > 0
        ? `The full list is on your dashboard.\n`
        : `The reason is on your dashboard.\n`;
  }
  return body + "\n";
}
