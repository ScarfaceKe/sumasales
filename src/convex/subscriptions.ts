import { v } from "convex/values";
import { query, mutation, internalMutation, internalQuery, internalAction, action, type MutationCtx } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAdminPassword } from "./adminAuth";
import { internal as _internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { resolveTier, premiumGrant } from "./miniAi";
import {
  RECOVERY_MAX_ROWS,
  planLabelFor,
  shouldRecoverExpiredPayment,
} from "./paymentRecoveryPolicy";
import {
  TRIAL_END_VISIBLE_MS,
  TRIAL_REPORT_WINDOW_MS,
  buildTrialEndHeadline,
  buildTrialEndMessage,
  buildTrialStats,
  chamberUrl,
} from "./trialReport";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as sms.ts / storeAI.ts / zernioConnect.ts.
const internal = _internal as any;

// Plan pricing
export const PLAN_PRICES = {
  free: 0,
  basic: 999,
  premium: 2999,
} as const;

// Trial duration: 7 days in milliseconds
export const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

// Subscription duration: 30 days in milliseconds
export const SUBSCRIPTION_DURATION_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Shared secret for Megapay payment callbacks (owner-provided). When set at
 * initiatePayment time, a matching secret must accompany the callback before
 * a subscription is activated — otherwise anyone who can guess a
 * subscription id could flip it to "completed" without ever paying.
 * Set via the environment: MEGAPAY_CALLBACK_SECRET
 */
const MEGAPAY_CALLBACK_SECRET = process.env.MEGAPAY_CALLBACK_SECRET ?? "";

// Megapay callback verification + trial fraud scoring live in securityPolicy.ts (pinned by tests).
import {
  sha256Hex,
  verifyPaymentCallbackSecret,
  generatePaymentCallbackSecret,
  isRealIp,
  scoreTrialRisk,
  TRIAL_FARM_THRESHOLDS,
  TRIAL_RISK_WEIGHTS,
} from "./securityPolicy";

/**
 * Get the current user's subscription status and plan.
 * Returns plan details, trial info, and whether they can post.
 */
export const getCurrentPlan = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const user = await ctx.db.get(userId);
    if (!user) return null;

    const now = Date.now();
    const plan = user.subscriptionPlan || "free";

    // Check if trial is active
    const isTrialActive =
      user.trialStartedAt &&
      !user.trialEndedAt &&
      now < user.trialStartedAt + TRIAL_DURATION_MS;

    // Check if subscription is active
    const isSubscriptionActive =
      user.subscriptionExpiresAt && now < user.subscriptionExpiresAt;

    // Calculate trial days remaining
    const trialDaysRemaining = isTrialActive
      ? Math.ceil(
          (user.trialStartedAt! + TRIAL_DURATION_MS - now) / (24 * 60 * 60 * 1000)
        )
      : 0;

    // Calculate subscription days remaining
    const subscriptionDaysRemaining = isSubscriptionActive
      ? Math.ceil(
          (user.subscriptionExpiresAt! - now) / (24 * 60 * 60 * 1000)
        )
      : 0;

    // Determine effective plan (trial users get basic features)
    // INNER CIRCLE (owner's rule): active members get premium features by
    // default — free, forever, no payment record — unless suspended via the
    // admin kill switch. Mirrors the storeAI.getStoreAccess override so the
    // dashboard feature gates and the store/TikTok lock agree.
    // The SAME predicate the scheduler, the publish gate and the Mini AI guard
    // use — Inner Circle members AND the owner's own comped accounts. The
    // dashboard must never show "free" while every backend gate says premium.
    const innerCircleActive = premiumGrant(user);
    // PLAN TRUTH (same ladder resolveTier enforces server-side): a stored
    // "premium" row whose expiry has passed is FREE — the daily expiry cron
    // patches it eventually, but between runs the dashboard must never show
    // "Premium" / allow video posting while every backend gate says free.
    // What the UI claims must always match what the enforcers allow.
    const paidPlanActive = !!user.subscriptionExpiresAt && now < user.subscriptionExpiresAt;
    const effectivePlan = innerCircleActive
      ? "premium"
      : isTrialActive
        ? "basic"
        : paidPlanActive
          ? plan
          : "free";

    // Post limits per day (must match the PLAN_MATRIX scheduler in
    // postPlanner.ts — these numbers are what the dashboard displays and the
    // manual-creation gate enforces; the auto-scheduler is the source of truth)
    const postLimits = {
      free: 1,        // 1 photo/day — Facebook only
      basic: 8,       // 3 reels × FB + IG (6 videos) + 2 stories (FB + IG)
      premium: 16,    // 8 videos + 5 photo posts + 3 stories (FB, IG, TikTok)
    };

    // Video posting allowed (owner's rule): basic posts VIDEOS — 3 reels a day
    // on Facebook and Instagram is what the basic plan IS now. Only free is
    // photo-only. (TikTok stays premium; stories are on basic for FB + IG.)
    const canPostVideos = effectivePlan !== "free";

    return {
      userId,
      plan: effectivePlan,
      // Raw stored plan (what they paid for last) — consumers like the
      // TikTok premium gate pair this with isSubscriptionActive, never with
      // the effective plan, so an EXPIRED premium still reads "premium here"
      // but can never be mistaken for an active one.
      originalPlan: plan,
      isTrialActive,
      isSubscriptionActive,
      trialDaysRemaining,
      subscriptionDaysRemaining,
      trialStartedAt: user.trialStartedAt,
      subscriptionExpiresAt: user.subscriptionExpiresAt,
      dailyPostLimit: postLimits[effectivePlan],
      canPostVideos,
      selectedCharacterId: user.selectedCharacterId,
      whatsappNumber: user.whatsappNumber,
      innerCircleActive,
    };
  },
});

/**
 * ONBOARDING COMPLETE (owner's rule, enforced server-side): the 7-day free
 * trial may only start after the newcomer has BOTH chosen products AND
 * connected at least one social account. Checked on every lane into the
 * trial — a stale tab, a retry, or a direct mutation can never start the
 * clock early. Same union of connection lanes the dashboard shows
 * (Zernio + native OAuth + legacy).
 */
async function onboardingComplete(
  ctx: any,
  userId: Id<"users">,
): Promise<{ products: boolean; social: boolean }> {
  const [selection, native, zernio, legacy] = await Promise.all([
    // ACTIVE selections only: a product the distributor later deactivated
    // (smartNarrow keeps the best 14) must not count as having chosen one.
    ctx.db
      .query("distributorProducts")
      .withIndex("by_user_active", (q: any) =>
        q.eq("userId", userId).eq("isActive", true),
      )
      .first(),
    ctx.db
      .query("connectedAccounts")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .collect(),
    ctx.db
      .query("zernioAccounts")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .collect(),
    ctx.db
      .query("socialAccounts")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .collect(),
  ]);
  return {
    products: !!selection,
    social:
      native.some((a: any) => !!a.isActive) ||
      zernio.some((a: any) => !!a.isActive) ||
      legacy.some((a: any) => !!a.isConnected),
  };
}

/**
 * Start a free trial for a new user.
 * Only works if user has no trial and no active subscription.
 * Checks for abuse by COMBINING weak signals (phone > device > IP) into one
 * risk score with decision bands — never by trusting IP alone. Shared networks
 * (CGNAT, offices, hotels) put many real people behind one IP; "one trial per
 * IP" would ban them. Farming (same device/phone repeatedly) auto-bans; the
 * rest is banding: low → grant, medium → grant + review, high → deny.
 */
export const startTrial = mutation({
  args: {
    ipAddress: v.string(),
    phoneNumber: v.optional(v.string()),
    deviceFingerprint: v.optional(v.string()),
    userAgent: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const outcome = await attemptTrialStart(ctx, userId, args);
    if (!outcome.ok) throw new Error(outcome.message);

    return {
      success: true,
      trialEndsAt: outcome.trialEndsAt,
      message: outcome.message,
      warning: outcome.warning,
    };
  },
});

/**
 * SERVER-SIDE TRIAL START (internal): the SAME core the public mutation runs,
 * called by the onboarding triggers (products chosen / social connected) so
 * the clock starts even when the newcomer closes the tab right after the last
 * step. Refusals are RETURNED, never thrown — a trigger must never fail the
 * save/connection that fired it.
 *
 * Signals: the onboarding request has no client IP or device fingerprint, so
 * `ipAddress` falls back to the "unknown" sentinel the scorer already treats
 * as non-identity. The client hook, when the page is still open, races this
 * and starts the trial first with REAL signals; this is the closed-tab safety
 * net, not the primary path.
 */
export const _autoStartTrial = internalMutation({
  args: {
    userId: v.id("users"),
    ipAddress: v.optional(v.string()),
    deviceFingerprint: v.optional(v.string()),
    userAgent: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ started: boolean; reason?: string }> => {
    const outcome = await attemptTrialStart(ctx, args.userId, {
      ipAddress: args.ipAddress?.trim() ? args.ipAddress : "unknown",
      deviceFingerprint: args.deviceFingerprint,
      userAgent: args.userAgent,
    });
    return outcome.ok
      ? { started: true }
      : { started: false, reason: outcome.reason };
  },
});

type TrialSignals = {
  ipAddress: string;
  phoneNumber?: string;
  deviceFingerprint?: string;
  userAgent?: string;
};

type TrialOutcome =
  | { ok: true; trialEndsAt: number; message: string; warning?: string }
  | { ok: false; reason: string; message: string };

/**
 * TRIAL START CORE — ONE implementation of "start the 7-day trial", used by
 * the public mutation (which turns a refusal into a thrown message) and by the
 * onboarding trigger (which only reports it). Keeping a single body is what
 * stops the two lanes from drifting on eligibility, fraud scoring, the plan
 * re-run and the welcome sweep.
 */
