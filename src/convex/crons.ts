import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

/**
 * SILENCE AUDIT weekly review (P1-8) — Monday 04:00 UTC (07:00 Nairobi),
 * an hour before the Monday reports. Samples the week's silenced comments
 * for the owner and fires the cheap second opinion on the borderline ones:
 * the false silence that costs a sale is exactly the one nobody would have
 * noticed otherwise.
 */
crons.cron(
  "silence-audit-weekly-review",
  "0 4 * * 1",
  internal.silenceAudit.cronWeeklyReview,
  {},
);

/**
 * WEEKLY OPERATOR DIGEST (P3) — Monday 06:00 UTC (09:00 Nairobi), between
 * the WhatsApp report and the escalation report: replied/silenced, queue
 * errors + p50 latency, follow-ups fired/cancelled/converted, Graph errors
 * and per-distributor AI spend, written to the admin feed as one info row.
 */
crons.cron(
  "weekly-operator-digest",
  "0 6 * * 1",
  internal.operatorDigest.cronWeeklyDigest,
  {},
);

/**
 * SLANG HARVEST (P2-1) — Monday 03:30 UTC, before the silence review reads
 * the same week's comments. Diffs the week's captured comments against the
 * slangKenya corpus and queues whatever is genuinely new; strong candidates
 * (>= AUTO_APPROVE_COUNT) are auto-approved and feed the relevance gate.
 */
crons.cron(
  "slang-harvest-weekly",
  "30 3 * * 1",
  internal.slangHarvest.cronWeeklyHarvest,
  {},
);

/**
 * Weekly hashtag snapshot — runs every Monday at 1:00 AM UTC.
 * Creates performance snapshots for all distributors to track trends.
 */
crons.cron(
  "weekly-hashtag-snapshot",
  "0 1 * * 1",
  internal.hashtagAnalytics.cronCreateAllWeeklySnapshots,
);

/**
 * SUMAGROWTH ORGANIC LANE — daily at 03:40 UTC (06:40 Nairobi).
 *
 * An approved campaign is a standing $0 distribution agreement: every day this
 * sweep makes sure the next seven days of campaign content exist. It is
 * idempotent (campaign + Nairobi date key) and only touches Facebook/Instagram
 * accounts the distributor connected. No ad spend is created here.
 */
crons.cron(
  "sumagrowth-campaign-topup",
  "40 3 * * *",
  internal.sumaGrowth.cronScheduleCampaignPosts,
  {},
);

/**
 * PAUSED CAMPAIGN CLEANUP — daily at 03:45 UTC, between the top-up and the
 * best-time review. A paused or superseded campaign must lose its queued posts;
 * otherwise it can publish after the seller already turned it off.
 */
crons.cron(
  "sumagrowth-paused-cleanup",
  "45 3 * * *",
  internal.sumaGrowth.cronCleanupPausedCampaignPosts,
  {},
);

/**
 * BEST-TIME EMPLOYEE — daily at 04:10 UTC (07:10 Nairobi), after the campaign
 * top-up. It reads every armed campaign store's measured post performance,
 * moves the daily slot only when the data says so, and reschedules the future
 * campaign posts to the new time. No spend and no customer message.
 */
crons.cron(
  "sumagrowth-best-time-employee",
  "10 4 * * *",
  internal.sumaGrowth.cronTunePostingTimes,
  {},
);

/**
 * HOLIDAY OFFER LANE — daily at 03:50 UTC (06:50 Nairobi). Only stores whose
 * owner opted in and set a discount get a post. The product is verified as an
 * immune booster or one of the three coffees before anything is scheduled.
 */
crons.cron(
  "sumagrowth-holiday-offers",
  "50 3 * * *",
  internal.sumaGrowth.cronHolidayPosts,
  {},
);

/**
 * Daily post publisher — publishes due scheduled posts (Facebook feed/reels,
 * Instagram, TikTok, stories) through the real platform APIs. The live plan
 * gate inside re-checks every user's tier before each publish.
 * Runs every 15 minutes so posts go out close to their scheduled Nairobi
 * time instead of waiting for one 9 AM sweep.
 */
