import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * PREMIUM ACCESS — the owner's replacement for the Inner Circle codes.
 *
 * OWNER'S RULE: "get rid of the inner circle code ... replaced with a part
 * where in my admin i can enter an email and after i enter this email they
 * will use premium as long as i entered their email ... no system is going
 * to generate any code any more."
 *
 * Pinned here:
 *  1. Nothing in the backend can generate, hash, store or redeem a code.
 *  2. The ONLY free-premium surface is the admin's email grant.
 *  3. The grant is the email the distributor joined with (lowercased,
 *     indexed point lookup) and it lasts until the owner removes it.
 *  4. Every existing premium gate keeps working (premiumGrant / resolveTier /
 *     store lock / TikTok quota) — the grant is the same field the product
 *     already trusts.
 *  5. No member-facing surface offers a code to type.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("no code generation anywhere", () => {
  const ic = read("src/convex/innerCircle.ts");
  const schema = read("src/convex/schema.ts");

  it("the backend has no mint/redeem/void code functions", () => {
    expect(ic).not.toContain("export const generateCode");
    expect(ic).not.toContain("export const redeemCode");
    expect(ic).not.toContain("export const voidCode");
    expect(ic).not.toContain("generateCodeText");
    expect(ic).not.toContain("sha256Hex");
    expect(ic).not.toContain("CODE_TTL_MS");
    expect(ic).not.toContain("crypto.getRandomValues");
    expect(ic).not.toContain("SUMA-");
  });

  it("the code and alert tables no longer exist", () => {
    expect(schema).not.toContain("innerCircleCodes: defineTable");
    expect(schema).not.toContain("innerCircleAlerts: defineTable");
    expect(schema).not.toContain("innerCircleConfig: defineTable");
  });

  it("no purge/infrastructure path still names the code tables", () => {
    const purge = read("src/convex/purgeTestData.ts");
    expect(purge).not.toContain("innerCircleCodes");
    expect(purge).not.toContain("innerCircleConfig");
  });

  it("the old code-entry component is deleted", () => {
    expect(existsSync(resolve(root, "src/components/GlassPromoCodeInput.tsx"))).toBe(false);
  });
});

