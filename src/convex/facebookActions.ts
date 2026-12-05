/* eslint-disable @typescript-eslint/no-explicit-any */
import { v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { publishAllowedForTier } from "./postPlanner";
import { scrubStoreLinks } from "./posts";
import { classifyInboundDetailed, classifyInboundMessage, FIELD_SILENCE_TOKEN } from "./relevancePolicy";
// COMMENT CONDUCT (P0-5): the native FB reply lane now runs the same
// conversation engine as every other comment lane — case-D silence, the
// 5-reply budget, reply-6 DM handoff and the ask-once location rule.
import {
  COMMENT_CONDUCT_RULES,
  HANDOFF_REPLY_NUMBER,
  LOCATION_ASK_FROM_REPLY,
  MAX_COMMENT_REPLIES,
  buildDmHandoffMessage,
  buildHandoffReply,
  classifyCommentCase,
  extractKenyanLocation,
  extractKenyanPhoneLoose,
  findMatchingCatalogProduct,
  ignorableReason,
  isIgnorableComment,
  locationAskInstruction,
} from "./commentConversation";
// ESCALATION (P0-2): "the book does not answer this" is decided here too —
// the FB lanes used to swallow price/dose questions the book can't back.
import { detectEscalationNeed } from "./escalations";
// ONE plan ladder: owner-granted Premium must count exactly like a paid plan
// in the DM/comment gates below.
import { resolveTier } from "./miniAi";
// Store link on the DM handoff — premium only (same plan machine as every
// other lane).
import { publicAppUrl } from "./publicUrl";
// OPT-OUT (P0-6): the never-contact ledger is checked before ANY AI reply.
import { isOptOut } from "./fbFollowUps";
// COMPULSORY COMMENT REPLY (owner's rule): no comment is left unanswered.
// The deterministic acknowledgement is what replaces every silence exit.
import { buildCommentAcknowledgement, planCommentReply } from "./commentReplyPolicy";
// Publish-time copy hygiene — no raw model JSON in a caption and exactly one
// real, clickable WhatsApp link on every post.
import {
  buildPostMessage,
  fallbackCaption,
  whatsappLinkFrom,
  whatsappPostCtaLink,
} from "./postCopyPolicy";
import type { Doc, Id } from "./_generated/dataModel";

/** Plain names for the distributor-facing failure lines. */
const PLATFORM_LABEL: Record<string, string> = {
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
};

/**
 * The distributor's REAL WhatsApp link (https://wa.me/<digits>).
 *
 * The copy prompt used to hand the model the literal token `[WHATSAPP_LINK]`
 * and nothing ever replaced it, so posts shipped "chat with us on WhatsApp
 * here: [WHATSAPP_LINK]" — the owner's "the link is not a real link"
 * complaint. Every published post now resolves the number from the user's own
 * store row. Cached per sweep: one store read per user, not per post.
 * Returns null when no number is on file — buildPostMessage then drops the
 * link-bearing CTA instead of shipping a dead placeholder.
 *
 * THE REAL WHATSAPP LINK (owner's rule, 23 Oct 2026): every post carries the
 * actual `wa.me/<number>` address with the order message already written —
 * the same behaviour as the store's Order Now button — never a redirect page
 * and never a "link in bio" instruction. The cache is still keyed per post so
 * one sweep cannot hand a later post a link built for an earlier product name.
 */
/**
 * P0-2 ESCALATION HOOK — one implementation, both FB lanes (comment + DM).
 *
 * "The book does not answer this" is decided by the same pure detector the
 * IG/TikTok lanes use, against the same product-context block (its sentinel
 * lines say honestly whether price/dose/safety is on file). A hit records the
 * person on the distributor's escalation list — which rides the 3-hour digest
 * and the Monday report, never an instant WhatsApp ping.
 *
 * Returns true when a human now owns this conversation.
 */
async function maybeEscalate(
  ctx: any,
  opts: {
    userId: Id<"users">;
    customerMessage: string;
    reply: string;
    productName?: string;
    commenterId: string;
    commenterName: string;
  },
): Promise<boolean> {
  try {
    const productContext: string = await ctx.runQuery(
      internal.igEngagement._getProductContext,
      { userId: opts.userId, productName: opts.productName ?? undefined },
    );
    const need = detectEscalationNeed({
      customerMessage: opts.customerMessage,
      reply: opts.reply,
      productContext: productContext ?? "",
    });
    if (!need.escalate) return false;
    await ctx.runMutation(internal.escalations.recordEscalationAndNotify, {
      userId: opts.userId,
      platform: "facebook",
      customerName: opts.commenterName || undefined,
      platformHandle: opts.commenterId,
      commenterId: opts.commenterId,
      productName: opts.productName ?? undefined,
      question: opts.customerMessage,
      reason: need.reason,
    });
    return true;
  } catch {
    // The reply lane must never die on escalation bookkeeping.
    return false;
  }
}

/**
 * P0-2 THREAD PAUSE — while an escalation for this person is open, the
 * distributor is answering them personally. Pending follow-ups are cancelled
 * so the bot never talks over a human, and the caller skips scheduling new
 * ones for this turn.
 */
async function pauseFollowUpsWhileEscalated(
  ctx: any,
  userId: Id<"users">,
  commenterId: string,
): Promise<boolean> {
  try {
    const open = await ctx.runQuery(internal.escalations.hasOpenEscalation, {
      userId,
      commenterId,
    });
    if (!open) return false;
    await ctx.runMutation(internal.fbFollowUps.cancelForCommenter, { userId, commenterId });
    return true;
  } catch {
    return false;
  }
}

const whatsappLinkCache = new Map<string, string | null>();

// ─── OUTBOUND PACING (P0-3) ────────────────────────────────────────────────
// One comment sweep used to fire every Graph call back-to-back, and a full
// follow-up cron batch fired 50 at once. Meta reads that as a burst and
// throttles the PAGE (613 "too many calls"), which silently loses replies.
//
//  - a human-ish gap between queue items (jittered, never a fixed cadence),
//  - a per-page send cap inside one sweep (the rest waits for the next run),
//  - Retry-After honoured: a 429/613 defers the ROW instead of burning it.
const REPLY_MIN_GAP_MS = 800;
const REPLY_JITTER_MS = 1_500;
const MAX_SENDS_PER_PAGE_PER_SWEEP = 4;
const DEFAULT_RATE_LIMIT_MS = 60_000;

/**
 * P0-7 — honest intent for a lead the AI never got to score (free plan).
 * The comment-case classifier is deterministic and free, so a free commenter
 * still lands in the digest as the lead they actually are, instead of the
 * hardcoded "none" that used to drop them out of every report.
 */
function intentLevelFromComment(
  message: string,
): "none" | "curious" | "interested" | "ready" | "converted" {
  if (extractKenyanPhoneLoose(message)) return "ready";
  const c = classifyCommentCase(message);
  if (c === "a_hot_buyer") return "interested";
  if (c === "b_genuinely_curious") return "curious";
  return "none";
}

/**
 * Post one public comment reply. Returns the Graph rate limit (when Meta
 * throttled us) separately from a real failure, so the caller can DEFER the
 * row instead of burning it — see graphRetryAfterMs above.
 */
async function postCommentReply(
  commentId: string,
  message: string,
  pageAccessToken: string,
): Promise<{ ok: boolean; rateLimitMs?: number; error?: string }> {
  try {
    const res = await fetch(`https://graph.facebook.com/v18.0/${commentId}/comments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, access_token: pageAccessToken }),
    });
    const data = (await res.json()) as { id?: string; error?: { message: string } };
    const errorText = data.error?.message ?? (res.ok ? "" : `Graph API error ${res.status}`);
    const rateLimitMs = graphRetryAfterMs(res.status, res.headers.get("retry-after"), errorText);
    if (rateLimitMs) return { ok: false, rateLimitMs, error: errorText };
    if (!res.ok || data.error) return { ok: false, error: errorText || "Failed to post reply" };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "Failed to post reply" };
  }
}

/**
 * P0-5 — reply #6: the DM handoff, shared by the normal path and the
 * case-D path (both must hand off, neither may ever send a 7th public reply).
 * Public invite → immediate DM with plan-tier links → thread bookkeeping.
 */
async function sendFbHandoff(
  ctx: any,
  opts: {
    userId: Id<"users">;
    commentId: string;
    commenterId: string;
    commenterName: string;
    product: string;
    whatsappLink: string;
    storeSlug: string | null | undefined;
    threadId: Id<"igInterestThreads"> | null;
    phoneAsked: boolean;
    pageAccessToken: string;
  },
): Promise<{ ok: boolean; sent: number; rateLimitMs?: number }> {
  const first = opts.commenterName.split(" ")[0] ?? "";
  let sent = 0;

  // 1) Public invite — the conversation moves to DM.
  const pub = await postCommentReply(
    opts.commentId,
    buildHandoffReply(first, opts.product),
    opts.pageAccessToken,
  );
  if (!pub.ok) return { ok: false, sent, rateLimitMs: pub.rateLimitMs };
  sent++;

  // 2) The DM itself — WhatsApp always, online store only for premium.
  let storeUrl: string | null = null;
  try {
    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: opts.userId });
    if (access?.unlocked && opts.storeSlug) {
      storeUrl = `${publicAppUrl()}/store/${opts.storeSlug}`;
    }
  } catch {
    storeUrl = null; // plan read is best-effort — the WhatsApp link still ships
  }
  const dm = await ctx.runAction(internal.facebookActions.sendPrivateReply, {
    commenterId: opts.commenterId,
    pageAccessToken: opts.pageAccessToken,
    message: buildDmHandoffMessage({
      first,
      product: opts.product,
      waLink: opts.whatsappLink,
      storeUrl,
      // ASK-ONCE: the phone ask rides the handoff only when it never went out.
      alreadyAskedPhone: opts.phoneAsked,
    }),
  });
  if (dm.success) {
    sent++;
  } else {
    const backoff = graphRetryAfterMs(0, null, dm.error);
    if (backoff) return { ok: false, sent, rateLimitMs: backoff };
  }

  // 3) Thread bookkeeping — DM counters + the ask-once phone stamp.
  if (opts.threadId) {
    try {
      await ctx.runMutation(internal.commentThreadOps._markDmHandoff, {
        threadId: opts.threadId,
        phoneAsked: !opts.phoneAsked,
      });
    } catch {
      // bookkeeping must never lose the handoff
    }
  }
  return { ok: true, sent };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Recognise a Graph API rate limit and return the back-off in ms.
 * Handles both shapes Meta uses: an HTTP 429 with a Retry-After header, and
 * a body-level error (code 613 "too many calls" / "rate limit exceeded")
 * delivered with a 400 status.
 */
function graphRetryAfterMs(
  status: number,
  retryAfter: string | null,
  errorMessage?: string,
): number | null {
  const header = Number(retryAfter);
  const fromHeader = Number.isFinite(header) && header > 0 ? header * 1000 : null;
  if (status === 429) return fromHeader ?? DEFAULT_RATE_LIMIT_MS;
  const msg = (errorMessage ?? "").toLowerCase();
  if (
    msg.includes("too many calls") ||
    msg.includes("rate limit") ||
    msg.includes("user request limit") ||
    msg.includes("application request limit")
  ) {
    return fromHeader ?? DEFAULT_RATE_LIMIT_MS;
  }
  return null;
}

async function resolveWhatsappLink(
  ctx: any,
  internal: any,
  userId: Id<"users">,
  postId: Id<"posts">,
  productName: string | null,
  tier: "free" | "basic" | "premium",
): Promise<string | null> {
  const key = `${userId}:${postId}:${tier}`;
  const cached = whatsappLinkCache.get(key);
  if (cached !== undefined) return cached;
  let link: string | null = null;
  try {
    // TWO SOURCES, one number: the mini-store the distributor edits, then the
    // number they gave at signup. A store row that exists WITHOUT a number
    // (older accounts, or one written before the profile save) used to mean
    // "no link at all" — a post with no WhatsApp CTA on every platform. The
    // user row is required at signup, so it is the honest fallback. The
    // resolver lives with the redirect so the link a post ships and the link
    // the redirect honours can never disagree.
    const digits = await ctx.runQuery(
      internal.postMetrics._whatsappDigitsForUser,
      { userId },
    );
    // No number anywhere → no link at all (never a dead link).
    // Paid plans get the tracked link so every real tap is counted on THIS
    // post; free plans keep the direct chat URL. Both open the same chat with
    // the same pre-written order message (the redirect resolves it live).
    link = digits
      ? whatsappPostCtaLink({
          digits,
          postId,
          baseUrl: publicAppUrl(),
          productName,
          tier,
        })
      : null;
  } catch {
    // Non-fatal: a missing store row must not fail the publish.
    link = null;
  }
  whatsappLinkCache.set(key, link);
  return link;
}

// ---------------------------------------------------------------------------
// Story publishing (PREMIUM-ONLY, one story/day per platform via the plan
// matrix). Native OAuth token first, Zernio fallback second. A story is a
// photo — videos never go out as stories.
// ---------------------------------------------------------------------------

async function publishStory(
  ctx: any,
  api: any,
  internal: any,
  post: Doc<"posts">,
  message: string,
): Promise<boolean> {
  // Lane order is Zernio-FIRST for both platforms, and the reason is the
  // owner's WhatsApp link: only Zernio's story lane carries `content`, so it
  // is the only story transport that can ship his caption, hashtags, CTA and
  // wa.me link. Meta's story containers take an image and nothing else — the
  // native IG STORIES container has no caption field, and the FB photo
  // fallback has no message field either — so a native-first story silently
  // published a photo with NO copy at all.
  //
  // Native stays as the fallback, so a Zernio outage still delivers the
  // premium user their story slot (never less than they paid for), just
  // without the caption.
  // TikTok has no native story endpoint in this pipeline — its story rides
  // the Zernio lane only, so the attempt list skips the native transport
  // entirely instead of burning a pointless round by an unmatched branch.
  const nativeFirst = false;
  const nativeAllowed = post.platform === "instagram" || post.platform === "facebook";
  // WHY IT FAILED. The WhatsApp digest tells the distributor "the reason is
  // on your dashboard", but these lanes recorded NOTHING: every story failure
  // in the product was a bare `status: failed` with no platform, no transport
  // and no provider words. Collect each transport's real error and hand the
  // joined text to markFailedInternal.
  const reasons: string[] = [];
  for (const tryNative of nativeFirst
    ? nativeAllowed
      ? [true, false]
      : [false]
    : nativeAllowed
      ? [false, true]
      : [false]) {
    if (tryNative) {
      try {
        const account = await ctx.runQuery(
          internal.socialConnections.getAccountByUserAndPlatform,
          { userId: post.userId, platform: post.platform },
        );
        if (
          post.platform === "instagram" &&
          account?.accessToken &&
          post.imageUrl
        ) {
          // IG story: photo story → media container (STORIES) → publish.
          const createRes = await fetch(`https://graph.facebook.com/v18.0/me/media`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              image_url: post.imageUrl,
              media_type: "STORIES",
              access_token: account.accessToken,
            }),
          });
          const createData = (await createRes.json()) as {
            id?: string;
            error?: { message: string };
          };
          if (!createRes.ok || createData.error || !createData.id) {
            throw new Error(createData.error?.message || "IG story container failed");
          }
          const publishRes = await fetch(
            `https://graph.facebook.com/v18.0/me/media_publish`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                creation_id: createData.id,
                access_token: account.accessToken,
              }),
            },
          );
          const publishData = (await publishRes.json()) as {
            id?: string;
            error?: { message: string };
          };
          if (!publishRes.ok || publishData.error || !publishData.id) {
            throw new Error(publishData.error?.message || "IG story publish failed");
          }
          await ctx.runMutation(internal.posts.markPublished, {
            postId: post._id,
            instagramPostId: publishData.id,
            caption: message,
          });
          return true;
        }
        if (
          post.platform === "facebook" &&
          account?.pageId &&
          account?.pageAccessToken &&
          post.imageUrl
        ) {
          // FB fallback (no native story endpoint): the story photo goes out
          // as a page photo — the slot is never silently dropped.
          const res = await fetch(
            `https://graph.facebook.com/v18.0/${account.pageId}/photos`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                url: post.imageUrl,
                access_token: account.pageAccessToken,
              }),
            },
          );
          const data = (await res.json()) as {
            id?: string;
            error?: { message: string };
          };
          if (!res.ok || data.error) throw new Error(data.error?.message || "FB story failed");
          await ctx.runMutation(internal.posts.markPublished, {
            postId: post._id,
            facebookPostId: data.id,
            caption: message,
          });
          return true;
        }
      } catch (err) {
        console.warn(`[story] native lane failed for post ${post._id}:`, err);
        reasons.push(`native: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      // Zernio lane (real FB stories, IG fallback).
      try {
        const z = await ctx.runAction(internal.zernioConnect._publishStoryPost, {
          userId: post.userId,
          content: message,
          mediaUrl: post.imageUrl ?? undefined,
          platform: post.platform,
        });
        await ctx.runMutation(internal.posts.markPublished, {
          postId: post._id,
          platformPostUrl: z.platformPostUrl ?? undefined,
          caption: message,
        });
        return true;
      } catch (err) {
        console.warn(`[story] Zernio lane failed for post ${post._id}:`, err);
        reasons.push(`Zernio: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  // Both lanes failed — the story dies honestly instead of faking "published".
  await ctx.runMutation(internal.posts.markFailedInternal, {
    postId: post._id,
    reason:
      reasons.length > 0
        ? `Story did not publish — ${reasons.join(" | ")}`
        : "Story did not publish — no transport accepted it",
  });
  return false;
}

// ---------------------------------------------------------------------------
// Action: subscribePageToApp — called right after a distributor connects their
// Facebook page. Subscribes the page to the app so Facebook actually SENDS us
// feed (comment) and messaging (DM) webhooks. Without this step the whole
// webhook → auto-reply pipeline never fires. Without this subscription
// step Meta never sends the page events at all.
// ---------------------------------------------------------------------------

export const subscribePageToApp = action({
  args: {
    pageId: v.string(),
    pageAccessToken: v.string(),
  },
  returns: v.object({
    success: v.boolean(),
    subscribedFields: v.array(v.string()),
    error: v.optional(v.string()),
  }),
  handler: async (_ctx, args): Promise<{ success: boolean; subscribedFields: string[]; error?: string }> => {
    const fields = ["feed", "messages", "messaging_postbacks"];
    try {
      const res = await fetch(
        `https://graph.facebook.com/v18.0/${args.pageId}/subscribed_apps`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            subscribed_fields: fields.join(","),
            access_token: args.pageAccessToken,
          }),
        },
      );
      const data = (await res.json()) as {
        success?: boolean;
        error?: { message: string };
      };
      if (!res.ok || data.error) {
        return {
          success: false,
          subscribedFields: [],
          error: data.error?.message || `Graph API error ${res.status}`,
        };
      }
      return { success: data.success === true, subscribedFields: fields };
    } catch (err) {
      return {
        success: false,
        subscribedFields: [],
        error: err instanceof Error ? err.message : "Unknown error subscribing page",
      };
    }
  },
});

