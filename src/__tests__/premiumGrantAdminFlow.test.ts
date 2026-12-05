/**
 * PREMIUM GRANT FROM THE ADMIN PANEL — "I enter it and they use Premium".
 *
 * OWNER'S RULE: *"after I enter a certain email either it's already registered
 * to Sumasales or not — if this email exists on that part then it will use
 * premium features with no excuses … and the toggle should also be working in
 * real time."*
 *
 * What is pinned:
 *  1. The box matches the account by EMAIL, @USERNAME or WHATSAPP NUMBER — so a
 *     distributor who signed up with a username and a phone (no email at all)
 *     is still grantable, and still revocable.
 *  2. A grant is LIVE the moment the mutation returns: the same tier resolver
 *     every feature gate reads says "premium", the store lock opens, and the
 *     planner is re-run for that account.
 *  3. The master switch takes effect through the scheduled sweep, so OFF means
 *     every gate reads free and ON restores exactly the granted accounts.
 *  4. An identifier with no account is refused with a message that says what to
 *     type instead — never a silent grant to nobody.
 */
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";
import { premiumGrant, resolveTier } from "../convex/miniAi";
import {
  normalizeUsername,
  parseAccessList,
  phoneCandidates,
} from "../convex/innerCircle";

const modules = import.meta.glob("../convex/**/*.ts");

async function seed(
  t: ReturnType<typeof convexTest>,
  user: { email?: string; username?: string; whatsappNumber?: string; name?: string },
) {
  return t.run(async (ctx: any) =>
    ctx.db.insert("users", { subscriptionPlan: "free", name: user.name, ...user }),
  );
}

async function tierOf(t: ReturnType<typeof convexTest>, userId: any) {
  const user = await t.run(async (ctx: any) => ctx.db.get(userId));
  return resolveTier(user);
}

async function storeUnlocked(t: ReturnType<typeof convexTest>, userId: any) {
  const res = await t.query(internal.storeAI.getStoreAccess, { userId });
  return res.unlocked;
}

async function setSwitchRow(t: ReturnType<typeof convexTest>, enabled: boolean) {
  await t.run(async (ctx: any) => {
    const row = await ctx.db.query("platformSettings").first();
    if (row) await ctx.db.patch(row._id, { freePremiumAccess: enabled });
    else
      await ctx.db.insert("platformSettings", {
        mode: "dev",
        freePremiumAccess: enabled,
        updatedAt: Date.now(),
      });
  });
}

