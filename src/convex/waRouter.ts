"use node";

import { v } from "convex/values";
import { internalAction, action } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { deferIfQuietHours } from "./digestWindow";
import { outboundIdempotencyKey } from "./waOutboxPolicy";
import { requireAdminPassword } from "./adminAuth";

/**
 * WHATSAPP ROUTER — Baileys bridge, the ONLY channel (owner's cost rule).
 *
 * The bridge (worker/whatsapp-bridge.mjs, deployed on Render as a worker
 * service) sends over the WhatsApp Web protocol through the business
 * number: zero per-message cost, human-like anti-ban cadence. There is NO
 * paid per-message channel and NO fallback — this bridge is the ONLY way a
 * WhatsApp leaves the system (owner's cost rule).
 *
 * If the bridge is unreachable, unpaired, or rate-limited-full the send
 * FAILS HONESTLY: the result reports ok:false + the reason so crons and
 * the admin dashboard surface a real outage instead of silently billing a
 * fallback channel. Nothing is silently dropped and nothing is silently
 * paid for.
 *
 * QUIET HOURS (owner's rule): distributors are NEVER pinged between
 * 21:00 and 06:00 Nairobi time. During the night, non-digest sends
 * (subscription notices, dosage reminders, stock check-ins…) are
 * deferred to 06:00 Nairobi instead of being dropped. Lead digests gate
 * on the window themselves and pass `isDigest: true`.
 *
 * SECURITY: sendWhatsApp is an internalAction — only Convex functions may
 * send through it. Exposing it publicly would let anyone burn the business
 * number's reputation by spamming arbitrary numbers.
 *
 * ONE MESSAGE PER NUMBER PER WINDOW (owner's rule, 21 Oct): every send can
 * carry an idempotency key (`<number>:<family>:<slot>`, see
 * waOutboxPolicy.ts). The bridge refuses to deliver a key it has already
 * sent, and answers a duplicate with ok:true — so a retry after a lost HTTP
 * response can NEVER become a second copy of the same good morning. The
 * response reports that case as `duplicate: true`; the caller commits its
 * radar memory exactly as if it had sent (the message IS on the phone).
 *
 * Env:
 *   WA_BRIDGE_URL    — the Render service URL, e.g.
 *                      "https://sumasales-ai-assistant.onrender.com" (prod value)
 *   WA_SHARED_SECRET — the same secret the bridge validates (X-WA-Secret)
 */
/**
 * The bridge sends ONE message at a time with a 3–9s human-like gap and only
 * answers /send when THAT message has gone out. A digest run arrives as ~N
 * simultaneous sends, so request N waits behind N-1 of them: with the old 12s
 * timeout the 5th distributor onward ALWAYS timed out, the retry ladder fired,
 * and the retried copy was delivered too (the first job had already left the
 * queue) — that is exactly how one good morning became three. The timeout now
 * tolerates a realistic queue wait instead of manufacturing false failures.
 */
const BRIDGE_TIMEOUT_MS = 45_000;

