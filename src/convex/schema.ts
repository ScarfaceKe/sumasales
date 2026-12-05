// MINI AI (per-user agent, 200k-user isolation architecture) — plan tier
// vocabulary shared by the agent table, the tier guard and the audit log.
export const PLAN_TIER = {
  FREE: "free",
  BASIC: "basic",
  PREMIUM: "premium",
} as const;

export const PLAN_TIER_VALIDATOR = v.union(
  v.literal(PLAN_TIER.FREE),
  v.literal(PLAN_TIER.BASIC),
  v.literal(PLAN_TIER.PREMIUM),
);

import { authTables } from "@convex-dev/auth/server";
import { defineSchema, defineTable } from "convex/server";
import { Infer, v } from "convex/values";

export const ROLES = {
  ADMIN: "admin",
  DISTRIBUTOR: "distributor",
} as const;

export const roleValidator = v.union(
  v.literal(ROLES.ADMIN),
  v.literal(ROLES.DISTRIBUTOR),
);
export type Role = Infer<typeof roleValidator>;

export const POST_STATUS = {
  DRAFT: "draft",
  SCHEDULED: "scheduled",
  PUBLISHED: "published",
  FAILED: "failed",
} as const;

export const POST_STATUS_VALIDATOR = v.union(
  v.literal(POST_STATUS.DRAFT),
  v.literal(POST_STATUS.SCHEDULED),
  v.literal(POST_STATUS.PUBLISHED),
  v.literal(POST_STATUS.FAILED),
);

export const SOCIAL_PLATFORM = {
  FACEBOOK: "facebook",
  INSTAGRAM: "instagram",
  TIKTOK: "tiktok",
} as const;

export const SOCIAL_PLATFORM_VALIDATOR = v.union(
  v.literal(SOCIAL_PLATFORM.FACEBOOK),
  v.literal(SOCIAL_PLATFORM.INSTAGRAM),
  v.literal(SOCIAL_PLATFORM.TIKTOK),
);

export const LEAD_STATUS = {
  NEW: "new",
  CONTACTED: "contacted",
  INTERESTED: "interested",
  CONVERTED: "converted",
} as const;

export const LEAD_STATUS_VALIDATOR = v.union(
  v.literal(LEAD_STATUS.NEW),
  v.literal(LEAD_STATUS.CONTACTED),
  v.literal(LEAD_STATUS.INTERESTED),
  v.literal(LEAD_STATUS.CONVERTED),
);

// Subscription Plans
export const PLAN_TYPE = {
  FREE: "free",
  BASIC: "basic",
  PREMIUM: "premium",
} as const;

export const PLAN_TYPE_VALIDATOR = v.union(
  v.literal(PLAN_TYPE.FREE),
  v.literal(PLAN_TYPE.BASIC),
  v.literal(PLAN_TYPE.PREMIUM),
);

// Payment Status
export const PAYMENT_STATUS = {
  PENDING: "pending",
  COMPLETED: "completed",
  FAILED: "failed",
  EXPIRED: "expired",
} as const;

export const PAYMENT_STATUS_VALIDATOR = v.union(
  v.literal(PAYMENT_STATUS.PENDING),
  v.literal(PAYMENT_STATUS.COMPLETED),
  v.literal(PAYMENT_STATUS.FAILED),
  v.literal(PAYMENT_STATUS.EXPIRED),
);