crons.cron(
  "daily-post-publisher",
  "*/15 * * * *",
  internal.facebookActions.publishDuePosts,
  {},
);

/**
 * LEARNED ANSWERS sweep (owner's master rule — the loop NEVER stops): every
 * 15 minutes, research pending flagged questions against the Main Book and
 * store permanent English answers. Questions also kick this sweep directly
 * when flagged, so an answer is usually ready within seconds of the FIRST
 * unseen ask; the cron guarantees nothing left behind — retries with
 * cooldown stagger, sweeps after failures, and recovery even if a scheduled
 * kick was lost (e.g. a deploy boundary).
 */
crons.cron(
  "learned-answers-research",
  "*/15 * * * *",
  internal.learnedAnswers.cronSweepResearch,
  {},
);

/**
 * MEGAPAY STK STATUS POLL — the never-miss fallback for payment webhooks.
 * Every 2 minutes, pending STK pushes older than the push window are checked
 * against MegaPay's transaction-status API; a completed push activates the
 * plan even if MegaPay's webhook never arrived. Rows idle 2+ hours expire.
 */
crons.cron(
  "megapay-stk-status-poll",
  "*/2 * * * *",
  internal.subscriptions.stkStatusPoll,
  {},
);

/**
 * THE LATE-PAYMENT NET — hourly, bounded.
 *
 * A prompt can complete AFTER the 2-hour sweep closed its row (provider
 * outage, dropped webhook, network). Those rows are re-asked at most every
 * 6 hours for 7 days; a provider-confirmed completion with a real receipt
 * activates the plan through the same single grant function, so a paying
 * newcomer on Basic OR Premium never ends up on Free with money gone.
 */
crons.cron(
  "megapay-stk-late-payment-recovery",
  "17 * * * *",
  internal.subscriptions.recheckExpiredStkPayments,
  {},
);

/**
 * RECEIPT AUDIT — weekly, cheap (it only looks at completed rows whose stored
 * receipt is a placeholder, which should be none going forward). It settles
 * the historical "N/A" activations against MegaPay: a real receipt is written
 * back onto the row, an explicit cancellation downgrades with evidence, and
 * anything inconclusive is flagged to the owner WITHOUT touching the plan.
 */
/**
 * ZERNIO ACCOUNT RESYNC — daily, bounded.
 *
 * A distributor who replaces their TikTok (or IG) inside Zernio's own
 * dashboard leaves our snapshot pointing at the dead account, and every post
 * for that platform fails while they insist nothing is wrong. This reconciles
 * our rows with the live account list once a day: new accounts are added, the
 * replaced ones deactivated, so the publisher sends to the account they are
 * actually using.
 */
crons.cron(
  "zernio-account-resync",
  "47 3 * * *",
  internal.zernioConnect.resyncAllConnectedAccounts,
  {},
);

crons.cron(
  "megapay-placeholder-receipt-audit",
  "23 3 * * 0",
  internal.subscriptions.auditPlaceholderReceipts,
  {},
);

/**
 * Process pending auto-reply webhook events — runs every minute.
 * Picks up comment events from Facebook, TikTok, Instagram and posts AI-generated replies.
 * Only processes posts created by SumaSales OR the user's direct posts.
 * Only active for Basic and Premium plan users.
 */
crons.cron(
  "process-pending-replies",
  "* * * * *",  // Every minute
  internal.facebookActions.processPendingReplies,
);

/**
 * Weekly post scheduler — runs every Sunday at 11:00 PM UTC.
 * The PLAN MATRIX scheduler (postPlanner): free = 1 FB photo/day,
 * basic = 3 VIDEO REELS a day (each at 9AM, 1PM and 7PM, posted to BOTH
 * Facebook and Instagram), premium = photos + videos across all three
 * platforms with TikTok feed videos-only and one story/day on FB, IG and
 * TikTok.
 */
crons.cron(
  "weekly-post-scheduler",
  "0 23 * * 0",
  internal.postPlanner.cronScheduleWeeklyPosts,
);

