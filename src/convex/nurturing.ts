import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { query, mutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { requireUser, requireOwned } from "./ownership";

/**
 * Educational content topics for nurturing, organized by health category.
 * Each topic is a soft, value-driven message — not salesy.
 */
const NURTURING_TOPICS: Record<string, Array<{ subject: string; angle: string }>> = {
  "joint health": [
    { subject: "Joint Mobility Tips", angle: "Share 3 gentle stretches that support joint flexibility. Mention how glucosamine and chondroitin naturally support joint health." },
    { subject: "Active Living After 30", angle: "Talk about how staying active protects joints over time. Highlight that small daily habits make a big difference." },
    { subject: "Joint-Friendly Foods", angle: "Share anti-inflammatory foods like turmeric, fatty fish, and berries. Position BF Suma joint supplements as a complement to a healthy diet." },
    { subject: "Morning Stiffness Solutions", angle: "Discuss why mornings feel stiff and how movement + nutrition helps. Mention MSM and glucosamine as natural support." },
  ],
  "bone strength": [
    { subject: "Calcium Beyond Milk", angle: "Share surprising non-dairy calcium sources. Mention how calcium + magnesium work together for bone density." },
    { subject: "Bone Health at Every Age", angle: "Explain why bone health matters at every life stage. Position Zaminocal Plus as a convenient way to support bone strength." },
    { subject: "Weight-Bearing Exercise", angle: "Share simple weight-bearing exercises that strengthen bones naturally. Mention nutrition as the foundation." },
  ],
  "immune support": [
    { subject: "Daily Immune Habits", angle: "Share 5 daily habits that naturally support immunity — sleep, hydration, movement, nutrition, stress management." },
    { subject: "Vitamin C Beyond Oranges", angle: "Share unexpected vitamin C sources. Mention how zinc and elderberry work alongside vitamin C for immune defense." },
    { subject: "Seasonal Wellness Tips", angle: "Discuss how seasons affect immunity and what to do about it. Position BF Suma immune supplements as daily support." },
    { subject: "Gut Health & Immunity", angle: "Explain the gut-immune connection. Share how probiotics and digestive health support overall immunity." },
  ],
  "energy & vitality": [
    { subject: "Natural Energy Boosters", angle: "Share 5 natural ways to boost energy — hydration, movement, sleep quality, B-vitamins, and adaptogens." },
    { subject: "Why You Feel Tired", angle: "Discuss common reasons for fatigue and how nutrition plays a role. Mention moringa and B-complex as natural support." },
    { subject: "Morning Routines for Energy", angle: "Share energizing morning habits. Position a good supplement routine as part of starting the day right." },
  ],
  "heart & brain": [
    { subject: "Heart-Healthy Lifestyle", angle: "Share simple heart-healthy habits — movement, stress management, omega-3 rich foods." },
    { subject: "Brain Fog Solutions", angle: "Discuss common causes of brain fog and natural ways to improve mental clarity. Mention CoQ10 and omega-3." },
    { subject: "Cognitive Health Habits", angle: "Share daily habits that support brain health — learning, sleep, exercise, nutrition." },
  ],
  "beauty & skin": [
    { subject: "Beauty From Within", angle: "Explain how nutrition affects skin, hair, and nails. Mention collagen as a beauty-from-within solution." },
    { subject: "Hydration & Glowing Skin", angle: "Share the connection between hydration and skin health. Position collagen supplements as daily beauty support." },
    { subject: "Anti-Aging Nutrition", angle: "Discuss foods that support youthful skin. Mention antioxidants and collagen as key nutrients." },
  ],
  "weight management": [
    { subject: "Sustainable Weight Habits", angle: "Share practical, sustainable habits for healthy weight management. No crash diets — just consistent choices." },
    { subject: "Metabolism & Movement", angle: "Explain how metabolism works and how to naturally support it. Mention green tea extract as a metabolism-friendly supplement." },
    { subject: "Mindful Eating Tips", angle: "Share mindful eating practices that support healthy weight. Position supplements as a complement, not a replacement." },
  ],
  "stress & sleep": [
    { subject: "Natural Stress Relief", angle: "Share 3 natural stress-management techniques — breathing, movement, adaptogens. Mention ashwagandha as a calming herb." },
    { subject: "Sleep Hygiene Tips", angle: "Share evidence-based sleep hygiene practices. Mention valerian root as a natural sleep support." },
    { subject: "Adaptogens Explained", angle: "Explain what adaptogens are and how they help the body manage stress. Position ashwagandha as a daily adaptogen." },
  ],
  "digestive health": [
    { subject: "Gut Health Basics", angle: "Share the fundamentals of gut health — fiber, probiotics, fermented foods. Position probiotics as daily gut support." },
    { subject: "Bloating Solutions", angle: "Discuss common causes of bloating and natural solutions. Mention digestive enzymes as gentle support." },
  ],
  "eye health": [
    { subject: "Digital Eye Strain Tips", angle: "Share the 20-20-20 rule and other screen-time habits. Mention lutein and zeaxanthin as eye-health nutrients." },
    { subject: "Eye Health Nutrition", angle: "Share foods that support eye health — leafy greens, colorful vegetables. Position eyevit as daily eye support." },
  ],
  "detox & cleanse": [
    { subject: "Natural Detox Habits", angle: "Share daily habits that support the body's natural detox processes — hydration, fiber, movement." },
    { subject: "Liver Health Basics", angle: "Explain the liver's role in detoxification. Mention milk thistle as a liver-supportive herb." },
  ],
  "general wellness": [
    { subject: "Daily Wellness Routine", angle: "Share a simple daily wellness checklist — water, movement, nutrition, rest, gratitude." },
    { subject: "Supplement Basics", angle: "Explain how supplements complement a healthy diet. Position BF Suma as quality daily nutrition support." },
    { subject: "Health is a Journey", angle: "Share an encouraging message about small, consistent steps toward better health." },
  ],
};

/**
 * Get the nurturing topics for a detected need.
 */
function getTopicsForNeed(need: string): Array<{ subject: string; angle: string }> {
  const needLower = need.toLowerCase();

  // Map detected needs to topic categories
  if (needLower.includes("joint") || needLower.includes("knee") || needLower.includes("mobility") || needLower.includes("arthrit")) {
    return NURTURING_TOPICS["joint health"];
  }
  if (needLower.includes("bone") || needLower.includes("calcium") || needLower.includes("osteopor")) {
    return NURTURING_TOPICS["bone strength"];
  }
  if (needLower.includes("immune") || needLower.includes("cold") || needLower.includes("sick") || needLower.includes("flu")) {
    return NURTURING_TOPICS["immune support"];
  }
  if (needLower.includes("energy") || needLower.includes("tired") || needLower.includes("fatigue") || needLower.includes("sleepy")) {
    return NURTURING_TOPICS["energy & vitality"];
  }
  if (needLower.includes("heart") || needLower.includes("brain") || needLower.includes("focus") || needLower.includes("memory") || needLower.includes("cholesterol")) {
    return NURTURING_TOPICS["heart & brain"];
  }
  if (needLower.includes("skin") || needLower.includes("hair") || needLower.includes("nail") || needLower.includes("collagen") || needLower.includes("beauty")) {
    return NURTURING_TOPICS["beauty & skin"];
  }
  if (needLower.includes("weight") || needLower.includes("metabolism") || needLower.includes("fat") || needLower.includes("slim")) {
    return NURTURING_TOPICS["weight management"];
  }
  if (needLower.includes("stress") || needLower.includes("sleep") || needLower.includes("anxiety") || needLower.includes("relax")) {
    return NURTURING_TOPICS["stress & sleep"];
  }
  if (needLower.includes("digest") || needLower.includes("gut") || needLower.includes("bloat") || needLower.includes("stomach")) {
    return NURTURING_TOPICS["digestive health"];
  }
  if (needLower.includes("eye") || needLower.includes("vision") || needLower.includes("screen")) {
    return NURTURING_TOPICS["eye health"];
  }
  if (needLower.includes("detox") || needLower.includes("liver") || needLower.includes("cleanse")) {
    return NURTURING_TOPICS["detox & cleanse"];
  }
  if (needLower.includes("headache") || needLower.includes("pain") || needLower.includes("vitamin") || needLower.includes("general")) {
    return NURTURING_TOPICS["general wellness"];
  }

  return NURTURING_TOPICS["general wellness"];
}

/**
 * Start nurturing a lead. Called when a cold lead is detected.
 */
export const startNurturing = mutation({
  args: {
    leadId: v.id("leads"),
    detectedNeeds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Check if already nurturing this lead
    const existing = await ctx.db
      .query("nurturingSchedules")
      .withIndex("by_lead", (q) => q.eq("leadId", args.leadId))
      .first();

    if (existing) return { alreadyNurturing: true };

    const lead = await ctx.db.get(args.leadId);
    if (!lead) throw new Error("Lead not found");

    // Don't nurture if already converted or ready
    if (lead.status === "converted" || lead.intentLevel === "ready") {
      return { skipped: true, reason: "Lead already converted or ready" };
    }

    // First follow-up in 3-5 days (pick 4 days)
    const firstTouch = Date.now() + 4 * 24 * 60 * 60 * 1000;

    await ctx.db.insert("nurturingSchedules", {
      userId,
      leadId: args.leadId,
      isEnabled: true,
      touchCount: 0,
      maxTouches: 6,
      nextTouchAt: firstTouch,
      topicsSent: [],
      lastTopicIndex: 0,
      customerResponded: false,
      escalationLevel: "warming",
      startedAt: Date.now(),
    });

    return { started: true };
  },
});

/**
 * Cron-compatible: Process nurturing follow-ups for all eligible leads.
 * Sends educational messages to cold leads on schedule.
 */
export const cronProcessNurturing = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();

    // Find all nurturing schedules that are due.
    // SCALE: by_next_touch index + bounded take — the schedules table grows
    // forever, but only a small batch is ever due; the rest drain on the
    // next cron run instead of being gathered by a full-table scan.
    const dueSchedules = (
      await ctx.db
        .query("nurturingSchedules")
        .withIndex("by_next_touch", (q) => q.lt("nextTouchAt", now))
        .take(300)
    ).filter(
      (s) => s.isEnabled && s.escalationLevel !== "stopped",
    );

    let messagesSent = 0;
    let leadsEscalated = 0;
    let leadsStopped = 0;

    for (const schedule of dueSchedules) {
      // Check lead status — stop if converted
      const lead = await ctx.db.get(schedule.leadId);
      if (!lead) {
        await ctx.db.patch(schedule._id, { isEnabled: false, stoppedAt: now, stopReason: "Lead not found" });
        leadsStopped++;
        continue;
      }

      if (lead.status === "converted" || lead.intentLevel === "ready") {
        await ctx.db.patch(schedule._id, {
          isEnabled: false,
          stoppedAt: now,
          stopReason: "Lead converted or ready",
        });
        leadsStopped++;
        continue;
      }

      // Check max touches
      if (schedule.touchCount >= schedule.maxTouches) {
        await ctx.db.patch(schedule._id, {
          isEnabled: false,
          stoppedAt: now,
          stopReason: "Max touches reached",
        });
        leadsStopped++;
        continue;
      }

      // Check if customer responded — adjust frequency
      const history = lead.conversationHistory || [];
      const recentResponses = history.filter(
        (h) => h.role === "customer" && h.timestamp > (schedule.lastTouchAt || schedule.startedAt),
      );

      if (recentResponses.length > 0 && !schedule.customerResponded) {
        // Customer responded — escalate
        // Also try to detect location from their message
        const lastResponse = recentResponses[recentResponses.length - 1];
        const locationPatterns = /(?:i'm in|i live in|based in|from|located in)\s+([a-z\s]+)/i;
        const locMatch = lastResponse.message.toLowerCase().match(locationPatterns);
        if (locMatch && lead.location === undefined) {
          await ctx.db.patch(schedule.leadId, {
            location: locMatch[1].trim(),
          });
        }

        await ctx.db.patch(schedule._id, {
          customerResponded: true,
          lastResponseAt: recentResponses[recentResponses.length - 1].timestamp,
          escalationLevel: "escalated",
          touchCount: schedule.touchCount + 1,
          nextTouchAt: now + 7 * 24 * 60 * 60 * 1000, // Weekly
        });

        // Upgrade lead status
        await ctx.db.patch(schedule.leadId, {
          status: lead.status === "new" ? "contacted" : "interested",
          intentLevel: lead.intentLevel === "curious" ? "interested" : lead.intentLevel,
          updatedAt: now,
        });

        leadsEscalated++;
        continue;
      }

      // Check if customer hasn't engaged after 3 touches — slow down
      if (schedule.touchCount >= 3 && !schedule.customerResponded) {
        // Reduce frequency to bi-weekly
        const nextTouch = now + 14 * 24 * 60 * 60 * 1000;
        await ctx.db.patch(schedule._id, {
          touchCount: schedule.touchCount + 1,
          nextTouchAt: nextTouch,
          lastTouchAt: now,
        });
        messagesSent++;
        continue;
      }

      // Get topics for this lead's detected needs
      const detectedNeeds = lead.detectedNeeds || [];
      const allTopics = detectedNeeds.length > 0
        ? detectedNeeds.flatMap((need) => getTopicsForNeed(need))
        : NURTURING_TOPICS["general wellness"];

      // Pick next topic (rotate through)
      const topicIndex = schedule.lastTopicIndex % allTopics.length;
      const topic = allTopics[topicIndex];

      // Build the nurturing message (stored in conversation history)
      const nurturingMessage = buildNurturingMessage(topic, lead.name);

      // Add to lead's conversation history as an AI message
      const newHistory = [...(lead.conversationHistory || []), {
        role: "ai" as const,
        message: nurturingMessage,
        timestamp: now,
      }].slice(-20);

      await ctx.db.patch(schedule.leadId, {
        conversationHistory: newHistory,
        updatedAt: now,
      });

      // Update schedule
      const nextTouch = now + 7 * 24 * 60 * 60 * 1000; // Weekly
      await ctx.db.patch(schedule._id, {
        touchCount: schedule.touchCount + 1,
        nextTouchAt: nextTouch,
        lastTouchAt: now,
        lastTopicIndex: topicIndex + 1,
        topicsSent: [...schedule.topicsSent, topic.subject],
      });

      messagesSent++;
    }

    return { messagesSent, leadsEscalated, leadsStopped, totalDue: dueSchedules.length };
  },
});

