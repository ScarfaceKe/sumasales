/**
 * EVERY LIKE GETS ITS DM (owner's rule, 24 Oct 2026): "every like should get
 * a dm that is connected to the post they liked".
 *
 * The engine could silently drop three kinds of like:
 *   1. a liker's SECOND product — the old dedupe was per liker, not per
 *      product, so a like under a different post was ignored for 30 days;
 *   2. a like that arrived while the account already had a DM that day — the
 *      lead was marked "failed" instead of waiting for the next day;
 *   3. likes under older posts — the native poller re-read the newest three
 *      posts forever and never touched the rest of the 7-day window.
 *
 * These tests pin the repaired behaviour at the database level.
 */
import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";

const modules = import.meta.glob("../convex/**/*.ts");
const DAY = 24 * 60 * 60 * 1000;

async function seed(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx: any) => {
    const userId = await ctx.db.insert("users", {
      email: "likes@example.com",
      name: "Like Owner",
      username: "like_owner",
      whatsappNumber: "+254712345678",
      subscriptionPlan: "premium",
      subscriptionExpiresAt: Date.now() + 30 * DAY,
    });
    const productA = await ctx.db.insert("products", {
      name: "Product A",
      category: "BF Suma",
      description: "A",
      benefits: ["a"],
      usage: "as directed",
      keyIngredients: ["a"],
      frequentlyAskedQuestions: [],
      price: "KES 1000",
    });
    const productB = await ctx.db.insert("products", {
      name: "Product B",
      category: "BF Suma",
      description: "B",
      benefits: ["b"],
      usage: "as directed",
      keyIngredients: ["b"],
      frequentlyAskedQuestions: [],
      price: "KES 2000",
    });
    const mkPost = (productId: any, facebookPostId: string, extra: any = {}) =>
      ctx.db.insert("posts", {
        userId,
        productId,
        platform: "facebook",
        content: "",
        caption: "caption",
        hashtags: [],
        status: "published",
        publishedAt: Date.now() - 60_000,
        postType: "product",
        creator: "sumasales",
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
        facebookPostId,
        ...extra,
      });
    const postA = await mkPost(productA, "fb-post-a");
    const postB = await mkPost(productB, "fb-post-b");
    return { userId, productA, productB, postA, postB };
  });
}

describe("a like is recorded per PRODUCT, not per person", () => {
  it("records a like under a different product even when the liker already has a lead", async () => {
    const t = convexTest(schema, modules);
    const s = await seed(t);

    const first = await t.mutation(internal.likeLeadsStore._recordLiker, {
      userId: s.userId,
      likerId: "liker-1",
      likerName: "Amina",
      postId: s.postA,
      productName: "Product A",
      platform: "facebook",
    });
    expect(first).toBe(true);

    // Same product again (another post) inside the dedupe window → no repeat
    // DM about the same product (anti-spam).
    const sameProduct = await t.mutation(internal.likeLeadsStore._recordLiker, {
      userId: s.userId,
      likerId: "liker-1",
      likerName: "Amina",
      postId: s.postA,
      productName: "Product A",
      platform: "facebook",
    });
    expect(sameProduct).toBe(false);

    // A DIFFERENT product → a new lead. This used to be dropped silently.
    const differentProduct = await t.mutation(internal.likeLeadsStore._recordLiker, {
      userId: s.userId,
      likerId: "liker-1",
      likerName: "Amina",
      postId: s.postB,
      productName: "Product B",
      platform: "facebook",
    });
    expect(differentProduct).toBe(true);

    const rows = await t.run(async (ctx: any) =>
      ctx.db
        .query("likeLeads")
        .withIndex("by_liker", (q: any) =>
          q.eq("userId", s.userId).eq("likerId", "liker-1"),
        )
        .collect(),
    );
    expect(rows).toHaveLength(2);
  });

  it("still honors a refusal forever — on every product", async () => {
    const t = convexTest(schema, modules);
    const s = await seed(t);

    await t.mutation(internal.likeLeadsStore._recordLiker, {
      userId: s.userId,
      likerId: "refuser",
      likerName: "Refuser",
      postId: s.postA,
      productName: "Product A",
      platform: "facebook",
    });
    const lead = await t.run(async (ctx: any) =>
      ctx.db
        .query("likeLeads")
        .withIndex("by_liker", (q: any) =>
          q.eq("userId", s.userId).eq("likerId", "refuser"),
        )
        .first(),
    );
    await t.run(async (ctx: any) =>
      ctx.db.patch(lead._id, { status: "declined" }),
    );

    const again = await t.mutation(internal.likeLeadsStore._recordLiker, {
      userId: s.userId,
      likerId: "refuser",
      likerName: "Refuser",
      postId: s.postB,
      productName: "Product B",
      platform: "facebook",
    });
    expect(again).toBe(false);
  });
});