async function attemptTrialStart(
  ctx: MutationCtx,
  userId: Id<"users">,
  args: TrialSignals,
): Promise<TrialOutcome> {
  const user = await ctx.db.get(userId);
  if (!user) {
    return { ok: false, reason: "user-not-found", message: "User not found" };
  }

  // Owner's rule: trials belong to REGISTERED accounts only. A guest
  // (anonymous) identity must never be able to mint a trial — signup is
  // free, so the honest path is to create the account first.
  if (user.isAnonymous) {
    return {
      ok: false,
      reason: "anonymous",
      message:
        "Free trials are for registered accounts. Create your free account to start yours.",
    };
  }

  const now = Date.now();

  // One-time trial only: if user EVER started a trial (even if it ended months ago), no re-trial.
  // This also covers the case: trial → paid → subscription expired → no new trial.
  if (user.trialStartedAt) {
    return {
      ok: false,
      reason: "already-trialed",
      message:
        "You've already used your free trial. Subscribe to continue with full AI-powered features.",
    };
  }

  // Also block if user currently has an active subscription
  const isSubscriptionActive =
    user.subscriptionExpiresAt && now < user.subscriptionExpiresAt;

  if (isSubscriptionActive) {
    return {
      ok: false,
      reason: "subscribed",
      message: "You already have an active subscription",
    };
  }

  // Check if user is banned
  const bannedUser = await ctx.db
    .query("bannedUsers")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();

  if (bannedUser) {
    return {
      ok: false,
      reason: "banned",
      message:
        "Your account has been suspended due to suspicious activity. Contact support.",
    };
  }

  // Check if IP is banned
  const bannedByIP = await ctx.db
    .query("bannedUsers")
    .withIndex("by_ip", (q) => q.eq("ipAddress", args.ipAddress))
    .first();

  if (bannedByIP) {
    return {
      ok: false,
      reason: "banned",
      message:
        "This device has been flagged for suspicious activity. Contact support.",
    };
  }

  // Check if phone is banned
  if (args.phoneNumber) {
    const bannedByPhone = await ctx.db
      .query("bannedUsers")
      .withIndex("by_phone", (q) => q.eq("phoneNumber", args.phoneNumber))
      .first();

    if (bannedByPhone) {
      return {
        ok: false,
        reason: "banned",
        message:
          "This phone number has been flagged for suspicious activity. Contact support.",
      };
    }
  }

  // ─── ONBOARDING GATE (owner's rule) ──────────────────────────────────
    // The trial clock does NOT start for someone who has just joined. It
    // starts after setup is finished: products chosen AND a social account
    // connected. The message names what is still missing and says it happens
    // automatically, so the UI never has to explain the rule itself.
    const onboarding = await onboardingComplete(ctx, userId);
    if (!onboarding.products || !onboarding.social) {
      return {
        ok: false,
        reason: "onboarding-incomplete",
        message: onboarding.products
          ? "Connect a social account (Facebook or Instagram) to start your 7-day free trial — it begins automatically once you do."
          : onboarding.social
            ? "Choose your products to start your 7-day free trial — it begins automatically once you do."
            : "Your 7-day free trial starts once you've chosen your products and connected a social account — it begins automatically after those two steps.",
      };
    }

    // ─── Fraud scoring: combine weak signals instead of trusting one ─────────
    // Identity strength: phone > device > IP. IP alone must NEVER deny a
    // trial — Kenyan mobile networks (CGNAT) put thousands of legitimate
    // people behind one public address. Sentinel IPs ("unknown" when the
    // lookup fails) match nothing and are never treated as identity.
    const ipUsable = isRealIp(args.ipAddress);

    let ipTrialCount = 0;
    let ipRecentCount = 0;
    if (ipUsable) {
      const ipAttempts = await ctx.db
        .query("trialAttempts")
        .withIndex("by_ip", (q) => q.eq("ipAddress", args.ipAddress))
        .collect();
      ipTrialCount = ipAttempts.filter((a) => a.action === "trial_started").length;
      ipRecentCount = ipAttempts.filter(
        (a) =>
          a.action === "trial_started" &&
          now - a.createdAt < TRIAL_RISK_WEIGHTS.ipVelocityWindowMs,
      ).length;
    }

    let phoneTrialCount = 0;
    if (args.phoneNumber) {
      const phoneAttempts = await ctx.db
        .query("trialAttempts")
        .withIndex("by_phone", (q) => q.eq("phoneNumber", args.phoneNumber))
        .collect();

      phoneTrialCount = phoneAttempts.filter(
        (a) => a.action === "trial_started"
      ).length;
    }

    let deviceTrialCount = 0;
    if (args.deviceFingerprint) {
      const deviceAttempts = await ctx.db
        .query("trialAttempts")
        .withIndex("by_fingerprint", (q) =>
          q.eq("deviceFingerprint", args.deviceFingerprint)
        )
        .collect();

      deviceTrialCount = deviceAttempts.filter(
        (a) => a.action === "trial_started"
      ).length;
    }

    const verdict = scoreTrialRisk({
      priorTrialsSamePhone: phoneTrialCount,
      priorTrialsSameDevice: deviceTrialCount,
      priorTrialsSameIp: ipTrialCount,
      priorTrialsSameIpRecent: ipRecentCount,
    });

    // Farming: the SAME device or phone keeps minting trials — the only
    // signal strong enough to auto-ban. The ban follows the abuser (device /
    // phone), never an IP that shared households and offices also use.
    if (verdict.isFarm) {
      const farmIdentifier =
        deviceTrialCount >= TRIAL_FARM_THRESHOLDS.device
          ? `device ${args.deviceFingerprint ?? "unknown"}`
          : `phone ${args.phoneNumber ?? "unknown"}`;

      await ctx.db.insert("adminAlerts", {
        alertType: "trial_abuse",
        severity: "critical",
        title: `🚨 AUTO-BAN: Trial farming detected`,
        message: `User ${user.email} — ${verdict.reasons.join("; ")}. Identifier: ${farmIdentifier}.`,
        userId,
        email: user.email || "",
        ipAddress: args.ipAddress,
        phoneNumber: args.phoneNumber,
        relatedAttempts: [],
        isRead: false,
        isResolved: false,
        createdAt: now,
      });

      await ctx.db.insert("bannedUsers", {
        userId,
        email: user.email || "",
        ipAddress: ipUsable ? args.ipAddress : "",
        phoneNumber: args.phoneNumber,
        deviceFingerprint: args.deviceFingerprint,
        banReason: `Auto-banned: trial farming — ${verdict.reasons.join("; ")}`,
        banType: "trial_abuse",
        trialAttemptsUsed: Math.max(deviceTrialCount, phoneTrialCount) + 1,
        bannedBy: "system",
        bannedAt: now,
        isAppealed: false,
      });

      return {
        ok: false,
        reason: "farmed",
        message:
          "Maximum trial attempts exceeded. Your account has been suspended.",
      };
    }

    // High risk without farming: deny THIS trial, no permanent ban — an
    // admin reviews and a genuine user can appeal.
    if (verdict.band === "high") {
      await ctx.db.insert("adminAlerts", {
        alertType: "trial_abuse",
        severity: "warning",
        title: `⚠️ High-risk trial denied`,
        message: `User ${user.email} denied a trial (risk ${verdict.score}). ${verdict.reasons.join("; ")}.`,
        userId,
        email: user.email || "",
        ipAddress: args.ipAddress,
        phoneNumber: args.phoneNumber,
        relatedAttempts: [],
        isRead: false,
        isResolved: false,
        createdAt: now,
      });

      return {
        ok: false,
        reason: "high-risk",
        message:
          "We can't start a free trial on this account right now. Contact support if you believe this is a mistake.",
      };
    }

    // Record the attempt with the combined-signal score (feeds future trials).
    await ctx.db.insert("trialAttempts", {
      userId,
      email: user.email || "",
      ipAddress: ipUsable ? args.ipAddress : "unknown",
      phoneNumber: args.phoneNumber,
      deviceFingerprint: args.deviceFingerprint,
      userAgent: args.userAgent,
      action: "trial_started",
      riskScore: verdict.score,
      riskReasons: verdict.reasons,
      linkedAttempts: [],
      adminNotified: verdict.band === "medium",
      createdAt: now,
    });

    // Start trial
    await ctx.db.patch(userId, {
      trialStartedAt: now,
      trialEndedAt: undefined,
      trialReportSent: false,
      subscriptionPlan: "free", // Will upgrade to basic features during trial
    });

    // IMMEDIATE EFFECT (owner's rule): a trial IS Basic, so this user's
    // posting tier just changed. Re-run their scheduler NOW — the idempotent
    // key keeps anything already queued, and the basic slots that were
    // missing under free (FB + IG at 9/13/19) land on TODAY's next scheduled
    // time if one is still ahead, otherwise tomorrow morning.
    try {
      await ctx.scheduler.runAfter(0, internal.postPlanner.planPage, {
        onlyUserId: userId,
      });
    } catch (schedError) {
      console.error("trial-start scheduling failed:", schedError);
    }

    // THE WELCOME RULE (owner's, forever) — the trial grant is one of the
    // events that can complete it, so it re-checks here too. A newcomer who
    // picked products and connected a platform BEFORE starting the trial was
    // already covered by those triggers; this covers the reverse order the
    // owner actually described ("start the free trial AND connect"), so
    // whichever of trial / products / connection lands last schedules the
    // welcome post. The ledger keeps it once per platform forever, so the
    // extra check costs two indexed reads for an already-served user.
    try {
      await ctx.scheduler.runAfter(0, internal.welcomePosts.ensureUserSweep, {
        userId,
      });
    } catch (welcomeError) {
      console.error("trial-start welcome scheduling failed:", welcomeError);
    }

    // Medium risk: trial granted, but flag for admin review (risk-band model).
    if (verdict.band === "medium") {
      await ctx.db.insert("adminAlerts", {
        alertType: "trial_abuse",
        severity: "info",
        title: `👀 Medium-risk trial flagged for review`,
        message: `User ${user.email} started a trial (risk ${verdict.score}). ${verdict.reasons.join("; ")}.`,
        userId,
        email: user.email || "",
        ipAddress: ipUsable ? args.ipAddress : "unknown",
        phoneNumber: args.phoneNumber,
        relatedAttempts: [],
        isRead: false,
        isResolved: false,
        createdAt: now,
      });
    }

    // Soft human warning when this device/phone already had one trial — the
    // next attempt will score into the risky bands on its own.
    const warning =
      deviceTrialCount === 1 || phoneTrialCount === 1
        ? "Warning: This is your second trial attempt. Further attempts will result in account suspension."
        : undefined;

    return {
      ok: true,
      trialEndsAt: now + TRIAL_DURATION_MS,
      message: "Your 7-day free trial has started! Enjoy Basic plan features.",
      warning,
    };
}

/**
 * Check if trial has ended and generate weekly report.
 * Called by cron job on day 7.
 */
export const checkTrialEnd = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const user = await ctx.db.get(userId);
    if (!user) return null;

    const now = Date.now();
    const trialEnded =
      user.trialStartedAt &&
      now >= user.trialStartedAt + TRIAL_DURATION_MS;

    const hasReport = user.trialReportSent;

    if (trialEnded && !hasReport) {
      // Get trial stats
      const posts = await ctx.db
        .query("posts")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect();

      const trialPosts = posts.filter(
        (p) =>
          p.publishedAt &&
          p.publishedAt >= user.trialStartedAt! &&
          p.publishedAt <= user.trialStartedAt! + TRIAL_DURATION_MS
      );

      const totalViews = trialPosts.reduce((acc, p) => acc + p.views, 0);
      const totalEngagement = trialPosts.reduce(
        (acc, p) => acc + p.engagement,
        0
      );
      const totalWhatsAppClicks = trialPosts.reduce(
        (acc, p) => acc + p.whatsappClicks,
        0
      );

      return {
        trialEnded: true,
        hasReport: false,
        stats: {
          totalPosts: trialPosts.length,
          totalViews,
          totalEngagement,
          totalWhatsAppClicks,
          platforms: [...new Set(trialPosts.map((p) => p.platform))],
        },
        basicPrice: PLAN_PRICES.basic,
        premiumPrice: PLAN_PRICES.premium,
      };
    }

    return { trialEnded: false, hasReport };
  },
});

/**
 * Mark trial report as sent.
 */
export const markTrialReportSent = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    await ctx.db.patch(userId, {
      trialReportSent: true,
    });

    return { success: true };
  },
});

/**
 * THE TRIAL-END REPORT, READ LIVE (in-app lane).
 *
 * WhatsApp is one delivery lane, not the product. A distributor without a
 * number — or one who never opened WhatsApp — still lands on a dashboard that
 * shows exactly what their seven days produced and one button into the
 * Chamber. Same builder as the WhatsApp message, so the numbers can never
 * disagree with each other.
 *
 * Returns null for: signed out, no trial ever, an ACTIVE trial (nothing has
 * ended yet), or anyone whose plan is no longer free (trial or paid — a paying
 * customer must never be asked to pay again).
 */
export const getMyTrialEndReport = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const user = await ctx.db.get(userId);
    if (!user?.trialStartedAt) return null;

    const now = Date.now();
    const trialEnd = user.trialStartedAt + TRIAL_REPORT_WINDOW_MS;
    if (now < trialEnd) return null;
    // The card is the week-after message, not a permanent scar on the account.
    if (now > trialEnd + TRIAL_END_VISIBLE_MS) return null;
    if (resolveTier(user) !== "free") return null;

    const [posts, trialLeads] = await Promise.all([
      ctx.db
        .query("posts")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
      ctx.db
        .query("leads")
        .withIndex("by_user", (q) => q.eq("userId", userId))
        .collect(),
    ]);

    const stats = buildTrialStats(
      posts,
      trialLeads.map((l) => ({
        createdAt: l.createdAt,
        status: l.status,
        intentLevel: l.intentLevel,
      })),
      { start: user.trialStartedAt, end: trialEnd },
    );

    return {
      trialStartedAt: user.trialStartedAt,
      trialEndedAt: trialEnd,
      reportSent: user.trialReportSent === true,
      stats,
      headline: buildTrialEndHeadline(stats),
      message: buildTrialEndMessage({
        name: user.name,
        trialStartedAt: user.trialStartedAt,
        trialEndedAt: trialEnd,
        stats,
        prices: { basic: PLAN_PRICES.basic, premium: PLAN_PRICES.premium },
        chamberUrl: chamberUrl(process.env.SITE_URL),
      }),
      prices: { basic: PLAN_PRICES.basic, premium: PLAN_PRICES.premium },
      chamberUrl: chamberUrl(process.env.SITE_URL),
    };
  },
});

// ═══ MEGAPAY STK PUSH (automated M-Pesa collection) ═══
//
// Credentials (Convex env): MEGAPAY_API_KEY, MEGAPAY_ACCOUNT_EMAIL,
// MPESA_TILL_NUMBER. Funds land on the owner's linked Till automatically —
// MegaPay handles the Daraja side; we only initiate and verify.
//
// SECURITY MODEL (same as the manual flow): MegaPay's webhook carries NO
// auth header, so the per-payment secret generated here is embedded in the
// `reference` we send ("SUMA-XXXXXX.SECRET"). The webhook echoes it back;
// handlePaymentCallback verifies the hash before a plan is granted. The
// secret never appears in any browser response.

export const MEGAPAY_INITIATE_URL = "https://megapay.co.ke/backend/v1/initiatestk";
const MEGAPAY_STATUS_URL = "https://megapay.co.ke/backend/v1/transactionstatus";

/** MegaPay env config, read PER CALL (warm isolates must see fresh env). */
export function megapayConfig(): { apiKey: string; email: string } | null {
  const apiKey = (process.env.MEGAPAY_API_KEY ?? "").trim();
  const email = (process.env.MEGAPAY_ACCOUNT_EMAIL ?? "").trim();
  return apiKey && email ? { apiKey, email } : null;
}