const schema = defineSchema(
  {
    ...authTables,

    // SESSION POLICY override: extend authSessions with an expiration index
    // so the hourly cleanup cron can purge dead sessions by range instead of
    // scanning. Later keys win in the spread, so this REPLACES the library's
    // authSessions entry (same fields, plus the index — verified additive).
    authSessions: defineTable({
      userId: v.id("users"),
      expirationTime: v.number(),
    })
      .index("userId", ["userId"])
      .index("by_expiration_time", ["expirationTime"]),

    users: defineTable({
      name: v.optional(v.string()),
      image: v.optional(v.string()),
      email: v.optional(v.string()),
      emailVerificationTime: v.optional(v.number()),
      isAnonymous: v.optional(v.boolean()),
      // Password-based login
      passwordHash: v.optional(v.string()),
      passwordSalt: v.optional(v.string()),
      passwordSetAt: v.optional(v.number()),
      username: v.optional(v.string()),
      role: v.optional(roleValidator),
      distributorCode: v.optional(v.string()),
      whatsappNumber: v.optional(v.string()),
      businessName: v.optional(v.string()),
      // Subscription fields
      subscriptionPlan: v.optional(PLAN_TYPE_VALIDATOR),
      subscriptionStartedAt: v.optional(v.number()),
      subscriptionExpiresAt: v.optional(v.number()),
      trialStartedAt: v.optional(v.number()),
      trialEndedAt: v.optional(v.number()),
      trialReportSent: v.optional(v.boolean()),
      selectedCharacterId: v.optional(v.string()), // AI character for premium
      // Full body screening/checkup fee (set by distributor, used in social media auto-replies)
      screeningFee: v.optional(v.string()),
      // PREMIUM ACCESS (owner's rule): premium features, free, for as long as
      // the owner keeps this email granted. Set ONLY from the admin panel by
      // entering the email the distributor signed up with — there are no
      // codes and no generation anywhere. `active` is the owner's on/off
      // switch; `memberIdSince` is when access was first granted.
      innerCircle: v.optional(v.object({
        memberIdSince: v.number(),
        active: v.boolean(), // admin kill switch per member
        // THE OWNER'S MASTER SWITCH, remembered per member. When the owner
        // turns free Premium OFF, every granted account is parked here
        // (active = false, suspendedByOwner = true) instead of being deleted,
        // so turning it back ON restores exactly the people who had access —
        // and never an account the owner removed on purpose.
        suspendedByOwner: v.optional(v.boolean()),
        masterKey: v.boolean(), // legacy flag — always false now (members use their own two keys)
      })),
    }).index("email", ["email"])
      .index("by_role", ["role"])
      .index("by_username", ["username"])
      .index("by_plan", ["subscriptionPlan"])
      // Guest cleanup must never scan every real distributor to find the
      // temporary anonymous rows. Sparse: only documents with the flag set.
      .index("by_anonymous", ["isAnonymous"])
      // Owner's premium-grant lookup by WhatsApp number: plenty of distributors
      // signed up with a username/phone and NO email, and the owner knows them
      // by their number. Indexed so "give this number premium" is a point
      // lookup, never a table scan.
      .index("by_whatsapp", ["whatsappNumber"])
      // Inner-circle member directory: lets the admin panel list members via
      // an index walk instead of collecting the entire users table (which
      // throws "Server Error" at scale on every panel load).
      .index("by_inner_circle", ["innerCircle.active", "innerCircle.memberIdSince"])
      // Sparse index: only documents that actually carry the flag appear, so
      // "restore everyone the switch paused" is an index walk over the paused
      // grants — never a scan of the whole users table.
      .index("by_suspended_grant", ["innerCircle.suspendedByOwner"]),

    welcomePostLedger: defineTable({
      // THE WELCOME RULE (owner's, forever): every newcomer who has picked
      // their products gets an IMMEDIATE reel/post the moment a platform
      // comes online (Facebook / Instagram / premium TikTok), violating
      // nothing — the publish gate lets a flagged welcome post out of the
      // plan matrix, once per user per platform forever.
      userId: v.id("users"),
      platform: v.union(
        v.literal("facebook"),
        v.literal("instagram"),
        v.literal("tiktok"),
      ),
      postId: v.optional(v.id("posts")),
      createdAt: v.number(),
    })
      .index("by_user_platform", ["userId", "platform"]),

    products: defineTable({
      name: v.string(),
      category: v.string(),
      description: v.string(),
      benefits: v.array(v.string()),
      usage: v.string(),
      keyIngredients: v.array(v.string()),
      imageUrl: v.optional(v.string()), // Fallback URL (from seed data)
      officialPhotoUrl: v.optional(v.string()), // Admin-uploaded official product photo (slot 1)
      officialPhotoUrl2: v.optional(v.string()), // Admin-uploaded second official product photo (slot 2)
      activeOfficialPhoto: v.optional(v.union(v.literal("1"), v.literal("2"))), // Which photo is active (default "1")
      adImageUrls: v.optional(v.array(v.string())), // Admin-uploaded ad/promotional images
      videoAdUrls: v.optional(v.array(v.string())), // Admin-uploaded video ads for Reels/TikTok
      price: v.optional(v.string()),
      // THE OWNER'S PRICE LOCK: "owner" means the admin typed it by hand —
      // the daily shop scrape never overwrites it. "shop" means the scraper
      // set it (and may keep updating it). "owner" wins forever until the
      // owner themselves edits or clears it.
      priceSource: v.optional(v.union(v.literal("owner"), v.literal("shop"))),
      frequentlyAskedQuestions: v.array(v.object({
        question: v.string(),
        answer: v.string(),
      })),
      // ─── Detailed product knowledge for AI recommender ───
      dosage: v.optional(v.string()), // e.g. "2 capsules daily", "1 tablet twice a day"
      childDosage: v.optional(v.string()), // e.g. "1 gummy daily for ages 3-12", "Not recommended for children"
      supplementForm: v.optional(v.string()), // e.g. "capsule", "tablet", "sachet", "topical roll-on", "sachet powder"
      whenToUse: v.optional(v.string()), // e.g. "before meals", "after meals", "30 min before bedtime"
      howToTake: v.optional(v.string()), // e.g. "Take with warm water", "Mix with cold water"
      isPregnancySafe: v.optional(v.boolean()), // Whether safe for pregnant/nursing women
      pregnancyNotes: v.optional(v.string()), // e.g. "Consult a doctor before use during pregnancy"
      isChildSafe: v.optional(v.boolean()), // Whether safe for children
      childAgeRange: v.optional(v.string()), // e.g. "Ages 3+", "Ages 6+"
      contraindications: v.optional(v.array(v.string())), // e.g. ["Not for open wounds", "Avoid with shellfish allergy"]
      // WHERE THE DOSING FACTS ABOVE CAME FROM.
      //
      // This is the difference between a fact and a guess, and the bot is only
      // allowed to quote the former. AI Sync fills these columns by asking
      // Gemini to recall a label it cannot read, so anything it writes is
      // unverified by construction. Anything the OWNER types into the admin
      // panel is read off a real label and is trusted.
      //
      // Absent = unknown provenance = treated as unverified. A new product
      // therefore starts silent (the safe default) and becomes quotable the
      // moment the owner fills it in, with no code change and no new table.
      knowledgeSource: v.optional(
        // "ai" is retired: AI Sync no longer exists, so a product's dosing
        // facts are either the owner's (quotable) or nothing (unverified).
        v.union(v.literal("owner"), v.literal("none")),
      ),
    }).index("by_category", ["category"]),

    // MAIN BOOK - the owner-uploaded PDF that powers every AI answer.
    // Only one active book at a time; a new upload replaces the old one.
    knowledgeBooks: defineTable({
      storageId: v.id("_storage"),
      fileName: v.string(),
      fileSizeBytes: v.number(),
      // Extraction pipeline state: uploaded -> extracting -> ready | failed
      status: v.union(
        v.literal("uploaded"),
        v.literal("extracting"),
        v.literal("ready"),
        v.literal("failed"),
      ),
      errorMessage: v.optional(v.string()),
      rawTextLength: v.optional(v.number()),
      chunkCount: v.optional(v.number()),
      uploadedAt: v.number(),
      readyAt: v.optional(v.number()),
      // Whether the PDF yielded usable text (image-only scans fail this).
      hasText: v.optional(v.boolean()),
    }).index("by_status", ["status"]),

    // The book's text, chunked for retrieval. Each AI question ranks chunks
    // by relevance and injects only the top-k into the prompt.
    knowledgeChunks: defineTable({
      // The book this chunk belongs to (old books' chunks are purged).
      bookId: v.id("knowledgeBooks"),
      index: v.number(), // position in the book, for stable ordering
      text: v.string(),
    }).index("by_book", ["bookId"]),

    // LEARNED ANSWERS (owner's master rule): every question the system could
    // not answer — but that a BF Suma product should solve — is flagged,
    // researched against the Main Book automatically (the admin never needs
    // to know), and stored as a permanent ENGLISH answer. The next time the
    // SAME question arrives — past tense, passive voice, Swahili, Sheng, any
    // wording — the engine serves the researched answer INSTANTLY.
    learnedAnswers: defineTable({
      // Normalized question signature (tense/time markers stripped).
      keyText: v.string(),
      // Condition ids bridging wording variants ("vomiting" ↔ "anatapika").
      keys: v.array(v.string()),
      // The wording that first taught this answer.
      questionExample: v.string(),
      // The researched, book-grounded ENGLISH answer served verbatim.
      answer: v.string(),
      status: v.union(
        v.literal("researching"),
        v.literal("ready"),
        v.literal("failed"),
      ),
      // RELIABILITY GUARANTEE bookkeeping: the loop retries forever, but a
      // failing row must never block fresh questions nor hammer the API —
      // attempts count + last attempt time stagger retries (cooldown in
      // learnedAnswerPolicy.RETRY_COOLDOWN_MS).
      attempts: v.optional(v.number()),
      lastAttemptAt: v.optional(v.number()),
      usageCount: v.number(),
      createdAt: v.number(),
      updatedAt: v.number(),
      lastServedAt: v.optional(v.number()),
    })
      .index("by_keyText", ["keyText"])
      .index("by_status", ["status"]),

    posts: defineTable({
      userId: v.id("users"),
      productId: v.optional(v.id("products")),
      platform: SOCIAL_PLATFORM_VALIDATOR,
      content: v.string(),
      caption: v.string(),
      hashtags: v.array(v.string()),
      imageUrl: v.optional(v.string()),
      // Size of the product's media pool when the planner chose imageUrl.
      // The publisher compares it with the LIVE pool size: when an admin
      // uploads a new video, the size changes and the due post takes a fresh
      // file instead of holding on to the old scheduled snapshot.
      mediaAssetCount: v.optional(v.number()),
      // WHY the last publish attempt failed (platform/provider's own words).
      // A failed row without this is undiagnosable in production.
      publishError: v.optional(v.string()),
      mediaType: v.optional(v.union(
        v.literal("image"), // Posted to feed (Facebook, Instagram, TikTok photo posts)
        v.literal("video"), // Posted to Reels only (Instagram Reels, Facebook Reels, TikTok)
      )),
      // Where the post is placed: feed post, reel (video), or story.
      // Set by the plan matrix (postPlanner); stories are premium-only and
      // the publisher enforces both rules live before anything goes out.
      format: v.optional(v.union(
        v.literal("feed"),
        v.literal("reel"),
        v.literal("story"),
      )),
      status: POST_STATUS_VALIDATOR,
      scheduledAt: v.optional(v.number()),
      publishedAt: v.optional(v.number()),
      postType: v.union(
        v.literal("product"),
        v.literal("testimonial"),
        v.literal("promotion"),
        v.literal("health_tip"),
        v.literal("lifestyle"),
      ),
      // RULE 1 — VIDEO CONFIDENTIALITY: a post created from a distributor's
      // uploaded video pins (a) the videoGallery row and (b) its owner. The
      // publisher re-verifies ownership at PUBLISH time — months later — so
      // distributor A's face can never come out of distributor B's account
      // even if rows drift or data is imported between accounts.
      videoGalleryId: v.optional(v.id("videoGallery")),
      videoOwnerUserId: v.optional(v.id("users")), // must equal userId at publish
      facebookPostId: v.optional(v.string()), // Facebook Graph API post ID for webhook matching
      // MANDATORY RULE: the AI only engages on posts Sumasales itself
      // published. Each platform's published post ID is recorded at publish
      // time and every inbound comment is matched against this list —
      // comments on anything else (the distributor's old posts, other
      // people's posts) are ignored forever.
      instagramPostId: v.optional(v.string()),
      tiktokPostId: v.optional(v.string()),
      platformPostIds: v.optional(v.array(v.string())), // all platform post IDs across lanes (native + Zernio)
      // NATIVE FACEBOOK LIKE-POLLER fairness stamp: when this post's reactions
      // were last read. The poller walks least-recently-read first so every
      // post inside the 7-day window gets its likers read — the old "newest
      // three, every 20 minutes" loop re-read the same posts and starved the
      // rest, so their likers never got a DM.
      likersPolledAt: v.optional(v.number()),
      // THE WELCOME RULE (owner's, forever): every newcomer who has picked
      // their products gets an IMMEDIATE reel the moment a platform comes
      // online (Facebook / Instagram / premium TikTok), posted as-is by the
      // publish sweep within ≤15 minutes. The flag makes the welcome post
      // (a) permanently once per platform and (b) publishable outside the
      // plan matrix (a free newcomer's one welcome reel is allowed).
      isWelcomePost: v.optional(v.boolean()),
      // WELCOME-RULE retry budget: how many publish attempts this row has
      // used. A transient publish failure re-queues a welcome post instead of
      // losing it forever (posts.markFailedInternal).
      publishAttempts: v.optional(v.number()),
      creator: v.optional(v.union(v.literal("sumasales"), v.literal("user"))), // Who created this post
      // SUMAGROWTH CAMPAIGN LANE: a scheduled post can belong to one approved
      // growth campaign. `growthKey` is the idempotency key (campaign + Nairobi
      // date), so a retry or a second scheduler run can never double-post.
      growthCampaignId: v.optional(v.id("growthCampaigns")),
      growthKey: v.optional(v.string()),
      growthDay: v.optional(v.number()),
      // Set only on an automatically generated holiday offer post.
      holidayName: v.optional(v.string()),
      whatsappClicks: v.number(),
      views: v.number(),
      engagement: v.number(),
      // MEASURED METRICS (platform sync): when the numbers above were last
      // refreshed from Meta, and where they came from. 0 with no stamp means
      // "not measured", 0 WITH a stamp means a real measured zero.
      metricsUpdatedAt: v.optional(v.number()),
      metricsSource: v.optional(v.string()),
      // REAL PLATFORM ANALYTICS (Zernio snapshots — zernioAnalytics.ts).
      // The full measured snapshot behind views/engagement, so the dashboard
      // and the reports can show reach, shares, saves and link clicks without
      // another provider call. Monotonic: a stale sync never lowers a value.
      platformMetrics: v.optional(
        v.object({
          impressions: v.optional(v.number()),
          reach: v.optional(v.number()),
          likes: v.optional(v.number()),
          comments: v.optional(v.number()),
          shares: v.optional(v.number()),
          saves: v.optional(v.number()),
          clicks: v.optional(v.number()),
          views: v.optional(v.number()),
          engagementRate: v.optional(v.number()),
          lastUpdated: v.optional(v.string()),
          source: v.optional(v.string()),
        }),
      ),
    }).index("by_user", ["userId"])
      .index("by_status", ["status"])
      .index("by_scheduled", ["scheduledAt", "status"])
      // Daily metrics sweep: walk only LIVE posts in a publishedAt window,
      // newest work first, with a cursor — never a full-table collect.
      .index("by_status_published", ["status", "publishedAt"])
      // Publisher index: eq on the leading field + range on the second, so
      // the 15-min publish sweep walks ONLY due scheduled posts (300k-scale).
      .index("by_status_scheduled", ["status", "scheduledAt"])
      .index("by_platform", ["platform"])
      .index("by_creator", ["creator"])
      .index("by_user_status", ["userId", "status"])
      // Publish-time media freshness: one user's scheduled/published history
      // for one product, so a due post can see every file already queued or
      // posted before choosing the next unseen upload.
      .index("by_user_product_status", ["userId", "productId", "status"])
      // Product-level video repair: find a product's future scheduled posts
      // without scanning the whole queue when an admin uploads a new video.
      .index("by_product_status_scheduled", ["productId", "status", "scheduledAt"])
      // SumaGrowth autopilot idempotency: one row per campaign + Nairobi day.
      // Sparse (only campaign-created posts carry the key).
      .index("by_growth_key", ["growthKey"])
      .index("by_growth_campaign", ["growthCampaignId"])
      // SCALE: webhook processing looks up posts by their Facebook ID across
      // ALL users — without this every inbound comment full-scans the table.
      .index("by_facebook_post", ["facebookPostId"])
      // WELCOME-RULE lookup: has this user already received (or scheduled)
      // their one welcome post for any platform? Boolean optional fields are
      // indexable; rows without the flag (99% of posts) are excluded.
      .index("by_user_welcome", ["userId", "isWelcomePost"]),

    leads: defineTable({
      userId: v.id("users"),
      postId: v.optional(v.id("posts")),
      name: v.string(),
      platform: SOCIAL_PLATFORM_VALIDATOR,
      message: v.string(),
      interestedProducts: v.array(v.string()),
      status: LEAD_STATUS_VALIDATOR,
      whatsappRedirected: v.boolean(),
      createdAt: v.number(),
      updatedAt: v.number(),
      // Customer intent detection fields
      intentLevel: v.optional(v.union(
        v.literal("none"),
        v.literal("curious"),
        v.literal("interested"),
        v.literal("ready"),
        v.literal("converted"),
      )),
      detectedNeeds: v.optional(v.array(v.string())),
      location: v.optional(v.string()),
      conversationHistory: v.optional(v.array(v.object({
        role: v.union(v.literal("customer"), v.literal("ai")),
        message: v.string(),
        timestamp: v.number(),
      }))),
      // Contact info for SMS/WhatsApp follow-ups
      phone: v.optional(v.string()),
      // CONSENT (P2-4, DPA 2019): when the notice-carrying ask was answered —
      // the retention clock for this number runs from HERE, not from createdAt.
      phoneConsentAt: v.optional(v.number()),
      language: v.optional(v.string()),
      // Full body screening flag — set when commenter agrees to visit for a checkup
      needsScreening: v.optional(v.boolean()),
      // ─── AI interest scoring (OpenReply / comment sweet-talk engine) ───
      interestScore: v.optional(v.number()), // 0-100, AI-measured buying intent
      interestStage: v.optional(v.string()), // e.g. "asked_price", "asked_dosage", "phone_shared"
      // Tracks when lead was last sent in a batch to the distributor via WhatsApp
      lastBatchNotifiedAt: v.optional(v.number()),
      // LEAD RADAR (owner's rule): a lead is shipped to the distributor ONCE per
      // product. `notifiedProducts` records exactly which product names were
      // already reported (merged digest = lead possibly shipped in several
      // batches). A repeat interest on a NEW product re-ships the lead with the
      // fresh product highlighted — a repeat on the SAME product never re-fires.
      notifiedProducts: v.optional(v.array(v.string())),
    }).index("by_user", ["userId"])
      .index("by_status", ["status"])
      .index("by_post", ["postId"])
      .index("by_intent", ["userId", "intentLevel"]),

    autoReplies: defineTable({
      userId: v.id("users"),
      platform: SOCIAL_PLATFORM_VALIDATOR,
      isEnabled: v.boolean(),
      responseTemplate: v.string(),
      whatsappLink: v.string(),
      productMentions: v.array(v.string()),
    }).index("by_user_platform", ["userId", "platform"]),

    socialAccounts: defineTable({
      userId: v.id("users"),
      platform: SOCIAL_PLATFORM_VALIDATOR,
      accountName: v.string(),
      accessToken: v.optional(v.string()),
      isConnected: v.boolean(),
      pageId: v.optional(v.string()),
    }).index("by_user", ["userId"])
      .index("by_user_platform", ["userId", "platform"]),

    whatsappLinks: defineTable({
      userId: v.id("users"),
      link: v.string(),
      label: v.string(),
      isActive: v.boolean(),
      clicks: v.number(),
    }).index("by_user", ["userId"]),

    // Tracks engagement metrics for individual hashtags per distributor
    hashtagPerformance: defineTable({
      userId: v.id("users"),
      hashtag: v.string(),
      category: v.string(),
      platform: SOCIAL_PLATFORM_VALIDATOR,
      isProductSpecific: v.boolean(),
      // Engagement metrics
      totalLikes: v.number(),
      totalShares: v.number(),
      totalComments: v.number(),
      whatsappClicks: v.number(),
      impressions: v.number(),
      // Tracking
      postCount: v.number(),
      firstUsedAt: v.number(),
      lastUsedAt: v.number(),
      // Performance score (computed)
      score: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_user_hashtag", ["userId", "hashtag"])
      .index("by_user_category", ["userId", "category"])
      .index("by_user_score", ["userId", "score"]),

    // Weekly performance snapshots for trend tracking
    hashtagWeeklySnapshots: defineTable({
      userId: v.id("users"),
      weekStart: v.number(),
      snapshot: v.array(v.object({
        hashtag: v.string(),
        category: v.string(),
        isProductSpecific: v.boolean(),
        score: v.number(),
        whatsappClicks: v.number(),
        impressions: v.number(),
        engagement: v.number(),
      })),
    })
      .index("by_user", ["userId"])
      .index("by_user_week", ["userId", "weekStart"]),

    // Smart Recommendation Engine — stores AI-driven recommendations per distributor
    smartRecommendations: defineTable({
      userId: v.id("users"),
      weekStart: v.number(),
      // Product prioritization
      prioritizeProducts: v.array(v.object({
        productId: v.id("products"),
        productName: v.string(),
        category: v.string(),
        reason: v.string(),
        boostLevel: v.union(v.literal("high"), v.literal("medium"), v.literal("low")),
      })),
      deprioritizeProducts: v.array(v.object({
        productId: v.id("products"),
        productName: v.string(),
        reason: v.string(),
      })),
      // Hashtag strategy adjustments
      hashtagAdjustments: v.array(v.object({
        hashtag: v.string(),
        action: v.union(v.literal("prioritize"), v.literal("replace"), v.literal("keep")),
        reason: v.string(),
        category: v.string(),
      })),
      // Platform focus recommendations
      platformFocus: v.array(v.object({
        platform: SOCIAL_PLATFORM_VALIDATOR,
        category: v.string(),
        recommendation: v.string(),
        confidence: v.number(),
      })),
      // Overall strategy summary
      summary: v.string(),
      weeklyHighlights: v.array(v.string()),
      // Engagement data used for this analysis
      analyzedPosts: v.number(),
      analyzedLeads: v.number(),
      analyzedHashtags: v.number(),
      // Timestamps
      generatedAt: v.number(),
      expiresAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_user_week", ["userId", "weekStart"]),

    // Weekly WhatsApp summary reports
    weeklyReports: defineTable({
      userId: v.id("users"),
      weekStart: v.number(),
      reportText: v.string(),
      sentAt: v.optional(v.number()),
      sentViaWhatsApp: v.boolean(),
    })
      .index("by_user", ["userId"])
      .index("by_user_week", ["userId", "weekStart"]),

    // Multi-Touch Nurturing System — automated follow-ups for cold leads
    nurturingSchedules: defineTable({
      userId: v.id("users"),
      leadId: v.id("leads"),
      // Nurturing config
      isEnabled: v.boolean(),
      touchCount: v.number(),
      maxTouches: v.number(),
      // Timing
      nextTouchAt: v.number(),
      lastTouchAt: v.optional(v.number()),
      // Content tracking
      topicsSent: v.array(v.string()),
      lastTopicIndex: v.number(),
      // Engagement tracking
      customerResponded: v.boolean(),
      lastResponseAt: v.optional(v.number()),
      escalationLevel: v.union(
        v.literal("none"),
        v.literal("warming"),
        v.literal("escalated"),
        v.literal("stopped"),
      ),
      // Metadata
      startedAt: v.number(),
      stoppedAt: v.optional(v.number()),
      stopReason: v.optional(v.string()),
    })
      .index("by_user", ["userId"])
      .index("by_lead", ["leadId"])
      .index("by_user_enabled", ["userId", "isEnabled"])
      .index("by_next_touch", ["nextTouchAt"]),

    // Lifecycle Manager — tracks stage transitions and adaptive messaging
    lifecycleEvents: defineTable({
      userId: v.id("users"),
      leadId: v.id("leads"),
      // Stage tracking
      fromStage: v.union(
        v.literal("curious"),
        v.literal("interested"),
        v.literal("ready"),
        v.literal("converted"),
      ),
      toStage: v.union(
        v.literal("curious"),
        v.literal("interested"),
        v.literal("ready"),
        v.literal("converted"),
      ),
      // Why the transition happened
      trigger: v.string(),
      // Message sent during this transition
      messageSent: v.string(),
      // Timestamp
      createdAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_lead", ["leadId"])
      .index("by_user_lead", ["userId", "leadId"]),

    // Geo-Targeted Campaigns — location tracking and regional content
    geoProfiles: defineTable({
      userId: v.id("users"),
      leadId: v.optional(v.id("leads")),
      // Location data
      city: v.string(),
      region: v.string(),
      country: v.string(),
      // Tracking
      detectedFrom: v.union(
        v.literal("comment"),
        v.literal("whatsapp"),
        v.literal("profile"),
        v.literal("inferred"),
      ),
      confidence: v.number(),
      // Engagement by this geo-profile
      postCount: v.number(),
      totalClicks: v.number(),
      totalEngagement: v.number(),
      lastActiveAt: v.number(),
      createdAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_city", ["city"])
      .index("by_user_city", ["userId", "city"]),

    // Cross-Product Bundling — tracks bundle recommendations and performance
    productBundles: defineTable({
      userId: v.id("users"),
      // Bundle definition
      bundleName: v.string(),
      bundleDescription: v.string(),
      productIds: v.array(v.id("products")),
      productNames: v.array(v.string()),
      bundleCategory: v.string(),
      // Targeting
      targetNeeds: v.array(v.string()),
      targetIntent: v.union(
        v.literal("curious"),
        v.literal("interested"),
        v.literal("ready"),
      ),
      // Performance tracking
      recommendationCount: v.number(),
      clickCount: v.number(),
      conversionCount: v.number(),
      lastRecommendedAt: v.optional(v.number()),
      // Rotation tracking
      timesUsed: v.number(),
      lastUsedAt: v.optional(v.number()),
      isActive: v.boolean(),
      createdAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_user_active", ["userId", "isActive"])
      .index("by_category", ["bundleCategory"]),

    // Price Sync — tracks automatic price updates from bfsuma.com
    priceSyncLog: defineTable({
      userId: v.optional(v.id("users")),
      productName: v.string(),
      oldPrice: v.optional(v.string()),
      newPrice: v.string(),
      source: v.string(),
      syncedAt: v.number(),
    })
      .index("by_product", ["productName"])
      .index("by_time", ["syncedAt"]),

    // Language Adaptation — tracks customer language preferences
    languageProfiles: defineTable({
      userId: v.id("users"),
      leadId: v.optional(v.id("leads")),
      // Detected language
      detectedLanguage: v.string(),
      languageConfidence: v.number(),
      // Tracking
      messageCount: v.number(),
      lastDetectedAt: v.number(),
      // Engagement by language
      totalReplies: v.number(),
      whatsappClicks: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_language", ["detectedLanguage"]),

    // Tracks which products each distributor has selected for promotion
    distributorProducts: defineTable({
      userId: v.id("users"),
      productId: v.id("products"),
      selectedAt: v.number(),
      // Engagement tracking for smart rotation
      totalViews: v.number(),
      totalClicks: v.number(),
      totalEngagement: v.number(),
      lastPostedAt: v.optional(v.number()),
      postCount: v.number(),
      isActive: v.boolean(),
      // Stock check-in: tracks if distributor has physical stock when system shows OOS
      hasPhysicalStock: v.optional(v.boolean()), // true = distributor confirmed they have it on hand
      stockCheckPending: v.optional(v.boolean()), // true = waiting for distributor response
      lastStockCheckAt: v.optional(v.number()),
      // AD-ASSET ROTATION (owner's rule: every uploaded photo and video must
      // actually be recycled). A bounded post-history seed CANNOT hold this
      // state: a product that posts once every ~2 weeks falls outside a 60-row
      // window, so its asset history was forgotten between planning runs and
      // the same first image was re-served forever (measured: 11 of 50 images
      // still never shown after 16 weeks). One integer per lane, written by
      // the planner, makes the cycle exact: assets[cursor % assets.length].
      imageCursor: v.optional(v.number()),
      videoCursor: v.optional(v.number()),
      // Smart hashtag rotation: tracks recently used hashtags per product
      hashtagHistory: v.array(v.string()),
      // Month lock: when a distributor has chosen 7+ products they cannot
      // change the rotation until the month ends (stored as a timestamp)
      lockedUntil: v.optional(v.number()),
    })
      .index("by_user", ["userId"])
      .index("by_user_active", ["userId", "isActive"])
      .index("by_product", ["productId"]),

    // Tracks dosage compliance — distributor sets actual dates
    dosageCompliance: defineTable({
      userId: v.id("users"),
      leadId: v.id("leads"),
      productId: v.id("products"),
      // Course tracking — distributor sets these
      courseStartDate: v.number(),
      courseDurationDays: v.number(), // How many days the full course lasts (e.g., 30, 60, 90)
      nextRestockDate: v.number(), // When customer needs to reorder (timestamp)
      currentCycle: v.number(), // Which cycle they're on (1, 2, 3...)
      totalCycles: v.number(), // Total cycles the course requires (set by distributor)
      currentMonth: v.number(), // Legacy compat: kept for dashboard references
      status: v.union(
        v.literal("on_track"),
        v.literal("delayed"),
        v.literal("completed"),
        v.literal("dropped_off"),
      ),
      // WhatsApp details (required for reminders)
      whatsappNumber: v.string(),
      customerName: v.optional(v.string()),
      // Dosage details (for manual entries)
      dosageTime: v.optional(v.string()), // e.g., "8:00 AM" or "Morning"
      dosageAmount: v.optional(v.string()), // e.g., "2 tablets" or "1 capsule"
      // Reminders
      lastReminderAt: v.optional(v.number()),
      reminderCount: v.number(),
      // Compliance
      dosageFollowed: v.optional(v.boolean()),
      consultedDoctor: v.optional(v.boolean()),
      // Customer feedback
      customerReportedIssues: v.array(v.string()),
      // Timestamps
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_lead", ["leadId"])
      .index("by_user_status", ["userId", "status"]),

    // Tracks regional health trends for localized content
    regionalTrends: defineTable({
      region: v.string(), // e.g., "nairobi", "mombasa", "kampala", "dar_es_salaam"
      trendTopic: v.string(), // e.g., "joint_pain", "detox", "immunity", "energy"
      trendScore: v.number(), // 0-100, how trending this topic is
      relatedProducts: v.array(v.string()), // product IDs that match this trend
      hashtags: v.array(v.string()), // trending hashtags for this topic
      detectedAt: v.number(),
      lastUpdated: v.number(),
      isActive: v.boolean(),
    })
      .index("by_region", ["region"])
      .index("by_region_active", ["region", "isActive"])
      .index("by_score", ["trendScore"]),

    // Tracks regional sentiment around health topics
    regionalSentiment: defineTable({
      region: v.string(),
      topic: v.string(), // e.g., "joint_pain", "detox", "immunity"
      sentiment: v.union(
        v.literal("positive"),
        v.literal("neutral"),
        v.literal("negative"),
      ),
      sentimentScore: v.number(), // -100 to +100
      sampleSize: v.number(), // how many data points analyzed
      recommendedTone: v.string(), // e.g., "energetic", "educational", "reassuring"
      detectedAt: v.number(),
      lastUpdated: v.number(),
    })
      .index("by_region", ["region"])
      .index("by_region_topic", ["region", "topic"]),

    // ─── TRENDING HASHTAGS (scraping-repo feed) ───
    // The connected web-scraping repo (Facebook / Instagram / TikTok trend
    // scrapers) pushes the hashtags currently trending in OUR NICHE — health,
    // wellness, supplements, beauty — into Sumasales over an API-key-authed
    // HTTP endpoint (same shape as the media ingest API). The AI auto-posting
    // engine blends these live trends (and the distributor's profile
    // location) into every hashtag set, so posts ride real platform momentum
    // instead of a static pool. Rows are platform + country scoped so a
    // Nairobi distributor gets Kenyan trends, not global noise.
    trendingHashtags: defineTable({
      hashtag: v.string(), // canonical, starts with "#" (e.g. "#DetoxNairobi")
      platform: SOCIAL_PLATFORM_VALIDATOR, // facebook | instagram | tiktok
      country: v.optional(v.string()), // e.g. "Kenya" — undefined = global
      niche: v.string(), // topic cluster: "wellness", "detox", "beauty", ...
      score: v.number(), // 0-100 trend heat from the scraper
      source: v.optional(v.string()), // scraper/repo identifier
      capturedAt: v.number(), // when the scraper saw this trend
      updatedAt: v.number(),
    })
      .index("by_platform_country", ["platform", "country"]),
    // NOTE: niche filtering and score sorting happen in-handler over the
    // (platform, country) bucket (≤ MAX_TRENDS_PER_BUCKET rows), so dedicated
    // by_platform_niche / by_score indexes would never be selected by the
    // query planner and only add write cost.

    // Tracks ad campaigns created by distributors
    adCampaigns: defineTable({
      userId: v.id("users"),
      productName: v.string(),
      productId: v.optional(v.id("products")),
      platform: v.union(
        v.literal("facebook"),
        v.literal("instagram"),
        v.literal("tiktok"),
      ),
      campaignType: v.union(
        v.literal("launch"),
        v.literal("testimonial"),
        v.literal("health_awareness"),
      ),
      budget: v.number(), // in local currency
      currency: v.string(), // e.g., "KES", "UGX", "TZS"
      status: v.union(
        v.literal("draft"),
        v.literal("ready"),
        v.literal("launched"),
        v.literal("completed"),
      ),
      // Targeting
      targetRegion: v.string(),
      targetInterest: v.string(),
      targetIntent: v.string(), // curious, interested, ready
      // AI-generated creatives
      captions: v.array(v.string()),
      hashtags: v.array(v.string()),
      imageSuggestions: v.array(v.string()),
      urgencyStyle: v.string(),
      // Performance
      whatsappClicks: v.number(),
      leadsGenerated: v.number(),
      conversions: v.number(),
      // Timestamps
      createdAt: v.number(),
      launchedAt: v.optional(v.number()),
      completedAt: v.optional(v.number()),
    })
      .index("by_user", ["userId"])
      .index("by_user_status", ["userId", "status"]),

    // ─── SUMAGROWTH AI — PREMIUM GROWTH WORKFORCE ─────────────────────────
    // One row per "run" of the AI growth department. The steps array is the
    // honest execution log: every employee shows the actual output it
    // produced, and nothing is marked done before a step really ran.
    growthRuns: defineTable({
      userId: v.id("users"),
      status: v.union(
        v.literal("running"),
        v.literal("ready"),
        v.literal("failed"),
      ),
      productId: v.optional(v.id("products")),
      productName: v.optional(v.string()),
      storeSlug: v.optional(v.string()),
      steps: v.array(v.object({
        agent: v.string(),
        title: v.string(),
        output: v.string(),
        status: v.union(v.literal("done"), v.literal("failed")),
      })),
      summary: v.optional(v.string()),
      error: v.optional(v.string()),
      createdAt: v.number(),
      finishedAt: v.optional(v.number()),
    }).index("by_user_created", ["userId", "createdAt"]),

    // A campaign NEVER spends by itself. It starts at `pending_approval`; a
    // complete KES 0 campaign auto-arms under the hands-free rule, while a
    // campaign proposing paid spend still needs the owner's explicit approval.
    growthCampaigns: defineTable({
      userId: v.id("users"),
      runId: v.id("growthRuns"),
      productId: v.optional(v.id("products")),
      productName: v.string(),
      platform: v.union(v.literal("facebook"), v.literal("instagram")),
      status: v.union(
        v.literal("pending_approval"),
        v.literal("approved"),
        v.literal("rejected"),
      ),
      campaignCode: v.string(),
      objective: v.string(),
      audience: v.string(),
      marketBrief: v.string(),
      caption: v.string(),
      hashtags: v.array(v.string()),
      creativeBrief: v.string(),
      seoRecommendation: v.string(),
      paidAdsRecommendation: v.string(),
      salesFollowUp: v.string(),
      complianceNotes: v.string(),
      budgetKes: v.number(),
      successMetric: v.string(),
      whyThisWillWork: v.string(),
      landingUrl: v.string(),
      trackingUrl: v.string(),
      // ─── LAUNCH KIT (optional on older campaigns) ───────────────────────
      // Everything below turns one generated campaign into a sellable offer:
      // a focused landing page, a seven-day distribution sprint, the exact
      // WhatsApp conversation a human can use, and three testable ad angles.
      // Optional so the first live campaign keeps rendering after this ships.
      offerHeadline: v.optional(v.string()),
      offerSubheadline: v.optional(v.string()),
      offerCta: v.optional(v.string()),
      landingBenefits: v.optional(v.array(v.string())),
      faq: v.optional(
        v.array(
          v.object({
            question: v.string(),
            answer: v.string(),
          }),
        ),
      ),
      seoKeywords: v.optional(v.array(v.string())),
      contentPlan: v.optional(
        v.array(
          v.object({
            day: v.number(),
            channel: v.union(
              v.literal("facebook"),
              v.literal("instagram"),
              v.literal("whatsapp_status"),
            ),
            format: v.union(
              v.literal("feed"),
              v.literal("story"),
              v.literal("message"),
            ),
            hook: v.string(),
            caption: v.string(),
            cta: v.string(),
          }),
        ),
      ),
      whatsappKit: v.optional(
        v.object({
          firstReply: v.string(),
          qualify: v.string(),
          offer: v.string(),
          objections: v.array(
            v.object({
              objection: v.string(),
              response: v.string(),
            }),
          ),
          followUp: v.string(),
          close: v.string(),
        }),
      ),
      adAngles: v.optional(
        v.array(
          v.object({
            angle: v.string(),
            audience: v.string(),
            hook: v.string(),
          }),
        ),
      ),
      // ─── AUTOPILOT + HOLIDAY OFFERS ────────────────────────────────────
      // Approval or the hands-free $0 rule arms the organic lane; the owner can
      // pause it at any time. This never authorises paid spend or a price change.
      autoPosting: v.optional(v.boolean()),
      autoPostingStartedAt: v.optional(v.number()),
      autoPostingError: v.optional(v.string()),
      kind: v.optional(v.union(v.literal("standard"), v.literal("holiday"))),
      holidayName: v.optional(v.string()),
      holidayDate: v.optional(v.string()), // Nairobi YYYY-MM-DD
      discountPercent: v.optional(v.number()),
      // First real visit to the public offer page. Used to show how long an
      // approved campaign has been live without pretending it auto-published.
      launchedAt: v.optional(v.number()),
      createdAt: v.number(),
      decidedAt: v.optional(v.number()),
    })
      .index("by_user_created", ["userId", "createdAt"])
      .index("by_user_status", ["userId", "status"])
      .index("by_code", ["campaignCode"])
      // Weekly renewal walks only approved, armed campaigns.
      .index("by_status_auto", ["status", "autoPosting"]),

    // Public, first-party campaign events: offer-page views, WhatsApp taps and
    // clicks through to the full storefront. These are intentionally separate
    // from miniStoreClicks (which only records an Order Now tap). No payment is
    // inferred from any of them, and no customer identity is stored.
    growthEvents: defineTable({
      userId: v.id("users"),
      campaignId: v.id("growthCampaigns"),
      campaignCode: v.string(),
      event: v.union(
        v.literal("page_view"),
        v.literal("whatsapp_tap"),
        v.literal("store_tap"),
      ),
      // Random browser-local id used only to count a page view once per device.
      // It is not linked to an account, phone number or payment.
      visitorId: v.string(),
      // FAST-REPLY QUEUE: a WhatsApp tap alerts the owner and stays `new` until
      // the owner marks it contacted/closed. No customer identity is stored.
      replyStatus: v.optional(
        v.union(v.literal("new"), v.literal("contacted"), v.literal("closed")),
      ),
      repliedAt: v.optional(v.number()),
      createdAt: v.number(),
    })
      .index("by_user_created", ["userId", "createdAt"])
      .index("by_campaign_created", ["campaignId", "createdAt"])
      .index("by_campaign_visitor_event", ["campaignId", "visitorId", "event"])
      // Fast-reply sweep: only taps carry replyStatus, so this is sparse.
      .index("by_reply_status", ["replyStatus", "createdAt"]),

    // ─── PAPERCLIP BEST-TIME BRIDGE ─────────────────────────────────────
    // One task per store per Nairobi day. Convex sends the measured context
    // to a self-hosted Paperclip routine; the routine calls back with a time.
    // The native best-time employee has already run, so a missing/late
    // Paperclip reply can never stall the seller's daily posting lane.
    paperclipTasks: defineTable({
      userId: v.id("users"),
      storeId: v.id("miniStores"),
      campaignId: v.optional(v.id("growthCampaigns")),
      status: v.union(
        v.literal("pending"),
        v.literal("applied"),
        v.literal("failed"),
        v.literal("expired"),
      ),
      taskKey: v.string(), // store + Nairobi date: one review per store/day
      dateKey: v.string(),
      currentHour: v.number(),
      currentMinute: v.number(),
      nativeHour: v.number(),
      nativeMinute: v.number(),
      samples: v.number(),
      views: v.number(),
      taps: v.number(),
      ctr: v.number(),
      nativeReason: v.string(),
      appliedHour: v.optional(v.number()),
      appliedMinute: v.optional(v.number()),
      appliedReason: v.optional(v.string()),
      error: v.optional(v.string()),
      createdAt: v.number(),
      expiresAt: v.number(),
      completedAt: v.optional(v.number()),
    })
      .index("by_task_key", ["taskKey"])
      .index("by_user_created", ["userId", "createdAt"])
      .index("by_status_created", ["status", "createdAt"]),

    // Connected social media accounts (OAuth tokens)
    connectedAccounts: defineTable({
      userId: v.id("users"),
      platform: v.union(
        v.literal("facebook"),
        v.literal("instagram"),
        v.literal("tiktok"),
      ),
      // Account info from OAuth
      platformUserId: v.string(), // Facebook/IG/TikTok user ID
      accountName: v.string(), // Display name
      accountEmail: v.optional(v.string()),
      accessToken: v.string(), // OAuth access token
      tokenExpiry: v.optional(v.number()), // When token expires
      // Page/Profile selection (Facebook/Instagram have pages)
      pageId: v.optional(v.string()), // Selected page ID
      pageTitle: v.optional(v.string()), // Selected page name
      pageAccessToken: v.optional(v.string()), // Page-specific access token for Graph API
      profilePicture: v.optional(v.string()),
      // TikTok specific
      openId: v.optional(v.string()),
      // Status
      isActive: v.boolean(),
      connectedAt: v.number(),
      lastUsedAt: v.optional(v.number()),
    })
      .index("by_user", ["userId"])
      .index("by_user_platform", ["userId", "platform"])
      .index("by_platform_user_id", ["platformUserId"])
      .index("by_page_id", ["pageId"]),

    // Subscription payments via Megapay STK Push
    subscriptions: defineTable({
      userId: v.id("users"),
      plan: PLAN_TYPE_VALIDATOR,
      amount: v.number(), // Amount in KES (999 or 2999)
      currency: v.string(), // "KES"
      paymentStatus: PAYMENT_STATUS_VALIDATOR,
      // Megapay STK Push details
      stkRequestID: v.optional(v.string()),
      stkCheckoutRequestID: v.optional(v.string()),
      stkMerchantRequestID: v.optional(v.string()),
      // When the last STK prompt was fired (per-row rate-limit anchor).
      stkPushedAt: v.optional(v.number()),
      // When the payment card last asked MegaPay's status endpoint about
      // this row (client-driven checks rate-limit themselves against it).
      stkCheckedAt: v.optional(v.number()),
      // HMAC secret generated at initiatePayment time and handed to the
      // PAYMENT PROVIDER ONLY. It is never returned to the browser — that
      // mistake is what let any signed-in user activate their own Premium plan
      // for free (the secret came back in the mutation response, and the
      // callback that consumes it was a public mutation). Legacy rows may
      // still carry a hash; nothing client-facing can produce it.
      megapaySecretHash: v.optional(v.string()),
      // Mpesa details
      mpesaReceiptNumber: v.optional(v.string()),
      mpesaPhoneNumber: v.optional(v.string()),
      // ─── How this payment is actually collected ─────────────────────────
      // "manual_mpesa" (live): the customer pays the owner's Till using
      // referenceCode as the account name, then submits the confirmation code
      // from the M-Pesa SMS. An admin verifies it against the M-Pesa
      // statement and approves. Works with nothing but a Till number.
      // "stk" (future): automated STK push, activated by the signed callback
      // route at POST /api/payments/callback.
      paymentChannel: v.optional(v.string()),
      // Short human reference (e.g. "SUMA-7F3K2Q") the customer types into the
      // M-Pesa "Account name" field, so the owner can match the payment in the
      // statement without guessing whose it is.
      referenceCode: v.optional(v.string()),
      // The confirmation code from the customer's M-Pesa SMS, plus when it
      // arrived. Present == waiting for the owner to verify.
      proofCode: v.optional(v.string()),
      proofSubmittedAt: v.optional(v.number()),
      // Admin review trail: who approved/rejected, when, and why.
      reviewedAt: v.optional(v.number()),
      reviewedBy: v.optional(v.string()),
      rejectionReason: v.optional(v.string()),
      // Subscription period
      subscriptionStart: v.number(),
      subscriptionEnd: v.number(), // 30 days from start
      // Metadata
      createdAt: v.number(),
      completedAt: v.optional(v.number()),
      failedAt: v.optional(v.number()),
    })
      .index("by_user", ["userId"])
      .index("by_user_status", ["userId", "paymentStatus"])
      .index("by_stk_checkout", ["stkCheckoutRequestID"])
      .index("by_reference", ["referenceCode"])
      .index("by_status_created", ["paymentStatus", "createdAt"]),

    // Trial abuse tracking — tracks all trial attempts for fraud detection
    trialAttempts: defineTable({
      userId: v.id("users"),
      email: v.string(),
      ipAddress: v.string(), // Client IP address
      phoneNumber: v.optional(v.string()), // Mpesa phone if provided
      deviceFingerprint: v.optional(v.string()), // Browser fingerprint
      userAgent: v.optional(v.string()), // Browser user agent
      // What happened
      action: v.union(
        v.literal("trial_started"),
        v.literal("trial_ended"),
        v.literal("trial_abuse_detected"),
        v.literal("user_banned"),
      ),
      // Risk assessment
      riskScore: v.number(), // 0-100, higher = more suspicious
      riskReasons: v.array(v.string()), // Why flagged
      // Links to other attempts
      linkedAttempts: v.array(v.id("trialAttempts")), // Other attempts from same IP/device
      // Admin visibility
      adminNotified: v.boolean(),
      adminNotes: v.optional(v.string()),
      createdAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_email", ["email"])
      .index("by_ip", ["ipAddress"])
      .index("by_phone", ["phoneNumber"])
      .index("by_fingerprint", ["deviceFingerprint"])
      .index("by_action", ["action"]) 
      .index("by_risk", ["riskScore"]),

    // Banned users — permanent ban list for trial abusers
    bannedUsers: defineTable({
      userId: v.id("users"),
      email: v.string(),
      ipAddress: v.string(),
      phoneNumber: v.optional(v.string()),
      deviceFingerprint: v.optional(v.string()),
      // Ban details
      banReason: v.string(),
      banType: v.union(
        v.literal("trial_abuse"), // Tried to abuse free trials
        v.literal("manual"), // Admin manually banned
        v.literal("fraud"), // Payment fraud
      ),
      trialAttemptsUsed: v.number(), // How many trials they tried
      // Admin
      bannedBy: v.optional(v.string()), // Admin who banned (or "system")
      bannedAt: v.number(),
      // Appeal
      isAppealed: v.boolean(),
      appealedAt: v.optional(v.number()),
      appealReason: v.optional(v.string()),
    })
      .index("by_user", ["userId"])
      .index("by_email", ["email"])
      .index("by_ip", ["ipAddress"])
      .index("by_phone", ["phoneNumber"])
      .index("by_fingerprint", ["deviceFingerprint"]),

    // MONITORING (the "crashed at 2 AM" reel): every scheduled pipeline
    // stamps a heartbeat row when it runs. A watchdog cron compares each
    // stamp against its expected cadence — a silent cron (the one that
    // "sometimes doesn't fire") is caught by absence, not by an error log
    // nobody reads. One row per named component, updated in place.
    systemHeartbeats: defineTable({
      component: v.string(), // "post_publisher", "reply_processor", "whatsapp_bridge", "watchdog"
      lastRunAt: v.number(),
      lastResult: v.string(), // short human summary of the last run
      consecutiveFailures: v.number(), // watchdog sees this and escalates
    }).index("by_component", ["component"]),

    // Admin alerts — real-time notifications for suspicious activity
    adminAlerts: defineTable({
      alertType: v.union(
        v.literal("trial_abuse"),
        v.literal("multiple_accounts"),
        v.literal("payment_fraud"),
        v.literal("payment_pending"), // a customer paid and is waiting on verification
        v.literal("new_user_joined"), // a distributor completed profile setup and joined the system
        v.literal("ban_triggered"),
        v.literal("system_health"), // monitoring watchdog: stale cron / dead WhatsApp bridge
        v.literal("operator_digest"), // P3: the weekly numbers digest (read-only, info)
        v.literal("client_error"), // client-side crash reports (browser runtime errors)
      ),
      severity: v.union(
        v.literal("warning"), // 2nd attempt detected
        v.literal("critical"), // 3rd+ attempt, auto-banned
        v.literal("info"), // General admin info
      ),
      title: v.string(),
      message: v.string(),
      // Related data
      userId: v.optional(v.id("users")),
      email: v.optional(v.string()),
      ipAddress: v.optional(v.string()),
      phoneNumber: v.optional(v.string()),
      // Tracking
      relatedAttempts: v.array(v.id("trialAttempts")),
      isRead: v.boolean(),
      isResolved: v.boolean(),
      adminNotes: v.optional(v.string()),
      createdAt: v.number(),
    })
      .index("by_type", ["alertType"])
      .index("by_severity", ["severity"])
      .index("by_read", ["isRead"])
      .index("by_created", ["createdAt"]),

    // Queued webhook events for async processing
    pendingReplies: defineTable({
      platform: v.union(
        v.literal("facebook"),
        v.literal("instagram"),
        v.literal("tiktok"),
      ),
      pageId: v.string(),
      fbPostId: v.string(), // Facebook post ID (format: "pageId_postId")
      commentId: v.string(), // Facebook comment ID
      commenterName: v.string(),
      commenterId: v.string(),
      message: v.string(),
      processed: v.boolean(),
      processedAt: v.optional(v.number()),
      error: v.optional(v.string()),
      // COMPULSORY REPLY: how many times this row was retried for a TEMPORARY
      // blocker (page token missing/expired). The row stays queued while the
      // distributor reconnects and is only closed once the budget is spent —
      // a comment is never thrown away on the first failure.
      attempts: v.optional(v.number()),
      createdAt: v.number(),
    })
      .index("by_processed", ["processed", "createdAt"])
      .index("by_page", ["pageId"])
      // WEBHOOK RETRY DEDUP: Facebook re-delivers the same comment event
      // (verify retries, restarts). Every insert checks this index first so
      // one comment can never become two queued replies.
      .index("by_comment", ["commentId"]),

    // Agent status — tracks whether a user's AI sales agent is live
    agentStatus: defineTable({
      userId: v.id("users"),
      isLive: v.boolean(),
      facebookActive: v.boolean(),
      instagramActive: v.boolean(),
      tiktokActive: v.boolean(),
      agentMessage: v.string(),
      lastPostAt: v.optional(v.number()),
      nextScheduledPostAt: v.optional(v.number()),
      totalPostsToday: v.number(),
      activatedAt: v.number(),
      lastCheckedAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_live", ["isLive"]),

    // Subscription audit log — tracks plan changes, expirations, and degradations
    subscriptionLogs: defineTable({
      userId: v.id("users"),
      action: v.string(), // trial_started, subscription_purchased, trial_expired, subscription_expired, expiry_warning, degraded
      previousPlan: v.string(),
      newPlan: v.string(),
      timestamp: v.number(),
      reason: v.optional(v.string()),
    })
      .index("by_user", ["userId"])
      .index("by_timestamp", ["timestamp"]),

    aiMessageUsage: defineTable({
      userId: v.id("users"),
      date: v.string(), // YYYY-MM-DD
      messageCount: v.number(),
    })
      .index("by_user_date", ["userId", "date"]),

    // Bilingual Content — stores Swahili + English captions
    bilingualContent: defineTable({
      userId: v.id("users"),
      productName: v.string(),
      platform: v.string(),
      contentType: v.string(),
      englishCaption: v.string(),
      swahiliCaption: v.string(),
      bilingualCaption: v.string(),
      isApproved: v.boolean(),
      targetRegion: v.optional(v.string()),
      style: v.optional(v.string()),
    })
      .index("by_user", ["userId"])
      .index("by_user_platform", ["userId", "platform"])
      .index("by_product", ["productName"]),

    // Seasonal Calendar — stores seasonal marketing plans
    seasonalCalendar: defineTable({
      userId: v.id("users"),
      eventName: v.string(),
      platform: v.string(),
      region: v.string(),
      posts: v.array(v.object({
        day: v.number(),
        phase: v.string(),
        content: v.string(),
        products: v.array(v.string()),
        scheduledDate: v.optional(v.string()),
        status: v.string(),
      })),
      isScheduled: v.boolean(),
      isPublished: v.boolean(),
    })
      .index("by_user", ["userId"])
      .index("by_user_event", ["userId", "eventName"]),

    // Testimonials — stores customer testimonials
    testimonials: defineTable({
      userId: v.id("users"),
      leadId: v.id("leads"),
      productName: v.string(),
      rating: v.number(),
      text: v.string(),
      language: v.optional(v.string()),
      isVerified: v.boolean(),
      isApproved: v.boolean(),
      usedAsPost: v.boolean(),
      followUpCount: v.number(),
      nextFollowUpDate: v.optional(v.string()),
      requestChannel: v.string(),
      purchaseDate: v.optional(v.string()),
    })
      .index("by_user", ["userId"])
      .index("by_lead", ["leadId"])
      .index("by_user_product", ["userId", "productName"])
      .index("by_user_approved", ["userId", "isApproved"]),

    // APP RATINGS — distributors rating SUMASALES ITSELF (not products).
    // The anti-fake contract in table form: ONE rating per account (enforced
    // again in code before insert), ratings unlock only after the account is
    // 7 days old, and the landing page shows ONLY real aggregates from this
    // table — fabricated quotes can never pass the noFakeReviews tests.
    appRatings: defineTable({
      userId: v.id("users"),
      // Snapshot of users._creationTime at submit — the proof the 7-day
      // rule held even if the account is deleted later.
      accountCreatedAt: v.number(),
      score: v.number(), // 1..5
      mood: v.string(), // "seed" | "sprout" | "sapling" | "bloom" | "harvest"
      comment: v.optional(v.string()),
      // What invited the rating: "monday_report" | "trial_end" | "footer"
      motive: v.string(),
      createdAt: v.number(),
    }).index("by_user", ["userId"]),

    // SMS Logs — tracks all SMS messages sent
    smsLogs: defineTable({
      userId: v.id("users"),
      leadId: v.id("leads"),
      to: v.string(),
      from: v.string(),
      message: v.string(),
      messageType: v.string(),
      status: v.string(),
      twilioSid: v.optional(v.string()),
      error: v.optional(v.string()),
      language: v.optional(v.string()),
      sentAt: v.string(),
    })
      .index("by_user", ["userId"])
      .index("by_lead", ["leadId"])
      .index("by_user_type", ["userId", "messageType"])
      .index("by_status", ["status"]),

    // Customer Follow-Ups — tracks automated follow-up sequences
    customerFollowUps: defineTable({
      userId: v.id("users"),
      leadId: v.id("leads"),
      sequenceName: v.string(),
      triggerType: v.string(),
      scheduledDate: v.string(),
      status: v.string(),
      channel: v.string(),
      messageType: v.string(),
      customContext: v.optional(v.string()),
      followUpNumber: v.number(),
      messageContent: v.optional(v.string()),
      sentAt: v.optional(v.string()),
    })
      .index("by_user", ["userId"])
      .index("by_lead", ["leadId"])
      .index("by_status", ["status"])
      .index("by_user_status", ["userId", "status"]),

    // Messenger Conversations — stores Facebook Messenger chatbot conversations
    messengerConversations: defineTable({
      sessionId: v.string(),
      userId: v.id("users"),
      facebookPageId: v.string(),
      customerFacebookId: v.string(),
      customerName: v.string(),
      stage: v.string(),
      context: v.object({
        healthConcerns: v.array(v.string()),
        ageGroup: v.string(),
        budget: v.string(),
        previousProducts: v.array(v.string()),
        language: v.string(),
        interests: v.array(v.string()),
        purchaseIntent: v.string(),
      }),
      messages: v.array(v.object({
        role: v.string(),
        content: v.string(),
        timestamp: v.string(),
      })),
      isQualified: v.boolean(),
      recommendedProducts: v.array(v.string()),
      createdAt: v.string(),
      lastActivity: v.string(),
    })
      .index("by_session", ["sessionId"])
      .index("by_user", ["userId"])
      .index("by_user_qualified", ["userId", "isQualified"])
      .index("by_facebook_user", ["customerFacebookId"])
      // SCALE: the qualify cron only needs qualified conversations; this
      // index turns a full-table collect into a bounded indexed take.
      .index("by_qualified", ["isQualified"]),
    // Inventory Management — tracks stock levels per distributor per product
    inventory: defineTable({
      userId: v.id("users"),
      productId: v.id("products"),
      productName: v.string(),
      quantity: v.number(),
      lowStockThreshold: v.number(), // alert when below this
      unit: v.string(), // "bottles", "boxes", "packs"
      costPerUnit: v.optional(v.number()),
      lastRestockedAt: v.optional(v.number()),
      lastSoldAt: v.optional(v.number()),
      averageWeeklySales: v.optional(v.number()),
      autoPausePosting: v.boolean(), // pause posts when out of stock
      status: v.union(v.literal("in_stock"), v.literal("low_stock"), v.literal("out_of_stock")),
      updatedAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_user_product", ["userId", "productId"])
      .index("by_user_status", ["userId", "status"]),

    // Inventory Transactions — tracks stock changes over time
    inventoryTransactions: defineTable({
      userId: v.id("users"),
      productId: v.id("products"),
      productName: v.string(),
      type: v.union(v.literal("restock"), v.literal("sale"), v.literal("adjustment"), v.literal("return")),
      quantity: v.number(),
      notes: v.optional(v.string()),
      createdAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_user_product", ["userId", "productId"]),

    // Competitor Intelligence — AI-generated competitor analysis reports
    competitorReports: defineTable({
      region: v.string(),
      generatedAt: v.number(),
      competitors: v.array(v.object({
        name: v.string(),
        platform: v.string(),
        strengths: v.array(v.string()),
        contentStyle: v.string(),
        postingFrequency: v.string(),
        topHashtags: v.array(v.string()),
      })),
      trendingTopics: v.array(v.object({
        topic: v.string(),
        region: v.string(),
        score: v.number(),
        contentAngles: v.array(v.string()),
        suggestedProducts: v.array(v.string()),
      })),
      untappedAngles: v.array(v.string()),
      recommendations: v.array(v.string()),
      summary: v.string(),
    })
      .index("by_region", ["region"])
      .index("by_generated", ["generatedAt"]),

    // IG comment threads — AI sweet-talk engine conversation tracking
    igInterestThreads: defineTable({
      userId: v.id("users"), // distributor who owns the account
      platform: v.optional(v.union(
        v.literal("instagram"),
        v.literal("facebook"),
        v.literal("tiktok"),
      )), // defaults to instagram for legacy rows
      commenterId: v.string(), // platform user id (from OpenReply/TikTok bridge)
      commenterName: v.string(),
      productName: v.optional(v.string()), // product the thread is about
      stage: v.string(), // asked_price → asked_benefits → asked_how_to_take → asked_offer → phone_shared
      interestScore: v.number(), // 0-100 AI-measured buying intent
      lastAiReply: v.optional(v.string()),
      messages: v.array(
        v.object({
          role: v.union(v.literal("customer"), v.literal("ai")),
          message: v.string(),
          timestamp: v.number(),
        }),
      ),
      location: v.optional(v.string()),
      phone: v.optional(v.string()),
      // CONSENT (P2-4): stamped when a number captured in DM is linked here;
      // consentPolicy's retention sweep anchors on it.
      phoneConsentAt: v.optional(v.number()),
      campaignKey: v.optional(v.string()),
      status: v.union(v.literal("active"), v.literal("converted"), v.literal("lost")),
      updatedAt: v.number(),
      // ─── Keyword DM + follow-up tracking (zernioConnect / followUps) ───
      dmSentCount: v.optional(v.number()), // keyword DMs sent on this thread
      lastDmAt: v.optional(v.number()), // last keyword DM timestamp
      followUpStep: v.optional(v.number()), // next scheduled follow-up (1..3)
      lastContactAt: v.optional(v.number()), // any inbound from the commenter
      // ─── COMMENT CONVERSATION ENGINE (AI salesperson in the comments) ───
      // The AI answers a willing commenter turn by turn — but never more than
      // MAX_COMMENT_REPLIES (5) public replies. Reply 6 is the handoff
      // ("let's continue in DM") and an immediate DM follows. Ignored comments
      // (nonsense, hate, "this is AI") never increment the counter.
      aiReplyCount: v.optional(v.number()), // public AI replies on this thread (0..6)
      lastAiReplyAt: v.optional(v.number()), // last public AI reply timestamp
      // ASK-ONCE RULE (owner's mandate): a commenter is asked for their
      // location (comments) / phone number (DM) EXACTLY ONCE, ever. The
      // timestamps below are stamped the moment the ask goes out — the reply
      // prompt then skips the ask on every later turn. Captured values are
      // recorded (location/phone fields) and never re-requested.
      locationAskedAt: v.optional(v.number()),
      phoneAskedAt: v.optional(v.number()),
    })
      .index("by_user", ["userId"])
      .index("by_commenter", ["userId", "commenterId"]),

    // ─── LIKE-TO-CUSTOMER ENGINE (PREMIUM-ONLY benefit) ───
    // Every person who likes a premium distributor's system post gets ONE
    // warm DM with the WhatsApp + store links. Facebook is the only platform
    // whose API exposes post likers — on IG/TikTok the comment engine covers
    // the same job. One lead per (user, liker, post) ever; a repelled liker
    // is never contacted again; the dmLedger anti-spam cap still applies.
    likeLeads: defineTable({
      userId: v.id("users"),
      likerId: v.string(), // platform user id of the liker
      likerName: v.optional(v.string()),
      platform: v.union(v.literal("facebook"), v.literal("instagram"), v.literal("tiktok")),
      postId: v.optional(v.id("posts")), // system post they liked
      productName: v.optional(v.string()),
      status: v.union(
        v.literal("pending"), // awaiting its jittered DM slot
        v.literal("queued"), // claimed by a scheduled send (anti double-DM lock)
        v.literal("dmed"), // intro DM sent
        v.literal("replied"), // they answered → AI conversation active
        v.literal("flagged"), // AI didn't know → shipped to the distributor
        v.literal("converted"), // phone captured → distributor closes
        v.literal("declined"), // refused contact — never DM'd again
        v.literal("failed"),
      ),
      dmText: v.optional(v.string()), // the exact intro DM that went out
      dmedAt: v.optional(v.number()),
      // RETRY AFTER THE ONE-DM-PER-DAY CAP: a like that arrived while this
      // account had already been DMed today waits here instead of being
      // marked "failed" — every like still gets its DM, just on the next day.
      notBefore: v.optional(v.number()),
      // THE ONE-DM-PER-ACCOUNT-PER-DAY + ONE-FOLLOW-UP RULE (owner's):
      // followUpQueued = claimed by a sweep (anti double-send lock);
      // followUpClaimedAt = the failed-claim retry stamp;
      // followUpSentAt = the day-2 nudge went out — never again.
      followUpQueued: v.optional(v.boolean()),
      followUpClaimedAt: v.optional(v.number()),
      followUpSentAt: v.optional(v.number()),
      phone: v.optional(v.string()),
      phoneConsentAt: v.optional(v.number()), // CONSENT (P2-4) — see consentPolicy
      location: v.optional(v.string()),
      messages: v.optional(v.array(v.object({
        role: v.union(v.literal("liker"), v.literal("ai")),
        message: v.string(),
        timestamp: v.number(),
      }))),
      phoneAskedAt: v.optional(v.number()), // ASK-ONCE rule
      whatsappRefused: v.optional(v.boolean()), // they said no → respect it forever
      escalation: v.optional(v.union(
        v.literal("none"),
        v.literal("needs_confirmation"), // AI couldn't answer → distributor paged
        v.literal("closed"),
      )),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_status", ["status"])
      .index("by_liker", ["userId", "likerId"])
      .index("by_escalation", ["escalation"]),

    // Poller cursor for the like-lead engine (singleton row, pagination over
    // users so the walk is fair and scale-safe at any user count).
    likeLeadCursors: defineTable({
      singleton: v.string(), // "like_poll"
      cursor: v.optional(v.string()), // Convex paginate cursor over users
      updatedAt: v.number(),
    }).index("by_singleton", ["singleton"]),

    // OAUTH STATE (the "state stops forgery" reel): one-time, per-user,
    // per-platform state tokens minted when a distributor clicks Connect.
    // The callback route verifies + consumes the row (single-use, TTL) so a
    // guessed or replayed state can never carry a code into the exchange.
    oauthStates: defineTable({
      state: v.string(), // random 32-byte hex — the single source of truth
      userId: v.id("users"),
      platform: v.union(
        v.literal("facebook"),
        v.literal("instagram"),
        v.literal("tiktok"),
      ),
      createdAt: v.number(),
    })
      .index("by_state", ["state"])
      .index("by_user", ["userId"])
      .index("by_created", ["createdAt"]),

    // ─── EXTERNAL MEDIA API (the UGC video system integration) ───
    // The owner's separate video factory (15-second UGC videos of our
    // products) pushes finished photos/videos into Sumasales over HTTP with
    // an API key issued here. Keys are stored HASHED (SHA-256, like the admin
    // password) — the plaintext is shown exactly once at issue time. Every
    // ingest is logged in the key row (lastUsedAt, ingestCount) so the admin
    // panel can show what the other system has been doing.
    mediaApiKeys: defineTable({
      label: v.string(), // e.g. "UGC video factory"
      keyHash: v.string(), // SHA-256 hex of the plaintext key
      keyPrefix: v.string(), // first 8 chars for identification ("sms_v1_…")
      isActive: v.boolean(),
      createdBy: v.optional(v.id("users")), // the admin session that issued it
      lastUsedAt: v.optional(v.number()),
      ingestCount: v.optional(v.number()),
      lastIngestNote: v.optional(v.string()), // e.g. "video → Omega 3 (15s UGC)"
      revokedAt: v.optional(v.number()),
    }).index("by_hash", ["keyHash"]),

    // Ingest audit trail: one row per media pushed by the external system.
    // Doubles as the dedupe ledger — (source, externalId) is unique so a
    // retried webhook can never attach the same video twice.
    mediaIngests: defineTable({
      keyId: v.id("mediaApiKeys"),
      productId: v.id("products"),
      kind: v.union(v.literal("photo"), v.literal("video")),
      url: v.string(),
      externalId: v.optional(v.string()), // the UGC system's own job/video id
      note: v.optional(v.string()), // e.g. duration, campaign name
      createdAt: v.number(),
    })
      .index("by_product", ["productId"])
      .index("by_key", ["keyId"])
      .index("by_external", ["keyId", "externalId"])
      // SCALE: admin audit feed sorts by recency; without this the reactive
      // query full-scans the ingest log on every panel render.
      .index("by_created", ["createdAt"]),

    // ─── Direct Zernio connections (one API key → unlimited IG accounts) ───
    // The dead-simple distributor connect flow: paste ONE key, tick accounts,
    // done. Sumasales talks to Zernio directly — no OpenReply fork needed.
    // userId is OPTIONAL: the inner-circle MASTER connection (the owner's key
    // under which master-key members run) has no owning member.
    zernioConnections: defineTable({
      userId: v.optional(v.id("users")),
      apiKeyEncrypted: v.string(), // AES-256-GCM hex
      webhookSecret: v.string(), // for verifying x-zernio-signature callbacks
      webhookId: v.optional(v.string()), // Zernio webhook registration id
      email: v.optional(v.string()), // account owner (display only)
      // TWO-KEY ARCHITECTURE: Zernio allows 2 connected social accounts per
      // key, so a distributor runs 3 platforms on 2 legitimate keys —
      //   main  = Instagram + Facebook
      //   extra = TikTok (any plan — the daily quota is the paywall)
      // Which key this row is. Absent on legacy rows (treated as "main").
      slot: v.optional(v.union(v.literal("main"), v.literal("extra"))),
      // Salted hash of the API key — never the plaintext. Lets the system
      // refuse using one Zernio key in both slots (anti-ban guard).
      keyFingerprint: v.optional(v.string()),
    }).index("by_user", ["userId"]),

    // Raw Zernio webhook payloads awaiting processing (deleted once handled).
    zernioEvents: defineTable({
      connectionId: v.id("zernioConnections"),
      payload: v.string(),
      createdAt: v.number(),
    }).index("by_connection", ["connectionId"]),

    // One row per social account (Instagram OR Facebook) the distributor
    // activated under their Zernio key. userId is OPTIONAL for master-profile
    // rows: unclaimed master-lane accounts have no member yet; claiming sets
    // userId (+ claimedByUserId) to the member.
    zernioAccounts: defineTable({
      userId: v.optional(v.id("users")),
      connectionId: v.id("zernioConnections"),
      zernioAccountId: v.string(), // Zernio account _id (matches webhook envelope)
      // "tiktok" is Premium-only: the connect action refuses it without an
      // active paid premium subscription, and the webhook pipeline live-gates
      // every TikTok event on the same rule.
      platform: v.union(v.literal("instagram"), v.literal("facebook"), v.literal("tiktok")),
      platformUserId: v.string(), // platform user/page id
      username: v.string(),
      displayName: v.optional(v.string()),
      isActive: v.boolean(),
      // LEGACY (master-key lane, retired): only historical master-profile rows
      // carry claim fields. Personal connects never set them; the pipeline
      // gate keeps those old rows safe.
      claimStatus: v.optional(v.union(
        v.literal("pending"),
        v.literal("approved"),
        v.literal("rejected"),
      )),
      // Which inner-circle member this master-profile account belongs to.
      // Set at claim time; the owner's approval flips claimStatus to approved.
      claimedByUserId: v.optional(v.id("users")),
    })
      .index("by_user", ["userId"])
      .index("by_account", ["connectionId", "zernioAccountId"]),

    // ─── INNER CIRCLE master-key configuration (singleton, set by owner) ───
    // The owner pastes their master Zernio API key ONCE in the admin panel;
    // it is stored ENCRYPTED in a dedicated zernioConnections row (userId
    // unset) so every sender/publisher pipeline works on it unchanged.
    // Members under the master-key lane never create their own Zernio account:
    // their platforms run on the owner's master profile, and the owner pays
    // Zernio ONE combined bill. Their engagement arrives on ONE webhook at
    // /zernio/webhook/master and flows through the exact same gates as
    // member connections (claim approval → 2-platform cap → TikTok rule →
    // system-posts-only → sweet-talk AI).
    // RETIRED (master-key lane): nobody pays Zernio — members connect their
    // own two keys. Kept as an empty singleton so any historical row remains
    // readable; no code writes to it anymore.
    // ─── TIKTOK DAILY POST QUOTA ───
    // The paywall moved from "can you connect TikTok" to "how much TikTok":
    // basic plans post 1 TikTok/day, premium plans and Inner Circle members
    // post 3/day. One row per user per day keeps the counter O(1) to check.
    tiktokUsage: defineTable({
      userId: v.id("users"),
      day: v.string(), // UTC yyyy-mm-dd — the quota window
      used: v.number(),
    })
      .index("by_user_day", ["userId", "day"]),

    // ─── Anti-spam DM ledger (Zernio Facebook lane) ───
    // One purchase-DM per commenter per product EVER, max 2 per commenter
    // per 24h across all posts. The commenter who comments on 20 posts gets
    // at most 2 DMs — never 20.
    dmLedger: defineTable({
      userId: v.id("users"),
      commenterId: v.string(),
      productsDmedIn: v.array(v.string()), // product names already DMed about
      // THE ONE-DM-PER-ACCOUNT-PER-DAY RULE: products whose intro got its
      // single follow-up (the second and LAST message for that product).
      followUpsDmedIn: v.optional(v.array(v.string())),
      dmCount24h: v.number(),
      lastDmAt: v.number(),
    }).index("by_commenter", ["userId", "commenterId"]),

    // ─── Facebook DM follow-up sequences (day+1 / +3 / +7) ───
    // Case C leads only: commenters who went quiet mid-conversation.
    // Case A (bought) and Case B (not interested) never get follow-ups.
    fbFollowUps: defineTable({
      userId: v.id("users"),
      commenterId: v.string(), // Facebook user PSID (Messenger recipient)
      commenterName: v.string(),
      pageId: v.string(),
      stage: v.string(), // asked_price | asked_how_it_works | worried_side_effects | used_before | general_interest
      productName: v.optional(v.string()),
      interestScore: v.number(), // AI-measured 0-100 at time of scheduling
      step: v.number(), // 1, 2, 3 → which follow-up fires next
      scheduledFor: v.number(),
      status: v.union(
        v.literal("scheduled"),
        v.literal("sent"),
        v.literal("cancelled"),
      ),
      lastMessage: v.optional(v.string()),
      createdAt: v.number(),
      // Weekly-report metric: when this follow-up actually went out.
      sentAt: v.optional(v.number()),
      // THE LAST MESSAGE MATTERS: their final inbound repelled us ("leave me
      // alone", "stop texting me") → the ladder collapses to ONE respectful
      // week-later check-in instead of the day+1/+3/+7 cadence.
      repelled: v.optional(v.boolean()),
    })
      .index("by_status", ["status", "scheduledFor"])
      .index("by_commenter", ["userId", "commenterId"])
      .index("by_user", ["userId"]),

    // ─── NEVER-CONTACT LEDGER (owner's opt-out rule) ────────────────────────
    // A customer who says stop/acha/never contact me is written here ONCE:
    // the opt-out message itself gets no AI reply (exactly ONE confirmation
    // DM), no follow-up is ever scheduled or sent for them again, and no
    // ladder can be re-armed — on every lane that reads it. Their OWN later
    // inbound messages are still serviced (they initiated that contact).
    contactOptOuts: defineTable({
      userId: v.id("users"),
      commenterId: v.string(), // platform user id (Messenger PSID / commenter id)
      pageId: v.optional(v.string()),
      platform: v.union(
        v.literal("facebook"),
        v.literal("instagram"),
        v.literal("tiktok"),
      ),
      // Their own words (trimmed) — kept as the evidence for the ledger.
      message: v.string(),
      source: v.union(v.literal("comment"), v.literal("dm")),
      createdAt: v.number(),
    })
      .index("by_user_commenter", ["userId", "commenterId"]),

    // ─── SILENCE LEDGER (P1-8 — make lost sales visible) ────────────────────
    // Every comment the gate decided to answer NOTHING gets ONE row here,
    // stamped with the exact reason code that produced the silence and the
    // language the customer wrote in. The point is the false negative: a
    // Sheng customer who was about to buy, silenced by a deterministic rule
    // that only knew English and textbook Swahili. Logged silence can be
    // reviewed; unlogged silence is invisible.
    silencedComments: defineTable({
      userId: v.id("users"),
      platform: v.union(
        v.literal("facebook"),
        v.literal("instagram"),
        v.literal("tiktok"),
        v.literal("messenger"),
        v.literal("whatsapp"),
      ),
      commenterId: v.optional(v.string()),
      commenterName: v.optional(v.string()),
      // The customer's own words (trimmed) — the evidence for the review.
      text: v.string(),
      // Which gate stayed quiet (relevance / case_d / ai_refused / budget).
      source: v.union(
        v.literal("relevance"),
        v.literal("case_d"),
        v.literal("ai_refused"),
        v.literal("budget"),
        // The gate would have silenced, but the compulsory reply rule sent
        // the deterministic acknowledgement instead (owner's rule: every
        // comment is answered).
        v.literal("compulsory_ack"),
      ),
      // The stable code explaining WHY ("off_topic", "bare_greeting", …).
      reason: v.string(),
      language: v.union(
        v.literal("english"),
        v.literal("swahili"),
        v.literal("sheng"),
      ),
      // Worth one cheap second opinion? (see silencePolicy.isBorderlineReason)
      borderline: v.boolean(),
      // Weekly sample: the row was picked for human review…
      sampledAt: v.optional(v.number()),
      // …and/or for the cheap AI second opinion.
      secondOpinion: v.optional(v.object({
        verdict: v.union(v.literal("should_have_replied"), v.literal("silence_ok"), v.literal("unsure")),
        at: v.number(),
      })),
      createdAt: v.number(),
    })
      .index("by_user_created", ["userId", "createdAt"])
      .index("by_user_borderline", ["userId", "borderline", "createdAt"])
      // Global walk for the weekly review cron — newest first, stop at the
      // 7-day edge instead of scanning the whole table.
      .index("by_created", ["createdAt"]),

    // ─── SILENCE COUNTERS (P1-8) — the DENOMINATOR of the silence rate. ─────
    // One row per (distributor, Nairobi day, platform, language) holding how
    // many comments arrived and how many were silenced. Rates need a
    // denominator: the ledger above alone can say "40% of nothing".
    commentVerdictDays: defineTable({
      userId: v.id("users"),
      // Nairobi YYYY-MM-DD — bucketed where the distributor actually reads it.
      day: v.string(),
      platform: v.union(
        v.literal("facebook"),
        v.literal("instagram"),
        v.literal("tiktok"),
        v.literal("messenger"),
        v.literal("whatsapp"),
      ),
      language: v.union(
        v.literal("english"),
        v.literal("swahili"),
        v.literal("sheng"),
      ),
      total: v.number(),
      silenced: v.number(),
    })
      .index("by_user_day", ["userId", "day"])
      .index("by_key", ["userId", "day", "platform", "language"])
      .index("by_day", ["day"]),

    // ─── HARVESTED SLANG (P2-1) — new phrases found in captured comments ───
    // The slang corpus is a living dataset: every Monday the week's captured
    // comments are diffed against slangKenya.ts and whatever is genuinely new
    // lands here for review. Approved phrases are fed back into the relevance
    // gate (relevancePolicy's `extraSlangPhrases`) so new Sheng counts as
    // intent instead of silence; rejected ones never match again.
    slangCandidates: defineTable({
      phrase: v.string(), // normalized ("nimekaza kwake")
      count: v.number(), // occurrences across harvests (accumulates)
      status: v.union(
        v.literal("pending"), // harvested, waiting for a human
        v.literal("approved"), // auto-approved (>= AUTO_APPROVE_COUNT) or promoted
        v.literal("rejected"), // the owner said no — never matches again
      ),
      example: v.string(), // one real comment that used it (200 chars)
      // Attribution only: the distributor whose comment carried the example.
      // A plain string (not v.id) because the row itself is owner-level.
      userId: v.optional(v.string()),
      firstSeen: v.number(),
      lastSeen: v.number(),
    })
      .index("by_phrase", ["phrase"])
      .index("by_status", ["status", "lastSeen"])
      .index("by_lastSeen", ["lastSeen"]),

    // ─── CUSTOMER PAYMENTS (P2-2) — the STK rails, not just subscriptions ──
    // MegaPay STK push reused for product money: a buyer pays the distributor
    // with "Lipa na M-Pesa" and the SAME webhook confirms it (a CUST- prefixed
    // reference routes here instead of to a subscription row). Nothing sends a
    // prompt on its own yet — the rails exist so the DM handoff can offer one.
    customerPayments: defineTable({
      userId: v.id("users"), // the distributor collecting
      buyerName: v.optional(v.string()),
      phone: v.string(), // M-Pesa number the prompt rings (2547XXXXXXXX)
      amount: v.number(), // KSh — exact figure confirmed with the buyer
      product: v.optional(v.string()), // what it is for (thread/product anchor)
      referenceCode: v.string(), // CUST-XXXXXX — what MegaPay echoes back
      megapaySecretHash: v.optional(v.string()), // hash gate, same as subs
      checkoutRequestId: v.optional(v.string()),
      status: v.union(
        v.literal("pending"),
        v.literal("completed"),
        v.literal("failed"),
        v.literal("expired"),
      ),
      receipt: v.optional(v.string()), // real M-Pesa receipt, never "N/A"
      stkPushedAt: v.optional(v.number()), // 2-minute resend cooldown
      completedAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_reference", ["referenceCode"])
      .index("by_user", ["userId"]),

    // ─── ONE PERSON, ONE CAP (P1-10) — follow-up state keyed by PHONE. ───────
    // Caps used to live per lane, so the same human who is Case C on
    // Facebook AND on Instagram got chased twice. The moment a number is
    // known the person stops being "a commenter" and becomes a phone: one
    // ledger row, one lifetime budget, across every lane that ever learns it.
    followUpLedger: defineTable({
      userId: v.id("users"),
      // Normalised Kenyan number (2547XXXXXXXX) — the person's real identity.
      phone: v.string(),
      // CONSENT (P2-4): stamped at the capture point that linked this number.
      phoneConsentAt: v.optional(v.number()),
      // Every platform id ever linked to this number (both lanes converge).
      commenterIds: v.array(v.string()),
      // How many follow-ups have actually been sent to this person, EVER.
      sentCount: v.number(),
      firstSentAt: v.optional(v.number()),
      lastSentAt: v.optional(v.number()),
      updatedAt: v.number(),
    })
      .index("by_user_phone", ["userId", "phone"]),

    // ─── TEACH THE LADDER WHAT WORKED (P1-11) ──────────────────────────────
    // One event row per follow-up that was SENT and per thread that flipped to
    // Case A, tagged with the product and the ladder step. From those two
    // counts per (product, step) the ladder re-ranks its angles, so the step
    // that actually converts for THIS product is the one that fires first.
    followUpOutcomes: defineTable({
      userId: v.id("users"),
      productName: v.string(),
      step: v.number(),
      lane: v.union(v.literal("ig"), v.literal("fb")),
      outcome: v.union(v.literal("sent"), v.literal("converted")),
      at: v.number(),
    })
      .index("by_user_product", ["userId", "productName"])
      // OPERATOR DIGEST (P3): fired vs converted, over a week window.
      .index("by_at", ["at"]),

    // ─── AI follow-up sequences (day+1 / +3 / +7 until they buy) ───
    followUps: defineTable({
      userId: v.id("users"),
      threadId: v.id("igInterestThreads"),
      step: v.number(), // 1, 2, 3 → which follow-up fires next
      scheduledFor: v.number(),
      // THE LAST MESSAGE MATTERS: this single row IS the one-week-later
      // terminal check-in for a customer who repelled us (not a ladder rung).
      terminalRepelled: v.optional(v.boolean()),
      status: v.union(
        v.literal("scheduled"),
        v.literal("sent"),
        v.literal("cancelled"),
      ),
      lastMessage: v.optional(v.string()),
      createdAt: v.number(),
      // Weekly-report metric: when this follow-up actually went out.
      sentAt: v.optional(v.number()),
    })
      .index("by_status", ["status", "scheduledFor"])
      .index("by_thread", ["threadId"])
      .index("by_user", ["userId"]),

    // Mini Store — premium distributor online stores with QR codes
    miniStores: defineTable({
      userId: v.id("users"),
      storeSlug: v.string(), // unique slug like "john-doe"
      storeName: v.string(), // display name
      storeDescription: v.optional(v.string()),
      businessName: v.optional(v.string()),
      // Google Business Profile listing for this shop. The URL is the public
      // share/listing page; the place ID lets the SEO builder rebuild a Maps
      // URL when only the identifier was saved. Both are optional so existing
      // stores keep working unchanged.
      googleBusinessUrl: v.optional(v.string()),
      googlePlaceId: v.optional(v.string()),
      whatsappNumber: v.string(), // for Order Now → WhatsApp
      selectedProducts: v.array(v.id("products")), // which products to show
      isActive: v.boolean(),
      // ─── AI-generated storefront content (storeAI.ts) ───
      aiTagline: v.optional(v.string()), // short punchy line under the store name
      aiHeroLine: v.optional(v.string()), // hero banner copy
      aiProductBlurbs: v.optional(
        v.array(
          v.object({
            productId: v.id("products"),
            blurb: v.string(), // one-to-two-line sales blurb per product
          }),
        ),
      ),
      aiGeneratedAt: v.optional(v.number()),
      aiSource: v.optional(v.union(v.literal("ai"), v.literal("template"))),
      qrCodeUrl: v.optional(v.string()),
      // THIS SHOP'S OWN PRICES (premium only). `products.price` stays the
      // shared catalogue price; a row here overrides it on THIS distributor's
      // storefront and in their own AI replies — never on anyone else's
      // shop. Empty/absent for a product = catalogue price.
      priceOverrides: v.optional(
        v.array(
          v.object({
            productId: v.id("products"),
            price: v.string(), // as the distributor typed it, e.g. "KSh 1,500"
            updatedAt: v.number(),
          }),
        ),
      ),
      totalViews: v.number(),
      totalOrders: v.number(), // clicks to WhatsApp
      // ─── REFERRAL LOOP + HOLIDAY AUTOMATION ────────────────────────────
      // The code itself is deterministic from the store row (no migration);
      // this is the reward the owner is willing to honour in WhatsApp. It
      // never changes the storefront price.
      referralReward: v.optional(v.string()),
      // Owner opt-in: generate a holiday post for the next holiday using a
      // verified immune-booster/coffee product and this discount in the copy.
      autoHolidayOffers: v.optional(v.boolean()),
      holidayDiscountPercent: v.optional(v.number()),
      // ─── BEST-TIME AI EMPLOYEE ──────────────────────────────────────────
      // The daily organic slot is learned per store, never hardcoded. These
      // fields are written by the best-time routine after it reads measured
      // post views and WhatsApp clicks. Times are Africa/Nairobi.
      growthPostingHour: v.optional(v.number()),
      growthPostingMinute: v.optional(v.number()),
      growthPostingSource: v.optional(
        v.union(
          v.literal("default"),
          v.literal("performance"),
          v.literal("paperclip"),
        ),
      ),
      growthPostingReason: v.optional(v.string()),
      growthPostingUpdatedAt: v.optional(v.number()),
      growthPostingEvaluatedAt: v.optional(v.number()),
      growthPostingShiftedAt: v.optional(v.number()),
      growthPostingAttempts: v.optional(v.number()),
      growthPostingStable: v.optional(v.boolean()),
      growthPostingSamples: v.optional(v.number()),
      growthPostingViews: v.optional(v.number()),
      growthPostingTaps: v.optional(v.number()),
      growthPostingNextReviewAt: v.optional(v.number()),
      createdAt: v.number(),
      updatedAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_slug", ["storeSlug"]),

    // Referral loop — first-party, aggregate only. A shared store link carries
    // a deterministic store code; a visit and an order tap are counted without
    // storing the buyer's identity. `visitorId` dedupes a visit per browser.
    referralEvents: defineTable({
      storeId: v.id("miniStores"),
      userId: v.id("users"),
      referralCode: v.string(),
      event: v.union(v.literal("visit"), v.literal("order_tap")),
      visitorId: v.string(),
      createdAt: v.number(),
    })
      .index("by_user_created", ["userId", "createdAt"])
      .index("by_store_created", ["storeId", "createdAt"])
      .index("by_store_visitor_event", ["storeId", "visitorId", "event"]),

    // Mini Store Product Clicks — tracks which products get ordered
    miniStoreClicks: defineTable({
      storeId: v.id("miniStores"),
      userId: v.id("users"),
      productId: v.id("products"),
      productName: v.string(),
      clickedAt: v.number(),
      referrer: v.optional(v.string()), // "qr_scan", "link", "whatsapp_status"
      // SumaGrowth campaign code from the tracked storefront URL. Optional:
      // older rows and organic visits have no campaign.
      campaignCode: v.optional(v.string()),
      // Deterministic store referral code carried by a shared store link.
      referralCode: v.optional(v.string()),
    })
      .index("by_store", ["storeId"])
      .index("by_user", ["userId"]),

    // Data Deletion Requests — tracks Facebook data deletion requests
    dataDeletionRequests: defineTable({
      facebookUserId: v.string(),
      requestedAt: v.number(),
      confirmationCode: v.string(),
      status: v.union(v.literal("pending"), v.literal("completed"), v.literal("failed")),
      processedAt: v.optional(v.number()),
      email: v.optional(v.string()),
      facebookName: v.optional(v.string()),
    })
      .index("by_code", ["confirmationCode"])
      .index("by_facebook_user", ["facebookUserId"]),

    // ─── Distributor Video Gallery ────────────────────────────────────────────
    // Stores videos uploaded by distributors (basic + premium).
    // CRITICAL ISOLATION RULE: Each video belongs to exactly one distributor.
    // Videos are ONLY posted to the owning distributor's social accounts.
    // The AI enforcement layer (videoGallery.enforceDistributorIsolation)
    // guarantees this rule is NEVER bypassed.
    videoGallery: defineTable({
      userId: v.id("users"),
      productId: v.id("products"), // REQUIRED: distributor must choose a product first
      videoStorageId: v.string(), // Convex storage ID for the video file
      title: v.string(),
      description: v.optional(v.string()),
      durationSeconds: v.number(), // Original duration; if > 60s, AI will trim to 60s on post
      wasTrimmed: v.optional(v.boolean()), // True if original was > 60s
      thumbnailStorageId: v.optional(v.string()), // Optional auto-generated thumbnail
      fileSizeBytes: v.number(),
      mimeType: v.string(), // e.g. video/mp4, video/quicktime
      // Upload metadata
      uploadedAt: v.number(),
      deviceInfo: v.optional(v.string()), // "Android Chrome", "iPhone Safari", "Desktop Firefox"
      // Status tracking
      status: v.union(
        v.literal("ready"),
        v.literal("posting"),
        v.literal("posted"),
        v.literal("failed"),
      ),
      // Posting history — which platforms this video was posted to
      postedPlatforms: v.array(v.object({
        platform: SOCIAL_PLATFORM_VALIDATOR,
        postedAt: v.number(),
        postId: v.optional(v.string()), // Platform-specific post ID
        status: v.union(v.literal("success"), v.literal("failed")),
        error: v.optional(v.string()),
      })),
    })
      .index("by_user", ["userId"])
      .index("by_user_status", ["userId", "status"])
      .index("by_user_uploaded", ["userId", "uploadedAt"]),

    // Audit log for video posting — ensures distributor isolation is enforced
    videoPostingLog: defineTable({
      videoId: v.id("videoGallery"),
      userId: v.id("users"), // The distributor who owns the video
      platform: SOCIAL_PLATFORM_VALIDATOR,
      // Legacy lane account id. Zernio-lane posting (postVideoViaZernio)
      // stores the zernioAccounts id here instead — the ownership guarantee
      // lives in the video's owner pins, not this reference.
      socialAccountId: v.optional(v.id("connectedAccounts")),
      postedAt: v.number(),
      status: v.union(v.literal("success"), v.literal("blocked"), v.literal("failed")),
      blockReason: v.optional(v.string()), // If blocked by AI isolation guard
      postId: v.optional(v.string()),
      // AI isolation verification result
      isolationCheck: v.object({
        videoOwnerMatches: v.boolean(), // video.userId === requesting user
        socialAccountOwnerMatches: v.boolean(), // socialAccount.userId === requesting user
        passed: v.boolean(), // Both must be true
      }),
    })
      .index("by_video", ["videoId"])
      .index("by_user", ["userId"])
      .index("by_user_platform", ["userId", "platform"]),

    // Platform Settings — global admin config (dev vs business mode)
    platformSettings: defineTable({
      mode: v.union(v.literal("dev"), v.literal("business")),
      // OWNER'S FREE-PREMIUM SWITCH (the Premium access tab). ON = the emails
      // the owner granted run Premium for free. OFF = nobody gets Premium for
      // free; every grant is parked (not deleted) until the switch is back ON.
      // Missing = ON, so an existing deployment keeps behaving exactly as it
      // did before this field existed.
      freePremiumAccess: v.optional(v.boolean()),
      updatedAt: v.number(),
    }),

    // ADMIN OWNER BINDING - the admin panel belongs to exactly ONE account.
    // The password alone no longer grants panel access: the first account to
    // log in with the correct password becomes the bound owner, and every
    // other account (including a distributor the owner was testing with) is
    // rejected at the server even with the password in hand.
    adminOwner: defineTable({
      userId: v.id("users"),
      boundAt: v.number(),
    }).index("by_user", ["userId"]),

    // User Profiles — additional profile info linked to the authenticated
    // user's ID. ROW-LEVEL SECURITY: all access in profiles.ts resolves the
    // caller via getAuthUserId and filters by that exact ID; no function
    // accepts a userId argument for reading or writing another user's row.
    profiles: defineTable({
      userId: v.id("users"),
      displayName: v.optional(v.string()),
      bio: v.optional(v.string()),
      phoneNumber: v.optional(v.string()),
      country: v.optional(v.string()),
      city: v.optional(v.string()),
      businessName: v.optional(v.string()),
      // Public Google Business Profile identity. Used as the storefront's
      // local-business `sameAs`/`hasMap` target; never a private dashboard URL.
      googleBusinessUrl: v.optional(v.string()),
      googlePlaceId: v.optional(v.string()),
      createdAt: v.number(),
      updatedAt: v.number(),
    }).index("by_user", ["userId"]),

    // ─── Bulk AI Sync state (single-row global status for the admin panel) ───
    // Tracks the progress of a catalog-wide Gemini research run: how many
    // products were queued, processed, enriched vs. not found, and which
    // product is currently being researched. One row per sync run.
    // ─── ADMIN-MANAGED CAPTION LIBRARY ───────────────────────────────────
    // The owner writes up to 5 captions per product. The publisher rotates
    // through them, so a product with a full library costs ZERO AI calls per
    // post — the cheapest possible cost cut, and it doubles as fresh copy so
    // the same caption is not pushed to a feed every single day.
    productCaptions: defineTable({
      productId: v.id("products"),
      // Rotation slot 0..4. Reusing a slot is allowed: deleting slot 3 frees
      // it for a new caption without renumbering the others.
      slot: v.number(),
      caption: v.string(),
      // Hashtags live in their own field so the owner can refresh tags
      // WITHOUT rewriting the caption body.
      hashtags: v.optional(v.array(v.string())),
      whatsappCta: v.optional(v.string()),
      // Rotation bookkeeping: least-recently-used first, ties broken by usage
      // count so all five variants actually get used over time.
      usageCount: v.optional(v.number()),
      lastUsedAt: v.optional(v.number()),
      createdAt: v.number(),
    })
      .index("by_product", ["productId"])
      .index("by_product_slot", ["productId", "slot"]),

    // ─── CACHED CATALOGUE CONTEXT ────────────────────────────────────────
    // The full catalogue is byte-identical on every AI call and is currently
    // sent TWICE per comment. Fingerprinted against the source rows so any
    // catalogue change — a new product, an edited description, an AI Sync
    // enrichment — invalidates it. Without the fingerprint a cached catalogue
    // would keep selling products that no longer exist.
    catalogContextCache: defineTable({
      key: v.string(), // "catalog" | "book"
      content: v.string(),
      // Hash of the SOURCE FIELDS, not the rendered string: a whitespace-only
      // reflow must not defeat the cache, but a real edit must.
      fingerprint: v.string(),
      sourceCount: v.number(),
      updatedAt: v.number(),
      // ── GOOGLE EXPLICIT CACHE POINTER (paid tier only) ──────────────────
      // A Gemini cachedContent resource is created FROM this exact string and
      // referenced by name on later calls, so the catalogue is billed as
      // cached input instead of full input. It is bound to ONE model and
      // expires server-side, so both are recorded: a name is only ever used
      // when the model matches AND the TTL has not elapsed.
      cachedContentName: v.optional(v.string()),
      cachedContentModel: v.optional(v.string()),
      cachedContentExpiresAt: v.optional(v.number()),
    }).index("by_key", ["key"]),

    // ─── CUSTOMER ESCALATIONS: the questions the bot could not answer ─────
    // When a customer asks something the book does not cover (and no verified
    // knowledge exists), the bot says "let me confirm" AND records the person
    // here. Every recorded person lands on the distributor's dashboard and in
    // the Monday report; the distributor marks the outcome, which routes the
    // person into the follow-up system or closes the loop.
    customerEscalations: defineTable({
      userId: v.id("users"), // the distributor who owns this conversation
      platform: v.union(
        v.literal("instagram"),
        v.literal("tiktok"),
        v.literal("facebook"),
        v.literal("messenger"),
        v.literal("whatsapp"),
        v.literal("store"),
        v.literal("engine"),
      ),
      // Identifiers as captured from the platform (best effort — a commenter
      // may never give a phone number; the platform handle always exists).
      customerName: v.optional(v.string()),
      customerPhone: v.optional(v.string()),
      platformHandle: v.optional(v.string()),
      // The platform's thread key (IG/TikTok commenter id) — what lets the
      // "follow up" tick re-arm the ladder on the EXISTING conversation.
      commenterId: v.optional(v.string()),
      productId: v.optional(v.id("products")),
      productName: v.string(),
      // The exact question the bot could not answer, verbatim.
      question: v.string(),
      status: v.union(
        v.literal("open"), // awaiting the distributor
        v.literal("notified"), // WhatsApp alert sent
        v.literal("bought"), // distributor marked: converted personally
        v.literal("follow_up"), // distributor marked: bot should follow up
        v.literal("closed"),
      ),
      notifiedAt: v.optional(v.number()),
      resolvedAt: v.optional(v.number()),
      // Why it escalated — for the Monday report's honesty stats.
      reason: v.optional(v.string()),
      createdAt: v.number(),
    })
      .index("by_user", ["userId"])
      .index("by_user_created", ["userId", "createdAt"])
      .index("by_status", ["status"]),

    // ─── MINI AI: PER-USER AGENT (owner's 200k-user isolation rule) ───
    // One row per distributor, provisioned lazily by miniAi.ensureAgent on
    // every pipeline entry. `plan`/`currentTier` is the plan snapshot the
    // tier guard checks — refreshed from the users table each run so an
    // upgrade applies immediately and no report ever crosses plans.
    miniAiAgents: defineTable({
      userId: v.id("users"),
      agentKey: v.string(), // human-readable identity, e.g. "mini-<userId>"
      plan: PLAN_TIER_VALIDATOR, // plan the agent currently serves
      currentTier: PLAN_TIER_VALIDATOR, // live-resolved tier (kept in sync)
      createdAt: v.number(),
      lastActiveAt: v.number(),
      version: v.number(),
    }).index("by_user", ["userId"]),

    // MINI AI AUDIT LOG — every message/action an agent performs, recorded
    // with the tier it was built for AND the tier actually resolved at send
    // time. Wrong-tier sends throw before scheduling; this log is the
    // proof trail at 200k users.
    agentActionLog: defineTable({
      userId: v.id("users"),
      kind: v.string(), // "digest" | "closing_digest" | "weekly_report" | ...
      audience: PLAN_TIER_VALIDATOR, // tier the content was BUILT for
      tierAtSend: PLAN_TIER_VALIDATOR, // tier resolved at send time
      createdAt: v.number(),
    }).index("by_user", ["userId"]).index("by_user_created", ["userId", "createdAt"]),

    // ─── EDGE SHIELD: per-IP WAF + rate-limit + bot protection state ──
    // Blocked IPs: who, why, until, and how many times re-offended.
    edgeShieldBlocks: defineTable({
      ip: v.string(),
      kind: v.union(
        v.literal("rate-limit"),
        v.literal("waf"),
        v.literal("bot"),
        v.literal("manual"),
        v.literal("auth-lock"),
      ),
      reason: v.string(),
      blockedAt: v.number(),
      expiresAt: v.number(),
      strikes: v.number(),
    }).index("by_ip", ["ip"]),

    // Sliding-window request counters per (IP, rule).
    edgeShieldCounters: defineTable({
      ip: v.string(),
      rule: v.string(),
      hits: v.array(v.number()),
    }).index("by_ip_rule", ["ip", "rule"]),

    // Admin feed of shield actions (blocked / challenged requests).
    edgeShieldEvents: defineTable({
      ip: v.string(),
      action: v.union(
        v.literal("blocked"),
        v.literal("challenged"),
        v.literal("allowed"),
        v.literal("auth-lock"),
      ),
      reason: v.string(),
      detail: v.optional(v.string()),
      at: v.number(),
    }).index("by_at", ["at"]),

    // Auth-throttle buckets for WS-invoked sign-in flows (no IP available):
    // per-account verify counters and failure strikes with temporary locks.
    edgeShieldAuthBuckets: defineTable({
      bucket: v.string(),
      hits: v.array(v.number()),
      lockedUntil: v.optional(v.number()),
    }).index("by_bucket", ["bucket"]),

    // ─── AI COST GUARD (video #2: runaway AI spend) ───
    // Per-day spend counters. key = "global:<yyyy-mm-dd>" or
    // "user:<userId>:<yyyy-mm-dd>". costUsdMilli avoids float drift.
    aiCostDays: defineTable({
      key: v.string(),
      // UTC YYYY-MM-DD, denormalised for the weekly operator digest — the
      // key embeds it but an index cannot read a substring.
      day: v.optional(v.string()),
      calls: v.number(),
      costUsdMicro: v.number(),
    })
      .index("by_key", ["key"])
      .index("by_day", ["day"]),

    // Singleton emergency/config row: kill switch + per-user limit override.
    aiCostConfig: defineTable({
      singleton: v.string(),
      aiKilled: v.boolean(),
      killReason: v.optional(v.string()),
      userLimitOverrideUsdMilli: v.optional(v.number()),
      updatedAt: v.number(),
      updatedBy: v.string(),
    }).index("by_singleton", ["singleton"]),

    // AI response cache — repeated expensive generations answered free.
    aiCache: defineTable({
      cacheKey: v.string(),
      value: v.string(),
      createdAt: v.number(),
    }).index("by_key", ["cacheKey"]).index("by_created", ["createdAt"]),
    // ─── POSTER BRIDGE: poster-site pipeline (App 2 — we RECEIVE) ────────
    // Every REAL ad the AI factory pushes to /api/ugc/ingest lands here.
    // Assets are downloaded once into blob storage (objectStorageId); the
    // remote imageUrl is kept as fallback. Metrics are OUR numbers (the
    // values we report to the factory's statusCallbackUrl — cumulative).
    ads: defineTable({
      adId: v.string(),
      idempotencyKey: v.string(),
      productKey: v.string(),
      productTitle: v.string(),
      imageUrl: v.string(),
      mediaType: v.union(v.literal('photo'), v.literal('video')),
      caption: v.string(),
      hashtags: v.array(v.string()),
      postedAt: v.number(),
      expiresAt: v.optional(v.number()),
      statusCallbackUrl: v.string(),
      status: v.union(v.literal('received'), v.literal('live'), v.literal('removed')),
      liveUrl: v.optional(v.string()),
      liveAt: v.optional(v.number()),
      removedAt: v.optional(v.number()),
      objectStorageId: v.optional(v.id('_storage')),
      contentType: v.optional(v.string()),
      fetchStatus: v.union(v.literal('pending'), v.literal('done'), v.literal('failed')),
      fetchAttempts: v.optional(v.number()),
      fetchError: v.optional(v.string()),
      fetchedAt: v.optional(v.number()),
      nextFetchAt: v.optional(v.number()),
      metrics: v.object({
        views: v.number(),
        likes: v.number(),
        comments: v.number(),
        shares: v.number(),
        clicks: v.number(),
      }),
      metricsUpdatedAt: v.optional(v.number()),
      reportPending: v.optional(v.boolean()),
      reportAttempts: v.optional(v.number()),
      nextReportAt: v.optional(v.number()),
      lastReportAt: v.optional(v.number()),
      receivedAt: v.number(),
    })
      .index('by_idempotency', ['idempotencyKey'])
      .index('by_adId', ['adId'])
      .index('by_received', ['receivedAt'])
      .index('by_fetch', ['fetchStatus'])
      .index('by_report_pending', ['reportPending']),

    // EPHEMERAL connection tests (the factory's handshake). View-and-drop:
    // acked like any ingest, fetched once, shown on the Admin card, then
    // deleted at expiresAt — never an ads row, never reported, never counted.
    connectionTests: defineTable({
      adId: v.string(),
      idempotencyKey: v.string(),
      productKey: v.string(),
      productTitle: v.string(),
      imageUrl: v.string(),
      mediaType: v.union(v.literal('photo'), v.literal('video')),
      caption: v.string(),
      hashtags: v.array(v.string()),
      postedAt: v.number(),
      expiresAt: v.optional(v.number()),
      objectStorageId: v.optional(v.id('_storage')),
      contentType: v.optional(v.string()),
      fetchStatus: v.union(v.literal('pending'), v.literal('done'), v.literal('failed')),
      fetchAttempts: v.optional(v.number()),
      fetchError: v.optional(v.string()),
      fetchedAt: v.optional(v.number()),
      nextFetchAt: v.optional(v.number()),
      receivedAt: v.number(),
    })
      .index('by_idempotency', ['idempotencyKey'])
      .index('by_adId', ['adId'])
      .index('by_received', ['receivedAt'])
      .index('by_fetch', ['fetchStatus']),
  },

  {
    schemaValidation: false,
  },
);

export default schema;
