import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
// Upload guard rules live in securityPolicy.ts (pinned by tests).
import { validateMediaUpload, resolveUploadMimeType } from "./securityPolicy";
import { withBrandHashtagsLast } from "./brand";
import { resolveTier } from "./miniAi";

// ─── Constants ───────────────────────────────────────────────────────────────
const MAX_VIDEO_DURATION_SECONDS = 60; // 1 minute max
const MAX_VIDEOS_PER_DAY = 3;
const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50MB max

// ─── Helper: Get authenticated user ID ───────────────────────────────────────
async function requireAuth(ctx: { auth: { getUserIdentity: () => Promise<null | { subject: string }> } }) {
  const userId = await getAuthUserId(ctx as any);
  if (!userId) throw new Error("Not authenticated — please sign in to upload videos.");
  return userId;
}

// ─── Helper: Get today's upload count for a user ─────────────────────────────
async function getTodayUploadCount(ctx: any, userId: string): Promise<number> {
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const todayStartMs = todayStart.getTime();

  const videos = await ctx.db
    .query("videoGallery")
    .withIndex("by_user_uploaded", (q: any) =>
      q.eq("userId", userId).gte("uploadedAt", todayStartMs),
    )
    .collect();

  return videos.length;
}

// ─── AI ENFORCEMENT GUARD ────────────────────────────────────────────────────
// This function is the SINGLE source of truth for distributor isolation.
// It is called before ANY video posting operation.
// CRITICAL RULE: Distributor A's videos MUST NEVER be posted to Distributor B's accounts.
// This guard guarantees that rule is NEVER bypassed.
async function enforceDistributorIsolation(
  ctx: any,
  videoId: string,
  userId: string,
  socialAccountId: string,
): Promise<{
  allowed: boolean;
  blockReason?: string;
  isolationCheck: {
    videoOwnerMatches: boolean;
    socialAccountOwnerMatches: boolean;
    passed: boolean;
  };
}> {
  // 1. Verify the video belongs to the requesting user
  const video = await ctx.db.get(videoId);
  if (!video) {
    return {
      allowed: false,
      blockReason: "Video not found",
      isolationCheck: { videoOwnerMatches: false, socialAccountOwnerMatches: false, passed: false },
    };
  }

  const videoOwnerMatches = video.userId === userId;

  // 2. Verify the social account belongs to the requesting user
  const socialAccount = await ctx.db.get(socialAccountId);
  if (!socialAccount) {
    return {
      allowed: false,
      blockReason: "Social account not found",
      isolationCheck: { videoOwnerMatches, socialAccountOwnerMatches: false, passed: false },
    };
  }

  const socialAccountOwnerMatches = socialAccount.userId === userId;

  // 3. BOTH must match — this is the isolation guarantee
  const passed = videoOwnerMatches && socialAccountOwnerMatches;

  if (!passed) {
    const reason = !videoOwnerMatches
      ? `BLOCKED: Video belongs to distributor ${video.userId}, not ${userId}. Cross-distributor posting is prohibited.`
      : `BLOCKED: Social account belongs to distributor ${socialAccount.userId}, not ${userId}. Cannot post to another distributor's account.`;

    // Log the attempted violation
    await ctx.db.insert("videoPostingLog", {
      videoId,
      userId,
      platform: socialAccount.platform,
      socialAccountId,
      postedAt: Date.now(),
      status: "blocked",
      blockReason: reason,
      isolationCheck: { videoOwnerMatches, socialAccountOwnerMatches, passed },
    });

    return {
      allowed: false,
      blockReason: reason,
      isolationCheck: { videoOwnerMatches, socialAccountOwnerMatches, passed },
    };
  }

  return {
    allowed: true,
    isolationCheck: { videoOwnerMatches, socialAccountOwnerMatches, passed },
  };
}

