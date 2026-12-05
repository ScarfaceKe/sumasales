/* eslint-disable @typescript-eslint/no-unused-vars */
import { v } from "convex/values";
import { query, mutation, internalQuery, internalMutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { api, internal } from "./_generated/api";
import {
  buildClosingDigest,
  buildMergedDigest,
  digestLookbackStart,
  digestWindowLabel,
  isDigestHourForPlan,
  CLOSING_DIGEST_HOUR_UTC,
  DIGEST_WINDOW_START_UTC,
  isWithinDigestWindow,
  extractAgreedPrice,
  caseAThreadTail,
} from "./commentConversation";
import { TRIAL_DURATION_MS } from "./subscriptions";
import { premiumGrant } from "./miniAi";
import { scopeStart, summarizeActivity, type ActivityScope } from "./digestActivity";
import type { Id } from "./_generated/dataModel";
import { requireUser, requireOwned } from "./ownership";

/** Aggregated counters for one digest pass (shared by the paginated cron). */
interface DigestStats {
  totalBatchesSent: number;
  totalLeadsSent: number;
  basicSkipped?: number;
  /** PAID distributors with no WhatsApp number on file — owed digests they
   *  can never receive; surfaced so the gap is visible, not silent. */
  missingNumber?: number;
  /** Distributors whose run threw — caught per-user, counted, never fatal. */
  errored?: number;
  skipped?: string;
}

/** One page of the user-paginated digest cron, plus its continuation cursor. */
interface DigestPageResult {
  stats: DigestStats;
  nextCursor?: Id<"users">;
  now: number;
  pageCount?: number;
}

export const listByUser = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    // ELASTIC: newest-first index read, capped. The index carries _creation_time
    // as an implicit tiebreaker, so .take(300) is O(300) whether this user has
    // 5 leads or 50,000 — the dashboard never slows down as history grows.
    return await ctx.db
      .query("leads")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(300);
  },
});

export const getStats = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId)
      return { totalLeads: 0, newLeads: 0, interestedLeads: 0, convertedLeads: 0, whatsappRedirects: 0, windowed: false };

    // ELASTIC: stats are computed over the newest 1,000 leads via an index-
    // ordered read — a fixed cost per dashboard load. `windowed` tells the
    // UI (honestly) when the distributor's history exceeds the window.
    const STAT_WINDOW = 1000;
    const leads = await ctx.db
      .query("leads")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(STAT_WINDOW);

    return {
      totalLeads: leads.length,
      newLeads: leads.filter((l) => l.status === "new").length,
      interestedLeads: leads.filter((l) => l.status === "interested").length,
      convertedLeads: leads.filter((l) => l.status === "converted").length,
      whatsappRedirects: leads.filter((l) => l.whatsappRedirected).length,
      windowed: leads.length === STAT_WINDOW,
    };
  },
});

export const create = mutation({
  args: {
    postId: v.optional(v.id("posts")),
    name: v.string(),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    message: v.string(),
    interestedProducts: v.array(v.string()),
    whatsappRedirected: v.boolean(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const now = Date.now();
    return await ctx.db.insert("leads", {
      userId,
      ...args,
      status: "new",
      createdAt: now,
      updatedAt: now,
    });
  },
});

export const updateStatus = mutation({
  args: {
    leadId: v.id("leads"),
    status: v.union(
      v.literal("new"),
      v.literal("contacted"),
      v.literal("interested"),
      v.literal("converted"),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const lead = await ctx.db.get(args.leadId);
    if (!lead || lead.userId !== userId) throw new Error("Not authorized");
    await ctx.db.patch(args.leadId, {
      status: args.status,
      updatedAt: Date.now(),
    });
  },
});

export const markWhatsAppRedirected = internalMutation({
  args: { leadId: v.id("leads") },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.leadId, userId, "Leads not found");

    const lead = await ctx.db.get(args.leadId);
    if (lead) {
      await ctx.db.patch(args.leadId, {
        whatsappRedirected: true,
        updatedAt: Date.now(),
      });
    }
  },
});

/**
 * Create a lead with intent detection data.
 * Called by the Smart Auto-Reply when intent is detected.
 * Strong intent ("interested" or "ready") creates high-priority leads.
 */