export const sendWhatsApp = internalAction({
  args: {
    to: v.string(), // distributor number, E.164 or local Kenyan format
    body: v.string(),
    // Lead digests already gate on the 06:00–21:00 window upstream.
    isDigest: v.optional(v.boolean()),
    // The message kind (digest / closing_digest / weekly_report / ...). Used
    // to derive the per-window idempotency key when no explicit one is given.
    kind: v.optional(v.string()),
    // Explicit key for a send whose window was fixed earlier (digest retries
    // reuse the window they were built for instead of inventing a new one).
    idempotencyKey: v.optional(v.string()),
    // Narrows the key when several DIFFERENT messages of one kind may go out
    // on the same day (one per customer, one per product…).
    dedupeTag: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    ok: boolean;
    via: "baileys" | "none";
    error?: string;
    duplicate?: boolean;
  }> => {
    // ─── QUIET HOURS: defer non-digest sends to 06:00 Nairobi ───
    if (!args.isDigest) {
      const gate = deferIfQuietHours(Date.now());
      if (gate.defer) {
        // The deferral keeps the KIND (not the key): a notice deferred from
        // 23:00 to 06:00 must belong to the morning it actually goes out in,
        // so three overnight notices collapse into that morning's one.
        await ctx.scheduler.runAfter(gate.runAfterMs, internal.waRouter.sendWhatsApp, {
          to: args.to,
          body: args.body,
          isDigest: false,
          kind: args.kind,
          dedupeTag: args.dedupeTag,
        });
        return { ok: false, via: "none", error: "deferred: quiet hours (rescheduled to 06:00 Nairobi)" };
      }
    }

    // ─── ONE MESSAGE PER NUMBER PER WINDOW ───
    // The key travels to the bridge, which owns the durable "already sent"
    // memory. A retry of this window resolves as ok+duplicate instead of a
    // second WhatsApp.
    const idempotencyKey =
      args.idempotencyKey ??
      (args.kind
        ? outboundIdempotencyKey(args.to, args.kind, Date.now(), args.dedupeTag)
        : undefined);

    const bridgeUrl = process.env.WA_BRIDGE_URL;
    const sharedSecret = process.env.WA_SHARED_SECRET;
    if (!bridgeUrl || !sharedSecret) {
      return {
        ok: false,
        via: "none",
        error: "bridge not configured: set WA_BRIDGE_URL and WA_SHARED_SECRET",
      };
    }

    // LENGTH GUARD: the Baileys bridge hard-rejects >3800 chars (the point
    // where WhatsApp's format/preview starts breaking up) — a 20+ lead digest
    // can exceed that. Truncate ONCE here so a too-big message still goes
    // out, with the brand footer kept visible.
    let body = args.body;
    if (body.length > 3800) {
      const footer = "\n_BRIGHTER LIFE, BETTER FUTURE_";
      body = body.slice(0, 3800 - footer.length) + footer;
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), BRIDGE_TIMEOUT_MS);
      const res = await fetch(`${bridgeUrl.replace(/\/$/, "")}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-WA-Secret": sharedSecret },
        body: JSON.stringify({
          to: args.to,
          text: body,
          ...(idempotencyKey ? { idempotencyKey } : {}),
        }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          deduped?: boolean;
        };
        // deduped = this exact window's message already reached the phone.
        // That IS a success: the caller must commit its radar memory, and it
        // must not schedule another copy.
        if (data.ok) return { ok: true, via: "baileys", duplicate: data.deduped === true };
        return { ok: false, via: "none", error: `bridge refused: ${data.error ?? res.status}` };
      }
      if (res.status === 409) {
        // The identical message is still queued on the bridge (not yet on the
        // wire). Not a success — the caller's retry ladder will re-check, and
        // the bridge answers ok+deduped once it really goes out.
        return {
          ok: false,
          via: "none",
          error: "duplicate already queued on the bridge",
        };
      }
      return { ok: false, via: "none", error: `bridge HTTP ${res.status}` };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      console.error("[wa-router] bridge send failed:", error);
      return { ok: false, via: "none", error: `bridge unreachable: ${error}` };
    }
  },
});

/**
 * Health probe for the dashboard: is the bridge paired and accepting sends?
 * ALSO the queue-lag alarm: if the queue is backing up, digests are lagging
 * behind the 3-hour promise and the owner should add another bridge.
 * Never throws — callers render "Baileys connected" vs "bridge offline".
 */
/**
 * Health probe. `dedupeSupported` is the ONE-MESSAGE GUARD: true when the
 * bridge reports its delivered-key ledger (`sentKeys`), which is what refuses
 * a second copy of a window's message. An older bridge simply ignores the
 * idempotency key, so the panel shows that it needs an update instead of
 * pretending the guard is live.
 */
async function bridgeHealthHandler(): Promise<{
  configured: boolean;
  paired: boolean;
  queue: number;
  dedupeSupported: boolean;
  // True only when the DEPLOYED bridge is the new build that has /pair-code
  // (its /health reports pairingCodePending). An older bridge simply has no
  // such field — the admin panel then hides the phone-number option instead
  // of showing a button that can never work.
  pairingCodeSupported: boolean;
  // WHY the bridge is not sending, in the admin's words — the /health payload
  // (registered, sessionFiles, lastSessionError) carries enough to tell a
  // logged-out session from an ephemeral disk from an unreachable service.
  reason: string;
}> {
  const bridgeUrl = process.env.WA_BRIDGE_URL;
  const sharedSecret = process.env.WA_SHARED_SECRET;
  if (!bridgeUrl || !sharedSecret) {
    const missing = [
      !bridgeUrl ? "WA_BRIDGE_URL" : null,
      !sharedSecret ? "WA_SHARED_SECRET" : null,
    ]
      .filter(Boolean)
      .join(" and ");
    return {
      configured: false,
      paired: false,
      queue: 0,
      dedupeSupported: false,
      pairingCodeSupported: false,
      reason: `${missing} not set on this Convex deployment — WhatsApp cannot send until they are`,
    };
  }
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6_000);
    const res = await fetch(`${bridgeUrl.replace(/\/$/, "")}/health`, {
      headers: { "X-WA-Secret": sharedSecret },
      signal: controller.signal,
    });
    clearTimeout(timeout);
    const host = new URL(bridgeUrl).host;
    const body = await res.text();
    if (!res.ok) {
      // Render answers a suspended service with an HTML page, so the logs show
      // nothing at all — name that state instead of sending the owner hunting.
      return {
        configured: true,
        paired: false,
        queue: 0,
        dedupeSupported: false,
        pairingCodeSupported: false,
        reason: isSuspendedPage(body)
          ? `Render has suspended the bridge service (HTTP ${res.status}) — resume it in the Render dashboard`
          : res.status === 404
            ? `WA_BRIDGE_URL points at ${host}, which has no /health — that service is not the bridge`
            : `the bridge answered /health with HTTP ${res.status} — check the Render service logs`,
      };
    }
    // A 200 that is not the bridge's JSON means the URL is a different app —
    // saying "unreachable" there sends the owner looking at the wrong thing.
    let data: {
      paired?: boolean;
      queue?: number;
      sentKeys?: number;
      pairingCodePending?: boolean;
      registered?: boolean;
      sessionFiles?: string[] | null;
      lastSessionError?: string | null;
    };
    try {
      data = JSON.parse(body);
    } catch {
      return {
        configured: true,
        paired: false,
        queue: 0,
        dedupeSupported: false,
        pairingCodeSupported: false,
        reason: `${host} answered with a web page instead of the bridge's JSON — WA_BRIDGE_URL points at the wrong app`,
      };
    }
    return {
      configured: true,
      paired: !!data.paired,
      queue: data.queue ?? 0,
      dedupeSupported: typeof data.sentKeys === "number",
      pairingCodeSupported: typeof data.pairingCodePending === "boolean",
      reason: data.paired ? "connected and sending" : unpairedReason(data),
    };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    return {
      configured: true,
      paired: false,
      queue: 0,
      dedupeSupported: false,
      pairingCodeSupported: false,
      reason: `could not reach the bridge (${error}) — is the Render worker running?`,
    };
  }
}