/**
 * Reference codec: the customer-facing code plus the per-payment secret,
 * packed into the single `reference` string MegaPay echoes back on the
 * webhook. Format: "SUMA-7F3K2Q.SECRET". The manual flow's code stays the
 * prefix so the owner can still match it on the statement.
 */
export function buildStkReference(referenceCode: string, secret: string): string {
  return `${referenceCode}.${secret}`;
}

/** Split a webhook-echoed reference into its code + secret halves. */
export function parseStkReference(
  reference: string | undefined | null,
): { referenceCode: string; secret: string } | null {
  const raw = (reference ?? "").trim();
  const dot = raw.indexOf(".");
  if (dot <= 0 || dot === raw.length - 1) return null;
  const referenceCode = raw.slice(0, dot);
  const secret = raw.slice(dot + 1);
  if (!referenceCode || !secret) return null;
  return { referenceCode, secret };
}

// ─── CUSTOMER PAYMENTS (P2-2) — same rails, product money ──────────────────
//
// The STK flow was built for subscriptions, but every field it needs already
// describes a product sale: a phone, an amount, a reference, a webhook that
// confirms money moved. These three pieces make that reuse EXPLICIT and
// safe: a reference code that cannot collide with a plan (SUMA-…), the
// question that routes it, and the hash-gated confirmation. The initiate
// action itself lives in customerPayments.ts (one-direction import).

/** Reference prefix for a product payment — never a subscription's SUMA-. */
export const CUSTOMER_REFERENCE_PREFIX = "CUST-";

/** Is this webhook reference a product payment rather than a plan? */
export function isCustomerReference(referenceCode: string): boolean {
  return referenceCode.startsWith(CUSTOMER_REFERENCE_PREFIX);
}

/**
 * Confirm a customer payment from the MegaPay webhook. SAME RULES as the
 * subscription path above: the secret must hash to the value we minted for
 * THIS push (a forged webhook can only echo a reference it has seen — and it
 * has seen none without initiating), and a placeholder receipt ("N/A" — the
 * dispatch acknowledgement) is never proof of money.
 */
async function applyCustomerPaymentWebhook(
  ctx: any,
  args: {
    referenceCode: string;
    secret: string;
    success: boolean;
    receipt?: string;
    amount?: number;
    msisdn?: string;
  },
): Promise<{ status: string; paymentId?: string }> {
  const row = await ctx.db
    .query("customerPayments")
    .withIndex("by_reference", (q: any) => q.eq("referenceCode", args.referenceCode))
    .first();
  if (!row) throw new Error("No customer payment for this reference.");

  const presentedHash = await sha256Hex(args.secret);
  const expectedHash = row.megapaySecretHash ?? "";
  const envHash = MEGAPAY_CALLBACK_SECRET ? await sha256Hex(MEGAPAY_CALLBACK_SECRET) : "";
  const verified = verifyPaymentCallbackSecret({ storedHash: expectedHash, envHash, presentedHash });
  if (!verified) throw new Error("Callback secret mismatch.");

  if (!args.success) {
    await ctx.db.patch(row._id, { status: "failed", updatedAt: Date.now() });
    return { status: "failed", paymentId: row._id };
  }

  // Receipt first: MegaPay acknowledges the DISPATCH with "N/A", and a
  // dispatch is not a payment (see normalizeMpesaReceipt).
  const receipt = normalizeMpesaReceipt(args.receipt);
  if (!receipt) {
    // Real receipt not back yet — leave it pending for the status poll.
    return { status: "pending", paymentId: row._id };
  }
  if (typeof args.amount === "number" && args.amount !== row.amount) {
    // Never credit a figure we did not ask for.
    await ctx.db.patch(row._id, { status: "failed", updatedAt: Date.now() });
    return { status: "amount_mismatch", paymentId: row._id };
  }

  await ctx.db.patch(row._id, {
    status: "completed",
    receipt,
    completedAt: Date.now(),
    updatedAt: Date.now(),
  });
  return { status: "completed", paymentId: row._id };
}

/**
 * RECEIPT NORMALIZER — is this string PROOF of money, or a placeholder?
 *
 * THE FALSE-ACTIVATION BUG THIS KEEPS SHUT: MegaPay acknowledges an STK push
 * with ResponseCode 0 and TransactionReceipt "N/A" the moment the prompt is
 * DISPATCHED — before the customer has entered their PIN. Every receipt
 * check used to be a bare non-empty-string test, so that literal "N/A"
 * counted as proof and the plan activated on an unpaid prompt (the owner's
 * phone announced "KES 2999 received — receipt N/A"). A placeholder is not
 * a receipt: normalize it to empty so every gate below treats it as
 * "not confirmed yet" and the row stays pending until the real PIN lands
 * a real M-Pesa receipt (e.g. SJK4Q1X9).
 */
const RECEIPT_PLACEHOLDERS = new Set([
  "", "n/a", "na", "-", "--", "none", "null", "nil",
  "pending", "processing", "false", "0", "test",
]);

export function normalizeMpesaReceipt(raw: unknown): string {
  const receipt = typeof raw === "string" ? raw.trim() : "";
  return RECEIPT_PLACEHOLDERS.has(receipt.toLowerCase()) ? "" : receipt;
}

/**
 * MEGAPAY WEBHOOK PARSER — the provider's callback payload, all fields
 * optional because a webhook that half-arrives must still be classifiable.
 * ResponseCode 0 = success; anything else (1032 cancelled, 1037 timeout,
 * 1 insufficient funds, …) is a failure whose description is kept.
 *
 * NOTE: ResponseCode 0 also arrives on the DISPATCH ack ("Request accepted
 * for processing") with TransactionReceipt "N/A" — success here means the
 * prompt went out, NOT that money moved. The receipt is the only proof of
 * money, so placeholder receipts are normalized to null and the webhook
 * handler refuses to activate without one.
 */
export function parseMegapayWebhook(body: Record<string, unknown>): {
  success: boolean;
  receipt: string | null;
  reference: string | null;
  checkoutRequestId: string;
  amount: number | null;
  msisdn: string | null;
  description: string;
} {
  const code = body?.ResponseCode;
  const success = code === 0 || code === "0";
  return {
    success,
    // "N/A" (the dispatch-ack placeholder) and friends are NOT receipts.
    receipt: normalizeMpesaReceipt(body?.TransactionReceipt) || null,
    reference: typeof body?.TransactionReference === "string" ? body.TransactionReference : null,
    checkoutRequestId: typeof body?.CheckoutRequestID === "string" ? body.CheckoutRequestID : "",
    amount: typeof body?.TransactionAmount === "number" ? body.TransactionAmount : null,
    msisdn: typeof body?.Msisdn === "string" ? body.Msisdn : null,
    description: typeof body?.ResponseDescription === "string" ? body.ResponseDescription : "",
  };
}

/**
 * STK INITIATE RESPONSE PARSER — MegaPay is loose about its success shape:
 * some accounts answer success:"200", others success:true, some a status
 * field, and some just echo a transaction_request_id with no explicit code.
 * A prompt that WAS dispatched must NEVER be reported as an error — the
 * owner saw "MegaPay could not send the prompt" while the STK push was
 * already ringing the phone. Only an explicit provider rejection (bad key,
 * bad phone, duplicate in-flight checkout DS06) is a failure; anything else
 * with a request id is treated as "prompt is on its way" and the 2-minute
 * status poll catches the outcome.
 */
export function parseStkInitiate(data: unknown): {
  accepted: boolean;
  requestId: string;
  providerMessage: string;
} {
  const d = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  const providerMessageRaw = [d.massage, d.errorMessage].find(
    (m) => typeof m === "string" && (m as string).trim() !== "",
  );
  const providerMessage = typeof providerMessageRaw === "string" ? providerMessageRaw.trim() : "";
  const requestId =
    typeof d.transaction_request_id === "string" || typeof d.transaction_request_id === "number"
      ? String(d.transaction_request_id).trim()
      : "";
  const status = typeof d.status === "string" ? d.status.trim().toUpperCase() : "";
  const accepted =
    d.success === "200" ||
    d.success === 200 ||
    d.success === true ||
    status === "SUCCESS" ||
    status === "PENDING" ||
    (requestId !== "" && providerMessage === "");
  return { accepted, requestId, providerMessage };
}

/**
 * Fire the MegaPay STK push for a pending payment row. The customer's phone
 * rings with the M-Pesa prompt within seconds; on success the webhook at
 * POST /api/payments/callback activates the plan with no admin step.
 */
export const startStkPush = action({
  args: {
    subscriptionId: v.id("subscriptions"),
  },
  handler: async (ctx, args) => {
    // ACTIONS MASK THROWN ERRORS: the browser only ever sees "Server Error
    // called by client", never the message. Every customer-facing failure
    // is RETURNED as { ok: false, error } — only true exceptions throw.
    const userId = await getAuthUserId(ctx);
    if (!userId) return { ok: false as const, error: "Please sign in first." };

    const cfg = megapayConfig();
    if (!cfg) {
      return {
        ok: false as const,
        error: "Automated payments are not available right now — please contact support.",
      };
    }

    // Actions cannot touch ctx.db — read through an internal query.
    const subscription = await ctx.runQuery(internal.subscriptions._getSubscriptionRow, {
      subscriptionId: args.subscriptionId,
    });
    if (!subscription) return { ok: false as const, error: "Payment not found." };
    if (subscription.userId !== userId) {
      return { ok: false as const, error: "This payment belongs to another account." };
    }
    if (subscription.paymentStatus === "completed") {
      return { ok: false as const, error: "This payment is already completed and active." };
    }
    if (subscription.paymentStatus === "failed" || subscription.paymentStatus === "expired") {
      return {
        ok: false as const,
        error: "This payment was closed. Cancel below and start a new payment.",
      };
    }
    if (!subscription.mpesaPhoneNumber) {
      return { ok: false as const, error: "This payment has no phone number attached. Start a new payment." };
    }

    // RATE LIMIT FIRST: one live STK prompt per row per 2 minutes. This MUST
    // precede the secret rotation — rotating the hash while a prompt from the
    // previous push is still live on the customer's phone would make that
    // prompt's webhook fail the hash gate. Each press also re-rings their
    // phone (and an in-flight duplicate gets MegaPay's DS06 rejection).
    const STK_PUSH_COOLDOWN_MS = 2 * 60 * 1000;
    const lastPush = subscription.stkPushedAt ?? 0;
    if (lastPush && nowMs() - lastPush < STK_PUSH_COOLDOWN_MS) {
      const wait = Math.ceil((STK_PUSH_COOLDOWN_MS - (nowMs() - lastPush)) / 1000);
      return {
        ok: false as const,
        error: `A prompt was already sent ${wait < 60 ? `${wait}s` : `${Math.ceil(wait / 60)} min`} ago — check your phone, or wait for it to appear.`,
      };
    }

    // Fresh per-payment secret for THIS push; only its hash is stored. Any
    // older hash is replaced — the webhook verifies whichever pair is on the
    // row when it arrives.
    const secret = generatePaymentCallbackSecret();
    await ctx.runMutation(internal.subscriptions._storeStkSecretHash, {
      subscriptionId: args.subscriptionId,
      hash: await sha256Hex(secret),
    });

    await ctx.runMutation(internal.subscriptions._stampStkPush, {
      subscriptionId: args.subscriptionId,
    });

    const reference = buildStkReference(subscription.referenceCode ?? "", secret);

    // MegaPay call: 20s timeout, ONE attempt. A timeout is NOT an error —
    // the request may have reached MegaPay and the prompt may already be on
    // the customer's phone (a retry would fire a SECOND prompt; MegaPay also
    // rejects a duplicate in-flight checkout with DS06, which the customer
    // would see as an error). The row keeps its fresh secret; the webhook
    // verifies whichever secret is on the row, and the 2-minute status poll
    // catches a prompt that was completed but never confirmed.
    let res: Response;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20_000);
      try {
        res = await fetch(MEGAPAY_INITIATE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: cfg.apiKey,
            email: cfg.email,
            amount: subscription.amount,
            msisdn: subscription.mpesaPhoneNumber,
            reference,
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Timeout / network error AFTER the request was sent: the prompt may
      // already be live on the customer's phone. Report waiting, not failure.
      return {
        ok: true as const,
        requestId: "",
        message: `The M-Pesa prompt is on its way to your phone — enter your PIN to complete the KES ${subscription.amount} payment. If nothing arrives in a minute, tap resend.`,
      };
    }

    let data: any;
    try {
      data = JSON.parse(await res.text());
    } catch {
      // A 2xx with an unparseable body is still an ACCEPTED request — the
      // prompt may already be on the phone, and a retry risks a duplicate
      // in-flight checkout (DS06). Report waiting, not failure.
      if (res.ok) {
        return {
          ok: true as const,
          requestId: "",
          message: `The M-Pesa prompt is on its way to your phone — enter your PIN to complete the KES ${subscription.amount} payment. If nothing arrives in a minute, tap resend.`,
        };
      }
      return {
        ok: false as const,
        error: "MegaPay returned an unexpected response. Please try again in a moment.",
      };
    }
    // One tested parser for every success shape MegaPay uses — see
    // parseStkInitiate above. The prompt ringing the phone is the truth;
    // the UI must not claim failure when the push went out.
    const parsed = parseStkInitiate(data);
    if (parsed.accepted) {
      await ctx.runMutation(internal.subscriptions._storeStkRequest, {
        subscriptionId: args.subscriptionId,
        requestId: parsed.requestId,
        channel: "stk",
      });
      return {
        ok: true as const,
        requestId: parsed.requestId,
        message: `Check your phone — enter your M-Pesa PIN to complete the KES ${subscription.amount} payment.`,
      };
    }
    // MegaPay-level rejection (bad key, bad phone, duplicate checkout…).
    // Surface the provider's own message when it sends one.
    return {
      ok: false as const,
      error: parsed.providerMessage
        ? `MegaPay says: ${parsed.providerMessage}`
        : "MegaPay could not send the prompt right now. Please try again in a moment.",
    };
  },
});

