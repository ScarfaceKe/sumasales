import { v } from "convex/values";
import { internalQuery, mutation, internalAction } from "./_generated/server";
import { internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as sms.ts / messengerBot.ts / storeAI.ts / igEngagement.ts.
const internal = _internal as any;
import { getAuthUserId } from "@convex-dev/auth/server";
import { describeError } from "../lib/friendlyErrors";
import { REGIONAL_REACH_TAGS, SHENG_SWAHILI, COMPLIANCE_KE, POSTING_TIMES_EAT } from "./regionalMarketing";
import { publicAppUrl } from "./publicUrl";
import { withBrandHashtagsLast } from "./brand";
import { getQuotableKnowledge } from "./verifiedKnowledge";

/**
 * TIKTOK CONTENT ENGINE — social-studio side (official Content Posting API).
 *
 * social-studio (trngochan/social-studio, MIT) generates AI video scripts via
 * Gemini, produces UGC videos, schedules them, and auto-posts to TikTok
 * through the OFFICIAL Content Posting API — the only ban-safe automation
 * path TikTok offers.
 *
 * Sumasales feeds it: one video brief per selected product (name, price,
 * benefits, honest cautions, how/when to take, a native Sheng/Swahili hook,
 * Kenya reach tags, compliance guardrails, and the WhatsApp CTA). The brief
 * becomes the topic social-studio's Gemini turns into a hook + scenes script.
 *
 * COMMENT/DM REPLIES ON TIKTOK: TikTok exposes no official API for organic
 * comments/DMs, so the replying bot stays PARKED until a safe bridge exists.
 * The engine is already built (src/convex/tiktokEngagement.ts) and activates
 * with zero code the moment TIKTOK_BRIDGE_WEBHOOK_SECRET is set and a bridge
 * posts events to /tiktok/event.
 */

// ─── Video brief builder (from the distributor's selected products) ─────────

export const _buildVideoBriefs = internalQuery({
  args: { userId: v.id("users"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return null;
    const store = await ctx.db
      .query("miniStores")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();
    if (!store) return null;

    // MANDATORY store-link lock: only premium briefs mention the online store.
    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: args.userId });
    const storeUrl = access.unlocked ? `${publicAppUrl()}/store/${store.storeSlug}` : null;

    const tags = withBrandHashtagsLast([
      ...REGIONAL_REACH_TAGS.kenya.slice(0, 6),
      ...REGIONAL_REACH_TAGS.healthKenya.slice(0, 3),
      ...REGIONAL_REACH_TAGS.cityCommunity.slice(0, 3),
      ...SHENG_SWAHILI.hashtags.slice(0, 2),
    ]);

    const briefs: {
      key: string;
      productName: string;
      topic: string;
      hashtags: string[];
      cta: string;
      storeUrl: string | null;
      postingWindow: string;
    }[] = [];

    const productIds = args.limit ? store.selectedProducts.slice(0, args.limit) : store.selectedProducts;
    for (const pid of productIds) {
      const p = await ctx.db.get(pid);
      if (!p) continue;
      const verifiedStudio = getQuotableKnowledge(p.name, p);

      const hook = SHENG_SWAHILI.captionHooks[briefs.length % SHENG_SWAHILI.captionHooks.length];
      const topic = [
        `UGC-style TikTok video promoting "${p.name}" for a Kenyan supplement seller.`,
        `Hook line to open with (translate/adapt naturally): "${hook}"`,
        p.price ? `Mention the price: ${p.price} (Kenyan Shillings).` : `Do not state a specific price; say "bei poa" and tell viewers to DM.`,
        p.benefits.length > 0 ? `Benefits to dramatize (wellness language ONLY — never cure claims): ${p.benefits.slice(0, 4).join(", ")}.` : "",
        // VERIFIED ONLY. This line goes into a video script a creator will
        // film and a customer will copy, so a recalled dose becomes a spoken
        // dosing instruction. Omit the beat entirely when unverified.
        verifiedStudio
          ? `Show how it's taken: ${verifiedStudio.dosage}${verifiedStudio.whenToUse ? `, best ${verifiedStudio.whenToUse}` : ""}.`
          : "",
        verifiedStudio && verifiedStudio.safety.length
          ? `Include a natural caution line: ${verifiedStudio.safety.join("; ")}.`
          : "",
        `Compliance: ${COMPLIANCE_KE.rules[0]} ${COMPLIANCE_KE.rules[1]}`,
        `Tone: confident Kenyan UGC creator — casual English with light Sheng, energetic, real-life setting (matatu, kitchen, gym, duka), 15-30 seconds, vertical.`,
        `End the video with a CTA: "DM us or WhatsApp to order — pay on delivery, countrywide."${storeUrl ? ` Optionally show the online store: ${storeUrl}.` : ` Do NOT mention any website or online store.`}`,
      ]
        .filter(Boolean)
        .join("\n");

      briefs.push({
        key: `ss-${pid}`,
        productName: p.name,
        topic,
        hashtags: tags, // already brand-signed by withBrandHashtagsLast above
        cta: storeUrl ? `Order online: ${storeUrl} — or DM/WhatsApp us` : `DM us or WhatsApp to order — pay on delivery, countrywide`,
        storeUrl,
        postingWindow: POSTING_TIMES_EAT.weekday[1].window, // lunch scroll = highest TikTok activity
      });
    }

    return {
      workspaceRef: args.userId,
      distributor: { name: user.name || store.storeName, whatsappNumber: store.whatsappNumber },
      active: access.unlocked,
      storeLocked: !access.unlocked,
      briefs,
    };
  },
});

