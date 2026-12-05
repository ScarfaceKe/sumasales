import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Contract tests for the mandatory store-link lock + AI interest engine:
 * - premium-only store links in posts, comment replies, and DMs
 * - natural sweet-talk reply generation with stage + interest scoring
 * - 3-hour WhatsApp interest reports for ALL plans
 * - per-product WhatsApp order messages on the storefront
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("mandatory store-link lock (premium only)", () => {
  it("post captions are scrubbed at creation AND at publish time for non-premium", () => {
    const posts = read("src/convex/posts.ts");
    // posts.ts: caption scrub at creation (create + the published-insert path)
    expect(posts.match(/scrubStoreLinks/g)?.length).toBeGreaterThanOrEqual(3);
    expect(posts).toContain("MANDATORY PLAN GATE");
    // The publisher is the LAST line of defense: stored captions written while
    // premium must still be scrubbed at publish time after a downgrade.
    const publisher = read("src/convex/facebookActions.ts");
    expect(publisher).toContain('scrubStoreLinks(post.caption)');
    expect(publisher).toContain('scrubStoreLinks(message)');
    expect(publisher).toContain('tier !== "premium"');
  });

  it("AI comment replies are plan-gated and double-scrubbed for non-premium", () => {
    const ig = read("src/convex/igEngagement.ts");
    expect(ig).toContain("internal.storeAI.getStoreAccess");
    expect(ig).toContain("scrubStoreLinks(ai.reply).caption");
    expect(ig).toContain("storeUnlocked");
    // The AI prompt itself forbids links for non-premium.
    expect(ig).toContain("STORE LINK POLICY");
    expect(ig).toContain("NOT premium");
  });

  it("sync payload omits the store link when locked; free plans get no campaigns at all", () => {
    const store = read("src/convex/storeAI.ts");
    // Store link is only ever built when the store is unlocked (premium).
    expect(store).toContain("storeUrl = access.unlocked");
    // 3-tier plan machine: free/trial → no campaigns (null payload).
    expect(store).toContain('userPlan !== "basic" && userPlan !== "premium"');
    expect(store).toContain("storeLocked: !access.unlocked");
  });

  it("the fork must also scrub URLs when the account's store is locked", () => {
    const helper = read("docs/openreply-integration/campaign-sync/sumasales-events.ts");
    expect(helper).toContain("scrubStoreUrls");
    expect(helper).toContain("/store\\/[^\\s)]*/gi");
  });
});

describe("AI interest engine (sweet-talk)", () => {
  const ig = read("src/convex/igEngagement.ts");

  it("moves one stage at a time through the full buying journey", () => {
    expect(ig).toContain('"asked_price"');
    expect(ig).toContain('"asked_benefits"');
    expect(ig).toContain('"asked_how_to_take"');
    expect(ig).toContain('"asked_availability"');
    expect(ig).toContain('"asked_offer"');
    expect(ig).toContain('"phone_shared"');
  });

  it("enforces natural human tone (never AI-ish, never spammy)", () => {
    expect(ig).toContain("NEVER sound like a bot");
    // OWNER'S RULE UPDATE: the old "One short reply per turn" cap is gone —
    // reply length now MIRRORS the comment (long comment → long reply,
    // short comment → short reply), so the pin holds the new contract.
    expect(ig).toContain("THEIR LENGTH, MIRRORED");
    expect(ig).toContain("THEIR LANGUAGE, THEIR VIBE");
    expect(ig).toContain("Match the commenter's language");
  });

  it("persuades for the phone number at the offer stage", () => {
    expect(ig).toContain("Subtly steer toward getting their phone number");
    expect(ig).toContain("share your number");
  });

  it("scores interest 0-100 with stage-based calibration", () => {
    expect(ig).toMatch(/price question ≈ 40-55/);
    expect(ig).toMatch(/sharing phone number ≈ 90\+/);
  });

  it("never dead-ends: stage-aware fallback replies when AI is unavailable", () => {
    expect(ig).toContain("Deterministic fallback");
    // The active stage is the detected intent floor (classifyIntent), not just
    // the stored stage — fallbacks must respect what the commenter actually said.
    expect(ig).toContain("fallbacks[activeStage]");
  });

  it("detects Kenyan phone numbers and Kenyan locations from comments", () => {
    expect(ig).toContain("extractKenyanPhone");
    expect(ig).toContain("nairobi|mombasa|kisumu");
  });

  it("persists threads per commenter so replies continue from the exact stage", () => {
    expect(ig).toContain("_getThread");
    expect(ig).toContain("_createThread");
    expect(ig).toContain("_updateThread");
  });
});

