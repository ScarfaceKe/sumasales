import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";
import {
  OWNER_INDEX,
  USER_OWNED_TABLES,
  isAnonymousCandidate,
  shouldPurgeGuest,
} from "../convex/purgeTestData";

/**
 * ANONYMOUS GUEST CLEANUP — real backend tests.
 *
 * The owner's rule: remove guests that never signed up, never a real account.
 * These run against the real schema so the cascade is proven row by row:
 * auth rows and owned data go, registered/paid/granted accounts and
 * owner-level integration rows stay.
 */

const modules = import.meta.glob("../convex/**/*.ts");

describe("guest guard", () => {
  it("accepts only anonymous accounts with no signup or paid access", () => {
    expect(isAnonymousCandidate({ isAnonymous: true })).toBe(true);

    // A real signup.
    expect(isAnonymousCandidate({ isAnonymous: true, email: "real@gmail.com" })).toBe(false);
    // Any staff/admin role.
    expect(isAnonymousCandidate({ isAnonymous: true, role: "admin" })).toBe(false);
    // Anyone on a paid plan.
    expect(isAnonymousCandidate({ isAnonymous: true, subscriptionPlan: "basic" })).toBe(false);
    expect(isAnonymousCandidate({ isAnonymous: true, subscriptionPlan: "premium" })).toBe(false);
    // An active Premium grant.
    expect(isAnonymousCandidate({ isAnonymous: true, innerCircle: { active: true } })).toBe(false);
    // Not a guest at all.
    expect(isAnonymousCandidate({ isAnonymous: false })).toBe(false);
  });

  it("skips a guest who has a completed payment", () => {
    expect(shouldPurgeGuest({ isAnonymous: true }, false)).toBe(true);
    expect(shouldPurgeGuest({ isAnonymous: true }, true)).toBe(false);
  });
});