/**
 * DAILY post top-up — 21:00 Nairobi (18:00 UTC) every day.
 *
 * WHY THIS EXISTS ON TOP OF THE WEEKLY RUN: the Sunday planner fills 7 days
 * ahead, but a distributor who joins on a Wednesday would otherwise have
 * NOTHING scheduled until Sunday night — days of a paid trial with no posts.
 * This re-runs the SAME idempotent planner daily, so tomorrow morning is
 * always covered for everyone: slots that already exist are skipped by key,
 * only the missing ones (new joiners, new products, new connections, plan
 * upgrades) are written. It is a BACKSTOP, not the first-post path — the
 * instant triggers (product selection, account connect, trial grant,
 * payment) already queue a joiner's first post for TODAY's next scheduled
 * slot; this sweep catches anything those missed and rolls the 7-day window
 * forward every night.
 */
crons.cron(
  "daily-post-topup",
  "0 18 * * *",
  internal.postPlanner.cronScheduleWeeklyPosts,
  {},
);

/**
 * WELCOME-RULE backstop — daily at 04:00 UTC (07:00 Nairobi).
 *
 * The welcome posts fire IMMEDIATELY from the instant triggers (product
 * selection, any account connection, payment activation). This sweep is the
 * guarantee the owner asked for: any newcomer the triggers missed — a crash
 * between picking products and connecting, a payment that unlocked TikTok
 * without a clean trigger, or anyone who connected before the rule shipped —
 * still gets their outstanding welcome post, idempotently, once per platform
 * forever (the ledger makes that safe). A distributor with nothing
 * outstanding costs two indexed reads.
 */
crons.cron(
  "daily-welcome-rule-sweep",
  "0 4 * * *",
  internal.welcomePosts.cronWeeklyWelcomeSweep,
);

/**
 * Post metrics sync — daily at 01:30 UTC (04:30 Nairobi). Pulls measured
 * views and engagement for the last 8 days of Facebook/Instagram posts from
 * Meta and writes them onto the posts table. This is the writer the reports
 * and the rotation engagement sync read; posts whose token has no insights
 * permission keep views unmeasured rather than getting a fake 0.
 */
crons.cron(
  "daily-post-metrics-sync",
  "30 1 * * *",
  internal.postMetrics.cronSyncPostMetrics,
  {},
);

/**
 * ZERNIO ANALYTICS — every 3 hours at :45.
 *
 * This is the REAL analytics writer for the live lane: every distributor
 * publishes through Zernio, and Zernio measures the posts (impressions, reach,
 * likes, comments, shares, saves, clicks, views). The Meta sync above can only
 * cover accounts with a native page token — which nobody has — so without this
 * every published post stayed unmeasured.
 *
 * :45 lands 25 minutes before the next digest (:10), so each 3-hour report —
 * and above all the 06:10 good morning and the 21:10 goodnight — carries
 * numbers measured minutes earlier. Self-chaining over users; a missing
 * measurement is never written as a zero.
 */
crons.cron(
  "zernio-analytics-sync",
  "45 */3 * * *",
  internal.zernioAnalytics.cronSyncZernioAnalytics,
  {},
);

/**
 * Rotation engagement sync — runs Sunday 10:00 PM UTC, one hour BEFORE the
 * weekly post scheduler. Mirrors real post performance (views, WhatsApp
 * clicks, engagement) from the posts table into distributorProducts so the
 * planner's engagement-based prioritization is driven by what ACTUALLY
 * performed, then recomputes lastPostedAt staleness exactly. Idempotent,
 * self-healing, paginated to 300k-user scale.
 *
 * Relies on the daily metrics sync above for the post-level numbers.
 */
crons.cron(
  "rotation-engagement-sync",
  "0 22 * * 0",
  internal.distributorProducts.cronSyncEngagement,
);

/**
 * Weekly recommendation engine — runs every Monday at 2:00 AM UTC.
 * Analyzes all distributor data and generates AI recommendations.
 */