/** Internal helpers for the STK flow (never client-reachable). */
export const _getSubscriptionRow = internalQuery({
  args: { subscriptionId: v.id("subscriptions") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.subscriptionId);
  },
});

export const _storeStkSecretHash = internalMutation({
  args: { subscriptionId: v.id("subscriptions"), hash: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.subscriptionId, { megapaySecretHash: args.hash });
  },
});

/** Stamp the push time (rate-limit anchor for the 2-minute STK cooldown). */
export const _stampStkPush = internalMutation({
  args: { subscriptionId: v.id("subscriptions") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.subscriptionId, { stkPushedAt: Date.now() });
  },
});

export const _storeStkRequest = internalMutation({
  args: {
    subscriptionId: v.id("subscriptions"),
    requestId: v.string(),
    channel: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.subscriptionId, {
      stkCheckoutRequestID: args.requestId,
      paymentChannel: args.channel,
    });
  },
});

/**
 * Initiate STK Push payment via Megapay.
 * Returns STK push details for the frontend to show payment prompt.
 */
// ═══════════════════════════════════════════════════════════════════════════
// PAYMENT COLLECTION
//
// WHAT IS ACTUALLY LIVE: manual M-Pesa. The customer pays the owner's Till
// using a short reference as the account name, submits the confirmation code
// from the M-Pesa SMS, and the owner approves the payment in the admin panel
// after matching it to the M-Pesa statement. It works today with nothing but a
// Till number, and it is the path the UI actually walks.
//
// WHAT IS NOT LIVE YET: automated STK push. `initiatePayment` still generates
// the per-payment secret and stores its hash, but that secret is handed to the
// PAYMENT PROVIDER ONLY and never leaves the server. The mutation that
// activates a subscription is an `internalMutation`, reachable only from the
// signed HTTP route (POST /api/payments/callback).
//
// THE BUG THIS REPLACES: the secret was returned to the browser in the
// `initiatePayment` response and `handlePaymentCallback` was a public
// mutation, so any signed-in user could call initiatePayment({plan:"premium"}),
// read the secret out of the response, post it back and grant themselves
// Premium for KES 0. The UI compounded it: Chamber.tsx showed "Payment
// successful!" three seconds after the call, with no payment ever sent.
/**
 * The owner's M-Pesa Till (MPESA_TILL_NUMBER in the Convex dashboard).
 *
 * Read PER REQUEST, not once at module load. Convex keeps a warm isolate
 * around, and a constant captured when the module was first evaluated keeps
 * the value that existed THEN — so setting the Till in the dashboard could
 * leave the payment page insisting "payments are not available yet" for as
 * long as that isolate lived. Reading it per call makes the change take
 * effect the moment the variable is saved.
 */
/**
 * How long a started payment stays open. A customer who never sends the
 * confirmation code is not a customer who is about to — and an un-expirable
 * pending row is a support ticket that can never be resolved.
 */
const PENDING_PAYMENT_TTL_MS = 24 * 60 * 60 * 1000;

function mpesaTill(): string {
  return (process.env.MPESA_TILL_NUMBER ?? "").trim();
}

/** Reference typed into M-Pesa "Account name" — e.g. SUMA-7F3K2Q. */
function newPaymentReference(): string {
  // No I/O/0/1: this gets read off a phone screen and retyped by hand.
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const body = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  return `SUMA-${body}`;
}

/** Kenyan mobile number in the forms M-Pesa actually accepts. */
export function normalizeKenyanPhone(input: string): string | null {
  const digits = input.replace(/[\s()-]/g, "");
  const local = /^0(7|1)\d{8}$/.test(digits)
    ? "254" + digits.slice(1)
    : /^254(7|1)\d{8}$/.test(digits)
      ? digits
      : /^\+?254(7|1)\d{8}$/.test(digits)
        ? digits.slice(1)
        : null;
  return local;
}

/**
 * Turn a verified payment into an active plan.
 *
 * Shared by the admin approval (manual M-Pesa) and the signed provider
 * callback (STK), so there is exactly ONE place that can grant a paid plan.
 * Renewals roll forward from the current expiry instead of truncating it.
 */
async function activateSubscription(
  ctx: any,
  subscription: any,
  opts: { receiptNumber?: string; reviewedBy?: string } = {},
): Promise<{ plan: string; expiresAt: number }> {
  // Compulsory pay-first rule — first line, before ANY patch:
  assertPaymentConfirmed(opts);
  const now = Date.now();
  const user = await ctx.db.get(subscription.userId);

  // A renewal must not eat the days they have already paid for.
  const start =
    user?.subscriptionExpiresAt && user.subscriptionExpiresAt > now
      ? user.subscriptionExpiresAt
      : now;
  const expiresAt = start + SUBSCRIPTION_DURATION_MS;

  await ctx.db.patch(subscription._id, {
    paymentStatus: "completed",
    mpesaReceiptNumber: opts.receiptNumber ?? subscription.mpesaReceiptNumber,
    completedAt: now,
    subscriptionStart: start,
    subscriptionEnd: expiresAt,
    ...(opts.reviewedBy ? { reviewedAt: now, reviewedBy: opts.reviewedBy } : {}),
  });

  await ctx.db.patch(subscription.userId, {
    subscriptionPlan: subscription.plan,
    subscriptionStartedAt: start,
    subscriptionExpiresAt: expiresAt,
    // A paid plan supersedes the trial — the trial clock stops here.
    trialEndedAt: user?.trialEndedAt ?? now,
  });

  // Store lock: opening the store (premium) or confirming it stays locked
  // (basic) — and OpenReply campaigns activate only on premium unlock.
  try {
    await ctx.scheduler.runAfter(0, internal.storeAI.syncOpenReplyCampaigns, {
      userId: subscription.userId,
    });
  } catch (syncError) {
    console.error("OpenReply post-payment sync failed:", syncError);
  }

  // IMMEDIATE EFFECT (owner's rule): a payment is an instant tier change.
  // Re-run this user's scheduler NOW so premium's extra slots (video, reels,
  // stories, TikTok) are queued TODAY at the next scheduled time instead of
  // waiting for the daily top-up. The idempotent key keeps every slot they
  // already had; a downgrade path never reaches here.
  try {
    await ctx.scheduler.runAfter(0, internal.postPlanner.planPage, {
      onlyUserId: subscription.userId,
    });
  } catch (schedError) {
    console.error("post-payment scheduling failed:", schedError);
  }

  // THE WELCOME RULE (owner's, forever): a payment is a tier change, so a
  // paying newcomer's TikTok welcome slot just unlocked — the sweep
  // schedules any outstanding welcome post (ledger keeps the once-rule).
  try {
    await ctx.scheduler.runAfter(0, internal.welcomePosts.ensureUserSweep, {
      userId: subscription.userId,
    });
  } catch (welcomeError) {
    console.error("post-payment welcome scheduling failed:", welcomeError);
  }

  // Plan labels hoisted so the customer confirmation below reuses them.
  const planLabel = subscription.plan === "premium" ? "Premium + AI" : "Basic";
  const planDetail = subscription.plan === "premium"
    ? "16 posts a day across Facebook, Instagram and TikTok — 8 videos, 5 photo posts and 3 stories"
    : "3 video reels a day at 9AM, 1PM and 7PM — every one posted to Facebook AND Instagram, plus a story on each";

  const agentStatus = await ctx.db
    .query("agentStatus")
    .withIndex("by_user", (q: any) => q.eq("userId", subscription.userId))
    .first();

  if (agentStatus) {
    await ctx.db.patch(agentStatus._id, {
      isLive: true,
      agentMessage: `Your ${planLabel} plan is now active! Your agent is live with ${planDetail}. It's watching for customers ready to buy on WhatsApp.`,
      lastCheckedAt: now,
    });
  }

  // CLOSE THE LOOP ON THE CUSTOMER'S PHONE (the other half of "approvals
  // feel slow"): the moment the owner approves — or a verified callback
  // activates — the customer HEARS it, no dashboard-refreshing, no "did it
  // work?". Honest by construction: the only two callers are the admin
  // approval and the secret-verified HTTP callback, both post-verification.
  if (user?.whatsappNumber) {
    // ─── THE UPGRADE MESSAGE MUST SAY WHAT JUST CHANGED (owner's rule). ───
    // Two things the customer needs to hear the moment they pay:
    //  1. If they were on the trial, it is OVER — no "free trial" features
    //     from this second; they are on the plan they just bought.
    //  2. The new plan's slots are being queued RIGHT NOW, so the next
    //     scheduled time already carries the upgraded content — for Premium
    //     that means TikTok and the daily Reels, not "sometime next week".
    const wasOnTrial = !!user?.trialStartedAt;
    await ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp, {
      to: user.whatsappNumber,
      body:
        `✅ *Payment confirmed — your ${planLabel} plan is now ACTIVE!*\n\n` +
        (wasOnTrial
          ? `Your free trial has ended here — there is nothing left to wait for.\n\n`
          : "") +
        `Your AI agent is live: ${planDetail}.\n` +
        `Plan valid until ${new Date(expiresAt).toISOString().slice(0, 10)}.\n\n` +
        (subscription.plan === "premium"
          ? `Your upgraded schedule is being set up this minute: your next slot already carries the Premium lineup — Facebook and Instagram Reels, TikTok videos and the evening stories. (TikTok needs your TikTok account connected and a product with a video ad.)\n\n`
          : "") +
        `Customer reports will arrive on this number every few hours.`,
    });
  }

  // OWNER'S RECORD: a payment that activated ITSELF (MegaPay webhook or the
  // status poll) must still reach the owner's phone — revenue visibility
  // without opening the admin panel. Admin approvals don't ping (the owner
  // just did that themselves).
  if (opts.reviewedBy?.startsWith("megapay")) {
    const ownerNumber = (process.env.OWNER_WHATSAPP ?? "").trim();
    if (ownerNumber) {
      await ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp, {
        to: ownerNumber,
        body:
          `💰 *KES ${subscription.amount} received — ${planLabel} auto-activated*\n\n` +
          `${user?.name ?? "A customer"} (${user?.email ?? "no email"})\n` +
          `M-Pesa receipt: ${opts.receiptNumber ?? "—"}\n` +
          `Plan valid until ${new Date(expiresAt).toISOString().slice(0, 10)}.`,
      });
    }
    await ctx.db.insert("adminAlerts", {
      alertType: "payment_pending",
      severity: "info",
      title: `✅ ${planLabel} auto-activated (STK)`,
      message: `KES ${subscription.amount} confirmed by M-Pesa (receipt ${opts.receiptNumber ?? "—"}, reference ${subscription.referenceCode ?? "—"}). Active until ${new Date(expiresAt).toISOString().slice(0, 10)}.`,
      userId: subscription.userId,
      email: user?.email ?? "",
      phoneNumber: subscription.mpesaPhoneNumber,
      relatedAttempts: [],
      isRead: true,
      isResolved: true,
      createdAt: Date.now(),
    });
  }

  return { plan: subscription.plan, expiresAt };
}

/**
 * COMPULSORY PAY-FIRST RULE (owner, non-negotiable): a premium/basic plan
 * activates ONLY when the transaction is real. Every caller of the single
 * plan-granting function must carry proof — the M-Pesa receipt (provider
 * callback or MegaPay's own status answer), or the owner's manual admin
 * approval, which IS the statement check. No proof → refuse loudly instead
 * of silently granting a paid tier.
 */
function assertPaymentConfirmed(opts: { receiptNumber?: string; reviewedBy?: string }): void {
  // Placeholders count as NO receipt: MegaPay's dispatch-ack sends "N/A"
  // before the PIN, and a non-empty-string check once waved it through.
  const receipt = normalizeMpesaReceipt(opts.receiptNumber);
  if (!receipt && opts.reviewedBy !== "admin") {
    throw new Error("Activation refused: no confirmed M-Pesa receipt for this payment.");
  }
}

