 
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { query, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";

/**
 * AI SUBSCRIPTION GUARDIAN
 * 
 * This system works 24/7 behind the scenes to:
 * 1. Enforce plan limits (posts per day, video access, auto-reply access)
 * 2. Detect and degrade expired trials/subscriptions
 * 3. Send polite WhatsApp notices when degraded
 * 4. Prevent plan mixing (never give features users didn't pay for)
 * 5. Scale to handle 100K+ accounts
 * 
 * Plan Rules:
 * - Free: 1 photo post/day, Facebook only, no auto-reply, no video
 * - Trial (7 days): 3 VIDEO REELS/day on each of FB + IG, plus 2 stories
 * - Basic (30 days): 3 VIDEO REELS/day on each of FB + IG, plus 2 stories
 * - Premium (30 days): 8 videos + 5 photo posts + 3 stories on all platforms
 *
 * Basic and Trial post VIDEOS (owner's rule) — the difference between them and
 * Premium is TikTok, the third story and volume, never photo-vs-video.
 */

// Plan feature matrix.
//
// The DAILY LIMIT IS NOT WRITTEN HERE. It is derived from postPlanner's
// PLAN_MATRIX — the same slot list the scheduler and the publish-time gate
// use — so a plan can never be capped at 3 in one file and 13 in another.
// This file used to hardcode free 2 / trial 3 / basic 3 / premium 3, which
// contradicted the scheduler (1 / 6 / 13) and the dashboard the customer
// reads. One number, one place: slotsForTier(tier).length.

import { slotsForTier, type PostTier } from "./postPlanner";
import { resolveTier } from "./miniAi";
import { buildTrialEndMessage, buildTrialStats, chamberUrl } from "./trialReport";
import { PLAN_PRICES } from "./subscriptions";
/**
 * Posts per day, read off the scheduler's own slot list.
 *
 * Trial is deliberately BASIC's allowance: a trial is "try Basic", and Basic
 * is what they would be signing up for.
 */
export const DAILY_POST_LIMIT = {
  free: slotsForTier("free").length,
  trial: slotsForTier("basic").length,
  basic: slotsForTier("basic").length,
  premium: slotsForTier("premium").length,
} as const satisfies Record<PostTier | "trial", number>;

export const PLAN_FEATURES = {
  free: {
    dailyPostLimit: DAILY_POST_LIMIT.free,
    postType: "photo" as const,
    platforms: 1,
    autoReply: false,
    videoAccess: false,
    hashtagAnalytics: false,
    leadTracking: false,
    whatsappReports: false,
  },
  // TRIAL and BASIC post VIDEO REELS (owner's rule: 3 videos a day on
  // Facebook and Instagram at 9AM, 1PM and 7PM). videoAccess was `false` here,
  // which contradicted the plan matrix — the guardian's own `create_video`
  // action refused the tier that the scheduler posts videos for. What Premium
  // adds is TikTok, stories and volume, never the right to post a video.
  trial: {
    dailyPostLimit: DAILY_POST_LIMIT.trial,
    postType: "video" as const,
    platforms: 3,
    autoReply: true,
    videoAccess: true,
    hashtagAnalytics: true,
    leadTracking: true,
    whatsappReports: true,
  },
  basic: {
    dailyPostLimit: DAILY_POST_LIMIT.basic,
    postType: "video" as const,
    platforms: 3,
    autoReply: true,
    videoAccess: true,
    hashtagAnalytics: true,
    leadTracking: true,
    whatsappReports: true,
  },
  premium: {
    dailyPostLimit: DAILY_POST_LIMIT.premium,
    postType: "video" as const,
    platforms: 3,
    autoReply: true,
    videoAccess: true,
    hashtagAnalytics: true,
    leadTracking: true,
    whatsappReports: true,
  },
} as const;

/**
 * Get the current effective plan and features for a user
 * This is the SINGLE SOURCE OF TRUTH for what a user can access
 */
export const getUserPlanStatus = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return null;

    const now = Date.now();
    const plan = user.subscriptionPlan || "free";

    // Check trial status
    const isTrialActive =
      user.trialStartedAt &&
      !user.trialEndedAt &&
      now < user.trialStartedAt + 7 * 24 * 60 * 60 * 1000;

    // Check subscription status
    const isSubscriptionActive =
      user.subscriptionExpiresAt && now < user.subscriptionExpiresAt;

    // Determine effective plan
    let effectivePlan: "free" | "trial" | "basic" | "premium" = "free";

    if (isTrialActive) {
      effectivePlan = "trial";
    } else if (isSubscriptionActive && plan === "basic") {
      effectivePlan = "basic";
    } else if (isSubscriptionActive && plan === "premium") {
      effectivePlan = "premium";
    }

    // Get features for this plan
    const features = PLAN_FEATURES[effectivePlan];

    // Calculate days remaining
    let daysRemaining = 0;
    if (isTrialActive) {
      daysRemaining = Math.ceil(
        (user.trialStartedAt! + 7 * 24 * 60 * 60 * 1000 - now) / (24 * 60 * 60 * 1000)
      );
    } else if (isSubscriptionActive) {
      daysRemaining = Math.ceil(
        (user.subscriptionExpiresAt! - now) / (24 * 60 * 60 * 1000)
      );
    }

    // Check post count today
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayPosts = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const postsToday = todayPosts.filter(
      (p) => p._creationTime >= todayStart.getTime()
    ).length;

    return {
      userId: args.userId,
      effectivePlan,
      originalPlan: plan,
      isTrialActive: !!isTrialActive,
      isSubscriptionActive: !!isSubscriptionActive,
      daysRemaining,
      postsToday,
      canPostToday: postsToday < features.dailyPostLimit,
      postsRemaining: Math.max(0, features.dailyPostLimit - postsToday),
      ...features,
    };
  },
});