// ─── Generate upload URL ─────────────────────────────────────────────────────
export const generateUploadUrl = mutation({
  args: {
    fileType: v.string(),
    fileSizeBytes: v.number(),
    // Phone pickers leave fileType empty — the filename extension is the
    // fallback signal of what the file actually is.
    originalFileName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    // PREMIUM-ONLY UPLOADS: no storage URL is even minted for free or basic —
    // the UI gate is advisory; this is the one that matters. Live tier
    // re-read, so a downgrade applies instantly.
    const user = await ctx.db.get(userId);
    if (!user || resolveTier(user) !== "premium") {
      throw new Error(
        "Video uploads are a Premium feature. Upgrade to Premium + AI to upload your own videos.",
      );
    }

    // Server-side type/size gate BEFORE handing out a storage URL — the
    // browser's own checks are advisory only (a modified client can skip them).
    // Distributor phones: legacy camera formats (AVI/MKV/3GP) stay allowed.
    // fileType can arrive EMPTY from phone pickers — resolve it from the
    // filename before validating, same resolver the admin lane uses.
    const effectiveType = resolveUploadMimeType(args.fileType, args.originalFileName);
    const verdict = validateMediaUpload(effectiveType, args.fileSizeBytes, {
      allowExtendedVideo: true,
    });
    if (!verdict.ok) throw new Error(verdict.error);

    // Distributor gallery cap is tighter than the admin promo cap (50MB).
    if (args.fileSizeBytes > MAX_FILE_SIZE_BYTES) {
      throw new Error(
        `Video too large: ${(args.fileSizeBytes / 1024 / 1024).toFixed(1)}MB. Maximum allowed is 50MB.`,
      );
    }

    // Check daily upload limit
    const todayCount = await getTodayUploadCount(ctx, userId);
    if (todayCount >= MAX_VIDEOS_PER_DAY) {
      throw new Error(
        `Daily upload limit reached: ${MAX_VIDEOS_PER_DAY} videos per day. Try again tomorrow.`,
      );
    }

    return await ctx.storage.generateUploadUrl();
  },
});

// ─── Save video after upload (client calls this after uploading to storage) ───
// Product selection is REQUIRED — distributor must choose which product this video promotes.
// Videos longer than 60s are accepted but will be trimmed to 60s when posted.
export const saveVideo = mutation({
  args: {
    videoStorageId: v.id("_storage"),
    productId: v.id("products"), // REQUIRED: must choose a product first
    title: v.string(),
    description: v.optional(v.string()),
    durationSeconds: v.number(),
    fileSizeBytes: v.number(),
    mimeType: v.string(),
    deviceInfo: v.optional(v.string()),
  },    handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    // ─── PREMIUM-ONLY UPLOADS (owner's plan rule) ─────────────────────────
    // Video upload is a PREMIUM feature — Basic and Free never get here. The
    // tier is re-resolved from the live user row (subscription validity,
    // trial, Inner Circle), so a downgrade applies instantly.
    const user = await ctx.db.get(userId);
    if (!user || resolveTier(user) !== "premium") {
      throw new Error(
        "Video uploads are a Premium feature. Upgrade to Premium + AI to upload your own videos.",
      );
    }

    // ─── Validate product selection ────────────────────────────────────────
    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Selected product not found.");

    // Verify the distributor has this product selected
    const distProduct = await ctx.db
      .query("distributorProducts")
      .withIndex("by_user", (q: any) =>
        q.eq("userId", userId).eq("productId", args.productId),
      )
      .first();
    if (!distProduct) {
      throw new Error(
        `You haven't selected "${product.name}" yet. Go to Product Selection to choose the products you want to promote before uploading videos.`,
      );
    }

    // ─── Validation ───────────────────────────────────────────────────────
    // Verify the ACTUAL stored object (not the browser's claims): read the
    // file's metadata from object storage and enforce type + size there. The
    // bytes live ONLY in object storage — this row keeps a URL reference, so
    // the database never holds file contents. Rejected objects are deleted
    // immediately so failed uploads never orphan bytes in storage.
    const storedFile = await ctx.db.system.get("_storage", args.videoStorageId);
    if (!storedFile) {
      throw new Error("Uploaded file not found in storage. Please upload again.");
    }
    const storedVerdict = validateMediaUpload(storedFile.contentType ?? "", storedFile.size, {
      allowExtendedVideo: true,
    });
    const sizeMismatch = storedFile.size !== args.fileSizeBytes;
    const tooBig = storedFile.size > MAX_FILE_SIZE_BYTES;
    if (!storedVerdict.ok || sizeMismatch || tooBig) {
      try {
        await ctx.storage.delete(args.videoStorageId);
      } catch (err) {
        console.warn("rejected upload cleanup skipped:", err instanceof Error ? err.message : err);
      }
      if (sizeMismatch) {
        throw new Error(
          "File size mismatch — the stored file differs from the one you selected. Please upload again.",
        );
      }
      if (!storedVerdict.ok) throw new Error(storedVerdict.error);
      throw new Error(
        `Video too large: ${(storedFile.size / 1024 / 1024).toFixed(1)}MB. Maximum allowed is 50MB.`,
      );
    }

    // 3. Daily limit check
    const todayCount = await getTodayUploadCount(ctx, userId);
    if (todayCount >= MAX_VIDEOS_PER_DAY) {
      throw new Error(
        `Daily upload limit reached: ${MAX_VIDEOS_PER_DAY} videos per day. Try again in 24 hours.`,
      );
    }

    // 4. Duration handling — accept >60s but mark for trimming
    const wasTrimmed = args.durationSeconds > MAX_VIDEO_DURATION_SECONDS;
    const storedDuration = wasTrimmed ? MAX_VIDEO_DURATION_SECONDS : args.durationSeconds;

    // ─── Store the video ──────────────────────────────────────────────────
    const videoId = await ctx.db.insert("videoGallery", {
      userId,
      productId: args.productId,
      videoStorageId: args.videoStorageId,
      title: args.title.slice(0, 200),
      description: args.description?.slice(0, 500),
      durationSeconds: storedDuration,
      wasTrimmed,
      fileSizeBytes: args.fileSizeBytes,
      mimeType: args.mimeType,
      deviceInfo: args.deviceInfo,
      uploadedAt: Date.now(),
      status: "ready",
      postedPlatforms: [],
    });

    // ─── Build success message ────────────────────────────────────────────
    const trimNote = wasTrimmed
      ? ` Note: Your video is ${args.durationSeconds}s long. It will be trimmed to the first 60 seconds when posted.`
      : "";

    return {
      success: true,
      videoId,
      productName: product.name,
      remaining: MAX_VIDEOS_PER_DAY - todayCount - 1,
      wasTrimmed,
      message: `Video saved for "${product.name}"! It will be posted to your social accounts when the AI determines the best time.${trimNote} You have ${MAX_VIDEOS_PER_DAY - todayCount - 1} upload${MAX_VIDEOS_PER_DAY - todayCount - 1 !== 1 ? "s" : ""} remaining today.`,
    };
  },
});

