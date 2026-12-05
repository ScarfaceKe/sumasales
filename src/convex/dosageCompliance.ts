/* eslint-disable @typescript-eslint/no-explicit-any */
import { v } from "convex/values";
import { mutation, query, internalMutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { resolveTier } from "./miniAi";
import { requireUser, requireOwned } from "./ownership";

/**
 * Dosage Compliance Tracker — tracks supplement courses
 * and sends timely reminders to customers via WhatsApp.
 *
 * IMPORTANT: Distributors set the actual dates and duration.
 * Some products take 14 days, others 30, 60, or 90 days.
 * The system follows whatever the distributor configures.
 */

/**
 * Mark a lead as purchased and start dosage compliance tracking.
 * Distributor MUST set the next restock date and course duration.
 */
export const markAsPurchased = mutation({
  args: {
    leadId: v.id("leads"),
    productId: v.id("products"),
    whatsappNumber: v.string(),
    customerName: v.optional(v.string()),
    courseDurationDays: v.number(), // How many days each cycle lasts (e.g., 14, 30, 60, 90)
    nextRestockDate: v.number(), // When customer needs to reorder (timestamp)
    totalCycles: v.number(), // How many times they need to buy (e.g., 3 for a 3-month program)
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // OWNERSHIP: a Convex id is not a secret. The lead being marked belongs
    // to one distributor — every other mutation in this file uses
    // requireOwned, and this one must too, or a forged leadId could convert
    // another distributor's lead and attach a record to this account.
    // (Re-marking an already-converted lead is safe: the by_lead dedupe
    // below patches the existing record in place.)
    await requireOwned(ctx, args.leadId, userId, "Lead not found");

    // Validate WhatsApp number (basic format check)
    const cleanNumber = args.whatsappNumber.replace(/[^0-9+]/g, "");
    if (cleanNumber.length < 10) {
      throw new Error("Please enter a valid WhatsApp number with country code (e.g., +254712345678)");
    }

    // Validate course duration
    if (args.courseDurationDays < 1 || args.courseDurationDays > 365) {
      throw new Error("Course duration must be between 1 and 365 days");
    }

    // Validate total cycles
    if (args.totalCycles < 1 || args.totalCycles > 12) {
      throw new Error("Total cycles must be between 1 and 12");
    }

    // Validate next restock date is in the future
    if (args.nextRestockDate <= Date.now()) {
      throw new Error("Next restock date must be in the future");
    }

    // Check if already tracking this lead+product combo
    const existing = await ctx.db
      .query("dosageCompliance")
      .withIndex("by_lead", (q) => q.eq("leadId", args.leadId))
      .collect();

    const alreadyTracking = existing.find((c) => c.productId === args.productId);
    if (alreadyTracking) {
      // Update details if changed
      await ctx.db.patch(alreadyTracking._id, {
        whatsappNumber: cleanNumber,
        customerName: args.customerName || alreadyTracking.customerName,
        courseDurationDays: args.courseDurationDays,
        nextRestockDate: args.nextRestockDate,
        totalCycles: args.totalCycles,
        updatedAt: Date.now(),
      });
      return { id: alreadyTracking._id, created: false, message: "Updated existing tracking" };
    }

    // Also flip the lead to "converted" — the row was already fetched and
    // ownership-verified by requireOwned above, so patch it directly.
    await ctx.db.patch(args.leadId, {
      status: "converted",
      whatsappRedirected: true,
      updatedAt: Date.now(),
    });

    const now = Date.now();
    const id = await ctx.db.insert("dosageCompliance", {
      userId,
      leadId: args.leadId,
      productId: args.productId,
      courseStartDate: now,
      courseDurationDays: args.courseDurationDays,
      nextRestockDate: args.nextRestockDate,
      currentCycle: 1,
      totalCycles: args.totalCycles,
      currentMonth: 1,
      status: "on_track",
      whatsappNumber: cleanNumber,
      customerName: args.customerName,
      reminderCount: 0,
      dosageFollowed: undefined,
      consultedDoctor: undefined,
      customerReportedIssues: [],
      createdAt: now,
      updatedAt: now,
    });

    return { id, created: true, message: "Compliance tracking started. AI will send reminders based on your configured schedule." };
  },
});

/**
 * Update the next restock date for a compliance record.
 * Distributors can adjust dates if customer needs change.
 */
export const updateRestockDate = internalMutation({
  args: {
    complianceId: v.id("dosageCompliance"),
    nextRestockDate: v.number(),
  },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.complianceId, userId, "DosageCompliance not found");

    if (args.nextRestockDate <= Date.now()) {
      throw new Error("Next restock date must be in the future");
    }

    await ctx.db.patch(args.complianceId, {
      nextRestockDate: args.nextRestockDate,
      updatedAt: Date.now(),
    });

    return { updated: true };
  },
});