/**
 * Build a nurturing message from a topic.
 */
function buildNurturingMessage(
  topic: { subject: string; angle: string },
  customerName: string,
): string {
  return `[Nurturing Follow-up]\nSubject: ${topic.subject}\n\nHi ${customerName}! 👋\n\n${topic.angle}\n\nWe're here if you ever want to learn more about how BF Suma supplements can support your health goals. No pressure at all — we just want to share helpful tips!\n\nIf you'd like more details or to order, chat with us on WhatsApp. 💚`;
}

/**
 * Record a customer response to a nurturing message.
 * Adjusts the nurturing schedule based on engagement.
 */
export const recordResponse = internalMutation({
  args: {
    leadId: v.id("leads"),
    responsePositive: v.boolean(),
  },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.leadId, userId, "Leads not found");

    const schedule = await ctx.db
      .query("nurturingSchedules")
      .withIndex("by_lead", (q) => q.eq("leadId", args.leadId))
      .first();

    if (!schedule) return { noSchedule: true };

    const now = Date.now();

    if (args.responsePositive) {
      // Positive response — escalate
      await ctx.db.patch(schedule._id, {
        customerResponded: true,
        lastResponseAt: now,
        escalationLevel: "escalated",
      });

      // Upgrade lead
      const lead = await ctx.db.get(args.leadId);
      if (lead) {
        await ctx.db.patch(args.leadId, {
          status: lead.status === "new" ? "contacted" : "interested",
          intentLevel: lead.intentLevel === "curious" ? "interested" : lead.intentLevel,
          updatedAt: now,
        });
      }

      return { escalated: true };
    } else {
      // No response — slow down or stop
      if (schedule.touchCount >= 5) {
        await ctx.db.patch(schedule._id, {
          isEnabled: false,
          stoppedAt: now,
          stopReason: "No engagement after multiple touches",
        });
        return { stopped: true };
      }

      // Reduce frequency
      await ctx.db.patch(schedule._id, {
        nextTouchAt: now + 14 * 24 * 60 * 60 * 1000,
      });

      return { slowed: true };
    }
  },
});

