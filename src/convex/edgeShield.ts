/**
 * EDGE SHIELD — Convex state + enforcement layer.
 *
 * WHAT THIS IS: the owner asked for edge-level WAF + rate limiting + bot
 * management (14k credential-stuffing logins in one night, scrapers hitting
 * pricing every 3s, scanners probing). Convex exposes no CDN-side firewall,
 * so the shield lives at the two gates every request MUST pass:
 *
 *  1. THE HTTP ROUTER (convex.site) — `wrapRouterWithEdgeShield` wraps
 *     `http.route` itself, so EVERY route (app routes, auth routes added by
 *     `auth.addHttpRoutes`, CORS preflights) is inspected by `guardRequest`
 *     BEFORE any handler logic runs. WAF patterns, bot fingerprints and
 *     per-IP sliding-window limits all evaluate first; a blocked IP gets a
 *     bare 403/429 with no business data leaked.
 *
 *  2. THE AUTH ACTIONS (auth:signIn over WebSocket) — password sign-in,
 *     password reset and code resend never touch the HTTP router, so they
 *     are throttled per targeted account (see authShield.ts + auth.ts).
 *     The admin panel's own gate (verifyAdminLogin) is protected by a
 *     global failures-only strike bucket.
 *
 * DESIGN CONSTRAINTS (all verified against this project):
 *  • HTTP action ctx has NO db handle — all state flows through
 *    ctx.runQuery / ctx.runMutation (same pattern as the media ingest routes).
 *  • The shield must NEVER take the app down: every helper fails open on
 *    internal errors (fail-open beats a shield that locks the owner out).
 *  • Admin visibility goes through the server-side password gate
 *    (verifyAdminPassword) like every other admin function.
 */

import { v } from "convex/values";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { verifyAdminPassword } from "./adminAuth";
import {
  type BlockedIp,
  type ShieldRule,
  botInspect,
  clientIpFromHeaders,
  nextBlockDuration,
  ruleForPath,
  wafInspect,
} from "./edgeShieldPolicy";

const MAX_EVENTS = 500; // admin feed size cap
const EVENT_TTL_MS = 48 * 60 * 60_000; // prune the feed after 2 days

// ─── Internal state operations (called via ctx.runQuery/runMutation) ────────

export const getState = internalQuery({
  args: { ip: v.string(), rule: v.string() },
  handler: async (ctx, args) => {
    const block = await ctx.db
      .query("edgeShieldBlocks")
      .withIndex("by_ip", (q) => q.eq("ip", args.ip))
      .first();
    const counter = await ctx.db
      .query("edgeShieldCounters")
      .withIndex("by_ip_rule", (q) => q.eq("ip", args.ip).eq("rule", args.rule))
      .first();
    return {
      blocked: block
        ? { expiresAt: block.expiresAt, reason: block.reason, kind: block.kind, strikes: block.strikes }
        : null,
      counterHits: counter?.hits ?? [],
    };
  },
});

/** Record one rate-rule hit. Returns true when the rule is now exceeded. */
export const countHit = internalMutation({
  args: { ip: v.string(), rule: v.string(), windowMs: v.number(), max: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await ctx.db
      .query("edgeShieldCounters")
      .withIndex("by_ip_rule", (q) => q.eq("ip", args.ip).eq("rule", args.rule))
      .first();
    const hits = (row?.hits ?? []).filter((t) => now - t < args.windowMs);
    hits.push(now);
    const exceeded = hits.length > args.max;
    const trimmed = hits.slice(-args.max * 2);
    if (row) {
      await ctx.db.patch(row._id, { hits: trimmed });
    } else {
      await ctx.db.insert("edgeShieldCounters", { ip: args.ip, rule: args.rule, hits: trimmed });
    }
    return exceeded;
  },
});