export const createWithIntent = mutation({
  args: {
    postId: v.optional(v.id("posts")),
    name: v.string(),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
    message: v.string(),
    interestedProducts: v.array(v.string()),
    whatsappRedirected: v.boolean(),
    intentLevel: v.union(
      v.literal("none"),
      v.literal("curious"),
      v.literal("interested"),
      v.literal("ready"),
      v.literal("converted"),
    ),
    detectedNeeds: v.array(v.string()),
    location: v.optional(v.string()),
    conversationMessage: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const now = Date.now();

    // Determine lead status based on intent
    let status: "new" | "contacted" | "interested" | "converted" = "new";
    if (args.intentLevel === "ready") status = "interested";
    else if (args.intentLevel === "interested") status = "contacted";

    return await ctx.db.insert("leads", {
      userId,
      postId: args.postId,
      name: args.name,
      platform: args.platform,
      message: args.message,
      interestedProducts: args.interestedProducts,
      status,
      whatsappRedirected: args.whatsappRedirected,
      createdAt: now,
      updatedAt: now,
      intentLevel: args.intentLevel,
      detectedNeeds: args.detectedNeeds,
      location: args.location,
      conversationHistory: [{
        role: "customer",
        message: args.conversationMessage,
        timestamp: now,
      }],
    });
  },
});

/**
 * Add a message to an existing lead's conversation history.
 */
export const addConversationMessage = internalMutation({
  args: {
    leadId: v.id("leads"),
    role: v.union(v.literal("customer"), v.literal("ai")),
    message: v.string(),
  },
  handler: async (ctx, args) => {
    // OWNERSHIP: a Convex id is not a secret. This row belongs to one
    // distributor and only that distributor may change it.
    const userId = await requireUser(ctx);
    await requireOwned(ctx, args.leadId, userId, "Leads not found");

    const lead = await ctx.db.get(args.leadId);
    if (!lead) throw new Error("Lead not found");

    const history = lead.conversationHistory || [];
    history.push({
      role: args.role,
      message: args.message,
      timestamp: Date.now(),
    });

    // Keep last 20 messages to avoid unbounded growth
    const trimmed = history.slice(-20);

    await ctx.db.patch(args.leadId, {
      conversationHistory: trimmed,
      updatedAt: Date.now(),
    });
  },
});

/**
 * Cron-compatible: Auto-convert leads that have been redirected to WhatsApp.
 * Runs daily to keep lead statuses up to date.
 * 300K-USER SCALE: user-paginated with self-scheduled continuation.
 */
const LEAD_JOB_PAGE = 200;
const LEAD_JOB_MAX_PAGES = 3000; // safety rail: covers 600k users (300k target × 2 headroom)

export const cronAutoConvertLeads = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ converted: number }> => {
    const first = await ctx.runMutation(internal.leads.autoConvertPage, {});
    // autoConvertPage SELF-CHAINS its continuation — this cron only ever
    // triggers page 1. (The old chain scheduled page 2 here and NOTHING
    // scheduled page 3+, so only the first 400 users were ever walked.)
    return { converted: first.converted };
  },
});