/**
 * Stop nurturing a specific lead.
 */
export const stopNurturing = internalMutation({
  args: { leadId: v.id("leads") },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.leadId, userId, "Leads not found");

    const schedule = await ctx.db
      .query("nurturingSchedules")
      .withIndex("by_lead", (q) => q.eq("leadId", args.leadId))
      .first();

    if (schedule) {
      await ctx.db.patch(schedule._id, {
        isEnabled: false,
        stoppedAt: Date.now(),
        stopReason: "Manually stopped",
      });
    }

    return { stopped: true };
  },
});

/**
 * Get nurturing status for a lead.
 */
export const getNurturingStatus = query({
  args: { leadId: v.id("leads") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("nurturingSchedules")
      .withIndex("by_lead", (q) => q.eq("leadId", args.leadId))
      .first();
  },
});

/**
 * Get all active nurturing schedules for a distributor.
 */
export const listActive = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    return await ctx.db
      .query("nurturingSchedules")
      .withIndex("by_user_enabled", (q) =>
        q.eq("userId", userId).eq("isEnabled", true),
      )
      .collect();
  },
});

/**
 * Get nurturing stats for the weekly report.
 */
export const getNurturingStats = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const all = await ctx.db
      .query("nurturingSchedules")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const active = all.filter((s) => s.isEnabled);
    const escalated = all.filter((s) => s.escalationLevel === "escalated");
    const stopped = all.filter((s) => s.escalationLevel === "stopped");
    const totalTouches = all.reduce((sum, s) => sum + s.touchCount, 0);
    const responded = all.filter((s) => s.customerResponded);

    return {
      total: all.length,
      active: active.length,
      escalated: escalated.length,
      stopped: stopped.length,
      totalTouches,
      responseRate: all.length > 0 ? Math.round((responded.length / all.length) * 100) : 0,
      escalatedCount: escalated.length,
    };
  },
});
