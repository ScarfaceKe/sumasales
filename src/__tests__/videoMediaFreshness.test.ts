import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";

const modules = import.meta.glob("../convex/**/*.ts");
const NOW = Date.now();

async function seed(t: ReturnType<typeof convexTest>) {
  return t.run(async (ctx: any) => {
    const userId = await ctx.db.insert("users", {
      email: "fresh-video@example.com",
      name: "Fresh Video",
      username: "fresh_video",
      subscriptionPlan: "premium",
    });
    const productId = await ctx.db.insert("products", {
      name: "Fresh Video Product",
      category: "BF Suma",
      description: "desc",
      benefits: ["benefit"],
      usage: "as directed",
      keyIngredients: ["ingredient"],
      frequentlyAskedQuestions: [],
      price: "KES 1000",
      videoAdUrls: ["old.mp4"],
    });
    const base = {
      userId,
      productId,
      platform: "tiktok" as const,
      content: "",
      caption: "fresh media test",
      hashtags: [],
      mediaType: "video" as const,
      format: "feed" as const,
      postType: "product" as const,
      creator: "sumasales" as const,
      status: "scheduled" as const,
      whatsappClicks: 0,
      views: 0,
      engagement: 0,
    };
    const firstPostId = await ctx.db.insert("posts", {
      ...base,
      imageUrl: "old.mp4",
      mediaAssetCount: 1,
      scheduledAt: NOW + 60_000,
    });
    const secondPostId = await ctx.db.insert("posts", {
      ...base,
      imageUrl: "old.mp4",
      mediaAssetCount: 1,
      scheduledAt: NOW + 120_000,
    });
    return { userId, productId, firstPostId, secondPostId };
  });
}