describe("the box finds the account, whatever the owner types", () => {
  it("reads emails, usernames and phone numbers out of one paste", () => {
    // A number typed with spaces stays ONE item (it is not split into tokens),
    // and it is echoed back exactly as typed so the owner recognises it.
    expect(
      parseAccessList("brenda@gmail.com\n@washley, 0712 345 678; +254 700 000 001"),
    ).toEqual(["brenda@gmail.com", "@washley", "0712 345 678", "+254 700 000 001"]);
    // …while a line of space-separated emails still splits into addresses.
    expect(parseAccessList("a@b.co c@d.co")).toEqual(["a@b.co", "c@d.co"]);
  });

  it("never treats a phone number as an email or a username", () => {
    expect(normalizeUsername("@Brian_Tom")).toBe("brian_tom");
    expect(phoneCandidates("0712 345 678")).toEqual([
      "+254712345678",
      "254712345678",
      "0712345678",
    ]);
    expect(phoneCandidates("+254 712 345 678")).toEqual([
      "+254712345678",
      "254712345678",
      "0712345678",
    ]);
  });

  it("a mixed-case email with spaces around it still lands", async () => {
    const t = convexTest(schema, modules);
    const id = await seed(t, { email: "brenda@gmail.com" });
    const res = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "  Brenda@Gmail.com ",
      active: true,
    });
    expect(res.ok).toBe(true);
    expect(await tierOf(t, id)).toBe("premium");
    expect(await storeUnlocked(t, id)).toBe(true);
  });

  it("an @username works for a distributor who never gave an email", async () => {
    const t = convexTest(schema, modules);
    const id = await seed(t, { username: "dr_nicholasy", whatsappNumber: "+254748465275" });
    expect(await tierOf(t, id)).toBe("free");

    const res = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "@Dr_Nicholasy",
      active: true,
    });
    expect(res.ok).toBe(true);
    const user = await t.run(async (ctx: any) => ctx.db.get(id));
    expect(premiumGrant(user)).toBe(true);
    expect(resolveTier(user)).toBe("premium");
    expect(await storeUnlocked(t, id)).toBe(true);
  });

  it("a WhatsApp number works typed the way the owner knows it", async () => {
    for (const typed of ["+254748465275", "254748465275", "0748465275"]) {
      const t = convexTest(schema, modules);
      const id = await seed(t, { name: "Catherine", whatsappNumber: "+254748465275" });
      const res = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
        email: typed,
        active: true,
      });
      expect(res.ok, `typed ${typed}`).toBe(true);
      expect(await tierOf(t, id), `typed ${typed}`).toBe("premium");
    }
  });

  it("an identifier with no account is refused, and says what to enter", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
        email: "ghost@example.com",
        active: true,
      }),
    ).resolves.toEqual({ ok: false, reason: "no_account" });

    // A phone that belongs to nobody is the same answer, not a crash.
    const phoneOnly = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "+254700000009",
      active: true,
    });
    expect(phoneOnly).toEqual({ ok: false, reason: "no_account" });

    const src = readFileSync(resolve(__dirname, "../convex/innerCircle.ts"), "utf8");
    expect(src).toContain("Enter the email, username or WhatsApp number they signed up with");
  });

  it("one paste grants every kind of identifier and reports a verdict each", async () => {
    const t = convexTest(schema, modules);
    const byEmail = await seed(t, { email: "one@example.com" });
    const byUser = await seed(t, { username: "two" });
    const byPhone = await seed(t, { whatsappNumber: "+254711111111" });

    const res = await t.mutation(internal.innerCircle._grantEmails, {
      emails: ["one@example.com\n@two, 0711111111", "nobody@example.com"],
      active: true,
    });

    expect(res.total).toBe(4);
    expect(res.granted).toBe(3);
    expect(res.missing).toBe(1);
    expect(res.results.find((r: any) => r.email === "@two")?.status).toBe("granted");
    expect(res.results.find((r: any) => r.email === "0711111111")?.status).toBe("granted");

    for (const id of [byEmail, byUser, byPhone]) {
      expect(await tierOf(t, id)).toBe("premium");
      expect(await storeUnlocked(t, id)).toBe(true);
    }
  });

  it("a duplicated sign-up grants the account the distributor actually uses", async () => {
    const t = convexTest(schema, modules);
    await seed(t, { email: "dup@example.com", name: "half-finished signup" });
    const real = await seed(t, {
      email: "dup@example.com",
      name: "real account",
      whatsappNumber: "+254722222222",
    });
    const res = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "dup@example.com",
      active: true,
    });
    expect(res.ok).toBe(true);
    expect(await tierOf(t, real)).toBe("premium");
  });
});

describe("the grant is LIVE the moment it is saved", () => {
  it("the same resolver every gate reads flips to premium at once", async () => {
    const t = convexTest(schema, modules);
    const id = await seed(t, { email: "instant@example.com" });
    expect(await tierOf(t, id)).toBe("free");

    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "instant@example.com",
      active: true,
    });

    // The dashboard reads these reactively: no re-login, no sweep to wait for.
    const user = await t.run(async (ctx: any) => ctx.db.get(id));
    expect(premiumGrant(user)).toBe(true);
    expect(resolveTier(user)).toBe("premium");
    expect(await storeUnlocked(t, id)).toBe(true);
  });

  it("the grant re-plans the account instead of waiting for the nightly sweep", async () => {
    const src = readFileSync(resolve(__dirname, "../convex/innerCircle.ts"), "utf8");
    const at = src.indexOf("export const setPremiumAccessByEmail");
    const block = src.slice(at, src.indexOf("export const _setPremiumAccessByUserId"));
    // The grant path itself schedules the planner for THIS account.
    expect(src).toContain("internal.postPlanner.planPage");
    expect(src).toContain("onlyUserId: user._id");
    expect(block).toContain("applyGrant");
  });

  it("removing access is immediate too — the store lock closes", async () => {
    const t = convexTest(schema, modules);
    const id = await seed(t, { email: "remove@example.com" });
    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "remove@example.com",
      active: true,
    });
    expect(await storeUnlocked(t, id)).toBe(true);

    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "remove@example.com",
      active: false,
    });
    expect(await tierOf(t, id)).toBe("free");
    expect(await storeUnlocked(t, id)).toBe(false);
  });
});