/** Render answers a suspended service with an HTML page, not the app. */
function isSuspendedPage(body: string): boolean {
  return /suspended/i.test(body.slice(0, 400));
}

/**
 * Plain-language diagnosis for a reachable bridge that is not paired. Order
 * matters: a known session error is the most specific, then a logged-out
 * session, then an empty/unreadable session dir (the ephemeral-disk trap),
 * then the generic "socket not up yet".
 */
function unpairedReason(data: {
  registered?: boolean;
  sessionFiles?: string[] | null;
  lastSessionError?: string | null;
}): string {
  if (data.lastSessionError) {
    return `the bridge cannot read its session directory (${data.lastSessionError})`;
  }
  if (data.registered === false) {
    return "the stored WhatsApp session is logged out — the bridge needs to be re-paired";
  }
  if (data.sessionFiles === null || (Array.isArray(data.sessionFiles) && data.sessionFiles.length === 0)) {
    return "no session on disk — WA_SESSION_DIR is empty or unreadable (ephemeral storage wipes it on every deploy)";
  }
  return "the bridge is reachable but its WhatsApp socket is not connected";
}

export const bridgeHealth = action({
  args: {},
  handler: async (_ctx) => {
    // PUBLIC (no auth): naming the missing env var or the suspended host is
    // operational detail, so the diagnosis stays behind the admin password in
    // getBridgeStatus. Anonymous callers get reachability only — listing the
    // fields explicitly means a new one never leaks by default.
    const health = await bridgeHealthHandler();
    return {
      configured: health.configured,
      paired: health.paired,
      queue: health.queue,
      dedupeSupported: health.dedupeSupported,
    };
  },
});