/** Insert (or escalate) a block and log the event. */
export const addBlock = internalMutation({
  args: { ip: v.string(), kind: v.string(), reason: v.string(), blockMs: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("edgeShieldBlocks")
      .withIndex("by_ip", (q) => q.eq("ip", args.ip))
      .first();
    const strikes = (existing?.strikes ?? 0) + 1;
    const until = now + args.blockMs;
    if (existing) {
      await ctx.db.patch(existing._id, {
        kind: args.kind as BlockedIp["kind"],
        reason: args.reason,
        blockedAt: now,
        expiresAt: Math.max(until, existing.expiresAt),
        strikes,
      });
    } else {
      await ctx.db.insert("edgeShieldBlocks", {
        ip: args.ip,
        kind: args.kind as BlockedIp["kind"],
        reason: args.reason,
        blockedAt: now,
        expiresAt: until,
        strikes,
      });
    }
    await logEvent(ctx, args.ip, "blocked", args.reason, `${args.kind} strike #${strikes}`);
    return { expiresAt: until, strikes };
  },
});

/** Append to the admin feed (best-effort; never throws into a handler). */
async function logEvent(
  ctx: any,
  ip: string,
  action: "blocked" | "challenged" | "allowed",
  reason: string,
  detail?: string,
): Promise<void> {
  try {
    await ctx.db.insert("edgeShieldEvents", {
      ip: ip.slice(0, 60),
      action,
      reason: reason.slice(0, 120),
      detail: detail?.slice(0, 240),
      at: Date.now(),
    });
  } catch {
    // Logging must never break the guard.
  }
}

// ─── Auth-throttle buckets (driven by authShield.ts) ────────────────────────

export const getAuthBucket = internalQuery({
  args: { bucket: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("edgeShieldAuthBuckets")
      .withIndex("by_bucket", (q) => q.eq("bucket", args.bucket))
      .first();
    if (!row) return null;
    return { hits: row.hits, lockedUntil: row.lockedUntil };
  },
});

export const bumpAuthBucket = internalMutation({
  args: { bucket: v.string(), hits: v.array(v.number()) },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("edgeShieldAuthBuckets")
      .withIndex("by_bucket", (q) => q.eq("bucket", args.bucket))
      .first();
    if (row) {
      await ctx.db.patch(row._id, { hits: args.hits });
    } else {
      await ctx.db.insert("edgeShieldAuthBuckets", {
        bucket: args.bucket.slice(0, 80),
        hits: args.hits,
      });
    }
    return { ok: true as const };
  },
});

export const lockAuthBucket = internalMutation({
  args: { bucket: v.string(), lockMs: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await ctx.db
      .query("edgeShieldAuthBuckets")
      .withIndex("by_bucket", (q) => q.eq("bucket", args.bucket))
      .first();
    if (row) {
      await ctx.db.patch(row._id, { lockedUntil: now + args.lockMs });
    } else {
      await ctx.db.insert("edgeShieldAuthBuckets", {
        bucket: args.bucket.slice(0, 80),
        hits: [],
        lockedUntil: now + args.lockMs,
      });
    }
    await logEvent(ctx, "n/a", "blocked", "auth-lock", args.bucket.slice(0, 40));
    return { ok: true as const };
  },
});

// ─── The HTTP guard ─────────────────────────────────────────────────────────

export type ShieldVerdict =
  | { allow: true; request: Request }
  | { allow: false; response: Response };

/**
 * Full inspection pipeline for one convex.site request, in strict order:
 *   1. already-blocked IP  → instant drop, no counters touched
 *   2. WAF scan            → path, query string, and (for POST) JSON body
 *   3. bot fingerprint     → attack tools blocked outright; generic HTTP
 *                            clients challenged (logged + scored, since the
 *                            owner's own UGC factory calls with curl)
 *   4. per-IP sliding-window rate limit for the path's rule
 * Returns a verdict; on refusal `response` is the exact Response to return.
 * On allow, the (possibly body-rebuilt) Request is handed back — the caller
 * MUST pass it to the route handler, because reading the body for the WAF
 * consumes the original and a consumed body reads as empty downstream.
 * ALWAYS fails open on internal errors — the shield can never take the app down.
 */