crons.cron(
  "weekly-recommendation-engine",
  "0 2 * * 1",
  internal.smartRecommendations.cronGenerateAllRecommendations,
);

/**
 * Weekly WhatsApp report — Monday 08:00 Nairobi (05:00 UTC; Nairobi = UTC+3).
 * A LEADLESS summary of everything the distributor's AI did during the week,
 * rendered around the platforms the distributor actually connected (a
 * Facebook+TikTok distributor never reads Instagram wording). Evidence-
 * format numbers the distributor can show another distributor. Basic
 * reports close with a premium upgrade teaser (what A–E they're missing).
 */
crons.cron(
  "weekly-whatsapp-report",
  "0 5 * * 1",
  internal.smartRecommendations.cronGenerateWeeklyReports,
);

/**
 * Daily hashtag auto-optimization — runs every day at 4:00 AM UTC.
 * Automatically replaces underperforming hashtags and analyzes performance.
 */
crons.cron(
  "daily-hashtag-optimization",
  "0 4 * * *",
  internal.hashtagAnalytics.cronAutoOptimizeHashtags,
);

/**
 * Daily performance analysis — runs every day at 5:00 AM UTC.
 * Summarizes current hashtag state for monitoring.
 */
crons.cron(
  "daily-performance-analysis",
  "0 5 * * *",
  internal.hashtagAnalytics.cronDailyAnalysis,
);

/**
 * Daily lead auto-conversion — runs every day at 6:00 AM UTC.
 * Auto-converts WhatsApp-redirected ready leads and upgrades engaged leads.
 */
crons.cron(
  "daily-lead-conversion",
  "40 6 * * *",
  internal.leads.cronAutoConvertLeads,
);

/**
 * Daily lead scoring — runs every day at 6:30 AM UTC.
 * Scores all leads by conversion probability for ranking.
 */
crons.cron(
  "daily-lead-scoring",
  "30 6 * * *",
  internal.leads.cronScoreLeads,
);

/**
 * Multi-touch nurturing — runs every day at 7:00 AM UTC.
 * Sends educational follow-ups to cold leads on schedule.
 */
crons.cron(
  "daily-nurturing-followup",
  "0 7 * * *",
  internal.nurturing.cronProcessNurturing,
);

/**
 * Lifecycle manager — runs every day at 8:00 AM UTC.
 * Evaluates stage transitions and sends stage-appropriate messages.
 */
crons.cron(
  "daily-lifecycle-manager",
  "0 8 * * *",
  internal.lifecycle.cronProcessLifecycle,
);

/**
 * Geo-targeting engagement update — runs every day at 8:30 AM UTC.
 * Updates geo-profile engagement stats from recent posts.
 */
crons.cron(
  "daily-geo-engagement",
  "30 8 * * *",
  internal.geoTargeting.cronUpdateGeoEngagement,
);

/**
 * Price sync from bfsuma.com — runs every day at 6:00 AM UTC.
 * Checks shop.bfsuma.com for current prices and updates if changed.
 */
crons.cron(
  "daily-price-sync",
  "5 6 * * *",
  internal.priceSync.cronSyncPrices,
);

/**
 * Dosage compliance reminders — runs every day at 7:30 AM UTC.
 * Checks for customers who need month progression or re-engagement reminders.
 */
crons.cron(
  "daily-dosage-reminders",
  "30 7 * * *",
  internal.dosageCompliance.cronSendDosageReminders,
);

/**
 * Regional trend tracker — runs daily at 8:45 AM UTC.
 * Detects trending health topics per region and updates content strategy.
 */
crons.cron(
  "daily-regional-trends",
  "45 8 * * *",
  internal.trendTracker.cronUpdateAllRegionalTrends,
);

/**
 * Trending-hashtag auto-fetch — runs every 6 hours.
 * The built-in fetcher pulls a real public trends feed (Google Trends daily
 * RSS for our markets) into trendingHashtags, so the feed fills itself with
 * no external scraper repo required. A real scraper can still push
 * platform-native tags to /api/trends/ingest on top of this.
 */
