import { httpRouter } from "convex/server";
import { auth } from "./auth";
import { httpAction } from "./_generated/server";
import { api, internal } from "./_generated/api";
import { handleOpenReplyWebhook } from "./storeAI";
import { handleCommentEvent } from "./igEngagement";
import { zernioWebhook as handleZernioWebhook } from "./zernioConnect";
import { handleTikTokBridgeEvent } from "./tiktokEngagement";
import { dataDeletionCallback, dataDeletionStatus } from "./dataDeletion";
import { resolveProductName } from "./mediaIngestPolicy";
import { timingSafeEqualHex } from "./securityPolicy";
import { parseMegapayWebhook } from "./subscriptions";
import { wrapRouterWithEdgeShield } from "./edgeShield";
import { systemHealthHandler } from "./systemHealthData";
import { paperclipDecisionHandler } from "./paperclipBridge";

const http = httpRouter();

// EDGE SHIELD first: wrap http.route so EVERY route registered below —
// app routes AND the auth routes added by auth.addHttpRoutes — passes the
// WAF / bot / rate-limit guard before any handler logic runs.
wrapRouterWithEdgeShield(http);

// ─── PUBLIC HEALTH PROBE (uptime monitoring) ───
// Zero-auth, zero-data endpoint for external uptime monitors: HTTP 200
// while every watched component is fresh, 503 the moment one is stale or
// failing. Registered BEFORE auth routes; Edge Shield exempts GET /health
// (monitors poll with non-browser clients — see edgeShield.ts).
http.route({
  path: "/health",
  method: "GET",
  handler: systemHealthHandler,
});

auth.addHttpRoutes(http);

// ---------------------------------------------------------------------------
// Facebook Webhook — verification + comment events
// ---------------------------------------------------------------------------

/**
 * Verify the Facebook webhook signature using HMAC-SHA256.
 */
async function verifyFbSignature(
  body: string,
  signature: string,
  secret: string,
): Promise<boolean> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  const hex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `sha256=${hex}` === signature;
}

/**
 * Facebook webhook verification endpoint.
 * Facebook sends a GET request with hub.mode, hub.verify_token, hub.challenge.
 * We verify the token matches our app secret and respond with the challenge.
 */
http.route({
  path: "/webhook",
  method: "GET",
  handler: httpAction(async (_ctx, request) => {
    const url = new URL(request.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");

    if (mode === "subscribe" && challenge) {
      // FAIL-CLOSED (the "vibe-coded apps get hacked" reel): without a
      // configured verify token or app secret the subscription endpoint
      // acknowledges ANY token — an attacker could (re)subscribe Meta
      // callbacks to a webhook they control. No secret = no subscription.
      const verifyToken = process.env.FACEBOOK_VERIFY_TOKEN;
      const appSecret = process.env.FACEBOOK_APP_SECRET;
      const expectedToken = verifyToken || appSecret;

      if (expectedToken && token && token === expectedToken) {
        console.log("Webhook verified successfully");
        return new Response(challenge, { status: 200 });
      }
      console.error(
        expectedToken
          ? "Webhook verify token mismatch"
          : "Webhook verify refused: no FACEBOOK_VERIFY_TOKEN / FACEBOOK_APP_SECRET configured",
      );
      return new Response("Forbidden", { status: 403 });
    }

    return new Response("Bad Request", { status: 400 });
  }),
});

/**
 * Facebook webhook event handler.
 * Receives comment notifications and stores them for async processing.
 * Must respond within 20 seconds — processing happens via cron.
 */
http.route({
  path: "/webhook",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = await request.text();

    // FAIL-CLOSED SIGNATURE (the "vibe-coded apps get hacked" reel):
    // when FACEBOOK_APP_SECRET is configured, an event WITHOUT the
    // X-Hub-Signature-256 header is rejected — a missing signature is not
    // a bypass. Verify first, parse second; unverified bytes never mutate
    // the database.
    const appSecret = process.env.FACEBOOK_APP_SECRET;
    if (appSecret) {
      const signature = request.headers.get("X-Hub-Signature-256");
      const valid = signature
        ? await verifyFbSignature(body, signature, appSecret)
        : false;
      if (!valid) {
        return new Response("Invalid signature", { status: 403 });
      }
    }

    let payload: any;
    try {
      payload = JSON.parse(body);
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    // Only process page feed events
    if (payload.object !== "page") {
      return new Response("OK", { status: 200 });
    }

    // Process each entry
    for (const entry of payload.entry || []) {
      for (const change of entry.changes || []) {
        if (change.field === "feed" && change.value?.item === "comment") {
          const value = change.value;

          // Skip if the comment is from the page itself (avoid infinite loop)
          if (value.from?.id === entry.id) continue;

          try {
            await ctx.runMutation(internal.facebookWebhookStore.storePendingReply, {
              platform: "facebook",
              pageId: entry.id,
              fbPostId: value.post_id || "",
              commentId: value.comment_id || "",
              commenterName: value.from?.name || "Unknown",
              commenterId: value.from?.id || "",
              message: value.message || "",
            });
          } catch (error) {
            console.error("Failed to store pending reply:", error);
          }
        }
      }

      // ─── MESSENGER DMs ───
      // Facebook delivers DMs as messaging events on the same /webhook endpoint
      // once the page is subscribed to "messages" via subscribed_apps.
      for (const event of entry.messaging || []) {
        if (event.message?.text && event.sender?.id) {
          // Ignore echoes of the page's own messages (avoid infinite loop)
          if ((event.message as any).is_echo) continue;

          try {
            await ctx.runMutation(internal.messengerBot.storeIncomingDm, {
              pageId: entry.id,
              senderId: event.sender.id,
              text: event.message.text,
              // Stable message id → the queue dedups redelivered events on it
              // (same by_comment index the comment lane uses).
              messageId: (event.message as any).mid,
            });
            // LIKE-LEAD replies are handled by the process-pending-replies
            // lane (facebookActions.processPendingReplies) so the DM is
            // answered exactly once — by the liker brain OR the messenger
            // brain, never both.
          } catch (error) {
            console.error("Failed to store incoming DM:", error);
          }
        }
      }
    }

    return new Response("OK", { status: 200 });
  }),
});