describe("publish-time video freshness", () => {
  it("a new admin upload takes the next due post and each new file gets a turn", async () => {
    const t = convexTest(schema, modules);
    const seeded = await seed(t);

    // Admin uploads two new videos after the queue was already planned.
    await t.run(async (ctx: any) => {
      await ctx.db.patch(seeded.productId, {
        videoAdUrls: ["old.mp4", "new-1.mp4", "new-2.mp4"],
      });
    });

    const first = await t.mutation(internal.posts.refreshDuePostMedia, {
      postId: seeded.firstPostId,
    });
    expect(first.imageUrl).toBe("new-2.mp4");

    // The first post goes out; the second due post must take the OTHER new
    // file, not repeat the one that just published.
    await t.run(async (ctx: any) => {
      await ctx.db.patch(seeded.firstPostId, { status: "published", publishedAt: NOW });
    });
    const second = await t.mutation(internal.posts.refreshDuePostMedia, {
      postId: seeded.secondPostId,
    });
    expect(second.imageUrl).toBe("new-1.mp4");
  });

  it("keeps the planner's file when the pool has not changed", async () => {
    const t = convexTest(schema, modules);
    const seeded = await seed(t);

    const result = await t.mutation(internal.posts.refreshDuePostMedia, {
      postId: seeded.firstPostId,
    });
    expect(result.imageUrl).toBe("old.mp4");
  });

  it("reshuffles the future queue so queued posts carry the new videos", async () => {
    const t = convexTest(schema, modules);
    const seeded = await seed(t);

    await t.run(async (ctx: any) => {
      await ctx.db.patch(seeded.productId, {
        videoAdUrls: ["old.mp4", "new-1.mp4", "new-2.mp4"],
      });
    });

    const result = await t.mutation(internal.postPlanner.reshuffleScheduledMedia, {
      maxPosts: 10,
    });
    expect(result).toMatchObject({ dryRun: false, scanned: 2, changed: 2, done: true });

    // A second pass has nothing left to move.
    const again = await t.mutation(internal.postPlanner.reshuffleScheduledMedia, {
      maxPosts: 10,
    });
    expect(again.changed).toBe(0);

    const queued = await t.run(async (ctx: any) =>
      ctx.db
        .query("posts")
        .withIndex("by_user_status", (q: any) =>
          q.eq("userId", seeded.userId).eq("status", "scheduled"),
        )
        .collect(),
    );
    expect(queued.map((post: any) => post.imageUrl)).toEqual(["new-2.mp4", "new-1.mp4"]);
  });

  it("keeps the same cutoff while walking past the first page", async () => {
    const t = convexTest(schema, modules);
    const seeded = await seed(t);
    await t.run(async (ctx: any) => {
      await ctx.db.patch(seeded.productId, {
        videoAdUrls: ["old.mp4", "new.mp4"],
      });
      await ctx.db.insert("posts", {
        userId: seeded.userId,
        productId: seeded.productId,
        platform: "tiktok",
        content: "",
        caption: "third slot",
        hashtags: [],
        imageUrl: "old.mp4",
        mediaType: "video",
        format: "feed",
        postType: "product",
        creator: "sumasales",
        status: "scheduled",
        scheduledAt: NOW + 180_000,
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      });
    });

    const first = await t.mutation(internal.postPlanner.reshuffleScheduledMedia, { maxPosts: 2 });
    expect(first.done).toBe(false);
    expect(first.nextCursor).toBeTruthy();
    expect(typeof first.cutoff).toBe("number");

    const second = await t.mutation(internal.postPlanner.reshuffleScheduledMedia, {
      cursor: first.nextCursor,
      cutoff: first.cutoff,
      maxPosts: 2,
    });
    expect(second.done).toBe(true);
    expect(second.scanned).toBe(1);
  });

  it("turns existing image slots into video slots for a product with new videos", async () => {
    const t = convexTest(schema, modules);
    const seeded = await seed(t);
    const { productId, postIds } = await t.run(async (ctx: any) => {
      await ctx.db.patch(seeded.userId, { subscriptionExpiresAt: NOW + 30 * 24 * 60 * 60 * 1000 });
      const productId = await ctx.db.insert("products", {
        name: "Newly Videoed Product",
        category: "BF Suma",
        description: "desc",
        benefits: ["benefit"],
        usage: "as directed",
        keyIngredients: ["ingredient"],
        frequentlyAskedQuestions: [],
        price: "KES 1000",
        adImageUrls: ["photo.jpg"],
        videoAdUrls: ["video-old.mp4", "video-new.mp4"],
      });
      const base = {
        userId: seeded.userId,
        productId,
        platform: "facebook" as const,
        content: "",
        caption: "Scheduled post for Newly Videoed Product",
        hashtags: [],
        mediaType: "image" as const,
        format: "feed" as const,
        postType: "product" as const,
        creator: "sumasales" as const,
        status: "scheduled" as const,
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      };
      const first = await ctx.db.insert("posts", {
        ...base,
        imageUrl: "photo.jpg",
        scheduledAt: NOW + 24 * 60 * 60 * 1000,
      });
      const second = await ctx.db.insert("posts", {
        ...base,
        imageUrl: "photo.jpg",
        scheduledAt: NOW + 48 * 60 * 60 * 1000,
      });
      const story = await ctx.db.insert("posts", {
        ...base,
        imageUrl: "photo.jpg",
        format: "story",
        scheduledAt: NOW + 24 * 60 * 60 * 1000 + 60 * 60 * 1000,
      });
      const freeUserId = await ctx.db.insert("users", {
        email: "free-video@example.com",
        name: "Free Video",
        username: "free_video",
        subscriptionPlan: "free",
      });
      const freePost = await ctx.db.insert("posts", {
        ...base,
        userId: freeUserId,
        imageUrl: "photo.jpg",
        scheduledAt: NOW + 2 * 60 * 60 * 1000,
      });
      return { productId, postIds: [first, second, story, freePost] };
    });

    const dry = await t.mutation(internal.postPlanner.scheduleMissingProductVideos, {
      productId,
      dryRun: true,
    });
    expect(dry).toMatchObject({ dryRun: true, converted: 2 });
    const untouched = await t.run(async (ctx: any) => ctx.db.get(postIds[0]));
    expect(untouched?.mediaType).toBe("image");

    const real = await t.mutation(internal.postPlanner.scheduleMissingProductVideos, { productId });
    expect(real.converted).toBe(2);
    // Running the repair again must not convert a second pair of slots.
    const again = await t.mutation(internal.postPlanner.scheduleMissingProductVideos, { productId });
    expect(again.converted).toBe(0);
    const posts = await t.run(async (ctx: any) =>
      ctx.db.query("posts").collect(),
    );
    const converted = posts.filter((post: any) => post.productId === productId && post.mediaType === "video");
    expect(converted).toHaveLength(2);
    expect(converted.map((post: any) => post.imageUrl).sort()).toEqual(["video-new.mp4", "video-old.mp4"]);
    expect(converted.every((post: any) => post.mediaAssetCount === 2)).toBe(true);
    const story = posts.find((post: any) => post._id === postIds[2]);
    expect(story?.mediaType).toBe("image");
    const freePost = posts.find((post: any) => post._id === postIds[3]);
    expect(freePost?.mediaType).toBe("image");
  });

  it("leaves a distributor's own scheduled file alone", async () => {
    const t = convexTest(schema, modules);
    const seeded = await seed(t);
    const manualId = await t.run(async (ctx: any) => {
      const id = await ctx.db.insert("posts", {
        userId: seeded.userId,
        productId: seeded.productId,
        platform: "tiktok",
        content: "my own post",
        caption: "my own post",
        hashtags: [],
        imageUrl: "manual.mp4",
        mediaType: "video",
        format: "feed",
        status: "scheduled",
        scheduledAt: NOW + 30_000,
        postType: "product",
        whatsappClicks: 0,
        views: 0,
        engagement: 0,
      });
      await ctx.db.patch(seeded.productId, {
        videoAdUrls: ["old.mp4", "new-1.mp4", "new-2.mp4"],
      });
      return id;
    });

    const refreshed = await t.mutation(internal.posts.refreshDuePostMedia, { postId: manualId });
    expect(refreshed.imageUrl).toBe("manual.mp4");

    await t.mutation(internal.postPlanner.reshuffleScheduledMedia, { maxPosts: 10 });
    const manual = await t.run(async (ctx: any) => ctx.db.get(manualId));
    expect(manual?.imageUrl).toBe("manual.mp4");
  });
});