crons.cron(
  "trending-hashtag-fetch",
  "0 */6 * * *",
  internal.trendFetch.fetchGoogleTrends,
);

// THE NICHE BACKBONE (option A) + the purge that keeps the feed sellable.
// Runs alongside the Google Trends lane: the backbone guarantees the feed is
// populated from the catalogue on every sweep, and the purge drops any
// sport/world-event row that slipped in before the niche gate existed.
crons.cron(
  "trending-niche-backbone",
  "30 */6 * * *",
  internal.nicheTrends.refreshNicheBackbone,
);

crons.cron(
  "trending-purge-offniche",
  "45 */6 * * *",
  internal.nicheTrends.purgeOffNicheTrends,
);

/**
 * Trending-hashtag hygiene — runs daily at 8:55 AM UTC.
 * Drops rows older than 7 days and trims each (platform, country) bucket to
 * its hottest tags so trend reads stay fast and current.
 */
crons.cron(
  "trending-hashtag-prune",
  "55 8 * * *",
  internal.trendIngest.pruneStaleTrends,
);

/**
 * Regional sentiment analyzer — runs daily at 8:50 AM UTC.
 * Detects public sentiment around health topics per region.
 */
crons.cron(
  "daily-sentiment-analysis",
  "50 8 * * *",
  internal.sentimentAnalyzer.cronAnalyzeAllSentiment,
);

/**
 * Trial end checker — runs daily at 9:00 AM UTC.
 * Checks for users whose 7-day trial ended and generates weekly report.
 * Sends WhatsApp message with AI report and prompts for plan selection.
 */
crons.cron(
  "daily-trial-end-check",
  "0 9 * * *",
  // Starts the page walk; each page schedules the next one itself.
  internal.subscriptions.cronCheckTrialEnds,
  {},
);

/**
 * Subscription expiry checker — runs daily at 10:00 AM UTC.
 * Downgrades users whose subscription has expired to free tier.
 */
crons.cron(
  "daily-subscription-expiry",
  "0 10 * * *",
  internal.subscriptions.cronCheckSubscriptionExpiry,
  {}, // starts the page walk; each page schedules the next one itself
);

/**
 * Lead batch notifications — every 3 hours at :10.
 * ONE merged summary per distributor per window (open leads + AI progress),
 * only 06:00–21:00 Nairobi. The 06:00 Nairobi run collects the whole night.
 * The 21:00 Nairobi run (18:00 UTC) is the day's CLOSING digest — it ends
 * with the goodnight + the italic brand motto. Paid plans only; basic is
 * gated to 06:00 / 12:00 / closing by plan inside the cron.
 *
 * ONE MESSAGE PER NUMBER PER WINDOW: every digest carries the window's
 * idempotency key, and the bridge refuses a key it has already delivered. A
 * lost HTTP answer that makes the retry ladder fire can no longer produce two
 * or three copies of the same good morning.
 */
crons.cron(
  "lead-batch-notifications",
  "10 */3 * * *",
  internal.leads.cronSendLeadBatches,
);

/**
 * IG interest reports — merged into the single 3-hour digest (leads.ts).
 * Kept as a registered no-op so old deployments stay valid.
 */
crons.cron(
  "ig-interest-reports",
  "40 */3 * * *",
  internal.igEngagement.cronSendInterestReports,
);

/**
 * AI follow-up processor — runs every 15 minutes.
 * Fires due day+1/+3/+7 follow-up DMs for commenters who went quiet,
 * generated from each thread's AI-measured stage. Auto-cancels on conversion.
 */
crons.cron(
  "follow-up-processor",
  "*/15 * * * *",
  internal.followUps.cronProcessFollowUps,
);

/**
 * Facebook DM follow-up processor — runs every 15 minutes (offset from IG).
 * Fires due day+1/+3/+7 Messenger follow-ups for Case C commenters only
 * (went quiet mid-conversation). Buyers + not-interested never get chased.
 */
crons.cron(
  "fb-follow-up-processor",
  "7,22,37,52 * * * *",
  internal.fbFollowUps.cronProcessFollowUps,
);