/**
 * Live WhatsApp number validation for profile setup (the glassy-check reel):
 * asks the bridge to query WhatsApp itself — "does this number have an
 * account?" — so a distributor finds out at SETUP that their orders would
 * dead-end, not after their first customer is lost.
 *
 * Honest degradation: every failure mode reports why. The UI treats
 * "unavailable" as "unknown" (green check only ever means VERIFIED).
 * AUTH REQUIRED: the Edge Shield wraps only the HTTP router, so this
 * action itself must refuse anonymous callers — otherwise any bot with the
 * deployment URL could enumerate WhatsApp numbers through the bridge and
 * burn the business number's onWhatsApp quota. The caller debounces
 * (600ms) so a signed-in user sends at most one check per keystroke-settle.
 */
export const validateWhatsAppNumber = action({
  args: { phone: v.string() },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return { status: "unavailable" as const, reason: "Sign in to check a number" };
    }
    const bridgeUrl = process.env.WA_BRIDGE_URL;
    const sharedSecret = process.env.WA_SHARED_SECRET;
    if (!bridgeUrl || !sharedSecret) {
      return { status: "unavailable" as const, reason: "WhatsApp checks not configured" };
    }
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8_000);
      const res = await fetch(`${bridgeUrl.replace(/\/$/, "")}/check`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-WA-Secret": sharedSecret },
        body: JSON.stringify({ to: args.phone }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.status === 400) {
        return { status: "invalid" as const, reason: "Not a valid phone number" };
      }
      if (res.status === 503) {
        return { status: "unavailable" as const, reason: "WhatsApp bridge offline" };
      }
      if (!res.ok) {
        return { status: "unavailable" as const, reason: `Bridge error ${res.status}` };
      }
      const data = (await res.json()) as { ok?: boolean; exists?: boolean };
      if (data.exists) return { status: "valid" as const, reason: "On WhatsApp" };
      return { status: "invalid" as const, reason: "No WhatsApp account on this number" };
    } catch {
      return { status: "unavailable" as const, reason: "Could not reach WhatsApp check" };
    }
  },
});

/**
 * Queue-lag thresholds for the admin pin. The digests are one message per
 * distributor per 3-hour window — if the pending queue exceeds these, the
 * next window's digests cannot finish in time and it's time to scale.
 * (500 is the bridge's hard shed-load cap; staying under ~40% of it keeps
 * the 3-hour promise with the randomized 3–9s human-like gaps.)
 */
export const QUEUE_LAG_WARN = 50; // digests waiting → watch closely
export const QUEUE_LAG_CRITICAL = 200; // window at risk → add a bridge

/**
 * Admin dashboard status: bridge reachability + the queue-lag verdict.
 * Wraps bridgeHealth with an actionable status so the pin can say
 * "ready", "lagging", or "not connected" in plain language.
 */
