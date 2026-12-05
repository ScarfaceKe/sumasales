import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * OWNER'S RULE — the distributor dashboard is FULLY AUTOMATED: the AI works
 * 24/7 according to the plan (basic/free/premium). The distributor never
 * manually analyzes hashtags or generates insight reports, and never manages
 * the product rotation — Smart Rotation runs BEHIND THE SCENES, so its
 * dashboard page is REMOVED ENTIRELY (along with the manual analytics tabs).
 *
 * The AUTOMATION underneath stays: the AI hashtag engine, the weekly report
 * cron, trend ingest, and smart recommendations keep running server-side —
 * only the manual pages are gone. This test pins both halves of that rule.
 */
const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const dashboard = read("src/pages/Dashboard.tsx");
const featureGate = read("src/components/FeatureGate.tsx");

describe("dashboard automation (owner's rule)", () => {
  it("the two manual analytics tab files are deleted", () => {
    expect(existsSync(resolve(root, "src/components/dashboard/SmartInsightsTab.tsx"))).toBe(false);
    expect(existsSync(resolve(root, "src/components/dashboard/HashtagAnalyticsTab.tsx"))).toBe(false);
  });

  it("Dashboard no longer routes, lists, or lazy-imports them", () => {
    expect(dashboard).not.toContain("SmartInsightsTab");
    expect(dashboard).not.toContain("HashtagAnalyticsTab");
    expect(dashboard).not.toContain('"analytics"');
    expect(dashboard).not.toContain('"insights"');
    expect(dashboard).not.toContain("hashtag-analytics");
    expect(dashboard).not.toContain("smart-insights");
  });

  it("FeatureGate registry no longer carries the two feature IDs", () => {
    expect(featureGate).not.toContain('"hashtag-analytics"');
    expect(featureGate).not.toContain('"smart-insights"');
    expect(featureGate).not.toContain("BarChart3");
  });

  it("the remaining dashboard tabs are exactly the automated set", () => {
    const tabIds = [...dashboard.matchAll(/id: "([a-z]+)"/g)].map((m) => m[1]);
    expect(tabIds).toEqual([
      "overview",
      "recommend",
      "leads",
      "escalations",
      "catalog",
      "compliance",
      "ads",
      "videos",
    ]);
  });

  it("the escalations tab speaks plain language, not internal jargon", () => {
    // Owner's rule: the dashboard must read simply for a 55-year-old
    // distributor. Internal names (the knowledge "Main Book", "escalations")
    // never reach the user — they see "Customer Questions".
    expect(dashboard).toContain('label: "Customer Questions"');
    expect(dashboard).not.toContain("Main Book Q&A");
    const panel = read("src/components/EscalationsPanel.tsx");
    expect(panel).toContain("Questions Waiting For Your Answer");
    expect(panel).toContain("Remind me later");
    expect(panel).toContain("They bought");
    expect(panel).toContain("Done — remove");
    expect(panel).not.toContain("Main Book Escalations");
    // ...and the WhatsApp digest points at the same tab name.
    const commentConv = read("src/convex/commentConversation.ts");
    expect(commentConv).toContain("dashboard → Customer Questions");
    expect(commentConv).not.toContain("Main Book Q&A");
  });

  it("the PRODUCT SELECTION stage is actually reachable (owner's complaint: \"I don't see it\")", () => {
    // 1. A permanent sidebar entry — and `?edit=1` so the page's onboarding
    //    redirect doesn't bounce an existing rotation straight back out.
    expect(dashboard).toContain('navigate("/select-products?edit=1")');
    expect(dashboard).toContain("My Products");
    // 2. The guided setup banner counts it as a setup STEP (7 products).
    expect(dashboard).toContain("7 products chosen for auto-posting");
    expect(dashboard).toContain("Choose Products");
    expect(dashboard).toContain("api.distributorProducts.selectedCount");
    // 3. The stage itself can be REVISITED: edit mode hydrates the picker
    //    and skips the onboarding bounce.
    const selection = read("src/pages/ProductSelection.tsx");
    expect(selection).toContain('searchParams.get("edit") === "1"');
    expect(selection).toContain("api.distributorProducts.listSelected");
    expect(selection).toContain("Save Rotation");
    expect(selection).toContain("savedSelection.map");
    // The route itself stays protected and present.
    expect(read("src/main.tsx")).toContain("/select-products");
  });

  it("Smart Rotation is invisible to users but its engine stays server-side", () => {
    // The tab is gone from the dashboard entirely (owner's rule: rotation
    // works BEHIND THE SCENES — users never see or manage it).
    expect(dashboard).not.toContain("RotationTab");
    expect(dashboard).not.toContain('"rotation"');
    expect(dashboard).not.toContain("smart-rotation");
    expect(existsSync(resolve(root, "src/components/dashboard/RotationTab.tsx"))).toBe(false);
    // The selection UI the rotation depends on stays reachable (/select-products).
    expect(read("src/main.tsx")).toContain("/select-products");
  });

  it("the server-side AUTOMATION stays (AI works 24/7 without the pages)", () => {
    // Weekly AI report cron still registered.
    const crons = read("src/convex/crons.ts");
    expect(crons).toContain("cronGenerateWeeklyReports");
    // AI auto-hashtag engine still enforced on every post.
    expect(read("src/convex/posts.ts")).toContain("withBrandHashtagsLast");
    // Trend ingest door still open (scraper repo → AI hashtag context).
    expect(read("src/convex/http.ts")).toContain("/api/trends/ingest");
  });

  it("the rotation FEEDBACK LOOP is wired end-to-end (engine actually runs)", () => {
    const posts = read("src/convex/posts.ts");
    const rotation = read("src/convex/distributorProducts.ts");
    // Publish-time stamp exists and is called from both publish paths.
    expect(posts).toContain("applyRotationPublishStamp");
    expect(posts.match(/applyRotationPublishStamp\(/g)?.length).toBeGreaterThanOrEqual(2);
    // Guarded: only the FIRST transition into published stamps (no
    // double-count on retries or status re-sets).
    expect(posts).toContain('post.status !== "published"');
    // The weekly engagement sync exists and is scheduled BEFORE the weekly
    // post scheduler (Sunday 22:00 UTC sync vs 23:00 UTC scheduler — the
    // pool ordering is computed from FRESH data every week).
    expect(rotation).toContain("syncEngagementPage");
    const cronsSrc = read("src/convex/crons.ts");
    expect(cronsSrc).toContain('"rotation-engagement-sync"');
    expect(cronsSrc).toMatch(/rotation-engagement-sync[\s\S]*?"0 22 \* \* 0"/);
    expect(cronsSrc).toMatch(/weekly-post-scheduler[\s\S]*?"0 23 \* \* 0"/);
  });
});
