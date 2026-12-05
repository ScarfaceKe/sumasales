import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Contract tests for the premium-only store lock + AI store generation +
 * OpenReply campaign-sync layer (storeAI.ts and its wiring).
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("store lock (premium-only rule)", () => {
  const content = read("src/convex/storeAI.ts");

  it("locks the store for trial, basic, and free plans", () => {
    expect(content).toContain('"trial_basic_only"');
    expect(content).toContain('"basic_no_store"');
    expect(content).toContain('"free_no_store"');
  });

  it("unlocks ONLY for an active paid premium subscription", () => {
    expect(content).toContain('isSubscriptionActive && plan === "premium"');
  });

  it("locked storefronts never leak products or links", () => {
    // products are only fetched when access.unlocked, and always from the
    // distributor's live rotation (never a locked shop leaking a catalogue)
    expect(content.match(/if \(access\.unlocked\) \{[\s\S]{0,220}?for \(const pid of await storefrontProductIds\(ctx, store\)\)/g)).toHaveLength(2);
    // Every other product walk reads the live rotation too — the mirror array
    // is only a fallback for an account that has not chosen yet.
    expect(content).not.toMatch(/for \(const pid of store\.selectedProducts/);
    // locked shape carries no storeUrl / no whatsapp
    expect(content).toContain("storeDescription: undefined");
  });

  it("has a session-authenticated access helper for the dashboard", () => {
    expect(content).toContain("export const getMyStoreAccess = query({");
    expect(content).toContain("getAuthUserId(ctx)");
  });
});

describe("AI store generation", () => {
  const content = read("src/convex/storeAI.ts");

  it("generates tagline, hero line, and per-product blurbs", () => {
    expect(content).toContain("aiTagline");
    expect(content).toContain("aiHeroLine");
    expect(content).toContain("aiProductBlurbs");
  });

  it("falls back to template content when AI is unavailable (never dead-ends)", () => {
    expect(content).toMatch(/catch \(err\)/);
    expect(content).toContain('let source: "ai" | "template" = "template"');
    expect(content).toContain("Genuine BF Suma supplements, delivered to your door.");
  });

  it("enforces wellness-compliance in the AI prompt", () => {
    expect(content).toContain("never claim to cure/treat disease");
  });

  it("is scheduled automatically when a new store is created at profile setup", () => {
    const users = read("src/convex/users.ts");
    expect(users).toContain("internal.storeAI._scheduleGenerationForUser");
  });
});

describe("OpenReply campaign sync (selected products only)", () => {
  const content = read("src/convex/storeAI.ts");

  it("builds campaigns ONLY from the distributor's selected products", () => {
    // …read from the live rotation (the array the shop itself reads)
    expect(content).toContain("const rotation = await storefrontProductIds(ctx, store);");
    expect(content).toContain("for (const pid of rotation)");
    expect(content).toContain("key: `product-${pid}`");
  });

  it("campaign DMs carry product knowledge, with dosage from the VERIFIED table", () => {
    expect(content).toContain("function buildProductDm");
    expect(content).toContain("*Benefits:*");
    expect(content).toContain("*How to take:*");
    expect(content).toContain("*Please note:*");
    // Dosage and safety resolve through the verified table. This DM is SENT
    // verbatim with no model in the loop, so a row-sourced dose would reach a
    // customer as an instruction — see noUnverifiedDosage.test.ts.
    expect(content).toContain('import { getQuotableKnowledge } from "./verifiedKnowledge"');
    expect(content).toContain("getQuotableKnowledge(p.name, p)");
    // The unverified row fields must not be interpolated any more.
    expect(content).not.toContain("${p.dosage}");
    expect(content).not.toContain("${p.whenToUse}");
    // Unverified products get an honest pointer to the distributor instead.
    expect(content).toContain("we'll confirm before you take it");
  });

  it("store link ships ONLY when the store is unlocked (premium)", () => {
    expect(content).toContain("publicAppUrl()}/store/${store.storeSlug}");
    // Store button is behind the same storeUrl guard as the message text —
    // and buildProductDm only appends the store line for unlocked stores.
    expect(content).toContain("...(storeUrl ? [{ label:");
    expect(content).toContain("if (storeUrl) lines.push");
  });

  it("campaigns are deactivated while the store is locked", () => {
    expect(content).toContain("storeLocked: !access.unlocked");
  });

  it("3-tier plan machine: free plans NEVER get campaigns (posting only)", () => {
    expect(content).toContain('userPlan !== "basic" && userPlan !== "premium"');
    expect(content).toContain("return null; // free/trial: posting only");
  });

  it("paid plans run campaigns; only the store link is premium-locked", () => {
    expect(content).toContain("dmMode: userPlan === \"premium\" ? \"whatsapp_and_store\" : \"whatsapp_only\"");
    expect(content).toContain("active: true");
  });

  it("WhatsApp link ships in paid DMs (product, catalog, and close campaigns)", () => {
    expect(content).toContain('"💬 Chat on WhatsApp"');
    expect(content).toContain('"💬 WhatsApp us now"');
    expect(content).toContain("wa.me/");
  });

  it("fork events can resolve the distributor by Instagram handle", () => {
    expect(content).toContain("_getUserByInstagram");
  });

  it("syncs to the fork endpoint with a shared secret, and skips gracefully when unconfigured", () => {
    expect(content).toContain("/internal/campaigns/sync");
    expect(content).toContain("X-Sync-Secret");
    expect(content).toContain('"not_configured"');
  });

  it("re-syncs on Instagram connect AND on disconnect", () => {
    const social = read("src/convex/socialConnections.ts");
    expect(social).toContain("internal.storeAI.syncOpenReplyCampaigns");
    expect(social).toContain('account.platform === "instagram"');
  });

  it("re-syncs on payment approval and on expiry/trial-end", () => {
    const subs = read("src/convex/subscriptions.ts");
    const syncCount = subs.split("internal.storeAI.syncOpenReplyCampaigns").length - 1;
    expect(syncCount).toBeGreaterThanOrEqual(3);
  });
});

describe("interested-customer webhook", () => {
  const content = read("src/convex/storeAI.ts");

  it("verifies HMAC signatures before processing events", () => {
    expect(content).toContain("verifyHmac");
    expect(content).toContain("X-OpenReply-Signature");
    expect(content).toMatch(/status: 401/);
  });

  it("turns phone captures into ready leads and DM-sends into interested leads", () => {
    expect(content).toContain('"lead.phone_captured"');
    expect(content).toContain('"dm.sent"');
    expect(content).toMatch(/hasPhone \? "ready" : "interested"/);
  });

  it("phone/DM events are reported in the 3-hour digest, never pinged instantly", () => {
    // Owner's one-message rule: the digest (leads.ts) is the only channel.
    expect(content).toContain("NO instant WhatsApp pings");
    expect(content).not.toContain("waRouter.sendWhatsApp");
  });

  it("is registered as a POST route", () => {
    const http = read("src/convex/http.ts");
    expect(http).toContain('path: "/openreply/webhook"');
    expect(http).toContain("handleOpenReplyWebhook");
  });
});

describe("fork patch files", () => {
  it("campaign-sync endpoint doc + code exist", () => {
    expect(existsSync(resolve(root, "docs/openreply-integration/README.md"))).toBe(true);
    expect(existsSync(resolve(root, "docs/openreply-integration/campaign-sync/route.ts"))).toBe(true);
    expect(existsSync(resolve(root, "docs/openreply-integration/campaign-sync/sumasales-events.ts"))).toBe(true);
  });

  it("fork endpoint validates the shared secret and deactivates stale campaigns", () => {
    const route = read("docs/openreply-integration/campaign-sync/route.ts");
    expect(route).toContain("SUMASALES_SYNC_SECRET");
    expect(route).toContain("isActive: false");
    expect(route).toContain("safeParse");
  });

  it("fork event helper extracts Kenyan phone numbers and is fire-and-forget", () => {
    const helper = read("docs/openreply-integration/campaign-sync/sumasales-events.ts");
    expect(helper).toContain("extractKenyanPhone");
    expect(helper).toContain("createHmac");
    expect(helper).toContain("+?254|0)(7|1)");
  });
});

describe("MiniStore locked experience", () => {
  it("renders a branded locked state instead of products for non-premium stores", () => {
    const page = read("src/pages/MiniStore.tsx");
    expect(page).toContain("(store as any).locked");
    expect(page).toContain("Opening soon");
    expect(page).toContain("Temporarily closed");
    expect(page).toContain("api.storeAI.getPublicStoreByUsername");
    expect(page).toContain("api.storeAI.getPublicStoreBySlug");
  });
});
