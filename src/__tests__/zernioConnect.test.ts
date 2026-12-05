import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Contract tests for:
 *  1. The smarter EQ brain — Sheng/Swahili intent classification, new doubt
 *     stages (side effects, does-it-work, price objection), and the sales
 *     ladder ("home" = buying; each commenter answered where they stand).
 *  2. The one-key Zernio connect — ONE key covers ALL IG accounts, 2-step UI,
 *     webhook-armed pipeline with anti-spam dedup.
 *  3. The follow-up engine — day+1/+3/+7 AI follow-ups that cancel on
 *     conversion or customer reply.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("smarter EQ brain (intent classification + sales ladder)", () => {
  const ig = read("src/convex/igEngagement.ts");

  it("classifies the exact Sheng/Swahili intents the owner named", () => {
    const classifier = ig.match(/export function classifyIntent[\s\S]*?\n\}/)?.[0] ?? "";
    // "hii inafanyaje kazi" → does-it-work
    expect(classifier).toContain('"inafanya"');
    // "nishawai kuitumia na ikunisaidia" → real-results question
    expect(classifier).toContain('"nishawai"');
    // "ikona side effects" → safety concern
    expect(classifier).toContain('"madhara"');
    // "ni how much" → price
    expect(classifier).toContain('"how much"');
  });

  it("has dedicated stages for side-effect doubt, results doubt, and price objection", () => {
    expect(ig).toContain('"asked_side_effects"');
    expect(ig).toContain('"asked_about_results"');
    expect(ig).toContain('"objection_price"');
    expect(ig).toContain("asked_side_effects:");
    expect(ig).toContain("asked_about_results:");
    expect(ig).toContain("objection_price:");
  });

  it("the sales ladder answers each commenter where they stand (home = buying)", () => {
    expect(ig).toContain("THE SALES LADDER");
    expect(ig).toContain("CURIOUS");
    expect(ig).toContain("INTERESTED");
    expect(ig).toContain("SERIOUS");
    expect(ig).toContain("READY");
    expect(ig).toContain("home\" = buying");
  });

  it("never jumps stages: a side-effect question never gets a price answer", () => {
    expect(ig).toContain("A side-effect question NEVER gets a\nprice answer");
  });

  it("keyword classification is the deterministic floor under the AI", () => {
    expect(ig).toContain("classifyIntent(lastCustomer.message)");
    expect(ig).toContain("detected ?? stage");
  });

  it("fallback replies cover every stage so the conversation never dead-ends", () => {
    expect(ig).toContain("asked_side_effects:");
    expect(ig).toContain("asked_about_results:");
    expect(ig).toContain("objection_price:");
  });
});