/** Monotonic-ish clock helper (kept tiny for testability). */
function nowMs(): number {
  return Date.now();
}

/**
 * Start a payment: creates the pending record and sends the M-Pesa prompt.
 * NOTHING is activated here and no secret is returned. The amount is taken
 * from PLAN_PRICES on the server — the client's only input is WHICH plan.
 */
export const initiatePayment = mutation({
  args: {
    plan: v.union(v.literal("basic"), v.literal("premium")),
    phoneNumber: v.string(), // Mpesa phone number
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const user = await ctx.db.get(userId);
    if (!user) throw new Error("User not found");

    const phone = normalizeKenyanPhone(args.phoneNumber);
    if (!phone) {
      throw new Error("Enter a valid Kenyan phone number, e.g. 0712345678");
    }

    // Don't stack pending rows for the same plan — the queue the owner has to
    // verify is a queue of real payments, not of button presses.
    const existingPending = await ctx.db
      .query("subscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    // Close out anything that went stale BEFORE deciding whether this plan is
    // already pending. Without this, a customer who started a payment and
    // walked away could never start another one for that plan — the row sat
    // "pending" forever and every retry was refused.
    const now = Date.now();
    for (const row of existingPending) {
      if (row.paymentStatus !== "pending") continue;
      if (now - row.createdAt >= PENDING_PAYMENT_TTL_MS) {
        await ctx.db.patch(row._id, {
          paymentStatus: "expired",
          failedAt: now,
          rejectionReason: "No confirmation within 24 hours — nothing was received.",
        });
      }
    }

    // DOUBLE-TAP GUARD ONLY: refuse a plan payment started within the last
    // 2 minutes (one prompt is already in flight). Older pending rows NEVER
    // block a new payment — with the manual queue gone they are harmless:
    // each push is matched to its own row by the per-push secret, and the
    // 24h TTL expires the leftovers. This un-sticks customers whose earlier
    // attempt left a pending row behind.
    const DOUBLE_TAP_WINDOW_MS = 2 * 60 * 1000;
    const justStarted = existingPending.some(
      (s) =>
        s.paymentStatus === "pending" &&
        s.plan === args.plan &&
        now - s.createdAt < DOUBLE_TAP_WINDOW_MS,
    );
    if (justStarted) {
      throw new Error(
        "You just started this payment — check your phone for the M-Pesa prompt. If nothing arrived, wait a minute and try again.",
      );
    }

    // No Till configured => there is no way to collect this money, so say so
    // BEFORE writing a row. A pending row nobody can pay is a dead end, and
    // the dedupe check above would then refuse every future attempt.
    const till = mpesaTill();
    if (!till) {
      throw new Error(
        "Payments are not available yet. Please contact support to activate your plan.",
      );
    }

    // Amount comes from the server-side price table. Whatever the client
    // sends, the row can only ever hold an official price — and the webhook's
    // amount guard pins activation to this exact number.
    const amount = PLAN_PRICES[args.plan];
    const subscriptionEnd = now + SUBSCRIPTION_DURATION_MS;
    const referenceCode = newPaymentReference();

    // Generated for the payment provider's callback. It stays on the server:
    // the provider echoes it back, nobody in the browser ever sees it.
    const callbackSecret = generatePaymentCallbackSecret();

    const subscriptionId = await ctx.db.insert("subscriptions", {
      userId,
      plan: args.plan,
      amount,
      currency: "KES",
      paymentStatus: "pending",
      paymentChannel: "manual_mpesa",
      referenceCode,
      megapaySecretHash: await sha256Hex(callbackSecret),
      mpesaPhoneNumber: phone,
      subscriptionStart: now,
      subscriptionEnd,
      createdAt: now,
    });

    return {
      subscriptionId,
      amount,
      plan: args.plan,
      referenceCode,
      tillNumber: till,
      instructions: `Pay KES ${amount} to M-Pesa Till ${till}, using "${referenceCode}" as the account name. Then paste the confirmation code from the M-Pesa message here.`,
    };
  },
});

/**
 * The customer submits the confirmation code from their M-Pesa SMS.
 *
 * This is the step that was missing entirely: before, the UI declared success
 * and nothing recorded that a human was expecting to check a statement.
 */
/** The customer's own payment rows, newest first, with what happens next. */
export const getMyPayments = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    // ELASTIC: newest 50 payment rows — the customer's payment history card
    // shows recent activity; fifty rows already fills many screens.
    const rows = await ctx.db
      .query("subscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(50);

    return rows.map((s) => ({
      _id: s._id,
      plan: s.plan,
      amount: s.amount,
      status: s.paymentStatus,
      referenceCode: s.referenceCode ?? null,
      proofCode: s.proofCode ?? null,
      createdAt: s.createdAt,
      completedAt: s.completedAt ?? null,
      awaitingVerification: false,
      rejectionReason: s.rejectionReason ?? null,
    }));
  },
});

/**
 * Owner-facing queue: every payment waiting on a human, oldest first.
 * Admin-password gated like the rest of the panel.
 */
export const adminListPendingPayments = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    // Bounded: this queue grows with every paying customer, and the owner
    // works the top of it. Oldest first, so nothing starves.
    const rows = await ctx.db
      .query("subscriptions")
      .withIndex("by_status_created", (q) => q.eq("paymentStatus", "pending"))
      .order("asc")
      .take(200);

    const out = [];
    for (const s of rows) {
      const user = await ctx.db.get(s.userId);
      out.push({
        _id: s._id,
        plan: s.plan,
        amount: s.amount,
        referenceCode: s.referenceCode ?? null,
        proofCode: s.proofCode ?? null,
        proofSubmittedAt: s.proofSubmittedAt ?? null,
        mpesaPhoneNumber: s.mpesaPhoneNumber ?? null,
        createdAt: s.createdAt,
        userName: user?.name ?? "",
        userEmail: user?.email ?? "",
        awaitingVerification: false,
      });
    }
    // Payments with proof first — those are the ones a customer is waiting on.
    out.sort((a, b) => Number(b.awaitingVerification) - Number(a.awaitingVerification));
    return out;
  },
});

/** Owner approves a verified payment. The only manual route to a paid plan. */
export const adminApprovePayment = mutation({
  args: {
    subscriptionId: v.id("subscriptions"),
    receiptNumber: v.optional(v.string()),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const subscription = await ctx.db.get(args.subscriptionId);
    if (!subscription) throw new Error("Payment not found");
    if (subscription.paymentStatus === "completed") {
      return { success: true, alreadyProcessed: true, plan: subscription.plan };
    }

    const result = await activateSubscription(ctx, subscription, {
      receiptNumber: args.receiptNumber,
      reviewedBy: "admin",
    });

    const user = await ctx.db.get(subscription.userId);
    await ctx.db.insert("adminAlerts", {
      alertType: "payment_pending",
      severity: "info",
      title: `✅ ${subscription.plan} activated for ${user?.name ?? "customer"}`,
      message: `KES ${subscription.amount} approved (reference ${subscription.referenceCode ?? "—"}, confirmation ${subscription.proofCode ?? "—"}). Active until ${new Date(result.expiresAt).toISOString().slice(0, 10)}.`,
      userId: subscription.userId,
      email: user?.email ?? "",
      phoneNumber: subscription.mpesaPhoneNumber,
      relatedAttempts: [],
      isRead: true,
      isResolved: true,
      createdAt: Date.now(),
    });

    return { success: true, plan: result.plan, expiresAt: result.expiresAt };
  },
});

/** Owner rejects a payment (wrong amount, no matching statement line, …). */
export const adminRejectPayment = mutation({
  args: {
    subscriptionId: v.id("subscriptions"),
    reason: v.string(),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const subscription = await ctx.db.get(args.subscriptionId);
    if (!subscription) throw new Error("Payment not found");
    if (subscription.paymentStatus === "completed") {
      throw new Error("That payment is already completed and active.");
    }

    await ctx.db.patch(args.subscriptionId, {
      paymentStatus: "failed",
      failedAt: Date.now(),
      reviewedAt: Date.now(),
      reviewedBy: "admin",
      rejectionReason: args.reason.slice(0, 300),
    });

    return { success: true };
  },
});

/**
 * OPERATOR REVOCATION — internal, CLI-only.
 *
 * adminRejectPayment deliberately refuses a row that is already "completed",
 * so there was NO way to take back a plan that was activated on a false
 * signal. That left the owner with no in-product remedy for exactly the
 * incident this exists for: the placeholder-receipt bug granted Premium with
 * no money taken, and the only fix was hand-editing the database, which
 * skips the downgrade side effects below and leaves the audit trail lying.
 *
 * This reuses the SAME downgrade the expiry cron performs, so a revoked
 * account lands in exactly the state a lapsed one does — it does not invent
 * a second, subtly different teardown.
 *
 * INTERNAL, not a public mutation: Convex internal functions are unreachable
 * from the client API, so this is operator/CLI access only (same trust level
 * as _completeStkRow / _expireStkRow). It writes NO paid plan and NO
 * "completed" status, so it cannot become a second door into activation.
 *
 * IT DOES NOT INSPECT THE RECEIPT. It is deliberately NOT called
 * "...Unpaid...": it closes every completed row for the account, because the
 * operator's judgement (refund, fraud, chargeback, or the placeholder-receipt
 * bug) is the input, not a field this function can second-guess. Naming it
 * "unpaid" would imply a guard it does not have, and an operator could run it
 * on a real paying customer believing it would self-protect. Run it only
 * against an account you intend to strip.
 */
export const _revokeSubscription = internalMutation({
  args: {
    userId: v.id("users"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) throw new Error("User not found.");

    const now = Date.now();
    const wasOn = user.subscriptionPlan ?? "free";
    const revokedRows: string[] = [];

    if (wasOn !== "free") {
      // Identical patch shape to cronCheckSubscriptionExpiry. Patching
      // undefined DELETES the field in Convex, returning a clean free state.
      await ctx.db.patch(user._id, {
        subscriptionPlan: "free",
        subscriptionStartedAt: undefined,
        subscriptionExpiresAt: undefined,
      });

      const agentStatus = await ctx.db
        .query("agentStatus")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .first();

      if (agentStatus) {
        await ctx.db.patch(agentStatus._id, {
          agentMessage:
            "Your subscription was ended because the payment for it was not confirmed. Your agent is now on the Free plan with limited posting. Subscribe again to restore full features.",
          lastCheckedAt: now,
        });
      }

      // Store lock: mirror the expiry cron so campaigns close too.
      try {
        await ctx.scheduler.runAfter(0, internal.storeAI.syncOpenReplyCampaigns, {
          userId: user._id,
        });
      } catch (lockError) {
        console.error("Revoke store sync failed:", lockError);
      }
    }

    // Close out the payment rows that claimed to be paid, so the admin queue
    // and the audit trail stop showing this as a live customer. Writes only
    // the FAILED status — never "completed" — so it stays outside the single
    // activation path enforced by the paid-plan invariant.
    const rows = await ctx.db
      .query("subscriptions")
      .withIndex("by_user", (q) => q.eq("userId", user._id))
      .collect();

    for (const row of rows) {
      if (row.paymentStatus === "completed") {
        await ctx.db.patch(row._id, {
          paymentStatus: "failed",
          failedAt: now,
          reviewedAt: now,
          reviewedBy: "admin_revoke",
          rejectionReason: args.reason.slice(0, 300),
        });
        revokedRows.push(row.referenceCode ?? row._id);
      }
    }

    return {
      userId: user._id,
      wasOn,
      nowOn: "free",
      revokedRows,
      reason: args.reason,
    };
  },
});

/**
 * MEGAPAY WEBHOOK CONSUMER — INTERNAL ONLY.
 *
 * The webhook arrives with no auth header, so the ONLY trust anchor is the
 * per-payment secret MegaPay echoes back inside `reference`:
 *   "SUMA-7F3K2Q.<secret>" — secret hashes to the row's megapaySecretHash.
 * Lookup is by referenceCode (indexed), then the hash is compared. A forged
 * callback fails the hash check; a real one activates the plan — no admin
 * step, idempotent on retries.
 */
