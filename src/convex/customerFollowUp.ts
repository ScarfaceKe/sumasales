import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as subscriptions.ts.
const internal = _internal as any;

interface FollowUpSequence {
  name: string;
  trigger: "post_purchase" | "no_response" | "birthday" | "reorder_window" | "dosage_missed" | "review_request";
  steps: Array<{
    day: number;
    channel: "whatsapp" | "sms" | "facebook";
    messageType: string;
    template: string;
  }>;
}

const FOLLOW_UP_SEQUENCES: FollowUpSequence[] = [
  {
    name: "Post-Purchase Care",
    trigger: "post_purchase",
    steps: [
      { day: 1, channel: "whatsapp", messageType: "thank_you", template: "Thank you message + product usage tips" },
      { day: 3, channel: "whatsapp", messageType: "check_in", template: "How are you feeling? Any questions?" },
      { day: 7, channel: "sms", messageType: "progress_check", template: "How's your first week? Share your experience!" },
      { day: 14, channel: "whatsapp", messageType: "testimonial_request", template: "Would you recommend this to a friend?" },
      { day: 21, channel: "whatsapp", messageType: "reorder_nudge", template: "Your supply might be running low. Ready to reorder?" },
      { day: 28, channel: "sms", messageType: "reorder_urgent", template: "Last chance to reorder at current price" },
    ],
  },
  {
    name: "Birthday关怀",
    trigger: "birthday",
    steps: [
      { day: 0, channel: "whatsapp", messageType: "birthday_greeting", template: "Happy birthday! Special discount inside" },
      { day: 1, channel: "sms", messageType: "birthday_offer", template: "Your birthday gift: 15% off any product" },
      { day: 3, channel: "whatsapp", messageType: "birthday_reminder", template: "Don't forget to claim your birthday gift!" },
    ],
  },
  {
    name: "Reorder Window",
    trigger: "reorder_window",
    steps: [
      { day: 0, channel: "sms", messageType: "reorder_reminder", template: "Time to reorder! Your ${product} supply is running low" },
      { day: 3, channel: "whatsapp", messageType: "reorder_benefit", template: "Benefits of staying consistent with ${product}" },
      { day: 7, channel: "sms", messageType: "reorder_discount", template: "Special reorder discount for loyal customers" },
      { day: 14, channel: "whatsapp", messageType: "reorder_urgency", template: "Don't break your health streak!" },
    ],
  },
  {
    name: "No Response Follow-Up",
    trigger: "no_response",
    steps: [
      { day: 1, channel: "whatsapp", messageType: "gentle_follow_up", template: "Just checking in! Any questions about ${product}?" },
      { day: 3, channel: "sms", messageType: "value_add", template: "Here's a health tip related to your interest in ${product}" },
      { day: 7, channel: "whatsapp", messageType: "social_proof", template: "See what others are saying about ${product}" },
      { day: 14, channel: "sms", messageType: "final_follow_up", template: "Last chance: Special offer for ${product}" },
    ],
  },
];