export const getBridgeStatus = action({
  args: { adminPassword: v.string() },
  handler: async (_ctx, args) => {
    await requireAdminPassword(args.adminPassword);
    const h = await bridgeHealthHandler();
    // Which service Convex is actually calling. A suspended Render page says
    // nothing about whether that host is the bridge at all.
    let bridgeHost: string | null = null;
    try {
      bridgeHost = new URL(process.env.WA_BRIDGE_URL ?? "").host;
    } catch {
      // unset or malformed — already covered by the reason above
    }
    let status: "ready" | "lagging" | "critical" | "not_connected" | "not_configured";
    if (!h.configured) status = "not_configured";
    else if (!h.paired) status = "not_connected";
    else if (h.queue >= QUEUE_LAG_CRITICAL) status = "critical";
    else if (h.queue >= QUEUE_LAG_WARN) status = "lagging";
    else status = "ready";
    return {
      ...h,
      status,
      queueWarn: QUEUE_LAG_WARN,
      queueCritical: QUEUE_LAG_CRITICAL,
      bridgeHost,
    };
  },
});

/**
 * PAIRING QR FOR THE ADMIN PANEL — password-gated, secret stays server-side.
 *
 * The bridge's /qr is header-guarded, and a browser tab cannot send headers,
 * so the panel asks this action instead: it fetches the PNG with
 * X-WA-Secret and hands back a data URL. The shared secret never reaches the
 * browser (no query string, no history entry).
 *
 * A logged-out session holds no QR in memory, so a 404 triggers POST
 * /reconnect — the bridge's documented way to mint a fresh QR in seconds
 * (a no-op answer when the session is still fine). Two QRs are never shown:
 * the one fetched here replaces any earlier one on screen.
 */
function bridgeConfig() {
  const bridgeUrl = process.env.WA_BRIDGE_URL?.replace(/\/$/, "");
  const sharedSecret = process.env.WA_SHARED_SECRET;
  if (!bridgeUrl || !sharedSecret) return null;
  return { bridgeUrl, sharedSecret };
}

/**
 * LINK BY PHONE NUMBER — the second way to pair (besides the QR scan).
 *
 * Password-gated like getPairingQr. The owner types the business WhatsApp
 * number; this asks the bridge for an 8-character code (Baileys'
 * requestPairingCode) and hands it to the panel, where the owner types it on
 * the phone: WhatsApp → Linked devices → Link a device → "Link with phone
 * number instead". No camera scan — so this works when the QR path fails
 * (same phone for panel and WhatsApp, glare, a stale QR image).
 *
 * HONESTY: a 404 from the bridge means the OLD build is still deployed (it
 * has no /pair-code at all). That is reported plainly as "redeploy the
 * bridge" instead of a generic failure, so the owner knows the one fix.
 */
export const getPairingCode = action({
  args: { adminPassword: v.string(), phone: v.string() },
  handler: async (
    _ctx,
    args,
  ): Promise<
    | { status: "code"; code: string; formatted: string; phone: string }
    | { status: "paired" }
    | { status: "error" | "not_configured" | "not_supported"; error: string }
  > => {
    await requireAdminPassword(args.adminPassword);
    const cfg = bridgeConfig();
    if (!cfg) {
      return {
        status: "not_configured",
        error: "WA_BRIDGE_URL / WA_SHARED_SECRET are not set on this deployment",
      };
    }
    const phone = args.phone.replace(/[^0-9]/g, "");
    const intl = !phone
      ? ""
      : phone.startsWith("0")
        ? `254${phone.slice(1)}`
        : phone.startsWith("7") || phone.startsWith("1")
          ? `254${phone}`
          : phone;
    if (intl.length < 10 || intl.length > 15) {
      return {
        status: "error",
        error: "Type the full WhatsApp number, e.g. 0712345678 or 254712345678.",
      };
    }
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      const res = await fetch(`${cfg.bridgeUrl}/pair-code`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-WA-Secret": cfg.sharedSecret },
        body: JSON.stringify({ phone: intl }),
        signal: controller.signal,
      });
      clearTimeout(timeout);
      if (res.status === 404) {
        return {
          status: "not_supported",
          error:
            "This bridge does not have phone-number linking yet. Deploy the latest worker/whatsapp-bridge.mjs on Render (Manual Deploy → Deploy latest commit), then press the button again.",
        };
      }
      if (res.status === 401) {
        return {
          status: "error",
          error: "the bridge rejected WA_SHARED_SECRET — the Convex and Render values must match",
        };
      }
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        paired?: boolean;
        code?: string;
        formatted?: string;
        phone?: string;
        error?: string;
      };
      if (res.ok && data.paired) return { status: "paired" };
      if (res.ok && data.ok && data.code) {
        return {
          status: "code",
          code: data.code,
          formatted: data.formatted ?? data.code,
          phone: data.phone ?? intl,
        };
      }
      return {
        status: "error",
        error: data.error ?? `the bridge answered /pair-code with HTTP ${res.status}`,
      };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      return { status: "error", error: `could not reach the bridge (${error})` };
    }
  },
});

