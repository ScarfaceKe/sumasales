import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * MINI AI — TIER ISOLATION GUARANTEES (owner's 200k-user rule).
 *
 * These tests enforce the promise that the system can NEVER deliver the
 * wrong report to the wrong plan. The runtime guard lives in miniAi.ts
 * (assertTierInternal throws on tier < audience); these tests verify the
 * wiring statically so a future refactor can't silently drop the guard.
 */

const CONVEX_DIR = path.resolve(__dirname, "..", "convex");

function read(p: string): string {
  return fs.readFileSync(path.join(CONVEX_DIR, p), "utf8");
}

describe("Mini AI tier isolation", () => {
  it("resolveTier maps plan states to the correct tier", async () => {
    // Import the pure function directly.
    const mod = await import("../convex/miniAi");
    const now = 1_000_000_000_000;
    const TRIAL_MS = 7 * 24 * 60 * 60 * 1000;

    expect(mod.resolveTier({ subscriptionPlan: "free" }, now)).toBe("free");
    expect(
      mod.resolveTier(
        { subscriptionPlan: "basic", subscriptionExpiresAt: now + 1000 },
        now,
      ),
    ).toBe("basic");
    expect(
      mod.resolveTier(
        { subscriptionPlan: "premium", subscriptionExpiresAt: now + 1000 },
        now,
      ),
    ).toBe("premium");
    // Expired subscription = free, regardless of the stored plan label.
    expect(
      mod.resolveTier(
        { subscriptionPlan: "premium", subscriptionExpiresAt: now - 1000 },
        now,
      ),
    ).toBe("free");
    // Active trial = basic-level treatment.
    expect(
      mod.resolveTier({ trialStartedAt: now - 1000, trialEndedAt: undefined }, now),
    ).toBe("basic");
    // Expired trial = free.
    expect(
      mod.resolveTier({ trialStartedAt: now - TRIAL_MS - 1000 }, now),
    ).toBe("free");
    // Inner Circle members are premium by owner's rule.
    expect(mod.resolveTier({ innerCircle: { active: true } }, now)).toBe("premium");
  });

  it("digest sends are guarded by the tier guard with audience 'basic'", () => {
    const src = read("leads.ts");
    expect(src).toContain("internal.miniAi.sendForAgent");
    expect(src).toContain('kind: isClosingDigest ? "closing_digest" : "digest"');
    // The digest audience is the paid floor — free users can never match.
    expect(src).toContain('audience: "basic"');
    // Every distributor loop provisions their own agent first.
    expect(src).toContain("internal.miniAi.ensureAgent");
  });

  it("weekly report sends carry the user's live plan tier as audience", () => {
    const src = read("smartRecommendations.ts");
    expect(src).toContain('kind: "weekly_report"');
    expect(src).toContain('"basic" | "premium"');
    // The premium pitch line lives ONLY in the basic branch.
    expect(src).toMatch(/paidPlan === "basic"\s*\?/);
    // Free upgrade pitch is guarded for the free audience only.
    expect(src).toContain('kind: "upgrade_pitch"');
    expect(src).toContain('audience: "free"');
  });

  it("a missing recommendation never cancels a paid distributor's Monday report", () => {
    // The report is EVIDENCE OF WORK built from posts/threads/follow-ups. It
    // used to be skipped outright when this week's smartRecommendations row
    // was missing (`if (!rec) continue;`) — but that row is written by a
    // separate cron three hours earlier, so a late/broken/mid-chain
    // recommender silently deleted reports for a whole week.
    const recs = read("smartRecommendations.ts");
    expect(recs).not.toContain("if (!rec) continue;");
    expect(recs).toContain('const reportUserId = (rec?.userId ?? userId) as Id<"users">;');
    // Every per-user read keys on the resolved id — with or without a rec.
    expect(recs).not.toMatch(/rec\.userId/);
    // The rec-derived sections degrade to empty instead of throwing: the
    // strategy section is only pushed when the row exists.
    expect(recs).toContain("if (rec) {");
    expect(recs).toContain('title: "THIS WEEK\'S STRATEGY", body: rec.summary');
    expect(recs).toContain("(rec?.prioritizeProducts ?? [])");
    expect(recs).toContain("(rec?.hashtagAdjustments ?? [])");
    expect(recs).toContain("(rec?.platformFocus ?? [])");
  });

  it("one distributor's send failure cannot cancel the rest of the Monday run", () => {
    // sendForAgent HARD-THROWS on a missing agent row (MINI_AI_GUARD) or a
    // tier mismatch (TIER_ISOLATION). Uncaught inside the per-user loop that
    // rolls back the whole page AND kills the self-scheduled next page — one
    // unprovisioned distributor used to stop everyone behind them, weekly.
    const recs = read("smartRecommendations.ts");
    expect(recs).toMatch(
      /try \{[\s\S]{0,900}internal\.miniAi\.ensureAgent[\s\S]{0,900}kind: "weekly_report"/,
    );
    expect(recs).toMatch(
      /\}[\s\S]{0,200}catch \(sendErr\) \{[\s\S]{0,300}weekly-report\]/,
    );
    // The free pitch (which runs ahead of the paid branch) is contained too.
    expect(recs).toMatch(/try \{[\s\S]{0,600}kind: "upgrade_pitch"/);
  });

  it("plan truth: the free/paid split is the tier resolver, so paying Inner Circle members get the PAID report", () => {
    // Inner Circle members run premium with NO payment record. The old split
    // (`isTrialActive || hasActiveSub`) read only the payment record, so a
    // paying member was sent the free "your AI cannot talk yet — upgrade"
    // pitch. One resolver now decides, the same one the planner, the publish
    // gate and this guard use.
    const recs = read("smartRecommendations.ts");
    expect(recs).toContain("const planTier = resolveTier(user as any, nowMs);");
    expect(recs).toContain('const isFree = planTier === "free";');
    expect(recs).not.toContain("const isPaid = isTrialActive || hasActiveSub;");
  });

  it("the report's activity numbers come from the posts table, never from an assumption", () => {
    // The old line claimed "Posts published for you: yes, on …" whenever
    // reportOnPlatforms was non-empty — and it always is (facebook fallback),
    // so every distributor was told their AI posted even in a week it posted
    // nothing. Owner: "the report should be accurate with accurate info".
    const recs = read("smartRecommendations.ts");
    expect(recs).not.toContain('"yes, on " + platformNames');
    expect(recs).toContain('eq("userId", reportUserId).eq("status", "published")');
    expect(recs).toContain("weekPublished.length === 0");
    expect(recs).toContain("Posts published for you: ${weekPublished.length}");
    // Videos are counted separately — the number the owner reads first.
    expect(recs).toContain('p.mediaType === "video"');
  });

  it("the owner's own account is PREMIUM with no payment record, no code, no question", async () => {
    const mod = await import("../convex/miniAi");
    expect(mod.OWNER_EMAILS).toContain("briantom1088@gmail.com");
    const now = 1_000_000_000_000;
    // Straight off a fresh signup — no plan, no trial, no membership.
    expect(mod.resolveTier({ email: "briantom1088@gmail.com" }, now)).toBe("premium");
    // Case/space-insensitive, the way an auth provider may store it.
    expect(mod.resolveTier({ email: " Briantom1088@Gmail.com " }, now)).toBe("premium");
    expect(mod.premiumGrant({ email: "briantom1088@gmail.com" })).toBe(true);
    // Any other address gets nothing from the comp list.
    expect(mod.resolveTier({ email: "someone.else@gmail.com" }, now)).toBe("free");
    expect(mod.premiumGrant({ email: "someone.else@gmail.com" })).toBe(false);
    // Inner Circle membership keeps working through the same predicate.
    expect(mod.premiumGrant({ innerCircle: { active: true } })).toBe(true);
    // EVERY plan-truth reader shares that one predicate, so a comped account
    // can never be premium in the planner and free in the dashboard.
    expect(read("storeAI.ts")).toContain("premiumGrant(user)");
    expect(read("zernioConnect.ts")).toContain("premiumGrant(user)");
    expect(read("leads.ts")).toContain("premiumGrant(distributor)");
    expect(read("aiUsage.ts")).toContain("premiumGrant(user)");
    expect(read("aiBudget.ts")).toContain("premiumGrant(user)");
    expect(read("subscriptions.ts")).toContain("const innerCircleActive = premiumGrant(user);");
  });

  it("the Monday report reaches EVERY tier — free/freemium, trial, basic and premium", () => {
    const recs = read("smartRecommendations.ts");
    // A trial is no longer a bare skip: it gets its own Monday message.
    expect(recs).not.toContain("if (isTrialActive) continue;");
    expect(recs).toContain('kind: "trial_weekly_report"');
    expect(recs).toMatch(/isTrialOnly\) \{[\s\S]{0,6000}\/chamber/);
    // The other three tiers each keep their own message.
    expect(recs).toContain('kind: "upgrade_pitch"'); // free / freemium pitch
    expect(recs).toContain('kind: "weekly_report"'); // basic + premium report
    // A live trial resolves to basic, so the trial message can never reach a
    // free account and always passes the guard.
    expect(recs).toMatch(/kind: "trial_weekly_report"[\s\S]{0,200}audience: "basic"/);
  });

  it("the guard throws before scheduling when tier < audience", () => {
    const src = read("miniAi.ts");
    expect(src).toContain("TIER_ISOLATION");
    expect(src).toContain("rank[tier] < rank[args.audience");
    // Send + audit are atomic: the log write happens inside the same
    // mutation as the guard, before any scheduling.
    expect(src).toContain("agentActionLog");
  });

  it("schema registers the agent + audit tables with user indexes", () => {
    const schema = read("schema.ts");
    expect(schema).toContain("miniAiAgents: defineTable({");
    expect(schema).toContain("agentActionLog: defineTable({");
    expect(schema).toContain('index("by_user", ["userId"])');
  });

  it("300k scale: WhatsApp crons are user-paginated, never full-table scans", () => {
    // The digest cron walks users in pages and self-schedules the next page.
    const leads = read("leads.ts");
    expect(leads).toContain("internal.leads.digestPage");
    expect(leads).not.toContain('query("leads").collect()');
    expect(leads).not.toContain('query("igInterestThreads").collect()');
    expect(leads).toContain('withIndex("by_user"');

    // The restock reminder cron is paginated too (audited per user, direct
    // to the customer per the owner's rule).
    const dosage = read("dosageCompliance.ts");
    expect(dosage).toContain("internal.dosageCompliance.restockPage");
    expect(dosage).not.toContain('query("dosageCompliance").collect()');
    expect(dosage).toContain('kind: "restock_reminder"');

    // The recommendation engine + weekly report crons are paginated, and the
    // weekly report's rec lookup is per-user indexed.
    const recs = read("smartRecommendations.ts");
    expect(recs).toContain("internal.smartRecommendations.recPage");
    expect(recs).toContain("internal.smartRecommendations.weeklyReportsPage");
    expect(recs).not.toContain('query("distributorProducts").collect()');
    expect(recs).not.toContain('query("smartRecommendations").collect()');
  });

  it("plan changes apply immediately — tier is re-resolved from the users row on every run", () => {
    // The guard + agent refresh read the LIVE user doc, not a cached plan:
    // upgrade → premium work on the next message; downgrade → free is
    // rejected from paid-audience sends on the next message.
    const mini = read("miniAi.ts");
    expect(mini).toContain("resolveTier(user)");
    expect(mini).toContain("currentTier: tier, plan: tier");
    // The digest cron's page handler re-reads each user row fresh from the
    // DB every run — the plan arrives from the row, never from a cache.
    const leads = read("leads.ts");
    expect(leads).toContain("const distributor of users");
    // And the audit log is bounded per user (no unbounded growth).
    const miniAudit = read("miniAi.ts");
    expect(miniAudit).toContain("MAX_LOG_PER_USER");
  });
});