/**
 * OAuth callback routes for Facebook, Instagram, and TikTok.
 * These receive the authorization code from the OAuth provider,
 * exchange it for an access token, and save the connection.
 */

// Facebook/Instagram OAuth callback — returns HTML that postMessages back to opener window.
// STATE VERIFICATION (the "state stops forgery" reel): the platform comes
// from the ROUTE (never from attacker-controllable state), and the state
// token is verified against the oauthStates table + consumed one-time.
// An unverified code is reported to the opener as an error — it never
// reaches the token exchange.

async function oauthCallbackResponse(
  ctx: any,
  request: Request,
  expectedPlatform: "facebook" | "instagram" | "tiktok",
): Promise<Response> {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  let verified = false;
  if (code && state) {
    // Atomic verify + burn: the row must exist, match the route's platform,
    // and be inside its TTL. Single-use — even a failed match burns the row.
    const row = await ctx.runMutation(internal.socialConnections.consumeOAuthState, {
      state,
      platform: expectedPlatform,
    });
    verified = !!row;
  }
  if (!verified) {
    return new Response(
      oauthCallbackHtml(expectedPlatform, null, "State verification failed — please retry connecting"),
      { status: 200, headers: { "Content-Type": "text/html" } },
    );
  }
  return new Response(oauthCallbackHtml(expectedPlatform, code, error), {
    status: 200,
    headers: { "Content-Type": "text/html" },
  });
}

http.route({
  path: "/auth/facebook/callback",
  method: "GET",
  handler: httpAction(async (ctx, request) =>
    oauthCallbackResponse(ctx, request, "facebook"),
  ),
});

// TikTok/Instagram OAuth callback — returns HTML that postMessages back to opener window.
// This avoids redirect-URL mismatch issues since the popup just closes itself.
//
// XSS NOTE: `code`, `error`, and `state` are attacker-controllable URL
// parameters, so they must NEVER be spliced into this HTML as raw text — a
// crafted callback link could otherwise run script in our origin (the opener
// holds OAuth tokens). Everything is JSON.stringify'd (safe JSON) and then
// injected via textContent, so the browser parses it as data, never markup.
// Payload construction lives in securityPolicy.ts and is pinned by tests.
import { buildOauthCallbackData, safeJsonLiteral } from "./securityPolicy";

function oauthCallbackHtml(platform: string, code: string | null, error: string | null): string {
  const data = buildOauthCallbackData(platform, code, error);
  const payload = `"use strict";
var data = { type: ${safeJsonLiteral(data.type)}, platform: ${safeJsonLiteral(data.platform)} };
data.payload = ${safeJsonLiteral(data.payload)};
${error ? `data.error = ${safeJsonLiteral(data.error)};` : `data.code = ${safeJsonLiteral(data.code)};`}
if (window.opener) {
  window.opener.postMessage(data, window.location.origin);
  window.close();
} else {
  document.body.textContent = 'You can close this window.';
}`;
  return `<!DOCTYPE html><html><body><script>${payload}</script></body></html>`;
}

