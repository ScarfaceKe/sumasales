import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { publishAllowedForTier } from "../convex/postPlanner";
import { pickWelcomeMedia } from "../convex/welcomeAssetPolicy";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");

/**
 * THE WELCOME RULE (owner's, mandatory, forever):
 *
 *   "FOR EVERY NEW PERSON AFTER THEY HAVE CONNECTED EITHER FACEBOOK OR
 *    INSTAGRAM AS LONG AS YOU ARE A NEWCOMER ON FREE PLAN AND YOU CHOSE
 *    YOUR PRODUCTS YOU GET IMMEDIATELY A FACEBOOK REEL AND AN INSTAGRAM
 *    REEL WHICH IS OF DIFFERENT PRODUCTS … AND TIKTOK IMMEDIATELY AFTER
 *    ACTIVATING PREMIUM."
 *
 * Two mechanisms pin that promise:
 *   1. `welcomePosts.ensureUserSweep` fires from EVERY event that can
 *      complete a rule — product selection (native + add-one), account
 *      connection (native OAuth AND Zernio), and payment activation.
 *   2. A paginated DAILY backstop sweep (04:00 UTC) schedules any
 *      outstanding-but-allowed welcome post for anyone the triggers missed,
 *      idempotently, once per user per platform forever (the ledger).
 *
 * The publish gate must let a flagged welcome post out of the plan matrix so
 * the free newcomer's reel actually ships, and a TIKTOK welcome post must
 * ride Zernio without burning the paid 3/day video quota.
 */

const welcome = read("../convex/welcomePosts.ts");
const schema = read("../convex/schema.ts");