/**
 * Check if a user can perform a specific action
 * This is called BEFORE any action to enforce plan limits
 */
/** Internal: server-side plan permission check. */
export const checkPlanPermission = internalQuery({
  args: {
    userId: v.id("users"),
    action: v.union(
      v.literal("create_post"),
      v.literal("create_video"),
      v.literal("auto_reply"),
      v.literal("hashtag_analytics"),
      v.literal("lead_tracking"),
      v.literal("whatsapp_report")
    ),
  },
  handler: async (ctx, args) => {
    // Inline plan resolution to avoid circular reference with internalQuery
    const user = await ctx.db.get(args.userId);
    if (!user) return { allowed: false, reason: "User not found" };

    const now = Date.now();
    const plan = user.subscriptionPlan || "free";
    const isTrialActive = !!user.trialStartedAt && !user.trialEndedAt && now < user.trialStartedAt + 7 * 24 * 60 * 60 * 1000;
    const isSubscriptionActive = !!user.subscriptionExpiresAt && now < user.subscriptionExpiresAt;

    let effectivePlan: "free" | "trial" | "basic" | "premium" = "free";
    if (isTrialActive) effectivePlan = "trial";
    else if (isSubscriptionActive && plan === "basic") effectivePlan = "basic";
    else if (isSubscriptionActive && plan === "premium") effectivePlan = "premium";

    // Check post count today
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayPosts = await ctx.db
      .query("posts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const postsToday = todayPosts.filter(
      (p) => p._creationTime >= todayStart.getTime()
    ).length;
    const dailyPostLimit = PLAN_FEATURES[effectivePlan].dailyPostLimit;

    const planStatus = {
      ...PLAN_FEATURES[effectivePlan],
      effectivePlan,
      isTrialActive,
      isSubscriptionActive,
      postsToday,
      canPostToday: postsToday < dailyPostLimit,
      postsRemaining: Math.max(0, dailyPostLimit - postsToday),
    };

    if (!isTrialActive && !isSubscriptionActive && effectivePlan === "free") {
      return {
        allowed: false,
        reason: "Your plan has expired. Please upgrade to continue using this feature.",
        needsUpgrade: true,
        currentPlan: effectivePlan,
      };
    }

    // Check specific action
    switch (args.action) {
      case "create_post":
        if (!planStatus.canPostToday) {
          return {
            allowed: false,
            reason: `You've reached your daily limit of ${planStatus.dailyPostLimit} posts. ${planStatus.effectivePlan === "trial" ? "Upgrade to Basic or Premium for more!" : "Try again tomorrow."}`,
            postsRemaining: 0,
            dailyLimit: planStatus.dailyPostLimit,
          };
        }
        return { allowed: true, postsRemaining: planStatus.postsRemaining };

      case "create_video":
        if (!planStatus.videoAccess) {
          return {
            allowed: false,
            reason: "Video posting is only available on Premium plan. Upgrade to Premium to unlock AI video posts!",
            needsUpgrade: true,
            requiredPlan: "premium",
          };
        }
        return { allowed: true };

      case "auto_reply":
        if (!planStatus.autoReply) {
          return {
            allowed: false,
            reason: "Auto-reply is only available on Basic plan or higher. Upgrade to access this feature!",
            needsUpgrade: true,
          };
        }
        return { allowed: true };

      case "hashtag_analytics":
        if (!planStatus.hashtagAnalytics) {
          return {
            allowed: false,
            reason: "Hashtag analytics requires Basic plan or higher.",
            needsUpgrade: true,
          };
        }
        return { allowed: true };

      case "lead_tracking":
        if (!planStatus.leadTracking) {
          return {
            allowed: false,
            reason: "Lead tracking requires Basic plan or higher.",
            needsUpgrade: true,
          };
        }
        return { allowed: true };

      case "whatsapp_report":
        if (!planStatus.whatsappReports) {
          return {
            allowed: false,
            reason: "Weekly WhatsApp reports require Basic plan or higher.",
            needsUpgrade: true,
          };
        }
        return { allowed: true };

      default:
        return { allowed: false, reason: "Unknown action" };
    }
  },
});

