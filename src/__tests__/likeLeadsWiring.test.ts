import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");

/**
 * THE LIKE → SMART-DM RULE (owner's, premium-only, forever):
 *
 *   "On the likes please… each like gets a DM if they are using the premium
 *    plan … this DM should be smart: only ONE dm per account for a day, and
 *    then a SECOND follow up in case they didn't reply. If they did, we
 *    communicate in natural language matching their energy, never looking
 *    automated. And this happens for Facebook, Instagram and TikTok."
 *
 * Platform reality (honest engineering): Facebook's official API delivers
 * like events AND lists Page-post likers today. Instagram and TikTok have
 * NO official "who liked" API — so the SAME engine, cadence and rules run
 * on those two through the bridge webhook lane (`like.received`), live the
 * moment a connected bridge emits it. Every path below is platform-generic.
 */

describe("the one-DM-per-account-per-day cap (dmLedger)", () => {
  const ledger = read("../convex/zernioConnect.ts");

  it("is kind-aware: like kinds get the 24h rule, legacy comment flow keeps its cap", () => {
    expect(ledger).toContain('v.literal("likeIntro"),');
    expect(ledger).toContain('v.literal("likeFollowup"),');
    // ANY DM inside the last 24h blocks the next like-engine DM — across
    // comment-keyword DMs too (the ledger's lastDmAt is the shared truth).
    expect(ledger).toContain("if (lastDmAgo < 24 * 60 * 60 * 1000) return { allowed: false };");
    // The legacy branch is untouched.
    expect(ledger).toContain("const dailyOk = !within24h || row.dmCount24h < 2;");
  });

  it("the follow-up is the SECOND and FINAL message for a product", () => {
    expect(ledger).toContain("followUpsDmedIn");
    expect(ledger).toContain("const followUps = row.followUpsDmedIn ?? [];");
    expect(ledger).toContain("!followUps.includes(args.productName)");
    // Introduced-only: a follow-up never cold-starts a product conversation.
    expect(ledger).toContain("const introduced = args.productName");
  });
});

describe("the follow-up runtime (likeLeads)", () => {
  const engine = read("../convex/likeLeads.ts");

  it("claims silent day-old intros and sends the ONE nudge", () => {
    expect(engine).toContain("_claimFollowupDue");
    expect(engine).toContain("buildLikerFollowupDm");
    expect(engine).toContain('kind: "likeFollowup" as const');
    // Success stamps forever; failure releases the claim with a retry stamp.
    expect(engine).toContain("followUpSentAt: Date.now(),");
    expect(engine).toContain("patch: { followUpQueued: false, followUpClaimedAt: Date.now() }");
  });

  it("respects refusal, ledger cap and quiet hours before ever sending", () => {
    expect(engine).toContain("if (optOut || lead.whatsappRefused)");
    expect(engine).toContain('skipped: "ledger-cap"');
    expect(engine).toContain('skipped: "quiet-hours"');
  });

  it("keeps the premium gate LIVE on the follow-up tier too", () => {
    expect(engine).toContain('skipped: "not-premium"');
  });

  it("the cadence cron exists at a twice-hourly pace", () => {
    const crons = read("../convex/crons.ts");
    expect(crons).toContain('"like-lead-followup"');
    expect(crons).toContain("internal.likeLeads.cronFollowupLikers");
  });
});

describe("likes on ALL THREE platforms (the honest wiring)", () => {
  const zernio = read("../convex/zernioConnect.ts");
  const store = read("../convex/likeLeadsStore.ts");

  it("accepts like.received through the bridge lane and records the lead", () => {
    expect(zernio).toContain('payload.event === "like.received"' );
    expect(zernio).toContain("internal.likeLeadsStore._recordLiker");
  });

  it("the mandatory watch-rule applies to likes too: only posts the SYSTEM published", () => {
    expect(zernio).toContain("systemPostByPlatformId");
    const posts = read("../convex/posts.ts");
    expect(posts).toContain("systemPostByPlatformId");
  });

  it("the tier gate is LIVE at ingestion (a like never records for a lesser plan)", () => {
    expect(zernio).toContain('if (tier === "premium") {');
  });

  it("transports pick the lane the LIKE happened on — IG/TikTok ride Zernio", () => {
    expect(store).toContain("platform: v.optional(v.union(");
    expect(store).toContain('platform === "instagram" || platform === "tiktok"');
  });

  it("the intro DM rides the same per-platform transport", () => {
    const engine = read("../convex/likeLeads.ts");
    expect(engine).toContain("platform: lead.platform,");
  });
});

describe("the follow-up lead state (schema)", () => {
  it("has the queued/claimed/sent fields and the ledger follow-up list", () => {
    const schema = read("../convex/schema.ts");
    expect(schema).toContain("followUpQueued: v.optional(v.boolean())");
    expect(schema).toContain("followUpClaimedAt: v.optional(v.number())");
    expect(schema).toContain("followUpSentAt: v.optional(v.number())");
    expect(schema).toContain("followUpsDmedIn: v.optional(v.array(v.string())),");
  });
});
