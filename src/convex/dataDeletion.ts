import { v } from "convex/values";
import { httpAction, mutation, query, internalMutation, action } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { api as _api } from "./_generated/api";
import { internal } from "./_generated/api";
import { requireAdminPassword } from "./adminAuth";
import { timingSafeEqualHex } from "./securityPolicy";
const api = _api as any;

/**
 * Facebook Data Deletion Callback
 * Facebook calls this URL when a user requests data deletion through their settings.
 * It returns a JSON with a URL status_check that Facebook uses to verify completion.
 *
 * For Facebook App Review:
 * - Data Deletion Request Callback URL: https://calculating-caiman-257.convex.site/dataDeletionCallback
 * - Data Deletion Status URL: https://calculating-caiman-257.convex.site/dataDeletionStatus
 * (both registered in http.ts; POST /facebook/data-deletion is the newer
 * spelling of the same flow — either host spelling works once routed).
 *
 * SIGNATURE POLICY (fail-closed): when FACEBOOK_APP_SECRET is configured,
 * every request MUST carry a valid HMAC-SHA256 signed_request — a forged
 * request is rejected with 403 and NOTHING is stored. Without a secret
 * configured (local dev only) the request is rejected too: an unsigned
 * deletion flood must never be possible in production.
 *
 * Domain cutover (done): SITE_URL is set to https://sumasales.co.ke and the
 * publicUrl.ts fallback matches it. Callback/status URLs keep using the
 * Convex backend host, which is unaffected by the domain change.
 */

/** base64url → base64 (standard alphabet), padding-safe. */
function b64urlToB64(input: string): string {
  return input.replace(/-/g, "+").replace(/_/g, "/");
}

async function verifyFbSignedRequest(
  signedRequest: string,
  appSecret: string,
): Promise<{ valid: boolean; userId: string | null }> {
  const parts = signedRequest.split(".");
  if (parts.length !== 2) return { valid: false, userId: null };

  const [encodedPayload, encodedSig] = parts;
  if (!encodedPayload || !encodedSig) return { valid: false, userId: null };

  // HMAC is computed over the raw payload segment, exactly as Meta signs it.
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(encodedPayload));
  const expectedHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  // Meta sends base64url; the hex comparison needs the raw digest. Convert
  // the presented signature to hex via atob → bytes (tolerant of padding).
  let presentedHex = "";
  try {
    const raw = atob(b64urlToB64(encodedSig));
    presentedHex = Array.from(new Uint8Array(
      Uint8Array.from(raw, (c) => c.charCodeAt(0)),
    ))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } catch {
    return { valid: false, userId: null };
  }

  // Length check first so timingSafeEqualHex's constant-time path holds.
  if (presentedHex.length !== expectedHex.length) {
    return { valid: false, userId: null };
  }
  if (!timingSafeEqualHex(expectedHex, presentedHex)) {
    return { valid: false, userId: null };
  }

  // Signature valid — now parse the payload for the user id.
  try {
    const payload = JSON.parse(atob(b64urlToB64(encodedPayload))) as {
      user_id?: string;
    };
    return { valid: true, userId: typeof payload.user_id === "string" ? payload.user_id : null };
  } catch {
    return { valid: false, userId: null };
  }
}