export const handleMegapayWebhook = internalMutation({
  args: {
    reference: v.string(),
    success: v.boolean(),
    receipt: v.optional(v.string()),
    checkoutRequestId: v.string(),
    amount: v.optional(v.number()),
    msisdn: v.optional(v.string()),
    description: v.string(),
  },
  handler: async (ctx, args) => {
    const parsedRef = parseStkReference(args.reference);
    if (!parsedRef) {
      throw new Error("Unparseable payment reference.");
    }
    const { referenceCode, secret } = parsedRef;

    // CUSTOMER PAYMENTS (P2-2): the same STK rails for product money instead
    // of a plan. A CUST- reference can never match a subscription row
    // (subscription codes are always SUMA-…), so this branch cannot shadow a
    // plan activation — and it verifies its own secret hash, exactly like the
    // subscription path below does.
    if (isCustomerReference(referenceCode)) {
      return await applyCustomerPaymentWebhook(ctx, {
        referenceCode,
        secret,
        success: args.success,
        receipt: args.receipt,
        amount: args.amount,
        msisdn: args.msisdn,
      });
    }

    // Find the pending row by its customer-facing reference prefix.
    // by_reference is indexed; a manual-flow row shares the same code, so
    // the STK row is preferred (paymentChannel === "stk").
    // HASH-FIRST, not status-first: a row that expired while the customer was
    // mid-PIN is still the row whose secret we minted for this push — its
    // money is real (MegaPay only ever pushed the exact amount we asked for).
    // Match it by megapaySecretHash when the pending lookup comes up empty.
    const candidates = await ctx.db
      .query("subscriptions")
      .withIndex("by_reference", (q) => q.eq("referenceCode", referenceCode))
      .collect();
    const presentedHash0 = await sha256Hex(secret);
    const subscription =
      candidates.find(
        (s) =>
          s.paymentChannel === "stk" && s.paymentStatus === "pending" && s.megapaySecretHash === presentedHash0,
      ) ??
      candidates.find((s) => s.paymentStatus === "pending" && s.megapaySecretHash === presentedHash0) ??
      // Expired/failed rows are still honored when the secret matches: the
      // secret is unguessable and was minted only for THIS push.
      candidates.find(
        (s) =>
          s.paymentChannel === "stk" &&
          s.paymentStatus !== "completed" &&
          s.megapaySecretHash === presentedHash0,
      );
    if (!subscription) {
      throw new Error("No payment for this reference.");
    }

    // THE HASH GATE: only the push that we initiated carries the secret
    // whose hash is on this row. MegaPay's master env secret also unlocks
    // manual/test activations (same rule as the legacy callback).
    const presentedHash = await sha256Hex(secret);
    const expectedHash = subscription.megapaySecretHash ?? "";
    const envHash = MEGAPAY_CALLBACK_SECRET
      ? await sha256Hex(MEGAPAY_CALLBACK_SECRET)
      : "";
    const verified = verifyPaymentCallbackSecret({
      storedHash: expectedHash,
      envHash,
      presentedHash,
    });
    if (!verified) {
      throw new Error("Unauthorized: webhook verification failed.");
    }

    // Idempotency: MegaPay retries webhooks; activating twice must not
    // happen. Completed rows short-circuit BEFORE any patch.
    if (subscription.paymentStatus === "completed") {
      return { success: true, plan: subscription.plan, alreadyProcessed: true };
    }

    if (!args.success) {
      // A cancelled/failed STK attempt is NOT a dead row: the customer may
      // retry the push. Keep the row pending with the failure recorded, so
      // startStkPush can fire again on the same reference.
      await ctx.db.patch(subscription._id, {
        rejectionReason: `STK failed: ${args.description || "unknown"}`.slice(0, 300),
      });
      return { success: false, message: args.description || "Payment not completed" };
    }

    // Amount guard: a webhook claiming a different amount than the plan's
    // price must not activate (defence in depth — MegaPay pushes exactly
    // what initiatestk asked for, but never trust, verify).
    if (args.amount !== undefined && args.amount !== null && Math.abs(args.amount - subscription.amount) > 1) {
      await ctx.db.patch(subscription._id, {
        rejectionReason: `Amount mismatch: expected KES ${subscription.amount}, webhook says KES ${args.amount}`.slice(0, 300),
      });
      throw new Error("Amount mismatch — payment not activated.");
    }

    // OWNER'S COMPULSORY RULE — THE TRANSACTION MUST GO THROUGH FOR REAL.
    // ResponseCode 0 alone is NOT proof of money: the provider acknowledges
    // the PUSH with receipt "N/A" while the customer has not entered their
    // PIN yet, and that is exactly how a plan got granted before payment.
    // normalizeMpesaReceipt turns that placeholder into "no receipt"; a
    // completed M-Pesa STK always carries a real receipt number, and until
    // one arrives this row stays pending — the card's status check and the
    // 2-minute sweep confirm it seconds after the real PIN.
    const receipt = normalizeMpesaReceipt(args.receipt);
    if (!receipt) {
      return {
        success: false,
        message: "Not confirmed yet — waiting for the M-Pesa receipt for this transaction.",
      };
    }

    const result = await activateSubscription(ctx, subscription, {
      receiptNumber: receipt,
      reviewedBy: "megapay_webhook",
    });
    return { success: true, plan: result.plan, expiresAt: result.expiresAt };
  },
});

/**
 * STK STATUS POLL — the never-miss fallback for missed webhooks.
 *
 * Every 2 minutes, rows that pushed an STK request but stayed pending past
 * the push window get their status checked against MegaPay's
 * /backend/v1/transactionstatus. A completed transaction activates the plan
 * exactly like the webhook would (same hash gate is impossible here — the
 * STATUS API is authenticated by our OWN credentials, so the row's request
 * id is the trust anchor: only a row WE initiated carries it).
 */
export const stkStatusPoll = internalAction({
  args: {},
  handler: async (ctx) => {
    const cfg = megapayConfig();
    if (!cfg) return { checked: 0 };

    const now = Date.now();
    const POLL_WINDOW_MS = 3 * 60 * 1000; // wait 3 min before first poll
    const GIVE_UP_MS = 2 * 60 * 60 * 1000; // stop polling after 2 hours

    const pending = (await ctx.runQuery(internal.subscriptions._pendingStkRows, {})) as Array<{
      _id: any;
      stkCheckoutRequestID: string | null;
      referenceCode: string | null;
      amount: number;
      createdAt: number;
      stkPushedAt: number | null;
    }>;

    let checked = 0;
    for (const row of pending) {
      const pushedAt = row.stkPushedAt ?? row.createdAt;
      if (now - pushedAt < POLL_WINDOW_MS) continue; // push may still land
      if (now - pushedAt > GIVE_UP_MS) {
        // Two hours with no completion: mark expired (manual flow still open).
        if (!row.stkCheckoutRequestID) {
          // MegaPay accepted the push but never returned a transaction id, so
          // NO status answer is possible for this row. Expire it — the
          // customer must be able to buy again — and put it in front of the
          // owner: if that prompt rang and the webhook was lost, the money is
          // in the Till and only the statement can prove it.
          await ctx.runMutation(internal.subscriptions._expireUnverifiableStkRow, {
            subscriptionId: row._id,
          });
          continue;
        }
        await ctx.runMutation(internal.subscriptions._expireStkRow, {
          subscriptionId: row._id,
          reason: "No M-Pesa confirmation within 2 hours — the push was not completed.",
        });
        continue;
      }
      if (!row.stkCheckoutRequestID) continue; // nothing to ask the provider
      checked += 1;
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15_000);
        const res = await fetch(MEGAPAY_STATUS_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: cfg.apiKey,
            email: cfg.email,
            transaction_request_id: row.stkCheckoutRequestID,
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);
        const data: any = await res.json().catch(() => null);
        // One tested classifier for BOTH endings. The old sweep only saw
        // "completed": cancelled/timeout/insufficient-funds prompts stayed
        // pending until the 2-hour expiry while the card spun.
        const outcome = classifyStkStatus(data);
        if (outcome.state === "completed") {
          await ctx.runMutation(internal.subscriptions._completeStkRow, {
            subscriptionId: row._id,
            receipt: outcome.receipt,
          });
        } else if (outcome.state === "failed") {
          await ctx.runMutation(internal.subscriptions._expireStkRow, {
            subscriptionId: row._id,
            reason: outcome.reason,
          });
        }
      } catch {
        // Network error on one row must not stop the sweep.
      }
    }
    return { checked };
  },
});

/**
 * STK STATUS CLASSIFIER — one tested reading of MegaPay's transactionstatus
 * payload for BOTH endings. The old sweep only recognised "completed": a
 * prompt the customer cancelled, or that timed out, or failed on funds, was
 * never marked — the payment card spun for up to two hours on a transaction
 * M-Pesa had already closed. Explicit outcome codes from the webhook
 * contract (1032 cancelled, 1037 timeout, 1 insufficient funds) and their
 * status words end the wait now; anything unrecognised stays pending
 * (fail closed toward waiting, never toward a false failure).
 */
export function classifyStkStatus(data: unknown): {
  state: "completed" | "failed" | "pending";
  receipt: string;
  reason: string;
} {
  const d = (typeof data === "object" && data !== null ? data : {}) as Record<string, unknown>;
  // A placeholder receipt ("N/A" on a dispatched-not-paid prompt) is not a
  // completion: normalize first, then require a REAL receipt for "completed".
  const receipt = normalizeMpesaReceipt(d.TransactionReceipt);
  const status = typeof d.TransactionStatus === "string" ? d.TransactionStatus.trim().toLowerCase() : "";
  // THE OUTCOME LIVES IN TransactionCode / TransactionStatus — NOT ResultCode.
  // Verified against MegaPay's live /transactionstatus payload:
  //   {"ResultCode":"200","ResultDesc":"Cancelled by user.",
  //    "TransactionStatus":"Cancelled","TransactionCode":"1032",
  //    "TransactionReceipt":"N\/A", ...}
  // ResultCode "200" only means "the STATUS QUERY succeeded" and comes back
  // 200 for a payment the customer CANCELLED. Reading it as "paid" is what
  // granted Premium to four accounts that never sent a shilling.
  const outcomeCode = d.TransactionCode != null ? String(d.TransactionCode).trim() : "";
  if (receipt && (status === "completed" || outcomeCode === "0")) {
    return { state: "completed", receipt, reason: "" };
  }
  // 1038 ("Failed"/"Unknown error") is real and was missing from this list.
  const failureCodes = ["1", "1032", "1037", "1038"];
  const failedStatuses = [
    "cancelled",
    "canceled",
    "failed",
    "timeout",
    "timed out",
    "expired",
    "rejected",
  ];
  if (failedStatuses.includes(status) || failureCodes.includes(outcomeCode)) {
    // MegaPay spells the human reason ResultDesc; ResponseDescription is the
    // webhook spelling. Read both so the customer sees WHY it failed.
    const reason =
      (typeof d.ResultDesc === "string" && d.ResultDesc.trim()) ||
      (typeof d.ResponseDescription === "string" && d.ResponseDescription.trim()) ||
      (typeof d.TransactionStatus === "string" && d.TransactionStatus.trim()) ||
      "M-Pesa reported the transaction did not complete";
    return { state: "failed", receipt: "", reason };
  }
  return { state: "pending", receipt: "", reason: "" };
}

/** Stamp when the card last asked MegaPay about this row (rate-limit anchor). */
export const _stampStkChecked = internalMutation({
  args: { subscriptionId: v.id("subscriptions"), at: v.number() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.subscriptionId, { stkCheckedAt: args.at });
  },
});

/**
 * CHECK STK STATUS — the payment card's own status check. While the card is
 * waiting it calls this every ~15s; the row flips to completed or failed the
 * moment M-Pesa has an answer, even when the webhook never arrives. Gated to
 * the row's own user, pending rows only, and one live provider call per row
 * per 8s so the card can never hammer MegaPay.
 */
export const checkStkStatus = action({
  args: { subscriptionId: v.id("subscriptions") },
  handler: async (ctx, args) => {
    const empty = { ok: false as const, status: "unknown" as const };
    const userId = await getAuthUserId(ctx);
    if (!userId) return empty;
    const cfg = megapayConfig();
    if (!cfg) return empty;
    const row = await ctx.runQuery(internal.subscriptions._getSubscriptionRow, {
      subscriptionId: args.subscriptionId,
    });
    if (!row || row.userId !== userId) return empty;
    if (row.paymentStatus !== "pending") {
      return { ok: true as const, status: row.paymentStatus };
    }
    if (!row.stkCheckoutRequestID) {
      return { ok: true as const, status: "pending" as const };
    }
    if (Date.now() - (row.stkCheckedAt ?? 0) < 8_000) {
      return { ok: true as const, status: "pending" as const };
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      let data: any = null;
      try {
        const res = await fetch(MEGAPAY_STATUS_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: cfg.apiKey,
            email: cfg.email,
            transaction_request_id: row.stkCheckoutRequestID,
          }),
          signal: controller.signal,
        });
        data = await res.json().catch(() => null);
      } finally {
        clearTimeout(timer);
      }
      await ctx.runMutation(internal.subscriptions._stampStkChecked, {
        subscriptionId: args.subscriptionId,
        at: Date.now(),
      });
      const outcome = classifyStkStatus(data);
      if (outcome.state === "completed") {
        await ctx.runMutation(internal.subscriptions._completeStkRow, {
          subscriptionId: args.subscriptionId,
          receipt: outcome.receipt,
        });
        return { ok: true as const, status: "completed" as const };
      }
      if (outcome.state === "failed") {
        await ctx.runMutation(internal.subscriptions._expireStkRow, {
          subscriptionId: args.subscriptionId,
          reason: outcome.reason,
        });
        return { ok: true as const, status: "failed" as const };
      }
      return { ok: true as const, status: "pending" as const };
    } catch {
      // A network hiccup must not end the wait — the card stays pending and
      // the next tick tries again.
      return { ok: true as const, status: "pending" as const };
    }
  },
});