/**
 * Advance to the next cycle when customer restocks.
 */
export const advanceCycle = internalMutation({
  args: {
    complianceId: v.id("dosageCompliance"),
  },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.complianceId, userId, "DosageCompliance not found");

    const record = await ctx.db.get(args.complianceId);
    if (!record) throw new Error("Compliance record not found");

    const newCycle = Math.min(record.currentCycle + 1, record.totalCycles);
    const newStatus = newCycle >= record.totalCycles ? "completed" : record.status;

    // Calculate next restock date based on course duration
    const nextRestock = newStatus !== "completed"
      ? Date.now() + (record.courseDurationDays * 24 * 60 * 60 * 1000)
      : record.nextRestockDate;

    await ctx.db.patch(args.complianceId, {
      currentCycle: newCycle,
      currentMonth: newCycle,
      status: newStatus,
      nextRestockDate: nextRestock,
      updatedAt: Date.now(),
    });

    return { currentCycle: newCycle, status: newStatus, nextRestockDate: nextRestock };
  },
});

/**
 * Mark a compliance record as delayed or dropped off.
 */
export const updateComplianceStatus = internalMutation({
  args: {
    complianceId: v.id("dosageCompliance"),
    status: v.union(
      v.literal("on_track"),
      v.literal("delayed"),
      v.literal("completed"),
      v.literal("dropped_off"),
    ),
  },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.complianceId, userId, "DosageCompliance not found");

    await ctx.db.patch(args.complianceId, {
      status: args.status,
      updatedAt: Date.now(),
    });
    return { updated: true };
  },
});

/**
 * Record that a reminder was sent to a customer.
 */
export const recordReminder = internalMutation({
  args: {
    complianceId: v.id("dosageCompliance"),
  },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.complianceId, userId, "DosageCompliance not found");

    const record = await ctx.db.get(args.complianceId);
    if (!record) throw new Error("Compliance record not found");

    await ctx.db.patch(args.complianceId, {
      lastReminderAt: Date.now(),
      reminderCount: record.reminderCount + 1,
      updatedAt: Date.now(),
    });
    return { recorded: true };
  },
});

/**
 * Record customer feedback about dosage compliance.
 */
export const recordCustomerFeedback = internalMutation({
  args: {
    complianceId: v.id("dosageCompliance"),
    dosageFollowed: v.optional(v.boolean()),
    consultedDoctor: v.optional(v.boolean()),
    reportedIssue: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.complianceId, userId, "DosageCompliance not found");

    const record = await ctx.db.get(args.complianceId);
    if (!record) throw new Error("Compliance record not found");

    const updates: Record<string, any> = { updatedAt: Date.now() };
    if (args.dosageFollowed !== undefined) updates.dosageFollowed = args.dosageFollowed;
    if (args.consultedDoctor !== undefined) updates.consultedDoctor = args.consultedDoctor;
    if (args.reportedIssue) {
      updates.customerReportedIssues = [...record.customerReportedIssues, args.reportedIssue];
    }

    await ctx.db.patch(args.complianceId, updates);
    return { updated: true };
  },
});

/**
 * Get all compliance records for a distributor.
 */
