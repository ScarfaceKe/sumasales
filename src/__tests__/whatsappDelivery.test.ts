import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * WHATSAPP DELIVERY CONTRACTS.
 *
 * The router (src/convex/waRouter.ts) is the single WhatsApp egress point
 * and the Baileys bridge (worker/whatsapp-bridge.mjs) is its ONLY channel —
 * Twilio has been fully removed (owner's cost rule). The bridge holds the
 * WhatsApp Web session with anti-ban guardrails. These tests lock the
 * contracts that keep the business number safe and notifications honest:
 * a failed send is REPORTED, never silently paid for on a fallback.
 */

const router = readFileSync(resolve(__dirname, "../convex/waRouter.ts"), "utf8");
const bridge = readFileSync(resolve(__dirname, "../../worker/whatsapp-bridge.mjs"), "utf8");
const gitignore = readFileSync(resolve(__dirname, "../../.gitignore"), "utf8");
const digestBuilder = readFileSync(resolve(__dirname, "../convex/commentConversation.ts"), "utf8");

describe("waRouter (Convex egress — Baileys only)", () => {
  it("sendWhatsApp is internal-only — the business number can never be spammed by third parties", () => {
    expect(router).toContain("export const sendWhatsApp = internalAction(");
    expect(router).not.toContain("export const sendWhatsApp = action(");
  });

  it("sends through the Baileys bridge with the shared secret", () => {
    expect(router).toContain("WA_BRIDGE_URL");
    expect(router).toContain("WA_SHARED_SECRET");
    expect(router).toContain("/send");
    expect(router).toContain('"X-WA-Secret"');
  });

  it("Twilio is GONE — no fallback channel anywhere in the router", () => {
    expect(router).not.toContain("twilio");
    expect(router).not.toContain("Twilio");
  });

  it("an unconfigured bridge is an honest failure, not a silent drop", () => {
    expect(router).toContain("bridge not configured");
  });

  it("a failed send reports ok:false with the reason — it never throws into the cron", () => {
    expect(router).toContain('via: "none"');
    expect(router).toContain("bridge unreachable:");
    expect(router).toContain("bridge refused:");
  });

  it("the router never mentions a per-message paid channel again", () => {
    expect(router).not.toContain("forceTwilio");
  });

  it("bridgeHealth never throws and reports configured/paired/queue", () => {
    expect(router).toContain("export const bridgeHealth = action(");
    expect(router).toContain("configured: false");
    expect(router).toContain("paired: !!data.paired");
  });
});

describe("whatsapp-bridge (anti-ban guardrails)", () => {
  it("guards every endpoint with the shared secret", () => {
    expect(bridge).toContain("x-wa-secret");
    expect(bridge).toContain("authGuard");
    // /qr has its own inline guard since it serves an image.
    expect(bridge).toContain('req.header("x-wa-secret")');
  });

  it("enforces the hourly token bucket and human-like randomized gaps", () => {
    expect(bridge).toContain("MAX_SENDS_PER_HOUR = 120");
    expect(bridge).toContain("MIN_GAP_MS");
    expect(bridge).toContain("MAX_GAP_MS");
    expect(bridge).toContain("bucket -= 1");
  });

  it("sheds load instead of bursting (queue cap, one message on the wire)", () => {
    expect(bridge).toContain("QUEUE_MAX = 500");
    expect(bridge).toContain("queue full");
  });

  it("waits for connection warm-up before the first send", () => {
    expect(bridge).toContain("WARMUP_MS");
    expect(bridge).toContain("Date.now() - openSince < WARMUP_MS");
  });

  it("dedupes identical pending jobs so cron retries cannot double-DM a distributor", () => {
    expect(bridge).toContain("deduped: true");
    expect(bridge).toMatch(/queue\.some\(\(j\) => j\.jid === jid && j\.text ===/);
  });

  it("rejects invalid phone numbers instead of poisoning the session", () => {
    expect(bridge).toContain("if (intl.length < 7 || intl.length > 15) return null;");
    expect(bridge).toContain("invalid phone");
  });

  it("never advertises presence and refuses to send on a logged-out session", () => {
    expect(bridge).toContain("markOnlineOnConnect: false");
    expect(bridge).toContain("DisconnectReason.loggedOut");
    expect(bridge).toContain("re-pair required");
  });

  it("caps message length and persists the session to a git-ignored dir", () => {
    expect(bridge).toContain("3800");
    expect(bridge).toContain("wa-session");
    expect(gitignore).toContain("wa-session/");
  });

  it("truncates over-long bodies ONCE in the router — the bridge never 400s a digest", () => {
    expect(router).toContain("3800 - footer.length");
    expect(router).toContain("BRIGHTER LIFE, BETTER FUTURE");
    expect(router).toContain("text: body");
    expect(router).toContain("body,");
    // The digest builder reserves room for the footer instead of slicing it off.
    expect(digestBuilder).toContain("3800 - brandFooter().length");
  });
});

describe("all WhatsApp senders route through the router", () => {
  // The digested-only engagement files (igEngagement,
  // tiktokEngagement, storeAI) no longer send WhatsApp directly — per the
  // owner's one-message rule their events fold into the leads.ts digest.
  const senders = [
    "leads.ts",
    "smartRecommendations.ts",
    "subscriptionGuardian.ts",
    "subscriptions.ts",
    "dosageCompliance.ts",
  ];

  const allSenderModules = [...senders, "igEngagement.ts", "tiktokEngagement.ts", "storeAI.ts"];

  it.each(allSenderModules)("convex/%s has no direct Twilio call", (file) => {
    const src = readFileSync(resolve(__dirname, "../convex", file), "utf8");
    expect(src).not.toContain("api.twilio.sendWhatsAppMessage");
    expect(src.toLowerCase()).not.toContain("twilio");
  });

  it.each(senders)("convex/%s routes its sends through the router", (file) => {
    const src = readFileSync(resolve(__dirname, "../convex", file), "utf8");
    // Direct router calls OR the Mini AI tier-guarded send (which schedules
    // internal.waRouter.sendWhatsApp on the caller's behalf) both satisfy
    // the single-channel rule.
    const routedDirectly = src.includes("waRouter.sendWhatsApp");
    const routedViaMiniAi = src.includes("internal.miniAi.sendForAgent");
    expect(routedDirectly || routedViaMiniAi).toBe(true);
  });
});

describe("twilio is fully deleted from the project", () => {
  it("the twilio module and test panel are gone", () => {
    const admin = readFileSync(resolve(__dirname, "../pages/Admin.tsx"), "utf8");
    expect(admin.toLowerCase()).not.toContain("twilio");
    expect(() => readFileSync(resolve(__dirname, "../convex/twilio.ts"), "utf8")).toThrow();
  });

  it("package.json no longer depends on twilio", () => {
    const pkg = readFileSync(resolve(__dirname, "../../package.json"), "utf8");
    expect(pkg).not.toContain('"twilio"');
  });
});