export const autoConvertPage = internalMutation({
  args: {
    cursor: v.optional(v.id("users")),
    converted: v.optional(v.number()),
    pageCount: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<{ converted: number; nextCursor?: any }> => {
    let converted = args.converted ?? 0;

    const users = args.cursor
      ? await ctx.db
          .query("users")
          .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
          .order("asc")
          .take(LEAD_JOB_PAGE)
      : await ctx.db.query("users").order("asc").take(LEAD_JOB_PAGE);

    for (const user of users) {
      const userLeads = await ctx.db
        .query("leads")
        .withIndex("by_user", (q) => q.eq("userId", user._id))
        .collect();

      for (const lead of userLeads) {
        // Auto-convert leads that were redirected to WhatsApp and have ready intent
        if (lead.whatsappRedirected && lead.intentLevel === "ready" && lead.status !== "converted") {
          await ctx.db.patch(lead._id, {
            status: "converted",
            updatedAt: Date.now(),
          });
          converted++;
        }
        // Auto-upgrade interested leads that have conversation history with 3+ messages
        else if (lead.intentLevel === "interested" && lead.status === "contacted") {
          const history = lead.conversationHistory || [];
          if (history.length >= 3) {
            await ctx.db.patch(lead._id, {
              status: "interested",
              updatedAt: Date.now(),
            });
          }
        }
      }
    }

    const nextCursor =
      users.length === LEAD_JOB_PAGE && (args.pageCount ?? 0) + 1 < LEAD_JOB_MAX_PAGES
        ? users[users.length - 1]._id
        : undefined;
    // SELF-SCHEDULED continuation: each page walks the next slice in its own
    // transaction, so the walk covers EVERY user — strictly forward cursor,
    // bounded by LEAD_JOB_MAX_PAGES.
    if (nextCursor) {
      ctx.scheduler.runAfter(0, internal.leads.autoConvertPage, {
        cursor: nextCursor,
        converted,
        pageCount: (args.pageCount ?? 0) + 1,
      });
    }

    return { converted, nextCursor };
  },
});

/**
 * Cron-compatible: Score all leads by conversion probability.
 *
 * 300K-USER NOTE: this cron's body never persisted a score — the comment
 * below (kept from the original) says the score is derived in queries at
 * read time. The daily full-table scan therefore computed nothing and was
 * removed; the function is kept as a documented no-op so the cron schedule
 * stays valid and any future real scoring lands in ONE place.
 */
export const cronScoreLeads = internalMutation({
  args: {},
  handler: async (ctx): Promise<{ scored: number; note: string }> => {
    return { scored: 0, note: "no-op: lead scores are derived in queries (intent/recency), not stored" };
  },
});

/**
 * Get the intent funnel: distribution of leads across intent levels.
 */
export const getIntentFunnel = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    // ELASTIC: analytics over the newest 1,000 leads — a fixed per-load cost
    // no matter how large the distributor's history becomes.
    const FUNNEL_WINDOW = 1000;
    const leads = await ctx.db
      .query("leads")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(FUNNEL_WINDOW);

    const now = Date.now();
    const last24h = leads.filter((l) => now - l.createdAt < 24 * 60 * 60 * 1000);
    const last7d = leads.filter((l) => now - l.createdAt < 7 * 24 * 60 * 60 * 1000);

    // Intent distribution
    const ready = leads.filter((l) => l.intentLevel === "ready");
    const interested = leads.filter((l) => l.intentLevel === "interested");
    const curious = leads.filter((l) => l.intentLevel === "curious");
    const none = leads.filter((l) => !l.intentLevel || l.intentLevel === "none");
    const converted = leads.filter((l) => l.status === "converted");
    const withLocation = leads.filter((l) => l.location);
    const withWhatsapp = leads.filter((l) => l.whatsappRedirected);

    // Platform breakdown
    const platformBreakdown = new Map<string, { total: number; ready: number; converted: number }>();
    for (const lead of leads) {
      const existing = platformBreakdown.get(lead.platform) || { total: 0, ready: 0, converted: 0 };
      existing.total++;
      if (lead.intentLevel === "ready") existing.ready++;
      if (lead.status === "converted") existing.converted++;
      platformBreakdown.set(lead.platform, existing);
    }

    // Top detected needs
    const needsCount = new Map<string, number>();
    for (const lead of leads) {
      if (lead.detectedNeeds) {
        for (const need of lead.detectedNeeds) {
          needsCount.set(need, (needsCount.get(need) || 0) + 1);
        }
      }
    }
    const topNeeds = Array.from(needsCount.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([need, count]) => ({ need, count }));

    return {
      total: leads.length,
      intentBreakdown: {
        ready: ready.length,
        interested: interested.length,
        curious: curious.length,
        none: none.length,
      },
      statusBreakdown: {
        new: leads.filter((l) => l.status === "new").length,
        contacted: leads.filter((l) => l.status === "contacted").length,
        interested: leads.filter((l) => l.status === "interested").length,
        converted: converted.length,
      },
      conversionRate: leads.length > 0 ? Math.round((converted.length / leads.length) * 100) : 0,
      whatsappRate: leads.length > 0 ? Math.round((withWhatsapp.length / leads.length) * 100) : 0,
      last24h: last24h.length,
      last7d: last7d.length,
      withLocation: withLocation.length,
      platformBreakdown: Array.from(platformBreakdown.entries()).map(([platform, data]) => ({ platform, ...data })),
      topNeeds,
    };
  },
});

/**
 * Get leads sorted by conversion probability (score).
 */