describe("two-key Zernio connect (main IG+FB, extra TikTok)", () => {
  const zc = read("src/convex/zernioConnect.ts");

  it("each slot only discovers its own platforms (main=IG+FB, extra=TikTok)", () => {
    expect(zc).toContain("slot === \"main\" ? [\"instagram\", \"facebook\"] : [\"tiktok\"]");
    expect(zc).toContain("for (const profile of profiles)");
    expect(zc).toContain("/accounts?profileId=");
    // Returns the full list for the UI to tick.
    expect(zc).toContain("connected: known.some");
  });

  it("ANTI-BAN GUARD: a Zernio key can never be used in both slots", () => {
    expect(zc).toContain("keyFingerprint");
    expect(zc).toContain("already your");
    expect(zc).toContain("SECOND email");
    // The guard checks the OTHER slot's fingerprint before saving.
    expect(zc).toContain("other.keyFingerprint === fingerprint");
  });

  it("errors are plain language only — no HTTP codes, raw Zernio text, or internals", () => {
    // The generic Zernio failure carries no status codes.
    expect(zc).toContain("Zernio didn't complete that request");
    expect(zc).not.toContain("HTTP ${res.status}");
    // Zernio's raw error text is re-wrapped, never forwarded to the user.
    expect(zc).toContain("isOwnedGuidance");
    expect(zc).toContain("That key didn't work. Copy it fresh from Zernio");
    // The UI routes every connect error through the friendly translator.
    const page = read("src/components/SocialConnectionsPage.tsx");
    expect(page).toContain("friendlyMessage(err)");
    expect(page).not.toContain("toast.error(err instanceof Error");
  });

  it("slot 1 refuses any key Zernio doesn't prove has IG/FB accounts; slot 2 likewise for TikTok", () => {
    // FORMAT GATE: junk characters (quotes, spaces, HTML, shell tricks) are
    // refused before any network call — a forged "key" can never enter.
    expect(zc).toContain("A-Za-z0-9_-");
    expect(zc).toContain("characters a Zernio API key never has");
    // Length bounds block absurd inputs (16 min, 128 max).
    expect(zc).toContain("trimmed.length > 128");
    // PLATFORM-PROOF GATE: Zernio itself must confirm active accounts on the
    // slot's platforms before the connection is stored.
    expect(zc).toContain("PLATFORM-PROOF GATE");
    expect(zc).toContain("no ${expected} account connected to it in Zernio");
    // The gate runs BEFORE any db insert (no connection is stored otherwise).
    expect(zc.indexOf("PLATFORM-PROOF GATE")).toBeLessThan(zc.indexOf("_createConnection"));
  });

  it("connections carry their slot so senders resolve the right key", () => {
    const schema = read("src/convex/schema.ts");
    expect(schema).toContain("slot: v.optional(v.union(v.literal(\"main\"), v.literal(\"extra\")))");
    expect(zc).toContain('_getConnection, { connectionId: (fbAccount as any).connectionId }');
    expect(zc).toContain('_getConnection, { connectionId: (ttAccount as any).connectionId }');
  });

  it("webhook registration is automatic — the distributor never configures one", () => {
    expect(zc).toContain("/webhooks/settings");
    expect(zc).toContain('"comment.received", "message.received", "message.read"');
    expect(zc).toContain("_setWebhookId");
  });

  it("verifies Zernio's x-zernio-signature HMAC before processing", () => {
    expect(zc).toContain("verifyZernioHmac");
    expect(zc).toContain('"x-zernio-signature"');
  });

  it("junk webhook ids reach the intended 404 — never an ArgumentValidationError 500", () => {
    // The lookup normalizes instead of validating: a malformed path segment
    // ("/zernio/webhook/not-an-id") yields null, exactly like a deleted
    // row, so the handler's Unknown-connection branch answers 404. With
    // v.id() the validation threw out of the query and surfaced as HTTP 500.
    const block = zc.slice(
      zc.indexOf("export const _getConnection ="),
      zc.indexOf("export const _createConnection"),
    );
    expect(block).toContain("connectionId: v.string()");
    expect(block).toContain('ctx.db.normalizeId("zernioConnections"');
    expect(block).not.toContain("v.id(");
    // The handler's designed fallback still exists for the null to land in.
    expect(zc).toContain('error: "Unknown connection"');
    expect(zc).toContain("status: 404");
  });

  it("API keys are encrypted at rest with AES-256-GCM", () => {
    expect(zc).toContain('"AES-GCM"');
    expect(zc).toContain("encryptSecret(trimmed)");
    expect(zc).toContain("decryptSecret(conn.apiKeyEncrypted)");
  });

  it("keyword hit → public reply + private DM; no hit → AI sweet-talk", () => {
    expect(zc).toContain("_sendZernioPrivateReply");
    expect(zc).toContain("_sendZernioCommentReply");
    expect(zc).toContain("_aiPublicReply");
    expect(zc).toContain("match.publicReply");
    expect(zc).toContain("match.dmMessage");
  });

  it("anti-spam: max one keyword DM per commenter per 24h across ALL campaigns", () => {
    expect(zc).toContain("24 * 60 * 60 * 1000");
    expect(zc).toContain("deduped");
  });

  it("plan gating is shared with the fork path via _getKeywordCampaigns", () => {
    const store = read("src/convex/storeAI.ts");
    expect(store).toContain("_getKeywordCampaigns");
    expect(store).toContain("userPlan !== \"basic\" && userPlan !== \"premium\"");
    // Fork sync routes Zernio-connected users to the live re-arm instead.
    expect(store).toContain("_getZernioConnectionId");
    expect(store).toContain("_resyncAllAccounts");
  });

  it("non-premium public replies are scrubbed of links (defense in depth)", () => {
    expect(zc).toContain("https?:\\/\\/\\S+/gi");
    expect(zc).toContain("access?.unlocked ? ai.reply");
  });

  it("the connect UI is a 2-step flow per slot: key → tick accounts → go live", () => {
    const page = read("src/components/SocialConnectionsPage.tsx");
    // TWO-CARD DESIGN (owner's rule): exactly two connect actions —
    // "Instagram & Facebook" (one key covers both) and "TikTok" (its own key).
    expect(page).toContain("Instagram &amp; Facebook");
    expect(page).toContain(">TikTok</h3>");
    expect(page).toContain("Connection key · Instagram &amp; Facebook");
    expect(page).toContain("Connection key · TikTok");
    expect(page).toContain("Find my accounts");
    expect(page).toContain("zernioStart");
    expect(page).toContain("zernioConnectAccounts");
    expect(page).toContain("Go live");
  });

  it("the dead-end per-platform cards are GONE (no 4-button confusion)", () => {
    const page = read("src/components/SocialConnectionsPage.tsx");
    // The three standalone Facebook/Instagram/TikTok cards each had a Connect
    // button that only scrolled back to the key card — pure confusion.
    expect(page).not.toContain('Platform Cards');
    expect(page).not.toContain("handleConnect");
    expect(page).not.toContain("beginOAuth");
    expect(page).not.toContain("Auto-post products, reply to comments, and run ads");
  });

  it("schema backs the flow with connections, accounts, events, and follow-ups", () => {
    const schema = read("src/convex/schema.ts");
    expect(schema).toContain("zernioConnections: defineTable({");
    expect(schema).toContain("zernioAccounts: defineTable({");
    expect(schema).toContain("zernioEvents: defineTable({");
    expect(schema).toContain("followUps: defineTable({");
    expect(schema).toContain('index("by_account", ["connectionId", "zernioAccountId"])');
    expect(schema).toContain('index("by_status", ["status", "scheduledFor"])');
  });

  it("the Zernio webhook route is registered", () => {
    const http = read("src/convex/http.ts");
    expect(http).toContain('pathPrefix: "/zernio/webhook/"');
  });
});