// ─── List my videos (gallery view) ──────────────────────────────────────────
export const listMyVideos = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    // Bounded read: index-walk the 200 most recent uploads instead of
    // collecting the account's whole history (3/day still adds up over a
    // year — re-signing URLs for every video ever uploaded on every gallery
    // open is wasted read bandwidth). Older videos remain in storage; the
    // gallery shows the recent window.
    const videos = await ctx.db
      .query("videoGallery")
      .withIndex("by_user_uploaded", (q) => q.eq("userId", userId))
      .order("desc")
      .take(200);

    // Attach storage URLs and product names
    const videosWithUrls = await Promise.all(
      videos.map(async (vid) => {
        const url = await ctx.storage.getUrl(vid.videoStorageId);
        const product = await ctx.db.get(vid.productId);
        return {
          ...vid,
          videoUrl: url,
          thumbnailUrl: vid.thumbnailStorageId
            ? await ctx.storage.getUrl(vid.thumbnailStorageId)
            : null,
          productName: product?.name || "Unknown Product",
          productCategory: product?.category || "",
        };
      }),
    );

    return videosWithUrls;
  },
});

// ─── Get today's upload stats ───────────────────────────────────────────────
export const getUploadStats = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { todayCount: 0, remaining: MAX_VIDEOS_PER_DAY, maxPerDay: MAX_VIDEOS_PER_DAY };

    const todayCount = await getTodayUploadCount(ctx, userId);
    return {
      todayCount,
      remaining: Math.max(0, MAX_VIDEOS_PER_DAY - todayCount),
      maxPerDay: MAX_VIDEOS_PER_DAY,
      maxDurationSeconds: MAX_VIDEO_DURATION_SECONDS,
    };
  },
});

// ─── Delete a video ─────────────────────────────────────────────────────────
export const deleteVideo = mutation({
  args: { videoId: v.id("videoGallery") },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const video = await ctx.db.get(args.videoId);
    if (!video) throw new Error("Video not found.");
    if (video.userId !== userId) {
      throw new Error("You can only delete your own videos.");
    }

    // Delete from storage first
    try {
      await ctx.storage.delete(video.videoStorageId);
    } catch {
      // Storage delete may fail if already removed; continue with DB delete
    }

    await ctx.db.delete(args.videoId);
    return { success: true };
  },
});