describe("3-hour WhatsApp interest reports (merged digest)", () => {
  const leads = read("src/convex/leads.ts");
  const conv = read("src/convex/commentConversation.ts");

  it("the merged digest cron runs every 3 hours", () => {
    const crons = read("src/convex/crons.ts");
    expect(crons).toContain('"10 */3 * * *"');
    // Cron jobs call internal mutations (server-only — not callable from the client API).
    expect(crons).toContain("internal.leads.cronSendLeadBatches");
  });

  it("AI conversations render as plain-English tiers (no bare interest %)", () => {
    expect(conv).toContain("CHATS YOUR AI IS HANDLING — VERY INTERESTED");
    expect(conv).toContain("CHATS YOUR AI IS HANDLING — INTERESTED, STILL DECIDING");
    expect(conv).toContain("CHATS YOUR AI IS HANDLING — JUST CURIOUS");
    // Owner's rule: percentages never appear naked — the meaning must be
    // readable by a 55-year-old at a glance.
    expect(conv).not.toMatch(/\*\d+%\*/);
  });

  it("report lines carry name, product, interest %, stage, location, phone", () => {
    expect(conv).toContain("commenterName");
    expect(conv).toContain("📍");
    expect(conv).toContain("📱");
    expect(leads).toContain("interestScore");
  });

  it("phone captures are digest-reported, never pinged instantly", () => {
    const ig = read("src/convex/igEngagement.ts");
    expect(ig).toContain("NO instant WhatsApp pings");
    expect(ig).not.toContain("waRouter.sendWhatsApp");
  });

  it("paid plans only — free users never receive the digest", () => {
    expect(leads).toContain("PAID ONLY");
    // The gate now `return`s from the per-user closure (handleOne) instead
    // of `continue`-ing the loop — same rule: no isPaid, no digest.
    expect(leads).toContain("if (!isPaid) return;");
  });
});

describe("per-product WhatsApp order flow", () => {
  it("Order Now builds the WhatsApp message from THAT product's name", () => {
    const mini = read("src/convex/miniStore.ts");
    expect(mini).toContain("I'm interested in ordering ${args.productName}");
    // The link itself is built by the ONE WhatsApp resolver (store number,
    // then signup number, normalised to 254…) instead of a digits-only wa.me
    // string that could point at nobody.
    expect(mini).toContain("whatsappChatUrl(");
    expect(mini).toContain("resolveWhatsappDigits(");
  });
});

describe("schema supports the engine", () => {
  it("leads carry AI interest score + stage", () => {
    const schema = read("src/convex/schema.ts");
    expect(schema).toMatch(/interestScore: v\.optional\(v\.number\(\)\)/);
    expect(schema).toContain("interestStage");
  });

  it("igInterestThreads table exists with commenter index", () => {
    const schema = read("src/convex/schema.ts");
    expect(schema).toContain("igInterestThreads: defineTable({");
    expect(schema).toContain('index("by_commenter", ["userId", "commenterId"])');
  });

  it("the /openreply/comment webhook route is registered", () => {
    const http = read("src/convex/http.ts");
    expect(http).toContain('path: "/openreply/comment"');
    expect(http).toContain("handleCommentEvent");
  });
});