export async function guardRequest(actionCtx: any, request: Request): Promise<ShieldVerdict> {
  try {
    const url = new URL(request.url);
    const path = url.pathname;
    const ip = clientIpFromHeaders(request.headers);
    const rule: ShieldRule = ruleForPath(path);

    // Parse the body once for POSTs so the WAF sees form fields too.
    let bodyHint: unknown;
    if (request.method === "POST" || request.method === "PUT" || request.method === "PATCH") {
      try {
        const text = await request.text();
        bodyHint = text;
        // Rebuild the request so downstream handlers can still read the body.
        request = new Request(request.url, {
          method: request.method,
          headers: request.headers,
          body: text,
          // @ts-expect-error — duplex is required for streaming bodies in undici
          duplex: "half",
        });
      } catch {
        // Body unreadable — WAF just sees path/query; handler deals with the rest.
      }
    }

    // 1. Already blocked? Drop instantly — no counters, no work.
    const state = (await actionCtx.runQuery(internal.edgeShield.getState, { ip, rule: rule.name })) as
      | { blocked: { expiresAt: number; reason: string } | null }
      | null;
    if (state?.blocked && state.blocked.expiresAt > Date.now()) {
      return { allow: false, response: blockResponse(state.blocked.reason) };
    }

    // 2. WAF — OWASP-pattern scan of path, query and body.
    const waf = wafInspect(request.method, path, url.search, bodyHint);
    if (waf) {
      await actionCtx.runMutation(internal.edgeShield.addBlock, {
        ip,
        kind: "waf",
        reason: `waf:${waf.kind}`,
        blockMs: nextBlockDuration(1, WAF_RULE),
      });
      return { allow: false, response: blockResponse("Request blocked") };
    }

    // 3. Bot fingerprint.
    const bot = botInspect(
      request.method,
      request.headers.get("user-agent") ?? "",
      request.headers.get("accept"),
      request.headers.get("accept-language"),
    );
    if (bot.block) {
      await actionCtx.runMutation(internal.edgeShield.addBlock, {
        ip,
        kind: "bot",
        reason: (bot.reasons[0] ?? "bot").slice(0, 60),
        blockMs: nextBlockDuration(1, BOT_RULE),
      });
      return { allow: false, response: blockResponse("Request blocked") };
    }
    if (bot.challenge) {
      // Soft challenge: log for the admin feed; repeat offenders trip the
      // rate limiter anyway. Never hard-blocks generic HTTP clients because
      // the owner's own automation depends on them.
      await actionCtx
        .runMutation(internal.edgeShield.logChallenge, { ip, reason: bot.reasons.join(",") })
        .catch(() => undefined);
    }

    // 4. Rate limit per rule (sliding window per IP per rule).
    const exceeded = (await actionCtx.runMutation(internal.edgeShield.countHit, {
      ip,
      rule: rule.name,
      windowMs: rule.windowMs,
      max: rule.max,
    })) as boolean;
    if (exceeded) {
      await actionCtx.runMutation(internal.edgeShield.addBlock, {
        ip,
        kind: "rate-limit",
        reason: `${rule.name}:>${rule.max}/min`,
        blockMs: nextBlockDuration(1, rule),
      });
      return { allow: false, response: blockResponse("Too many requests") };
    }

    return { allow: true, request };
  } catch {
    // Fail open: a shield bug must never make the whole app unreachable.
    return { allow: true, request };
  }
}

/** WAF hits: 1 hour base block (escalating via strikes). */
const WAF_RULE: ShieldRule = { name: "waf", max: 0, windowMs: 60_000, blockMs: 60 * 60_000 };
/** Bot hard-blocks: 30 min base. */
const BOT_RULE: ShieldRule = { name: "bot", max: 0, windowMs: 60_000, blockMs: 30 * 60_000 };