/**
 * CRON: Daily subscription guardian check
 * Runs every hour to:
 * 1. Find users whose trial/subscription just expired
 * 2. Degrade them to free plan
 * 3. Send polite WhatsApp notification
 * 4. Log the degradation for audit trail
 */
export const cronEnforceSubscriptions = internalMutation({
  args: {
    // Self-scheduling page walk, exactly like leads.autoConvertPage. The cron
    // starts with no cursor; each run takes a page and, if the page was full,
    // schedules the next one. Reading every user in one query worked at a few
    // hundred accounts and fails outright at a few thousand — and this job
    // decides who is still subscribed, so it must not be the thing that breaks.
    cursor: v.optional(v.id("users")),
    processed: v.optional(v.number()),
    degraded: v.optional(v.number()),
    renewed: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const PAGE = 200;
    const page = args.cursor
      ? await ctx.db
          .query("users")
          .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
          .order("asc")
          .take(PAGE)
      : await ctx.db.query("users").order("asc").take(PAGE);

    // Carry the running totals across pages so the final page reports the whole
    // run rather than just its own slice.
    let degradedCount = args.degraded ?? 0;
    const renewedCount = args.renewed ?? 0;

    const users = page;

    // MINI AI: provision/refresh each user's agent right before their
    // lifecycle notice dispatches through the tier guard.
    const ensure = async (userId: Id<"users">) => {
      await ctx.runMutation(internal.miniAi.ensureAgent, { userId });
    };

    for (const user of users) {
      // Skip if no subscription data
      if (!user.subscriptionPlan && !user.trialStartedAt) continue;

      const plan = user.subscriptionPlan || "free";

      // Check trial expiry
      if (user.trialStartedAt && !user.trialEndedAt) {
        const trialEnd = user.trialStartedAt + 7 * 24 * 60 * 60 * 1000;
        // A CUSTOMER WHO PAID DURING THE TRIAL IS NEVER DOWNGRADED BY THE
        // CLOCK. activateSubscription normally stamps trialEndedAt; this is the
        // backstop for records written before that, so the expiry sweep can
        // only close the trial clock — never take a paid plan away.
        if (now >= trialEnd && resolveTier(user, now) !== "free") {
          await ctx.db.patch(user._id, { trialEndedAt: now });
        } else if (now >= trialEnd) {
          // ─── ONE MESSAGE, REAL NUMBERS, PAY NOW (owner's rule: “after the
          // trial ends they get a real message with real statistics and real
          // analytics and a CTA to pay immediately”).
          //
          // This used to send a generic "your trial ended, upgrade anytime"
          // note that promised a report arriving later, while the daily cron
          // sent a second message with only posts/views. The distributor now
          // gets ONE message the hour the trial ends: the real scorecard of
          // their seven days (posts, views, likes & comments, WhatsApp clicks,
          // customer conversations, platforms) and the Chamber link. The daily
          // cron stays as the backfill; `trialReportSent` makes it exactly once.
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
            { start: user.trialStartedAt, end: trialEnd },
          );

          // THE SMART ASK (owner's rule): the trial just ended — exactly
          // 7 days of real use. This is the moment a rating is both earned
          // and honest, so the report closes with the one-per-account Growth
          // Meter invitation. appRatings still enforces every rule server-side;
          // this line only invites.
          const growthInvite =
            `One more thing — you've now been with us a full week, so your Growth Meter is unlocked: ONE honest rating of Sumasales, from you, for everyone who comes after you. 20 seconds:\nhttps://sumasales.co.ke/rate 🌱`;

          const reportText = buildTrialEndMessage({
            name: user.name,
            trialStartedAt: user.trialStartedAt,
            trialEndedAt: trialEnd,
            stats,
            prices: { basic: PLAN_PRICES.basic, premium: PLAN_PRICES.premium },
            chamberUrl: chamberUrl(process.env.SITE_URL),
            extraNote: growthInvite,
          });

          const hasWhatsapp = !!user.whatsappNumber;
          // No number = the in-app report is the delivery lane; still done.
          let delivered = !hasWhatsapp;

          if (hasWhatsapp) {
            await ensure(user._id);
            try {
              // Trial just ended → the user IS free right now: guard at "free".
              await ctx.runMutation(internal.miniAi.sendForAgent, {
                userId: user._id,
                kind: "trial_end_report",
                audience: "free",
                to: user.whatsappNumber!,
                body: reportText,
              });
              delivered = true;
            } catch (sendError) {
              // Leave the flag unset so the daily backfill retries the send
              // instead of losing the report forever.
              console.error(
                `[trial-end] report send failed for user ${user._id}:`,
                sendError instanceof Error ? sendError.message : sendError,
              );
            }
          }

          // Trial expired - degrade to free. The report flag is stamped only
          // when it was actually delivered (or there was no number to send to).
          await ctx.db.patch(user._id, {
            trialEndedAt: now,
            subscriptionPlan: "free",
            ...(delivered ? { trialReportSent: true } : {}),
          });

          if (delivered) {
            await ctx.db.insert("weeklyReports", {
              userId: user._id,
              weekStart: user.trialStartedAt,
              reportText,
              sentViaWhatsApp: hasWhatsapp,
              sentAt: now,
            });

            // The trial just ended: lock their store and deactivate OpenReply
            // campaigns. The daily report cron used to do this, but it skips
            // users this guard already reported — so it has to happen here.
            try {
              await ctx.scheduler.runAfter(
                0,
                internal.storeAI.syncOpenReplyCampaigns,
                { userId: user._id },
              );
            } catch (lockError) {
              console.error("OpenReply trial-end sync failed:", lockError);
            }
          }

          // Log degradation
          await ctx.db.insert("subscriptionLogs", {
            userId: user._id,
            action: "trial_expired",
            previousPlan: "trial",
            newPlan: "free",
            timestamp: now,
            reason: "Trial period ended after 7 days",
          });

          degradedCount++;
        }
      }

      // Check subscription expiry
      if (user.subscriptionExpiresAt && now >= user.subscriptionExpiresAt) {
        // Subscription expired - degrade to free
        const previousPlan = plan;
        await ctx.db.patch(user._id, {
          subscriptionPlan: "free",
          subscriptionExpiresAt: undefined,
        });

        // Send degradation notice
        if (user.whatsappNumber) {
          const planName = previousPlan === "premium" ? "Premium" : "Basic";
          await ensure(user._id);
          // Subscription JUST degraded to free — the notice is free-audience
          // content ("your account has been moved to Free"), guarded as such.
          await ctx.runMutation(internal.miniAi.sendForAgent, {
            userId: user._id,
            kind: "subscription_expired_notice",
            audience: "free",
            to: user.whatsappNumber,
            body: `Hi ${user.name || "there"}! 👋

Your ${planName} plan has expired.

Your account has been moved to our Free plan. You can continue with 1 post per day.

When you're ready to get back to ${planName}, we're here:
✅ ${previousPlan === "premium" ? "Photos AND videos every day on Facebook, Instagram AND TikTok" : "3 video reels a day at 9AM, 1PM and 7PM — posted to Facebook AND Instagram"}
✅ Auto-reply to comments
✅ ${previousPlan === "premium" ? "Daily stories and reels" : "Weekly WhatsApp reports"}

Renew anytime from your dashboard:
https://sumasales.co.ke/chamber

Thank you for being part of Sumasales! 🙏`,
          });
        }

        // Log degradation
        await ctx.db.insert("subscriptionLogs", {
          userId: user._id,
          action: "subscription_expired",
          previousPlan: plan,
          newPlan: "free",
          timestamp: now,
          reason: "30-day subscription period ended",
        });

        degradedCount++;
      }

      // Check for users approaching expiry (3 days warning)
      if (user.subscriptionExpiresAt) {
        const threeDaysFromNow = now + 3 * 24 * 60 * 60 * 1000;
        if (
          now < user.subscriptionExpiresAt &&
          user.subscriptionExpiresAt <= threeDaysFromNow
        ) {
          // Send reminder if not already sent
          const recentLogs = await ctx.db
            .query("subscriptionLogs")
            .withIndex("by_user", (q) => q.eq("userId", user._id))
            .collect();
          
          const recentReminder = recentLogs.find(
            (l) =>
              l.action === "expiry_warning" &&
              l.timestamp > now - 24 * 60 * 60 * 1000
          );

          if (!recentReminder && user.whatsappNumber) {
            const daysLeft = Math.ceil(
              (user.subscriptionExpiresAt - now) / (24 * 60 * 60 * 1000)
            );
            const planName = plan === "premium" ? "Premium" : "Basic";

            await ensure(user._id);
            // Expiry warning goes to a STILL-PAID user: guard at their plan.
            await ctx.runMutation(internal.miniAi.sendForAgent, {
              userId: user._id,
              kind: "expiry_warning",
              audience: plan === "premium" ? "premium" : "basic",
              to: user.whatsappNumber,
              body: `Hi ${user.name || "there"}! ⏰

Your ${planName} plan expires in ${daysLeft} day${daysLeft === 1 ? "" : "s"}.

To keep your features:
✅ ${plan === "premium" ? "Photos AND videos every day on Facebook, Instagram AND TikTok" : "3 video reels a day at 9AM, 1PM and 7PM — posted to Facebook AND Instagram"}
✅ Auto-reply to comments
✅ ${plan === "premium" ? "Daily stories and reels" : "Weekly WhatsApp reports"}

Renew now from your dashboard:
https://sumasales.co.ke/chamber

Don't lose your progress! 📈`,
            });

            await ctx.db.insert("subscriptionLogs", {
              userId: user._id,
              action: "expiry_warning",
              previousPlan: plan,
              newPlan: plan,
              timestamp: now,
              reason: `${daysLeft} days remaining - reminder sent`,
            });
          }
        }
      }
    }

    // A full page means there is probably more: hand the next slice to the
    // scheduler rather than reading the rest in this transaction. A partial
    // page is the end of the walk.
    const last = users[users.length - 1];
    const hasMore = users.length === PAGE;
    if (hasMore && last) {
      await ctx.scheduler.runAfter(0, internal.subscriptionGuardian.cronEnforceSubscriptions, {
        cursor: last._id,
        processed: (args.processed ?? 0) + users.length,
        degraded: degradedCount,
        renewed: renewedCount,
      });
    }

    return {
      scanned: (args.processed ?? 0) + users.length,
      degraded: degradedCount,
      renewed: renewedCount,
      morePending: hasMore,
      timestamp: now,
    };
  },
});

