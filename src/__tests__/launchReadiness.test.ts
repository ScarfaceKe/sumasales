/**
 * LAUNCH READINESS — the go-live audit for the owner's paid-plan rule:
 * "YOU ONLY GET WHAT YOU PAID FOR."
 *
 * Every premium benefit is gated at the backend (UI hiding is never enough),
 * every background automation is actually wired (no silent no-op crons), the
 * trial lifecycle is compulsory + converting, and the WhatsApp bridge is the
 * single delivery path. These are source-level pins (the established pattern
 * in this repo for provider/infra wiring) + pure-function pins.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveTier } from "../convex/miniAi";
import { shouldAutoStartTrial, TRIAL_AUTO_START_CUTOVER_MS } from "../lib/trialAutoStart";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");
const videoGallery = read("../convex/videoGallery.ts");
const miniStore = read("../convex/miniStore.ts");
const stockCheckIn = read("../convex/stockCheckIn.ts");
const stockSync = read("../convex/stockSync.ts");
const crons = read("../convex/crons.ts");
const facebookActions = read("../convex/facebookActions.ts");
const fbFollowUps = read("../convex/fbFollowUps.ts");
const likeLeads = read("../convex/likeLeads.ts");
const smartRecommendations = read("../convex/smartRecommendations.ts");
const subscriptions = read("../convex/subscriptions.ts");
const miniAi = read("../convex/miniAi.ts");
const waRouter = read("../convex/waRouter.ts");
const videoGalleryTab = read("../components/dashboard/VideoGalleryTab.tsx");

describe("premium gate — video uploads AND posting", () => {
  it("saveVideo (upload) resolves the live tier and refuses non-premium", () => {
    const block = videoGallery.slice(videoGallery.indexOf("export const saveVideo"));
    expect(block).toContain('resolveTier(user) !== "premium"');
    expect(block).toContain("Video uploads are a Premium feature");
  });

  it("postVideoToSocial (Post Now) has the SAME premium gate — downgrades stop working", () => {
    const block = videoGallery.slice(videoGallery.indexOf("export const postVideoToSocial"));
    expect(block).toContain('resolveTier(postingUser) !== "premium"');
    expect(block).toContain("Posting your videos is a Premium feature");
  });

  it("the gallery UI actually WIRES Post Now (no more dead button)", () => {
    expect(videoGalleryTab).toContain("api.videoGallery.postVideoToSocial");
    expect(videoGalleryTab).toContain("handlePostNow");
    // The button must open an account picker fed by real connected accounts.
    expect(videoGalleryTab).toContain("api.socialConnections.getConnectedAccounts");
    // The handler schedules through the backend mutation (owner-pinned post).
    const handler = videoGalleryTab.slice(videoGalleryTab.indexOf("const handlePostNow"));
    expect(handler).toContain("postVideoToSocial({");
    expect(handler).toContain("socialAccountId: postTargetId");
  });

  it("the publish sweep re-verifies video ownership at send time (Rule 1)", () => {
    expect(facebookActions).toContain("post.videoGalleryId");
    expect(facebookActions).toContain("getVideoForPost");
  });
});

describe("premium gate — the online store", () => {
  it("store CONTENT edits (create/update) are premium-only", () => {
    expect(miniStore).toContain("requireStoreTier(ctx, userId)");
    expect(miniStore).toContain('resolveTier(user) !== "premium"');
    // Both write paths call the guard.
    const create = miniStore.slice(miniStore.indexOf("export const createMiniStore"));
    const update = miniStore.slice(miniStore.indexOf("export const updateMiniStore"));
    expect(create).toContain("requireStoreTier");
    expect(update).toContain("requireStoreTier");
  });

  it("the PUBLIC storefront lock lives in getStoreAccess (single source of truth)", () => {
    const storeAI = read("../convex/storeAI.ts");
    expect(storeAI).toContain("unlocked = isSubscriptionActive && plan === \"premium\"");
    expect(storeAI).toContain("innerCircle");
    // Campaigns only arm when unlocked — locked accounts broadcast nothing.
    expect(storeAI).toContain("access.unlocked");
  });

  it("caption store links are scrubbed at publish for non-premium (defense in depth)", () => {
    expect(facebookActions).toContain('tier !== "premium" && post.caption');
    expect(facebookActions).toContain("scrubStoreLinks");
  });
});

describe("premium gate — likes turned into customers (one-by-one DMs)", () => {
  it("the like poller only walks PREMIUM distributors' posts", () => {
    expect(likeLeads).toContain('tier !== "premium"');
    expect(likeLeads).toContain("premiumUsers");
  });

  it("the DM sweep is human-cadenced and premium-gated at send", () => {
    // One-by-one: two per sweep, never a burst.
    expect(crons).toContain("like-lead-dm-sweep");
    expect(likeLeads).toContain("cronDmLikers");
    // Send-time gate: a downgraded user's queue fails closed (line ~259).
    expect(likeLeads).toContain("is no longer premium fails instantly");
  });
});

describe("auto-reply engines run for trial + paid, never free", () => {
  it("comment auto-replies use the shared plan ladder (paid AND granted premium)", () => {
    // A raw trial/expiry check treated an owner-granted Premium account as
    // free here, so comped premium users silently got no AI replies. The
    // gate now uses resolveTier, which counts premiumGrant.
    expect(facebookActions).toContain("resolveTier((postOwner ?? {}) as any) !== \"free\"");
    expect(facebookActions).not.toContain("hasActiveTrial || hasActiveSub");
    expect(facebookActions).toContain("Free user — auto-replies disabled");
  });

  it("DM and follow-up lanes honor an owner-granted Premium too", () => {
    expect(facebookActions).toContain("resolveTier((dmOwner ?? {}) as any) === \"free\"");
    expect(fbFollowUps).toContain("resolveTier((owner ?? {}) as any) === \"free\"");
    expect(fbFollowUps).not.toContain("const subOk");
  });

  it("the Messenger DM lane serves learned answers and never stays silent", () => {
    const messengerBot = read("../convex/messengerBot.ts");
    expect(messengerBot).toContain("ensureLearnedAnswer");
    expect(messengerBot).toContain("researchFromBook");
  });
});

describe("WhatsApp — one bridge, quiet hours, tier-asserted sends", () => {
  it("every scheduled message goes through waRouter (the bridge)", () => {
    expect(waRouter).toContain("WA_BRIDGE_URL");
    expect(waRouter).toContain("X-WA-Secret");
    expect(waRouter).toContain("deferIfQuietHours");
    expect(waRouter).toContain("3800"); // length guard keeps the footer visible
  });

  it("weekly reports assert the live tier before scheduling (no premium pitch to basic)", () => {
    expect(smartRecommendations).toContain("resolveTier(paidUser, nowMs)");
    // The hard isolation throw lives in the shared Mini AI guard.
    expect(miniAi).toContain("TIER_ISOLATION");
  });

  it("the Mini AI guard refuses audience > live tier", () => {
    expect(miniAi).toContain("rank[tier] < rank[args.audience as Tier]");
  });
});

describe("trial lifecycle — compulsory, converting, single-shot", () => {
  it("a fresh registered account starts its 7-day trial only AFTER products + a social are done", () => {
    // Dashboard is the primary trigger; Chamber is the fallback.
    const dashboard = read("../pages/Dashboard.tsx");
    expect(dashboard).toContain("useAutoStartTrial();");
    // Eligibility: registered, post-cutover, never trialed, never paid, and
    // onboarding finished (owner's rule: joining does not start the clock).
    expect(shouldAutoStartTrial({
      isAnonymous: false,
      accountCreatedAt: TRIAL_AUTO_START_CUTOVER_MS + 1,
      hasChosenProducts: true,
      hasConnectedSocial: true,
    })).toBe(true);
    // JUST JOINED — nothing chosen, nothing connected: no trial yet.
    expect(shouldAutoStartTrial({
      isAnonymous: false,
      accountCreatedAt: TRIAL_AUTO_START_CUTOVER_MS + 1,
    })).toBe(false);
    expect(shouldAutoStartTrial({ isAnonymous: true, accountCreatedAt: Date.now() })).toBe(false);
    expect(shouldAutoStartTrial({
      isAnonymous: false,
      accountCreatedAt: Date.now(),
      hasChosenProducts: true,
      hasConnectedSocial: true,
      trialStartedAt: 1,
    })).toBe(false);
    // Legacy accounts are NOT silently trialed.
    expect(shouldAutoStartTrial({
      isAnonymous: false,
      accountCreatedAt: TRIAL_AUTO_START_CUTOVER_MS - 1,
      hasChosenProducts: true,
      hasConnectedSocial: true,
    })).toBe(false);
  });

  it("the day-7 cron sends the WhatsApp report + upgrade menu, then drops to free", () => {
    expect(crons).toContain("daily-trial-end-check");
    const block = subscriptions.slice(subscriptions.indexOf("export const cronCheckTrialEnds"));
    expect(block).toContain("trialReportSent");
    expect(block).toContain("sendWhatsApp");
    expect(block).toContain('subscriptionPlan: "free"');
    expect(block).toContain("syncOpenReplyCampaigns"); // store + campaigns lock
  });

  it("a PAYING customer never gets the trial-ended pitch, and a late run still reports", () => {
    const block = subscriptions.slice(subscriptions.indexOf("export const cronCheckTrialEnds"));
    // Upgraded on day 2 → no "your trial ended, choose a plan" on day 7.
    expect(block).toContain('resolveTier(user) !== "free"');
    // A missed day used to drop the report forever; the window is a week now.
    expect(block).toContain("trialEnd + 7 * 24 * 60 * 60 * 1000");
    // The upgrade link lives in the report.
    expect(block).toContain("/chamber");
    // The stamp is the trial's real end, not when the cron noticed.
    expect(block).toContain("trialEndedAt: trialEnd");
  });

  it("the upgrade confirmation says the trial is over and the new slots are already queued", () => {
    expect(subscriptions).toContain("Your free trial has ended here");
    expect(subscriptions).toContain("your next slot already carries the Premium lineup");
    // The tier change re-plans this user immediately (TikTok lands on the next
    // slot), and the welcome sweep runs for a newly-unlocked TikTok.
    const act = subscriptions.slice(subscriptions.indexOf("async function activateSubscription"));
    expect(act).toContain("internal.postPlanner.planPage");
    expect(act).toContain("internal.welcomePosts.ensureUserSweep");
    expect(act).toContain("trialEndedAt");
  });

  it("trial abuse is scored and banned server-side", () => {
    const trialAbuse = read("../convex/trialAbuse.ts");
    expect(trialAbuse).toContain("MAX_TRIAL_ATTEMPTS");
    expect(trialAbuse).toContain("BAN_RISK_THRESHOLD");
  });
});

describe("tier machine — the ladder is exact", () => {
  it("premium requires plan AND unexpired expiry; trial = basic; else free", () => {
    const now = Date.now();
    expect(resolveTier({ subscriptionPlan: "premium", subscriptionExpiresAt: now + 1000 }, now)).toBe("premium");
    expect(resolveTier({ subscriptionPlan: "premium", subscriptionExpiresAt: now - 1000 }, now)).toBe("free");
    expect(resolveTier({ subscriptionPlan: "basic", subscriptionExpiresAt: now + 1000 }, now)).toBe("basic");
    expect(resolveTier({ trialStartedAt: now - 1000 }, now)).toBe("basic");
    expect(resolveTier({ trialStartedAt: now - 8 * 24 * 60 * 60 * 1000 }, now)).toBe("free");
    expect(resolveTier({ innerCircle: { active: true } }, now)).toBe("premium");
  });
});

describe("background automations are actually wired (no silent no-ops)", () => {
  it("stock check-ins: the cron sends real WhatsApp questions via the sync's OOS flag", () => {
    // The cron is no longer a stub — it dispatches through the bridge.
    expect(stockCheckIn).toContain("checkInsSent");
    expect(stockCheckIn).toContain("_queuePendingCheckIns");
    expect(stockCheckIn).toContain("waRouter.sendWhatsApp");
    expect(stockCheckIn).toContain("REASK_MS");
    // The sync sets the flag at OOS transition so the cron has work to do.
    expect(stockSync).toContain("stockCheckPending: true");
    expect(stockSync).toContain("wentOos");
  });

  it("every owner-facing cadence is registered in crons.ts", () => {
    const expected = [
      "daily-post-publisher", // 13/day premium auto-posting, every 15 min
      "process-pending-replies", // comment auto-reply, every minute
      "weekly-whatsapp-report", // Monday reports
      "daily-trial-end-check", // day-7 report + downgrade
      "hourly-subscription-guardian", // expiry enforcement
      "lead-batch-notifications", // 3h digests, closing digest
      "like-lead-poller", // likes → leads (premium)
      "like-lead-dm-sweep", // one-by-one DMs
      "follow-up-processor", // day+1/+3/+7
      "fb-follow-up-processor",
      "daily-dosage-reminders", // customer dosage WhatsApp reminders
      "learned-answers-research", // real-time book answers backup
      "megapay-stk-status-poll", // payment fallback
      "weekly-post-scheduler", // plan matrix
      "messenger-lead-qualification",
      "stock-check-in-processor", // OOS check-ins
      "daily-bfsuma-stock-sync", // OOS detector
      "system-health-watchdog", // the thing that watches the others
      "escalations-monday-report", // owner's Monday list
      "trending-hashtag-fetch", // built-in trend auto-fetcher (6-hourly)
    ];
    for (const name of expected) {
      expect(crons, name).toContain(`"${name}"`);
    }
  });

  it("the watchdog stamps heartbeats so a dead sweep is visible", () => {
    expect(facebookActions).toContain("stampHeartbeat");
  });
});

describe("Zernio + price/stock sync still healthy", () => {
  it("Zernio TikTok lane: quota is the paywall, premium gets 3/day", () => {
    const zernio = read("../convex/zernioConnect.ts");
    expect(zernio).toContain("TIKTOK_DAILY_LIMIT_PREMIUM");
    expect(zernio).toContain("TIKTOK_DAILY_LIMIT_FREE");
  });

  it("price sync + stock sync crons are registered", () => {
    expect(crons).toContain("daily-price-sync");
    expect(crons).toContain("daily-bfsuma-stock-sync");
  });

  it("brand hashtags stay compulsory and last on every post", () => {
    const brand = read("../convex/brand.ts");
    expect(brand).toContain("withBrandHashtagsLast");
    // Post creation paths import it (owner's rule, videoGallery pin exists too).
    expect(videoGallery).toContain("withBrandHashtagsLast");
  });
});