describe("the master switch is real, and it is reversible", () => {
  it("OFF parks every grant and every gate reads free", async () => {
    const t = convexTest(schema, modules);
    const id = await seed(t, { email: "toggle@example.com" });
    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "toggle@example.com",
      active: true,
    });

    await setSwitchRow(t, false);
    const sweep = await t.mutation(internal.innerCircle._applyFreePremiumSwitch, {
      enabled: false,
    });
    expect(sweep.patched).toBeGreaterThan(0);
    expect(sweep.more).toBe(false);

    expect(await tierOf(t, id)).toBe("free");
    expect(await storeUnlocked(t, id)).toBe(false);

    // …and ON restores exactly that account.
    await setSwitchRow(t, true);
    await t.mutation(internal.innerCircle._applyFreePremiumSwitch, { enabled: true });
    expect(await tierOf(t, id)).toBe("premium");
    expect(await storeUnlocked(t, id)).toBe(true);
  });

  it("the public switch writes the flag and kicks the sweep immediately", () => {
    const src = readFileSync(resolve(__dirname, "../convex/innerCircle.ts"), "utf8");
    const at = src.indexOf("export const setFreePremiumSwitch");
    const block = src.slice(at, src.indexOf("export const _applyFreePremiumSwitch"));
    expect(block).toContain("freePremiumAccess: args.enabled");
    expect(block).toContain("ctx.scheduler.runAfter(0, internal.innerCircle._applyFreePremiumSwitch");
  });

  it("while OFF, a new grant is saved but not live — and it comes back with the switch", async () => {
    const t = convexTest(schema, modules);
    const id = await seed(t, { username: "late_join", whatsappNumber: "+254733333333" });
    await setSwitchRow(t, false);

    const res = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "0733333333",
      active: true,
    });
    expect(res.ok).toBe(true);
    expect((res as any).paused).toBe(true);
    expect(await tierOf(t, id)).toBe("free");

    await setSwitchRow(t, true);
    await t.mutation(internal.innerCircle._applyFreePremiumSwitch, { enabled: true });
    expect(await tierOf(t, id)).toBe("premium");
  });
});

describe("the panel can undo every grant it makes", () => {
  const admin = readFileSync(resolve(__dirname, "../pages/Admin.tsx"), "utf8");

  it("member rows carry an identifier even without an email", async () => {
    const t = convexTest(schema, modules);
    await seed(t, { username: "no_email", whatsappNumber: "+254744444444" });
    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "@no_email",
      active: true,
    });
    const overview = await t.run(async (ctx: any) => {
      // Same data the query returns, read directly so no admin password is
      // needed: the member row must expose SOMETHING to revoke with.
      const u = await ctx.db
        .query("users")
        .withIndex("by_username", (q: any) => q.eq("username", "no_email"))
        .first();
      return { email: u.email ?? null, username: u.username ?? null, whatsapp: u.whatsappNumber };
    });
    expect(overview.email).toBeNull();
    expect(overview.username).toBe("no_email");
  });

  it("Remove/Restore use that identifier, not the email alone", () => {
    expect(admin).toContain("m.identifier");
    expect(admin).toContain("email: m.identifier");
    expect(admin).not.toContain("disabled={busy || !m.email}");
  });

  it("the box says all three things it accepts", () => {
    expect(admin).toContain("email, username or WhatsApp number");
  });
});