export const getComplianceRecords = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const records = await ctx.db
      .query("dosageCompliance")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    // Enrich with product and lead info
    const enriched = await Promise.all(
      records.map(async (record) => {
        const product = await ctx.db.get(record.productId);
        const lead = await ctx.db.get(record.leadId);

        // Calculate days until next restock
        const daysUntilRestock = Math.max(0, Math.ceil((record.nextRestockDate - Date.now()) / (1000 * 60 * 60 * 24)));
        const isOverdue = record.nextRestockDate < Date.now() && record.status !== "completed";

        return {
          ...record,
          productName: product?.name ?? "Unknown Product",
          productImage: (product as any)?.imageUrl ?? "",
          customerName: record.customerName || ((lead as any)?.customerName ?? "Unknown"),
          customerPlatform: (lead as any)?.platform ?? "unknown",
          daysUntilRestock,
          isOverdue,
          progressPercent: Math.round((record.currentCycle / record.totalCycles) * 100),
        };
      }),
    );

    return enriched;
  },
});

/**
 * Get compliance summary stats for the dashboard.
 */
export const getComplianceStats = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const records = await ctx.db
      .query("dosageCompliance")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const total = records.length;
    const onTrack = records.filter((r) => r.status === "on_track").length;
    const delayed = records.filter((r) => r.status === "delayed").length;
    const completed = records.filter((r) => r.status === "completed").length;
    const droppedOff = records.filter((r) => r.status === "dropped_off").length;

    // Overdue counts
    const now = Date.now();
    const overdueCount = records.filter((r) => r.nextRestockDate < now && r.status !== "completed").length;

    // Reminders sent
    const totalReminders = records.reduce((sum, r) => sum + r.reminderCount, 0);

    return {
      total,
      onTrack,
      delayed,
      completed,
      droppedOff,
      overdueCount,
      totalReminders,
      complianceRate: total > 0 ? Math.round(((onTrack + completed) / total) * 100) : 0,
    };
  },
});

/**
 * Cron-compatible: Send dosage reminders based on distributor-set restock dates.
 * Checks for records where restock date is approaching or overdue.
 */
export const cronSendDosageReminders = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ remindersSent: number; totalRecords: number }> => {
    // ─── 300K-USER SCALE: user-paginated, never a full-table scan. ───
    // The old body did dosageCompliance.collect() — a full-table read that
    // dies as the base grows. Now: walk users in pages, query each user's
    // records by their by_user index, and self-schedule the next page.
    const now = Date.now();
    const first = await ctx.runMutation(internal.dosageCompliance.restockPage, { now });
    if (first.nextCursor) {
      ctx.scheduler.runAfter(0, internal.dosageCompliance.restockPage, {
        now: first.now,
        cursor: first.nextCursor,
        sentCount: first.remindersSent,
        pageCount: 1,
      });
    }
    return { remindersSent: first.remindersSent, totalRecords: first.totalRecords };
  },
});