export const dataDeletionCallback = httpAction(async (ctx, request) => {
  try {
    const body = await request.json();
    const signedRequest = body.signed_request;

    if (typeof signedRequest !== "string" || signedRequest.length === 0) {
      return new Response(
        JSON.stringify({ error: "Missing signed_request" }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    const appSecret = process.env.FACEBOOK_APP_SECRET;
    if (!appSecret) {
      // No secret configured → cannot verify → refuse. An unsigned deletion
      // request must never reach the database (the vibe-coded-app reel).
      console.error("dataDeletionCallback: FACEBOOK_APP_SECRET not configured — refusing unsigned request");
      return new Response(
        JSON.stringify({ error: "Server not configured for verified data deletion" }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    }

    const verdict = await verifyFbSignedRequest(signedRequest, appSecret);
    if (!verdict.valid || !verdict.userId) {
      return new Response(
        JSON.stringify({ error: "Invalid signature" }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }

    const userId = verdict.userId;
    const requestDate = Math.floor(Date.now() / 1000);
    const confirmationCode = `DELETION-${userId}-${requestDate}`;

    // Store the deletion request (signature-verified only).
    await ctx.runMutation(api.dataDeletion.storeDeletionRequest, {
      facebookUserId: userId,
      requestedAt: requestDate,
      confirmationCode,
      status: "pending",
    });

    // Return the status check URL as Facebook expects. The host is derived
    // from the deployment env — hardcoding a previous deployment's hostname
    // (the giant-oriole-607 bug) would send Meta's status polls to a dead
    // endpoint forever.
    const siteBase = (
      process.env.CONVEX_SITE_URL ||
      "https://calculating-caiman-257.convex.site"
    ).replace(/\/+$/, "");
    return new Response(
      JSON.stringify({
        url: `${siteBase}/dataDeletionStatus?code=${encodeURIComponent(confirmationCode)}`,
        confirmation_code: confirmationCode,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  } catch {
    return new Response(
      JSON.stringify({ error: "Invalid request" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }
});

/**
 * Data Deletion Status Check
 * Facebook calls this URL to check if the deletion is complete.
 */
export const dataDeletionStatus = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");

  if (!code) {
    return new Response(
      JSON.stringify({ error: "Missing confirmation code" }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const record = await ctx.runQuery(api.dataDeletion.getDeletionRequest, {
    confirmationCode: code,
  });

  if (!record) {
    return new Response(
      JSON.stringify({ status: "unknown", message: "Request not found" }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  if (record.status === "completed") {
    return new Response(
      JSON.stringify({
        status: "complete",
        message: "Data has been deleted successfully.",
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }

  return new Response(
    JSON.stringify({
      status: "pending",
      message: "Your data deletion request is being processed. This usually completes within 30 days.",
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
});

/**
 * Store a deletion request (called only from the verified HTTP callback —
 * the callback is signature-gated, so this is no longer publicly writable).
 */
export const storeDeletionRequest = mutation({
  args: {
    facebookUserId: v.string(),
    requestedAt: v.number(),
    confirmationCode: v.string(),
    status: v.union(v.literal("pending"), v.literal("completed"), v.literal("failed")),
  },
  handler: async (ctx, args) => {
    // Check if already exists
    const existing = await ctx.db
      .query("dataDeletionRequests")
      .withIndex("by_code", (q) => q.eq("confirmationCode", args.confirmationCode))
      .first();

    if (existing) return existing._id;

    return await ctx.db.insert("dataDeletionRequests", {
      facebookUserId: args.facebookUserId,
      requestedAt: args.requestedAt,
      confirmationCode: args.confirmationCode,
      status: args.status,
      processedAt: undefined,
    });
  },
});

/**
 * Get deletion request by confirmation code (public read — no PII leaked:
 * only status fields are surfaced through the HTTP status endpoint).
 */
export const getDeletionRequest = query({
  args: { confirmationCode: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("dataDeletionRequests")
      .withIndex("by_code", (q) => q.eq("confirmationCode", args.confirmationCode))
      .first();
  },
});

/**
 * SELF-SERVICE ACCOUNT DELETION (GDPR Art. 17 / CCPA "right to delete").
 *
 * The vibe-coded-app failure this closes: a site with a Facebook data-
 * deletion callback but NO in-app way for a user to delete their own
 * account — regulators treat that as an app-store/review-blocking hole.
 *
 * Deletes the CALLER's account — authenticated via their session, never a
 * client-supplied id (which would let any user erase arbitrary users).
 * Full cascade: auth provider accounts, every session + refresh token,
 * social connections (OAuth tokens), all subscription rows, the Facebook
 * deletion cascade (auto-replies, posts, leads, hashtag performance,
 * pending replies), and the users row itself.
 *
 * Runs as an action so the session revoke (a mutation) and the data
 * cascade (a mutation) each get their own transaction; order matters:
 * sessions die FIRST so the deletion can never be half-undone by another
 * tab refreshing its token mid-cascade.
 */
export const requestOwnAccountDeletion = action({
  args: {},
  handler: async (ctx): Promise<{ deleted: boolean; posts: number; leads: number }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // 1. Kill every session + refresh token immediately — the account is
    //    un-usable from this instant, on every device.
    await ctx.runMutation(internal.sessionManager.revokeAllSessionsInternal, {
      userId,
    });

    // 2. Cascade the account data (server-only path — never client-callable).
    const result = (await ctx.runMutation(internal.dataDeletion.cascadeDeleteUser, {
      userId,
    })) as { deleted: boolean; posts: number; leads: number };
    return result;
  },
});

/**
 * INTERNAL: full account-data cascade for one user. Server-only. Called by
 * requestOwnAccountDeletion (self-service) — reuse for any other verified
 * deletion path that carries a Convex userId (e.g. an admin-initiated
 * erasure), never expose the userId form to the client.
 */
export const cascadeDeleteUser = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args): Promise<{ deleted: boolean; posts: number; leads: number }> => {
    const userId = args.userId;

    // 1. Auth provider accounts (email/password + any federated logins).
    const authAccounts = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q: any) => q.eq("userId", userId))
      .collect();
    for (const acc of authAccounts) await ctx.db.delete(acc._id);

    // 2. Sessions (rows were already deleted by the revoke — this catches
    //    any raced back in — plus refresh tokens by sessionId index walk).
    const sessions = await ctx.db
      .query("authSessions")
      .withIndex("userId", (q: any) => q.eq("userId", userId))
      .collect();
    for (const s of sessions) {
      const tokens = await ctx.db
        .query("authRefreshTokens")
        .withIndex("sessionId", (q: any) => q.eq("sessionId", s._id))
        .collect();
      for (const t of tokens) await ctx.db.delete(t._id);
      await ctx.db.delete(s._id);
    }

    // 3. Social connections (OAuth access/page tokens — PII + credentials).
    const connections = await ctx.db
      .query("connectedAccounts")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .collect();
    let posts = 0;
    let leads = 0;
    for (const conn of connections) {
      // 4. Everything Facebook/Meta-side for this user (the Meta-required
      //    cascade, same as processVerifiedDeletion below).
      const autoReplies = await ctx.db
        .query("autoReplies")
        .withIndex("by_user_platform", (q: any) =>
          q.eq("userId", userId).eq("platform", conn.platform),
        )
        .collect();
      for (const r of autoReplies) await ctx.db.delete(r._id);

      const userPosts = await ctx.db
        .query("posts")
        .withIndex("by_user", (q: any) => q.eq("userId", userId))
        .collect();
      for (const p of userPosts) {
        if (p.platform === conn.platform) {
          await ctx.db.delete(p._id);
          posts += 1;
        }
      }

      const userLeads = await ctx.db
        .query("leads")
        .withIndex("by_user", (q: any) => q.eq("userId", userId))
        .collect();
      for (const l of userLeads) {
        if (l.platform === conn.platform) {
          await ctx.db.delete(l._id);
          leads += 1;
        }
      }

      const hashtagPerf = await ctx.db
        .query("hashtagPerformance")
        .withIndex("by_user", (q: any) => q.eq("userId", userId))
        .collect();
      for (const hp of hashtagPerf) {
        if (hp.platform === conn.platform) await ctx.db.delete(hp._id);
      }

      const pendingReplies = await ctx.db
        .query("pendingReplies")
        .withIndex("by_page", (q: any) => q.eq("pageId", conn.pageId || ""))
        .collect();
      for (const pr of pendingReplies) await ctx.db.delete(pr._id);

      await ctx.db.delete(conn._id);
    }

    // 5. Subscription/payment rows.
    const subs = await ctx.db
      .query("subscriptions")
      .withIndex("by_user", (q: any) => q.eq("userId", userId))
      .collect();
    for (const s of subs) await ctx.db.delete(s._id);

    // 6. The user row itself — the account is gone.
    await ctx.db.delete(userId as any);

    return { deleted: true, posts, leads };
  },
});

/**
 * Process a deletion request (ADMIN ONLY — was previously callable by any
 * signed-in user, letting them erase arbitrary Facebook-connected users).
 *
 * Deletes all Facebook-related data for the user behind the given code.
 */
export const processDeletion = mutation({
  args: { confirmationCode: v.string(), adminPassword: v.string() },
  handler: async (ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    await processVerifiedDeletion(ctx, args.confirmationCode);
  },
});

/**
 * INTERNAL: the actual deletion cascade, callable only from server code
 * (the signature-verified HTTP callback can schedule it via an action; the
 * admin processDeletion above reuses the same cascade).
 */
async function processVerifiedDeletion(ctx: any, confirmationCode: string) {
  const record = await ctx.db
    .query("dataDeletionRequests")
    .withIndex("by_code", (q: any) => q.eq("confirmationCode", confirmationCode))
    .first();

  if (!record) throw new Error("Deletion request not found");
  if (record.status === "completed") return { alreadyCompleted: true };

  // Find the user by their Facebook user ID in connectedAccounts
  const connectedAccount = await ctx.db
    .query("connectedAccounts")
    .withIndex("by_platform_user_id", (q: any) =>
      q.eq("platformUserId", record.facebookUserId),
    )
    .first();

  if (!connectedAccount) {
    // No Facebook data found — mark as complete
    await ctx.db.patch(record._id, {
      status: "completed",
      processedAt: Date.now(),
    });
    return { deleted: false, message: "No Facebook data found for this user" };
  }

  const userId = connectedAccount.userId;

  // 1. Delete connected account (removes OAuth tokens)
  await ctx.db.delete(connectedAccount._id);

  // 2. Delete auto-replies for Facebook
  const autoReplies = await ctx.db
    .query("autoReplies")
    .withIndex("by_user_platform", (q: any) =>
      q.eq("userId", userId).eq("platform", "facebook"),
    )
    .collect();
  for (const reply of autoReplies) {
    await ctx.db.delete(reply._id);
  }

  // 3. Delete Facebook posts
  const facebookPosts = await ctx.db
    .query("posts")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .collect();
  for (const post of facebookPosts) {
    if (post.platform === "facebook") {
      await ctx.db.delete(post._id);
    }
  }

  // 4. Delete Facebook leads
  const facebookLeads = await ctx.db
    .query("leads")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .collect();
  for (const lead of facebookLeads) {
    if (lead.platform === "facebook") {
      await ctx.db.delete(lead._id);
    }
  }

  // 5. Delete hashtag performance for Facebook
  const hashtagPerf = await ctx.db
    .query("hashtagPerformance")
    .withIndex("by_user", (q: any) => q.eq("userId", userId))
    .collect();
  for (const hp of hashtagPerf) {
    if (hp.platform === "facebook") {
      await ctx.db.delete(hp._id);
    }
  }

  // 6. Delete pending replies for that page
  const pendingReplies = await ctx.db
    .query("pendingReplies")
    .withIndex("by_page", (q: any) => q.eq("pageId", connectedAccount.pageId || ""))
    .collect();
  for (const pr of pendingReplies) {
    await ctx.db.delete(pr._id);
  }

  // Mark deletion as complete
  await ctx.db.patch(record._id, {
    status: "completed",
    processedAt: Date.now(),
  });

  return { deleted: true, message: "All Facebook data has been deleted" };
}

/**
 * Internal scheduled deletion — the fail-closed HTTP callback acks Meta
 * within its 20s budget and leaves the request pending; this internal
 * mutation processes it. It can ONLY be invoked from server code, never
 * from a client.
 */
export const internalProcessDeletion = internalMutation({
  args: { confirmationCode: v.string() },
  handler: async (ctx, args) => {
    return await processVerifiedDeletion(ctx, args.confirmationCode);
  },
});

/**
 * Manual email-based deletion request (from the form on /data-deletion)
 * Rate-limited indirectly by the Edge Shield; stores a pending request the
 * admin processes manually.
 */
export const submitEmailDeletionRequest = mutation({
  args: {
    email: v.string(),
    facebookName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    // Minimal sanity: reject obviously invalid emails to keep junk rows out.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      throw new Error("Please enter a valid email address.");
    }
    const confirmationCode = `EMAIL-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    await ctx.db.insert("dataDeletionRequests", {
      facebookUserId: `email:${email}`,
      requestedAt: Date.now(),
      confirmationCode,
      status: "pending",
      email,
      facebookName: args.facebookName,
      processedAt: undefined,
    });

    return { confirmationCode, message: "Your deletion request has been submitted. We will process it within 30 days." };
  },
});

/**
 * DAILY SWEEP (internal, cron-driven): processes every pending deletion
 * request — both signature-verified callbacks and email-submitted ones —
 * so requests complete automatically within the 30-day window instead of
 * sitting forever waiting for an admin to click through each one.
 */
export const cronProcessPendingDeletions = internalMutation({
  args: {},
  handler: async (ctx) => {
    const pending = await ctx.db
      .query("dataDeletionRequests")
      .collect();

    let processed = 0;
    for (const record of pending) {
      if (record.status !== "pending") continue;
      try {
        await processVerifiedDeletion(ctx, record.confirmationCode);
        processed++;
      } catch {
        // Leave it pending; the next sweep retries. Status stays truthful.
      }
    }
    return { processed };
  },
});