// ─── Post video to social media (with AI isolation enforcement) ─────────────
export const postVideoToSocial = mutation({
  args: {
    videoId: v.id("videoGallery"),
    socialAccountId: v.id("connectedAccounts"),
    caption: v.optional(v.string()),
    hashtags: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    // ─── PREMIUM-ONLY POSTING (owner's plan rule — same gate as upload) ──
    // A distributor's own videos only go out while their plan is premium:
    // tier is re-resolved from the live user row (subscription validity,
    // trial, Inner Circle) so a downgrade applies instantly. Without this
    // gate a downgraded account could still push its gallery videos out.
    const postingUser = await ctx.db.get(userId);
    if (!postingUser || resolveTier(postingUser) !== "premium") {
      throw new Error(
        "Posting your videos is a Premium feature. Upgrade to Premium + AI to post them.",
      );
    }

    // ─── AI ISOLATION GUARD ──────────────────────────────────────────────
    // This is the CRITICAL enforcement point.
    // Distributor A's video CANNOT be posted to Distributor B's accounts.
    const isolation = await enforceDistributorIsolation(
      ctx,
      args.videoId,
      userId,
      args.socialAccountId,
    );

    if (!isolation.allowed) {
      throw new Error(
        `Video posting blocked by security policy: ${isolation.blockReason}. ` +
          `This incident has been logged. Each distributor's content is strictly isolated to their own social accounts.`,
      );
    }

    // ─── Fetch references ────────────────────────────────────────────────
    const video = await ctx.db.get(args.videoId);
    if (!video) throw new Error("Video not found.");

    const socialAccount = await ctx.db.get(args.socialAccountId);
    if (!socialAccount) throw new Error("Social account not found.");
    if (!socialAccount.isActive) throw new Error("Social account is not active.");

    // ─── RULE 1: pin ownership on the post (the confidential-video rule) ──
    // The post row now carries the gallery id AND the video's owner. The
    // publisher re-verifies both at publish time (posts.getVideoForPost),
    // so even months later nothing can push this video out of a different
    // distributor's account. Confidence and audit trail unchanged.
    await ctx.db.patch(args.videoId, { status: "posting" });

    // ─── Post to the platform ────────────────────────────────────────────
    // NOTE: Actual API posting happens via Convex actions (server-side).
    // This mutation records the intent and creates the post record.
    // The action layer will call Facebook/Instagram/TikTok APIs.
    const postId = await ctx.db.insert("posts", {
      userId,
      platform: socialAccount.platform,
      content: args.caption || video.title,
      caption: args.caption || video.title,
      // Owner's rule: brand hashtags are compulsory on every post.
      hashtags: withBrandHashtagsLast(args.hashtags),
      mediaType: "video",
      // RULE 1 — CONFIDENTIALITY PINS: the file reference travels with its
      // owner. getVideoForPost refuses any post whose pinned owner ≠ post
      // owner, so cross-distributor posting is impossible at publish time.
      videoGalleryId: args.videoId,
      videoOwnerUserId: userId,
      status: "scheduled", // Will be updated to "published" by the action
      // REQUIRED for the publisher: the due-posts sweep matches posts via the
      // (status, scheduledAt) index — a scheduled row without scheduledAt is
      // invisible to it and would sit unpublished forever.
      scheduledAt: Date.now(),
      postType: "promotion",
      creator: "user",
      whatsappClicks: 0,
      views: 0,
      engagement: 0,
    });

    // ─── Log the posting with isolation verification ─────────────────────
    await ctx.db.insert("videoPostingLog", {
      videoId: args.videoId,
      userId,
      platform: socialAccount.platform,
      socialAccountId: args.socialAccountId,
      postedAt: Date.now(),
      status: "success",
      postId,
      isolationCheck: isolation.isolationCheck,
    });

    // ─── Update video status and posting history ─────────────────────────
    const updatedPostedPlatforms = [
      ...video.postedPlatforms,
      {
        platform: socialAccount.platform,
        postedAt: Date.now(),
        postId,
        status: "success" as const,
      },
    ];

    await ctx.db.patch(args.videoId, {
      status: "posted",
      postedPlatforms: updatedPostedPlatforms,
    });

    // RULE 1 companion mechanisms live in posts.ts: markVideoPostedInternal
    // (publisher reports success back to the gallery row) and
    // failStalePostingVideos (videos stuck in "posting" 24h+ auto-fail).

    return {
      success: true,
      postId,
      platform: socialAccount.platform,
      isolationVerified: true,
    };
  },
});