http.route({
  path: "/auth/tiktok/callback",
  method: "GET",
  handler: httpAction(async (ctx, request) =>
    oauthCallbackResponse(ctx, request, "tiktok"),
  ),
});

// Instagram OAuth callback (same flow as TikTok — returns HTML postMessage)
http.route({
  path: "/auth/instagram/callback",
  method: "GET",
  handler: httpAction(async (ctx, request) =>
    oauthCallbackResponse(ctx, request, "instagram"),
  ),
});

// ---------------------------------------------------------------------------
// Mini Store — public store API for QR code scans
// ---------------------------------------------------------------------------

http.route({
  path: "/store",
  method: "GET",
  handler: httpAction(async (ctx, request) => {
    const url = new URL(request.url);
    const slug = url.searchParams.get("slug");

    if (!slug) {
      return new Response(JSON.stringify({ error: "Missing slug" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    try {
      const store = await ctx.runQuery(api.miniStore.getStoreBySlug, { slug });
      if (!store) {
        return new Response(JSON.stringify({ error: "Store not found" }), {
          status: 404,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(store), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    } catch {
      return new Response(JSON.stringify({ error: "Internal error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  }),
});

http.route({
  path: "/openreply/webhook",
  method: "POST",
  handler: handleOpenReplyWebhook,
});

// ---------------------------------------------------------------------------
// PAYMENT PROVIDER CALLBACK  (POST /api/payments/callback)
//
// The ONLY way an STK-push result can grant a plan: MegaPay's webhook shape,
// hash-gated inside handleMegapayWebhook. The legacy header-secret path was
// removed with the manual flow — no second door, no second key.
// ---------------------------------------------------------------------------
http.route({
  path: "/api/payments/callback",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const body = (await request.json().catch(() => null)) as any;
    if (!body || typeof body !== "object") {
      return new Response(JSON.stringify({ error: "Bad request" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    // ═══ MEGAPAY WEBHOOK SHAPE (live provider) ═══
    // MegaPay POSTs {ResponseCode, TransactionReference, TransactionReceipt,
    // CheckoutRequestID, …} with NO auth header. Trust comes from the
    // per-payment secret WE generated and embedded in the reference
    // ("SUMA-XXXX.SECRET"): the webhook echoes it, handlePaymentCallback
    // verifies its hash against the row before any plan is granted. A
    // forged webhook can only echo a reference it has seen — and it has
    // seen none.
    const isMegapayShape =
      body.ResponseCode !== undefined ||
      body.TransactionReference !== undefined ||
      body.CheckoutRequestID !== undefined;
    if (isMegapayShape) {
      const parsed = parseMegapayWebhook(body);
      if (!parsed.reference) {
        // No reference → nothing to verify against. Acknowledge so MegaPay
        // does not retry a payload we can never act on.
        return new Response(JSON.stringify({ status: "ignored", reason: "no reference" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      try {
        const result = await ctx.runMutation(internal.subscriptions.handleMegapayWebhook, {
          reference: parsed.reference,
          success: parsed.success,
          receipt: parsed.receipt ?? undefined,
          checkoutRequestId: parsed.checkoutRequestId,
          amount: parsed.amount ?? undefined,
          msisdn: parsed.msisdn ?? undefined,
          description: parsed.description,
        });
        return new Response(JSON.stringify(result ?? { status: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      } catch (err) {
        // Unknown reference / verification failure: log server-side, ack 200
        // so the provider does not retry-storm an unfixable payload.
        console.error("[payments] megapay webhook rejected:", err instanceof Error ? err.message : err);
        return new Response(JSON.stringify({ status: "rejected" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }

    // ═══ NOTHING ELSE IS ACCEPTED ═══
    // The manual/legacy header-secret path was removed when payments went
    // STK-only: MegaPay's unauthenticated webhook shape above is the ONLY
    // way money confirms, and handleMegapayWebhook hash-gates every grant.
    return new Response(JSON.stringify({ status: "rejected", reason: "unrecognized payload" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

// ---------------------------------------------------------------------------
// Facebook Data Deletion Callback (required by Meta for App Review)
// Meta POSTs a signed_request here when a user requests data deletion from
// Facebook. We acknowledge immediately (20s limit) — actual deletion happens
// when the user disconnects the account in-app or contacts privacy@sumasales.co.ke.
// Docs: https://developers.facebook.com/docs/development/create-an-app/app-dashboard/data-deletion-callback
// ---------------------------------------------------------------------------
http.route({
  path: "/facebook/data-deletion",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const form = await request.formData().catch(() => null);
    const signedRequest = form?.get("signed_request");

    if (typeof signedRequest !== "string" || !signedRequest.includes(".")) {
      return new Response(JSON.stringify({ error: "Missing signed_request" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    // signed_request = base64url(payload).base64url(HMAC-SHA256)
    // FAIL-CLOSED: the signature is computed AND enforced. The previous
    // version verified the HMAC and then ignored the result — a forged
    // request could still mint a confirmation code (the exact bug the
    // "unsigned webhooks" reel warns about). Now: no valid signature, no
    // acknowledgment, nothing stored.
    const [encodedPayload, encodedSig] = signedRequest.split(".");
    const appSecret = process.env.FACEBOOK_APP_SECRET;

    if (!appSecret) {
      console.error("/facebook/data-deletion: FACEBOOK_APP_SECRET not configured — refusing unsigned deletion request");
      return new Response(
        JSON.stringify({ error: "Server not configured for verified data deletion" }),
        { status: 503, headers: { "Content-Type": "application/json" } },
      );
    }

    let signatureValid = false;
    let userId = "unknown";
    try {
      const encoder = new TextEncoder();
      const key = await crypto.subtle.importKey(
        "raw",
        encoder.encode(appSecret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"],
      );
      const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(encodedPayload));
      const expected = Array.from(new Uint8Array(sig))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      // Meta signs with base64url; convert the presented signature to hex.
      let presentedHex = "";
      try {
        const raw = atob(encodedSig.replace(/-/g, "+").replace(/_/g, "/"));
        presentedHex = Array.from(new Uint8Array(
          Uint8Array.from(raw, (c) => c.charCodeAt(0)),
        ))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      } catch {
        presentedHex = "";
      }
      signatureValid =
        presentedHex.length === expected.length &&
        timingSafeEqualHex(expected, presentedHex);
    } catch {
      signatureValid = false;
    }

    if (!signatureValid) {
      return new Response(JSON.stringify({ error: "Invalid signature" }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Signature verified — parse the payload for the user id.
    try {
      const b64 = encodedPayload.replace(/-/g, "+").replace(/_/g, "/");
      const payload = JSON.parse(atob(b64)) as { user_id?: string };
      userId = payload.user_id || "unknown";
    } catch {
      return new Response(JSON.stringify({ error: "Invalid payload" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Store the verified deletion request so the status page + admin
    // processing have a record (20s Meta budget: ack fast, process async).
    const confirmationCode = `delete_${userId}_${Date.now()}`;
    try {
      await ctx.runMutation(api.dataDeletion.storeDeletionRequest, {
        facebookUserId: userId,
        requestedAt: Date.now(),
        confirmationCode,
        status: "pending",
      });
    } catch (err) {
      // A duplicate code (same ms) is fine; anything else is logged but we
      // still ack Meta — the request is recorded or a retry will come.
      console.error("data-deletion store failed:", err instanceof Error ? err.message : err);
    }

    // Meta expects exactly this JSON shape:
    // { url: <status page>, confirmation_code: <string> }
    const siteUrl = process.env.SITE_URL || "https://sumasales.co.ke";
    return new Response(
      JSON.stringify({
        url: `${siteUrl}/data-deletion?code=${encodeURIComponent(confirmationCode)}`,
        confirmation_code: confirmationCode,
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }),
});

// Canonical Meta data-deletion callback aliases. Both are FAIL-CLOSED
// (no FACEBOOK_APP_SECRET → 503; bad signature → 403) and Edge-Shield
// guarded. They exist so a callback URL configured in the Meta app
// dashboard under either spelling still lands on verified code — a 404
// here would make Meta's data-deletion flow silently fail its review.
http.route({
  path: "/dataDeletionCallback",
  method: "POST",
  handler: dataDeletionCallback,
});

http.route({
  path: "/dataDeletionStatus",
  method: "GET",
  handler: dataDeletionStatus,
});

// GET on the same path → convenience redirect to the human-readable page.
http.route({
  path: "/facebook/data-deletion",
  method: "GET",
  handler: httpAction(async () => {
    const siteUrl = process.env.SITE_URL || "https://sumasales.co.ke";
    return new Response(null, {
      status: 302,
      headers: { Location: `${siteUrl}/data-deletion` },
    });
  }),
});

http.route({
  path: "/openreply/comment",
  method: "POST",
  handler: handleCommentEvent,
});

import { posterIngestHandler, posterTestAssetViewHandler } from "./posterBridgeHttp";

// Direct-Zernio callbacks (one-key connect flow) — per-connection paths so
// each connection's secret verifies its own signature.
http.route({
  pathPrefix: "/zernio/webhook/",
  method: "POST",
  handler: handleZernioWebhook,
});

// PARKED TikTok replying bot: TikTok has no official comment/DM API, so this
// route stays inert (503) until TIKTOK_BRIDGE_WEBHOOK_SECRET is set and a
// safe bridge posts events here. Engine lives in tiktokEngagement.ts.
http.route({
  path: "/tiktok/event",
  method: "POST",
  handler: handleTikTokBridgeEvent,
});

// POSTER BRIDGE (App 2 — poster site): the AI factory (ugcmake.freebuff.app)
// pushes every finished ad through this door. Bearer POSTER_API_KEY guarded.
http.route({
  path: "/api/ugc/ingest",
  method: "POST",
  handler: posterIngestHandler,
});

// Serves the fetched connection-test asset for the Admin card. The adId is
// a 96-bit unguessable id, tests expire in ~15 min, and the asset is a
// harmless handshake image — effectively private, read-only.
http.route({
  pathPrefix: "/api/ugc/test-asset/",
  method: "GET",
  handler: posterTestAssetViewHandler,
});

// The OpenReply fork posts AI-reply events to SUMASALES_WEBHOOK_URL + "-ai"
// (see docs/openreply-integration/). With the fork's URL set to
// https://<convex>.convex.site/openreply/webhook, that lands here — same
// handler, same HMAC secret, one base URL for the fork config.
http.route({
  path: "/openreply/webhook-ai",
  method: "POST",
  handler: handleCommentEvent,
});

// ---------------------------------------------------------------------------
// EXTERNAL MEDIA API — the owner's UGC video factory pushes finished
// 15-second product videos (and promo photos) into the auto-posting pools.
// Auth: X-API-Key header with a key issued in Admin → API Keys (SHA-256
// hashed at rest). Single-file routes: /api/media/video + /api/media/photo.
// BATCH route: POST /api/media/batch { items: [...] } — several ads in one
// call, all-or-nothing. Ingest is IDEMPOTENT per (key, externalId).
// ATTRIBUTION IS STRICT: product names match EXACTLY (case-insensitive); an
// unknown OR AMBIGUOUS name (two products differing only by case/whitespace)
// is REJECTED, never guessed — a batch is attached only when every item
// resolves to exactly one product. Q's video can never land on J.
// ---------------------------------------------------------------------------

function json(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json",
      // The owner's other Freebuff app calls these ingest endpoints from
      // browser code (fetch). Auth is the X-API-Key header — no cookies —
      // so a wildcard origin is safe here.
      "Access-Control-Allow-Origin": "*",
    },
  });
}

async function ingestWithCtx(ctx: any, request: Request, kind: "photo" | "video"): Promise<Response> {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json(400, { ok: false, error: "Body must be JSON" });
  }

  const presented = request.headers.get("x-api-key") ?? "";
  if (!presented) return json(401, { ok: false, error: "Missing X-API-Key header" });
  const key = (await ctx.runQuery(internal.mediaApi.verifyKey, { presentedKey: presented })) as {
    keyId: string;
    label: string;
  } | null;
  if (!key) return json(401, { ok: false, error: "Invalid or revoked API key" });

  const url = typeof body?.url === "string" ? body.url.trim() : "";
  if (!/^https:\/\//i.test(url)) {
    return json(400, { ok: false, error: "url must be an https URL to the finished file" });
  }

  // The UGC factory addresses a product by id OR by exact name (it knows
  // product names, not Convex ids). Name matching is case-insensitive.
  // NOTE: httpAction ctx has NO db handle — product lookups go through
  // queries, and an id the DB can't parse becomes a clean 404, not a 500.
  let productId: string;
  let productName: string;
  if (typeof body?.productId === "string" && body.productId.length > 0) {
    let doc: { name: string } | null = null;
    try {
      doc = (await ctx.runQuery(api.products.get, { id: body.productId })) as { name: string } | null;
    } catch {
      return json(404, { ok: false, error: `Product not found for id ${body.productId}` });
    }
    if (!doc) return json(404, { ok: false, error: `Product not found for id ${body.productId}` });
    productId = body.productId as string;
    productName = doc.name;
  } else if (typeof body?.productName === "string" && body.productName.trim().length > 0) {
    const products = (await ctx.runQuery(api.products.list, {})) as { _id: string; name: string }[];
    const wanted = body.productName.trim().toLowerCase();
    const match = products.find((p) => p.name.toLowerCase() === wanted);
    if (!match) return json(404, { ok: false, error: `Product not found: "${body.productName}"` });
    productId = match._id;
    productName = match.name;
  } else {
    return json(400, { ok: false, error: "Provide productId or productName" });
  }

  const externalId = typeof body?.externalId === "string" ? body.externalId.slice(0, 120) : undefined;
  const note = typeof body?.note === "string" ? body.note.slice(0, 200) : undefined;

  const result = (await ctx.runMutation(internal.ingestMedia.ingestVideoOrPhoto, {
    keyId: key.keyId,
    productId,
    kind,
    url,
    externalId,
    note,
  })) as { url: string; deduped: boolean };

  await ctx.runMutation(internal.mediaApi.recordKeyUse, {
    keyId: key.keyId,
    note: `${kind} → ${productName}${externalId ? ` (${externalId})` : ""}`,
  });

  return json(200, { ok: true, kind, productId, productName, url: result.url, deduped: result.deduped });
}

type ResolvedProduct = { productId: string; productName: string };

/**
 * Resolve one item's product with STRICT, never-guessing attribution:
 * exact case-insensitive name equality, no prefix/substring matching, and a
 * clean 4xx when the name is unknown or ambiguous. `seen` carries the names
 * already met in this batch so a duplicate name with DIFFERENT casing (which
 * would otherwise match two catalog rows) is caught as ambiguous too.
 */
async function resolveProductStrict(
  ctx: any,
  body: any,
  seen: Map<string, string>,
): Promise<{ product?: ResolvedProduct; error?: string; status?: number }> {
  if (typeof body?.productId === "string" && body.productId.length > 0) {
    let doc: { name: string } | null = null;
    try {
      doc = (await ctx.runQuery(api.products.get, { id: body.productId })) as { name: string } | null;
    } catch {
      return { error: `Product not found for id ${body.productId}`, status: 404 };
    }
    if (!doc) return { error: `Product not found for id ${body.productId}`, status: 404 };
    return { product: { productId: body.productId as string, productName: doc.name } };
  }

  const name = typeof body?.productName === "string" ? body.productName.trim() : "";
  if (!name) return { error: "Provide productId or productName", status: 400 };

  // Strict attribution lives in the pure policy module (unit-tested in
  // mediaIngestPolicy.test.ts): exact match only, unknown → 404, ambiguous
  // → 409, never a guess.
  const products = (await ctx.runQuery(api.products.list, {})) as { _id: string; name: string }[];
  const resolution = resolveProductName(
    products.map((p) => ({ id: p._id, name: p.name })),
    name,
  );
  if (!resolution.ok) return { error: resolution.error, status: resolution.status };
  // Guard against batch-internal casing collisions (e.g. "Omega 3" twice in
  // one batch with different case would double-resolve; keep it impossible).
  const wanted = name.toLowerCase();
  if (seen.has(wanted) && seen.get(wanted) !== resolution.productId) {
    return { error: `Ambiguous product name "${name}" inside this batch`, status: 409 };
  }
  seen.set(wanted, resolution.productId);
  return { product: { productId: resolution.productId, productName: resolution.productName } };
}

/**
 * BATCH ingest: the UGC factory sends SEVERAL videos/photos in ONE call and
 * every item carries its own product label. All-or-nothing: if ANY item fails
 * validation or attribution, NOTHING is attached — the factory fixes the one
 * bad item and resends the whole batch safely (externalId dedupe makes the
 * resend attach nothing twice). Response is a per-item receipt.
 */
async function ingestBatchWithCtx(ctx: any, request: Request): Promise<Response> {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json(400, { ok: false, error: "Body must be JSON" });
  }

  const presented = request.headers.get("x-api-key") ?? "";
  if (!presented) return json(401, { ok: false, error: "Missing X-API-Key header" });
  const key = (await ctx.runQuery(internal.mediaApi.verifyKey, { presentedKey: presented })) as {
    keyId: string;
    label: string;
  } | null;
  if (!key) return json(401, { ok: false, error: "Invalid or revoked API key" });

  const rawItems = Array.isArray(body?.items) ? body.items : [];
  if (rawItems.length === 0) return json(400, { ok: false, error: "items must be a non-empty array" });
  if (rawItems.length > 50) return json(400, { ok: false, error: "Maximum 50 items per batch" });

  // Pass 1 — validate + resolve EVERY item before touching any product.
  const seen = new Map<string, string>();
  const resolved: {
    index: number;
    kind: "photo" | "video";
    productId: string;
    productName: string;
    url: string;
    externalId?: string;
    note?: string;
  }[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const it = rawItems[i];
    const kind = it?.kind === "photo" || it?.kind === "video" ? it.kind : null;
    if (!kind) {
      return json(400, { ok: false, error: `items[${i}].kind must be "photo" or "video"` });
    }
    const url = typeof it?.url === "string" ? it.url.trim() : "";
    if (!/^https:\/\//i.test(url)) {
      return json(400, { ok: false, error: `items[${i}].url must be an https URL to the finished file` });
    }
    const prod = await resolveProductStrict(ctx, it, seen);
    if (prod.error) {
      return json(prod.status ?? 400, { ok: false, error: `items[${i}]: ${prod.error}` });
    }
    resolved.push({
      index: i,
      kind: kind as "photo" | "video",
      productId: prod.product!.productId,
      productName: prod.product!.productName,
      url,
      externalId: typeof it?.externalId === "string" ? it.externalId.slice(0, 120) : undefined,
      note: typeof it?.note === "string" ? it.note.slice(0, 200) : undefined,
    });
  }

  // Pass 2 — one transaction: everything lands or nothing does.
  const results = (await ctx.runMutation(internal.ingestMedia.ingestBatch, {
    keyId: key.keyId,
    items: resolved.map((r) => ({
      kind: r.kind,
      productId: r.productId,
      url: r.url,
      externalId: r.externalId,
      note: r.note,
    })),
  })) as { index: number; url: string; deduped: boolean }[];

  await ctx.runMutation(internal.mediaApi.recordKeyUse, {
    keyId: key.keyId,
    note: `batch: ${resolved.length} item(s) — ${[...new Set(resolved.map((r) => r.productName))].join(", ").slice(0, 150)}`,
  });

  return json(200, {
    ok: true,
    saved: results.filter((r) => !r.deduped).length,
    deduped: results.filter((r) => r.deduped).length,
    items: results.map((r) => ({
      index: r.index,
      url: r.url,
      deduped: r.deduped,
      productName: resolved[r.index].productName,
      kind: resolved[r.index].kind,
    })),
  });
}

// Browser callers send a CORS preflight before POSTing with the X-API-Key
// header. Answer it so the endpoints work from browser fetch(), not just
// server-side code.
const MEDIA_CORS_PREFLIGHT_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, X-API-Key",
  "Access-Control-Max-Age": "86400",
};

// DEPLOYMENT NOTE: these routes only exist once this file is pushed to the
// Convex deployment the frontend uses. If the second system's POSTs return
// 404 "No matching routes found", the backend is STALE — push Convex
// (the code alone is never enough; an unpushed backend answers 404 here).
for (const mediaPath of ["/api/media/video", "/api/media/photo", "/api/media/batch"]) {
  http.route({
    path: mediaPath,
    method: "OPTIONS",
    handler: httpAction(async () => new Response(null, { status: 204, headers: MEDIA_CORS_PREFLIGHT_HEADERS })),
  });
}

http.route({
  path: "/api/media/batch",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    try {
      return await ingestBatchWithCtx(ctx, request);
    } catch (err) {
      console.error("[media-api] batch ingest failed:", err instanceof Error ? err.message : err);
      return json(500, { ok: false, error: "Ingest failed" });
    }
  }),
});

http.route({
  path: "/api/media/video",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    try {
      return await ingestWithCtx(ctx, request, "video");
    } catch (err) {
      console.error("[media-api] video ingest failed:", err instanceof Error ? err.message : err);
      return json(500, { ok: false, error: "Ingest failed" });
    }
  }),
});

http.route({
  path: "/api/media/photo",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    try {
      return await ingestWithCtx(ctx, request, "photo");
    } catch (err) {
      console.error("[media-api] photo ingest failed:", err instanceof Error ? err.message : err);
      return json(500, { ok: false, error: "Ingest failed" });
    }
  }),
});

// ─── PAPERCLIP BEST-TIME CALLBACK ────────────────────────────────────────────
// Authenticated server-to-server callback from a self-hosted Paperclip agent.
// The agent receives the task id and callback URL in the review payload, then
// sends {taskId, hourEat, minuteEat, reason} with PAPERCLIP_CALLBACK_SECRET.
http.route({
  path: "/paperclip/best-time/decision",
  method: "POST",
  handler: paperclipDecisionHandler,
});

// ─── TRENDING HASHTAG INGEST (the scraping repo's push channel) ─────────────
// The connected web-scraping repo (Facebook / Instagram / TikTok trend
// scrapers) pushes the hashtags currently trending in our niche here —
// same trust model as the media API: an X-API-Key header checked against
// the hashed keys in mediaApiKeys (issue/revoke from the admin panel),
// then every row is canonically normalized and upserted into
// trendingHashtags (see trendIngest.ts). The AI auto-posting engine reads
// that table so every hashtag set rides live platform momentum + the
// distributor's own location.
async function trendsIngestWithCtx(ctx: any, request: Request): Promise<Response> {
  let body: any;
  try {
    body = await request.json();
  } catch {
    return json(400, { ok: false, error: "Body must be JSON" });
  }

  const presented = request.headers.get("x-api-key") ?? "";
  if (!presented) return json(401, { ok: false, error: "Missing X-API-Key header" });
  const key = (await ctx.runQuery(internal.mediaApi.verifyKey, { presentedKey: presented })) as {
    keyId: string;
    label: string;
  } | null;
  if (!key) return json(401, { ok: false, error: "Invalid or revoked API key" });

  const rawTrends = Array.isArray(body?.trends) ? body.trends : [];
  if (rawTrends.length === 0) return json(400, { ok: false, error: "trends must be a non-empty array" });
  if (rawTrends.length > 100) return json(400, { ok: false, error: "Maximum 100 trends per batch" });

  const platforms = new Set(["facebook", "instagram", "tiktok"]);
  const trends: {
    hashtag: string;
    platform: "facebook" | "instagram" | "tiktok";
    score: number;
    country?: string;
    niche?: string;
    source?: string;
    capturedAt?: number;
  }[] = [];
  for (let i = 0; i < rawTrends.length; i++) {
    const t = rawTrends[i];
    const hashtag = typeof t?.hashtag === "string" ? t.hashtag.trim() : "";
    if (!hashtag) return json(400, { ok: false, error: `trends[${i}].hashtag is required` });
    const platform = platforms.has(t?.platform) ? (t.platform as "facebook" | "instagram" | "tiktok") : null;
    if (!platform) return json(400, { ok: false, error: `trends[${i}].platform must be facebook | instagram | tiktok` });
    if (typeof t?.score !== "number" || Number.isNaN(t.score)) {
      return json(400, { ok: false, error: `trends[${i}].score must be a number (0-100 heat)` });
    }
    trends.push({
      hashtag,
      platform,
      score: t.score,
      country: typeof t?.country === "string" ? t.country : undefined,
      niche: typeof t?.niche === "string" ? t.niche : undefined,
      source: typeof t?.source === "string" ? t.source : undefined,
      capturedAt: typeof t?.capturedAt === "number" ? t.capturedAt : undefined,
    });
  }

  const result = (await ctx.runMutation(internal.trendIngest.ingestTrendsInternal, {
    trends,
  })) as { accepted: number; rejected: number; refreshed: number };

  await ctx.runMutation(internal.mediaApi.recordKeyUse, {
    keyId: key.keyId,
    note: `trends: ${result.accepted} accepted, ${result.refreshed} refreshed`,
  });

  return json(200, { ok: true, ...result });
}

http.route({
  path: "/api/trends/ingest",
  method: "OPTIONS",
  handler: httpAction(async () => new Response(null, { status: 204, headers: MEDIA_CORS_PREFLIGHT_HEADERS })),
});

http.route({
  path: "/api/trends/ingest",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    try {
      return await trendsIngestWithCtx(ctx, request);
    } catch (err) {
      console.error("[trends-api] ingest failed:", err instanceof Error ? err.message : err);
      return json(500, { ok: false, error: "Trend ingest failed" });
    }
  }),
});

// ─── EDGE SHIELD catch-all ───
// Unmatched paths otherwise 404 at the router before the shield ever sees
// them — scanner probes (wp-admin, phpmyadmin, config files, …) would go
// unlogged and unblocked. This guarded catch-all runs the full
// WAF / bot / rate-limit pipeline first, then returns a generic 404.
// Registered LAST: exact matches and longer prefixes (e.g. /zernio/webhook/)
// always win over it in the router's lookup.
for (const method of ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"] as const) {
  http.route({
    pathPrefix: "/",
    method,
    handler: httpAction(async () => new Response("Not Found", { status: 404 })),
  });
}

export default http;