/**
 * Poll candidates: every pending row that was actually PUSHED (channel stk),
 * including the ones MegaPay accepted without returning a transaction id.
 *
 * Those id-less rows used to be filtered out entirely — invisible to the
 * sweep, never polled AND never expired, so the payment card spun forever
 * and the customer could not start over. They now reach the give-up branch,
 * which closes them honestly (and alerts the owner, since only the statement
 * can tell whether that prompt was actually paid).
 */
export const _pendingStkRows = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("subscriptions")
      .withIndex("by_status_created", (q) => q.eq("paymentStatus", "pending"))
      .order("asc")
      .take(200);
    return rows
      .filter((r) => r.paymentChannel === "stk")
      .map((r) => ({
        _id: r._id,
        stkCheckoutRequestID: r.stkCheckoutRequestID ?? null,
        referenceCode: r.referenceCode ?? null,
        amount: r.amount,
        createdAt: r.createdAt,
      stkPushedAt: r.stkPushedAt ?? r.createdAt,
      }));
  },
});

/** Poll-side completion: trust anchor is the request id only WE could mint. */
export const _completeStkRow = internalMutation({
  args: { subscriptionId: v.id("subscriptions"), receipt: v.string() },
  handler: async (ctx, args) => {
    const s = await ctx.db.get(args.subscriptionId);
    if (!s || s.paymentStatus === "completed") return;
    // Defence in depth at the mutation boundary itself: even a future caller
    // that forgets to normalize cannot hand a placeholder ("N/A" from a
    // dispatched-but-unpaid prompt) to activateSubscription. The row simply
    // stays pending — the owner never loses money to a mis-wired sweep.
    const receipt = normalizeMpesaReceipt(args.receipt);
    if (!receipt) return;
    await activateSubscription(ctx, s, {
      receiptNumber: receipt,
      reviewedBy: "megapay_status_poll",
    });
  },
});

/** Poll-side expiry after the give-up window. */
export const _expireStkRow = internalMutation({
  args: { subscriptionId: v.id("subscriptions"), reason: v.string() },
  handler: async (ctx, args) => {
    const s = await ctx.db.get(args.subscriptionId);
    if (!s || s.paymentStatus !== "pending") return;
    await ctx.db.patch(args.subscriptionId, {
      paymentStatus: "expired",
      failedAt: Date.now(),
      rejectionReason: args.reason.slice(0, 300),
    });
  },
});

/**
 * Close a row whose push we cannot EVER verify: MegaPay accepted the request
 * but returned no transaction id, so its status API has nothing to answer.
 *
 * The row must still be closed — otherwise the card waits forever and the
 * customer cannot start a new payment. But closing it silently would be the
 * dishonest half: if that prompt DID ring and the customer paid, the money is
 * in the Till with no receipt on our side. So the owner gets told to check the
 * statement, with the reference and phone number they need to match it.
 */
export const _expireUnverifiableStkRow = internalMutation({
  args: { subscriptionId: v.id("subscriptions") },
  handler: async (ctx, args) => {
    const s = await ctx.db.get(args.subscriptionId);
    if (!s || s.paymentStatus !== "pending") return;
    const now = Date.now();
    await ctx.db.patch(s._id, {
      paymentStatus: "expired",
      failedAt: now,
      rejectionReason:
        "MegaPay accepted the prompt but returned no transaction id, so the payment could not be verified — nothing was activated.",
    });
    const user = await ctx.db.get(s.userId);
    await ctx.db.insert("adminAlerts", {
      alertType: "payment_pending",
      severity: "warning",
      title: `Check the statement: unverifiable ${planLabelFor(s.plan)} prompt`,
      message:
        `KES ${s.amount} ${planLabelFor(s.plan)} prompt for ${user?.name ?? "a customer"} ` +
        `(${user?.email ?? "no email"}, ${s.mpesaPhoneNumber ?? "no phone"}) came back from MegaPay ` +
        `with no transaction id (reference ${s.referenceCode ?? "—"}). It cannot be auto-verified. ` +
        `If the money is on the statement, approve it in the payment queue; if not, tell the customer to try again.`,
      userId: s.userId,
      email: user?.email ?? "",
      phoneNumber: s.mpesaPhoneNumber,
      relatedAttempts: [],
      isRead: false,
      isResolved: false,
      createdAt: now,
    });
  },
});

/**
 * RECOVERY CANDIDATES — closed STK rows that a REAL charge could still be
 * hiding behind (see paymentRecoveryPolicy.ts for the exact rule).
 *
 * One bounded read of the newest expired rows; the policy decides which few
 * are actually due. Recency ordering matters: a late confirmation arrives
 * minutes-to-hours after the push, not weeks.
 */
export const _expiredStkRows = internalQuery({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const rows = await ctx.db
      .query("subscriptions")
      .withIndex("by_status_created", (q) => q.eq("paymentStatus", "expired"))
      .order("desc")
      .take(100);
    return rows
      .filter((r) =>
        shouldRecoverExpiredPayment(
          {
            paymentStatus: r.paymentStatus,
            paymentChannel: r.paymentChannel ?? null,
            requestId: r.stkCheckoutRequestID ?? null,
            pushedAt: r.stkPushedAt ?? null,
            failedAt: r.failedAt ?? null,
            createdAt: r.createdAt,
            checkedAt: r.stkCheckedAt ?? null,
          },
          now,
        ),
      )
      .slice(0, RECOVERY_MAX_ROWS)
      .map((r) => ({ _id: r._id, referenceCode: r.referenceCode ?? null }));
  },
});

/**
 * THE LATE-PAYMENT NET — the owner's forever-rule, enforced backwards in time.
 *
 * A row the main sweep closed as `expired` is asked about again — at most once
 * every 6 hours, for 7 days — because a prompt can complete after
 * we stopped watching: the network dropped, MegaPay's status API was down for
 * the whole window, or the webhook never landed. If the provider now reports
 * a completed transaction WITH a real receipt, the row goes through
 * `_completeStkRow` — the one completer that carries the receipt gate — so
 * the plan activates exactly as it would have on time, and the customer and
 * the owner both hear about it.
 *
 * It cannot mint a plan: no receipt from the provider means no activation,
 * and the plan write still lives solely inside activateSubscription.
 */
export const recheckExpiredStkPayments = internalAction({
  args: {},
  handler: async (ctx) => {
    const cfg = megapayConfig();
    if (!cfg) return { checked: 0, recovered: 0 };

    const rows = (await ctx.runQuery(internal.subscriptions._expiredStkRows, {})) as Array<{
      _id: any;
      referenceCode: string | null;
    }>;

    let checked = 0;
    let recovered = 0;
    for (const row of rows) {
      // Stamp BEFORE the provider call: a MegaPay outage must not make this
      // row re-ring on every run — the 6-hour gap is honoured either way.
      await ctx.runMutation(internal.subscriptions._stampStkChecked, {
        subscriptionId: row._id,
        at: Date.now(),
      });
      checked += 1;
      try {
        const sub = await ctx.runQuery(internal.subscriptions._getSubscriptionRow, {
          subscriptionId: row._id,
        });
        if (!sub?.stkCheckoutRequestID || sub.paymentStatus === "completed") continue;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15_000);
        let data: any = null;
        try {
          const res = await fetch(MEGAPAY_STATUS_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              api_key: cfg.apiKey,
              email: cfg.email,
              transaction_request_id: sub.stkCheckoutRequestID,
            }),
            signal: controller.signal,
          });
          data = await res.json().catch(() => null);
        } finally {
          clearTimeout(timer);
        }
        const outcome = classifyStkStatus(data);
        if (outcome.state === "completed") {
          await ctx.runMutation(internal.subscriptions._completeStkRow, {
            subscriptionId: row._id,
            receipt: outcome.receipt,
          });
          recovered += 1;
        }
      } catch {
        // One unreachable row must never stop the sweep.
      }
    }
    return { checked, recovered };
  },
});

/**
 * RECEIPT AUDIT — settle every COMPLETED payment whose receipt is a
 * placeholder.
 *
 * History: before the placeholder-receipt fix, MegaPay's dispatch ack ("N/A")
 * counted as proof and some plans were granted on an unpaid prompt. Those rows
 * are still in the table with `mpesaReceiptNumber: "N/A"` and there was no
 * honest way to resolve them: removing a plan could hit a real payer, and
 * leaving it silently meant a free tier that nobody could explain.
 *
 * The provider is the arbiter. Each such row is re-asked once, with its own
 * transaction id:
 *  - a REAL receipt now → it is written onto the row (the plan stays, the
 *    record stops lying about how it was paid);
 *  - an explicit cancellation/failure → the row is marked failed with the
 *    evidence, and the user drops to free ONLY if no other completed,
 *    receipt-backed payment covers them;
 *  - anything inconclusive → the owner gets an alert and NOTHING changes.
 *
 * It cannot grant a plan, and it never removes one on a guess.
 */
export const auditPlaceholderReceipts = internalAction({
  args: {},
  handler: async (ctx) => {
    const cfg = megapayConfig();
    if (!cfg) return { checked: 0, backfilled: 0, revoked: 0 };

    const rows = (await ctx.runQuery(internal.subscriptions._placeholderReceiptRows, {})) as Array<{
      _id: any;
      requestId: string;
    }>;

    let backfilled = 0;
    let revoked = 0;
    for (const row of rows) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15_000);
        let data: any = null;
        try {
          const res = await fetch(MEGAPAY_STATUS_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              api_key: cfg.apiKey,
              email: cfg.email,
              transaction_request_id: row.requestId,
            }),
            signal: controller.signal,
          });
          data = await res.json().catch(() => null);
        } finally {
          clearTimeout(timer);
        }
        const outcome = classifyStkStatus(data);
        const settled = await ctx.runMutation(internal.subscriptions._settlePlaceholderRow, {
          subscriptionId: row._id,
          outcome: outcome.state,
          receipt: outcome.receipt,
          reason: outcome.reason,
        });
        if (settled === "backfilled") backfilled += 1;
        if (settled === "revoked") revoked += 1;
      } catch {
        // One unreachable row must never stop the audit.
      }
    }
    return { checked: rows.length, backfilled, revoked };
  },
});

/** Completed rows whose stored receipt is a placeholder (bounded read). */
export const _placeholderReceiptRows = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("subscriptions")
      .withIndex("by_status_created", (q) => q.eq("paymentStatus", "completed"))
      .order("desc")
      .take(200);
    return rows
      .filter((r) => !normalizeMpesaReceipt(r.mpesaReceiptNumber) && !!r.stkCheckoutRequestID)
      .map((r) => ({ _id: r._id, requestId: r.stkCheckoutRequestID as string }));
  },
});

/**
 * Apply one audit answer. Three outcomes, and only one of them can remove a
 * plan — and only when the provider says the transaction did NOT complete and
 * nothing else receipt-backed covers the user.
 */