// ─── Post video via a ZERNIO-connected account (manual Post Now) ────────────
// The legacy postVideoToSocial only accepts ids from the legacy OAuth
// connectedAccounts table — but distributors connect through Zernio (two-key
// lane), so the Video Gallery picker listed nothing for them. This mutation
// accepts a zernioAccounts id and records the SAME owner-pinned scheduled
// post the 15-minute publisher sweep already publishes through the Zernio
// lane — so every gate the sweep applies (tier re-check, caption library /
// AI captions, brand hashtags, store-link scrub, TikTok daily quota,
// ownership re-verification) is inherited unchanged. Nothing is duplicated:
// this row simply IS the scheduled post the sweep publishes.
export const postVideoViaZernio = mutation({
  args: {
    videoId: v.id("videoGallery"),
    zernioAccountId: v.id("zernioAccounts"),
    caption: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    // Same premium gate as the legacy lane: tier is re-resolved from the
    // live user row so a downgrade applies instantly.
    const postingUser = await ctx.db.get(userId);
    if (!postingUser || resolveTier(postingUser) !== "premium") {
      throw new Error(
        "Posting your videos is a Premium feature. Upgrade to Premium + AI to post them.",
      );
    }

    // ─── OWNERSHIP PINS (Rule 1): video and Zernio account must BOTH be ───
    // the caller's own. The video pin travels on the post row and is
    // re-verified at publish time by posts.getVideoForPost.
    const video = await ctx.db.get(args.videoId);
    if (!video) throw new Error("Video not found.");
    if (video.userId !== userId) {
      throw new Error("This video belongs to another distributor.");
    }

    const zAccount = await ctx.db.get(args.zernioAccountId);
    if (!zAccount) throw new Error("Social account not found.");
    if (!zAccount.isActive) throw new Error("Social account is not active.");
    if (zAccount.userId !== userId) {
      throw new Error("This social account belongs to another distributor.");
    }

    // Mark the gallery row posting; the sweep's markVideoPostedInternal
    // flips it to posted on success, and stale-posting recovery auto-fails.
    await ctx.db.patch(args.videoId, { status: "posting" });

    // Message/caption: the sweep generates AI captions for posts that carry
    // the placeholder pattern — exactly like the auto-post engine does.
    const caption = args.caption || video.title;

    const postId = await ctx.db.insert("posts", {
      userId,
      platform: zAccount.platform,
      content: caption,
      caption,
      // Owner's rule: brand hashtags are compulsory on every post.
      hashtags: withBrandHashtagsLast([]),
      mediaType: "video",
      // CONFIDENTIALITY PINS — same as the legacy lane.
      videoGalleryId: args.videoId,
      videoOwnerUserId: userId,
      status: "scheduled",
      scheduledAt: Date.now(),
      postType: "promotion",
      creator: "user",
      whatsappClicks: 0,
      views: 0,
      engagement: 0,
    });

    // Audit log — socialAccountId carries the zernioAccounts id; the video
    // ownership pins above are the security guarantee, and the log's
    // isolationCheck records the ownership verification performed here.
    await ctx.db.insert("videoPostingLog", {
      videoId: args.videoId,
      userId,
      platform: zAccount.platform,
      socialAccountId: args.zernioAccountId as any,
      postedAt: Date.now(),
      status: "success",
      postId,
      isolationCheck: {
        videoOwnerMatches: true,
        socialAccountOwnerMatches: true,
        passed: true,
      },
    });

    await ctx.db.patch(args.videoId, {
      status: "posted",
      postedPlatforms: [
        ...video.postedPlatforms,
        {
          platform: zAccount.platform,
          postedAt: Date.now(),
          postId,
          status: "success" as const,
        },
      ],
    });

    return { success: true, postId, platform: zAccount.platform };
  },
});

// ─── Get posting audit log (admin view) ─────────────────────────────────────
export const getPostingLog = query({
  args: {
    userId: v.optional(v.id("users")),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const currentUserId = await getAuthUserId(ctx);
    if (!currentUserId) return [];

    // Only admins can view other users' logs
    const currentUser = await ctx.db.get(currentUserId);
    const targetUserId = args.userId || currentUserId;

    if (currentUser?.role !== "admin" && targetUserId !== currentUserId) {
      throw new Error("Not authorized to view other users' posting logs.");
    }

    const logs = await ctx.db
      .query("videoPostingLog")
      .withIndex("by_user", (q) => q.eq("userId", targetUserId))
      .order("desc")
      .take(args.limit || 50);

    return logs;
  },
});

// ─── Generate thumbnail URL for a video (for gallery preview) ───────────────
export const generateThumbnailUrl = mutation({
  args: {
    videoId: v.id("videoGallery"),
    thumbnailStorageId: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuth(ctx);

    const video = await ctx.db.get(args.videoId);
    if (!video) throw new Error("Video not found.");
    if (video.userId !== userId) throw new Error("Not authorized.");

    await ctx.db.patch(args.videoId, {
      thumbnailStorageId: args.thumbnailStorageId,
    });

    return { success: true };
  },
});
