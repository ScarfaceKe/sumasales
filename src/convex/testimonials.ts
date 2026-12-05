import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as subscriptions.ts.
const internal = _internal as any;
import type { Doc } from "./_generated/dataModel";
import { requireUser, requireOwned } from "./ownership";
/**
 * ROW-LEVEL SECURITY: internal-only — userId comes from trusted server
 * pipelines (testimonial request flows run from crons/actions); never
 * browser-callable.
 */
export const requestTestimonial = internalMutation({
  args: {
    userId: v.id("users"),
    leadId: v.id("leads"),
    productName: v.string(),
    purchaseDate: v.string(),
    daysSincePurchase: v.number(),
    channel: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("testimonials")
      .withIndex("by_lead", (q) => q.eq("leadId", args.leadId))
      .filter((q) => q.eq(q.field("productName"), args.productName))
      .first();

    if (existing) return { alreadyRequested: true, testimonialId: existing._id };

    const followUpDays = [7, 14, 21, 30];
    const nextFollowUp = followUpDays.find((d) => d > args.daysSincePurchase) || 30;

    const testimonialId = await ctx.db.insert("testimonials", {
      userId: args.userId,
      leadId: args.leadId,
      productName: args.productName,
      rating: 0,
      text: "",
      language: "en",
      isVerified: false,
      isApproved: false,
      usedAsPost: false,
      followUpCount: 0,
      nextFollowUpDate: new Date(Date.now() + nextFollowUp * 24 * 60 * 60 * 1000).toISOString(),
      requestChannel: args.channel,
      purchaseDate: args.purchaseDate,
    });

    return { testimonialId, alreadyRequested: false };
  },
});

export const generateTestimonialRequest = internalAction({
  args: {
    leadName: v.string(),
    productName: v.string(),
    daysSincePurchase: v.number(),
    channel: v.string(),
    language: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const lang = args.language || "en";

    const prompt = `Generate a friendly ${args.channel} message to request a customer testimonial.
Customer name: ${args.leadName}
Product: ${args.productName}
Days since purchase: ${args.daysSincePurchase}
Language: ${lang === "sw" ? "Swahili" : "English"}

The message should:
- Be warm and personal
- Thank them for their purchase
- Ask about their experience with the product
- Request a short testimonial (1-3 sentences)
- Mention it helps other people discover the product
- Include a rating request (1-5 stars)
- Be concise (under 150 words)
${lang === "sw" ? "Write in natural Swahili, keep BF Suma and product names in English." : ""}

Return ONLY the message text.`;

    const result = await ctx.runAction(internal.ai._generateContentForOwner, {
      prompt,
      maxTokens: 300,
    });

    return { message: result.content };
  },
});

export const submitTestimonial = internalMutation({
  args: {
    testimonialId: v.id("testimonials"),
    rating: v.number(),
    text: v.string(),
    language: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.testimonialId, userId, "Testimonials not found");

    if (args.rating < 1 || args.rating > 5) throw new Error("Rating must be 1-5");
    if (!args.text.trim()) throw new Error("Testimonial text required");

    await ctx.db.patch(args.testimonialId, {
      rating: args.rating,
      text: args.text,
      language: args.language || "en",
    });
  },
});

export const approveTestimonial = internalMutation({
  args: {
    testimonialId: v.id("testimonials"),
    approved: v.boolean(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.testimonialId, { isApproved: args.approved });
  },
});

export const verifyTestimonial = internalMutation({
  args: {
    testimonialId: v.id("testimonials"),
    verified: v.boolean(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.testimonialId, { isVerified: args.verified });
  },
});

export const generateSocialProofPost = internalAction({
  args: {
    testimonials: v.array(
      v.object({
        rating: v.number(),
        text: v.string(),
        productName: v.string(),
        leadName: v.optional(v.string()),
        isVerified: v.boolean(),
      })
    ),
    platform: v.string(),
    style: v.optional(v.string()),
    productFocus: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const testimonialsSummary = args.testimonials
      .map((t) => {
        const stars = "⭐".repeat(t.rating);
        const verified = t.isVerified ? "✓ Verified" : "";
        const name = t.leadName || "Happy Customer";
        return `${name} (${t.productName}): "${t.text}" ${stars} ${verified}`;
      })
      .join("\n");

    const prompt = `Create a compelling ${args.platform} social proof post using these real customer testimonials:

${testimonialsSummary}

Style: ${args.style || "inspiring and authentic"}
${args.productFocus ? `Focus on: ${args.productFocus}` : ""}

Requirements:
- Use the real testimonials (don't fabricate)
- Add relevant emojis
- Include a call-to-action to try the products
- Mention BF Suma
- Keep it ${args.platform === "twitter" ? "under 280 characters" : "engaging and shareable"}
- If testimonials have ratings, mention the average rating
- Make it feel authentic, not salesy

Return ONLY the post content.`;

    const result = await ctx.runAction(internal.ai._generateContentForOwner, {
      prompt,
      maxTokens: 400,
    });

    return { post: result.content };
  },
});

export const markAsPost = internalMutation({
  args: {
    testimonialIds: v.array(v.id("testimonials")),
  },
  handler: async (ctx, args) => {
    for (const id of args.testimonialIds) {
      await ctx.db.patch(id, { usedAsPost: true });
    }
  },
});

/**
 * ROW-LEVEL SECURITY: internal-only — arbitrary-userId testimonial reads
 * are never exposed to the browser.
 */