export const listByScore = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    // ELASTIC: score over the newest 500 leads only — ranking hot leads is
    // about recency; a distributor's year-old leads never need scoring.
    const leads = await ctx.db
      .query("leads")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(500);

    const now = Date.now();

    // Compute score for each lead
    const scored = leads.map((lead) => {
      let _score = 0;
      if (lead.intentLevel === "ready") _score += 40;
      else if (lead.intentLevel === "interested") _score += 25;
      else if (lead.intentLevel === "curious") _score += 10;
      if (lead.whatsappRedirected) _score += 20;
      const history = lead.conversationHistory || [];
      _score += Math.min(history.length * 3, 15);
      if (lead.detectedNeeds && lead.detectedNeeds.length > 0) _score += 10;
      if (lead.location) _score += 5;
      const age = now - lead.createdAt;
      if (age < 24 * 60 * 60 * 1000) _score += 10;
      else if (age < 72 * 60 * 60 * 1000) _score += 5;
      if (lead.status === "converted") _score += 30;
      else if (lead.status === "interested") _score += 15;
      return { ...lead, conversionScore: _score };
    });

    return scored
      .sort((a, b) => b.conversionScore - a.conversionScore)
      .slice(0, args.limit ?? 20);
  },
});

/**
 * Get leads filtered by intent level.
 */
export const listByIntent = query({
  args: {
    intentLevel: v.union(
      v.literal("none"),
      v.literal("curious"),
      v.literal("interested"),
      v.literal("ready"),
      v.literal("converted"),
    ),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    // ELASTIC: newest 200 per intent level — every UI consumer shows a
    // screenful, never the whole history.
    return await ctx.db
      .query("leads")
      .withIndex("by_intent", (q) =>
        q.eq("userId", userId).eq("intentLevel", args.intentLevel),
      )
      .order("desc")
      .take(200);
  },
});

/**
 * Cron-compatible: Batch-send qualified leads to distributors every 3 hours.
 * Collects leads with intent "ready" or "interested", groups them by
 * distributor, and sends ONE WhatsApp summary per window.
 *
 * PLAN PACING (owner's cost rule):
 *  - PREMIUM (and trials / Inner Circle): a merged digest every 3-hour
 *    window — 06:00, 09:00, 12:00, 15:00 Nairobi — plus the 21:00 closing
 *    digest (the 18:00–21:00 activity), which ends with the goodnight +
 *    the italic brand motto.
 *  - BASIC: exactly THREE messages a day — 06:00 (everything the AI met
 *    overnight), 12:00 (06:00–12:00) and the same 21:00 closing digest,
 *    which for basic carries the long 12:00–21:00 stretch.
 *  - FREE: nothing, ever.
 *
 * LEAD RADAR (owner's rule): a lead is shipped ONCE per product. A lead
 * already reported for a product is never re-shipped for that product;
 * fresh interest in a NEW product re-ships the lead with the new product
 * highlighted (✨ NEW). Memory lives in leads.notifiedProducts.
 */
export const cronSendLeadBatches = internalMutation({
  args: {},
  handler: async (ctx): Promise<DigestStats> => {
    const now = Date.now();

    // ─── WINDOW GATE (owner's rule): WhatsApp only 06:00–21:00 Nairobi. ───
    // Outside the window the crons still run — they collect overnight
    // activity and report it in the 06:00 morning digest. Nothing is lost;
    // nothing disturbs the distributor at night. The 21:00 Nairobi run
    // (18:00 UTC) is ADMITTED as the day's CLOSING digest — it fires right
    // after window close and ends the day for every paid plan.
    const hourUtc = new Date(now).getUTCHours();
    if (!isWithinDigestWindow(now) && hourUtc !== CLOSING_DIGEST_HOUR_UTC) {
      return { skipped: "outside window", totalBatchesSent: 0, totalLeadsSent: 0 };
    }

    // ─── 300K-USER SCALE (owner's rule): never scan the whole table. ───
    // The old implementation did leads.collect() + threads.collect() — two
    // full-table reads that die as the user base grows. Instead: walk the
    // users table in PAGES and query each user's leads/threads by their
    // by_user index. Work is bounded per run; the cron re-invokes itself
    // with a cursor until every page is processed. No user is ever skipped
    // (the cursor walks strictly forward) and no data crosses users.
    const result = await ctx.runMutation(internal.leads.digestPage, { now });
    // digestPage SELF-CHAINS: every page schedules its own continuation (the
    // old chain scheduled page 2 here and NOTHING scheduled page 3+, so only
    // the first 400 users ever received a digest). This cron only triggers
    // page 1; every page carries `now` so the whole walk shares one window.
    return result.stats;
  },
});