export const getPairingQr = action({
  args: { adminPassword: v.string() },
  handler: async (
    _ctx,
    args,
  ): Promise<
    | { status: "qr"; dataUrl: string }
    | { status: "error" | "not_configured"; error: string }
  > => {
    await requireAdminPassword(args.adminPassword);
    const bridgeUrl = process.env.WA_BRIDGE_URL?.replace(/\/$/, "");
    const sharedSecret = process.env.WA_SHARED_SECRET;
    if (!bridgeUrl || !sharedSecret) {
      return {
        status: "not_configured",
        error: "WA_BRIDGE_URL / WA_SHARED_SECRET are not set on this deployment",
      };
    }

    const host = new URL(bridgeUrl).host;
    const call = async (pathname: string, method = "GET") => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8_000);
      try {
        const res = await fetch(`${bridgeUrl}${pathname}`, {
          method,
          headers: { "X-WA-Secret": sharedSecret },
          signal: controller.signal,
        });
        if ((res.headers.get("content-type") ?? "").includes("image/png")) {
          return { status: res.status, png: Buffer.from(await res.arrayBuffer()), text: "" };
        }
        return { status: res.status, png: null, text: await res.text() };
      } finally {
        clearTimeout(timeout);
      }
    };

    try {
      let qr = await call("/qr");
      // Same wrong-host diagnosis as the health probe: only the bridge answers
      // a QR-less /qr with "No QR pending…" (worker/whatsapp-bridge.mjs). A
      // foreign 404, a suspended page or a web page in place of the image all
      // mean WA_BRIDGE_URL points somewhere that will never pair.
      if (isSuspendedPage(qr.text)) {
        return {
          status: "error",
          error: `Render has suspended the bridge service (HTTP ${qr.status}) — resume it in the Render dashboard`,
        };
      }
      if (qr.status === 404 && !/no qr/i.test(qr.text)) {
        return { status: "error", error: `${host} has no /qr — that service is not the bridge` };
      }
      if (qr.status === 401) {
        return {
          status: "error",
          error: "the bridge rejected WA_SHARED_SECRET — the Convex and Render values must match",
        };
      }
      if (!qr.png && qr.status === 200) {
        return {
          status: "error",
          error: `${host} answered /qr with a web page instead of a QR image — WA_BRIDGE_URL points at the wrong app`,
        };
      }
      if (qr.status === 404) {
        const reconnect = await call("/reconnect", "POST");
        if (reconnect.status >= 400) {
          return {
            status: "error",
            error: `the bridge refused to reconnect (HTTP ${reconnect.status})`,
          };
        }
        // The QR prints on the bridge a moment after the socket starts.
        for (let attempt = 0; attempt < 6 && !qr.png; attempt++) {
          await new Promise((resolve) => setTimeout(resolve, 800));
          qr = await call("/qr");
        }
      }
      if (qr.png) {
        return {
          status: "qr",
          dataUrl: `data:image/png;base64,${qr.png.toString("base64")}`,
        };
      }
      return {
        status: "error",
        error:
          qr.status === 404
            ? "the bridge produced no QR — the number may already be paired; tap Refresh"
            : `the bridge answered /qr with HTTP ${qr.status}`,
      };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      return { status: "error", error: `could not reach the bridge (${error})` };
    }
  },
});