// ---------------------------------------------------------------------------
// Action: sendPrivateReply — sends a Messenger DM to a commenter whose intent
// is hot (interested/ready). Comment replies are public; hot leads get a
// private Messenger DM so the distributor can close the sale 1-on-1.
// ---------------------------------------------------------------------------

export const sendPrivateReply = internalAction({
  args: {
    commenterId: v.string(),
    message: v.string(),
    pageAccessToken: v.string(),
  },
  returns: v.object({ success: v.boolean(), error: v.optional(v.string()) }),
  handler: async (_ctx, args): Promise<{ success: boolean; error?: string }> => {
    try {
      const res = await fetch("https://graph.facebook.com/v18.0/me/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          recipient: { id: args.commenterId },
          message: { text: args.message },
          access_token: args.pageAccessToken,
        }),
      });
      const data = (await res.json()) as {
        recipient_id?: string;
        message_id?: string;
        error?: { message: string };
      };
      if (!res.ok || data.error) {
        return { success: false, error: data.error?.message || `Graph API error ${res.status}` };
      }
      return { success: true };
    } catch (err) {
      return { success: false, error: err instanceof Error ? err.message : "Unknown error" };
    }
  },
});

// ---------------------------------------------------------------------------
// Action: publishDuePosts — called by daily-post-publisher cron
// Publishes due scheduled posts to Facebook using Graph API.
// ---------------------------------------------------------------------------