describe("a like held by the one-DM-per-day cap waits, it does not die", () => {
  it("a notBefore stamp keeps the lead out of the claim until it is due", async () => {
    const t = convexTest(schema, modules);
    const s = await seed(t);
    await t.mutation(internal.likeLeadsStore._recordLiker, {
      userId: s.userId,
      likerId: "capped",
      likerName: "Capped",
      postId: s.postA,
      productName: "Product A",
      platform: "facebook",
    });
    const lead = await t.run(async (ctx: any) =>
      ctx.db
        .query("likeLeads")
        .withIndex("by_liker", (q: any) =>
          q.eq("userId", s.userId).eq("likerId", "capped"),
        )
        .first(),
    );

    // The DM sweep found the account was already DMed today: retry tomorrow.
    await t.run(async (ctx: any) =>
      ctx.db.patch(lead._id, {
        status: "pending",
        notBefore: Date.now() + DAY,
      }),
    );
    expect(await t.mutation(internal.likeLeadsStore._claimDue, { limit: 5 })).toHaveLength(0);

    // Once the day cap has passed, the like is claimed like any other.
    await t.run(async (ctx: any) =>
      ctx.db.patch(lead._id, { notBefore: Date.now() - 1 }),
    );
    const claimed = await t.mutation(internal.likeLeadsStore._claimDue, {
      limit: 5,
    });
    expect(claimed.map((c: any) => c._id)).toContain(lead._id);
  });
});

describe("a deferred like is never aged out", () => {
  it("skip stale-marking a lead that is waiting for its turn", async () => {
    const t = convexTest(schema, modules);
    const s = await seed(t);
    const make = (likerId: string) =>
      t.mutation(internal.likeLeadsStore._recordLiker, {
        userId: s.userId,
        likerId,
        likerName: likerId,
        postId: s.postA,
        productName: "Product A",
        platform: "facebook",
      });
    await make("waiting");
    await make("abandoned");

    const rows = await t.run(async (ctx: any) =>
      ctx.db.query("likeLeads").collect(),
    );
    const waiting = rows.find((r: any) => r.likerId === "waiting");
    const abandoned = rows.find((r: any) => r.likerId === "abandoned");
    const eightDaysAgo = Date.now() - 8 * DAY;
    await t.run(async (ctx: any) => {
      await ctx.db.patch(waiting._id, {
        updatedAt: eightDaysAgo,
        notBefore: Date.now() + DAY,
      });
      await ctx.db.patch(abandoned._id, { updatedAt: eightDaysAgo });
    });

    await t.mutation(internal.likeLeadsStore._markStale, {});

    const after = await t.run(async (ctx: any) => ({
      waiting: await ctx.db.get(waiting._id),
      abandoned: await ctx.db.get(abandoned._id),
    }));
    expect(after.waiting.status).toBe("pending");
    expect(after.abandoned.status).toBe("failed");
  });
});