export const _settlePlaceholderRow = internalMutation({
  args: {
    subscriptionId: v.id("subscriptions"),
    outcome: v.union(v.literal("completed"), v.literal("failed"), v.literal("pending")),
    receipt: v.string(),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const s = await ctx.db.get(args.subscriptionId);
    if (!s) return "missing" as const;
    const now = Date.now();

    // 1) PROOF FOUND — write the real receipt, keep the plan.
    const receipt = normalizeMpesaReceipt(args.receipt);
    if (args.outcome === "completed" && receipt) {
      await ctx.db.patch(s._id, {
        mpesaReceiptNumber: receipt,
        reviewedBy: "megapay_receipt_audit",
        reviewedAt: now,
      });
      return "backfilled" as const;
    }

    // 2) PROVIDER SAYS IT NEVER COMPLETED — the plan has no money behind it.
    if (args.outcome === "failed") {
      await ctx.db.patch(s._id, {
        paymentStatus: "failed",
        failedAt: now,
        reviewedBy: "receipt_audit",
        reviewedAt: now,
        rejectionReason:
          `MegaPay reports this transaction did not complete (${args.reason || "cancelled/failed"}). ` +
          `The placeholder receipt "${s.mpesaReceiptNumber ?? "N/A"}" never proved payment.` .slice(0, 300),
      });

      // Is the user still covered by a DIFFERENT completed row with a real
      // receipt? If yes this is a stale row, not a free plan — leave them be.
      const siblings = await ctx.db
        .query("subscriptions")
        .withIndex("by_user", (q) => q.eq("userId", s.userId))
        .collect();
      const covered = siblings.some(
        (r) => r._id !== s._id && r.paymentStatus === "completed" && !!normalizeMpesaReceipt(r.mpesaReceiptNumber),
      );
      if (covered) return "revoked" as const;

      await ctx.db.patch(s.userId, {
        subscriptionPlan: "free",
        subscriptionStartedAt: undefined,
        subscriptionExpiresAt: undefined,
      });
      const user = await ctx.db.get(s.userId);
      await ctx.db.insert("adminAlerts", {
        alertType: "payment_pending",
        severity: "warning",
        title: `Placeholder receipt revoked — ${planLabelFor(s.plan)} plan ended`,
        message:
          `MegaPay reports reference ${s.referenceCode ?? "—"} (KES ${s.amount}, ${s.mpesaPhoneNumber ?? "no phone"}) ` +
          `did not complete: ${args.reason || "cancelled/failed"}. The plan that the "N/A" receipt had granted ` +
          `was removed for ${user?.name ?? "the customer"}${user?.email ? ` (${user.email})` : ""}. ` +
          `No other receipt-backed payment covers this account.`,
        userId: s.userId,
        email: user?.email ?? "",
        phoneNumber: s.mpesaPhoneNumber,
        relatedAttempts: [],
        isRead: false,
        isResolved: false,
        createdAt: now,
      });
      return "revoked" as const;
    }

    // 3) NO ANSWER YET — never guess. Surface it to the owner once.
    const user = await ctx.db.get(s.userId);
    await ctx.db.insert("adminAlerts", {
      alertType: "payment_pending",
      severity: "info",
      title: `Verify on the statement: ${planLabelFor(s.plan)} with no receipt`,
      message:
        `Reference ${s.referenceCode ?? "—"} (KES ${s.amount}, ${s.mpesaPhoneNumber ?? "no phone"}) was activated ` +
        `with a placeholder receipt and MegaPay has not confirmed it yet. Nothing was changed — check the M-Pesa ` +
        `statement for ${user?.name ?? "this customer"}.`,
      userId: s.userId,
      email: user?.email ?? "",
      phoneNumber: s.mpesaPhoneNumber,
      relatedAttempts: [],
      isRead: false,
      isResolved: false,
      createdAt: now,
    });
    return "flagged" as const;
  },
});

/**
 * STK OUTCOME — what actually happened to the push? The payment card reads
 * this reactively so the distributor always gets a real answer:
 *  - "completed" → paid, with the M-Pesa receipt number.
 *  - "failed" / "expired" → the transaction did NOT go through, with the
 *    reason (cancelled, insufficient funds, timed out, never confirmed).
 *  - "pending" → the prompt is still on the phone.
 * Ownership: only the row's own user may read it — someone else's id gets
 * the same "unknown" answer as a missing row, on purpose.
 */
export const getStkOutcome = query({
  args: { subscriptionId: v.id("subscriptions") },
  handler: async (ctx, args) => {
    const empty = {
      status: "unknown" as const,
      amount: null,
      plan: null,
      receiptNumber: null,
      rejectionReason: null,
    };
    const userId = await getAuthUserId(ctx);
    if (!userId) return empty;
    const s = await ctx.db.get(args.subscriptionId);
    if (!s || s.userId !== userId) return empty;
    return {
      status: s.paymentStatus,
      amount: s.amount,
      plan: s.plan,
      receiptNumber: s.mpesaReceiptNumber ?? null,
      rejectionReason: s.rejectionReason ?? null,
    };
  },
});

/**
 * FRIENDLY STK FAILURE — turn the provider's raw rejection text (or the
 * sweep's expiry reason) into one calm sentence the distributor can act on.
 * The money answer is always stated plainly: a cancelled/failed prompt
 * charged nothing.
 */
export function friendlyStkFailure(reason: string | null | undefined): string {
  const r = (reason ?? "").toLowerCase();
  if (r.includes("cancel")) return "You cancelled the M-Pesa prompt — no money left your phone.";
  if (r.includes("insufficient")) return "There wasn't enough M-Pesa balance for this payment. Top up and try again.";
  if (r.includes("timeout") || r.includes("timed out")) return "The prompt timed out before your PIN was entered — no money left your phone.";
  if (r.includes("mismatch")) return "The amount M-Pesa confirmed did not match the plan price, so nothing was activated.";
  if (!r) return "The M-Pesa transaction did not go through — no money left your phone.";
  return `The M-Pesa transaction did not go through — no money left your phone. (${reason})`;
}

/**
 * Get user's payment history.
 */
export const getPaymentHistory = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    // ELASTIC: newest 100 rows for the history view.
    return await ctx.db
      .query("subscriptions")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(100);
  },
});

/**
 * Cron: Check for users whose trial ended and generate weekly report.
 * Called daily at 9:00 AM UTC.
 */
export const cronCheckTrialEnds = internalMutation({
  args: {
    // Page-walk state. The cron starts with none; each page schedules the next.
    cursor: v.optional(v.id("users")),
    sent: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const TRIAL_DURATION = 7 * 24 * 60 * 60 * 1000;

    // Paged, not `collect()`: this runs daily and one unbounded read is a read
    // that fails outright once the deployment grows. Same self-scheduling
    // page walk as the subscription guardian.
    const PAGE = 200;
    const allUsers = args.cursor
      ? await ctx.db
          .query("users")
          .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
          .order("asc")
          .take(PAGE)
      : await ctx.db.query("users").order("asc").take(PAGE);
    let reportsSent = args.sent ?? 0;

    for (const user of allUsers) {
      if (!user.trialStartedAt || user.trialReportSent) continue;

      const trialEnd = user.trialStartedAt + TRIAL_DURATION;

      // ─── STILL INSIDE THE TRIAL: NOTHING HAS ENDED YET. ───
      // This runs daily over EVERY user, so an active trial must leave the
      // flag alone — its report belongs to the day the trial actually ends.
      // (Checking the paid-plan guard before this line stamped active trials
      // as "reported" on day 1, which suppressed the real end-of-trial report
      // for everyone.)
      if (now < trialEnd) continue;

      // ─── NEVER SEND "YOUR TRIAL ENDED — CHOOSE A PLAN" TO A PAYING
      // CUSTOMER (owner: "make sure the whatsapp report is making sense even
      // after a free trial ends"). Someone who upgraded on day 2 still has a
      // trialStartedAt, so on day 7 this cron used to send the trial-end pitch
      // to a customer who had already paid — telling them their trial was
      // over and to pick a plan they already own. The paid-upgrade message is
      // their confirmation; this one must never fire for them. Stamp the flag
      // so it can never arrive late either. Only PAID plans can reach this
      // line: the trial itself is no longer active once `now >= trialEnd`.
      if (resolveTier(user) !== "free") {
        await ctx.db.patch(user._id, { trialReportSent: true });
        continue;
      }

      // Check if the trial just ended — a WHOLE WEEK of grace, not 24 hours.
      // The daily 09:00 UTC run normally catches it immediately, but a deploy
      // boundary or a day of downtime used to skip the report FOREVER (the
      // user then sat on free with no message at all). The flag below still
      // guarantees exactly one trial-end report per account.
      if (now >= trialEnd && now < trialEnd + 7 * 24 * 60 * 60 * 1000) {
        // REAL ANALYTICS, ONE SOURCE (trialReport.ts): posts that actually
        // went live inside the trial window plus the real conversations those
        // posts started. No estimates — a trial that produced nothing says so.
        const trialStartedAt = user.trialStartedAt;
        const [posts, trialLeads] = await Promise.all([
          ctx.db
            .query("posts")
            .withIndex("by_user", (q) => q.eq("userId", user._id))
            .collect(),
          ctx.db
            .query("leads")
            .withIndex("by_user", (q) => q.eq("userId", user._id))
            .collect(),
        ]);

        const stats = buildTrialStats(
          posts,
          trialLeads.map((l) => ({
            createdAt: l.createdAt,
            status: l.status,
            intentLevel: l.intentLevel,
          })),
          { start: trialStartedAt, end: trialEnd },
        );

        // The message IS the report: real numbers, what stops today, and the
        // pay-now CTA into the Chamber (/chamber).
        const reportText = buildTrialEndMessage({
          name: user.name,
          trialStartedAt,
          trialEndedAt: trialEnd,
          stats,
          prices: { basic: PLAN_PRICES.basic, premium: PLAN_PRICES.premium },
          chamberUrl: chamberUrl(process.env.SITE_URL),
        });

        // Save report to database
        const hasWhatsapp = !!user.whatsappNumber;
        await ctx.db.insert("weeklyReports", {
          userId: user._id,
          weekStart: user.trialStartedAt,
          reportText,
          sentViaWhatsApp: hasWhatsapp,
        });

        // Send trial-end report via the Baileys bridge if user has a number
        if (hasWhatsapp) {
          ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp, {
            to: user.whatsappNumber!,
            body: reportText,
          });
        }

        // Mark trial as ended and report sent. The stamp is the TRIAL'S REAL
        // END, not "when the cron happened to notice" — the backfill window is
        // seven days wide, so a late run must not move the date the account
        // shows (and the Growth Meter window anchors on it).
        await ctx.db.patch(user._id, {
          trialEndedAt: trialEnd,
          trialReportSent: true,
          subscriptionPlan: "free", // Fall back to free plan
        });

        // Lock their store + deactivate OpenReply campaigns (trial → free).
        try {
          await ctx.scheduler.runAfter(0, internal.storeAI.syncOpenReplyCampaigns, { userId: user._id });
        } catch (lockError) {
          console.error("OpenReply trial-end sync failed:", lockError);
        }

        reportsSent++;
      }
    }

        // A full page means there is more: schedule the next slice rather than
    // reading the rest in this transaction.
    const last = allUsers[allUsers.length - 1];
    if (allUsers.length === PAGE && last) {
      await ctx.scheduler.runAfter(0, internal.subscriptions.cronCheckTrialEnds, {
        cursor: last._id,
        sent: reportsSent,
      });
    }

    return { processed: allUsers.length, reportsSent, morePending: allUsers.length === PAGE };
  },
});

/**
 * Cron: Check for expired subscriptions and downgrade to free.
 * Called daily at 10:00 AM UTC.
 */
export const cronCheckSubscriptionExpiry = internalMutation({
  // Paged, not collect(): one unbounded read over every subscriber fails
  // outright once the customer base grows — and a failed expiry cron means
  // expired users keep paid features forever, for free. Same self-scheduling
  // page walk as cronCheckTrialEnds above.
  args: {
    cursor: v.optional(v.id("users")),
    downgradedSoFar: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const PAGE = 200;

    // WALK by_id ACROSS ALL USERS (the trial cron's proven pattern). The
    // earlier attempt paged per-plan with a cursor inside the by_plan index:
    // a cursor minted from one plan's page does not resume correctly for the
    // other, which could SKIP expired users — the exact "free Premium
    // forever" failure this cron exists to prevent. One by_id walk, plan
    // filtered in memory, is unskippable by construction.
    const allUsers = args.cursor
      ? await ctx.db
          .query("users")
          .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
          .order("asc")
          .take(PAGE)
      : await ctx.db.query("users").order("asc").take(PAGE);
    const allSubscribedUsers = allUsers.filter(
      (u) => u.subscriptionPlan === "basic" || u.subscriptionPlan === "premium",
    );

    let downgraded = args.downgradedSoFar ?? 0;

    for (const user of allSubscribedUsers) {
      if (user.subscriptionExpiresAt && now >= user.subscriptionExpiresAt) {
        // Subscription expired - downgrade to free. (Patching undefined
        // DELETES the field in Convex — exactly what we want here: the user
        // returns to a clean free state.)
        await ctx.db.patch(user._id, {
          subscriptionPlan: "free",
          subscriptionStartedAt: undefined,
          subscriptionExpiresAt: undefined,
        });

        // Update agent status to reflect the downgrade
        const agentStatus = await ctx.db
          .query("agentStatus")
          .withIndex("by_user", (q) => q.eq("userId", user._id))
          .first();

        if (agentStatus) {
          await ctx.db.patch(agentStatus._id, {
            agentMessage: "Your subscription has expired. Your agent is now on the Free plan with limited posting. Subscribe to restore full features.",
            lastCheckedAt: now,
          });
        }

        // Store lock: premium expiry closes the store and deactivates campaigns.
        try {
          await ctx.scheduler.runAfter(0, internal.storeAI.syncOpenReplyCampaigns, { userId: user._id });
        } catch (lockError) {
          console.error("OpenReply expiry sync failed:", lockError);
        }

        downgraded++;
      }
    }

    // A full page means there is more: schedule the next slice rather than
    // reading the rest in this transaction. The cursor is the LAST USER SEEN
    // in the by_id walk — resumable by construction.
    const last = allUsers[allUsers.length - 1];
    if (allUsers.length === PAGE && last) {
      await ctx.scheduler.runAfter(0, internal.subscriptions.cronCheckSubscriptionExpiry, {
        cursor: last._id,
        downgradedSoFar: downgraded,
      });
      return { downgraded, morePending: true };
    }

    return { downgraded, morePending: false };
  },
});