export const generateFollowUpMessage = internalAction({
  args: {
    leadId: v.id("leads"),
    messageType: v.string(),
    productName: v.optional(v.string()),
    customContext: v.optional(v.string()),
    language: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const lead: any = await ctx.runQuery(internal.leads.getLeadById, { leadId: args.leadId });
    if (!lead) throw new Error("Lead not found");

    const lang: string = args.language || lead.language || "en";
    const product: string = args.productName || lead.interestedProducts?.[0] || "BF Suma product";

    const prompts: Record<string, string> = {
      thank_you: `Write a warm, personal thank-you message for ${lead.name} who just purchased ${product}. Include usage tips and offer help. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      check_in: `Write a casual, friendly check-in message for ${lead.name} who purchased ${product} 3 days ago. Ask how they're feeling. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      progress_check: `Write a caring progress check message for ${lead.name} who's been using ${product} for a week. Ask about their experience. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      testimonial_request: `Write a genuine testimonial request for ${lead.name} who's been using ${product} for 2 weeks. Ask for a short review. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      reorder_nudge: `Write a casual, friendly reorder reminder for ${lead.name} for ${product}. They might be running low. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      reorder_urgent: `Write an urgent but still warm and friendly reorder message for ${lead.name} for ${product}. Limited time offer. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      birthday_greeting: `Write a genuinely happy birthday message for ${lead.name} with a special 15% discount offer. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      birthday_offer: `Write a warm birthday gift offer message for ${lead.name}. 15% off any product. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      birthday_reminder: `Write a birthday gift reminder for ${lead.name}. Their 15% discount expires soon. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      reorder_reminder: `Write a reorder reminder for ${lead.name} for ${product}. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      reorder_benefit: `Write about the benefits of staying consistent with ${product} for ${lead.name}. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      reorder_discount: `Write a special reorder discount message for loyal customer ${lead.name}. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      reorder_urgency: `Write an urgent reorder message for ${lead.name} - don't break their health streak with ${product}! ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      gentle_follow_up: `Write a gentle follow-up for ${lead.name} who showed interest in ${product} but hasn't responded. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      value_add: `Write a value-adding health tip message for ${lead.name} related to ${product}. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      social_proof: `Write a social proof message for ${lead.name} about ${product}. Share success stories. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      final_follow_up: `Write a final follow-up with a special offer for ${lead.name} for ${product}. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      dosage_reminder: `Write a dosage reminder for ${lead.name} to take their ${product}. Be encouraging. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      health_tip: `Write a health tip for ${lead.name} related to ${product}. Be informative and helpful. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
      special_offer: `Write a special offer message for ${lead.name} for ${product}. Create urgency. ${lang === "sw" ? "Write in natural Swahili. Keep product names in English." : "Write in English."} Add a personal, warm touch. Follow the FOLLOW_UP_HUMAN_TOUCH personality and style.`,
    };

    const prompt: string = prompts[args.messageType as keyof typeof prompts] || prompts.gentle_follow_up;

    const result: any = await ctx.runAction(internal.ai._generateContentForOwner, {
      prompt: prompt + `\n\nKeep it under 200 words. Be warm and personal.`,
      maxTokens: 300,
      // Charge the distributor who owns this lead.
      userId: lead.userId,
    });

    return { message: result.content, language: lang, messageType: args.messageType };
  },
});

/**
 * ROW-LEVEL SECURITY: internal-only. Reads/writes another user's follow-ups
 * must never be invocable from the browser — callers are server pipelines
 * (follow-up sequences, crons) only.
 */
export const scheduleFollowUp = internalMutation({
  args: {
    userId: v.id("users"),
    leadId: v.id("leads"),
    sequenceName: v.string(),
    triggerType: v.string(),
    scheduledDate: v.string(),
    channel: v.string(),
    messageType: v.string(),
    customContext: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("customerFollowUps", {
      userId: args.userId,
      leadId: args.leadId,
      sequenceName: args.sequenceName,
      triggerType: args.triggerType,
      scheduledDate: args.scheduledDate,
      status: "scheduled",
      channel: args.channel,
      messageType: args.messageType,
      customContext: args.customContext,
      followUpNumber: 1,
    });
  },
});

/** Internal: triggered server-side after lead events — never client-callable. */
export const startFollowUpSequence = internalAction({
  args: {
    userId: v.id("users"),
    leadId: v.id("leads"),
    sequenceName: v.string(),
    customContext: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const sequence = FOLLOW_UP_SEQUENCES.find((s) => s.name === args.sequenceName);
    if (!sequence) throw new Error(`Sequence "${args.sequenceName}" not found`);

    const lead = await ctx.runQuery(internal.leads.getLeadById, { leadId: args.leadId });
    if (!lead) throw new Error("Lead not found");

    const now = new Date();

    for (const step of sequence.steps) {
      const scheduledDate = new Date(now.getTime() + step.day * 24 * 60 * 60 * 1000);

      await ctx.runMutation(internal.customerFollowUp.scheduleFollowUp, {
        userId: args.userId,
        leadId: args.leadId,
        sequenceName: args.sequenceName,
        triggerType: sequence.trigger,
        scheduledDate: scheduledDate.toISOString(),
        channel: step.channel,
        messageType: step.messageType,
        customContext: args.customContext,
      });
    }

    return { success: true, stepsScheduled: sequence.steps.length, sequenceName: args.sequenceName };
  },
});

export const processScheduledFollowUps = internalAction({
  args: {},
  handler: async (ctx) => {
    const now = new Date();

    const dueFollowUps: any[] = await ctx.runQuery(internal.customerFollowUp.getDueFollowUps, {
      currentDate: now.toISOString(),
    });

    const results = [];

    for (const followUp of dueFollowUps.slice(0, 20) as any[]) {
      try {
        const lead = await ctx.runQuery(internal.leads.getLeadById, { leadId: followUp.leadId });
        if (!lead) continue;

        const messageResult = await ctx.runAction(internal.customerFollowUp.generateFollowUpMessage, {
          leadId: followUp.leadId,
          messageType: followUp.messageType,
          customContext: followUp.customContext,
        });

        await ctx.runMutation(internal.customerFollowUp.markFollowUpSent, {
          followUpId: followUp._id,
          messageContent: messageResult.message,
        });

        results.push({
          followUpId: followUp._id,
          success: true,
          channel: followUp.channel,
          messageType: followUp.messageType,
        });
      } catch (error) {
        results.push({
          followUpId: followUp._id,
          success: false,
          error: error instanceof Error ? error.message : "Unknown error",
        });
      }
    }

    return {
      processed: results.length,
      successful: results.filter((r) => r.success).length,
      failed: results.filter((r) => !r.success).length,
      results,
    };
  },
});

export const getDueFollowUps = internalQuery({
  args: {
    currentDate: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("customerFollowUps")
      .withIndex("by_status", (q) => q.eq("status", "scheduled"))
      .filter((q) => q.lte(q.field("scheduledDate"), args.currentDate))
      .collect();
  },
});

export const markFollowUpSent = internalMutation({
  args: {
    followUpId: v.id("customerFollowUps"),
    messageContent: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.followUpId, {
      status: "sent",
      sentAt: new Date().toISOString(),
      messageContent: args.messageContent,
    });
  },
});

/**
 * ROW-LEVEL SECURITY: internal-only. The userId arg is supplied by trusted
 * server callers; never expose arbitrary-userId reads to the browser.
 */
export const listFollowUps = internalQuery({
  args: {
    userId: v.id("users"),
    leadId: v.optional(v.id("leads")),
    status: v.optional(v.string()),
    sequenceName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let q = ctx.db
      .query("customerFollowUps")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc");

    if (args.leadId) {
      q = q.filter((q) => q.eq(q.field("leadId"), args.leadId));
    }
    if (args.status) {
      q = q.filter((q) => q.eq(q.field("status"), args.status));
    }
    if (args.sequenceName) {
      q = q.filter((q) => q.eq(q.field("sequenceName"), args.sequenceName));
    }

    return await q.collect();
  },
});

export const getFollowUpStats = internalQuery({
  args: {
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const followUps = await ctx.db
      .query("customerFollowUps")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    const total = followUps.length;
    const scheduled = followUps.filter((f) => f.status === "scheduled").length;
    const sent = followUps.filter((f) => f.status === "sent").length;
    const responded = followUps.filter((f) => f.status === "responded").length;

    const bySequence: Record<string, number> = {};
    followUps.forEach((f) => {
      bySequence[f.sequenceName] = (bySequence[f.sequenceName] || 0) + 1;
    });

    const byChannel: Record<string, number> = {};
    followUps.forEach((f) => {
      byChannel[f.channel] = (byChannel[f.channel] || 0) + 1;
    });

    return {
      total,
      scheduled,
      sent,
      responded,
      responseRate: sent > 0 ? Math.round((responded / sent) * 100) : 0,
      bySequence,
      byChannel,
    };
  },
});

export const cancelFollowUpSequence = internalMutation({
  args: {
    userId: v.id("users"),
    leadId: v.id("leads"),
    sequenceName: v.string(),
  },
  handler: async (ctx, args) => {
    const followUps = await ctx.db
      .query("customerFollowUps")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .filter((q) => q.eq(q.field("leadId"), args.leadId))
      .filter((q) => q.eq(q.field("sequenceName"), args.sequenceName))
      .filter((q) => q.eq(q.field("status"), "scheduled"))
      .collect();

    for (const f of followUps) {
      await ctx.db.patch(f._id, { status: "cancelled" });
    }

    return { cancelled: followUps.length };
  },
});