export const publishDuePosts = internalAction({
  args: {
    // Pagination cursor for the scale chain: a full page self-schedules the
    // next slice. The cron calls this with NO args to start a fresh sweep.
    afterScheduledAt: v.optional(v.number()),
    afterId: v.optional(v.string()),
  },
  returns: v.object({
    published: v.number(),
    failed: v.number(),
    total: v.number(),
    processed: v.number(),
  }),
  handler: async (ctx, args): Promise<{
    published: number;
    failed: number;
    total: number;
    processed: number;
  }> => {
    // Import api lazily to avoid circular type inference
    const { api, internal } = await import("./_generated/api");

    const now = Date.now();
    // The link cache is scoped to ONE sweep, as the comment above promises:
    // a distributor who edits their WhatsApp number must not keep posting the
    // old link forever (Convex actions live in a warm runtime, so a module-level
    // Map would otherwise outlive the run that filled it).
    whatsappLinkCache.clear();
    // RULE 1 hygiene (cheap, bounded): before the sweep, fail any distributor
    // video stuck in "posting" for 24h+ so the gallery never lies and stale
    // uploads are never retried against drifted state.
    try {
      await ctx.runMutation(internal.posts.failStalePostingVideos, {});
    } catch (e) {
      console.warn("[video-isolation] stale-video sweep skipped:", e instanceof Error ? e.message : e);
    }
    const page = await ctx.runQuery(internal.posts.getDuePostsPage, {
      now,
      afterScheduledAt: args.afterScheduledAt,
      afterId: args.afterId as any,
      limit: 50,
    });
    if (!page || page.length === 0) {
      // HEARTBEAT: "nothing due" is the NORMAL healthy outcome on most
      // sweeps — stamping it is what lets the watchdog distinguish a
      // quiet schedule from a dead cron.
      await ctx.runMutation(internal.systemHealthData.stampHeartbeat, {
        component: "post_publisher",
        result: "sweep ran — 0 posts due",
        failed: false,
      });
      return { published: 0, failed: 0, total: 0, processed: 0 };
    }

    let published = 0;
    let failed = 0;
    // One connection lookup per (user, platform) per sweep — not per post.
    const connectionCache = new Map<string, boolean>();

    for (const post of page) {
      try {
        // ─── MANDATORY LIVE PLAN GATE ───
        // The tier is resolved from the user row RIGHT NOW and the post is
        // checked against the plan matrix. This is the belt-and-suspenders
        // guard behind the scheduler: an upgrade/downgrade between scheduling
        // and publishing applies instantly, and nobody gets a post their plan
        // does not cover — free never posts video/reels/off-Facebook, basic
        // posts its video reels on Facebook and Instagram but never TikTok or
        // a story, and only premium gets TikTok, stories and the full day.
        const tier = await ctx.runQuery(internal.postPlanner.getPublishTier, {
          userId: post.userId,
        });
        const gate = publishAllowedForTier(tier, {
          platform: post.platform,
          mediaType: post.mediaType ?? null,
          format: post.format ?? null,
          // THE WELCOME RULE (owner's, forever) — the flag has to reach THIS
          // call. It was omitted, so the exemption in publishAllowedForTier
          // never fired in production: a newcomer's welcome REEL is scheduled
          // as a video, their trial resolves to basic, and the gate killed it
          // ("basic plan posts photos only") as a failed post before it ever
          // left. Newcomers with a video ad on their product therefore got NO
          // post at all on the platform they had just connected. The
          // `welcomeWaiver` below already trusted this flag for the TikTok
          // quota; the plan gate must too.
          isWelcomePost: (post as any).isWelcomePost === true,
        });
        if (!gate.allowed) {
          console.warn(
            `[plan-gate] blocked post ${post._id} (${tier} plan): ${gate.reason}`,
          );
          // WHY it was blocked is the first thing a distributor asks. Record
          // the plan gate's own words on the post instead of a bare "failed".
          await ctx.runMutation(internal.posts.markFailedInternal, {
            postId: post._id,
            reason: `Plan gate (${tier}): ${gate.reason}`,
          });
          failed++;
          continue;
        }

        // ─── CONNECTION TRUTH (checked BEFORE any AI/media/network work) ───
        // A connection that died after the week was planned leaves its rows
        // in the queue. Without this check each one failed at its slot with a
        // provider string ("No active Zernio Instagram account") that reads
        // like a rejection, and the distributor got "posts didn't go through"
        // every day for a platform they had already disconnected. Record the
        // plain truth instead — and skip the work entirely.
        const connKey = `${post.userId}:${post.platform}`;
        let isConnected = connectionCache.get(connKey);
        if (isConnected === undefined) {
          isConnected = await ctx.runQuery(internal.postPlanner.isPlatformConnected, {
            userId: post.userId,
            platform: post.platform as "facebook" | "instagram" | "tiktok",
          });
          connectionCache.set(connKey, isConnected ?? false);
        }
        if (!isConnected) {
          const label = PLATFORM_LABEL[post.platform] ?? post.platform;
          await ctx.runMutation(internal.posts.markFailedInternal, {
            postId: post._id,
            reason: `${label} is not connected — reconnect it from Connect Social and your posts resume automatically.`,
          });
          console.warn(`[connection] skipped post ${post._id}: ${post.platform} not connected`);
          failed++;
          continue;
        }

        // ─── ALWAYS-CURRENT MEDIA (owner's rule) ───
        // The UGC factory ships videos/photos the moment they finish; the
        // post must go out with the product's CURRENT media, not the weekly
        // snapshot. Re-pick right before any lane sends (story, TikTok,
        // feed, reel) so a video that arrived mid-week feeds the very next
        // scheduled post automatically.
        // ─── RULE 1 — VIDEO OWNERSHIP VERIFICATION (publish time) ───
        // A post created from a distributor's uploaded video pins its gallery
        // row + owner. Verify RIGHT NOW, months later: owner must match the
        // post owner, and the file must still exist. Any mismatch → hard
        // fail. Distributor 8's face can never come out of distributor 5's
        // account, even if data drifts between accounts.
        if (post.videoGalleryId) {
          const video = await ctx.runQuery(internal.posts.getVideoForPost, {
            postId: post._id,
          });
          if (video.blocked || !video.videoUrl) {
            await ctx.runMutation(internal.posts.markFailedInternal, {
              postId: post._id,
              reason: `Video isolation: ${video.reason ?? "no video URL"}`,
            });
            console.warn(
              `[video-isolation] blocked post ${post._id}: ${video.reason ?? "no video URL"}`,
            );
            failed++;
            continue;
          }
          // The video lanes send via post.imageUrl — pin the OWNER-VERIFIED
          // storage URL here, after the check, never before.
          post.imageUrl = video.videoUrl;
        }

        // Skipped for distributor-video posts: their media is pinned and
        // ownership-verified above — product-level rotation must never swap
        // in a different distributor's asset underneath a verified video.
        if (!post.videoGalleryId) {
          try {
            const refreshed = await ctx.runMutation(internal.posts.refreshDuePostMedia, {
              postId: post._id,
            });
            if (refreshed?.imageUrl) post.imageUrl = refreshed.imageUrl;
          } catch (mediaErr) {
            console.warn(
              `[media-refresh] post ${post._id}: keeping planned media (${mediaErr instanceof Error ? mediaErr.message : mediaErr})`,
            );
          }
        }

        // ─── STORE-LINK SCRUB (publish time, last line of defense) ───
        // Store links in captions are premium-only. Captions are scrubbed at
        // creation and at scheduling; a post written while premium and
        // published after a downgrade still gets stripped here, before any
        // lane (story, TikTok, feed, reel) sends it out.
        if (tier !== "premium" && post.caption) {
          const scrubbed = scrubStoreLinks(post.caption);
          if (scrubbed.removed) {
            post.caption = scrubbed.caption;
            console.warn(
              `[plan-gate] stripped store link from post ${post._id} (${tier} plan)`,
            );
          }
        }

        // Build message — use existing content or generate via AI. The
        // scheduler writes placeholder captions ("Scheduled post/reel/story
        // for <product>") — those must NEVER go out raw, they trigger AI
        // caption generation instead.
        //
        // The three pieces are kept SEPARATE all the way to the bottom of the
        // loop and assembled by buildPostMessage(), so the final pass can
        // (a) strip any raw model JSON and (b) force ONE real, clickable
        // WhatsApp link — the two things the owner saw broken in his feed.
        let captionPart = "";
        let tagPart: string[] = [];
        let ctaPart = "";
        let productName: string | null = null;

        // The product name is what the pre-written WhatsApp order message
        // names ("I saw your post about X"), so resolve it BEFORE every copy
        // path — library captions and stored captions get the same real link
        // as AI-written ones.
        if (post.productId) {
          try {
            const productInfo = await ctx.runQuery(api.products.get, {
              id: post.productId,
            });
            productName = productInfo?.name ?? null;
          } catch {
            // Non-fatal: the generic order message is still honest.
          }
        }

        if (post.caption && !/^Scheduled (post|reel|story) for /.test(post.caption)) {
          captionPart = post.caption;
          tagPart = post.hashtags ?? [];
        } else {
          // OWNER'S CAPTION LIBRARY — the cheapest content there is.
          // A caption the owner already wrote costs ZERO AI calls, and five
          // rotating variants stop the same caption going out every day.
          // Only when the library has nothing for this product do we spend a
          // call on Gemini.
          let usedLibraryCaption: { captionId: string } | null = null;
          try {
            if (post.productId) {
              const picked = await ctx.runQuery(
                internal.captionLibrary._pickCaption,
                { productId: post.productId },
              );
              if (picked) {
                captionPart = picked.caption ?? "";
                tagPart = picked.hashtags ?? post.hashtags ?? [];
                ctaPart = picked.whatsappCta ?? "";
                usedLibraryCaption = { captionId: picked._id };
                // Usage bookkeeping must never decide whether a post ships: a
                // failed _markCaptionUsed must not discard a good caption.
                try {
                  await ctx.runMutation(internal.captionLibrary._markCaptionUsed, {
                    captionId: picked._id,
                  });
                } catch {
                  // Best-effort LRU bookkeeping only.
                }
              }
            }
          } catch {
            // Library miss is never fatal — the AI path below still runs.
            // The message and the guard must reset together, or the guard
            // suppresses the AI fallback and the post ships empty.
            usedLibraryCaption = null;
            captionPart = "";
            tagPart = [];
            ctaPart = "";
          }

          if (usedLibraryCaption) {
            // nothing further to do; the copy is already the owner's
          } else {
          try {
            let productInfo: any = null;
            if (post.productId) {
              productInfo = await ctx.runQuery(api.products.get, {
                id: post.productId,
              });
              productName = productInfo?.name ?? null;
            }

            const postType =
              post.postType === "promotion"
                ? "product"
                : (post.postType as any);

            // INTERNAL action: the AI budget for this generation is
            // attributed to the post owner (post.userId) — the cron supplies
            // it from the post row, never from client input, so no caller
            // can spend another distributor's allowance.
            const aiContent = await ctx.runAction(internal.ai.generateDailyPost, {
              productName: productInfo?.name || "BF Suma Product",
              productCategory: productInfo?.category || "Health & Wellness",
              productDescription: productInfo?.description || "",
              benefits: productInfo?.benefits || [],
              platform: post.platform,
              postType,
              recentHashtags: [],
              // Trend localization: hashtags adapt to this distributor's
              // profile city/country (e.g. #Nairobi for a Nairobi seller).
              userId: post.userId,
            });

            captionPart = aiContent.caption ?? "";
            tagPart = aiContent.hashtags ?? [];
            ctaPart = aiContent.whatsappCTA ?? "";
          } catch {
            // The model produced nothing usable. Say something honest and
            // plain rather than shipping a payload or an empty post.
            captionPart = fallbackCaption(productName);
            tagPart = tagPart.length ? tagPart : ["#bfsuma", "#bfsumakenya"];
          }
          }
        }

        // ─── FINAL COPY GATE ───
        // One place, every lane (story, TikTok, IG feed, FB feed, reel): no
        // raw model JSON, no [WHATSAPP_LINK] placeholder, and exactly one real
        // wa.me link when the distributor has a number on file.
        const whatsappLink = await resolveWhatsappLink(
          ctx,
          internal,
          post.userId,
          post._id,
          productName,
          tier,
        );
        let message = buildPostMessage({
          caption: captionPart,
          hashtags: tagPart,
          cta: ctaPart,
          whatsappLink,
          productName,
        });

        // Non-premium messages get one more scrub — AI-generated captions can
        // reintroduce links the stored caption never had.
        if (tier !== "premium") {
          const msgScrub = scrubStoreLinks(message);
          if (msgScrub.removed) {
            message = msgScrub.caption;
            console.warn(
              `[plan-gate] stripped store link from generated message for post ${post._id} (${tier} plan)`,
            );
          }
        }

        // ─── TIKTOK VARIANT ──────────────────────────────────────────────
        // Same caption, hashtags and CTA — and the SAME real WhatsApp link
        // (`wa.me/<number>` with the order message already written), because
        // the owner's rule is that no post anywhere goes out without one, and
        // never with a "link in bio" instead. Built AFTER the plan scrub so
        // it inherits the same restrictions as `message`.
        const tiktokMessage = buildPostMessage({
          caption: captionPart,
          hashtags: tagPart,
          cta: ctaPart,
          whatsappLink,
          productName,
          ctaTarget: "tiktok",
        });

        if (!message) {
          await ctx.runMutation(internal.posts.markFailedInternal, {
            postId: post._id,
            reason: "Nothing to publish — the caption came out empty",
          });
          failed++;
          continue;
        }

        // ─── STORIES (premium-only, Facebook + Instagram + TikTok) ───
        // One story/day per platform via the plan matrix. Zernio lane
        // carries the caption; FB/IG native tokens exist as fallback. A
        // story is a photo, never a video. The story branch runs BEFORE the
        // TikTok post block, so a TikTok story never burns the TikTok video
        // quota — stories have their own one/day matrix slot.
        if (post.format === "story") {
          const storyOk = await publishStory(ctx, api, internal, post as any, message);
          if (storyOk) {
            published++;
          } else {
            failed++;
          }
          continue;
        }

        // Handle TikTok posts — Zernio lane; falls back to the native Content
        // Posting API when a native token exists. The daily quota is burned
        // once below, before either path is attempted.
        if (post.platform === "tiktok") {
          // ONE quota burn per post, BEFORE any publish path (basic 1/day,
          // premium or Inner Circle 3/day). If the day is used up the post
          // fails honestly and the native fallback is NOT attempted — no
          // quota bypass through the native lane.
          //
          // EXCEPTION — THE WELCOME RULE: the one TikTok welcome post a
          // premium newcomer gets the moment they activate is a gift to prove
          // the agent is real; it does not consume the paid 3/day quota.
          const welcomeWaiver = (post as any).isWelcomePost === true;
          if (!welcomeWaiver) {
            await ctx.runMutation(internal.zernioConnect._consumeTiktokQuota, {
              userId: post.userId,
            });
          }
          let tiktokOk = false;
          let zernioErrMsg = "";
          try {
            const z = await ctx.runAction(internal.zernioConnect._publishTikTokPost, {
              userId: post.userId,
              content: tiktokMessage,
              mediaUrl: post.imageUrl ?? undefined,
              mediaType: post.mediaType === "video" ? "video" : "image",
            });
            await ctx.runMutation(internal.posts.markPublished, {
              postId: post._id,
              tiktokPostId: z.zernioPostId ?? undefined,
              platformPostUrl: z.platformPostUrl ?? undefined,
              caption: tiktokMessage,
            });
            published++;
            tiktokOk = true;
            console.log(`[TikTok] Published post ${post._id} via Zernio`);
          } catch (zernioErr) {
            // No Zernio connection / not premium / Zernio failure → try native.
            // Keep the provider's own words: it is the only thing that tells a
            // dead/replaced account apart from a quota limit or a rejection.
            zernioErrMsg = zernioErr instanceof Error ? zernioErr.message : String(zernioErr);
          }
          if (!tiktokOk) {
            try {
              await ctx.runAction(internal.tiktokActions.publishToTiktok, {
                postId: post._id,
                userId: post.userId,
                // Same gated text the Zernio lane sent — the native fallback
                // must not drop the owner's caption-library copy.
                content: tiktokMessage,
              });
              await ctx.runMutation(internal.posts.markPublished, {
                postId: post._id,
                caption: tiktokMessage,
              });
              published++;
              console.log(`[TikTok] Published post ${post._id} via native API`);
            } catch (tiktokErr) {
              console.error(`[TikTok] Failed to publish post ${post._id}:`, tiktokErr);
              // The slot was reserved before either transport was tried (so
              // the native lane can never bypass the quota). NOTHING went
              // out, so give it back — otherwise one failed post silently
              // eats a slot the plan matrix already promised the distributor
              // for later the same day, and the 3/day premium quota runs dry
              // at 2 published posts. (A welcome post never reserved one.)
              if (!welcomeWaiver) {
                try {
                  await ctx.runMutation(internal.zernioConnect._refundTiktokQuota, {
                    userId: post.userId,
                  });
                } catch (refundErr) {
                  console.warn(
                    `[TikTok] quota refund failed for post ${post._id}: ${refundErr instanceof Error ? refundErr.message : refundErr}`,
                  );
                }
              }
              await ctx.runMutation(internal.posts.markFailedInternal, {
                postId: post._id,
                reason: [
                  zernioErrMsg ? `Zernio: ${zernioErrMsg}` : "",
                  `native: ${tiktokErr instanceof Error ? tiktokErr.message : String(tiktokErr)}`,
                ]
                  .filter(Boolean)
                  .join(" | "),
              });
              failed++;
            }
          }
          continue;
        }

        // Instagram posts — real publishing through Zernio (same lane as
        // Facebook). If no Zernio connection exists, the post is NOT silently
        // marked published: it fails honestly, because a fake "published" post
        // would never be watched by the engagement rule.
        if (post.platform === "instagram") {
          try {
            const z = await ctx.runAction(internal.zernioConnect._publishIgPost, {
              userId: post.userId,
              content: message,
              mediaUrl: post.imageUrl ?? undefined,
              mediaType: post.mediaType === "video" ? "video" : "image",
            });
            await ctx.runMutation(internal.posts.markPublished, {
              postId: post._id,
              instagramPostId: z.zernioPostId ?? undefined,
              platformPostUrl: z.platformPostUrl ?? undefined,
              caption: message,
            });
            published++;
          } catch (igErr) {
            console.error(`[IG] Publish failed for post ${post._id}:`, igErr);
            await ctx.runMutation(internal.posts.markFailedInternal, {
              postId: post._id,
              reason: `Instagram: ${igErr instanceof Error ? igErr.message : String(igErr)}`,
            });
            failed++;
          }
          continue;
        }

        // Other platforms without a real publisher — mark published (kept
        // from legacy behavior) but they carry no platform post ID, so the
        // engagement rule correctly ignores comments on them.
        if (post.platform !== "facebook") {
          await ctx.runMutation(internal.posts.markPublished, {
            postId: post._id,
            caption: message,
          });
          published++;
          continue;
        }

        const account = await ctx.runQuery(
          internal.socialConnections.getAccountByUserAndPlatform,
          { userId: post.userId, platform: "facebook" },
        );

        // TWO TRANSPORTS: native page token (Facebook Login) or Zernio API
        // (the review-free unlimited-distributor lane). Zernio handles both
        // auto-posting (POST /v1/posts) and engagement, so a distributor who
        // connected via Zernio gets the full pipeline with no Meta review.
        if (!account || !account.pageId || !account.pageAccessToken) {
          let zernioOk = false;
          // The provider's own words, kept for the failure row. This catch used
          // to discard them, so a page whose Zernio publish was rejected looked
          // like a mystery failure on the dashboard.
          let zernioErrMsg = "";
          try {
            const z = await ctx.runAction(internal.zernioConnect._publishFbPost, {
              userId: post.userId,
              content: message,
              mediaUrl: post.imageUrl ?? undefined,
              mediaType: post.mediaType === "video" ? "video" : post.mediaType === "image" ? "image" : undefined,
            });
            await ctx.runMutation(internal.posts.markPublished, {
              postId: post._id,
              facebookPostId: z.zernioPostId ?? undefined,
              platformPostUrl: z.platformPostUrl ?? undefined,
              caption: message,
            });
            published++;
            zernioOk = true;
          } catch (zernioErr) {
            // No Zernio connection either → genuinely cannot publish. Keep the
            // reason ("No active Zernio Facebook page", a rejected key, a
            // provider rejection) so the dashboard can say what to fix.
            zernioErrMsg = zernioErr instanceof Error ? zernioErr.message : String(zernioErr);
          }
          if (!zernioOk) {
            await ctx.runMutation(internal.posts.markFailedInternal, {
              postId: post._id,
              reason: `Facebook: ${zernioErrMsg || "no Facebook page is connected for this account"}`,
            });
            failed++;
          }
          continue;
        }

        // Determine if this is a video Reel or an image feed post
        const isVideoReel = post.mediaType === "video" && post.imageUrl;

        let publishUrl: string;
        let body: Record<string, any>;

        if (isVideoReel) {
          // VIDEO REEL → Facebook Reels via the documented 3-phase hosted-URL
          // flow: start (mint video_id + upload_url) → transfer (hand Meta
          // the public video URL through the file_url header) → finish
          // (PUBLISHED with the caption as description).
          const startRes = await fetch(
            `https://graph.facebook.com/v18.0/${account.pageId}/video_reels`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                upload_phase: "start",
                access_token: account.pageAccessToken,
              }),
            },
          );
          const startData = (await startRes.json()) as {
            video_id?: string;
            upload_url?: string;
            error?: { message: string };
          };
          if (!startRes.ok || startData.error || !startData.video_id || !startData.upload_url) {
            throw new Error(startData.error?.message || "Reel upload start failed");
          }

          const transferRes = await fetch(startData.upload_url, {
            method: "POST",
            headers: {
              Authorization: `OAuth ${account.pageAccessToken}`,
              file_url: post.imageUrl!,
            },
          });
          if (!transferRes.ok) {
            throw new Error(`Reel transfer failed (${transferRes.status})`);
          }

          const finishRes = await fetch(
            `https://graph.facebook.com/v18.0/${account.pageId}/video_reels`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                upload_phase: "finish",
                video_id: startData.video_id,
                video_state: "PUBLISHED",
                description: message,
                access_token: account.pageAccessToken,
              }),
            },
          );
          const finishData = (await finishRes.json()) as {
            success?: boolean;
            error?: { message: string };
          };
          if (!finishRes.ok || finishData.error || !finishData.success) {
            throw new Error(finishData.error?.message || "Reel upload finish failed");
          }

          // Mark as published with the reel's video ID (for webhook matching)
          await ctx.runMutation(internal.posts.markPublished, {
            postId: post._id,
            facebookPostId: startData.video_id,
            caption: message,
          });
          // RULE 1 bookkeeping: the reel is live — tell the video's gallery
          // row so it stops showing "posting" and records the platform hit.
          await ctx.runMutation(internal.posts.markVideoPostedInternal, {
            postId: post._id,
            platform: "facebook",
            platformPostId: startData.video_id,
          });
          published++;
          continue;
        } else if (post.imageUrl && post.mediaType === "image") {
          // IMAGE FEED POST → Post with photo attachment
          publishUrl = `https://graph.facebook.com/v18.0/${account.pageId}/photos`;
          body = {
            message,
            url: post.imageUrl,
            access_token: account.pageAccessToken,
          };
        } else {
          // TEXT-ONLY FEED POST → Standard feed post
          publishUrl = `https://graph.facebook.com/v18.0/${account.pageId}/feed`;
          body = {
            message,
            access_token: account.pageAccessToken,
          };
        }

        const fbResponse = await fetch(publishUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });

        const fbData = (await fbResponse.json()) as {
          id?: string;
          error?: { message: string };
        };

        if (!fbResponse.ok || fbData.error) {
          throw new Error(fbData.error?.message || "Facebook publish failed");
        }

        // Mark as published with Facebook post ID (for webhook matching)
        await ctx.runMutation(internal.posts.markPublished, {
          postId: post._id,
          facebookPostId: fbData.id,
          caption: message,
        });
        if (post.mediaType === "video") {
          // RULE 1 bookkeeping: feed-lane video publish reported to the
          // owning gallery row (same guarantee as the reel lane above).
          await ctx.runMutation(internal.posts.markVideoPostedInternal, {
            postId: post._id,
            platform: "facebook",
            platformPostId: fbData.id,
          });
        }

        published++;
      } catch (error) {
        console.error(`Failed to publish post ${post._id}:`, error);
        await ctx.runMutation(internal.posts.markFailedInternal, {
          postId: post._id,
          reason: `${post.platform}: ${error instanceof Error ? error.message : String(error)}`,
        });
        failed++;
      }
    }

    // ─── SCALE CHAIN (300k rule) ───
    // If this page came back full there is more work queued; self-schedule
    // the next page immediately so a 50-post sweep never bottlenecks the
    // day's schedule, and each sweep drains its whole due backlog.
    if (page.length >= 50) {
      const last = page[page.length - 1];
      await ctx.scheduler.runAfter(0, internal.facebookActions.publishDuePosts, {
        afterScheduledAt: last.scheduledAt ?? 0,
        afterId: last._id,
      });
    }

    // HEARTBEAT for the monitoring watchdog (see systemHealth.ts).
    await ctx.runMutation(internal.systemHealthData.stampHeartbeat, {
      component: "post_publisher",
      result: `sweep published ${published}, failed ${failed} of ${page.length}`,
      failed: false,
    });

    return {
      published,
      failed,
      total: page.length,
      processed: page.length,
    };
  },
});