describe("admin grant — the one way free premium is given", () => {
  const ic = read("src/convex/innerCircle.ts");
  const admin = read("src/pages/Admin.tsx");

  it("is password-gated and takes an EMAIL, not a user id or a code", () => {
    expect(ic).toContain("export const setPremiumAccessByEmail");
    expect(ic).toContain("requireAdminPassword(args.adminPassword)");
    expect(ic).toContain("adminPassword: v.string()");
    expect(ic).toContain("email: v.string()");
    expect(ic).toContain("active: v.boolean()");
  });

  it("matches the exact sign-up email through the users.email index", () => {
    // Auth stores emails trimmed + lowercased; the grant must do the same or
    // a legitimate account would never be found.
    expect(ic).toContain("export function normalizeEmail");
    expect(ic).toContain(".withIndex(\"email\"");
    expect(ic).toContain("q.eq(\"email\", candidate)");
    expect(ic).toContain("raw.trim().toLowerCase()");
    // A legacy row stored before normalization is still found by an indexed
    // point lookup — never a table scan, so the grant stays O(1) at scale.
    expect(ic).toContain('const asTyped = String(typed ?? "").trim();');
    // …and the same O(1) rule covers the other two identifiers an owner has:
    // the account's username and its WhatsApp number.
    expect(ic).toContain('.withIndex("by_username"');
    expect(ic).toContain('.withIndex("by_whatsapp"');
  });

  it("can also grant by EXACT user id — one email, two accounts, no guessing", () => {
    // A distributor who signed up twice has two rows on one address; the email
    // index returns whichever it returns first. Server-side support flows must
    // be able to name the account that actually holds the connections.
    expect(ic).toContain("export const _setPremiumAccessByUserId");
    expect(ic).toContain("userId: v.id(\"users\")");
    expect(ic).toContain("const user = await ctx.db.get(args.userId)");
    expect(ic).toContain("applyGrantToUser(ctx, user, user.email ??");
    // Internal only — a client can never grant itself premium by id.
    const block = ic.slice(ic.indexOf("_setPremiumAccessByUserId"));
    expect(block.slice(0, 120)).toContain("internalMutation");
    expect(block.slice(0, 120)).not.toContain("mutation({");
  });

  it("turns premium ON and leaves it on until the owner removes it", () => {
    expect(ic).toContain("active,");
    expect(ic).toContain("memberIdSince: user.innerCircle?.memberIdSince ?? now");
    // No expiry, no trial clock, no payment record — the grant IS the access.
    expect(ic).not.toContain("subscriptionExpiresAt");
    expect(ic).not.toContain("trialStartedAt");
    expect(ic).toContain("masterKey: false");
  });

  it("refuses an identifier with no account instead of silently granting nothing", () => {
    expect(ic).toContain("no_account");
    expect(ic).toContain("No Sumasales account uses ${identifier}");
    // The refusal is a ConvexError so the admin sees the sentence, not
    // "Server Error".
    expect(ic).toContain("ConvexError");
  });

  it("granting re-plans posts and re-arms automation immediately (not next sweep)", () => {
    expect(ic).toContain("internal.postPlanner.planPage");
    expect(ic).toContain("internal.welcomePosts.ensureUserSweep");
    expect(ic).toContain("internal.storeAI.syncOpenReplyCampaigns");
    // Scheduled after the grant commits, and each trigger is guarded so a
    // planner failure can never roll back the access itself.
    expect(ic).toMatch(/try \{[\s\S]{0,220}internal\.postPlanner\.planPage/);
  });

  it("removing access closes connected accounts and keeps an audit trail", () => {
    expect(ic).toContain("premium_access_granted");
    expect(ic).toContain("premium_access_removed");
    expect(ic).toContain('insert("subscriptionLogs"');
    expect(ic).toContain("isActive: false");
  });

  it("the admin panel is an email form, with no code UI left", () => {
    expect(admin).toContain("api.innerCircle.setPremiumAccessByEmail");
    expect(admin).toContain("Give Premium access");
    expect(admin).toContain("email, username or WhatsApp number");
    // One switch per granted account, next to that member's row.
    expect(admin).toContain("Premium access for");
    expect(admin).toContain("active: !granted");
    expect(admin).not.toContain("Generate Code");
    expect(admin).not.toContain("generateCode");
    expect(admin).not.toContain("Recent codes");
    expect(admin).not.toContain("Leak alerts");
    expect(admin).not.toContain("Inner Circle");
  });

  it("the panel lists who currently has access, read from the grant field", () => {
    expect(ic).toContain("export const getAdminOverview");
    expect(ic).toContain("innerCircle.active");
    expect(ic).toContain("grantedSince");
    expect(ic).toContain("activeCount");
  });
});

describe("premium gates keep honoring the grant (no second plan system)", () => {
  const storeAI = read("src/convex/storeAI.ts");
  const subs = read("src/convex/subscriptions.ts");

  it("the store lock opens for an active grant", () => {
    expect(storeAI).toContain("if (premiumGrant(user))");
    expect(storeAI).toContain('"inner_circle"');
    expect(storeAI).toContain('from "./miniAi"');
  });

  it("the dashboard reads the same ladder (premium while granted)", () => {
    expect(subs).toContain("const innerCircleActive = premiumGrant(user);");
    expect(subs).toContain("const effectivePlan = innerCircleActive");
  });

  it("the TikTok quota treats a granted account as premium", () => {
    const zc = read("src/convex/zernioConnect.ts");
    expect(zc).toContain("premiumGrant(user)) return TIKTOK_DAILY_LIMIT_PREMIUM");
    expect(zc).toContain("internal.innerCircle._isInnerCircleMember");
  });

  it("membership lookup is only a status read for the product UI", () => {
    expect(read("src/convex/innerCircle.ts")).toContain("export const getMyMembership");
    expect(read("src/pages/Dashboard.tsx")).toContain("api.innerCircle.getMyMembership");
  });
});

describe("member surfaces offer no code", () => {
  it("Auth, Profile setup and Chamber contain no promo-code machinery", () => {
    for (const file of ["src/pages/Auth.tsx", "src/pages/ProfileSetup.tsx", "src/pages/Chamber.tsx"]) {
      const src = read(file);
      expect(src, file).not.toContain("redeemCode");
      expect(src, file).not.toContain("GlassPromoCodeInput");
      expect(src, file).not.toContain("Have a promotional code");
      expect(src, file).not.toContain("SUMA-");
    }
  });

  it("My Profile shows the grant as a status badge, not an input", () => {
    const setup = read("src/pages/ProfileSetup.tsx");
    expect(setup).toContain("Premium access active");
    expect(setup).toContain("Nothing to enter here");
    expect(setup).not.toContain("Activate Premium");
  });

  it("the dashboard badge says Premium access, never Inner Circle", () => {
    const dash = read("src/pages/Dashboard.tsx");
    expect(dash).toContain("Premium access active ✓");
    expect(dash).not.toContain("Inner Circle member ✓");
  });
});

describe("two-key architecture stays (nobody pays Zernio)", () => {
  const ic = read("src/convex/innerCircle.ts");
  const connect = read("src/components/SocialConnectionsPage.tsx");

  it("the legacy add-on stays retired and the cap is a documented no-op", () => {
    expect(ic).not.toContain("ADDON_PRICE_KES");
    expect(ic).not.toContain("thirdPlatformAddon");
    expect(ic).toContain("LEGACY NO-OP");
  });

  it("granted accounts still connect their own two keys", () => {
    expect(connect).toContain("Connection key · Instagram &amp; Facebook");
    expect(connect).toContain("Connection key · TikTok");
    expect(connect).not.toContain("claimMasterAccount");
  });

  it("no master-key lane is reintroduced", () => {
    expect(ic).not.toContain("setMasterKey");
    expect(ic).not.toContain("armMasterWebhook");
    expect(ic).toContain("masterKey: false");
    expect(ic).not.toContain("masterKey: true");
  });
});
