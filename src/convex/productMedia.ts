import { query, mutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import { requireAdminPassword } from "./adminAuth";

// Upload guard rules live in securityPolicy.ts (pinned by tests).
import {
  resolveUploadMimeType,
  validateMediaUpload,
} from "./securityPolicy";

/**
 * Every mutation here is gated by the server-side admin password
 * (requireAdminPassword) instead of a user.role check, because the signup
 * flow never assigns the "admin" role — the password is the single source of
 * admin authority (no signed-in session required, owner's rule).
 */

/**
 * Best-effort deletion of the backing storage file for a URL so removed media
 * doesn't orphan files in storage. Best-effort because URLs may be shared by
 * multiple references; failures are logged and ignored.
 */
async function deleteStorageFileByUrl(ctx: any, url: string) {
  try {
    const match = url.match(/\/storage\/([a-z0-9]+)/i);
    if (!match) return;
    await ctx.storage.delete(match[1] as any);
  } catch (err) {
    console.warn("storage delete skipped:", err instanceof Error ? err.message : err);
  }
}

/**
 * Verify the ACTUAL object that landed in storage (not the browser's claims):
 * the stored file must exist, and its contentType + size must pass the upload
 * policy. On any failure the orphaned object is DELETED from storage so
 * rejected files never accumulate, then an error is thrown. The bytes live
 * ONLY in object storage; DB rows keep a URL reference, so the database never
 * holds file contents.
 *
 * EMPTY/UNKNOWN MIME FALLBACK (the "promo upload not working" fix): Android
 * and iOS camera pickers frequently send an empty Content-Type. When the
 * stored contentType is empty/unknown we fall back to the filename the
 * browser reported (captured in `originalFileName`) and accept only known
 * media extensions; anything else is still rejected and cleaned up.
 */
const MEDIA_EXTENSION_WHITELIST = [
  "jpg", "jpeg", "png", "webp",
  "mp4", "mov", "webm", "avi", "mkv", "3gp", "3g2", "mts", "m2ts",
] as const;

function extensionFromName(fileName: string): string | null {
  const dot = fileName.lastIndexOf(".");
  if (dot < 0 || dot === fileName.length - 1) return null;
  const ext = fileName.slice(dot + 1).toLowerCase().trim();
  if (!/^[a-z0-9]{2,5}$/.test(ext)) return null;
  return ext;
}

async function requireVerifiedStoredMedia(
  ctx: any,
  storageId: string,
  maxBytes: number,
  originalFileName?: string,
): Promise<{ contentType: string; size: number }> {
  const file = await ctx.db.system.get("_storage", storageId);
  if (!file) throw new Error("Uploaded file not found in storage. Please upload again.");

  let verdict = validateMediaUpload(file.contentType ?? "", file.size);
  if (!verdict.ok && originalFileName) {
    const ext = extensionFromName(originalFileName);
    if (ext && (MEDIA_EXTENSION_WHITELIST as readonly string[]).includes(ext)) {
      // The stored MIME was empty or unclassifiable, but the extension is a
      // known media type — re-validate on a reconstructed MIME.
      const reconstructed = ext === "jpg"
        ? "image/jpeg"
        : ext === "jpeg"
          ? "image/jpeg"
          : ext === "mov"
            ? "video/quicktime"
            : ext === "mp4"
              ? "video/mp4"
              : ext === "webm"
                ? "video/webm"
                : ext === "avi"
                  ? "video/x-msvideo"
                  : ext === "mkv"
                    ? "video/x-matroska"
                    : ext === "3gp"
                      ? "video/3gpp"
                      : ext === "3g2"
                        ? "video/3gpp2"
                        : ext === "mts" || ext === "m2ts"
                          ? "video/mp2t"
                          : `unknown/${ext}`;
      const extVerdict = validateMediaUpload(reconstructed, file.size);
      if (extVerdict.ok) verdict = extVerdict;
    }
  }
  const tooBig = file.size > maxBytes;
  if (!verdict.ok || tooBig) {
    // Rejected — remove the orphaned object so failed uploads never pile up.
    try {
      await ctx.storage.delete(storageId);
    } catch (err) {
      console.warn("rejected upload cleanup skipped:", err instanceof Error ? err.message : err);
    }
    if (!verdict.ok) throw new Error(verdict.error);
    const maxMb = Math.round(maxBytes / 1024 / 1024);
    const sizeMb = (file.size / 1024 / 1024).toFixed(1);
    throw new Error(`Stored file too large: ${sizeMb}MB (max ${maxMb}MB).`);
  }
  return { contentType: file.contentType ?? "", size: file.size };
}

/**
 * Generate a storage upload URL for product media.
 * Called by the admin before uploading a file from the browser.
 * The caller must declare the file's type and size up front; both are
 * validated server-side (the browser's own checks are advisory only).
 */
export const generateUploadUrl = mutation({
  args: {
    adminPassword: v.string(),
    fileType: v.string(),
    fileSizeBytes: v.number(),
    originalFileName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    // The browser's file.type may be empty (Android/iOS pickers) or
    // application/octet-stream — resolveUploadMimeType falls back to the
    // filename extension (same resolver the client uses, one source of truth).
    const effectiveType = resolveUploadMimeType(args.fileType, args.originalFileName);

    const verdict = validateMediaUpload(effectiveType, args.fileSizeBytes);
    if (!verdict.ok) throw new Error(verdict.error);

    return await ctx.storage.generateUploadUrl();
  },
});

/**
 * Set the official product photo (the product icon).
 * This photo is NEVER posted on social media — it's the catalog image.
 */
export const setOfficialPhoto = mutation({
  args: {
    productId: v.id("products"),
    storageId: v.id("_storage"),
    adminPassword: v.string(),
    originalFileName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    await requireVerifiedStoredMedia(ctx, args.storageId, 10 * 1024 * 1024, args.originalFileName);

    const url = await ctx.storage.getUrl(args.storageId);
    if (!url) throw new Error("Failed to get storage URL");

    await ctx.db.patch(args.productId, {
      officialPhotoUrl: url,
    });

    return { success: true, url };
  },
});

/**
 * Add an ad/promotional image to a product.
 * These images ARE posted on social media by distributors.
 */
export const addAdImage = mutation({
  args: {
    productId: v.id("products"),
    storageId: v.id("_storage"),
    adminPassword: v.string(),
    originalFileName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    await requireVerifiedStoredMedia(ctx, args.storageId, 10 * 1024 * 1024, args.originalFileName);

    const url = await ctx.storage.getUrl(args.storageId);
    if (!url) throw new Error("Failed to get storage URL");

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    const existing = product.adImageUrls ?? [];
    await ctx.db.patch(args.productId, {
      adImageUrls: [...existing, url],
    });

    return { success: true, url, count: existing.length + 1 };
  },
});

/**
 * Remove an ad image from a product.
 */
export const removeAdImage = mutation({
  args: {
    productId: v.id("products"),
    imageUrl: v.string(),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    const existing = product.adImageUrls ?? [];
    await ctx.db.patch(args.productId, {
      adImageUrls: existing.filter((url) => url !== args.imageUrl),
    });
    await deleteStorageFileByUrl(ctx, args.imageUrl);

    return { success: true };
  },
});

/**
 * Add a video ad to a product.
 * These videos are posted on Instagram Reels, Facebook Reels, and TikTok.
 */
export const addVideoAd = mutation({
  args: {
    productId: v.id("products"),
    storageId: v.id("_storage"),
    adminPassword: v.string(),
    originalFileName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    await requireVerifiedStoredMedia(ctx, args.storageId, 200 * 1024 * 1024, args.originalFileName);

    const url = await ctx.storage.getUrl(args.storageId);
    if (!url) throw new Error("Failed to get storage URL");

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    const existing = product.videoAdUrls ?? [];
    await ctx.db.patch(args.productId, {
      videoAdUrls: [...existing, url],
    });

    // A product that had no future video slots needs an image slot promoted;
    // otherwise its new video sits unused until the next weekly replan.
    await ctx.scheduler.runAfter(0, internal.postPlanner.scheduleMissingProductVideos, {
      productId: args.productId,
    });

    return { success: true, url, count: existing.length + 1 };
  },
});

/**
 * Remove a video ad from a product.
 */
export const removeVideoAd = mutation({
  args: {
    productId: v.id("products"),
    videoUrl: v.string(),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    const existing = product.videoAdUrls ?? [];
    await ctx.db.patch(args.productId, {
      videoAdUrls: existing.filter((url) => url !== args.videoUrl),
    });
    await deleteStorageFileByUrl(ctx, args.videoUrl);

    return { success: true };
  },
});

/**
 * Validate an https media URL pasted by the admin (reel/link ingest).
 * Accepts only https, no whitespace, sane length. Storage-hosted URLs are
 * also allowed — dedupe handles re-pastes of the same link.
 */
function validateExternalUrl(rawUrl: string): string {
  const url = rawUrl.trim();
  if (!/^https:\/\/\S+$/i.test(url)) throw new Error("URL must be a valid https link (e.g. a Facebook or Instagram reel link).");
  if (url.length > 2048) throw new Error("URL is too long.");
  return url;
}

/**
 * Attach an externally-hosted promo VIDEO by link (e.g. a Facebook/Instagram
 * reel URL). Same pool as uploaded video ads — the auto-poster's pickMedia
 * rotates through videoAdUrls regardless of where the URL points.
 */
export const addExternalVideoAd = mutation({
  args: {
    productId: v.id("products"),
    url: v.string(),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const url = validateExternalUrl(args.url);

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    const existing = product.videoAdUrls ?? [];
    if (existing.includes(url)) {
      return { success: true, deduped: true, url, count: existing.length };
    }
    await ctx.db.patch(args.productId, {
      videoAdUrls: [...existing, url],
    });

    await ctx.scheduler.runAfter(0, internal.postPlanner.scheduleMissingProductVideos, {
      productId: args.productId,
    });

    return { success: true, deduped: false, url, count: existing.length + 1 };
  },
});

/**
 * Attach an externally-hosted promo IMAGE by link. Same pool as uploaded ad
 * images (adImageUrls).
 */
export const addExternalAdImage = mutation({
  args: {
    productId: v.id("products"),
    url: v.string(),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const url = validateExternalUrl(args.url);

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    const existing = product.adImageUrls ?? [];
    if (existing.includes(url)) {
      return { success: true, deduped: true, url, count: existing.length };
    }
    await ctx.db.patch(args.productId, {
      adImageUrls: [...existing, url],
    });

    return { success: true, deduped: false, url, count: existing.length + 1 };
  },
});

/**
 * Get all products with their media for admin management.
 */
export const listWithMedia = query({
  args: {},
  handler: async (ctx) => {
    const products = await ctx.db.query("products").collect();
    return products.map((p) => ({
      _id: p._id,
      name: p.name,
      category: p.category,
      imageUrl: p.imageUrl,
      officialPhotoUrl: p.officialPhotoUrl,
      officialPhotoUrl2: p.officialPhotoUrl2,
      activeOfficialPhoto: p.activeOfficialPhoto ?? "1",
      adImageUrls: p.adImageUrls ?? [],
      videoAdUrls: p.videoAdUrls ?? [],
      dosage: p.dosage,
      supplementForm: p.supplementForm,
      isPregnancySafe: p.isPregnancySafe,
      isChildSafe: p.isChildSafe,
      price: p.price,
    }));
  },
});

/**
 * Set the second official product photo.
 * This gives admins two official photos to choose from.
 */
export const setOfficialPhoto2 = mutation({
  args: {
    productId: v.id("products"),
    storageId: v.id("_storage"),
    adminPassword: v.string(),
    originalFileName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    await requireVerifiedStoredMedia(ctx, args.storageId, 10 * 1024 * 1024, args.originalFileName);

    const url = await ctx.storage.getUrl(args.storageId);
    if (!url) throw new Error("Failed to get storage URL");

    await ctx.db.patch(args.productId, {
      officialPhotoUrl2: url,
    });

    return { success: true, url };
  },
});

/**
 * Set which official photo is active (used as the product icon everywhere).
 * "1" = use officialPhotoUrl, "2" = use officialPhotoUrl2.
 */
export const setActiveOfficialPhoto = mutation({
  args: {
    productId: v.id("products"),
    activeSlot: v.union(v.literal("1"), v.literal("2")),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const product = await ctx.db.get(args.productId);
    if (!product) throw new Error("Product not found");

    // Verify the chosen slot actually has a photo
    if (args.activeSlot === "1" && !product.officialPhotoUrl) {
      throw new Error("No photo in slot 1");
    }
    if (args.activeSlot === "2" && !product.officialPhotoUrl2) {
      throw new Error("No photo in slot 2");
    }

    await ctx.db.patch(args.productId, {
      activeOfficialPhoto: args.activeSlot,
    });

    return { success: true };
  },
});

/**
 * Permanently delete a product from the system.
 * Removes the product record entirely — it will never be seen again.
 */
export const deleteProduct = mutation({
  args: {
    productId: v.id("products"),
    adminPassword: v.string(),
  },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);

    const product = await ctx.db.get(args.productId);
    if (product) {
      if (product.officialPhotoUrl) await deleteStorageFileByUrl(ctx, product.officialPhotoUrl);
      if (product.officialPhotoUrl2) await deleteStorageFileByUrl(ctx, product.officialPhotoUrl2);
      for (const url of product.adImageUrls ?? []) await deleteStorageFileByUrl(ctx, url);
      for (const url of product.videoAdUrls ?? []) await deleteStorageFileByUrl(ctx, url);
    }

    await ctx.db.delete(args.productId);

    return { success: true };
  },
});