/** One page of the user-paginated restock reminder cron. */
export const restockPage = internalMutation({
  args: {
    now: v.number(),
    cursor: v.optional(v.id("users")),
    sentCount: v.optional(v.number()),
    pageCount: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{
    remindersSent: number;
    totalRecords: number;
    nextCursor?: typeof args.cursor;
    now: number;
  }> => {
    const PAGE = 200; // users per page
    const MAX_PAGES = 3000; // rail: covers 600k users (300k target × 2 headroom)
    const now = args.now;
    let remindersSent = args.sentCount ?? 0;
    let totalRecords = 0;

    const users = args.cursor
      ? await ctx.db
          .query("users")
          .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
          .order("asc")
          .take(PAGE)
      : await ctx.db.query("users").order("asc").take(PAGE);

    for (const user of users) {
      // MINI AI: the agent exists for every user whose customers get
      // reminders — every send below is attributable to their agent.
      await ctx.runMutation(internal.miniAi.ensureAgent, { userId: user._id });

      // Per-user, per-index — O(their records), never a table scan.
      const records = await ctx.db
        .query("dosageCompliance")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .collect();
      totalRecords += records.length;

      for (const record of records) {
        if (record.status === "completed" || record.status === "dropped_off") continue;
        if (!record.whatsappNumber) continue;

        const daysUntilRestock = Math.ceil((record.nextRestockDate - now) / (1000 * 60 * 60 * 24));
        const daysSinceReminder = record.lastReminderAt
          ? Math.floor((now - record.lastReminderAt) / (1000 * 60 * 60 * 24))
          : 999;

        // Send reminder 3 days before restock date
        if (daysUntilRestock <= 3 && daysUntilRestock >= -7 && daysSinceReminder >= 2) {
          // Get product info for a personalized message. The distributor is
          // the `user` this page loop is already iterating — records come
          // from their by_user index, so record.userId === user._id and the
          // old per-record ctx.db.get(record.userId) was a redundant read.
          const product = await ctx.db.get(record.productId);
          const productName = product?.name || "your supplement";
          const customerName = record.customerName || "there";
          const distributorName = user.name || "your distributor";

          const daysText = daysUntilRestock <= 0
            ? `Your ${productName} course has ended ${Math.abs(daysUntilRestock)} days ago`
            : daysUntilRestock === 1
            ? `Your ${productName} course ends tomorrow`
            : `Your ${productName} course ends in ${daysUntilRestock} days`;

          const reminderBody =
            `Hi ${customerName}! 😊\n\n` +
            `We hope you're doing well and feeling better! ${daysText}.\n\n` +
            `To keep getting the best results, we recommend restocking your ${productName} so you can continue your wellness journey without interruption.\n\n` +
            `Consistency is key to seeing lasting results! 💪\n\n` +
            `If you have any questions, feel free to reach out to ${distributorName}. ` +
            `They'll be happy to help you with your next order.\n\n` +
            `Thank you for trusting BF Suma! 🌿`;

          // OWNER'S RULE: restock reminders go DIRECTLY to the customer —
          // they are customer care, not plan-differentiated content, so no
          // tier gate applies. The send is still recorded on the sending
          // distributor's Mini AI audit trail (bounded per user).
          const tier = resolveTier(user, now);
          await ctx.runMutation(internal.miniAi.logAgentAction, {
            userId: user._id,
            kind: "restock_reminder",
            audience: tier,
          });
          ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp, {
            to: record.whatsappNumber,
            body: reminderBody,
          });

          // BOTH SIDES, PLAN-AWARE: the distributor-facing alert is product
          // content, so the 3-tier plan machine applies (unlike the customer
          // reminder above). FREE: no WhatsApp at all — owner's paid-only
          // rule; the Dosage Tracker dashboard still shows everything.
          // BASIC: the essential heads-up. PREMIUM: adds the customer's
          // number, course progress, and a ready-to-forward opener.
          // sendForAgent re-checks the LIVE tier inside (a snapshot drift can
          // never ship a paid message to a free user) and logs the audit.
          const distributorNumber = user.whatsappNumber;
          if (tier !== "free" && distributorNumber && distributorNumber !== record.whatsappNumber) {
            const dueText =
              daysUntilRestock <= 0
                ? `course ended ${Math.abs(daysUntilRestock)} day${Math.abs(daysUntilRestock) === 1 ? "" : "s"} ago`
                : daysUntilRestock === 1
                ? "course ends tomorrow"
                : `course ends in ${daysUntilRestock} days`;
            try {
              await ctx.runMutation(internal.miniAi.sendForAgent, {
                userId: user._id,
                kind: "restock_alert",
                audience: "basic", // paid floor: basic AND premium both alerted
                to: distributorNumber,
                // One message per CUSTOMER, not one per day: two customers
                // restocking on the same day are two different heads-ups.
                dedupeTag: String(record._id),
                body: distributorRestockAlert({
                  customerName,
                  productName,
                  dueText,
                  tier,
                  currentCycle: record.currentCycle,
                  totalCycles: record.totalCycles,
                  reminderCount: record.reminderCount + 1,
                  customerNumber: record.whatsappNumber,
                }),
              });
            } catch {
              // A tier flip between the snapshot above and sendForAgent's
              // live re-check throws TIER_ISOLATION — swallow it per-alert so
              // one boundary user can never abort the whole restock page.
            }
          }

          await ctx.db.patch(record._id, {
            lastReminderAt: now,
            reminderCount: record.reminderCount + 1,
            updatedAt: now,
          });
          remindersSent++;
        }

        // Mark as delayed if restock date passed by 7+ days. The status flip
        // makes this branch once-only, which is also the perfect trigger for
        // a single distributor heads-up: past -7 days customer reminders stop
        // (window >= -7), so without this the distributor would never learn
        // the customer went quiet.
        if (daysUntilRestock < -7 && record.status === "on_track") {
          await ctx.db.patch(record._id, {
            status: "delayed",
            updatedAt: now,
          });
          const tier = resolveTier(user, now);
          const distributorNumber = user.whatsappNumber;
          if (tier !== "free" && distributorNumber && distributorNumber !== record.whatsappNumber) {
            const product = await ctx.db.get(record.productId);
            try {
              await ctx.runMutation(internal.miniAi.sendForAgent, {
                userId: user._id,
                kind: "restock_overdue_alert",
                audience: "basic", // paid floor: basic AND premium both alerted
                to: distributorNumber,
                dedupeTag: String(record._id),
                body: distributorOverdueAlert({
                  customerName: record.customerName || "A customer",
                  productName: product?.name || "supplement",
                  daysOverdue: Math.abs(daysUntilRestock),
                  tier,
                  currentCycle: record.currentCycle,
                  totalCycles: record.totalCycles,
                  customerNumber: record.whatsappNumber,
                }),
              });
            } catch {
              // Same TIER_ISOLATION safety valve as the reminder alert above.
            }
          }
        }
      }
    }

    // Chain the next page while users remain (strictly forward cursor).
    const nextCursor =
      users.length === PAGE && (args.pageCount ?? 0) + 1 < MAX_PAGES
        ? users[users.length - 1]._id
        : undefined;

    return { remindersSent, totalRecords, nextCursor, now };
  },
});

