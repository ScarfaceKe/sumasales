import { v } from "convex/values";
import { query, mutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireAdminPassword, verifyAdminPassword } from "./adminAuth";

/**
 * Reactive admin queries must NEVER throw on a missing/invalid password —
 * a stale cached frontend bundle can call them without the argument, and a
 * thrown error crashes the whole page via Convex's render-time error. Instead
 * they silently return empty data until the correct password is supplied.
 * (Mutations keep the strict throw — their errors surface as toasts.)
 */
async function adminQueryGuard(
  adminPassword: unknown
): Promise<boolean> {
  return (
    typeof adminPassword === "string" && (await verifyAdminPassword(adminPassword))
  );
}

// Maximum trial attempts before auto-ban
const MAX_TRIAL_ATTEMPTS = 2; // 2 attempts allowed, 3rd triggers ban
const HIGH_RISK_THRESHOLD = 50; // Risk score threshold for warnings
const BAN_RISK_THRESHOLD = 80; // Risk score that triggers auto-ban

/**
 * Record a trial attempt and check for abuse.
 * Called when a user starts a trial.
 */
export const recordTrialAttempt = mutation({
  args: {
    ipAddress: v.string(),
    phoneNumber: v.optional(v.string()),
    deviceFingerprint: v.optional(v.string()),
    userAgent: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const user = await ctx.db.get(userId);
    if (!user) throw new Error("User not found");

    const email = user.email || "";
    const now = Date.now();

    // Check if user is already banned
    const bannedUser = await ctx.db
      .query("bannedUsers")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();

    if (bannedUser) {
      throw new Error(
        "Your account has been suspended due to suspicious activity. Contact support."
      );
    }

    // Check if IP is banned
    const bannedByIP = await ctx.db
      .query("bannedUsers")
      .withIndex("by_ip", (q) => q.eq("ipAddress", args.ipAddress))
      .first();

    if (bannedByIP) {
      // Also ban this new account
      await ctx.db.insert("bannedUsers", {
        userId,
        email,
        ipAddress: args.ipAddress,
        phoneNumber: args.phoneNumber,
        deviceFingerprint: args.deviceFingerprint,
        banReason: `IP address ${args.ipAddress} was previously banned for trial abuse`,
        banType: "trial_abuse",
        trialAttemptsUsed: 0,
        bannedBy: "system",
        bannedAt: now,
        isAppealed: false,
      });

      throw new Error(
        "This device has been flagged for suspicious activity. Contact support."
      );
    }

    // Check if phone is banned
    if (args.phoneNumber) {
      const bannedByPhone = await ctx.db
        .query("bannedUsers")
        .withIndex("by_phone", (q) => q.eq("phoneNumber", args.phoneNumber))
        .first();

      if (bannedByPhone) {
        await ctx.db.insert("bannedUsers", {
          userId,
          email,
          ipAddress: args.ipAddress,
          phoneNumber: args.phoneNumber,
          deviceFingerprint: args.deviceFingerprint,
          banReason: `Phone number ${args.phoneNumber} was previously banned for trial abuse`,
          banType: "trial_abuse",
          trialAttemptsUsed: 0,
          bannedBy: "system",
          bannedAt: now,
          isAppealed: false,
        });

        throw new Error(
          "This phone number has been flagged for suspicious activity. Contact support."
        );
      }
    }

    // Check if device fingerprint is banned
    if (args.deviceFingerprint) {
      const bannedByDevice = await ctx.db
        .query("bannedUsers")
        .withIndex("by_fingerprint", (q) =>
          q.eq("deviceFingerprint", args.deviceFingerprint)
        )
        .first();

      if (bannedByDevice) {
        await ctx.db.insert("bannedUsers", {
          userId,
          email,
          ipAddress: args.ipAddress,
          phoneNumber: args.phoneNumber,
          deviceFingerprint: args.deviceFingerprint,
          banReason: `Device fingerprint was previously banned for trial abuse`,
          banType: "trial_abuse",
          trialAttemptsUsed: 0,
          bannedBy: "system",
          bannedAt: now,
          isAppealed: false,
        });

        throw new Error(
          "This device has been flagged for suspicious activity. Contact support."
        );
      }
    }

    // Count previous trial attempts from this IP
    const ipAttempts = await ctx.db
      .query("trialAttempts")
      .withIndex("by_ip", (q) => q.eq("ipAddress", args.ipAddress))
      .collect();

    const ipTrialCount = ipAttempts.filter(
      (a) => a.action === "trial_started"
    ).length;

    // Count previous trial attempts from this phone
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

    // Count previous trial attempts from this device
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

    // Count previous trial attempts from this email domain
    const emailDomain = email.split("@")[1] || "";
    const emailAttempts = await ctx.db
      .query("trialAttempts")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect();

    const emailTrialCount = emailAttempts.filter(
      (a) => a.action === "trial_started"
    ).length;

    // Calculate risk score
    let riskScore = 0;
    const riskReasons: string[] = [];

    // IP-based risk
    if (ipTrialCount >= 3) {
      riskScore += 60;
      riskReasons.push(`${ipTrialCount} trial attempts from this IP`);
    } else if (ipTrialCount >= 2) {
      riskScore += 30;
      riskReasons.push(`${ipTrialCount} trial attempts from this IP`);
    }

    // Phone-based risk
    if (phoneTrialCount >= 3) {
      riskScore += 60;
      riskReasons.push(`${phoneTrialCount} trial attempts from this phone`);
    } else if (phoneTrialCount >= 2) {
      riskScore += 30;
      riskReasons.push(`${phoneTrialCount} trial attempts from this phone`);
    }

    // Device-based risk
    if (deviceTrialCount >= 3) {
      riskScore += 60;
      riskReasons.push(`${deviceTrialCount} trial attempts from this device`);
    } else if (deviceTrialCount >= 2) {
      riskScore += 30;
      riskReasons.push(`${deviceTrialCount} trial attempts from this device`);
    }

    // Email-based risk
    if (emailTrialCount >= 2) {
      riskScore += 20;
      riskReasons.push(`${emailTrialCount} trial attempts with this email`);
    }

    // Disposable email detection (basic)
    const disposableDomains = [
      "tempmail.com", "throwaway.com", "guerrillamail.com",
      "mailinator.com", "yopmail.com", "trashmail.com",
      "fakeinbox.com", "sharklasers.com", "guerrillamailblock.com",
      "grr.la", "dispostable.com", "10minutemail.com",
    ];
    if (disposableDomains.includes(emailDomain)) {
      riskScore += 40;
      riskReasons.push("Disposable email address detected");
    }

    // Multiple accounts from same IP
    const uniqueEmailsFromIP = new Set(ipAttempts.map((a) => a.email));
    if (uniqueEmailsFromIP.size >= 3) {
      riskScore += 50;
      riskReasons.push(
        `${uniqueEmailsFromIP.size} different accounts from this IP`
      );
    }

    // Find linked attempts (same IP/phone/device)
    const linkedAttemptIds = [
      ...ipAttempts.map((a) => a._id),
      ...(args.phoneNumber
        ? (
            await ctx.db
              .query("trialAttempts")
              .withIndex("by_phone", (q) =>
                q.eq("phoneNumber", args.phoneNumber)
              )
              .collect()
          ).map((a) => a._id)
        : []),
    ].filter((id, i, arr) => arr.indexOf(id) === i); // Deduplicate

    // Record the attempt
    const attemptId = await ctx.db.insert("trialAttempts", {
      userId,
      email,
      ipAddress: args.ipAddress,
      phoneNumber: args.phoneNumber,
      deviceFingerprint: args.deviceFingerprint,
      userAgent: args.userAgent,
      action: "trial_started",
      riskScore: Math.min(riskScore, 100),
      riskReasons,
      linkedAttempts: linkedAttemptIds.slice(0, 10), // Limit to 10
      adminNotified: false,
      createdAt: now,
    });

    // Check if we should auto-ban
    const totalAttempts = Math.max(
      ipTrialCount,
      phoneTrialCount,
      deviceTrialCount,
      emailTrialCount
    ) + 1; // +1 for current attempt

    if (totalAttempts > MAX_TRIAL_ATTEMPTS || riskScore >= BAN_RISK_THRESHOLD) {
      // AUTO-BAN
      await ctx.db.insert("bannedUsers", {
        userId,
        email,
        ipAddress: args.ipAddress,
        phoneNumber: args.phoneNumber,
        deviceFingerprint: args.deviceFingerprint,
        banReason: `Auto-banned: ${totalAttempts} trial attempts detected. Risk score: ${riskScore}. Reasons: ${riskReasons.join(", ")}`,
        banType: "trial_abuse",
        trialAttemptsUsed: totalAttempts,
        bannedBy: "system",
        bannedAt: now,
        isAppealed: false,
      });

      // Update the attempt
      await ctx.db.patch(attemptId, {
        action: "user_banned",
        adminNotified: true,
      });

      // Create admin alert
      await ctx.db.insert("adminAlerts", {
        alertType: "trial_abuse",
        severity: "critical",
        title: `🚨 AUTO-BAN: Trial Abuser Caught`,
        message: `User ${email} (${args.ipAddress}) has been automatically banned after ${totalAttempts} trial attempts. Risk score: ${riskScore}. Phone: ${args.phoneNumber || "N/A"}. Device: ${args.deviceFingerprint || "N/A"}.`,
        userId,
        email,
        ipAddress: args.ipAddress,
        phoneNumber: args.phoneNumber,
        relatedAttempts: [attemptId],
        isRead: false,
        isResolved: false,
        createdAt: now,
      });

      throw new Error(
        "Maximum trial attempts exceeded. Your account has been suspended."
      );
    }

    // Check if we should warn (2nd attempt)
    if (totalAttempts === MAX_TRIAL_ATTEMPTS && riskScore >= HIGH_RISK_THRESHOLD) {
      // Create warning alert
      await ctx.db.insert("adminAlerts", {
        alertType: "trial_abuse",
        severity: "warning",
        title: `⚠️ Trial Abuse Warning`,
        message: `User ${email} (${args.ipAddress}) is on their ${totalAttempts}th trial attempt. Risk score: ${riskScore}. Phone: ${args.phoneNumber || "N/A"}. Next attempt will trigger auto-ban.`,
        userId,
        email,
        ipAddress: args.ipAddress,
        phoneNumber: args.phoneNumber,
        relatedAttempts: [attemptId],
        isRead: false,
        isResolved: false,
        createdAt: now,
      });

      // Update the attempt
      await ctx.db.patch(attemptId, {
        action: "trial_abuse_detected",
        adminNotified: true,
      });
    }

    return {
      allowed: true,
      attemptId,
      riskScore: Math.min(riskScore, 100),
      riskReasons,
      warning:
        totalAttempts >= 2
          ? `This is trial attempt #${totalAttempts}. Further attempts may result in account suspension.`
          : undefined,
    };
  },
});

