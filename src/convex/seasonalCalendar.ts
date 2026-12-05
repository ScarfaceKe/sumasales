import { v } from "convex/values";
import { internalAction, internalMutation, internalQuery, query } from "./_generated/server";
import { internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as subscriptions.ts.
const internal = _internal as any;

interface SeasonalEvent {
  name: string;
  date: string;
  type: "holiday" | "health" | "cultural" | "promotional" | "back_to_school" | "fitness";
  regions: string[];
  themes: string[];
  productSuggestions: string[];
  contentAngles: string[];
  emojis: string[];
  preparationDays: number;
}

const SEASONAL_CALENDAR: SeasonalEvent[] = [
  {
    name: "New Year Health Resolutions",
    date: "2026-01-01",    type: "holiday",
    regions: ["Kenya", "Uganda", "Tanzania", "East Africa"],
    themes: ["new beginnings", "health goals", "detox", "fresh start"],
    productSuggestions: ["Detox Tea", "Weight Management Bundle", "Omega-3", "Probiotics"],
    contentAngles: [
      "New Year health resolution checklist",
      "Start 2026 with better health",
      "30-day health transformation challenge",
      "Your body deserves better this year",
    ],
    emojis: ["🎉", "🎊", "✨", "💪", "🏋️"],
    preparationDays: 14,
  },
  {
    name: "Valentine's Day Health & Wellness",
    date: "2026-02-14",
    type: "cultural",
    regions: ["Kenya", "Uganda", "Tanzania"],
    themes: ["love", "self-care", "couples health", "heart health"],
    productSuggestions: ["Heart Health Formula", "Collagen Plus", "Energy Booster", "Libido Support"],
    contentAngles: [
      "Show love with better health",
      "Couples health goals for 2026",
      "Heart health is the greatest love",
      "Self-care is the best Valentine",
    ],
    emojis: ["❤️", "💕", "💝", "🥰", "💗"],
    preparationDays: 10,
  },
  {
    name: "International Women's Day",
    date: "2026-03-08",
    type: "cultural",
    regions: ["Kenya", "Uganda", "Tanzania", "East Africa"],
    themes: ["women empowerment", "women's health", "beauty from within", "strength"],
    productSuggestions: ["Women's Health Formula", "Collagen", "Iron Supplement", "Skin Radiance"],
    contentAngles: [
      "Strong women, strong health",
      "Invest in yourself this Women's Day",
      "Beauty starts from within",
      "Celebrating women's health journey",
    ],
    emojis: ["👩", "💪", "👑", "🌸", "💜"],
    preparationDays: 10,
  },
  {
    name: "Easter Wellness",
    date: "2026-04-05",    type: "holiday",
    regions: ["Kenya", "Uganda", "Tanzania"],
    themes: ["renewal", "family health", "spring cleaning", "detox"],
    productSuggestions: ["Detox Bundle", "Immunity Boost", "Family Health Pack", "Digestive Health"],
    contentAngles: [
      "Easter health renewal challenge",
      "Family health this Easter season",
      "Spring clean your health routine",
      "New season, healthier you",
    ],
    emojis: ["🐣", "🐰", "🌿", "✨", "💪"],
    preparationDays: 10,
  },
  {
    name: "Eid al-Fitr (End of Ramadan)",
    date: "2026-03-30",
    type: "cultural",
    regions: ["Kenya", "Tanzania"],
    themes: ["post-Ramadan health", "recovery", "family wellness", "gratitude"],
    productSuggestions: ["Energy Recovery", "Digestive Health", "Vitamin Pack", "Joint Health"],
    contentAngles: [
      "Post-Ramadan health recovery",
      "Restore your energy after fasting",
      "Healthy celebration with family",
      "Nutrition after spiritual renewal",
    ],
    emojis: ["🌙", "✨", "🙏", "💪", "🌟"],
    preparationDays: 7,
  },
  {
    name: "Madaraka Day (Kenya)",
    date: "2026-06-01",
    type: "cultural",
    regions: ["Kenya"],
    themes: ["national pride", "Kenyan health", "community wellness", "strength"],
    productSuggestions: ["Energy Booster", "Immunity Support", "Joint Health", "Daily Vitality"],
    contentAngles: [
      "Kenyan strength starts with health",
      "Proudly Kenyan health journey",
      "Community wellness this Madaraka Day",
      "Strong nation, healthy citizens",
    ],
    emojis: ["🇰🇪", "💪", "🌟", "❤️", "🎉"],
    preparationDays: 7,
  },
  {
    name: "World Health Day",
    date: "2026-04-07",
    type: "health",
    regions: ["Kenya", "Uganda", "Tanzania", "East Africa"],
    themes: ["global health", "prevention", "wellness", "education"],
    productSuggestions: ["Complete Health Bundle", "Immunity", "Omega-3", "Probiotics"],
    contentAngles: [
      "Your health is your wealth",
      "Prevention is better than cure",
      "World Health Day special offer",
      "Invest in health today",
    ],
    emojis: ["🌍", "💚", "🏥", "💪", "✨"],
    preparationDays: 10,
  },
  {
    name: "Mashujaa Day (Kenya Heroes Day)",
    date: "2026-10-20",
    type: "cultural",
    regions: ["Kenya"],
    themes: ["heroes", "strength", "legacy", "health heroes"],
    productSuggestions: ["Energy Booster", "Joint Health", "Heart Health", "Men's/Women's Health"],
    contentAngles: [
      "Be a health hero for your family",
      "Honor heroes with better health",
      "Strong heroes need strong health",
      "Your health legacy starts today",
    ],
    emojis: ["🦸", "💪", "🇰🇪", "🌟", "❤️"],
    preparationDays: 7,
  },
  {
    name: "African Vaccination Week",
    date: "2026-04-24",
    type: "health",
    regions: ["Kenya", "Uganda", "Tanzania", "East Africa"],
    themes: ["immunity", "prevention", "child health", "community health"],
    productSuggestions: ["Kids Immunity", "Vitamin C", "Zinc", "Daily Multivitamin"],
    contentAngles: [
      "Boost immunity naturally",
      "Strong immunity for strong kids",
      "Prevention through nutrition",
      "African health, African solutions",
    ],
    emojis: ["💉", "🛡️", "👶", "💚", "🏥"],
    preparationDays: 10,
  },
  {
    name: "Uhuru/Tujuhimo Day (Kenya Independence)",
    date: "2026-12-12",
    type: "cultural",
    regions: ["Kenya"],
    themes: ["independence", "national health", "pride", "celebration"],
    productSuggestions: ["Energy Booster", "Complete Health Pack", "Daily Vitality", "Immunity"],
    contentAngles: [
      "Independent nation, healthy citizens",
      "Celebrate freedom with better health",
      "Kenya's health independence",
      "Freedom to be healthy",
    ],
    emojis: ["🇰🇪", "🎉", "💪", "🌟", "❤️"],
    preparationDays: 7,
  },
  {
    name: "Christmas & Holiday Season",
    date: "2026-12-25",    type: "holiday",
    regions: ["Kenya", "Uganda", "Tanzania", "East Africa"],
    themes: ["gift giving", "family", "celebration", "health gifts"],
    productSuggestions: ["Holiday Gift Bundle", "Family Health Pack", "Premium Supplement Set", "Collagen Gift Set"],
    contentAngles: [
      "Give the gift of health",
      "Holiday health bundle special",
      "Family wellness this Christmas",
      "Health is the best gift",
    ],
    emojis: ["🎄", "🎁", "✨", "❤️", "🌟"],
    preparationDays: 21,
  },
  {
    name: "Back to School",
    date: "2026-01-05",
    type: "back_to_school",
    regions: ["Kenya", "Uganda", "Tanzania"],
    themes: ["children health", "brain health", "concentration", "family nutrition"],
    productSuggestions: ["Kids Brain Health", "Children's Multivitamin", "Omega-3 Kids", "Iron Supplement"],
    contentAngles: [
      "Smart kids start with smart nutrition",
      "Back to school health essentials",
      "Brain-boosting supplements for students",
      "Healthy kids, happy learning",
    ],
    emojis: ["📚", "🎒", "🧠", "💡", "✨"],
    preparationDays: 10,
  },
  {
    name: "Ramadan Health",
    date: "2026-02-17",
    type: "cultural",
    regions: ["Kenya", "Tanzania"],
    themes: ["fasting health", "energy during fasting", "nutrition", "spiritual wellness"],
    productSuggestions: ["Energy Sustainer", "Hydration Support", "Digestive Health", "Vitamin Pack"],
    contentAngles: [
      "Stay healthy during Ramadan",
      "Nutrition tips for fasting",
      "Energy through the holy month",
      "Healthy Ramadan guide",
    ],
    emojis: ["🌙", "✨", "🙏", "💪", "💚"],
    preparationDays: 10,
  },
  {
    name: "Marathon Season (Nairobi & Regional)",
    date: "2026-09-27",
    type: "fitness",
    regions: ["Kenya", "Uganda", "Tanzania"],
    themes: ["fitness", "athletic performance", "recovery", "endurance"],
    productSuggestions: ["Sports Nutrition Bundle", "Joint Health", "Energy Booster", "Protein Plus"],
    contentAngles: [
      "Fuel your marathon with BF Suma",
      "Recovery starts with nutrition",
      "Run further with better health",
      "Athletes trust BF Suma",
    ],
    emojis: ["🏃", "🏅", "💪", "⚡", "🏆"],
    preparationDays: 14,
  },
  {
    name: "School Exams Period",
    date: "2026-10-26",
    type: "back_to_school",
    regions: ["Kenya", "Uganda", "Tanzania"],
    themes: ["brain health", "concentration", "exam stress", "student nutrition"],
    productSuggestions: ["Brain Health", "Omega-3", "B-Complex", "Energy Booster"],
    contentAngles: [
      "Exam season brain fuel",
      "Help students focus naturally",
      "Beat exam stress with nutrition",
      "Brain-boosting during exams",
    ],
    emojis: ["📝", "🧠", "💡", "📚", "✨"],
    preparationDays: 10,
  },
  {
    name: "World Diabetes Day",
    date: "2026-11-14",
    type: "health",
    regions: ["Kenya", "Uganda", "Tanzania", "East Africa"],
    themes: ["diabetes awareness", "blood sugar management", "preventive health"],
    productSuggestions: ["Blood Sugar Support", "Gluco Balance", "Fiber Supplement", "Chromium"],
    contentAngles: [
      "Diabetes awareness and prevention",
      "Manage blood sugar naturally",
      "Prevention through nutrition",
      "Understanding diabetes risk",
    ],
    emojis: ["🔵", "🏥", "💪", "🥗", "✨"],
    preparationDays: 10,
  },
  {
    name: "International Men's Day",
    date: "2026-11-19",
    type: "cultural",
    regions: ["Kenya", "Uganda", "Tanzania"],
    themes: ["men's health", "prostate health", "testosterone", "fitness"],
    productSuggestions: ["Men's Health Formula", "Prostate Support", "Testosterone Booster", "Joint Health"],
    contentAngles: [
      "Men's health matters",
      "Prostate health awareness",
      "Strong men prioritize health",
      "Men's wellness journey",
    ],
    emojis: ["👨", "💪", "❤️", "🏥", "✨"],
    preparationDays: 7,
  },
  {
    name: "Diwali (Indian Community in East Africa)",
    date: "2026-10-20",
    type: "cultural",
    regions: ["Kenya", "Tanzania"],
    themes: ["celebration", "family health", "light", "prosperity"],
    productSuggestions: ["Family Health Pack", "Energy Booster", "Immunity", "Digestive Health"],
    contentAngles: [
      "Light up your health this Diwali",
      "Prosperity through wellness",
      "Family health celebration",
      "Festival of health and happiness",
    ],
    emojis: ["🪔", "✨", "🌟", "❤️", "🎉"],
    preparationDays: 10,
  },
];

/**
 * ROW-LEVEL SECURITY: internal-only — takes a userId from trusted server
 * callers (crons/pipelines); never browser-callable.
 */
export const generateSeasonalContent = internalAction({
  args: {
    userId: v.id("users"),
    platform: v.string(),
    eventType: v.optional(v.string()),
    region: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = new Date();
    const upcomingEvents = SEASONAL_CALENDAR.filter((event) => {
      const eventDate = new Date(event.date);
      const daysUntil = Math.ceil((eventDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      if (args.region && !event.regions.includes(args.region) && !event.regions.includes("East Africa")) {
        return false;
      }
      if (args.eventType && event.type !== args.eventType) return false;
      return daysUntil >= 0 && daysUntil <= event.preparationDays;
    });

    if (upcomingEvents.length === 0) {
      return { events: [], message: "No upcoming seasonal events in preparation window" };
    }

    const eventContents = [];

    for (const event of upcomingEvents.slice(0, 3)) {
      const prompt = `Create a ${args.platform} post for the upcoming "${event.name}" event.
Themes: ${event.themes.join(", ")}
Suggested products: ${event.productSuggestions.join(", ")}
Content angles: ${event.contentAngles.join(", ")}
Region: ${args.region || "East Africa"}
Use emojis: ${event.emojis.join(" ")}
Make it engaging, culturally appropriate, and include a call-to-action to contact a BF Suma distributor.`;

      const content = await ctx.runAction(internal.ai._generateContentForOwner, {
        userId: args.userId,
        prompt,
        maxTokens: 400,
      });

      eventContents.push({
        eventName: event.name,
        eventDate: event.date,
        eventType: event.type,
        content: content.content,
        products: event.productSuggestions,
        daysUntil: Math.ceil((new Date(event.date).getTime() - now.getTime()) / (1000 * 60 * 60 * 24)),
      });
    }

    return { events: eventContents };
  },
});

export const listUpcomingEvents = query({
  args: {
    region: v.optional(v.string()),
    eventType: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const now = new Date();
    const limit = args.limit || 10;

    let events = SEASONAL_CALENDAR.map((event) => {
      const eventDate = new Date(event.date);
      const daysUntil = Math.ceil((eventDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      return { ...event, daysUntil };
    });

    if (args.region) {
      events = events.filter((e) => e.regions.includes(args.region!) || e.regions.includes("East Africa"));
    }
    if (args.eventType) {
      events = events.filter((e) => e.type === args.eventType);
    }

    events.sort((a, b) => a.daysUntil - b.daysUntil);

    return events.slice(0, limit);
  },
});

export const getEventDetails = query({
  args: {
    eventName: v.string(),
  },
  handler: async (ctx, args) => {
    return SEASONAL_CALENDAR.find((e) => e.name === args.eventName) || null;
  },
});

export const generateEventContentCalendar = internalAction({
  args: {
    eventName: v.string(),
    platform: v.string(),
    region: v.optional(v.string()),
    days: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const event = SEASONAL_CALENDAR.find((e) => e.name === args.eventName);
    if (!event) throw new Error(`Event "${args.eventName}" not found`);

    const days = args.days || event.preparationDays;
    const calendar = [];

    for (let i = days; i >= 0; i--) {
      const phase = i > days * 0.7 ? "teaser" : i > days * 0.3 ? "engagement" : "conversion";
      const phasePrompts: Record<string, string> = {
        teaser: `Create a teaser ${args.platform} post for "${event.name}". Build anticipation. Use: ${event.emojis.join(" ")}. Theme: ${event.themes[0]}. Keep it mysterious and exciting.`,
        engagement: `Create an engaging ${args.platform} post for "${event.name}" preparation. Educate about: ${event.productSuggestions[0]} benefits for this occasion. Use: ${event.emojis.join(" ")}. Include tips.`,
        conversion: `Create a sales-focused ${args.platform} post for "${event.name}". Promote: ${event.productSuggestions.join(", ")}. Use: ${event.emojis.join(" ")}. Strong call-to-action to order.`,
      };

      // Shared event content: not tied to one distributor, so this is a
      // system call charged to the owner's global ceiling.
      const content = await ctx.runAction(internal.ai._generateContentForOwner, {
        prompt: phasePrompts[phase],
        maxTokens: 300,
      });

      calendar.push({
        day: i,
        phase,
        content: content.content,
        products: event.productSuggestions,
      });
    }

    return { calendar, eventName: event.name, totalDays: days + 1 };
  },
});

/**
 * ROW-LEVEL SECURITY: internal-only — userId comes from trusted server
 * pipelines; never browser-callable.
 */
export const storeSeasonalPlan = internalMutation({
  args: {
    userId: v.id("users"),
    eventName: v.string(),
    platform: v.string(),
    region: v.string(),
    posts: v.array(
      v.object({
        day: v.number(),
        phase: v.string(),
        content: v.string(),
        products: v.array(v.string()),
        scheduledDate: v.optional(v.string()),
        status: v.string(),
      })
    ),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("seasonalCalendar", {
      userId: args.userId,
      eventName: args.eventName,
      platform: args.platform,
      region: args.region,
      posts: args.posts,
      isScheduled: false,
      isPublished: false,
    });
  },
});

/**
 * ROW-LEVEL SECURITY: internal-only — arbitrary-userId plan reads are not
 * exposed to the browser.
 */
export const listSeasonalPlans = internalQuery({
  args: {
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("seasonalCalendar")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .collect();
  },
});

export const SEASONAL_CALENDAR_EXPORT = SEASONAL_CALENDAR;

/**
 * Cron-compatible version — generates seasonal content for all active users.
 */
export const cronGenerateSeasonalContent = internalAction({
  args: {},
  handler: async (ctx) => {
    const now = new Date();
    const upcomingEvents = SEASONAL_CALENDAR.filter((event) => {
      const eventDate = new Date(event.date);
      const daysUntil = Math.ceil((eventDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      return daysUntil >= 0 && daysUntil <= event.preparationDays;
    }).slice(0, 3);

    let count = 0;
    for (const event of upcomingEvents) {
      try {
        const prompt = `Create a Facebook post for the upcoming "${event.name}" event.\nThemes: ${event.themes.join(", ")}\nSuggested products: ${event.productSuggestions.join(", ")}\nUse emojis: ${event.emojis.join(" ")}\nMake it engaging for East African distributors.`;
        // Owner-level seasonal content, generated once for every distributor:
        // a system call, charged to the global ceiling.
        const result: any = await ctx.runAction(internal.ai._generateContentForOwner, {
          prompt,
          maxTokens: 400,
        });
        const generatedText = typeof result === "string" ? result : JSON.stringify(result);

        // Store generated content in seasonalCalendar table
        await ctx.runMutation(internal.seasonalCalendar._storeCronGeneratedContent, {
          eventName: event.name,
          platform: "facebook",
          region: "east-africa",
          content: generatedText,
          eventDate: event.date,
        });
        count++;
      } catch { /* skip */ }
    }
    return { eventsGenerated: count };
  },
});

/**
 * Internal mutation to store cron-generated seasonal content.
 */
export const _storeCronGeneratedContent = internalMutation({
  args: {
    eventName: v.string(),
    platform: v.string(),
    region: v.string(),
    content: v.string(),
    eventDate: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("seasonalCalendar", {
      userId: "cron-system" as any,
      eventName: args.eventName,
      platform: args.platform,
      region: args.region,
      posts: [{
        day: 1,
        phase: "teaser",
        content: args.content,
        products: [],
        scheduledDate: args.eventDate,
        status: "generated",
      }],
      isScheduled: false,
      isPublished: false,
    });
  },
});
