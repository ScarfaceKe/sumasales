import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { Scrypt } from "lucia";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import {
  MIN_RECOVERY_PASSWORD,
  hashMemberPassword,
  lookupMember,
  setMemberPassword,
} from "../convex/adminAccounts";

/**
 * ADMIN PASSWORD RECOVERY — real backend tests (convex-test).
 *
 * The owner's ask: "search an email and get to see or recover a password for
 * any member". Passwords are one-way scrypt hashes, so recovery means SETTING
 * a new one; these tests prove the written hash is the exact format the
 * Password provider verifies at sign-in, and that the surrounding promises
 * (confirmed address, every session killed) actually happen.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const HOUR = 60 * 60 * 1000;

type SeedOpts = {
  email?: string | null;
  username?: string;
  whatsappNumber?: string;
  guest?: boolean;
  /** Existing password (hashed exactly like the provider does). */
  password?: string | null;
  emailVerified?: boolean;
  sessions?: number;
};

async function seedMember(t: ReturnType<typeof convexTest>, opts: SeedOpts = {}) {
  const password = opts.password === undefined ? "old-password-1" : opts.password;
  return await t.run(async (ctx: any) => {
    const email = opts.email === undefined ? "recover.me@gmail.com" : opts.email;
    const userId = await ctx.db.insert("users", {
      ...(email ? { email } : {}),
      ...(opts.username ? { username: opts.username } : {}),
      ...(opts.whatsappNumber ? { whatsappNumber: opts.whatsappNumber } : {}),
      ...(opts.guest ? { isAnonymous: true } : {}),
      ...(opts.emailVerified ? { emailVerificationTime: Date.now() } : {}),
      name: "Recovery Tester",
      subscriptionPlan: "free",
    });

    let accountId: any = null;
    if (password !== null) {
      accountId = await ctx.db.insert("authAccounts", {
        userId,
        provider: "password",
        providerAccountId: email,
        secret: await hashMemberPassword(password),
        ...(opts.emailVerified ? { emailVerified: email } : {}),
      });
    }

    const sessionIds: any[] = [];
    for (let i = 0; i < (opts.sessions ?? 0); i++) {
      const sessionId = await ctx.db.insert("authSessions", {
        userId,
        expirationTime: Date.now() + HOUR,
      });
      sessionIds.push(sessionId);
      await ctx.db.insert("authRefreshTokens", {
        sessionId,
        expirationTime: Date.now() + HOUR,
      });
    }

    return { userId, accountId, sessionIds };
  });
}

describe("find a member by email", () => {
  it("finds the account and reports what it can actually sign in with", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedMember(t, { sessions: 2 });

    const member = await t.run(async (ctx: any) =>
      lookupMember(ctx, "recover.me@gmail.com"),
    );

    expect(member).not.toBeNull();
    expect(member!.userId).toBe(seed.userId);
    expect(member!.email).toBe("recover.me@gmail.com");
    expect(member!.hasPasswordLogin).toBe(true);
    expect(member!.passwordEmail).toBe("recover.me@gmail.com");
    expect(member!.activeSessions).toBe(2);
    expect(member!.emailVerified).toBe(false);
    expect(member!.isGuest).toBe(false);
  });

  it("matches an address typed with different case", async () => {
    const t = convexTest(schema, modules);
    await seedMember(t, {});

    const member = await t.run(async (ctx: any) =>
      lookupMember(ctx, "  Recover.Me@Gmail.COM  "),
    );
    expect(member?.email).toBe("recover.me@gmail.com");
  });

  it("also finds a member by @username or WhatsApp number (the premium-grant rules)", async () => {
    const t = convexTest(schema, modules);
    await seedMember(t, {
      email: null,
      username: "washley",
      whatsappNumber: "+254712345678",
    });

    const byUsername = await t.run(async (ctx: any) => lookupMember(ctx, "@washley"));
    const byPhone = await t.run(async (ctx: any) => lookupMember(ctx, "0712 345 678"));
    expect(byUsername?.username).toBe("washley");
    expect(byPhone?.username).toBe("washley");
  });

  it("says so honestly for a guest account with no password login", async () => {
    const t = convexTest(schema, modules);
    await seedMember(t, { guest: true, password: null, email: null, username: "guestuser" });

    const member = await t.run(async (ctx: any) => lookupMember(ctx, "@guestuser"));
    expect(member?.isGuest).toBe(true);
    expect(member?.hasPasswordLogin).toBe(false);
  });

  it("returns null for an unknown address instead of throwing", async () => {
    const t = convexTest(schema, modules);
    const member = await t.run(async (ctx: any) =>
      lookupMember(ctx, "nobody@example.com"),
    );
    expect(member).toBeNull();
  });
});

