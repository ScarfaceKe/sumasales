import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { premiumGrant, resolveTier } from "../convex/miniAi";
import { MAX_EMAILS_PER_GRANT, parseEmailList } from "../convex/innerCircle";
import { pulseBucket } from "../convex/adminScale";

/**
 * THE OWNER'S FREE-PREMIUM SWITCH + PASTE-A-LIST GRANT.
 *
 * OWNER'S RULE: "I just want to open it and it should ask me to fill in the
 * emails that I want then to use the premium service ... and make sure I have a
 * toggle that can toggle on or off — when off no premium, when on they use the
 * system for free."
 *
 * What is pinned here:
 *  1. One box accepts MANY emails (newlines, commas, pasted spreadsheet cells).
 *  2. The switch OFF parks every grant — no gate anywhere reads Premium — and
 *     the grant list survives, so ON restores exactly the same people.
 *  3. An owner-removed account is never resurrected by the switch.
 *  4. Trials and free accounts are counted in separate buckets (the "78 / 14"
 *     number the owner asked about).
 */
const modules = import.meta.glob("../convex/**/*.ts");
const DAY = 24 * 60 * 60 * 1000;

async function seedUser(t: ReturnType<typeof convexTest>, email: string) {
  return t.run(async (ctx: any) =>
    ctx.db.insert("users", {
      email,
      name: email.split("@")[0],
      subscriptionPlan: "free",
    }),
  );
}

async function setSwitchRow(ctx: any, enabled: boolean) {
  const row = await ctx.db.query("platformSettings").first();
  if (row) await ctx.db.patch(row._id, { freePremiumAccess: enabled });
  else
    await ctx.db.insert("platformSettings", {
      mode: "dev",
      freePremiumAccess: enabled,
      updatedAt: Date.now(),
    });
}

describe("paste many emails — one field", () => {
  it("splits newlines, commas, semicolons and stray spaces", () => {
    expect(
      parseEmailList(
        "Brenda@Gmail.com\nwashley@gmail.com, brian@gmail.com;  brenda@gmail.com ",
      ),
    ).toEqual(["brenda@gmail.com", "washley@gmail.com", "brian@gmail.com"]);
  });

  it("accepts an array of raw boxes and drops anything that is not an email", () => {
    expect(parseEmailList(["a@b.co", "not-an-email", "", "  c@d.co  "])).toEqual([
      "a@b.co",
      "c@d.co",
    ]);
  });

  it("keeps one transaction bounded so a giant paste cannot time out", () => {
    expect(MAX_EMAILS_PER_GRANT).toBeGreaterThan(0);
    expect(MAX_EMAILS_PER_GRANT).toBeLessThanOrEqual(100);
  });

  it("reports the overflow instead of dropping addresses silently", async () => {
    const t = convexTest(schema, modules);
    const many = Array.from(
      { length: MAX_EMAILS_PER_GRANT + 5 },
      (_, i) => `bulk${i}@example.com`,
    );
    const res = await t.mutation(internal.innerCircle._grantEmails, {
      emails: many,
      active: true,
    });
    expect(res.total).toBe(MAX_EMAILS_PER_GRANT);
    expect(res.truncated).toBe(5);
    expect(res.missing).toBe(MAX_EMAILS_PER_GRANT);
  });

  it("one paste grants every address and reports a verdict per address", async () => {
    const t = convexTest(schema, modules);
    const a = await seedUser(t, "a@example.com");
    const b = await seedUser(t, "b@example.com");

    const res = await t.mutation(internal.innerCircle._grantEmails, {
      // One string, exactly as pasted from a spreadsheet — mixed separators.
      emails: ["A@example.com, b@example.com\nnobody@example.com"],
      active: true,
    });

    expect(res.total).toBe(3);
    expect(res.granted).toBe(2);
    expect(res.missing).toBe(1);
    expect(res.results.find((r: any) => r.email === "nobody@example.com")?.status).toBe(
      "no_account",
    );

    for (const id of [a, b]) {
      const user = await t.run(async (ctx: any) => ctx.db.get(id));
      expect(resolveTier(user)).toBe("premium");
    }

    // Pasted again: nothing changes, and the panel says so instead of
    // pretending it granted something new.
    const again = await t.mutation(internal.innerCircle._grantEmails, {
      emails: ["a@example.com", "b@example.com"],
      active: true,
    });
    expect(again.already).toBe(2);
    expect(again.granted).toBe(0);
  });
});

