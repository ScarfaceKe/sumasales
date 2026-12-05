import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { query, mutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { whatsappLinkFrom } from "./postCopyPolicy";
import { internal as _internal } from "./_generated/api";
const internal = _internal as any;

/**
 * Lifecycle stages and their messaging styles.
 */
const STAGE_CONFIG = {
  curious: {
    label: "Curious",
    emoji: "❓",
    style: "gentle, educational, trust-building",
    goal: "Build awareness and trust through value-driven content",
    maxDaysWithoutEngagement: 14,
    escalationSignals: ["asks about product", "mentions health need", "asks about price", "asks about ingredients"],
    downgradeSignals: ["no response after 3 touches", "unsubscribes", "marks as spam"],
  },
  interested: {
    label: "Interested",
    emoji: "💡",
    style: "persuasive, product-focused, supportive",
    goal: "Deepen interest with product recommendations and social proof",
    maxDaysWithoutEngagement: 10,
    escalationSignals: ["asks about delivery", "asks about price", "asks how to order", "mentions location", "says want to buy"],
    downgradeSignals: ["no response after 2 touches", "asks to stop", "ignores product recommendation"],
  },
  ready: {
    label: "Ready",
    emoji: "🔥",
    style: "direct, closing-oriented, CTA-heavy",
    goal: "Close the sale quickly via WhatsApp or call",
    maxDaysWithoutEngagement: 5,
    escalationSignals: ["confirms purchase", "provides payment info", "asks for invoice"],
    downgradeSignals: ["no response after 1 touch", "says not interested anymore", "goes silent for 3+ days"],
  },
  converted: {
    label: "Converted",
    emoji: "✅",
    style: "gratitude, loyalty, upsell",
    goal: "Build loyalty and encourage repeat purchases",
    maxDaysWithoutEngagement: 30,
    escalationSignals: ["asks about other products", "refers friend", "wants to reorder"],
    downgradeSignals: [],
  },
} as const;

type Stage = keyof typeof STAGE_CONFIG;

/** Leads may carry intentLevel "none" or a value from an older pipeline. */
function normalizeStage(value: unknown): Stage {
  return value === "curious" || value === "interested" || value === "ready" || value === "converted"
    ? value
    : "curious";
}

/**
 * Analyze a customer message and determine if it signals a stage transition.
 */
function analyzeStageSignals(
  message: string,
  currentStage: Stage,
  _conversationHistory: Array<{ role: string; message: string; timestamp: number }>,
): { shouldTransition: boolean; newStage?: Stage; reason?: string } {
  const msg = message.toLowerCase();
  const config = STAGE_CONFIG[currentStage];

  // Check escalation signals for current stage
  for (const signal of config.escalationSignals) {
    if (
      (signal === "asks about product" && (msg.includes("what does") || msg.includes("tell me about") || msg.includes("how does") || msg.includes("benefits of"))) ||
      (signal === "mentions health need" && (msg.includes("i have") || msg.includes("i feel") || msg.includes("my") && (msg.includes("hurt") || msg.includes("pain") || msg.includes("problem")))) ||
      (signal === "asks about price" && (msg.includes("how much") || msg.includes("price") || msg.includes("cost") || msg.includes("afford"))) ||
      (signal === "asks about ingredients" && (msg.includes("what's in") || msg.includes("ingredient") || msg.includes("成分"))) ||
      (signal === "asks about delivery" && (msg.includes("deliver") || msg.includes("ship") || msg.includes("how do i get"))) ||
      (signal === "asks how to order" && (msg.includes("how to buy") || msg.includes("how to order") || msg.includes("where can i"))) ||
      (signal === "mentions location" && (msg.includes("i'm in") || msg.includes("i live in") || msg.includes("based in") || msg.includes("location"))) ||
      (signal === "says want to buy" && (msg.includes("i want") || msg.includes("i need") || msg.includes("i'll take") || msg.includes("let me buy"))) ||
      (signal === "confirms purchase" && (msg.includes("yes i want") || msg.includes("let's do it") || msg.includes("proceed") || msg.includes("confirm"))) ||
      (signal === "asks about other products" && (msg.includes("what else") || msg.includes("other products") || msg.includes("anything for"))) ||
      (signal === "refers friend" && (msg.includes("my friend") || msg.includes("my mom") || msg.includes("my husband") || msg.includes("my wife")))
    ) {
      const stageOrder: Stage[] = ["curious", "interested", "ready", "converted"];
      const currentIdx = stageOrder.indexOf(currentStage);
      const nextIdx = Math.min(currentIdx + 1, stageOrder.length - 1);

      if (nextIdx > currentIdx) {
        return {
          shouldTransition: true,
          newStage: stageOrder[nextIdx],
          reason: signal,
        };
      }
    }
  }

  // Check downgrade signals
  for (const signal of config.downgradeSignals) {
    if (
      (signal === "asks to stop" && (msg.includes("stop") || msg.includes("unsubscribe") || msg.includes("don't contact"))) ||
      (signal === "asks to stop" && (msg.includes("not interested") || msg.includes("leave me alone"))) ||
      (signal === "says not interested anymore" && (msg.includes("not interested") || msg.includes("changed my mind") || msg.includes("never mind")))
    ) {
      const stageOrder: Stage[] = ["curious", "interested", "ready", "converted"];
      const currentIdx = stageOrder.indexOf(currentStage);
      const prevIdx = Math.max(currentIdx - 1, 0);

      if (prevIdx < currentIdx) {
        return {
          shouldTransition: true,
          newStage: stageOrder[prevIdx],
          reason: signal,
        };
      }
    }
  }

  return { shouldTransition: false };
}

/**
 * Generate a lifecycle-appropriate message for a customer's current stage.
 */
function generateLifecycleMessage(
  stage: Stage,
  customerName: string,
  productName: string,
  detectedNeeds: string[],
  whatsappLink: string | null,
  _touchCount: number,
): string {
  const needs = detectedNeeds.length > 0 ? detectedNeeds[0] : "your health goals";
  // A DEAD LINK IS NOT A CTA: with no usable number the message asks the
  // customer to reply here instead of shipping "https://wa.me/".
  const waCta = (label: string) =>
    whatsappLink ? `${label}: ${whatsappLink}` : `Reply here and we'll help you personally.`;

  switch (stage) {
    case "curious":
      return [
        `Hi ${customerName}! 👋`,
        ``,
        `We noticed you were interested in learning more about ${needs}. That's great!`,
        ``,
        `Here's something helpful: BF Suma supplements are designed to support your body naturally. Each product is formulated with quality ingredients that work with your body's own systems.`,
        ``,
        `No pressure at all — we just want to share useful information. If you ever have questions about how BF Suma can support ${needs}, we're here to help! 💚`,
        ``,
        waCta("Chat with us anytime on WhatsApp"),
      ].join("\n");

    case "interested":
      return [
        `Hi ${customerName}! 😊`,
        ``,
        `Following up on your interest in ${needs} — we'd love to help you find the right solution.`,
        ``,
        `${productName} is one of our most popular products for ${needs}. Here's why customers love it:`,
        `• Made with natural, quality ingredients`,
        `• Designed to support your body naturally`,
        `• Easy to incorporate into your daily routine`,
        ``,
        `Would you like to know more about how it works? We can also help you decide if it's the right fit for your needs.`,
        ``,
        waCta("Chat with us on WhatsApp"),
      ].join("\n");

    case "ready":
      return [
        `Hi ${customerName}! 🔥`,
        ``,
        `Great news — ${productName} is available and ready for you!`,
        ``,
        `Here's how to get started:`,
        `1. Chat with us on WhatsApp to confirm your order`,
        `2. We'll help you choose the right quantity`,
        `3. Delivery is available to your area`,
        ``,
        `Ready to get started? Click the link below and let's get ${productName} on its way to you! 🚀`,
        ``,
        waCta("WhatsApp"),
      ].join("\n");

    case "converted":
      return [
        `Hi ${customerName}! 💚`,
        ``,
        `Thank you for choosing BF Suma! We hope you're enjoying ${productName}.`,
        ``,
        `Here are a few tips to get the most out of your supplement:`,
        `• Take it consistently for best results`,
        `• Pair it with a healthy diet and regular movement`,
        `• Stay hydrated throughout the day`,
        ``,
        `If you have any questions about your product, or if you'd like to explore other BF Suma supplements, we're always here to help!`,
        ``,
        waCta("Chat with us on WhatsApp"),
      ].join("\n");
  }
}

/**
 * Process lifecycle transitions for all leads.
 * Runs daily to evaluate stage changes and send appropriate messages.
 */
export const cronProcessLifecycle = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const allLeads = await ctx.db.query("leads").collect();

    let transitions = 0;
    let messagesSent = 0;
    const significantChanges: Array<{
      leadName: string;
      fromStage: string;
      toStage: string;
      reason: string;
    }> = [];

    for (const lead of allLeads) {
      const currentStage = normalizeStage(lead.intentLevel);
      const history = lead.conversationHistory || [];

      // Analyze latest customer message for stage signals
      const customerMessages = history.filter((h) => h.role === "customer");
      if (customerMessages.length > 0) {
        const latestMessage = customerMessages[customerMessages.length - 1];
        const analysis = analyzeStageSignals(latestMessage.message, currentStage, history);

        if (analysis.shouldTransition && analysis.newStage) {
          const fromStage = currentStage;
          const toStage = analysis.newStage;

          // Update lead's intent level and status
          let newStatus: "new" | "contacted" | "interested" | "converted" = lead.status;
          if (toStage === "interested") newStatus = "contacted";
          else if (toStage === "ready") newStatus = "interested";
          else if (toStage === "converted") newStatus = "converted";

          await ctx.db.patch(lead._id, {
            intentLevel: toStage,
            status: newStatus,
            updatedAt: now,
          });

          // Generate appropriate message for new stage
          const productName = lead.interestedProducts[0] || "BF Suma supplements";
          // THE LEAD'S OWN DISTRIBUTOR'S REAL NUMBER — shop row first, then
          // the number given at signup, normalised. A missing number means
          // no link at all (never the dead "https://wa.me/").
          let ownerWaLink: string | null = null;
          try {
            const [ownerStore, ownerUser] = await Promise.all([
              ctx.runQuery(internal.igEngagement._getStoreByUser, { userId: lead.userId }),
              ctx.runQuery(internal.users.getById, { userId: lead.userId }),
            ]);
            ownerWaLink = whatsappLinkFrom(
              ownerStore?.whatsappNumber,
              (ownerUser as { whatsappNumber?: string } | null)?.whatsappNumber,
            );
          } catch {
            ownerWaLink = null;
          }
          const message = generateLifecycleMessage(
            toStage,
            lead.name,
            productName,
            lead.detectedNeeds || [],
            ownerWaLink,
            history.length,
          );

          // Record the transition
          await ctx.db.insert("lifecycleEvents", {
            userId: lead.userId,
            leadId: lead._id,
            fromStage,
            toStage,
            trigger: analysis.reason || "engagement signal",
            messageSent: message,
            createdAt: now,
          });

          // Add lifecycle message to conversation history
          const newHistory = [...history, {
            role: "ai" as const,
            message,
            timestamp: now,
          }].slice(-20);

          await ctx.db.patch(lead._id, {
            conversationHistory: newHistory,
          });

          transitions++;
          messagesSent++;

          // Track significant changes (stage jumps or direction changes)
          if (fromStage !== toStage) {
            significantChanges.push({
              leadName: lead.name,
              fromStage: STAGE_CONFIG[fromStage as Stage]?.label || fromStage,
              toStage: STAGE_CONFIG[toStage].label,
              reason: analysis.reason || "engagement signal",
            });
          }
        }
      }

      // Check for time-based downgrades (no engagement)
      const config = STAGE_CONFIG[currentStage];
      if (config.maxDaysWithoutEngagement > 0 && currentStage !== "converted") {
        const lastActivity = history.length > 0
          ? history[history.length - 1].timestamp
          : lead.createdAt;

        const daysSinceActivity = (now - lastActivity) / (24 * 60 * 60 * 1000);

        if (daysSinceActivity > config.maxDaysWithoutEngagement) {
          const stageOrder: Stage[] = ["curious", "interested", "ready", "converted"];
          const currentIdx = stageOrder.indexOf(currentStage);
          const prevIdx = Math.max(currentIdx - 1, 0);

          if (prevIdx < currentIdx) {
            const newStage = stageOrder[prevIdx];

            await ctx.db.patch(lead._id, {
              intentLevel: newStage,
              updatedAt: now,
            });

            await ctx.db.insert("lifecycleEvents", {
              userId: lead.userId,
              leadId: lead._id,
              fromStage: currentStage,
              toStage: newStage,
              trigger: `No engagement for ${Math.round(daysSinceActivity)} days`,
              messageSent: "",
              createdAt: now,
            });

            transitions++;
          }
        }
      }
    }

    return { transitions, messagesSent, significantChanges };
  },
});