describe("a reply lands on the product it is actually about", () => {
  it("picks the last-contacted lead, not the most recently edited row", async () => {
    const t = convexTest(schema, modules);
    const s = await seed(t);
    const now = Date.now();
    const insert = (likerId: string, productName: string, extra: any) =>
      t.run(async (ctx: any) =>
        ctx.db.insert("likeLeads", {
          userId: s.userId,
          likerId,
          likerName: likerId,
          platform: "facebook",
          productName,
          status: "dmed",
          createdAt: now - 3 * DAY,
          updatedAt: now - 2 * DAY,
          ...extra,
        }),
      );
    // Product A was contacted two days ago; Product B an hour ago.
    const leadA = await insert("multi", "Product A", { dmedAt: now - 2 * DAY });
    const leadB = await insert("multi", "Product B", { dmedAt: now - 60 * 60 * 1000 });

    expect(
      (await t.query(internal.likeLeadsStore._findLeadByLiker, {
        userId: s.userId,
        likerId: "multi",
      }))?._id,
    ).toBe(leadB);

    // A follow-up about Product A is the newest real contact → replies to it
    // belong to A even though B's intro row was edited more recently.
    await t.run(async (ctx: any) =>
      ctx.db.patch(leadA, { followUpSentAt: now - 60 * 1000 }),
    );
    expect(
      (await t.query(internal.likeLeadsStore._findLeadByLiker, {
        userId: s.userId,
        likerId: "multi",
      }))?._id,
    ).toBe(leadA);
  });

  it("never lets another product hide a refusal", async () => {
    const t = convexTest(schema, modules);
    const s = await seed(t);
    const now = Date.now();
    const base = {
      userId: s.userId,
      likerId: "refused-multi",
      likerName: "Refused",
      platform: "facebook" as const,
      createdAt: now - 3 * DAY,
      updatedAt: now - 2 * DAY,
    };
    const declined = await t.run(async (ctx: any) =>
      ctx.db.insert("likeLeads", {
        ...base,
        productName: "Product A",
        status: "declined",
        updatedAt: now - 3 * DAY,
      }),
    );
    await t.run(async (ctx: any) =>
      ctx.db.insert("likeLeads", {
        ...base,
        productName: "Product B",
        status: "dmed",
        dmedAt: now - 60 * 1000,
        updatedAt: now - 60 * 1000,
      }),
    );

    const found = await t.query(internal.likeLeadsStore._findLeadByLiker, {
      userId: s.userId,
      likerId: "refused-multi",
    });
    expect(found?._id).toBe(declined);
    expect(found?.status).toBe("declined");
  });
});

describe("the native poller starts from an empty cursor", () => {
  it("handles the initial null without an argument validation error", async () => {
    const t = convexTest(schema, modules);
    const step = await t.action(internal.likeLeads._pollPage, {});
    expect(step).toMatchObject({
      scanned: 0,
      newLikers: 0,
      premiumUsers: 0,
      done: true,
    });
  });

  it("saves the pagination continuation and advances on the next poll", async () => {
    const t = convexTest(schema, modules);
    await t.run(async (ctx: any) => {
      for (let i = 0; i < 401; i++) {
        await ctx.db.insert("users", {
          email: `poller-${i}@example.com`,
          name: `Poller ${i}`,
          username: `poller_${i}`,
          whatsappNumber: "+254712345678",
        });
      }
    });

    const first = await t.action(internal.likeLeads._pollPage, {});
    expect(first.done).toBe(false);
    const saved = await t.run(async (ctx: any) =>
      ctx.db.query("likeLeadCursors").first(),
    );
    expect(typeof saved?.cursor).toBe("string");

    const second = await t.action(internal.likeLeads._pollPage, {});
    expect(second.done).toBe(true);
    const cleared = await t.run(async (ctx: any) =>
      ctx.db.query("likeLeadCursors").first(),
    );
    expect(cleared?.cursor).toBeUndefined();
  });
});

describe("the native poller reaches EVERY post in the window", () => {
  it("walks least-recently-polled posts first instead of the newest three forever", async () => {
    const t = convexTest(schema, modules);
    const s = await seed(t);
    // postA was just polled; postB has never been read.
    await t.run(async (ctx: any) =>
      ctx.db.patch(s.postA, { likersPolledAt: Date.now() }),
    );

    const rows = await t.query(internal.likeLeadsStore._recentFbPosts, {
      userId: s.userId,
      cutoff: Date.now() - 7 * DAY,
      limit: 3,
    });
    expect(rows.map((r: any) => r._id)).toEqual([s.postB, s.postA]);

    // Reading postB moves it to the back — every post takes its turn.
    await t.mutation(internal.likeLeadsStore._stampPostPolled, {
      postId: s.postB,
    });
    const after = await t.query(internal.likeLeadsStore._recentFbPosts, {
      userId: s.userId,
      cutoff: Date.now() - 7 * DAY,
      limit: 3,
    });
    expect(after[after.length - 1]._id).toBe(s.postB);
  });
});