// ---------------------------------------------------------------------------
// Action: processPendingReplies — called by process-pending-replies cron
// Processes Facebook comment events and posts AI-generated auto-replies.
// ---------------------------------------------------------------------------

export const processPendingReplies = internalAction({
  args: {},
  returns: v.object({
    processed: v.number(),
    errored: v.number(),
    total: v.number(),
  }),
  handler: async (ctx): Promise<{
    processed: number;
    errored: number;
    total: number;
  }> => {
    // Import api lazily to avoid circular type inference
    const { api } = await import("./_generated/api");

    const pendingReplies = await ctx.runQuery(
      api.facebookWebhookStore.getUnprocessedReplies,
    );

    if (!pendingReplies || pendingReplies.length === 0) {
      // HEARTBEAT: an empty queue is healthy — stamp it so the watchdog
      // can tell "no comments to answer" apart from "processor is dead".
      await ctx.runMutation(internal.systemHealthData.stampHeartbeat, {
        component: "reply_processor",
        result: "sweep ran — 0 pending replies",
        failed: false,
      });
      return { processed: 0, errored: 0, total: 0 };
    }

    let processed = 0;
    let errored = 0;
    // PACING (P0-3): sends counted per page so one busy page can't trigger a
    // burst; the leftovers stay UNPROCESSED and the next minute's sweep
    // picks them up (the index returns oldest-first, so no starvation).
    const sendsByPage = new Map<string, number>();
    let rateLimited = false;

    for (const reply of pendingReplies) {
      // A throttled page stops the whole sweep: every further send would hit
      // the same limit and the rows must survive Retry-After intact.
      if (rateLimited) break;
      const sendsSoFar = sendsByPage.get(reply.pageId) ?? 0;
      if (sendsSoFar >= MAX_SENDS_PER_PAGE_PER_SWEEP) continue;
      // Human-ish gap between queue items — never a metronomic burst.
      await sleep(REPLY_MIN_GAP_MS + Math.floor(Math.random() * REPLY_JITTER_MS));
      try {
        // ─── MESSENGER DM FLOW ───
        // DMs are stored with a synthetic "dm_" post id. They bypass post matching
        // and are replied to via the Messenger Send API instead of comment replies.
        if (reply.fbPostId.startsWith("dm_")) {
          const dmAccount = await ctx.runQuery(api.socialConnections.getAccountByPageId, {
            pageId: reply.pageId,
          });

          if (!dmAccount || dmAccount.platform !== "facebook" || !dmAccount.pageAccessToken) {
            await ctx.runMutation(
              internal.facebookWebhookStore.markReplyProcessed,
              { replyId: reply._id, error: "No Facebook page connected for this DM" },
            );
            errored++;
            continue;
          }

          // NEVER-CONTACT LEDGER (P0-6): an explicit opt-out in the DM ends
          // the conversation for good — no AI reply, no liker brain, no
          // follow-ups. Exactly ONE confirmation DM goes out (only on the
          // first opt-out), then this person is never messaged again.
          if (isOptOut(reply.message)) {
            const ledger = await ctx.runMutation(internal.fbFollowUps.recordOptOut, {
              userId: dmAccount.userId,
              commenterId: reply.commenterId,
              pageId: reply.pageId,
              platform: "facebook",
              message: reply.message,
              source: "dm",
            });
            await ctx.runMutation(internal.fbFollowUps.cancelForCommenter, {
              userId: dmAccount.userId,
              commenterId: reply.commenterId,
            });
            if (ledger?.created) {
              try {
                await ctx.runAction(internal.messengerBot.sendMessengerMessage, {
                  recipientId: reply.commenterId,
                  pageAccessToken: dmAccount.pageAccessToken,
                  text: "Understood 🙏 You're off our list — you won't receive any more messages from us. Take care!",
                });
              } catch {
                // Confirmation is best-effort; the ledger is what enforces it.
              }
            }
            await ctx.runMutation(
              internal.facebookWebhookStore.markReplyProcessed,
              { replyId: reply._id, error: "Opted out — never-contact ledger, no reply sent" },
            );
            processed++;
            continue;
          }

          // LIKE-LEAD REPLY BRAIN (native lane): if the sender is a known
          // liker lead (they answered the premium Like-to-Customer DM), its
          // own rules own the conversation — refusal respected, no-guess
          // flagging, smart flip. The generic messenger brain never replies
          // to a liker twice.
          try {
            const likerHandled = await ctx.runAction(internal.likeLeads.processLikerReply, {
              userId: dmAccount.userId,
              senderId: reply.commenterId,
              text: reply.message,
              senderName: reply.commenterName,
            });
            if (likerHandled?.handled) {
              await ctx.runMutation(
                internal.facebookWebhookStore.markReplyProcessed,
                { replyId: reply._id },
              );
              processed++;
              continue;
            }
          } catch (likerErr) {
            console.warn("[processPendingReplies] liker brain failed:", likerErr instanceof Error ? likerErr.message : likerErr);
          }

          // Paid-user gating — free users don't get AI DMs. ONE ladder:
          // resolveTier counts an owner-granted Premium exactly like a paid
          // plan (premiumGrant). The old trial/expiry check ignored admin
          // grants, so a comped premium account was treated as free here
          // while every other engine treated it as premium.
          const dmOwner = await ctx.runQuery(internal.users.getById, { userId: dmAccount.userId });
          if (resolveTier((dmOwner ?? {}) as any) === "free") {
            // P0-7 — FREE-PLAN DMs STILL CAPTURE THE LEAD. The plan only turns
            // off the AI, not the pipeline: without this the row was marked
            // processed and the person vanished from every digest, forever.
            try {
              await ctx.runMutation(
                internal.facebookWebhookStore.upsertLeadFromComment,
                {
                  userId: dmAccount.userId,
                  name: reply.commenterName,
                  platform: "facebook",
                  message: reply.message,
                  aiReply: "(auto-reply off on this plan — DM captured for the distributor)",
                  intentLevel: intentLevelFromComment(reply.message),
                  detectedNeeds: [],
                },
              );
            } catch {
              // Lead failure must never block the queue.
            }
            await ctx.runMutation(
              internal.facebookWebhookStore.markReplyProcessed,
              { replyId: reply._id, error: "Free user — DM auto-replies disabled" },
            );
            processed++;
            continue;
          }

          // Get the distributor's WhatsApp link + screening fee for the DM
          // (from the store — the autoReplies toggle no longer exists).
          let dmWhatsappLink = "";
          let dmScreeningFee: string | undefined;
          try {
            const dmStore = await ctx.runQuery(internal.igEngagement._getStoreByUser, { userId: dmAccount.userId });
            const dmUser = await ctx.runQuery(internal.users.getById, { userId: dmAccount.userId });
            // REAL link: the shop's number, else the one given at signup,
            // normalised ("0722…" → 254722…) so wa.me opens a chat instead of
            // rejecting the number.
            dmWhatsappLink =
              whatsappLinkFrom(dmStore?.whatsappNumber, (dmUser as any)?.whatsappNumber) ?? "";
            dmScreeningFee = (dmUser as any)?.screeningFee;
          } catch {
            // non-fatal
          }

          // Generate the DM reply with full product knowledge
          let dmAllProducts: any[] = [];
          try {
            dmAllProducts = await ctx.runQuery(api.products.list);
          } catch {
            // non-fatal
          }
          // PRODUCT ANCHOR (P0-4): the DM lane never ran intent detection, so
          // the brain got a catalogue with no idea which product they asked
          // about. The catalog matcher is free (no AI call) and gives it one.
          const dmProductName =
            findMatchingCatalogProduct(reply.message, dmAllProducts ?? []) ?? undefined;

          // ═══ COMPULSORY REPLY (owner's rule): a DM is a customer too ═══
          // An off-topic DM used to be dropped outright. It now skips the AI
          // and gets the deterministic acknowledgement — the DM is always
          // answered, and the audit records it as answered.
          let dmForceAck = false;
          try {
            const dmVerdict = classifyInboundMessage(reply.message, {
              catalogProductNames: (dmAllProducts ?? []).map((p: any) => p.name as string),
            });
            if (dmVerdict !== "relevant") {
              dmForceAck = true;
              try {
                await ctx.runMutation(internal.silenceAudit.recordVerdict, {
                  userId: dmAccount.userId,
                  platform: "messenger",
                  text: reply.message,
                  silenced: false,
                  source: "compulsory_ack",
                  reason: "off_topic_dm",
                  commenterId: reply.commenterId,
                  commenterName: reply.commenterName,
                });
              } catch {
                // audit must never break the reply pipeline
              }
            }
          } catch {
            // Gate failure must never break the lane — the AI prompt layer still applies.
          }

          // AI COST GUARD resilience: a budget refusal (or any AI error) must
          // degrade to a free fallback DM, never stall the whole reply loop.
          // INTERNAL owner-attributed variant: this cron runs WITHOUT a user
          // session, so the public action would bill the AI spend to SYSTEM.
          // The DM owner's (dmAccount.userId) budget pays for their DMs.
          let dmReply: string;
          if (dmForceAck) {
            dmReply = buildCommentAcknowledgement({
              message: reply.message,
              kind: "off_topic",
              productName: dmProductName,
              whatsappLink: dmWhatsappLink,
            });
          } else {
          try {
            dmReply = await ctx.runAction(internal.ai._generateAutoReplyForOwner, {
              userId: dmAccount.userId,
              customerMessage: reply.message,
              platform: "facebook",
              whatsappLink: dmWhatsappLink,
              screeningFee: dmScreeningFee,
              productName: dmProductName,
              products: dmAllProducts.map((p: any) => ({
                name: p.name,
                category: p.category,
                description: p.description,
                benefits: p.benefits,
                usage: p.usage || "",
                faqs: p.frequentlyAskedQuestions || [],
              })),
            });
          } catch {
            dmReply = `Thank you for reaching out! For personalized recommendations, chat with us on WhatsApp: ${dmWhatsappLink || "our page"}`;
          }
          }

          // The sentinel never ships as text (it would leak to Messenger) —
          // and it never becomes silence either: the deterministic ack takes
          // its place (owner's compulsory rule).
          if (dmReply.includes(FIELD_SILENCE_TOKEN)) {
            dmReply = buildCommentAcknowledgement({
              message: reply.message,
              kind: "ai_refused",
              productName: dmProductName,
              whatsappLink: dmWhatsappLink,
            });
            try {
              await ctx.runMutation(internal.silenceAudit.recordVerdict, {
                userId: dmAccount.userId,
                platform: "messenger",
                text: reply.message,
                silenced: false,
                source: "compulsory_ack",
                reason: "ai_refused_dm",
                commenterId: reply.commenterId,
                commenterName: reply.commenterName,
              });
            } catch {
              // audit must never break the reply pipeline
            }
          }

          // ESCALATION (P0-2): the question, not the send, is what matters —
          // a price/dose/safety ask the book can't back is flagged to the
          // distributor even if the DM below never lands.
          await maybeEscalate(ctx, {
            userId: dmAccount.userId,
            customerMessage: reply.message,
            reply: dmReply,
            productName: dmProductName,
            commenterId: reply.commenterId,
            commenterName: reply.commenterName,
          });
          // THREAD PAUSE (P0-2): an open question means the human owns this
          // conversation — stow the ladder so the bot never races them.
          await pauseFollowUpsWhileEscalated(ctx, dmAccount.userId, reply.commenterId);

          // Actually SEND the DM via Messenger Send API
          const dmResult = await ctx.runAction(internal.messengerBot.sendMessengerMessage, {
            recipientId: reply.commenterId,
            text: dmReply,
            pageAccessToken: dmAccount.pageAccessToken,
          });

          if (!dmResult.success) {
            // PACING (P0-3): a Graph rate limit must RETRY after the window,
            // not burn the row as an error — defer it and stop the sweep.
            const backoff = graphRetryAfterMs(0, null, dmResult.error);
            if (backoff) {
              await ctx.runMutation(internal.facebookWebhookStore.deferReply, {
                replyId: reply._id,
                until: Date.now() + backoff,
                reason: `Messenger rate limit — deferred ${Math.round(backoff / 1000)}s`,
              });
              rateLimited = true;
              continue;
            }
            throw new Error(dmResult.error || "Messenger send failed");
          }
          sendsByPage.set(reply.pageId, (sendsByPage.get(reply.pageId) ?? 0) + 1);

          // Customer replied → a live human conversation is happening. Cancel any
          // pending follow-up sequence so the AI never talks over them (anti-spam).
          try {
            const internalApi = (await import("./_generated/api")).internal;
            await ctx.runMutation(internalApi.fbFollowUps.cancelForCommenter, {
              userId: dmAccount.userId,
              commenterId: reply.commenterId,
            });
          } catch {
            // non-fatal
          }

          // Record the DM conversation as a lead
          try {
            await ctx.runMutation(
              internal.facebookWebhookStore.upsertLeadFromComment,
              {
                userId: dmAccount.userId,
                name: reply.commenterName,
                platform: "facebook",
                message: reply.message,
                aiReply: dmReply,
                intentLevel: "curious",
                detectedNeeds: [],
              },
            );
          } catch {
            // Lead failure shouldn't block the DM
          }

          await ctx.runMutation(
            internal.facebookWebhookStore.markReplyProcessed,
            { replyId: reply._id },
          );
          processed++;
          continue;
        }

        // Find the post owner
        const post = await ctx.runQuery(
          api.facebookWebhookStore.findByFacebookPostId,
          { facebookPostId: reply.fbPostId },
        );

        if (!post) {
          // Post not found in SumaSales posts table — this means the comment is on a post
          // the user posted directly (not through SumaSales). We do NOT auto-reply to those.
          await ctx.runMutation(
            internal.facebookWebhookStore.markReplyProcessed,
            { replyId: reply._id, error: "Not a SumaSales post — skipping auto-reply" },
          );
          errored++;
          continue;
        }

        // STRICT RULE: Only auto-reply to posts created by SumaSales system.
        // Posts created directly by the user on their social media are NOT auto-replied to.
        if (post.creator !== "sumasales") {
          await ctx.runMutation(
            internal.facebookWebhookStore.markReplyProcessed,
            { replyId: reply._id, error: "Post not created by SumaSales — no auto-reply" },
          );
          processed++;
          continue;
        }

        // Get the post owner (user) to check their subscription status
        const postOwner = await ctx.runQuery(internal.users.getById, { userId: post.userId });
        if (!postOwner) {
          await ctx.runMutation(
            internal.facebookWebhookStore.markReplyProcessed,
            { replyId: reply._id, error: "Post owner not found" },
          );
          errored++;
          continue;
        }

        // NEVER-CONTACT LEDGER (P0-6) — checked BEFORE the plan gate: an
        // opt-out must never turn into a lead, a ladder or an AI reply, on
        // any plan. One confirmation DM goes out on the first opt-out only;
        // after that this person hears nothing from us again.
        if (isOptOut(reply.message)) {
          const ledger = await ctx.runMutation(internal.fbFollowUps.recordOptOut, {
            userId: post.userId,
            commenterId: reply.commenterId,
            pageId: reply.pageId,
            platform: reply.platform,
            message: reply.message,
            source: "comment",
          });
          await ctx.runMutation(internal.fbFollowUps.cancelForCommenter, {
            userId: post.userId,
            commenterId: reply.commenterId,
          });
          if (ledger?.created) {
            try {
              const optAccount = await ctx.runQuery(
                internal.socialConnections.getAccountByUserAndPlatform,
                { userId: post.userId, platform: reply.platform },
              );
              if (optAccount?.pageAccessToken) {
                await ctx.runAction(internal.facebookActions.sendPrivateReply, {
                  commenterId: reply.commenterId,
                  pageAccessToken: optAccount.pageAccessToken,
                  message: "Understood 🙏 You're off our list — you won't receive any more messages from us. Take care!",
                });
                sendsByPage.set(reply.pageId, (sendsByPage.get(reply.pageId) ?? 0) + 1);
              }
            } catch {
              // The confirmation is best-effort; the ledger enforces the rule.
            }
          }
          await ctx.runMutation(
            internal.facebookWebhookStore.markReplyProcessed,
            { replyId: reply._id, error: "Opted out — never-contact ledger, no reply sent" },
          );
          processed++;
          continue;
        }

        // Check if user has auto-reply enabled AND has a paid plan.
        // Free users (after trial/subscription expiry) do NOT get AI auto-
        // replies. resolveTier is the one plan ladder: an owner-granted
        // Premium counts exactly like a paid plan here too.
        const isPaidUser = resolveTier((postOwner ?? {}) as any) !== "free";

        if (!isPaidUser) {
          // P0-7 — FREE-PLAN COMMENTS STILL CAPTURE THE LEAD. The plan gates
          // the AI, not the interest: this used to mark the row processed and
          // drop the person out of every digest, dashboard and Monday report.
          // The classifier below is deterministic (and free), so the lead
          // still lands with the intent it actually showed.
          try {
            await ctx.runMutation(
              internal.facebookWebhookStore.upsertLeadFromComment,
              {
                userId: post.userId,
                postId: post._id,
                name: reply.commenterName,
                platform: reply.platform,
                message: reply.message,
                aiReply: "(auto-reply off on this plan — comment captured for the distributor)",
                intentLevel: intentLevelFromComment(reply.message),
                detectedNeeds: [],
              },
            );
          } catch {
            // Lead failure must never block the queue.
          }
          // Free users do NOT get AI auto-replies — mark as processed and skip
          await ctx.runMutation(
            internal.facebookWebhookStore.markReplyProcessed,
            { replyId: reply._id, error: "Free user — auto-replies disabled. Subscribe to unlock AI auto-reply." },
          );
          processed++;
          continue;
        }

        // Auto-replies are ALWAYS ON by design — plan is the only gate
        // (checked above). No user-facing toggle exists. WhatsApp link comes
        // from the distributor's store; if absent, a plan-aware default is
        // used so the AI never crashes and never stays silent by config.
        const autoReplyStore = await ctx.runQuery(
          internal.igEngagement._getStoreByUser,
          { userId: post.userId },
        );
        // REAL link — never "https://wa.me/" (a dead CTA): the shop's number
        // first, then the registration number, normalised to 254….
        const whatsappLink =
          whatsappLinkFrom(
            autoReplyStore?.whatsappNumber,
            (postOwner as any)?.whatsappNumber,
          ) ?? "";

        // Get connected account for posting the reply
        const account = await ctx.runQuery(
          internal.socialConnections.getAccountByUserAndPlatform,
          { userId: post.userId, platform: reply.platform },
        );

        if (!account || !account.pageAccessToken) {
          // COMPULSORY REPLY: a missing/expired page token is a temporary
          // condition (the distributor reconnects), not a reason to throw a
          // customer's comment away. The row stays queued and is retried; it
          // is only closed after the bounded budget, with the reason on the
          // row so the drop is visible rather than silent.
          const retry = await ctx.runMutation(internal.facebookWebhookStore.retryReply, {
            replyId: reply._id,
            delayMs: 10 * 60 * 1000,
            reason: "No page access token — retrying until the page is reconnected",
          });
          if (retry.exhausted) errored++;
          continue;
        }

        // Get the distributor's screening fee for AI auto-replies
        let screeningFee: string | undefined;
        try {
          const postUser = await ctx.runQuery(internal.users.getById, { userId: post.userId });
          screeningFee = postUser?.screeningFee;
        } catch {
          // Non-fatal: screening fee is optional
        }

        // ─── CONVERSATION ENGINE (P0-5) ─────────────────────────────────────
        // The native FB lane used to answer EVERY comment with no memory: no
        // case-D silence, no reply budget, no handoff, no ask-once location.
        // It now runs the same engine as the IG/Zernio lanes — the thread row
        // is the conversation's state.
        const fbThread = await ctx.runQuery(internal.igEngagement._getThread, {
          userId: post.userId,
          commenterId: reply.commenterId,
        });
        const fbAiSoFar = fbThread?.aiReplyCount ?? 0;
        const fbProduct = fbThread?.productName ?? "the product";
        const handoffDue = fbAiSoFar >= MAX_COMMENT_REPLIES && !fbThread?.lastDmAt;
        const postHandoff = fbAiSoFar >= HANDOFF_REPLY_NUMBER && !!fbThread?.lastDmAt;

        const runHandoff = async (): Promise<{ ok: boolean; rateLimitMs?: number }> => {
          const result = await sendFbHandoff(ctx, {
            userId: post.userId,
            commentId: reply.commentId,
            commenterId: reply.commenterId,
            commenterName: reply.commenterName,
            product: fbProduct,
            whatsappLink,
            storeSlug: autoReplyStore?.storeSlug,
            threadId: fbThread?._id ?? null,
            phoneAsked: !!(fbThread?.phoneAskedAt || fbThread?.phone),
            pageAccessToken: account.pageAccessToken!,
          });
          if (result.ok) sendsByPage.set(reply.pageId, (sendsByPage.get(reply.pageId) ?? 0) + result.sent);
          if (result.ok && fbThread) {
            // The handoff ends the public conversation and arms the ladder —
            // unless a human question is open or they opted out.
            try {
              const paused = await pauseFollowUpsWhileEscalated(ctx, post.userId, reply.commenterId);
              if (!paused) {
                await ctx.runMutation(internal.fbFollowUps.scheduleForCommenter, {
                  userId: post.userId,
                  commenterId: reply.commenterId,
                  commenterName: reply.commenterName,
                  pageId: reply.pageId,
                  stage: "asked_price",
                  productName: fbThread.productName ?? undefined,
                  interestScore: 70,
                });
              }
            } catch {
              // Scheduling failure must never block the reply pipeline
            }
          }
          return { ok: result.ok, rateLimitMs: result.rateLimitMs };
        };

        // ═══ COMPULSORY REPLY (owner's rule): EVERY comment is answered ═══
        // "Case D" (trolls, insults, "this is AI", URLs, emoji-only noise)
        // used to get total silence. Silence reads as a dead page to a real
        // customer and hides the drop from the owner, so these now get the
        // deterministic acknowledgement instead — no AI call, no claims,
        // no links. It is still logged, now as ANSWERED, so the silence
        // audit keeps measuring what it is meant to measure.
        const caseDPlan = planCommentReply({
          ignorable: isIgnorableComment(reply.message),
          relevance: "relevant",
        });
        let forceAck = caseDPlan.action === "ack";
        if (forceAck) {
          try {
            await ctx.runMutation(internal.silenceAudit.recordVerdict, {
              userId: post.userId,
              platform: reply.platform,
              text: reply.message,
              silenced: false,
              source: "compulsory_ack",
              reason: ignorableReason(reply.message) ?? "off_topic",
              commenterId: reply.commenterId,
              commenterName: reply.commenterName,
            });
          } catch {
            // audit must never break the reply pipeline
          }
          // The customer's words are still theirs: keep them on the thread so
          // a later relevant follow-up keeps context (no score change).
          if (fbThread) {
            try {
              await ctx.runMutation(internal.commentThreadOps._recordCustomerMessage, {
                threadId: fbThread._id,
                message: reply.message,
              });
            } catch {
              // non-fatal
            }
          }
        }

        // REPLY BUDGET (P0-5): past the handoff the public conversation moved
        // to DM — but the comment STILL gets an answer (owner's compulsory
        // rule): a short pointer to the inbox, never silence.
        if (postHandoff) {
          const handoffAck = buildCommentAcknowledgement({
            message: reply.message,
            kind: "post_handoff",
            productName: fbThread?.productName,
            whatsappLink,
          });
          const ackPosted = await postCommentReply(
            reply.commentId,
            handoffAck,
            account.pageAccessToken!,
          );
          if (!ackPosted.ok && ackPosted.rateLimitMs) {
            await ctx.runMutation(internal.facebookWebhookStore.deferReply, {
              replyId: reply._id,
              until: Date.now() + ackPosted.rateLimitMs,
              reason: "Graph rate limit on post-handoff acknowledgement — deferred",
            });
            rateLimited = true;
            continue;
          }
          if (ackPosted.ok) {
            sendsByPage.set(reply.pageId, (sendsByPage.get(reply.pageId) ?? 0) + 1);
            try {
              if (fbThread) {
                await ctx.runMutation(internal.commentThreadOps._recordCustomerMessage, {
                  threadId: fbThread._id,
                  message: reply.message,
                });
              }
            } catch {
              // bookkeeping must never lose a reply that already posted
            }
            await ctx.runMutation(
              internal.facebookWebhookStore.markReplyProcessed,
              { replyId: reply._id, error: "Post-handoff — acknowledgement sent" },
            );
            processed++;
          } else {
            await ctx.runMutation(internal.facebookWebhookStore.deferReply, {
              replyId: reply._id,
              until: Date.now() + 5 * 60 * 1000,
              reason: "Post-handoff acknowledgement failed — retrying",
            });
            errored++;
          }
          continue;
        }

        // Reply #6 = the DM handoff (public invite + immediate DM).
        if (handoffDue) {
          const handoff = await runHandoff();
          if (handoff.rateLimitMs) {
            await ctx.runMutation(internal.facebookWebhookStore.deferReply, {
              replyId: reply._id,
              until: Date.now() + handoff.rateLimitMs,
              reason: "Graph rate limit on handoff — deferred",
            });
            rateLimited = true;
            continue;
          }
          await ctx.runMutation(
            internal.facebookWebhookStore.markReplyProcessed,
            { replyId: reply._id, error: handoff.ok ? "DM handoff sent" : "Handoff reply failed" },
          );
          if (handoff.ok) processed++;
          else errored++;
          continue;
        }

        // Detect customer intent (optional, non-fatal)
        let intentResult: any = null;
        let allProducts: any[] = [];
        try {
          allProducts = await ctx.runQuery(api.products.list);
          intentResult = await ctx.runAction(internal.ai._detectIntentForOwner, {
            userId: post.userId,
            customerMessage: reply.message,
            platform: reply.platform,
            products: allProducts.map((p: any) => ({
              name: p.name,
              category: p.category,
              description: p.description,
              benefits: p.benefits,
            })),
          });
        } catch {
          // Intent detection failure is non-fatal
        }

        // PRODUCT ANCHOR (P0-4): which product is this comment actually
        // about? The intent brain's recommendation wins; the free catalog
        // matcher is the fallback (their own words naming a product).
        const fbProductName =
          intentResult?.recommendedProduct ||
          findMatchingCatalogProduct(reply.message, allProducts ?? []) ||
          undefined;
        const intentRank = ["none", "curious", "interested", "ready", "converted"].indexOf(
          intentResult?.intent || "none",
        );

        // ═══ OWNER'S RELEVANCE RULE — deterministic field silence ═══
        // Unrelated comments on our posts ("I love you", "it's AI made",
        // spam, small talk) get NO response at all.
        try {
          const rel = classifyInboundDetailed(reply.message, {
            catalogProductNames: (allProducts ?? []).map((p: any) => p.name as string),
            hasProductContext: true, // the comment sits ON one of our product posts
          });
          const verdict = rel.verdict;
          const verdictReason = rel.reason;
          // COMPULSORY REPLY (owner's rule): an off-topic verdict no longer
          // silences the comment. It skips the AI (deterministic ack instead)
          // and is still logged — as answered.
          if (verdict !== "relevant") {
            forceAck = planCommentReply({ ignorable: false, relevance: "off_topic" }).action === "ack";
            try {
              await ctx.runMutation(internal.silenceAudit.recordVerdict, {
                userId: post.userId,
                platform: reply.platform,
                text: reply.message,
                silenced: false,
                source: "compulsory_ack",
                reason: verdictReason ?? "off_topic",
                commenterId: reply.commenterId,
                commenterName: reply.commenterName,
              });
            } catch {
              // audit must never break the reply pipeline
            }
          }
          try {
            await ctx.runMutation(internal.silenceAudit.recordVerdict, {                userId: post.userId,
              platform: reply.platform,
              text: reply.message,
              silenced: false,
              source: "relevance",
              commenterId: reply.commenterId,
              commenterName: reply.commenterName,
            });
          } catch {
            // audit must never break the reply pipeline
          }
        } catch {
          // Gate failure must never break the lane — the AI prompt layer still applies.
        }

        // Generate AI auto-reply with product knowledge for better recommendations.
        // AI COST GUARD resilience: a budget refusal (or any AI error) degrades
        // to a free fallback comment instead of stalling the reply pipeline.
        let autoReply: string;
        if (forceAck) {
          autoReply = buildCommentAcknowledgement({
            message: reply.message,
            kind: "off_topic",
            productName: fbProductName,
            whatsappLink,
          });
        } else {
        try {
          autoReply = await ctx.runAction(internal.ai._generateAutoReplyForOwner, {
            userId: post.userId,
            customerMessage: reply.message,
            platform: reply.platform,
            whatsappLink,
            screeningFee,
            // THE THREAD'S LANGUAGE (P2-1): the whole conversation decides
            // the reply language, not just this comment.
            conversationHistory: (fbThread?.messages ?? []).map((m: { role: "customer" | "ai"; message: string }) => ({
              role: m.role,
              message: m.message,
            })),
            // P0-4: the brain is told WHICH product the thread is about.
            productName: fbProductName,
            // P0-5: the field rules every other comment lane injects —
            // reply budget, phone privacy in public, and the ask-once
            // location rule (never again once it has gone out).
            conductRules:
              COMMENT_CONDUCT_RULES +
              "\n" +
              locationAskInstruction(
                fbAiSoFar + 1,
                !!(fbThread?.locationAskedAt || fbThread?.location),
              ),
            products: allProducts.map((p: any) => ({
              name: p.name,
              category: p.category,
              description: p.description,
              benefits: p.benefits,
              usage: p.usage || "",
              faqs: p.frequentlyAskedQuestions || [],
            })),
          });
        } catch {
          autoReply = `Thank you for reaching out! For personalized recommendations, chat with us on WhatsApp: ${whatsappLink}`;
        }
        }

        // The AI's silence sentinel is NEVER posted as text (it would leak to
        // Facebook) — and it is never allowed to become silence either:
        // the sentinel is replaced with the deterministic acknowledgement
        // (owner's compulsory rule: every comment is answered).
        if (autoReply.includes(FIELD_SILENCE_TOKEN)) {
          autoReply = buildCommentAcknowledgement({
            message: reply.message,
            kind: "ai_refused",
            productName: fbProductName,
            whatsappLink,
          });
          try {
            await ctx.runMutation(internal.silenceAudit.recordVerdict, {
              userId: post.userId,
              platform: reply.platform,
              text: reply.message,
              silenced: false,
              source: "compulsory_ack",
              reason: "ai_refused",
              commenterId: reply.commenterId,
              commenterName: reply.commenterName,
            });
          } catch {
            // audit must never break the reply pipeline
          }
        }

        // ESCALATION (P0-2): the customer asked something the book does not
        // answer (price off file, dose/safety unverified, or the bot itself
        // deferred). Record the person — they ride the 3-hour digest and the
        // Monday report; never an instant WhatsApp ping.
        await maybeEscalate(ctx, {
          userId: post.userId,
          customerMessage: reply.message,
          reply: autoReply,
          productName: fbProductName,
          commenterId: reply.commenterId,
          commenterName: reply.commenterName,
        });

        // Post reply to Facebook comment (paced: a 429/613 defers the row).
        const posted = await postCommentReply(reply.commentId, autoReply, account.pageAccessToken!);
        if (!posted.ok) {
          if (posted.rateLimitMs) {
            await ctx.runMutation(internal.facebookWebhookStore.deferReply, {
              replyId: reply._id,
              until: Date.now() + posted.rateLimitMs,
              reason: `Graph rate limit on comment reply — deferred ${Math.round(posted.rateLimitMs / 1000)}s`,
            });
            rateLimited = true;
            continue;
          }
          throw new Error(posted.error || "Failed to post reply");
        }
        sendsByPage.set(reply.pageId, (sendsByPage.get(reply.pageId) ?? 0) + 1);

        // ─── THREAD BOOKKEEPING (P0-5) ──────────────────────────────────────
        // The reply count is what makes the budget and the handoff real; the
        // location is what makes the WhatsApp digest say 📍 instead of
        // "location pending"; a phone posted publicly ends the ladder (the
        // distributor closes personally).
        const fbLoc = extractKenyanLocation(reply.message);
        const fbPhone = extractKenyanPhoneLoose(reply.message);
        const fbReplyNumber = fbAiSoFar + 1;
        // The exchange is APPENDED to the thread's history — the reply engine
        // and the digest both read the whole conversation, not the last turn.
        const fbHistory = [
          ...(fbThread?.messages ?? []),
          { role: "customer" as const, message: reply.message, timestamp: Date.now() },
          { role: "ai" as const, message: autoReply.slice(0, 300), timestamp: Date.now() },
        ].slice(-50);
        try {
          if (fbThread) {
            await ctx.runMutation(internal.commentThreadOps._recordAiReply, {
              threadId: fbThread._id,
              // ASK-ONCE: this reply carried the location ask (or the never-
              // ask-again instruction) — stamp it so no later reply asks.
              locationAsked: fbReplyNumber >= LOCATION_ASK_FROM_REPLY,
            });
            if (fbLoc) {
              await ctx.runMutation(internal.commentThreadOps._setThreadLocation, {
                threadId: fbThread._id,
                location: fbLoc,
              });
            }
            await ctx.runMutation(internal.igEngagement._updateThread, {
              threadId: fbThread._id,
              // A phone posted publicly flips the thread to converted — the
              // distributor closes personally and the ladder stops.
              stage: fbPhone ? "phone_shared" : fbThread.stage,
              interestScore: fbPhone
                ? Math.max(fbThread.interestScore ?? 0, 90)
                : (fbThread.interestScore ?? 0),
              lastAiReply: autoReply.slice(0, 200),
              messages: fbHistory,
              phone: fbPhone ?? fbThread.phone ?? undefined,
              status: fbPhone ? "converted" : fbThread.status,
            });
            if (fbPhone) {
              await ctx.runMutation(internal.fbFollowUps.cancelForCommenter, {
                userId: post.userId,
                commenterId: reply.commenterId,
              });
            }
            // CROSS-PRODUCT RULE: they arrived on product X's post but their
            // own words (or the intent brain) point at Y — the thread follows
            // Y so every later DM, follow-up and digest row names the RIGHT
            // product.
            if (fbProductName && fbProductName !== fbThread.productName) {
              await ctx.runMutation(internal.commentThreadOps._patchProduct, {
                threadId: fbThread._id,
                productName: fbProductName,
              });
            }
          } else {
            await ctx.runMutation(internal.igEngagement._createThread, {
              userId: post.userId,
              commenterId: reply.commenterId,
              commenterName: reply.commenterName,
              productName: fbProductName,
              stage: fbPhone ? "phone_shared" : (intentResult?.intent || "general_interest"),
              interestScore: fbPhone ? 90 : Math.max(45, intentRank * 20),
              lastAiReply: autoReply.slice(0, 200),
              messages: fbHistory,
              phone: fbPhone ?? undefined,
              location: fbLoc ?? undefined,
              status: fbPhone ? "converted" : "active",
            });
          }
        } catch {
          // Thread bookkeeping must never lose a reply that already posted.
        }

        // FLOW: hot leads (ready/interested+ intent) get a private Messenger
        // DM on top of the public comment reply — this is where the distributor closes
        // the sale 1-on-1. Failure is non-fatal (commenter may have DMs off).
        if (intentRank >= 2 && account.pageAccessToken) {
          try {
            const hotDm = await ctx.runAction(internal.facebookActions.sendPrivateReply, {
              commenterId: reply.commenterId,
              message: `${reply.commenterName}, saw your comment 🙌 I just replied above — if you'd like, I can help you personally here in DM. Quick question: is this for you or someone at home? You can also order directly on WhatsApp: ${whatsappLink}`,
              pageAccessToken: account.pageAccessToken,
            });
            if (hotDm.success) {
              sendsByPage.set(reply.pageId, (sendsByPage.get(reply.pageId) ?? 0) + 1);
            }
          } catch {
            // DM failure is non-fatal
          }
        }

        // SMART FOLLOW-UP SCHEDULING — classify into Case A/B/C and only chase
        // Case C (went quiet mid-conversation). Buyers and no-thanks leads are
        // never followed up. Failure is non-fatal.
        try {
          const fbFu = await import("./fbFollowUps");
          const leadCase = fbFu.classifyLeadCase(reply.message);
          // THE LAST MESSAGE MATTERS: a repelling comment collapses the
          // ladder to one week-later check-in.
          const internalApi = (await import("./_generated/api")).internal;
          // THREAD PAUSE (P0-2): while a human question from this person is
          // open, no ladder is armed — the distributor answers first.
          const pausedForEscalation = await pauseFollowUpsWhileEscalated(
            ctx,
            post.userId,
            reply.commenterId,
          );
          if (!pausedForEscalation) {
            await ctx.runMutation(internalApi.fbFollowUps.scheduleForCommenter, {
              userId: post.userId,
              commenterId: reply.commenterId,
              commenterName: reply.commenterName,
              pageId: reply.pageId,
              stage: leadCase.stage,
              productName: fbProductName || intentResult?.recommendedProduct || undefined,
              interestScore: Math.max(leadCase.interestScore, intentRank >= 3 ? 85 : 60),
              repelled: fbFu.isRepelled(reply.message) || undefined,
            });
          }
        } catch {
          // Scheduling failure must never block the reply pipeline
        }

        // Create/update lead record (internal fn: webhook pipeline only)
        try {
          const { internal } = await import("./_generated/api");
          await ctx.runMutation(
            internal.facebookWebhookStore.upsertLeadFromComment,
            {
              userId: post.userId,
              postId: post._id,
              name: reply.commenterName,
              platform: reply.platform,
              message: reply.message,
              aiReply: autoReply,
              intentLevel: intentResult?.intent || "none",
              detectedNeeds: intentResult?.detectedNeeds || [],
              // The digest shows the RIGHT product and a real 📍 line.
              interestedProducts: fbProductName ? [fbProductName] : undefined,
              location: fbLoc ?? undefined,
            },
          );
        } catch {
          // Lead failure shouldn't block the reply
        }

        await ctx.runMutation(
          internal.facebookWebhookStore.markReplyProcessed,
          { replyId: reply._id },
        );

        processed++;
      } catch (error) {
        console.error(`Failed to process reply ${reply._id}:`, error);
        await ctx.runMutation(
          internal.facebookWebhookStore.markReplyProcessed,
          {
            replyId: reply._id,
            error: error instanceof Error ? error.message : "Unknown error",
          },
        );
        errored++;
      }
    }

    // HEARTBEAT for the monitoring watchdog (see systemHealth.ts).
    await ctx.runMutation(internal.systemHealthData.stampHeartbeat, {
      component: "reply_processor",
      result: `sweep processed ${processed}, errored ${errored} of ${pendingReplies.length}`,
      failed: false,
    });

    return { processed, errored, total: pendingReplies.length };
  },
});