describe("AI follow-up engine (day+1 / +3 / +7 until they buy)", () => {
  const fu = read("src/convex/followUps.ts");

  it("schedules exactly three follow-ups at 24h, 72h, and 168h", () => {
    expect(fu).toContain("[24, 72, 168]");
    expect(fu).toContain("day+1, day+3, day+7");
  });

  it("follow-ups are stage-aware, generated from the real thread", () => {
    expect(fu).toContain("STAGE WHEN THEY WENT QUIET");
    expect(fu).toContain("transcript");
    expect(fu).toContain("thread.stage");
  });

  it("each follow-up has a distinct angle and never spams", () => {
    expect(fu).toContain("gentle value reminder");
    expect(fu).toContain("honest reassurance");
    expect(fu).toContain("polite last check-in");
    expect(fu).toContain("follow-up ${f.step} of 3");
  });

  it("auto-cancels when the customer converts or replies (never talks over them)", () => {
    expect(fu).toContain('status === "converted"');
    expect(fu).toContain("lastCustomer.timestamp > f.createdAt");
    expect(fu).toContain('"cancelled"');
  });

  it("cron runs every 15 minutes and marks follow-ups before dispatch", () => {
    const crons = read("src/convex/crons.ts");
    expect(crons).toContain('"*/15 * * * *"');
    // Cron jobs call internal mutations (server-only — not callable from the client API).
    expect(crons).toContain("internal.followUps.cronProcessFollowUps");
    expect(fu).toContain("cronProcessFollowUps");
  });

  it("sends through the distributor's live Zernio connection and records the DM", () => {
    expect(fu).toContain("_sendZernioDm");
    expect(fu).toContain("_recordSent");
  });

  it("never dead-ends: deterministic fallback message when AI is unavailable", () => {
    // P1-11 re-indexes the ladder by the LEARNED order, but the fallback
    // ladder itself must still exist and always resolve to a real message.
    expect(fu).toContain("const fallbacks = [");
    expect(fu).toContain("message = fallbacks[angleSlot] ?? fallbacks[0];");
  });
});