/**
 * Subscription Guardian — runs every hour.
 * Checks for expired trials/subscriptions, degrades users to free,
 * sends polite WhatsApp notices, and sends 3-day expiry warnings.
 */
crons.cron(
  "hourly-subscription-guardian",
  "0 * * * *",
  // No args: the cron starts the page walk at the beginning; each page
  // schedules the next one itself.
  internal.subscriptionGuardian.cronEnforceSubscriptions,
  {},
);

/**
 * Customer follow-up processor — runs every day at 7:15 AM UTC.
 * Processes scheduled follow-up messages for post-purchase, birthday, and reorder sequences.
 */
crons.cron(
  "daily-follow-up-processor",
  "5 7 * * *",
  internal.customerFollowUp.processScheduledFollowUps,
);

/**
 * Testimonial follow-up generator — runs every day at 7:20 AM UTC.
 * Generates personalized testimonial request messages for customers who purchased 7+ days ago.
 */
crons.cron(
  "daily-testimonial-followup",
  "50 7 * * *",
  internal.testimonials.cronGenerateFollowUpMessages,
);

/**
 * Seasonal content generator — runs every day at 6:15 AM UTC.
 * Generates content for upcoming seasonal events and holidays.
 */
crons.cron(
  "daily-seasonal-content",
  "15 6 * * *",
  internal.seasonalCalendar.cronGenerateSeasonalContent,
);

/**
 * Messenger chatbot lead qualification — runs every 2 hours.
 * Qualifies leads from Messenger conversations and creates lead records.
 */
crons.cron(
  "messenger-lead-qualification",
  "0 */2 * * *",
  internal.messengerBot.cronQualifyLeads,
);

/**
 * Competitor intelligence reports — runs every Sunday at 3:00 AM UTC.
 * AI analyzes competitor landscape for Kenya, Uganda, Tanzania.
 */
crons.cron(
  "weekly-competitor-reports",
  "0 3 * * 0",
  internal.competitorIntel.cronGenerateCompetitorReports,
);

/**
 * Stock check-in processor — runs every 4 hours.
 * Sends WhatsApp messages to distributors for pending stock checks.
 */
crons.cron(
  "stock-check-in-processor",
  "0 */4 * * *",
  internal.stockCheckIn.cronProcessStockCheckIns,
);

/**
 * BF Suma Stock Sync — runs daily at 6:00 AM UTC.
 * Scrapes shop.bfsuma.com to check product availability.
 */
crons.cron(
  "daily-bfsuma-stock-sync",
  "20 6 * * *",
  internal.stockSync.syncBFSumaStock,
);

// ─── LIKE-TO-CUSTOMER ENGINE (premium-only benefit) ───
// Facebook is the only platform exposing post likers; the poller walks
// premium distributors' recent posts with a paginate cursor every 20 min.
crons.cron(
  "like-lead-poller",
  "*/20 * * * *",
  internal.likeLeads.cronPollLikes,
);

// Intro DMs: two per sweep (human cadence, never a burst), stale queue sweep.
crons.cron(
  "like-lead-dm-sweep",
  "*/5 * * * *",
  internal.likeLeads.cronDmLikers,
);

// THE ONE FOLLOW-UP (owner's rule): a liker who got the intro and stayed
// silent for a full day gets exactly ONE day-2 nudge — then nothing more
// from the cadence. Ledger-enforced (once per product ever); quiet hours
// respected. Two per sweep keeps the human pace.
crons.cron(
  "like-lead-followup",
  "*/30 * * * *",
  internal.likeLeads.cronFollowupLikers,
);

// Flagged like-leads (AI said "let me confirm") re-page the distributor's
// WhatsApp until the message lands — quiet-hours aware (never at night).
crons.cron(
  "like-lead-escalation",
  "*/20 * * * *",
  internal.likeLeads.cronEscalateFlagged,
);