/**
 * Distributor-facing restock alert body — PLAN-DIFFERENTIATED.
 * Basic: the essential heads-up (who, what, when). Premium: adds the
 * customer's WhatsApp number, course progress, and a ready-to-forward
 * opener, because premium is sold as the closer's toolkit. Free users
 * never reach this function (paid-only WhatsApp rule upstream).
 */
function distributorRestockAlert(args: {
  customerName: string;
  productName: string;
  dueText: string;
  tier: "basic" | "premium";
  currentCycle: number;
  totalCycles: number;
  reminderCount: number;
  customerNumber: string;
}): string {
  const base =
    `📋 Restock alert — ${args.customerName}\n\n` +
    `${args.productName}: ${args.dueText}.\n\n`;
  if (args.tier === "premium") {
    return (
      base +
      `Progress: cycle ${args.currentCycle} of ${args.totalCycles} · ${args.reminderCount} reminder(s) sent.\n` +
      `Customer WhatsApp: ${args.customerNumber}\n\n` +
      `A reminder was just sent to them. For the fastest close, tap their number and send:\n` +
      `"Hi ${args.customerName}! Ready for your next ${args.productName} supply? 🌿"`
    );
  }
  return (
    base +
    `A reminder was just sent to them on WhatsApp. They may reach out to reorder soon — have stock ready and follow up warmly. 🌿`
  );
}