/**
 * Get lifecycle summary for a distributor.
 */
export const getLifecycleSummary = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const events = await ctx.db
      .query("lifecycleEvents")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(50);

    if (events.length === 0) {
      return {
        totalTransitions: 0,
        recentTransitions: [],
        stageDistribution: { curious: 0, interested: 0, ready: 0, converted: 0 },
        topTriggers: [],
      };
    }

    // Count stage distribution from leads
    const leads = await ctx.db
      .query("leads")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    const stageDistribution = {
      curious: leads.filter((l) => l.intentLevel === "curious").length,
      interested: leads.filter((l) => l.intentLevel === "interested").length,
      ready: leads.filter((l) => l.intentLevel === "ready").length,
      converted: leads.filter((l) => l.intentLevel === "converted").length,
    };

    // Count triggers
    const triggerCounts = new Map<string, number>();
    for (const event of events) {
      triggerCounts.set(event.trigger, (triggerCounts.get(event.trigger) || 0) + 1);
    }
    const topTriggers = Array.from(triggerCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([trigger, count]) => ({ trigger, count }));

    return {
      totalTransitions: events.length,
      recentTransitions: events.slice(0, 10),
      stageDistribution,
      topTriggers,
    };
  },
});

/**
 * Record a lifecycle event manually (e.g., when a sale completes via WhatsApp).
 */
export const recordConversion = mutation({
  args: {
    leadId: v.id("leads"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const lead = await ctx.db.get(args.leadId);
    if (!lead) throw new Error("Lead not found");

    const fromStage = normalizeStage(lead.intentLevel);

    await ctx.db.patch(args.leadId, {
      intentLevel: "converted",
      status: "converted",
      whatsappRedirected: true,
      updatedAt: Date.now(),
    });

    await ctx.db.insert("lifecycleEvents", {
      userId,
      leadId: args.leadId,
      fromStage,
      toStage: "converted",
      trigger: "Sale completed",
      messageSent: "",
      createdAt: Date.now(),
    });

    return { converted: true };
  },
});