describe("the switch — OFF means no free premium anywhere", () => {
  it("is ON by default: a deployment with no settings row grants as before", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "default@example.com");

    const res = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "default@example.com",
      active: true,
    });
    expect(res.ok).toBe(true);
    const user = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(user.innerCircle.active).toBe(true);
    expect(resolveTier(user)).toBe("premium");
  });

  it("parks every grant and every premium gate reads free", async () => {
    const t = convexTest(schema, modules);
    const a = await seedUser(t, "one@example.com");
    const b = await seedUser(t, "two@example.com");
    for (const email of ["one@example.com", "two@example.com"]) {
      await t.mutation(internal.innerCircle._setPremiumAccessByEmail, { email, active: true });
    }

    await t.run((ctx: any) => setSwitchRow(ctx, false));
    await t.mutation(internal.innerCircle._applyFreePremiumSwitch, { enabled: false });

    for (const id of [a, b]) {
      const user = await t.run(async (ctx: any) => ctx.db.get(id));
      expect(user.innerCircle.active).toBe(false);
      expect(user.innerCircle.suspendedByOwner).toBe(true);
      expect(premiumGrant(user)).toBe(false);
      expect(resolveTier(user)).toBe("free");
    }
  });

  it("the grant list survives — switching back ON restores exactly those accounts", async () => {
    const t = convexTest(schema, modules);
    const a = await seedUser(t, "keep@example.com");
    const b = await seedUser(t, "gone@example.com");
    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "keep@example.com",
      active: true,
    });
    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "gone@example.com",
      active: true,
    });
    // The owner removes one person on purpose while the switch is ON.
    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "gone@example.com",
      active: false,
    });

    await t.run((ctx: any) => setSwitchRow(ctx, false));
    await t.mutation(internal.innerCircle._applyFreePremiumSwitch, { enabled: false });
    await t.run((ctx: any) => setSwitchRow(ctx, true));
    await t.mutation(internal.innerCircle._applyFreePremiumSwitch, { enabled: true });

    const kept = await t.run(async (ctx: any) => ctx.db.get(a));
    const removed = await t.run(async (ctx: any) => ctx.db.get(b));
    expect(resolveTier(kept)).toBe("premium");
    expect(kept.innerCircle.suspendedByOwner).toBe(false);
    // A removal is never undone by the switch.
    expect(resolveTier(removed)).toBe("free");
    expect(removed.innerCircle.active).toBe(false);
  });

  it("an email invited while the switch is OFF is saved, not granted", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "later@example.com");
    await t.run((ctx: any) => setSwitchRow(ctx, false));

    const res = await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "later@example.com",
      active: true,
    });
    expect(res.ok).toBe(true);
    const parked = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(parked.innerCircle.active).toBe(false);
    expect(parked.innerCircle.suspendedByOwner).toBe(true);
    expect(resolveTier(parked)).toBe("free");

    // Turning the switch on activates the parked invite.
    await t.run((ctx: any) => setSwitchRow(ctx, true));
    await t.mutation(internal.innerCircle._applyFreePremiumSwitch, { enabled: true });
    const live = await t.run(async (ctx: any) => ctx.db.get(userId));
    expect(live.innerCircle.active).toBe(true);
    expect(resolveTier(live)).toBe("premium");
  });

  it("records the pause in the subscription audit log", async () => {
    const t = convexTest(schema, modules);
    await seedUser(t, "audited@example.com");
    await t.run((ctx: any) => setSwitchRow(ctx, false));
    await t.mutation(internal.innerCircle._setPremiumAccessByEmail, {
      email: "audited@example.com",
      active: true,
    });
    const logs = await t.run(async (ctx: any) =>
      ctx.db.query("subscriptionLogs").collect(),
    );
    expect(logs.some((l: any) => l.action === "premium_access_paused")).toBe(true);
  });

  it("the public switch and the bulk grant are admin-password gated", async () => {
    const t = convexTest(schema, modules);
    await expect(
      t.mutation(api.innerCircle.setFreePremiumSwitch, {
        adminPassword: "wrong-password",
        enabled: false,
      } as any),
    ).rejects.toBeTruthy();
    await expect(
      t.query(api.innerCircle.getFreePremiumSwitch, {
        adminPassword: "wrong-password",
      } as any),
    ).rejects.toBeTruthy();
    await expect(
      t.mutation(api.innerCircle.setPremiumAccessForEmails, {
        adminPassword: "wrong-password",
        emails: ["nobody@example.com"],
        active: true,
      } as any),
    ).rejects.toBeTruthy();
  });
});