export const listTestimonials = internalQuery({
  args: {
    userId: v.id("users"),
    productName: v.optional(v.string()),
    isApproved: v.optional(v.boolean()),
    minRating: v.optional(v.number()),
    usedAsPost: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    let q = ctx.db
      .query("testimonials")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc");

    if (args.productName) {
      q = q.filter((q) => q.eq(q.field("productName"), args.productName));
    }
    if (args.isApproved !== undefined) {
      q = q.filter((q) => q.eq(q.field("isApproved"), args.isApproved));
    }
    if (args.minRating) {
      q = q.filter((q) => q.gte(q.field("rating"), args.minRating!));
    }
    if (args.usedAsPost !== undefined) {
      q = q.filter((q) => q.eq(q.field("usedAsPost"), args.usedAsPost!));
    }

    return await q.collect();
  },
});

export const getTestimonialStats = internalQuery({
  args: {
    userId: v.id("users"),
    productName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let q = ctx.db
      .query("testimonials")
      .withIndex("by_user", (q) => q.eq("userId", args.userId));

    if (args.productName) {
      q = q.filter((q) => q.eq(q.field("productName"), args.productName));
    }

    const testimonials = await q.collect();
    const total = testimonials.length;
    const approved = testimonials.filter((t) => t.isApproved).length;
    const verified = testimonials.filter((t) => t.isVerified).length;
    const usedAsPost = testimonials.filter((t) => t.usedAsPost).length;
    const averageRating = total > 0 ? testimonials.reduce((sum, t) => sum + t.rating, 0) / total : 0;
    const ratingDistribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    testimonials.forEach((t) => {
      if (t.rating >= 1 && t.rating <= 5) ratingDistribution[t.rating as keyof typeof ratingDistribution]++;
    });

    return {
      total,
      approved,
      verified,
      usedAsPost,
      averageRating: Math.round(averageRating * 10) / 10,
      ratingDistribution,
      pendingApproval: total - approved,
    };
  },
});

export const deleteTestimonial = internalMutation({
  args: {
    testimonialId: v.id("testimonials"),
  },
  handler: async (ctx, args) => {
    await ctx.db.delete(args.testimonialId);
  },
});

export const generateFollowUpMessages = internalAction({
  args: {
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    // Explicit Doc type breaks the internal-api self-reference inference cycle.
    const testimonials = (await ctx.runQuery(internal.testimonials.listTestimonials, {
      userId: args.userId,
    })) as Doc<"testimonials">[] | null;

    const now = new Date();
    const needsFollowUp = (testimonials ?? []).filter((t: any) => {
      if (t.isApproved || t.followUpCount >= 3) return false;
      if (!t.nextFollowUpDate) return false;
      return new Date(t.nextFollowUpDate) <= now;
    });

    const messages = [];
    for (const t of needsFollowUp.slice(0, 10)) {
      const lang = t.language === "sw" ? "Swahili" : "English";
      const prompt = `Generate follow-up message #${t.followUpCount + 1} to request a testimonial for ${t.productName}.
Customer purchased ${t.purchaseDate ? `${Math.ceil((now.getTime() - new Date(t.purchaseDate).getTime()) / (1000 * 60 * 60 * 24))} days ago` : "recently"}.
Previous follow-ups: ${t.followUpCount}
Language: ${lang}
${lang === "Swahili" ? "Write in natural Swahili." : "Write in English."}

Make it:
- Different from previous follow-ups
- Warm and non-pushy
- Include a specific question about their experience
- Under 100 words`;

      const result = await ctx.runAction(internal.ai._generateContentForOwner, {
        prompt,
        maxTokens: 200,
      });

      messages.push({
        testimonialId: t._id,
        leadId: t.leadId,
        message: result.content,
        followUpCount: t.followUpCount + 1,
        channel: t.requestChannel,
      });
    }

    return { messages };
  },
});

/**
 * Cron-compatible version — processes testimonials for ALL users.
 */
export const cronGenerateFollowUpMessages = internalAction({
  args: {},
  handler: async (ctx) => {
    const allTestimonials = await ctx.runQuery(internal.testimonials.listAllPendingTestimonials, {});
    const now = new Date();
    const needsFollowUp = allTestimonials.filter((t: any) => {
      if (t.isApproved || t.followUpCount >= 3) return false;
      if (!t.nextFollowUpDate) return false;
      return new Date(t.nextFollowUpDate) <= now;
    });

    let count = 0;
    for (const t of needsFollowUp.slice(0, 10)) {
      try {
        const lang = t.language === "sw" ? "Swahili" : "English";
        const prompt = `Generate follow-up message #${t.followUpCount + 1} to request a testimonial for ${t.productName}.\nPrevious follow-ups: ${t.followUpCount}\nLanguage: ${lang}\n${lang === "Swahili" ? "Write in natural Swahili." : "Write in English."}\nMake it warm, non-pushy, under 100 words.`;
        await ctx.runAction(internal.ai._generateContentForOwner, {
          prompt,
          maxTokens: 200,
          userId: t.userId,
        });
        count++;
      } catch { /* skip */ }
    }
    return { processed: count };
  },
});

export const listAllPendingTestimonials = internalQuery({
  args: {},
  handler: async (ctx) => {
    // Cron-compatible: returns all testimonials without auth check
    // Used only by cronGenerateFollowUpMessages action
    return await ctx.db
      .query("testimonials")
      .order("desc")
      .collect();
  },
});