// ─── Push briefs to a self-hosted social-studio instance ────────────────────

/**
 * Sends one script-generation request per selected product to social-studio
 * (`POST /scripts/generate`). Gracefully skips when SOCIAL_STUDIO_* is unset.
 * social-studio's own scheduler daemon then auto-posts the produced videos to
 * TikTok via the official Content Posting API — no scraping, no bans.
 */
export const sendVideoBriefs = internalAction({
  args: {
    limit: v.optional(v.number()),
    // Stated by the scheduler. It runs on a timer, so there is no session to
    // read an identity from — and being internal is what stops a browser from
    // supplying one. Before this, the function demanded a signed-in user and
    // was dispatched by the scheduler, so it threw on every single run.
    userId: v.id("users"),
  },
  handler: async (ctx, args) => {
    const userId = args.userId;

    const payload = await ctx.runQuery(internal.socialStudio._buildVideoBriefs, {
      userId,
      limit: args.limit,
    });
    if (!payload) return { success: false, skipped: true, reason: "no_store" as const };

    const studioUrl = process.env.SOCIAL_STUDIO_URL;
    const apiKey = process.env.SOCIAL_STUDIO_API_KEY;
    const channelId = process.env.SOCIAL_STUDIO_CHANNEL_ID;
    if (!studioUrl || !channelId) {
      return {
        success: false,
        skipped: true,
        reason: "not_configured" as const,
        briefCount: payload.briefs.length,
      };
    }

    const sent: string[] = [];
    const failed: string[] = [];

    for (const brief of payload.briefs) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30_000);
        const res = await fetch(`${studioUrl.replace(/\/$/, "")}/scripts/generate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({
            topic: brief.topic,
            channel_id: channelId,
            num_scenes: 4, // ~32s — sweet spot for product UGC
          }),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (!res.ok) {
          const body = await res.text().catch(() => "");
          throw new Error(`social-studio rejected ${brief.productName} (${res.status}): ${body.slice(0, 150)}`);
        }
        sent.push(brief.productName);
      } catch (err) {
        console.warn("[socialStudio] brief failed:", describeError(err).title);
        failed.push(brief.productName);
      }
    }

    return {
      success: failed.length === 0,
      sent,
      failed,
      storeLocked: payload.storeLocked,
    };
  },
});

/**
 * Batch-push briefs without a user session (e.g. after payment approval or
 * product-selection changes), keyed by distributor id.
 */
export const sendVideoBriefsForUser = internalAction({
  args: { userId: v.id("users"), limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const payload = await ctx.runQuery(internal.socialStudio._buildVideoBriefs, {
      userId: args.userId,
      limit: args.limit,
    });
    if (!payload) return { success: false, skipped: true, reason: "no_store" as const };

    const studioUrl = process.env.SOCIAL_STUDIO_URL;
    const apiKey = process.env.SOCIAL_STUDIO_API_KEY;
    const channelId = process.env.SOCIAL_STUDIO_CHANNEL_ID;
    if (!studioUrl || !channelId) {
      return { success: false, skipped: true, reason: "not_configured" as const, briefCount: payload.briefs.length };
    }

    let ok = 0;
    for (const brief of payload.briefs) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 30_000);
        const res = await fetch(`${studioUrl.replace(/\/$/, "")}/scripts/generate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          body: JSON.stringify({ topic: brief.topic, channel_id: channelId, num_scenes: 4 }),
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (res.ok) ok++;
      } catch (err) {
        console.warn("[socialStudio] brief failed:", describeError(err).title);
      }
    }
    return { success: ok > 0, sentCount: ok, totalCount: payload.briefs.length, storeLocked: payload.storeLocked };
  },
});

/** Session-authenticated trigger from the dashboard. */
export const requestVideoBriefs = mutation({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    await ctx.scheduler.runAfter(0, internal.socialStudio.sendVideoBriefs, {
      limit: args.limit,
      userId,
    });
    return { scheduled: true };
  },
});
