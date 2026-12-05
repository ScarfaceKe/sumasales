/**
 * TikTok auto-posting actions.
 * Handles publishing scheduled posts to TikTok using the Content Posting API.
 */
import { internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import {
  buildPostMessage,
  whatsappPostCtaLink,
} from "./postCopyPolicy";
import { publicAppUrl } from "./publicUrl";

/**
 * Publish a scheduled post to TikTok.
 * Uses the TikTok Content Posting API v2.
 */
export const publishToTiktok = internalAction({
  args: {
    postId: v.id("posts"),
    // The owner of the post. Publishing happens on a cron, where there is no
    // session to read an identity from — so the server states who it is
    // acting for, and the post is checked against it. Being internal is what
    // stops a browser from claiming to be anyone.
    userId: v.id("users"),
    // The copy the publisher already assembled through the copy gate (owner's
    // caption library caption + hashtags + CTA + one WhatsApp link that ends
    // in the distributor's real chat). Passed in by publishDuePosts so the
    // native fallback publishes the SAME text the Zernio lane would —
    // otherwise a Zernio outage silently replaces the owner's uploaded
    // captions with a generic line.
    content: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { api } = await import("./_generated/api");

    // Get the post details
    const post = await ctx.runQuery(api.posts.getById, { postId: args.postId });
    if (!post) throw new Error("Post not found");
    if (post.userId !== args.userId) throw new Error("Post not found");

    // Get the user's TikTok connection
    const account = await ctx.runQuery(
      internal.socialConnections.getAccountByUserAndPlatform,
      { userId: post.userId, platform: "tiktok" }
    );

    if (!account || !account.accessToken) {
      throw new Error("TikTok account not connected or access token missing");
    }

    const accessToken = account.accessToken;
    const isVideo = post.mediaType === "video";

    // EVERY POST CARRIES THE REAL WHATSAPP LINK (owner's rule, TikTok
    // included). The publisher passes its gated message as `content`; when
    // this action is invoked directly — a manual retry — the text is rebuilt
    // here with the SAME link: the distributor's actual `wa.me/<number>` with
    // the order message already written, exactly like the store's Order Now
    // button. No redirect page and no "link in bio".
    // The product name is what makes the fallback copy specific — without it
    // the post would ship a generic "Ask us how it can work for you." line.
    let productName: string | null = null;
    if (post.productId) {
      try {
        const product = await ctx.runQuery(api.products.get, { id: post.productId });
        productName = product?.name ?? null;
      } catch {
        // Non-fatal: the generic fallback line is still better than a placeholder.
      }
    }
    const isPlaceholder = /^Scheduled (post|reel|story) for /.test(post.caption ?? "");
    // The real WhatsApp address this post belongs to — resolved here too so a
    // direct retry never ships the link-less copy.
    let whatsappLink: string | null = null;
    try {
      const digits = await ctx.runQuery(internal.postMetrics._whatsappDigitsForUser, {
        userId: post.userId,
      });
      // Same link contract as the main publisher: paid plans carry the
      // tracked post link (counted per post), free keeps the direct chat.
      let tier: "free" | "basic" | "premium" = "free";
      try {
        tier = await ctx.runQuery(internal.postPlanner.getPublishTier, {
          userId: post.userId,
        });
      } catch {
        // Tier lookup failure falls back to the direct link, never no link.
      }
      whatsappLink = digits
        ? whatsappPostCtaLink({
            digits,
            postId: post._id,
            baseUrl: publicAppUrl(),
            productName,
            tier,
          })
        : null;
    } catch {
      whatsappLink = null;
    }
    const title = args.content?.trim()
      ? args.content.trim()
      : isPlaceholder
        ? buildPostMessage({ productName, hashtags: post.hashtags, whatsappLink, ctaTarget: "tiktok" })
        : buildPostMessage({
            caption: post.caption,
            hashtags: post.hashtags,
            productName,
            whatsappLink,
            ctaTarget: "tiktok",
          });

    // Step 1: Initiate upload (video or photo)
    console.log(`[TikTok] Initiating ${isVideo ? "video" : "photo"} upload for post:`, args.postId);

    // Use different endpoints for video vs photo posts
    const initiateUrl = isVideo
      ? "https://open.tiktokapis.com/v2/post/publish/video/init/"
      : "https://open.tiktokapis.com/v2/post/publish/content/init/";

    const initiateRes = await fetch(initiateUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          post_info: {
            title,
            privacy_level: "PUBLIC_TO_EVERYONE",
            disable_duet: false,
            disable_comment: false,
            disable_stitch: false,
            // For photo posts on TikTok, add background music
            // This makes the image a video with music, which TikTok requires
            ...(isVideo ? {} : {
              music_info: {
                id: "",  // Let TikTok auto-select trending music
                title: "",
                author: "",
                album: "",
              },
            }),
          },
          source_info: {
            source: "FILE_UPLOAD",
            ...(isVideo ? { video_size: 5000000 } : {}),
          },
        }),
      }
    );

    if (!initiateRes.ok) {
      const errText = await initiateRes.text();
      console.error("[TikTok] Initiate upload failed:", initiateRes.status, errText);
      throw new Error(`TikTok initiate upload failed: ${errText}`);
    }

    const initiateData: any = await initiateRes.json();
    console.log("[TikTok] Initiate response:", JSON.stringify(initiateData));

    if (initiateData.data?.error_code) {
      throw new Error(`TikTok error: ${initiateData.data.error_code} - ${initiateData.data.description}`);
    }

    const uploadUrl: string | undefined = initiateData.data?.upload_url;
    const publishId: string | undefined = initiateData.data?.publish_id;

    if (!uploadUrl || !publishId) {
      throw new Error("TikTok did not return upload URL or publish ID");
    }

    console.log("[TikTok] Upload URL obtained, publish_id:", publishId);

    // Step 2: Upload the media file
    const mediaUrl = post.imageUrl;

    if (!mediaUrl) {
      throw new Error("No media URL found for this post");
    }

    // Fetch the media file
    const mediaRes = await fetch(mediaUrl);
    if (!mediaRes.ok) {
      throw new Error("Failed to fetch media file");
    }

    const mediaBlob = await mediaRes.blob();
    const contentType = isVideo ? "video/mp4" : "image/jpeg";

    // Upload to TikTok
    const uploadRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": contentType,
      },
      body: mediaBlob,
    });

    if (!uploadRes.ok) {
      const errText = await uploadRes.text();
      console.error("[TikTok] Upload failed:", uploadRes.status, errText);
      throw new Error(`TikTok ${isVideo ? "video" : "photo"} upload failed: ${errText}`);
    }

    console.log(`[TikTok] ${isVideo ? "Video" : "Photo"} uploaded successfully, publish_id: ${publishId}`);

    // Step 3: Check publish status (poll until complete)
    let status = "PROCESSING";
    let attempts = 0;
    const maxAttempts = 30; // 5 minutes max

    while (status === "PROCESSING" && attempts < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 10000)); // Wait 10 seconds

      const statusRes = await fetch(
        `https://open.tiktokapis.com/v2/post/publish/status/fetch/?publish_id=${publishId}`,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      );

      if (statusRes.ok) {
        const statusData = await statusRes.json();
        status = statusData.data?.status || "PROCESSING";
        console.log(`[TikTok] Publish status: ${status} (attempt ${attempts + 1})`);
      }

      attempts++;
    }

    if (status === "SUCCESS") {
      console.log("[TikTok] Video published successfully!");
      return { success: true, publishId, status: "published" };
    } else if (status === "FAILED") {
      throw new Error("TikTok video publishing failed");
    } else {
      console.log("[TikTok] Video still processing after max attempts");
      return { success: true, publishId, status: "processing" };
    }
  },
});