/**
 * Get all admin alerts (for admin dashboard).
 */
export const getAdminAlerts = query({
  args: {
    adminPassword: v.optional(v.string()),
    limit: v.optional(v.number()),
    unreadOnly: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    if (!(await adminQueryGuard(args.adminPassword))) return [];

    let alertsQuery = ctx.db.query("adminAlerts").order("desc");

    if (args.unreadOnly) {
      alertsQuery = alertsQuery.filter((q) => q.eq(q.field("isRead"), false));
    }

    return await alertsQuery.take(args.limit || 50);
  },
});

/**
 * Get trial abuse statistics (for admin dashboard).
 */
export const getAbuseStats = query({
  args: { adminPassword: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!(await adminQueryGuard(args.adminPassword))) return null;

    const now = Date.now();
    const last24h = now - 24 * 60 * 60 * 1000;
    const last7d = now - 7 * 24 * 60 * 60 * 1000;
    const last30d = now - 30 * 24 * 60 * 60 * 1000;

    // SCALE-SAFE reads: never collect whole tables (a full-table scan throws
    // Convex "Server Error" at scale and bricks the admin panel). The stats
    // come from the most recent 5,000 attempts (the by_risk index covers the
    // 30-day window at realistic volumes); totals are windowed, and the
    // hit-cap flag tells the admin the true number is larger.
    const ATTEMPT_WINDOW_CAP = 5000; // covers 30 days of attempts comfortably
    const recentAttempts = await ctx.db
      .query("trialAttempts")
      .order("desc")
      .take(ATTEMPT_WINDOW_CAP);

    const attemptsInWindow = recentAttempts.filter((a) => a.createdAt >= last30d);
    // "Total" is reported over the capped window (5,000 most recent attempts);
    // the hit-cap flag tells the admin the true number is larger.
    const totalAttempts = attemptsInWindow.length;
    const attempts24h = attemptsInWindow.filter((a) => a.createdAt >= last24h).length;
    const attempts7d = attemptsInWindow.filter((a) => a.createdAt >= last7d).length;
    const attempts30d = attemptsInWindow.length;

    // Bans and alerts are rare — but still cap the read defensively.
    const allBans = await ctx.db.query("bannedUsers").take(2000);
    const bans24h = allBans.filter((b) => b.bannedAt >= last24h).length;
    const bans7d = allBans.filter((b) => b.bannedAt >= last7d).length;
    const totalBans = allBans.length;

    const allAlerts = await ctx.db.query("adminAlerts").take(2000);
    const unreadAlerts = allAlerts.filter((a) => !a.isRead).length;
    const criticalAlerts = allAlerts.filter(
      (a) => a.severity === "critical" && !a.isResolved
    ).length;

    // Top abuse IPs/emails — computed over the recent window only.
    const ipCounts = new Map<string, number>();
    for (const attempt of attemptsInWindow) {
      const count = ipCounts.get(attempt.ipAddress) || 0;
      ipCounts.set(attempt.ipAddress, count + 1);
    }
    const topAbuseIPs = [...ipCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([ip, count]) => ({ ip, count }));

    const emailCounts = new Map<string, number>();
    for (const attempt of attemptsInWindow) {
      const count = emailCounts.get(attempt.email) || 0;
      emailCounts.set(attempt.email, count + 1);
    }
    const topAbuseEmails = [...emailCounts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([email, count]) => ({ email, count }));

    return {
      totalAttempts,
      attempts24h,
      attempts7d,
      attempts30d,
      attemptsWindowCapped: recentAttempts.length === ATTEMPT_WINDOW_CAP,
      totalBans,
      bans24h,
      bans7d,
      unreadAlerts,
      criticalAlerts,
      topAbuseIPs,
      topAbuseEmails,
    };
  },
});

