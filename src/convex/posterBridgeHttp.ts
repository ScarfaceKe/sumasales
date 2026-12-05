/**
 * POSTER BRIDGE HTTP — POST /api/ugc/ingest, the door the AI factory
 * (App 1) pushes every ad through. Fail-closed everywhere:
 *
 *   401  missing/invalid Bearer POSTER_API_KEY   (checked FIRST, before body)
 *   413  body over 1MB
 *   400  any validation failure (pure policy — see posterIngestPolicy.ts)
 *   200  {"adId":"<minted>","productKey":"..."}  (non-empty adId, ALWAYS)
 *
 * CONNECTION TESTS carry the literal "connectionTest": true. They are
 * acked like any ingest (same 200 shape), then the test asset is fetched
 * ONCE (plain GET, no auth header — that fetch IS the wire test) and shown
 * in an ephemeral Admin card. Nothing is saved to ads, nothing is queued,
 * no status report is ever sent for a test, and the row is dropped
 * silently at expiresAt. A repeated idempotencyKey re-acks the SAME adId.
 *
 * Edge Shield exemption: the factory is a server (non-browser client), so
 * its requests would trip the bot fingerprint — see edgeShield.ts.
 */

import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { timingSafeEqualHex } from "./securityPolicy";
import { MAX_BODY_BYTES, validateIngestBody } from "./posterIngestPolicy";

/**
 * GET /api/ugc/test-asset/<adId> — the fetched handshake PNG for the Admin
 * connection-test card. The adId is an unguessable 96-bit id and the row is
 * ephemeral (deleted at expiresAt), so this is effectively private.
 */
export const posterTestAssetViewHandler = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const adId = decodeURIComponent(url.pathname.split("/api/ugc/test-asset/")[1] || "").trim();
  if (!/^[0-9a-f]{24}$/.test(adId)) return new Response("Not found", { status: 404 });

  const row = await ctx.runQuery(internal.posterBridge.getTestAssetForView, { adId });
  if (!row) return new Response("Not found", { status: 404 });

  const blob = await ctx.storage.get(row.storageId);
  if (!blob) return new Response("Not found", { status: 404 });
  return new Response(blob, {
    status: 200,
    headers: {
      "Content-Type": row.contentType || "image/png",
      "Cache-Control": "no-store",
    },
  });
});

function json(status: number, payload: Record<string, unknown>): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Constant-shape compare for the shared Bearer key (best-effort const time). */
function bearerKeyMatches(presented: string, expected: string): boolean {
  if (presented.length !== expected.length) return false;
  return timingSafeEqualHex(presented, expected);
}

export const posterIngestHandler = httpAction(async (ctx, request) => {
  // ── 1. Auth FIRST — never parse or touch the body before the key checks out.
  const expected = (process.env.POSTER_API_KEY || "").trim();
  if (!expected) {
    return json(503, { ok: false, error: "Ingest not configured — POSTER_API_KEY missing" });
  }
  const presented = (request.headers.get("authorization") || "").trim();
  if (!presented.startsWith("Bearer ")) {
    return json(401, { ok: false, error: "Missing Bearer key" });
  }
  if (!bearerKeyMatches(presented.slice(7).trim(), expected)) {
    return json(401, { ok: false, error: "Invalid key" });
  }

  // ── 2. Body size + JSON shape (fail-closed).
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return json(400, { ok: false, error: "Unreadable body" });
  }
  if (raw.length > MAX_BODY_BYTES) {
    return json(413, { ok: false, error: "Body too large" });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return json(400, { ok: false, error: "Body must be valid JSON" });
  }

  // ── 3. Contract validation (pure policy, pinned by unit tests).
  const verdict = validateIngestBody(body);
  if (!verdict.ok) {
    return json(400, { ok: false, error: verdict.error });
  }
  const f = verdict.fields;

  // ── 4. Persist ack (idempotent) — adId goes back BEFORE any fetch starts.
  if (verdict.kind === "test") {
    const ack = (await ctx.runMutation(internal.posterBridge.recordConnectionTest, {
      fields: {
        idempotencyKey: f.idempotencyKey,
        productKey: f.productKey,
        productTitle: f.productTitle,
        imageUrl: f.imageUrl,
        mediaType: f.mediaType,
        caption: f.caption,
        hashtags: f.hashtags,
        postedAt: f.postedAt,
        expiresAt: f.expiresAt,
      },
    })) as { adId: string; deduped: boolean };

    // Fetch ONCE (a deduped retry never re-fetches): plain GET, no auth —
    // this download IS the wire test. Background; the ack never waits on it.
    if (!ack.deduped) {
      await ctx.scheduler.runAfter(0, internal.posterBridge.processFetchJobs, {});
    }
    return json(200, { adId: ack.adId, productKey: f.productKey });
  }

  const ack = (await ctx.runMutation(internal.posterBridge.recordIngest, {
    fields: {
      idempotencyKey: f.idempotencyKey,
      productKey: f.productKey,
      productTitle: f.productTitle,
      imageUrl: f.imageUrl,
      mediaType: f.mediaType,
      caption: f.caption,
      hashtags: f.hashtags,
      postedAt: f.postedAt,
      expiresAt: f.expiresAt,
      statusCallbackUrl: f.statusCallbackUrl as string,
    },
  })) as { adId: string; deduped: boolean };

  // Background-download the asset into storage. Only schedule on the first
  // insert — a retry ack must never duplicate work.
  if (!ack.deduped) {
    await ctx.scheduler.runAfter(0, internal.posterBridge.processFetchJobs, {});
  }
  return json(200, { adId: ack.adId, productKey: f.productKey });
});