/**
 * COMMENT REPLY PREVIEW — the compulsory rule, verifiable on the LIVE
 * deployment without posting anything.
 *
 * The reply lanes are webhook-driven: they can only be exercised by a real
 * Facebook/Instagram comment, which nobody should fake into a customer's page
 * just to check the wiring. This internal action runs the SAME deterministic
 * gates the sweep runs — case-D, the relevance classifier and the shared
 * decision — and returns exactly what would be posted. It reads nothing,
 * writes nothing, sends nothing.
 *
 *   bunx convex run facebookActions:previewCommentReply '{"message":"I love you"}'
 *
 * A gate that starts skipping again shows up here as `action: "ai"` for
 * obvious noise, or as a missing `wouldPost` string.
 */
export const previewCommentReply = internalAction({
  args: {
    message: v.string(),
    productName: v.optional(v.string()),
    whatsappLink: v.optional(v.string()),
  },
  handler: async (_ctx, args) => {
    const ignorable = isIgnorableComment(args.message);
    const relevance = classifyInboundDetailed(args.message, {
      hasProductContext: true,
    });
    const plan = planCommentReply({
      ignorable,
      relevance: relevance.verdict === "relevant" ? "relevant" : "off_topic",
    });
    return {
      message: args.message,
      gate: {
        ignorable,
        ignorableReason: ignorableReason(args.message) ?? null,
        relevance: relevance.verdict,
        relevanceReason: relevance.reason ?? null,
      },
      // "ack" = the deterministic acknowledgement goes out now.
      // "ai"  = the model writes it (the preview never calls the model).
      action: plan.action,
      wouldPost:
        plan.action === "ack"
          ? buildCommentAcknowledgement({
              message: args.message,
              kind: plan.ackKind,
              productName: args.productName,
              whatsappLink: args.whatsappLink,
            })
          : "(AI-written reply — the preview does not call the model)",
    };
  },
});