/** Uniform denial — deliberately generic, leaks no business details. */
function blockResponse(message: string): Response {
  const status = message === "Too many requests" ? 429 : 403;
  return new Response(JSON.stringify({ ok: false, error: message }), {
    status,
    headers: {
      "Content-Type": "application/json",
      "X-Shield": "block",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

/**
 * Wrap an httpRouter so EVERY route registered on it passes the shield first
 * — including routes added later by `auth.addHttpRoutes(http)`. The wrapped
 * handler is a proper httpAction (the router invokes it via
 * invokeHttpAction), and the original handler is called through its captured
 * `_handler` (the raw function) — calling the registered object directly
 * would log a "should not call directly" warning on every request.
 */
export function wrapRouterWithEdgeShield(http: { route: (spec: any) => void }): void {
  const originalRoute = http.route.bind(http);
  http.route = (spec: any) => {
    const originalHandler = (spec.handler as any)?._handler ?? spec.handler;
    const wrapped = httpAction(async (actionCtx: any, request: Request): Promise<Response> => {
      // HEALTH ENDPOINT EXEMPTION: /health is the public uptime-probe —
      // external monitors poll it with curl/wget-style clients, which the
      // bot fingerprint would challenge and eventually block. It exposes
      // zero business data (an aggregate ok flag + component names), so
      // the shield skips it entirely. The bot shield still guards every
      // other route, and a monitor hammering /health is capped by rate
      // limiting below if we ever want it back.
      const url = new URL(request.url);
      if (request.method === "GET" && url.pathname === "/health") {
        return originalHandler(actionCtx, request);
      }
      // POSTER BRIDGE ingest: server-to-server traffic from the AI factory
      // (non-browser client — the bot fingerprint would challenge its
      // fetches). Safe to exempt: the route requires the Bearer
      // POSTER_API_KEY shared secret and is fail-closed on every field.
      if (url.pathname === "/api/ugc/ingest" || url.pathname.startsWith("/api/ugc/test-asset/")) {
        return originalHandler(actionCtx, request);
      }
      const verdict = await guardRequest(actionCtx, request);
      if (!verdict.allow) return verdict.response;
      // guardRequest may have rebuilt the Request after consuming the body
      // for the WAF scan — the handler must read THAT one, or every POST
      // arrives with an empty body (this broke the payment webhook once).
      return originalHandler(actionCtx, verdict.request);
    });
    originalRoute({ ...spec, handler: wrapped });
  };
}

// ─── Admin API (password-gated, matches every other admin function) ─────────

export const getShieldStats = query({
  args: { adminPassword: v.string() },
  handler: async (ctx, args) => {
    // Soft-fail shape — reactive queries must never throw (see adminAuth.ts note).
    if (!(await verifyAdminPassword(args.adminPassword))) {
      return EMPTY_STATS;
    }
    const now = Date.now();
    const blocks = await ctx.db.query("edgeShieldBlocks").collect();
    const active = blocks
      .filter((b) => b.expiresAt > now)
      .sort((a, b) => b.blockedAt - a.blockedAt)
      .slice(0, 50)
      .map((b) => ({
        ip: b.ip,
        kind: b.kind,
        reason: b.reason,
        blockedAt: b.blockedAt,
        expiresAt: b.expiresAt,
        strikes: b.strikes,
      }));

    const events = await ctx.db
      .query("edgeShieldEvents")
      .withIndex("by_at", (q) => q.gte("at", now - EVENT_TTL_MS))
      .order("desc")
      .take(MAX_EVENTS);

    const since24h = now - 24 * 60 * 60_000;
    const recent = await ctx.db
      .query("edgeShieldEvents")
      .withIndex("by_at", (q) => q.gte("at", since24h))
      .collect();
    const totals = {
      blocked: recent.filter((e) => e.action === "blocked").length,
      challenged: recent.filter((e) => e.action === "challenged").length,
    };
    return { activeBlocks: active, events: events.map(shieldEventShape), totals };
  },
});

function shieldEventShape(e: { _id: string; ip: string; action: string; reason: string; detail?: string; at: number }) {
  return { _id: e._id, ip: e.ip, action: e.action, reason: e.reason, detail: e.detail, at: e.at };
}

const EMPTY_STATS = {
  activeBlocks: [] as Array<{
    ip: string;
    kind: string;
    reason: string;
    blockedAt: number;
    expiresAt: number;
    strikes: number;
  }>,
  events: [] as Array<{
    _id: string;
    ip: string;
    action: string;
    reason: string;
    detail?: string;
    at: number;
  }>,
  totals: { blocked: 0, challenged: 0 },
};

/** Manually block an IP (admin hand-picked ban, 30 days). */
export const blockIp = mutation({
  args: { ip: v.string(), adminPassword: v.string(), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (!(await verifyAdminPassword(args.adminPassword))) {
      throw new Error("Unauthorized: admin verification failed.");
    }
    const ip = args.ip.trim().slice(0, 60);
    if (!ip) throw new Error("IP required");
    // Upsert: re-blocking an already-blocked IP refreshes the block instead
    // of stacking duplicate rows (the guard reads by_ip with .first()).
    const existing = await ctx.db
      .query("edgeShieldBlocks")
      .withIndex("by_ip", (q) => q.eq("ip", ip))
      .first();
    const block = {
      kind: "manual" as const,
      reason: args.note?.slice(0, 120) || "manual admin block",
      blockedAt: Date.now(),
      expiresAt: Date.now() + 30 * 24 * 60 * 60_000, // 30 days
    };
    if (existing) {
      await ctx.db.patch(existing._id, { ...block, strikes: existing.strikes });
    } else {
      await ctx.db.insert("edgeShieldBlocks", { ip, ...block, strikes: 1 });
    }
    return { success: true as const };
  },
});

/** Lift a block (e.g. the owner locked themselves out from one IP). */
export const unblockIp = mutation({
  args: { ip: v.string(), adminPassword: v.string() },
  handler: async (ctx, args) => {
    if (!(await verifyAdminPassword(args.adminPassword))) {
      throw new Error("Unauthorized: admin verification failed.");
    }
    const target = args.ip.trim().slice(0, 60);
    const rows = await ctx.db
      .query("edgeShieldBlocks")
      .withIndex("by_ip", (q) => q.eq("ip", target))
      .collect();
    for (const row of rows) {
      await ctx.db.delete(row._id);
    }
    return { removed: rows.length };
  },
});

/** Best-effort challenge logging (fire-and-forget from the HTTP guard). */
export const logChallenge = internalMutation({
  args: { ip: v.string(), reason: v.string() },
  handler: async (ctx, args) => {
    await logEvent(ctx, args.ip, "challenged", args.reason.slice(0, 120));
  },
});

// ─── Housekeeping cron (registered hourly in crons.ts) ──────────────────────

export const cronCleanup = internalMutation({
  handler: async (ctx) => {
    const now = Date.now();
    // Blocks: delete 24h after expiry (grace keeps the strikes memory).
    const blocks = await ctx.db.query("edgeShieldBlocks").collect();
    for (const b of blocks) {
      if (b.expiresAt < now - 24 * 60 * 60_000) {
        await ctx.db.delete(b._id);
      }
    }
    // Counters: drop dead windows, trim live ones to the largest window (1h).
    const counters = await ctx.db.query("edgeShieldCounters").collect();
    for (const c of counters) {
      const live = c.hits.filter((t) => now - t < 60 * 60_000);
      if (live.length === 0) {
        await ctx.db.delete(c._id);
      } else if (live.length !== c.hits.length) {
        await ctx.db.patch(c._id, { hits: live });
      }
    }
    // Auth buckets: drop expired locks and stale hit history.
    const buckets = await ctx.db.query("edgeShieldAuthBuckets").collect();
    for (const row of buckets) {
      const liveHits = row.hits.filter((t) => now - t < 60 * 60_000);
      const lockDead = !row.lockedUntil || row.lockedUntil < now;
      if (lockDead && liveHits.length === 0) {
        await ctx.db.delete(row._id);
      } else if (liveHits.length !== row.hits.length) {
        await ctx.db.patch(row._id, { hits: liveHits });
      }
    }
    // Event feed pruning.
    const cutoff = now - EVENT_TTL_MS;
    const oldEvents = await ctx.db
      .query("edgeShieldEvents")
      .withIndex("by_at", (q) => q.lt("at", cutoff))
      .take(300);
    for (const e of oldEvents) {
      await ctx.db.delete(e._id);
    }
  },
});