export const digestPage = internalMutation({
  args: {
    now: v.number(),
    cursor: v.optional(v.id("users")),
    batchCount: v.optional(v.number()),
    pageCount: v.optional(v.number()),
  },
  handler: async (ctx, args): Promise<DigestPageResult> => {
    const now = args.now;
    const hourUtc = new Date(now).getUTCHours();
    const isClosingDigest = hourUtc === CLOSING_DIGEST_HOUR_UTC;
    const PAGE = 200; // users per page — bounds mutation runtime & DB reads
    const MAX_PAGES = 3000; // rail: covers 600k users — a runaway chain still terminates

    const users = args.cursor
      ? await ctx.db
          .query("users")
          .withIndex("by_id", (q) => q.gt("_id", args.cursor!))
          .order("asc")
          .take(PAGE)
      : await ctx.db.query("users").order("asc").take(PAGE);

    let batchesThisPage = 0;
    let totalLeadsSent = 0;
    let basicSkipped = 0;
    let missingNumber = 0; // PAID distributors with no WhatsApp number on file
    let errored = 0; // a run threw — caught per user, counted, never fatal
    const batchCountStart = args.batchCount ?? 0;
    const pageCount = args.pageCount ?? 0;

    // ─── ONE message per distributor per window — leads + AI progress merged ───
    // Each distributor runs in their OWN closure so one bad row (a tier-guard
    // throw, a transient DB error) can never abort the page — an uncaught
    // throw would kill this page AND stop the chain, silently dropping every
    // user after the bad one. A failed user commits NOTHING (radar memory is
    // written only by a confirmed send), so the next window re-runs them.
    const handleOne = async (distributor: (typeof users)[number]) => {
      // ─── PAID ONLY (owner's rule): free plans never receive WhatsApp. ───
      // Same live rules as the Mini AI tier resolver — subscription validity,
      // active trial, Inner Circle. A plan change takes effect IMMEDIATELY:
      // the very next page run re-reads the user row fresh.
      const isTrialActive =
        !!distributor.trialStartedAt &&
        !distributor.trialEndedAt &&
        now < distributor.trialStartedAt + TRIAL_DURATION_MS;
      // COMP ACCOUNTS (Inner Circle members + the owner's own) are paid here
      // too — one shared predicate, so the digest pacing can never disagree
      // with the scheduler about who gets premium treatment.
      const isPaid =
        (!!distributor.subscriptionExpiresAt && now < distributor.subscriptionExpiresAt) ||
        isTrialActive ||
        premiumGrant(distributor);
      if (!isPaid) return;

      // A PAID distributor with no registered WhatsApp number would lose
      // every lead in SILENCE — count them so the gap shows up in stats
      // instead of hiding behind a skip (owner rule: every lead reaches the
      // distributor's WhatsApp).
      if (!distributor.whatsappNumber) {
        missingNumber++;
        return;
      }

      // ─── PLAN PACING (owner's cost rule) — basic gets fewer windows. ───
      const plan = (distributor.subscriptionPlan as string | undefined) || "free";
      const basicPacing =
        plan === "basic" && !isTrialActive && !premiumGrant(distributor);
      if (!isDigestHourForPlan(now, basicPacing)) {
        basicSkipped++;
        return;
      }

      // ─── MINI AI (per-user agent): every message flows through this user's
      // own agent — provisioning is idempotent and the tier snapshot is
      // refreshed here, so an upgrade applies to the very next digest.
      await ctx.runMutation(internal.miniAi.ensureAgent, { userId: distributor._id });

      // Per-user, per-index queries — O(their data), never a table scan.
      // Leads in THIS message: open (ready/interested, not converted), from
      // within the lookback window (past 3 hours premium, past 6 basic; the
      // morning digest covers the whole night), AND not already shipped for
      // every product they're interested in (LEAD RADAR — a lead already
      // given is never given again; a NEW product re-ships them, highlighted).
      const slotStart = digestLookbackStart(now, basicPacing);
      // ─── POSTS & ANALYTICS (owner's rule): COMPULSORY on every window ───
      // How many posts went live and how their analytics are doing rides at
      // the top of EVERY paid message. The 06:00 good morning reports the
      // whole night, the 21:00 goodnight reports the whole day, every other
      // window its own 3 hours. This is why the empty-window skip below is
      // gone: a distributor with no sale still gets the morning and the
      // goodnight, and both carry the post/analytics report.
      const isClosingDigest = hourUtc === CLOSING_DIGEST_HOUR_UTC;
      const activityScope: ActivityScope =
        hourUtc === DIGEST_WINDOW_START_UTC ? "night" : isClosingDigest ? "day" : "window";
      // Per-user index read — O(their posts), never a table scan, and never
      // another distributor's numbers (analytics must stay per-owner).
      const userPosts = await ctx.db
        .query("posts")
        .withIndex("by_user", (q) => q.eq("userId", distributor._id))
        .collect();
      const activity = summarizeActivity(userPosts, {
        since: scopeStart(activityScope, now, slotStart),
        now,
      });
      const userLeads = await ctx.db
        .query("leads")
        .withIndex("by_user", (q) => q.eq("userId", distributor._id))
        .collect();
      const leads = userLeads.filter((l) => {
        if (l.intentLevel !== "ready" && l.intentLevel !== "interested") return false;
        if (l.status === "converted") return false;
        if (Math.max(l.updatedAt ?? l.createdAt, l.createdAt) < slotStart) return false;
        const notified = l.notifiedProducts ?? [];
        if (notified.length === 0) return true; // never shipped → always fresh
        // Ship only when at least ONE product interest has not been reported.
        return l.interestedProducts.some((p) => !notified.includes(p));
      });

      // AI conversations active since the previous slot (the 06:00 Nairobi
      // run collects the whole night so nothing overnight is lost).
      const userThreads = await ctx.db
        .query("igInterestThreads")
        .withIndex("by_user", (q) => q.eq("userId", distributor._id))
        .collect();
      const allThreads = userThreads.filter(
        (t) => t.status !== "lost" && t.updatedAt >= slotStart,
      );
      // CASE A (P1-12): a thread that converted gets its own handoff block at
      // the TOP of the digest — full thread tail, product, agreed price,
      // location — so the distributor answers from the middle of the
      // conversation instead of re-opening it.
      const isCaseA = (t: { status: string; stage: string; phone?: string }) =>
        t.status === "converted" || t.stage === "phone_shared" || !!t.phone;
      const caseAThreads = allThreads.filter((t) => isCaseA(t));
      const threads = allThreads.filter((t) => !isCaseA(t));

      // ❓ UNANSWERED QUESTIONS (the Main Book honesty valve) — every still-
      // open escalation ships in THIS digest, whatever window it belongs to
      // (they are questions, not leads; reporting them late is worse than
      // repeating them once if a window was skipped). recordEscalation only
      // stores; the digest is their ONE WhatsApp delivery channel (owner's
      // rule: no instant pings — everything rides the 3-hour digest).
      const escalations = (
        await ctx.db
          .query("customerEscalations")
          .withIndex("by_user", (q) => q.eq("userId", distributor._id))
          .collect()
      ).filter((e) => e.status === "open");

      // NO EARLY RETURN (owner's rule): the 3-hour message — and above all
      // the good morning and the goodnight — are COMPULSORY even when the
      // distributor made no sale. A quiet window still renders the honest
      // "your AI is still working" line plus the posts & analytics report, so
      // the message always leaves on time.

      // Digest rows — fresh (unreported) products are highlighted so the
      // boss sees at a glance what changed since the last message.
      const leadRows = leads.map((l) => {
        const notified = l.notifiedProducts ?? [];
        const fresh = l.interestedProducts.filter((p) => !notified.includes(p));
        const rest = l.interestedProducts.filter((p) => notified.includes(p));
        const products =
          l.interestedProducts.length === 0
            ? "General inquiry"
            : fresh.length > 0 && rest.length > 0
              ? `${rest.join(", ")} · ✨ NEW: ${fresh.join(", ")}`
              : l.interestedProducts.join(", ");
        return {
          name: l.name,
          products,
          location: l.location,
          phone:
            l.phone ||
            (l.conversationHistory || []).map((m) => m.message).join(" ").match(/\+?\d{10,}/)?.[0] ||
            undefined,
          interestScore: l.interestScore,
          section: l.needsScreening
            ? ("screening" as const)
            : l.intentLevel === "ready"
              ? ("ready" as const)
              : ("interested" as const),
        };
      });
      const threadRows = threads.map((t) => ({
        platformIcon: t.platform === "facebook" ? "📘" : t.platform === "tiktok" ? "🎵" : "📸",
        commenterName: t.commenterName,
        productName: t.productName,
        interestScore: t.interestScore,
        stage: t.stage.replace("asked_", "").replace("phone_shared", "NUMBER SHARED"),
        location: t.location,
        phone: t.phone,
      }));
      const escRows = escalations.map((e) => ({
        customerName: e.customerName,
        platformHandle: e.platformHandle,
        customerPhone: e.customerPhone,
        platform: e.platform,
        productName: e.productName || undefined,
        question: e.question,
      }));
      // CASE A handoff rows — the catalogue price is only the fallback; a
      // figure the customer actually said wins (see extractAgreedPrice).
      const caseARows = [] as Array<{
        platformIcon: string;
        commenterName: string;
        productName?: string;
        location?: string;
        phone?: string;
        agreedPrice: string | null;
        tail: string;
      }>;
      for (const t of caseAThreads) {
        let productPrice: string | null = null;
        if (t.productName) {
          try {
            productPrice = await ctx.runQuery(internal.followUpIdentity.productPrice, {
              productName: t.productName,
            });
          } catch {
            productPrice = null;
          }
        }
        caseARows.push({
          platformIcon: t.platform === "facebook" ? "📘" : t.platform === "tiktok" ? "🎵" : "📸",
          commenterName: t.commenterName,
          productName: t.productName,
          location: t.location,
          phone: t.phone,
          agreedPrice: extractAgreedPrice(t.messages, productPrice),
          tail: caseAThreadTail(t.messages),
        });
      }

      // The 21:00 Nairobi run is the CLOSING digest: same lead presentation,
      // but it ends the day with the goodnight + italic brand motto.
      const digestArgs = {
        distributorName: distributor.name,
        windowLabel: digestWindowLabel(now, basicPacing),
        leads: leadRows,
        threads: threadRows,
        escalations: escRows,
        caseA: caseARows,
        activity,
        activityScope,
      };
      const digest = isClosingDigest
        ? buildClosingDigest(digestArgs)
        : buildMergedDigest(digestArgs);

      // DELIVERY-CONFIRMED DISPATCH (owner's rule: every lead must actually
      // reach the DISTRIBUTOR's WhatsApp). The Mini AI tier guard runs here
      // (audience "basic" = the paid floor) and the ACTUAL bridge send runs
      // inside digestDispatch.deliverConfirmed, which calls back only on
      // success — and only then writes the radar memory that used to be
      // stamped before the send. On a failed send NOTHING is committed: the
      // leads stay un-shipped, the open escalations stay open, and the next
      // window rebuilds and re-sends. A bridge outage can DELAY a lead,
      // never lose it.
      await ctx.runMutation(internal.miniAi.sendForAgent, {
        userId: distributor._id,
        kind: isClosingDigest ? "closing_digest" : "digest",
        audience: "basic", // paid floor: basic AND premium both receive digests
        to: distributor.whatsappNumber,
        body: digest,
        isDigest: true, // already gated on the window above — never defer
        confirmedDelivery: {
          // EXACTLY which products this batch reports — persisted by
          // commitDigestShip only after the send succeeded (LEAD RADAR).
          leadUpdates: leads.map((lead) => ({
            leadId: lead._id,
            notifiedProducts: [
              ...new Set([...(lead.notifiedProducts ?? []), ...lead.interestedProducts]),
            ],
          })),
          // Open questions ship in THIS digest; they are marked notified by
          // the same commit, so a failed send re-rides the next digest.
          escalationIds: escalations.map((e) => e._id),
        },
      });

      batchesThisPage++;
      totalLeadsSent += leads.length;
    };

    // ONE bad distributor never kills the page (or the chain): catch, count,
    // move on. Nothing was committed for the failed user — the next window
    // re-runs them from scratch.
    for (const distributor of users) {
      try {
        await handleOne(distributor);
      } catch (err) {
        errored++;
        console.error(
          `[digest] user ${String(distributor._id)} failed:`,
          err instanceof Error ? err.message : err,
        );
      }
    }

    // Chain the next page while users remain. The cursor is the last user ID
    // processed — strictly forward, so every user is hit exactly once. The
    // explicit page counter bounds the chain length (not the batch count).
    // SELF-SCHEDULED: every page walks the next slice in its own transaction,
    // so the digest reaches EVERY user — the old chain stopped dead after
    // page 2 (only the first 400 users ever got a digest).
    const nextCursor =
      users.length === PAGE && pageCount + 1 < MAX_PAGES ? users[users.length - 1]._id : undefined;
    if (nextCursor) {
      ctx.scheduler.runAfter(0, internal.leads.digestPage, {
        now,
        cursor: nextCursor,
        batchCount: batchCountStart + batchesThisPage,
        pageCount: pageCount + 1,
      });
    }

    return {
      stats: {
        totalBatchesSent: batchCountStart + batchesThisPage,
        totalLeadsSent,
        basicSkipped,
        missingNumber,
        errored,
      },
      nextCursor,
      now,
      pageCount: pageCount + 1,
    };
  },
});