describe("the welcome rule module", () => {
  it("fires from product selection (both select and add paths)", () => {
    const dist = read("../convex/distributorProducts.ts");
    expect(dist).toContain("internal.welcomePosts.ensureUserSweep");
    const selectBlock = dist.slice(dist.indexOf("export const selectProducts"), dist.indexOf("export const addProduct"));
    expect(selectBlock).toContain("ensureUserSweep");
    const addBlock = dist.slice(dist.indexOf("export const addProduct"), dist.indexOf("export const removeProduct"));
    expect(addBlock).toContain("ensureUserSweep");
  });

  it("fires from native account connection", () => {
    const social = read("../convex/socialConnections.ts");
    expect(social).toContain("internal.welcomePosts.ensureUserSweep");
  });

  it("fires from Zernio account connection (both lanes count)", () => {
    const zernio = read("../convex/zernioConnect.ts");
    expect(zernio).toContain("internal.welcomePosts.ensureUserSweep");
  });

  it("fires from payment activation — that is when TikTok unlocks", () => {
    const subs = read("../convex/subscriptions.ts");
    expect(subs).toContain("internal.welcomePosts.ensureUserSweep");
  });

  it("fires from the free-trial grant itself — the ordering the owner described", () => {
    // "start the free trial AND connect either social" — whichever lands last
    // must complete the rule. The connect/product triggers already cover the
    // usual order (trial auto-starts at signup); this pins the reverse one so
    // a trial granted AFTER products + connection still sweeps.
    const subs = read("../convex/subscriptions.ts");
    const trialBlock = subs.slice(
      subs.indexOf("export const startTrial"),
      subs.indexOf("export const checkTrialEnd"),
    );
    expect(trialBlock).toContain("internal.welcomePosts.ensureUserSweep");
    // Guarded like every other trigger: a welcome failure never fails the grant.
    expect(trialBlock).toMatch(/try \{[\s\S]{0,400}ensureUserSweep/);
  });

  it("every trigger is try/catch guarded — a welcome failure never fails the connect", () => {
    for (const src of [welcome, read("../convex/socialConnections.ts"), read("../convex/zernioConnect.ts"), read("../convex/distributorProducts.ts")]) {
      expect(src).toMatch(/try \{[\s\S]{0,400}ensureUserSweep/);
    }
  });
});

describe("welcome rule integrity", () => {
  it("the once-per-platform rule lives in a dedicated ledger table with a uniqueness index", () => {
    expect(schema).toContain("welcomePostLedger");
    expect(schema).toContain('.index("by_user_platform", ["userId", "platform"])');
  });

  it("the ledger is written in the SAME mutation as the post — no lost guarantee window", () => {
    // The insert of the post and the ledger row must be adjacent in the
    // platform mutation (no awaits to other triggers in between).
    const block = welcome.slice(
      welcome.indexOf('await ctx.db.insert("posts", {'),
      welcome.indexOf("return { scheduled: postId }"),
    );
    expect(block).toContain('await ctx.db.insert("welcomePostLedger"');
  });

  it("forces TikTok to premium and TikTok posts to a REAL video ad", () => {
    // TikTok welcome: tier !== premium → refused before anything is written.
    expect(welcome).toMatch(/args\.platform === "tiktok" && tier !== "premium"[\s\S]{0,200}not-premium/);
    // pickWelcomeAsset with videoOnly MUST skip photo-only products.
    expect(welcome).toContain("videoOnly");
    const policy = read("../convex/welcomeAssetPolicy.ts");
    expect(policy).toMatch(/if \(tier === "image" && opts\.videoOnly\) break;/);
  });

  it("only real assets ship — no invented media, the backstop retries honestly", () => {
    expect(welcome).toMatch(/if \(!pick\) \{[\s\S]{0,200}no-asset-yet/);
  });

  it("uses the distributor's OWN ready video when no chosen product has an ad video — ownership pinned", () => {
    const block = welcome.slice(
      welcome.indexOf("async function pickWelcomeAsset"),
      welcome.indexOf("export const _welcomeForPlatform"),
    );
    // Only READY rows, only this user, only products they actually chose (the
    // join is keyed by productId from their active selections).
    expect(block).toContain('query("videoGallery")');
    expect(block).toMatch(/eq\("status", "ready"\)/);
    expect(block).toContain("ownVideo");
    // RULE 1 pins on the post row, exactly like the gallery's own post lane —
    // the publisher re-verifies the owner before the reel leaves.
    expect(welcome).toMatch(/videoGalleryId: pick\.videoGalleryId, videoOwnerUserId: args\.userId/);
  });

  it("Facebook and Instagram welcome posts come from the rotation LEAD (least recently posted)", () => {
    expect(welcome).toContain("lastPostedAt");
    // The ordering itself is the tested pure policy (welcomeAssetPolicy).
    expect(welcome).toContain("pickWelcomeMedia");
    const policy = read("../convex/welcomeAssetPolicy.ts");
    expect(policy).toContain("orderWelcomeCandidates");
    expect(policy).toMatch(/never-posted products first/);
  });

  it("a chosen product with a video ad uploaded drives the post — VIDEO FIRST, photo only as fallback", () => {
    // Behaviour (video beats an earlier photo product, photo is the fallback)
    // is pinned in welcomeAssetPolicy.test.ts against the real picker; this
    // pins the WIRING so the scheduled row carries the pick's media kind.
    const policy = read("../convex/welcomeAssetPolicy.ts");
    expect(policy).toContain("usable(candidate.videoAdUrls)[0]");
    expect(policy).toContain("postableImageAssets(candidate)[0]");
    expect(welcome).toContain("pickWelcomeMedia(candidates, {");
    expect(welcome).toContain("mediaType: pick.mediaType");
    expect(welcome).toContain("format: pick.format");
  });

  it("the second platform prefers a DIFFERENT product — read from the sibling ledger, never a reason to post nothing", () => {
    // The owner's rule: Facebook and Instagram welcome reels are different
    // products. The exclusion is passed for instagram only, sourced from the
    // facebook ledger row written moments earlier in the same sweep.
    const block = welcome.slice(
      welcome.indexOf('args.platform === "instagram"'),
      welcome.indexOf("const when = Date.now()"),
    );
    expect(block).toContain('eq("platform", "facebook")');
    expect(block).toContain("siblingProductId");
    expect(block).toContain("pickWelcomeAsset(ctx, args.userId, siblingProductId");
    // Preference, not a hard filter — the picker falls back to the same
    // product when it is the only postable choice (single-product newcomer).
    const policy = read("../convex/welcomeAssetPolicy.ts");
    expect(policy).toContain("passes.push({ tier, exclude: opts.excludeProductId })");
    expect(policy).toContain("passes.push({ tier })");
  });

  it("the requireAuthful post is flagged so the publish gate recognises it", () => {
    expect(welcome).toContain("isWelcomePost: true");
  });

  it("the backstop sweep is paginated, bounded, and registered as a daily cron", () => {
    expect(welcome).toContain("MAX_PAGES");
    expect(welcome).toContain("users[users.length - 1]._id");
    const crons = read("../convex/crons.ts");
    expect(crons).toContain('"daily-welcome-rule-sweep"');
    expect(crons).toContain("internal.welcomePosts.cronWeeklyWelcomeSweep");
  });

  it("the welcome post is queued for NOW, never for a distant slot", () => {
    // `Date.now() + 1000` — due immediately instead of waiting for the next
    // matrix slot.
    expect(welcome).toMatch(/const when = Date\.now\(\) \+ 1000;/);
    // ...and the publisher is KICKED seconds later, so the newcomer does not
    // sit waiting for the next 15-minute cron sweep ("IMMEDIATELY").
    expect(welcome).toContain("WELCOME_PUBLISH_KICK_MS");
    expect(welcome).toMatch(/scheduled\.length > 0[\s\S]{0,400}publishDuePosts/);
    expect(welcome).toMatch(/runAfter\(\s*WELCOME_PUBLISH_KICK_MS/);
  });

  it("the scheduler placeholder still drives the caption library / AI at publish", () => {
    // The publisher's regex is /^Scheduled (post|reel|story) for / — the
    // welcome captions must match it so real copy replaces the placeholder.
    expect(welcome).toMatch(/`Scheduled (reel|post) for \$\{pick\.productName\}`/);
  });

  it("welcome posts never burn the paid TikTok 3/day quota", () => {
    const fb = read("../convex/facebookActions.ts");
    expect(fb).toContain("welcomeWaiver");
    // The burn is conditional on NOT being a welcome post.
    expect(fb).toMatch(/if \(!welcomeWaiver\) \{[\s\S]{0,120}_consumeTiktokQuota/);
    // A failed welcome publish does not refund a quota it never reserved.
    expect(fb).toMatch(/if \(!welcomeWaiver\) \{[\s\S]{0,300}_refundTiktokQuota/);
  });

  it("a FAILED welcome post is RETRIED, never lost — the ledger already recorded it as lived", () => {
    // Every publish failure funnels through posts.markFailedInternal, so the
    // retry lives there and covers every lane (reel transfer, IG container,
    // Zernio, native) without touching each call site.
    const posts = read("../convex/posts.ts");
    const block = posts.slice(
      posts.indexOf("export const markFailedInternal"),
      posts.indexOf("export const markVideoPostedInternal"),
    );
    expect(block).toContain("post?.isWelcomePost");
    expect(block).toContain("publishAttempts");
    // Back to "scheduled" — the SAME row, so the once-per-platform ledger row
    // still points at the post that actually ships.
    expect(block).toMatch(/status: "scheduled"/);
    expect(block).toContain("WELCOME_PUBLISH_ATTEMPTS");
    // The budget is persisted on the row, so a retry loop can never be
    // infinite across action restarts.
    expect(schema).toContain("publishAttempts: v.optional(v.number())");
    // Ordinary posts still fail immediately — this is a welcome-only waiver.
    expect(block).toMatch(/\} else \{[\s\S]{0,120}status: "failed"/);
  });

  it("heals a welcome post that already died — once, bounded, never an endless loop", () => {
    const block = welcome.slice(
      welcome.indexOf("export const reviveFailedWelcomePosts"),
      welcome.indexOf("export const cronWeeklyWelcomeSweep"),
    );
    expect(block).toContain('q.eq("status", "failed")');
    expect(block).toContain("post.isWelcomePost !== true");
    // One repair per row: the in-sweep retry already had its turn otherwise.
    expect(block).toMatch(/publishAttempts \?\? 0\) > 0\) continue/);
    expect(block).toMatch(/status: "scheduled"/);
    // Self-healing is wired into the daily cron, not left as a manual chore.
    const cron = welcome.slice(welcome.indexOf("export const cronWeeklyWelcomeSweep"));
    expect(cron).toContain("internal.welcomePosts.reviveFailedWelcomePosts");
  });

  it("purge covers the ledger so test data never leaks into prod", () => {
    expect(read("../convex/purgeTestData.ts")).toContain('welcomePostLedger: "userId"');
  });
});

describe("publish gate (publishAllowedForTier) — the welcome exemption", () => {
  const ttVideo = { platform: "tiktok" as const, mediaType: "video" as const, format: "feed" as const };

  it("a flagged welcome post ships for a FREE newcomer — outside the matrix, by design", () => {
    expect(
      publishAllowedForTier("free", { platform: "facebook", mediaType: "video", format: "reel", isWelcomePost: true }).allowed,
    ).toBe(true);
    expect(
      publishAllowedForTier("basic", { platform: "instagram", mediaType: "video", format: "reel", isWelcomePost: true }).allowed,
    ).toBe(true);
  });

  it("the PUBLISHER passes the welcome flag into the plan gate — without that wiring the exemption is dead code", () => {
    // The pure gate has always allowed a flagged welcome post, but the
    // publisher called it without the flag. A newcomer's welcome REEL is
    // scheduled as a video, their trial resolves to "basic", so the gate
    // killed it as a FAILED post before it went out — the new accounts the
    // owner is complaining about got NO post on the platform they had just
    // connected. Pin the wiring, not just the pure function.
    const fb = read("../convex/facebookActions.ts");
    const callAt = fb.indexOf("publishAllowedForTier(tier, {");
    expect(callAt).toBeGreaterThan(-1);
    const call = fb.slice(callAt, callAt + 2000);
    expect(call).toContain("isWelcomePost: (post as any).isWelcomePost === true");
    // ...and the TikTok quota waiver still trusts the same flag.
    expect(fb).toContain("welcomeWaiver");
  });

  it("the due-post query actually SHIPS the flag — a projection that drops it makes the wiring above dead", () => {
    // getDuePostsPage builds a plain object per row instead of returning the
    // doc, so a field that is not listed never reaches the publisher. The
    // flag was omitted there: `post.isWelcomePost` was always undefined, so
    // BOTH the plan-gate exemption and the TikTok quota waiver were dead in
    // production no matter how the call site looked.
    const posts = read("../convex/posts.ts");
    const at = posts.indexOf("export const getDuePostsPage");
    expect(at).toBeGreaterThan(-1);
    const projection = posts.slice(at, at + 3000);
    expect(projection).toContain("isWelcomePost: p.isWelcomePost");
  });

  it("composed: the pick a trial newcomer actually gets clears the LIVE publisher gate on both socials", () => {
    // The pure contracts joined end to end — media choice → the row the
    // publisher builds → the live plan gate. A newcomer on a trial resolves to
    // "basic"; the chosen product has a video ad, so the pick is a reel and
    // must be allowed on Facebook AND Instagram ("either of the socials").
    const pick = pickWelcomeMedia([
      { productId: "p1", productName: "Immune", videoAdUrls: ["https://cdn.example/reel.mp4"] },
    ]);
    expect(pick).toMatchObject({ mediaType: "video", format: "reel" });

    for (const tier of ["free", "basic"] as const) {
      for (const platform of ["facebook", "instagram"] as const) {
        expect(
          publishAllowedForTier(tier, {
            platform,
            mediaType: pick!.mediaType,
            format: pick!.format,
            isWelcomePost: true,
          }),
        ).toEqual({ allowed: true });
      }
    }
  });

  it("the matrix rules still apply to every ordinary post", () => {
    expect(publishAllowedForTier("free", { platform: "instagram", mediaType: "video", format: "reel" }).allowed).toBe(false);
    expect(publishAllowedForTier("basic", ttVideo).allowed).toBe(false);
    // Premium: everything the matrix schedules is allowed (pinned in
    // postPlanner.test.ts); the row just loops through the same gate.
    expect(publishAllowedForTier("premium", ttVideo).allowed).toBe(true);
  });
});