async function seed(t: ReturnType<typeof convexTest>) {
  return await t.run(async (ctx: any) => {
    const productId = await ctx.db.insert("products", {
      name: "Test Product",
      category: "Health & Wellness",
      description: "d",
      benefits: [],
      usage: "",
      keyIngredients: [],
      frequentlyAskedQuestions: [],
    });

    const guestId = await ctx.db.insert("users", { isAnonymous: true });
    const realId = await ctx.db.insert("users", {
      email: "real@example.com",
      name: "Real Distributor",
      isAnonymous: false,
      subscriptionPlan: "premium",
      innerCircle: { active: true, memberIdSince: Date.now(), masterKey: false },
    });
    const paidGuestId = await ctx.db.insert("users", { isAnonymous: true });

    for (const userId of [guestId, realId, paidGuestId]) {
      await ctx.db.insert("profiles", {
        userId,
        displayName: "Someone",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await ctx.db.insert("posts", {
        userId,
        platform: "facebook",
        content: "hello",
        caption: "hello",
        hashtags: [],
        status: "scheduled",
        postType: "product",
      });
    }

    // Guest's storefront + social connection.
    await ctx.db.insert("miniStores", {
      userId: guestId,
      storeSlug: "guest-store",
      storeName: "Guest Store",
      whatsappNumber: "+254700000000",
      selectedProducts: [productId],
      isActive: true,
      totalViews: 0,
      totalOrders: 0,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await ctx.db.insert("socialAccounts", {
      userId: guestId,
      platform: "facebook",
      isActive: true,
    });

    // Guest AUTH: account, session, refresh token, verification code, PKCE.
    const accountId = await ctx.db.insert("authAccounts", {
      userId: guestId,
      provider: "anonymous",
      providerAccountId: "anon-1",
    });
    const sessionId = await ctx.db.insert("authSessions", {
      userId: guestId,
      expirationTime: Date.now() + 60_000,
    });
    await ctx.db.insert("authRefreshTokens", {
      sessionId,
      expirationTime: Date.now() + 60_000,
    });
    await ctx.db.insert("authVerificationCodes", {
      accountId,
      provider: "email",
      code: "123456",
      expirationTime: Date.now() + 60_000,
    });
    await ctx.db.insert("authVerifiers", { sessionId, signature: "sig" });

    // Guest has only an unfinished payment.
    await ctx.db.insert("subscriptions", {
      userId: guestId,
      plan: "premium",
      amount: 2999,
      currency: "KES",
      paymentStatus: "pending",
      referenceCode: "REF-PENDING",
      createdAt: Date.now(),
    });
    // The protected guest somehow has a completed payment.
    await ctx.db.insert("subscriptions", {
      userId: paidGuestId,
      plan: "premium",
      amount: 2999,
      currency: "KES",
      paymentStatus: "completed",
      referenceCode: "REF-PAID",
      createdAt: Date.now(),
    });

    // Customer PII attached to the guest's store.
    await ctx.db.insert("customerEscalations", {
      userId: guestId,
      platform: "store",
      productName: "Test Product",
      question: "Is it safe?",
      status: "open",
      createdAt: Date.now(),
    });

    // OWNER-LEVEL row: no userId, must survive any distributor cleanup.
    await ctx.db.insert("zernioConnections", {
      apiKeyEncrypted: "owner-key",
      webhookSecret: "owner-secret",
    });

    return { guestId, realId, paidGuestId };
  });
}

describe("cascade wiring", () => {
  it("every owner index starts with the field the cascade filters on", () => {
    for (const [table, indexName] of Object.entries(OWNER_INDEX)) {
      const field =
        (USER_OWNED_TABLES as Record<string, string>)[table] ?? "userId";
      const definition = (schema.tables as any)[table];
      expect(definition, `missing table ${table}`).toBeDefined();
      const index = definition.indexes.find(
        (candidate: any) => candidate.indexDescriptor === indexName,
      );
      expect(index, `missing index ${table}.${indexName}`).toBeDefined();
      expect(index.fields[0], `${table}.${indexName}`).toBe(field);
    }
  });

  it("the daily cron keeps a 24-hour grace window", () => {
    const source = readFileSync(
      resolve(__dirname, "..", "convex", "crons.ts"),
      "utf8",
    );
    expect(source).toContain('"anonymous-guest-cleanup"');
    expect(source).toContain('"10 3 * * *"');
    expect(source).toContain("internal.purgeTestData.cronPurgeAbandonedGuests");
    expect(source).toContain("olderThanHours: 24");
  });
});

describe("anonymous guest cascade", () => {
  it("deletes the guest, their auth and owned data — and nothing else", async () => {
    const t = convexTest(schema, modules);
    const { guestId, realId, paidGuestId } = await seed(t);

    const result = await t.mutation(
      internal.purgeTestData.deleteAnonymousGuestInternal,
      { userId: guestId },
    );

    expect(result.deleted).toBe(true);
    expect(result.perTable.users).toBe(1);
    expect(result.perTable.authAccounts).toBe(1);
    expect(result.perTable.authSessions).toBe(1);
    expect(result.perTable.authRefreshTokens).toBe(1);
    expect(result.perTable.authVerifiers).toBe(1);
    expect(result.perTable.posts).toBe(1);
    expect(result.perTable.profiles).toBe(1);
    expect(result.perTable.miniStores).toBe(1);
    expect(result.perTable.socialAccounts).toBe(1);
    expect(result.perTable.subscriptions).toBe(1);
    expect(result.perTable.customerEscalations).toBe(1);

    const state = await t.run(async (ctx: any) => {
      const count = async (table: string, field: string, id: any) =>
        (
          await ctx.db
            .query(table)
            .filter((q: any) => q.eq(q.field(field), id))
            .collect()
        ).length;
      return {
        guest: await ctx.db.get(guestId),
        real: await ctx.db.get(realId),
        paidGuest: await ctx.db.get(paidGuestId),
        guestPosts: await count("posts", "userId", guestId),
        realPosts: await count("posts", "userId", realId),
        guestProfiles: await count("profiles", "userId", guestId),
        guestStores: await count("miniStores", "userId", guestId),
        guestAccounts: await count("authAccounts", "userId", guestId),
        guestSessions: await count("authSessions", "userId", guestId),
        guestCodes: await ctx.db.query("authVerificationCodes").collect(),
        guestVerifiers: await ctx.db.query("authVerifiers").collect(),
        ownerZernio: await ctx.db.query("zernioConnections").collect(),
      };
    });

    expect(state.guest).toBeNull();
    expect(state.real).not.toBeNull();
    expect(state.paidGuest).not.toBeNull();
    expect(state.guestPosts).toBe(0);
    expect(state.realPosts).toBe(1);
    expect(state.guestProfiles).toBe(0);
    expect(state.guestStores).toBe(0);
    expect(state.guestAccounts).toBe(0);
    expect(state.guestSessions).toBe(0);
    expect(state.guestCodes).toHaveLength(0);
    expect(state.guestVerifiers).toHaveLength(0);
    // No userId — the owner's own integration, never a distributor's.
    expect(state.ownerZernio).toHaveLength(1);
  });

  it("respects the 24-hour grace window and still skips paid guests", async () => {
    const t = convexTest(schema, modules);
    const { guestId, paidGuestId } = await seed(t);

    const recent = await t.query(
      internal.purgeTestData.listAbandonedGuestsInternal,
      { olderThanMs: 24 * 60 * 60 * 1000 },
    );
    expect(recent).not.toContain(guestId);

    const all = await t.query(
      internal.purgeTestData.listAbandonedGuestsInternal,
      { olderThanMs: 0 },
    );
    expect(all).toContain(guestId);
    // A guest with a completed payment is never a candidate, even at 0 grace.
    expect(all).not.toContain(paidGuestId);
  });

  it("refuses a guest with a completed payment", async () => {
    const t = convexTest(schema, modules);
    const { paidGuestId } = await seed(t);

    const result = await t.mutation(
      internal.purgeTestData.deleteAnonymousGuestInternal,
      { userId: paidGuestId },
    );

    expect(result.deleted).toBe(false);
    expect(result.reason).toBe("protected");
    const stillThere = await t.run(async (ctx: any) => ctx.db.get(paidGuestId));
    expect(stillThere).not.toBeNull();
  });

  it("removes auth rows left behind by an already-deleted user", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx: any) => {
      const realId = await ctx.db.insert("users", {
        email: "keep@example.com",
        isAnonymous: false,
      });
      const realAccount = await ctx.db.insert("authAccounts", {
        userId: realId,
        provider: "password",
        providerAccountId: "keep@example.com",
      });
      const realSession = await ctx.db.insert("authSessions", {
        userId: realId,
        expirationTime: Date.now() + 60_000,
      });
      await ctx.db.insert("authRefreshTokens", {
        sessionId: realSession,
        expirationTime: Date.now() + 60_000,
      });
      await ctx.db.insert("authVerificationCodes", {
        accountId: realAccount,
        provider: "email",
        code: "111111",
        expirationTime: Date.now() + 60_000,
      });
      await ctx.db.insert("authVerifiers", {
        sessionId: realSession,
        signature: "sig-keep",
      });

      // A user removed outside the cascade leaves every auth row behind.
      const goneId = await ctx.db.insert("users", { isAnonymous: true });
      const goneAccount = await ctx.db.insert("authAccounts", {
        userId: goneId,
        provider: "password",
        providerAccountId: "gone@example.com",
      });
      const goneSession = await ctx.db.insert("authSessions", {
        userId: goneId,
        expirationTime: Date.now() + 60_000,
      });
      await ctx.db.insert("authRefreshTokens", {
        sessionId: goneSession,
        expirationTime: Date.now() + 60_000,
      });
      await ctx.db.insert("authVerificationCodes", {
        accountId: goneAccount,
        provider: "email",
        code: "222222",
        expirationTime: Date.now() + 60_000,
      });
      await ctx.db.insert("authVerifiers", {
        sessionId: goneSession,
        signature: "sig-gone",
      });
      await ctx.db.delete(goneId);
    });

    const result = await t.mutation(
      internal.purgeTestData.purgeOrphanedAuthRowsInternal,
      {},
    );
    expect(result.perTable.authAccounts).toBe(1);
    expect(result.perTable.authSessions).toBe(1);
    expect(result.perTable.authRefreshTokens).toBe(1);
    expect(result.perTable.authVerificationCodes).toBe(1);
    expect(result.perTable.authVerifiers).toBe(1);

    const state = await t.run(async (ctx: any) => ({
      accounts: await ctx.db.query("authAccounts").collect(),
      sessions: await ctx.db.query("authSessions").collect(),
      tokens: await ctx.db.query("authRefreshTokens").collect(),
      codes: await ctx.db.query("authVerificationCodes").collect(),
      verifiers: await ctx.db.query("authVerifiers").collect(),
    }));
    expect(state.accounts).toHaveLength(1);
    expect(state.sessions).toHaveLength(1);
    expect(state.tokens).toHaveLength(1);
    expect(state.codes).toHaveLength(1);
    expect(state.verifiers).toHaveLength(1);
    expect((state.accounts[0] as any).providerAccountId).toBe("keep@example.com");
  });

  it("refuses a registered account even when called directly", async () => {
    const t = convexTest(schema, modules);
    const { realId } = await seed(t);

    const result = await t.mutation(
      internal.purgeTestData.deleteAnonymousGuestInternal,
      { userId: realId },
    );

    expect(result.deleted).toBe(false);
    expect(result.reason).toBe("protected");
    const stillThere = await t.run(async (ctx: any) => ctx.db.get(realId));
    expect(stillThere).not.toBeNull();
  });
});