/** Overdue distributor alert — same plan split as distributorRestockAlert. */
function distributorOverdueAlert(args: {
  customerName: string;
  productName: string;
  daysOverdue: number;
  tier: "basic" | "premium";
  currentCycle: number;
  totalCycles: number;
  customerNumber: string;
}): string {
  const base = `⏰ ${args.customerName} — no restock yet.\n\nTheir ${args.productName} course ended ${args.daysOverdue} days ago`;
  if (args.tier === "premium") {
    return (
      base +
      ` (cycle ${args.currentCycle} of ${args.totalCycles} done). No reorder recorded.\n` +
      `Customer WhatsApp: ${args.customerNumber}\n` +
      `Call them personally — a lapsed course is the #1 churn point. 🌿`
    );
  }
  return base + ` and no reorder has been recorded. A personal follow-up call or WhatsApp works best now. 🌿`;
}

/**
 * Manually add a dosage compliance record.
 * Used by distributors to track customers who purchased outside the platform.
 */
export const addManualEntry = mutation({
  args: {
    customerName: v.string(),
    whatsappNumber: v.string(),
    productName: v.string(),
    courseStartDate: v.number(), // timestamp
    courseDurationDays: v.number(), // How many days each cycle lasts
    nextRestockDate: v.number(), // When customer needs to reorder (timestamp)
    totalCycles: v.number(), // How many times they need to buy
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Validate WhatsApp number (basic format check)
    const cleanNumber = args.whatsappNumber.replace(/[^0-9+]/g, "");
    if (cleanNumber.length < 10) {
      throw new Error("Please enter a valid WhatsApp number with country code (e.g., +254712345678)");
    }

    // Validate course duration
    if (args.courseDurationDays < 1 || args.courseDurationDays > 365) {
      throw new Error("Course duration must be between 1 and 365 days");
    }

    // Validate total cycles
    if (args.totalCycles < 1 || args.totalCycles > 12) {
      throw new Error("Total cycles must be between 1 and 12");
    }

    // Validate next restock date is in the future
    if (args.nextRestockDate <= Date.now()) {
      throw new Error("Next restock date must be in the future");
    }

    // Find product by name (create reference)
    const products = await ctx.db.query("products").collect();
    const matchedProduct = products.find(
      (p) => p.name.toLowerCase() === args.productName.toLowerCase()
    );

    // Create a lead for this customer first
    const leadId = await ctx.db.insert("leads", {
      userId,
      name: args.customerName,
      platform: "facebook", // Default, can be updated
      message: `Manual entry by distributor. Product: ${args.productName}`,
      interestedProducts: [args.productName],
      status: "converted",
      whatsappRedirected: true,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const now = Date.now();
    const id = await ctx.db.insert("dosageCompliance", {
      userId,
      leadId,
      productId: matchedProduct?._id || products[0]?._id, // Use first product as fallback
      courseStartDate: args.courseStartDate,
      courseDurationDays: args.courseDurationDays,
      nextRestockDate: args.nextRestockDate,
      currentCycle: 1,
      totalCycles: args.totalCycles,
      currentMonth: 1,
      status: "on_track",
      whatsappNumber: cleanNumber,
      customerName: args.customerName,
      reminderCount: 0,
      dosageFollowed: undefined,
      consultedDoctor: undefined,
      customerReportedIssues: [],
      createdAt: now,
      updatedAt: now,
    });

    return { id, created: true, message: "Manual dosage tracking added. AI will send reminders based on your configured schedule." };
  },
});

/**
 * Check if a lead has been marked as purchased.
 * Used by the dashboard to show/hide the "Mark as Purchased" button.
 */
export const checkIfPurchased = query({
  args: {
    leadId: v.id("leads"),
  },
  handler: async (ctx, args) => {
    // Auth gate: throws when the caller has no distributor account.
    await requireUser(ctx);
    const records = await ctx.db
      .query("dosageCompliance")
      .withIndex("by_lead", (q) => q.eq("leadId", args.leadId))
      .collect();

    return {
      isPurchased: records.length > 0,
      records: records.map((r) => ({
        _id: r._id,
        productId: r.productId,
        currentCycle: r.currentCycle,
        totalCycles: r.totalCycles,
        status: r.status,
        whatsappNumber: r.whatsappNumber,
        nextRestockDate: r.nextRestockDate,
      })),
    };
  },
});