describe("admin gate", () => {
  it("refuses a wrong admin password before looking anything up", async () => {
    const t = convexTest(schema, modules);
    await seedMember(t, {});

    await expect(
      t.mutation(api.adminAccounts.findMember, {
        adminPassword: "not-the-password",
        query: "recover.me@gmail.com",
      }),
    ).rejects.toThrow(/Unauthorized/i);
  });

  it("refuses to change a password without the admin password", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedMember(t, {});
    const before = await t.run(async (ctx: any) => ctx.db.get(seed.accountId));

    await expect(
      t.mutation(api.adminAccounts.resetMemberPassword, {
        adminPassword: "not-the-password",
        query: "recover.me@gmail.com",
        newPassword: "brand-new-pass-9",
      }),
    ).rejects.toThrow(/Unauthorized/i);

    const after = await t.run(async (ctx: any) => ctx.db.get(seed.accountId));
    expect(after!.secret).toBe(before!.secret);
  });
});

describe("recovering the password", () => {
  it("writes a hash the Password provider accepts, and retires the old one", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedMember(t, { password: "old-password-1" });

    await t.run(async (ctx: any) =>
      setMemberPassword(ctx, {
        query: "recover.me@gmail.com",
        newPassword: "brand-new-9",
      }),
    );

    const account = await t.run(async (ctx: any) => ctx.db.get(seed.accountId));
    const scrypt = new Scrypt();
    expect(await scrypt.verify(account!.secret, "brand-new-9")).toBe(true);
    expect(await scrypt.verify(account!.secret, "old-password-1")).toBe(false);
  });

  it("confirms the address so the member is not sent into an email step", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedMember(t, { emailVerified: false });

    await t.run(async (ctx: any) =>
      setMemberPassword(ctx, {
        query: "recover.me@gmail.com",
        newPassword: "brand-new-9",
      }),
    );

    const user = await t.run(async (ctx: any) => ctx.db.get(seed.userId));
    const account = await t.run(async (ctx: any) => ctx.db.get(seed.accountId));
    expect(typeof user!.emailVerificationTime).toBe("number");
    expect(account!.emailVerified).toBe("recover.me@gmail.com");
  });

  it("signs the member out everywhere (sessions + refresh tokens)", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedMember(t, { sessions: 3 });

    const result = await t.run(async (ctx: any) =>
      setMemberPassword(ctx, {
        query: "recover.me@gmail.com",
        newPassword: "brand-new-9",
      }),
    );
    expect(result.signedOutDevices).toBe(3);
    expect(result.activeSessions).toBe(0);

    const leftovers = await t.run(async (ctx: any) => ({
      sessions: await ctx.db
        .query("authSessions")
        .withIndex("userId", (q: any) => q.eq("userId", seed.userId))
        .collect(),
      tokens: await ctx.db.query("authRefreshTokens").collect(),
    }));
    expect(leftovers.sessions).toHaveLength(0);
    expect(leftovers.tokens).toHaveLength(0);
  });

  it("rejects a password that is too short or has no numbers", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedMember(t, {});
    const before = await t.run(async (ctx: any) => ctx.db.get(seed.accountId));

    await expect(
      t.run(async (ctx: any) =>
        setMemberPassword(ctx, {
          query: "recover.me@gmail.com",
          newPassword: "a".repeat(MIN_RECOVERY_PASSWORD - 2) + "1",
        }),
      ),
    ).rejects.toThrow(/at least/i);

    await expect(
      t.run(async (ctx: any) =>
        setMemberPassword(ctx, {
          query: "recover.me@gmail.com",
          newPassword: "onlyletters",
        }),
      ),
    ).rejects.toThrow(/letters and numbers/i);

    const after = await t.run(async (ctx: any) => ctx.db.get(seed.accountId));
    expect(after!.secret).toBe(before!.secret);
  });

  it("refuses an address with no account, without inventing one", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.run(async (ctx: any) =>
        setMemberPassword(ctx, {
          query: "ghost@example.com",
          newPassword: "brand-new-9",
        }),
      ),
    ).rejects.toThrow(/No Sumasales account/i);

    const users = await t.run(async (ctx: any) => ctx.db.query("users").collect());
    expect(users).toHaveLength(0);
  });

  it("refuses a guest account honestly (no password login to recover)", async () => {
    const t = convexTest(schema, modules);
    await seedMember(t, { guest: true, password: null, email: null, username: "guestuser" });

    await expect(
      t.run(async (ctx: any) =>
        setMemberPassword(ctx, { query: "@guestuser", newPassword: "brand-new-9" }),
      ),
    ).rejects.toThrow(/guest account/i);
  });

  it("accepts a username as the search term too", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedMember(t, { username: "washley" });

    const result = await t.run(async (ctx: any) =>
      setMemberPassword(ctx, { query: "@washley", newPassword: "brand-new-9" }),
    );
    expect(result.userId).toBe(seed.userId);

    const account = await t.run(async (ctx: any) => ctx.db.get(seed.accountId));
    expect(await new Scrypt().verify(account!.secret, "brand-new-9")).toBe(true);
  });
});
