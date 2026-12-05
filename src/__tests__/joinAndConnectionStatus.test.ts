/**
 * JOIN DETECTION + CONNECTION-STATUS TRUTH — pins for the owner's two
 * go-live requirements:
 *
 *  1. "when someone joins the system the system knows someone joined" —
 *     completing profile setup raises an admin-panel alert, pings the owner
 *     on WhatsApp (when ALERT_WHATSAPP_NUMBER is set), and sends the new
 *     distributor a welcome message — all best-effort so a notification
 *     failure can never fail the signup.
 *
 *  2. "the UI should claim the social medias are connected" — a Zernio
 *     TikTok connect (extra slot) used to be invisible: getConnectionStatus
 *     read only the legacy OAuth table, and the connect page read only the
 *     legacy-compat main-slot field. Every status consumer now unions both
 *     lanes and both Zernio slots.
 *
 * Source-level pins (the established pattern in this repo for Convex
 * functions: server-only modules can't be imported in jsdom tests — see
 * realtimeBookSearch.test.ts, paymentIntegrity.test.ts).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");
const users = read("../convex/users.ts");
const socialConnections = read("../convex/socialConnections.ts");
const socialPage = read("../components/SocialConnectionsPage.tsx");
const videoGallery = read("../convex/videoGallery.ts");
const videoGalleryTab = read("../components/dashboard/VideoGalleryTab.tsx");
const schema = read("../convex/schema.ts");

describe("join detection — the system knows when someone joins", () => {
  it("saveProfile records a new-user alert in the admin panel", () => {
    const block = users.slice(
      users.indexOf("export const saveProfile"),
      users.indexOf("export const setScreeningFee"),
    );
    expect(block).toContain('alertType: "new_user_joined"');
    expect(block).toContain('"adminAlerts"');
  });

  it("the schema accepts the new_user_joined alert type", () => {
    expect(schema).toContain('v.literal("new_user_joined")');
  });

  it("only the FIRST profile save counts as a join (edits never re-alert)", () => {
    const block = users.slice(
      users.indexOf("export const saveProfile"),
      users.indexOf("export const setScreeningFee"),
    );
    expect(block).toContain("const userBefore = await ctx.db.get(userId);");
    expect(block).toContain("const isNewJoin = !userBefore?.username;");
  });

  it("the owner gets a WhatsApp ping via the ALERT_WHATSAPP_NUMBER action", () => {
    expect(users).toContain("export const _notifyOwnerOfJoin = internalAction(");
    const body = users.slice(users.indexOf("export const _notifyOwnerOfJoin"));
    expect(body).toContain("process.env.ALERT_WHATSAPP_NUMBER");
    expect(body).toContain("internal.waRouter.sendWhatsApp");
  });

  it("the new distributor receives a welcome message (deferred/quiet-hours router)", () => {
    const block = users.slice(
      users.indexOf("export const saveProfile"),
      users.indexOf("export const setScreeningFee"),
    );
    expect(block).toContain("buildWelcomeMessage");
    expect(block).toContain("internal.waRouter.sendWhatsApp");
    // Scheduled from the mutation (actions can't be awaited inside mutations)
    expect(block).toContain("ctx.scheduler.runAfter(0, internal.waRouter.sendWhatsApp");
  });

  it("every notification is best-effort — a failure never fails the signup", () => {
    const block = users.slice(
      users.indexOf("export const saveProfile"),
      users.indexOf("export const setScreeningFee"),
    );
    const joinBlock = block.slice(block.indexOf("isNewJoin"));
    const tryCount = (joinBlock.match(/try \{/g) ?? []).length;
    expect(tryCount).toBeGreaterThanOrEqual(3);
  });
});

describe("plan truth — the UI never claims a plan the enforcers deny", () => {
  it("getCurrentPlan applies the same expiry ladder resolveTier enforces", () => {
    const subs = read("../convex/subscriptions.ts");
    const block = subs.slice(
      subs.indexOf("export const getCurrentPlan"),
      subs.indexOf("Start a free trial for a new user"),
    );
    // A stored premium row whose expiry has passed must NOT read premium.
    expect(block).toContain("paidPlanActive");
    expect(block).toContain(': "free";');
  });

  it("the dashboard premium badge covers Inner Circle members", () => {
    expect(socialPage).toContain("currentPlan?.originalPlan === \"premium\"");
    const dash = read("../pages/Dashboard.tsx");
    expect(dash).toContain(
      'currentPlan?.plan === "premium" || !!currentPlan?.innerCircleActive',
    );
  });

  it("the sidebar acknowledges a running trial with days remaining", () => {
    const dash = read("../pages/Dashboard.tsx");
    expect(dash).toContain("Trial Plan ·");
    expect(dash).toContain("trialDaysRemaining");
  });
});

describe("connection status — the UI claims what is actually connected", () => {
  it("getConnectionStatus unions the Zernio lane with the legacy OAuth lane", () => {
    const block = socialConnections.slice(
      socialConnections.indexOf("export const getConnectionStatus"),
      socialConnections.indexOf("export const selectPage"),
    );
    expect(block).toContain('query("zernioAccounts")');
    expect(block).toContain('query("connectedAccounts")');
    expect(block).toContain("zernioHas");
  });

  it("both Zernio slots count (main = IG+FB, extra = TikTok)", () => {
    const block = socialConnections.slice(
      socialConnections.indexOf("export const getConnectionStatus"),
      socialConnections.indexOf("export const selectPage"),
    );
    // by_user index walk picks up both slots regardless of which key they
    // ride — pin that no slot filter sneaks back in.
    expect(block).not.toContain('slot === "main"');
    expect(block).not.toContain('slot === "extra"');
  });

  it("the connect page reads BOTH Zernio slots, not just the legacy field", () => {
    expect(socialPage).toContain("zernioConnection?.main?.accounts");
    expect(socialPage).toContain("zernioConnection?.extra?.accounts");
  });

  it("the success screen uses the union truth, not the lagging legacy status", () => {
    expect(socialPage).toContain("const isConnected = platformConnected(p);");
  });

  it("manual Post Now supports Zernio-connected accounts end to end", () => {
    // Backend: Zernio lane mutation with the same ownership pins
    expect(videoGallery).toContain("export const postVideoViaZernio = mutation(");
    const zBlock = videoGallery.slice(videoGallery.indexOf("export const postVideoViaZernio"));
    expect(zBlock).toContain("videoGalleryId: args.videoId");
    expect(zBlock).toContain("videoOwnerUserId: userId");
    expect(zBlock).toContain('status: "scheduled"');
    // Frontend: picker merges both lanes and dispatches by prefix
    expect(videoGalleryTab).toContain("postVideoViaZernio");
    expect(videoGalleryTab).toContain('startsWith("zernio:")');
  });

  it("the Zernio posting log reference is schema-legal", () => {
    // videoPostingLog.socialAccountId is optional connectedAccounts — a
    // zernioAccounts id must not fail the validator at insert time.
    expect(schema).toContain("socialAccountId: v.optional(v.id(\"connectedAccounts\"))");
  });
});