/**
 * COMMIT A SHIPPED DIGEST — radar memory, written ONLY after the message
 * actually left (owner's rule: every lead reaches the distributor's WhatsApp).
 *
 * Called by digestDispatch.deliverConfirmed the moment the bridge accepts the
 * message — NEVER by the digest cron itself. That ordering is the whole point:
 * marking notifiedProducts / _markNotified before a send that later fails
 * would tell the radar the lead was delivered and swallow it forever (LEAD
 * RADAR never re-ships a notified lead). On a failed send nothing here runs:
 * the leads stay un-shipped, the escalations stay open, and the next window
 * rebuilds the same batch and tries again.
 *
 * The escalation policy's pinned order (send → mark notified) lives in this
 * call chain: digestPage → miniAi.sendForAgent → digestDispatch → router →
 * [success] → commitDigestShip.
 */
export const commitDigestShip = internalMutation({
  args: {
    userId: v.id("users"), // the distributor this batch was built for
    leadUpdates: v.array(
      v.object({
        leadId: v.id("leads"),
        notifiedProducts: v.array(v.string()),
      }),
    ),
    escalationIds: v.array(v.id("customerEscalations")),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    let committedLeads = 0;
    let skipped = 0;

    // Radar memory: record exactly WHICH products were reported (the
    // no-repeat rule keys off this) + stamp the batch notification time.
    for (const u of args.leadUpdates) {
      const lead = await ctx.db.get(u.leadId);
      // OWNERSHIP (per-user isolation, owner's 200k rule): a commit may only
      // touch the DISPATCHING distributor's own leads. A mismatch is an
      // upstream bug — count it, never write across users.
      if (!lead || lead.userId !== args.userId) {
        skipped++;
        continue;
      }
      await ctx.db.patch(u.leadId, {
        lastBatchNotifiedAt: now,
        updatedAt: now,
        notifiedProducts: u.notifiedProducts,
      });
      committedLeads++;
    }

    // The shipped escalations are now "notified" — the distributor has
    // SEEN them (they reappear only in the Monday full report until the
    // dashboard tick resolves them). Re-read each one before stamping: the
    // send flight is seconds long, and an escalation RESOLVED (or already
    // stamped) in the meantime must not be flipped back by this commit.
    const ownedOpen: Id<"customerEscalations">[] = [];
    for (const id of args.escalationIds) {
      const esc = await ctx.db.get(id);
      if (!esc || esc.userId !== args.userId || esc.status !== "open") {
        skipped++;
        continue;
      }
      ownedOpen.push(id);
    }
    if (ownedOpen.length > 0) {
      await ctx.runMutation(internal.escalations._markNotified, {
        ids: ownedOpen,
      });
    }

    return {
      ok: true as const,
      leads: committedLeads,
      escalations: ownedOpen.length,
      skipped,
    };
  },
});

/** Internal: server-side lookup used by SMS/follow-up pipelines. */
export const getLeadById = internalQuery({
  args: { leadId: v.id("leads") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.leadId);
  },
});