/**
 * Get subscription audit log for a user
 */
/** Internal: subscription audit trail is server-side only. */
export const getSubscriptionLogs = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("subscriptionLogs")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(50);
  },
});

/**
 * Get all subscription stats for admin dashboard
 */
export const getSubscriptionStats = query({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const users = await ctx.db.query("users").collect();

    let freeCount = 0;
    let trialCount = 0;
    let basicCount = 0;
    let premiumCount = 0;
    let expiredCount = 0;

    for (const user of users) {
      const plan = user.subscriptionPlan || "free";
      const isTrialActive =
        user.trialStartedAt &&
        !user.trialEndedAt &&
        now < user.trialStartedAt + 7 * 24 * 60 * 60 * 1000;
      const isSubscriptionActive =
        user.subscriptionExpiresAt && now < user.subscriptionExpiresAt;

      if (isTrialActive) {
        trialCount++;
      } else if (isSubscriptionActive && plan === "basic") {
        basicCount++;
      } else if (isSubscriptionActive && plan === "premium") {
        premiumCount++;
      } else if (plan === "free") {
        freeCount++;
      } else {
        expiredCount++;
      }
    }

    return {
      total: users.length,
      free: freeCount,
      trial: trialCount,
      basic: basicCount,
      premium: premiumCount,
      expired: expiredCount,
      revenue: basicCount * 999 + premiumCount * 2999,
    };
  },
});