describe("the panel the owner opens", () => {
  const admin = readFileSync(resolve(__dirname, "../pages/Admin.tsx"), "utf8");

  it("asks for the emails first — one box, many addresses", () => {
    expect(admin).toContain("setPremiumAccessForEmails");
    expect(admin).toContain("<textarea");
    expect(admin).toContain("autoFocus");
    expect(admin).toContain("email, username or WhatsApp number");
  });

  it("has the on/off toggle wired to the server switch", () => {
    expect(admin).toContain("api.innerCircle.setFreePremiumSwitch");
    expect(admin).toContain("api.innerCircle.getFreePremiumSwitch");
    expect(admin).toContain('role="switch"');
    expect(admin).toContain("Free Premium access");
    expect(admin).toContain("when off, no premium");
  });

  it("says what OFF does — and that paid customers are untouched", () => {
    expect(admin).toContain("nobody gets Premium for free");
    expect(admin).toContain("Paid Basic/Premium customers are never affected");
  });

  it("gives every granted account its own on/off switch (owner's ask)", () => {
    // A real switch, named for the person, flipping that one account — not a
    // Remove/Restore button pair the owner has to decode.
    expect(admin).toContain("aria-label={`Premium access for ${");
    expect(admin).toContain("aria-checked={granted}");
    expect(admin).toContain("active: !granted");
    expect(admin).not.toContain("Remove access");
    expect(admin).not.toContain("Restore access");
  });

  it("counts a parked grant as ON — waiting for the master switch, not removed", () => {
    expect(admin).toContain("const granted = m.active || m.paused;");
    expect(admin).toContain("Saved · master switch off");
  });
});

describe("trials vs free vs paid — the 78 / 14 question", () => {
  const now = Date.now();

  it("a live trial is its own bucket, never a free user", () => {
    expect(pulseBucket({ trialStartedAt: now - DAY }, now)).toBe("trial");
  });

  it("a finished trial falls to free — the distributor then chooses a plan", () => {
    expect(
      pulseBucket({ trialStartedAt: now - 8 * DAY, trialEndedAt: now - DAY }, now),
    ).toBe("free");
    // An expired 7-day clock with no trialEndedAt stamp is free too.
    expect(pulseBucket({ trialStartedAt: now - 8 * DAY }, now)).toBe("free");
  });

  it("a parked grant is not a free user either", () => {
    expect(
      pulseBucket(
        { innerCircle: { active: false, suspendedByOwner: true } },
        now,
      ),
    ).toBe("paused");
  });

  it("paying plans always win over trials and grants", () => {
    const paying = { subscriptionExpiresAt: now + DAY, trialStartedAt: now - DAY };
    expect(pulseBucket({ ...paying, subscriptionPlan: "basic" }, now)).toBe("basic");
    expect(pulseBucket({ ...paying, subscriptionPlan: "premium" }, now)).toBe("premium");
    expect(
      pulseBucket(
        { ...paying, subscriptionPlan: "premium", innerCircle: { active: true } },
        now,
      ),
    ).toBe("premium");
  });
});