/**
 * Mark an admin alert as read.
 */
export const markAlertRead = mutation({
  args: { alertId: v.id("adminAlerts"), adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    await ctx.db.patch(args.alertId, { isRead: true });
    return { success: true };
  },
});

/**
 * Mark an admin alert as resolved.
 */
export const markAlertResolved = mutation({
  args: {
    alertId: v.id("adminAlerts"),
    notes: v.optional(v.string()),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    await ctx.db.patch(args.alertId, {
      isResolved: true,
      adminNotes: args.notes,
    });
    return { success: true };
  },
});

/**
 * Manually ban a user (admin action).
 */
export const manualBan = mutation({
  args: {
    userId: v.id("users"),
    reason: v.string(),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const targetUser = await ctx.db.get(args.userId);
    if (!targetUser) throw new Error("User not found");

    const now = Date.now();

    // Check if already banned
    const existingBan = await ctx.db
      .query("bannedUsers")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();

    if (existingBan) {
      throw new Error("User is already banned");
    }

    // Get latest trial attempt for IP/phone
    const latestAttempt = await ctx.db
      .query("trialAttempts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .first();

    await ctx.db.insert("bannedUsers", {
      userId: args.userId,
      email: targetUser.email || "",
      ipAddress: latestAttempt?.ipAddress || "unknown",
      phoneNumber: latestAttempt?.phoneNumber,
      deviceFingerprint: latestAttempt?.deviceFingerprint,
      banReason: args.reason,
      banType: "manual",
      trialAttemptsUsed: 0,
      bannedBy: "admin (password-verified)",
      bannedAt: now,
      isAppealed: false,
    });

    // Create alert
    await ctx.db.insert("adminAlerts", {
      alertType: "ban_triggered",
      severity: "info",
      title: ` Manual Ban Applied`,
      message: `Admin (password-verified) banned user ${targetUser.email}. Reason: ${args.reason}`,
      userId: args.userId,
      email: targetUser.email,
      ipAddress: latestAttempt?.ipAddress,
      phoneNumber: latestAttempt?.phoneNumber,
      relatedAttempts: [],
      isRead: false,
      isResolved: false,
      createdAt: now,
    });

    return { success: true };
  },
});

/**
 * Unban a user (admin action).
 */
export const unbanUser = mutation({
  args: { userId: v.id("users"), adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const ban = await ctx.db
      .query("bannedUsers")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();

    if (!ban) throw new Error("User is not banned");

    await ctx.db.delete(ban._id);

    // Create alert
    await ctx.db.insert("adminAlerts", {
      alertType: "ban_triggered",
      severity: "info",
      title: `User Unbanned`,
      message: `Admin (password-verified) unbanned user ${ban.email}`,
      userId: args.userId,
      email: ban.email,
      relatedAttempts: [],
      isRead: false,
      isResolved: false,
      createdAt: Date.now(),
    });

    return { success: true };
  },
});

/**
 * Get all banned users (for admin dashboard).
 */
export const getBannedUsers = query({
  args: {
    adminPassword: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (!(await adminQueryGuard(args.adminPassword))) return [];

    return await ctx.db
      .query("bannedUsers")
      .order("desc")
      .take(args.limit || 50);
  },
});
