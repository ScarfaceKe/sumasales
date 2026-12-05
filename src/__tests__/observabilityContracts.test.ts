import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Contract tests for the reel #2 + #3 security/observability wave:
 * 1. The Facebook webhook subscription GET never acknowledges an unconfigured
 *    "dev mode" (reel: open database rules / unsigned webhooks).
 * 2. Direct Meta OAuth cannot mint a placeholder-client_id popup — the lane
 *    is guarded server-side and the UI routes every platform through Zernio
 *    (reel: "you changed a field name, three integrations broke").
 * 3. Client crashes are reported first-party into the admin alert feed with
 *    dedup + caps (reel: "the user said it just stopped working").
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("webhook subscription endpoint (GET /webhook)", () => {
  it("never accepts a subscription when no secret is configured (fail-closed)", () => {
    const content = read("src/convex/http.ts");
    expect(content).not.toContain("dev mode — no verify token configured");
    expect(content).not.toContain("accept any token");
    // The success branch requires a configured expected token.
    expect(content).toContain("expectedToken && token && token === expectedToken");
    // And the refusal path exists with an explicit log for operators.
    expect(content).toContain("no FACEBOOK_VERIFY_TOKEN / FACEBOOK_APP_SECRET configured");
  });
});

describe("direct Meta OAuth lane (dead by design)", () => {
  it("no placeholder client_id remains anywhere in OAuth minting", () => {
    const content = read("src/convex/socialConnections.ts");
    expect(content).not.toContain("YOUR_FB_APP_ID");
  });

  it("beginOAuth fails loudly server-side when the Meta app id is absent", () => {
    const content = read("src/convex/socialConnections.ts");
    expect(content).toContain("if (!process.env.FACEBOOK_APP_ID)");
    expect(content).toContain("connect using your Zernio key instead");
  });

  it("the legacy static-state getOAuthUrl (state=forgery) is fully deleted", () => {
    const content = read("src/convex/socialConnections.ts");
    // The minted URLs must never embed a static guessable state again.
    expect(content).not.toMatch(/state=facebook&/);
    expect(content).not.toMatch(/state=instagram&/);
    expect(content).not.toContain("getOAuthUrl");
  });

  it("the connect UI routes every platform through Zernio (one lane, two cards)", () => {
    const content = read("src/components/SocialConnectionsPage.tsx");
    // All three platforms connect via the Zernio lane — the IG&FB card sets
    // slot "main" and the TikTok card sets slot "extra". The legacy OAuth
    // popup path is gone entirely.
    expect(content).toContain('setZernioSlot("main")');
    expect(content).toContain('setZernioSlot("extra")');
    expect(content).not.toContain("beginOAuth");
  });
});

describe("first-party client error reporting", () => {
  it("backend stores deduplicated client_error alerts with runaway caps", () => {
    const content = read("src/convex/clientErrorReports.ts");
    expect(content).toContain('"client_error"');
    expect(content).toContain("DEDUP_WINDOW_MS");
    expect(content).toContain("MAX_OPEN_PER_SESSION");
    expect(content).toContain("MAX_OPEN_GLOBAL");
    // Query strings are stripped before persisting (no tokens in DB).
    expect(content).toContain('split("?")[0]');
  });

  it("schema pins the client_error alert literal", () => {
    const content = read("src/convex/schema.ts");
    expect(content).toContain('v.literal("client_error")');
  });

  it("the reporter never throws and is installed before render", () => {
    const reporter = read("src/lib/clientErrorReporter.ts");
    expect(reporter).toContain("catch");
    expect(reporter).toContain("MIN_MS_BETWEEN_SENDS");
    const main = read("src/main.tsx");
    expect(main).toContain("installClientErrorReporter(convex");
  });

  it("both error boundaries phone home with component stacks", () => {
    expect(read("src/components/AppErrorBoundary.tsx")).toContain("reportErrorNow");
    expect(read("src/components/AdminRouteErrorBoundary.tsx")).toContain("reportErrorNow");
  });

  it("Sentry is a strict no-op without a DSN and privacy-masked with one", () => {
    const content = read("src/lib/sentry.ts");
    // No DSN → no init, zero network traffic.
    expect(content).toContain("if (!dsn || typeof window === " + '"undefined") return;');
    // Replay masks everything by default.
    expect(content).toContain("maskAllText: true");
    expect(content).toContain("maskAllInputs: true");
    // Errors always replay, background sessions are sampled.
    expect(content).toContain("replaysOnErrorSampleRate: 1.0");
    // Session id links a replay to its adminAlerts row.
    expect(content).toContain("error_session_id");
  });

  it("Sentry initializes before render in main.tsx", () => {
    const main = read("src/main.tsx");
    expect(main).toContain("initSentry()");
    const initIdx = main.indexOf("initSentry()");
    const renderIdx = main.indexOf("createRoot(");
    expect(initIdx).toBeGreaterThan(-1);
    expect(renderIdx).toBeGreaterThan(-1);
    expect(initIdx).toBeLessThan(renderIdx);
  });
});