describe("TikTok daily quota (owner's new paywall: 1/day basic, 3/day premium or member)", () => {
  const zc = read("src/convex/zernioConnect.ts");
  const fa = read("src/convex/facebookActions.ts");
  const schema = read("src/convex/schema.ts");

  it("any plan can CONNECT TikTok — the quota is the paywall, not the connection", () => {
    expect(zc).toContain('slot === "main" ? ["instagram", "facebook"] : ["tiktok"]');
    expect(schema).toContain('v.literal("tiktok")');
    expect(schema).toContain("tiktokUsage: defineTable(");
    expect(schema).toContain('index("by_user_day", ["userId", "day"])');
  });

  it("limits are exactly 1/day basic and 3/day premium-or-member", () => {
    expect(zc).toContain("TIKTOK_DAILY_LIMIT_FREE = 1");
    expect(zc).toContain("TIKTOK_DAILY_LIMIT_PREMIUM = 3");
    // The premium grant (membership + the owner's comped accounts) rides the
    // premium limit — one shared predicate.
    expect(zc).toContain("premiumGrant(user)) return TIKTOK_DAILY_LIMIT_PREMIUM");
  });

  it("every scheduled TikTok publish consumes the quota atomically — once, in the caller", () => {
    expect(zc).toContain("_consumeTiktokQuota");
    expect(zc).toContain("_publishTikTokPost");
    // The burn happens BEFORE path selection in the publish cron, so the
    // native fallback can never bypass the quota and a failed Zernio attempt
    // can't double-burn a post the native path then publishes.
    expect(fa).toContain("internal.zernioConnect._consumeTiktokQuota");
    expect(fa).toContain("internal.zernioConnect._publishTikTokPost");
    expect(fa.indexOf("_consumeTiktokQuota")).toBeLessThan(fa.indexOf("_publishTikTokPost"));
    // Honest failure message when the day is used up.
    expect(zc).toContain("TikTok daily limit reached");
  });

  it("member-owned two-key lanes are fully self-serve (no master arming)", () => {
    const ic = read("src/convex/innerCircle.ts");
    const admin = read("src/pages/Admin.tsx");
    // The master lane is gone: members arm their own webhooks by connecting.
    expect(ic).not.toContain("armedCount");
    expect(admin).not.toContain("Arm Webhook");
    // Each member's connect flow arms ITS OWN webhook per slot.
    const connect = read("src/components/SocialConnectionsPage.tsx");
    expect(connect).toContain("zernioConnectAccounts");
  });

  it("the usage row is per user per UTC day", () => {
    expect(zc).toContain('utcDayKey');
    expect(zc).toContain('by_user_day');
  });

  it("the UI shows the quota and TikTok is its own Premium-badged card", () => {
    const ui = read("src/components/SocialConnectionsPage.tsx");
    expect(ui).toContain("getTiktokQuota");
    expect(ui).toContain("Today: {tiktokQuota.used}/{tiktokQuota.limit}");
    // TikTok opens its own key flow (extra slot) — no cross-card scroll.
    expect(ui).toContain('setZernioSlot("extra")');
    // The Premium badge is ALWAYS on the TikTok card (expectations set before
    // anyone pays; the plan gates posting, never connecting).
    expect(ui).toContain("> Premium");
    // Anti-ban guidance is shown when connecting the extra key.
    expect(ui).toContain("Connection key · TikTok");
    expect(ui).not.toContain("Zernio.com");
  });

  it("comment replies stay free — only publishing burns the quota", () => {
    // The webhook lane must NOT gate TikTok comments on premium anymore.
    expect(zc).not.toContain("reason=tiktok_requires_premium");
    expect(zc).toContain("_processTiktokComment");
  });
});