// ─── POSTER BRIDGE housekeeping (every 5 min) ───
// App 2 duties: delete expired connection tests (and their fetched blobs —
// view-and-drop by design) and push queued status reports + cumulative
// metrics to each ad's statusCallbackUrl. Nothing is ever dropped silently:
// failed reports back off and retry.
crons.cron(
  "poster-bridge-housekeeping",
  "*/5 * * * *",
  internal.posterBridge.cronHousekeeping,
);

// ─── EDGE SHIELD housekeeping (hourly) ───
// Deletes expired IP blocks (after a 24h strikes-memory grace), prunes dead
// rate counters, drops stale auth-throttle buckets, and trims the event feed.
crons.cron(
  "edge-shield-cleanup",
  "25 * * * *",
  internal.edgeShield.cronCleanup,
);

// ─── SESSION POLICY housekeeping (hourly) ───
// Purges expired authSessions rows and their refresh tokens so the
// concurrent-cap scans stay cheap and nothing lingers past its ceiling.
crons.cron(
  "session-cleanup",
  "45 * * * *",
  internal.sessionManager.cronCleanupSessions,
);

// ─── AI COST GUARD housekeeping (hourly) ───
// Purges yesterday's spend counters and stale cache entries so the guard's
// scans stay cheap and the dashboard shows clean daily numbers.
crons.cron(
  "ai-cost-cleanup",
  "20 * * * *",
  internal.aiBudget.cronCleanupAiCost,
);

// ─── ANONYMOUS GUEST SWEEP (daily at 3:10 AM UTC) ───
// "Continue as Guest" creates a temporary anonymous account. A guest who
// never signs up can never start a trial, so once abandoned it is dead
// weight: an empty store, picked products and scheduled posts that will
// never publish. This removes guests older than 24 hours, with the same
// payment/paid-plan/admin/grant guards as the owner's manual purge.
crons.cron(
  "anonymous-guest-cleanup",
  "10 3 * * *",
  internal.purgeTestData.cronPurgeAbandonedGuests,
  { olderThanHours: 24 },
);

// ─── DATA DELETION SWEEP (daily at 2:30 AM UTC) ───
// Processes every pending Facebook/email deletion request so verified
// requests actually complete instead of sitting forever until an admin
// manually runs the cascade. Retries are safe: the cascade is idempotent.
crons.cron(
  "daily-data-deletion-sweep",
  "30 2 * * *",
  internal.dataDeletion.cronProcessPendingDeletions,
);

// ─── SYSTEM HEALTH WATCHDOG (every 15 min) ───
// "Your app crashed at 2 AM. You found out from a customer. That is not
// monitoring." The watchdog stamps itself, checks every watched component's
// heartbeat against its expected cadence, probes the WhatsApp bridge, and
// raises DEDUPLICATED admin alerts (+ WhatsApp page for deep outages on the
// two customer-hurting components). See systemHealth.ts + healthPolicy.ts.
crons.cron(
  "system-health-watchdog",
  "*/15 * * * *",
  internal.systemHealth.cronWatchdog,
);

// OWNER'S MONDAY REPORT — FALLBACK ONLY: every Monday 08:00 UTC (11:00
// Nairobi) the week's customer escalations are normally carried INSIDE the
// 08:00-Nairobi weekly report (05:00 UTC), because the owner's rule is ONE
// Monday message per distributor. This cron therefore skips anyone whose
// weekly report for this week already exists and only reaches the distributors
// that report missed. Both paths share the same `monday` idempotency slot, so
// the bridge refuses a second Monday WhatsApp for the same number.
crons.cron(
  "escalations-monday-report",
  "0 8 * * 1",
  internal.escalations.cronMondayReport,
);

// DATA-RETENTION SWEEP (P2-4, Kenya DPA 2019): every night, contact PII that
// passed its schedule in consentPolicy.ts is redacted (or the row deleted).
// Sits apart from the account-deletion sweep above: that one removes a whole
// distributor on request, this one ages out individual customers' numbers and
// message text on the schedule an auditor asks to see.
crons.cron(
  "data-retention-sweep",
  "45 2 * * *",
  internal.retentionSweep.cronDailySweep,
  {},
);

export default crons;

