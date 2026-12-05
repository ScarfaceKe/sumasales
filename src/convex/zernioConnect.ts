import { v } from "convex/values";
import {
  internalQuery,
  internalMutation,
  internalAction,
  action,
  mutation,
  query,
  httpAction,
} from "./_generated/server";
import { api as _api, internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as sms.ts / messengerBot.ts / storeAI.ts / igEngagement.ts.
const api = _api as any;
const internal = _internal as any;
import { getAuthUserId } from "@convex-dev/auth/server";
import { resolveTier, premiumGrant } from "./miniAi";
import { publicAppUrl } from "./publicUrl";
import { hasPurchaseIntent } from "./igEngagement";
import {
  isIgnorableComment,
  classifyCommentCase,
  extractKenyanPhoneLoose,
  extractKenyanLocation,
  locationAskInstruction,
  LOCATION_ASK_FROM_REPLY,
  buildHandoffReply,
  buildDmHandoffMessage,
  findMatchingCatalogProduct,
  COMMENT_CONDUCT_RULES,
  MAX_COMMENT_REPLIES,
  HANDOFF_REPLY_NUMBER,
  ignorableReason,
} from "./commentConversation";
import {
  classifyInboundDetailed,
  FIELD_SILENCE_TOKEN,
  buildFieldRelevanceRules,
} from "./relevancePolicy";
import { maybeEscalateReply } from "./escalations";
// COMPULSORY COMMENT REPLY (owner's rule): every comment is answered — the
// deterministic acknowledgement replaces every silence exit in these lanes.
import { buildCommentAcknowledgement } from "./commentReplyPolicy";
import { whatsappLinkFrom } from "./postCopyPolicy";

/** Relevance conduct for zernio lanes: builds the same field rules the
 *  IG/TikTok engines inject, reused inside the conduct block. */
const FIELD_RELEVANCE_CONDUCT = buildFieldRelevanceRules(null);

/**
 * HARVESTED SLANG (P2-1): the approved phrases from the weekly slang
 * harvest, fed into the relevance gate so a Sheng wording the static corpus
 * has never seen still counts as intent instead of silence. Best-effort — a
 * failed read degrades to the static corpus, never to a blocked gate.
 */
async function harvestApprovedPhrases(ctx: any): Promise<string[]> {
  try {
    const phrases = await ctx.runQuery(internal.slangHarvest.approvedPhrases, {});
    return Array.isArray(phrases) ? (phrases as string[]) : [];
  } catch {
    return [];
  }
}

/**
 * DIRECT ZERNIO CONNECT — the dead-simple distributor on-ramp.
 *
 * The old path required every distributor to create their own OpenReply-style
 * account (key → profile → webhook → "Use in OpenReply"): 4 screens. This
 * replaces it with ONE screen: paste your Zernio API key, tick your Instagram
 * accounts, done — Sumasales registers the webhook, arms the campaigns, and
 * runs the whole comment→DM pipeline itself, talking to Zernio's API directly
 * (the same API the OpenReply fork uses).
 *
 * One API key covers ALL Instagram accounts on that Zernio profile, so a
 * distributor with 3 IGs ticks 3 boxes — no second signup, no second key.
 *
 * Zernio endpoints used (mirrors the fork's lib/zernio):
 *   GET  /profiles                          → list profiles
 *   GET  /accounts?profileId=&platform=instagram → IG accounts under a profile
 *   GET  /webhooks/settings                 → list webhooks
 *   POST/PUT /webhooks/settings             → register our webhook
 *   POST /inbox/comments/{postId}/{commentId}/private-reply → keyword DM
 *   POST /inbox/conversations/{recipientId}/messages → AI + follow-up DMs
 *   POST /inbox/comments/{postId}           → public comment reply
 * Callbacks arrive signed with x-zernio-signature (HMAC-SHA256 hex of body).
 */

// ─── Encryption (API keys at rest) ──────────────────────────────────────────

// ─── Crypto helpers (WebCrypto — the default runtime has no node:crypto) ──

function hexToBuf(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function bufToHex(buf: Uint8Array): string {
  return Array.from(buf).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function randomSecretHex(bytes = 32): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return bufToHex(arr);
}

async function aesKey(): Promise<CryptoKey> {
  const hex = process.env.ENCRYPTION_KEY ?? "";
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("ENCRYPTION_KEY must be 64 hex chars");
  return await crypto.subtle.importKey("raw", hexToBuf(hex) as unknown as ArrayBuffer, "AES-GCM", false, ["encrypt", "decrypt"]);
}

/** AES-256-GCM. WebCrypto appends the auth tag to the ciphertext. */
export async function encryptSecret(plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const enc = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as unknown as ArrayBuffer },
    await aesKey(),
    new TextEncoder().encode(plain) as unknown as ArrayBuffer,
  );
  return `${bufToHex(iv)}:${bufToHex(new Uint8Array(enc))}`;
}

export async function decryptSecret(stored: string): Promise<string> {
  const [ivHex, dataHex] = stored.split(":");
  if (!ivHex || !dataHex) throw new Error("Bad encrypted secret");
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: hexToBuf(ivHex) as unknown as ArrayBuffer },
    await aesKey(),
    hexToBuf(dataHex) as unknown as ArrayBuffer,
  );
  return new TextDecoder().decode(plain);
}

/** HMAC-SHA256 hex verification (same scheme as igEngagement.ts). */
export async function verifyZernioHmac(body: string, signature: string, secret: string): Promise<boolean> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret) as unknown as ArrayBuffer,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, enc.encode(body) as unknown as ArrayBuffer);
  const expected = Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return expected === signature.toLowerCase();
}

/** Deterministic SHA-256 hex for Zernio idempotency keys. */
async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input) as unknown as ArrayBuffer);
  return bufToHex(new Uint8Array(digest));
}

// ─── Zernio HTTP client (same base + paths the fork uses) ──────────────────

const ZERNIO_BASE = "https://zernio.com/api/v1";

/**
 * Live plan tier for the like-event lane (the same resolveTier every
 * step of the premium engines re-checks — never cached, never trusted).
 */
async function tierFor(ctx: any, userId: string): Promise<"free" | "basic" | "premium"> {
  try {
    const user = await ctx.runQuery(internal.users.getById, { userId });
    return resolveTier(user ?? {}, Date.now());
  } catch {
    // A failed read must never open a premium lane (fail closed to free).
    return "free";
  }
}

/** Bridge platform string → the like-lead enum, or undefined (skipped). */
function validPlatform(p: string | undefined): "facebook" | "instagram" | "tiktok" | undefined {
  return p === "facebook" || p === "instagram" || p === "tiktok" ? p : undefined;
}

/**
 * True when an error message is one of OUR deliberate plain-language
 * guidance strings (safe to show the user verbatim). Anything else —
 * Zernio's raw error text, HTTP codes, stack details, database errors —
 * must be re-wrapped, never forwarded.
 */
export function isOwnedGuidance(message: string): boolean {
  return message.length <= 300 && !/[<>{};`\\]|\bHTTP\b|\bundefined\b|\bnull\b|\bError:\s/i.test(message);
}

async function zernioRequest<T>({
  apiKey,
  path,
  method = "GET",
  body,
  idempotencyKey,
}: {
  apiKey: string;
  path: string;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
}): Promise<T> {
  if (!path.startsWith("/") || path.startsWith("//")) throw new Error("Invalid Zernio API path");
  const res = await fetch(`${ZERNIO_BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000),
  }).catch(() => {
    throw new Error("Could not reach Zernio (network error). Try again.");
  });
  if (!res.ok) {
    if (res.status === 401) throw new Error("That Zernio API key was rejected. Create an unrestricted, read/write key with Inbox access.");
    if (res.status === 403) throw new Error("Zernio says this key lacks permission — use an unrestricted, read/write key with Inbox access.");
    if (res.status === 429) throw new Error("Zernio is receiving too many requests right now — wait a minute and try again.");
    // Never surface HTTP codes to users — plain language only.
    throw new Error("Zernio didn't complete that request. Check your Zernio account is active, then try again.");
  }
  return (await res.json()) as T;
}

// ─── Dashboard query: connection + accounts for the connect UI ─────────────

export const getMyZernioConnection = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const conns = await ctx.db
      .query("zernioConnections")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const accounts = await ctx.db
      .query("zernioAccounts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    // TWO-KEY read model: main (IG+FB) + extra (TikTok) — the UI shows a
    // connect card per slot. Legacy single-connection data still renders:
    // rows without a slot count as main.
    const bySlot = (slot: "main" | "extra") =>
      conns.find((r) => (r.slot ?? "main") === slot) ?? null;
    const accountsOf = (slot: "main" | "extra") => {
      const c = bySlot(slot);
      return c ? accounts.filter((a) => a.connectionId === c._id) : [];
    };
    const shape = (c: typeof conns[number] | null, slot: "main" | "extra") =>
      !c
        ? null
        : {
            connectionId: c._id,
            slot,
            webhookReady: !!c.webhookId,
            accounts: accountsOf(slot)
              .map((a) => ({
                id: a._id,
                zernioAccountId: a.zernioAccountId,
                platform: a.platform,
                username: a.username,
                displayName: a.displayName,
                isActive: a.isActive,
              }))
              .sort((x, y) => x.username.localeCompare(y.username)),
          };
    return {
      main: shape(bySlot("main"), "main"),
      extra: shape(bySlot("extra"), "extra"),
      // Legacy fields: anything still reading the old shape sees the main
      // slot, exactly like before.
      connectionId: bySlot("main")?._id ?? null,
      webhookReady: bySlot("main") ? !!bySlot("main")!.webhookId : false,
      accounts: accountsOf("main")
        .map((a) => ({
          id: a._id,
          zernioAccountId: a.zernioAccountId,
          platform: a.platform,
          username: a.username,
          displayName: a.displayName,
          isActive: a.isActive,
        }))
        .sort((x, y) => x.username.localeCompare(y.username)),
    };
  },
});

/** Platforms Sumasales runs through the Zernio lane. */
type ZernioPlatform = "instagram" | "facebook" | "tiktok";

/**
 * TIKTOK = PREMIUM-ONLY (owner's rule, enforced server-side).
 *
 * Trial and basic NEVER count — only an active, PAID premium subscription
 * opens TikTok (the exact same single source of truth as the online store:
 * storeAI.getStoreAccess.unlocked). Checked twice:
 *   1. here, at connect time — the tick is refused outright, and
 *   2. per webhook event + per scheduled publish, live — so downgrading,
 *      expiry, or a stale client can never smuggle a TikTok account through.
 */
// ─── TIKTOK DAILY POST QUOTA (owner's new paywall model) ─────────────────────
// Basic: 1 TikTok post/day. Premium OR Inner Circle member: 3/day. Checked
// live before every publish, so downgrading tightens the limit immediately.
// Basic users keep a taste of TikTok; upgrading triples the daily output.

export const TIKTOK_DAILY_LIMIT_FREE = 1;
export const TIKTOK_DAILY_LIMIT_PREMIUM = 3;

function utcDayKey(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

async function tiktokLimitFor(ctx: any, userId: any): Promise<number> {
  const user = await ctx.db.get(userId);
  if (premiumGrant(user)) return TIKTOK_DAILY_LIMIT_PREMIUM;
  const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId });
  return access?.unlocked ? TIKTOK_DAILY_LIMIT_PREMIUM : TIKTOK_DAILY_LIMIT_FREE;
}

/** CONSUME one post from today's quota. Throws when the day is used up. */
export const _consumeTiktokQuota = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const limit = await tiktokLimitFor(ctx, args.userId);
    const day = utcDayKey();
    const row = await ctx.db
      .query("tiktokUsage")
      .withIndex("by_user_day", (q) => q.eq("userId", args.userId).eq("day", day))
      .first();
    const used = row?.used ?? 0;
    if (used >= limit) {
      throw new Error(
        `TikTok daily limit reached (${used}/${limit} posts today). ${
          limit === TIKTOK_DAILY_LIMIT_FREE
            ? "Basic plans post once a day on TikTok — Premium posts 3x a day."
            : "Your next TikTok post goes out tomorrow."
        }`,
      );
    }
    if (row) {
      await ctx.db.patch(row._id, { used: used + 1 });
    } else {
      await ctx.db.insert("tiktokUsage", { userId: args.userId, day, used: 1 });
    }
    return { used: used + 1, limit };
  },
});

/**
 * GIVE BACK one reservation when a post published on NO transport.
 *
 * `_consumeTiktokQuota` reserves before either lane is tried so the native
 * fallback can never bypass the limit. But a reservation that never becomes a
 * published post is just a slot stolen from the same day's schedule: premium
 * is 3 quota against 3 plan slots, so a single network failure at 09:00 would
 * leave 13:00 or 16:00 unable to post. Refunding on total failure keeps the
 * invariant that matters — `used` equals POSTS ACTUALLY PUBLISHED, so the
 * limit still caps output at `limit` while never capping the schedule.
 */
export const _refundTiktokQuota = internalMutation({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const day = utcDayKey();
    const row = await ctx.db
      .query("tiktokUsage")
      .withIndex("by_user_day", (q) => q.eq("userId", args.userId).eq("day", day))
      .first();
    // No row / nothing used → nothing to give back. Floor at zero: a refund
    // for a post that was never reserved must not open a slot below 0.
    if (!row || (row.used ?? 0) <= 0) return { refunded: false, used: row?.used ?? 0 };
    await ctx.db.patch(row._id, { used: row.used - 1 });
    return { refunded: true, used: row.used - 1 };
  },
});

/** Public query for the UI: TikTok posts left today + the plan limit. */
export const getTiktokQuota = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const user = await ctx.db.get(userId);
    const isMember = premiumGrant(user);
    let premium = isMember;
    if (!premium) {
      const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId });
      premium = !!access?.unlocked;
    }
    const limit = isMember || premium ? TIKTOK_DAILY_LIMIT_PREMIUM : TIKTOK_DAILY_LIMIT_FREE;
    const day = utcDayKey();
    const row = await ctx.db
      .query("tiktokUsage")
      .withIndex("by_user_day", (q) => q.eq("userId", userId).eq("day", day))
      .first();
    return {
      limit,
      used: row?.used ?? 0,
      remaining: Math.max(0, limit - (row?.used ?? 0)),
      resetsAt: Math.floor(Date.now() / 86_400_000) * 86_400_000 + 86_400_000,
    };
  },
});

/**
 * Discover the accounts under every profile on this key, for one platform.
 * Zernio's accounts API is multi-platform — the platform filter just scopes
 * which accounts come back (instagram, facebook, ...).
 */
async function fetchZernioAccounts(
  apiKey: string,
  platform: ZernioPlatform,
): Promise<{ zernioAccountId: string; platformUserId: string; username: string; displayName: string | null }[]> {
  type Profiles = { profiles: { _id: string; name: string }[] };
  const profiles = (await zernioRequest<Profiles>({ apiKey, path: "/profiles" })).profiles;
  const accounts: { zernioAccountId: string; platformUserId: string; username: string; displayName: string | null }[] = [];
  for (const profile of profiles) {
    type Accounts = { accounts: { _id: string; platform: string; platformUserId?: string; username: string; displayName?: string | null; isActive?: boolean }[] };
    try {
      const data = await zernioRequest<Accounts>({
        apiKey,
        path: `/accounts?profileId=${encodeURIComponent(profile._id)}&platform=${platform}`,
      });
      for (const a of data.accounts ?? []) {
        if (a.platform !== platform || a.isActive === false || !a.platformUserId) continue;
        if (accounts.some((x) => x.zernioAccountId === a._id)) continue;
        accounts.push({
          zernioAccountId: a._id,
          platformUserId: a.platformUserId,
          username: a.username,
          displayName: a.displayName ?? null,
        });
      }
    } catch {
      // A profile without accounts on this platform errors — skip, not fatal.
    }
  }
  return accounts;
}

// ─── Step 1: paste API key → see your Instagram + Facebook accounts ─────────

export const startConnect = action({
  // TWO-KEY ARCHITECTURE: the same distributor runs 3 platforms on 2
  // legitimate Zernio keys. slot="main" connects Instagram + Facebook;
  // slot="extra" connects TikTok. Each Zernio account stays within its own
  // 2-accounts-per-key limit — nothing is bypassed, nothing to ban.
  args: {
    apiKey: v.string(),
    slot: v.optional(v.union(v.literal("main"), v.literal("extra"))),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const slot = args.slot ?? "main";

    const trimmed = args.apiKey.trim();
    // FORMAT GATE: a Zernio API key is a compact token — letters, digits,
    // underscore, hyphen only. Any other character (spaces, quotes, HTML,
    // shell metacharacters, unicode tricks) is a junk/forged input, refused
    // before it ever touches Zernio or our database.
    if (trimmed.length < 16 || trimmed.length > 128) {
      throw new Error("That doesn't look like a Zernio API key. Copy it fresh from Zernio → API Keys.");
    }
    if (!/^[A-Za-z0-9_-]+$/.test(trimmed)) {
      throw new Error(
        "That key contains characters a Zernio API key never has. Copy the exact key from Zernio → API Keys — no spaces, quotes, or edits.",
      );
    }

    // Validate the key by listing profiles (cheap, needs full-scope key).
    type Profiles = { profiles: { _id: string; name: string }[] };
    let profiles: Profiles["profiles"];
    try {
      profiles = (await zernioRequest<Profiles>({ apiKey: trimmed, path: "/profiles" })).profiles;
    } catch (err) {
      // Re-wrap: only OUR plain-language messages pass through — Zernio's
      // raw error text (or anything unexpected) becomes a friendly one.
      throw new Error(
        err instanceof Error && isOwnedGuidance(err.message)
          ? err.message
          : "That key didn't work. Copy it fresh from Zernio → API Keys (unrestricted, read/write) and try again.",
      );
    }
    if (!profiles || profiles.length === 0) {
      throw new Error("No Zernio profiles on this key — create a profile in Zernio first.");
    }

    // ─── ANTI-BAN GUARD (owner's rule: no silly mistakes get anyone banned) ───
    // A Zernio key must NEVER be used as both a main and an extra key — that
    // would stack 3+ accounts on one Zernio account and trip Zernio's
    // per-account limits. The key is fingerprinted (salted hash — the
    // plaintext is never stored or displayed); reuse is refused with a clear
    // explanation so the distributor fixes it in seconds.
    const fingerprint = await sha256Hex(`zkey:${trimmed}`);
    const otherSlot = slot === "main" ? "extra" : "main";
    const other = await ctx.runQuery(internal.zernioConnect._getMyConnection, { slot: otherSlot });
    if (other && other.keyFingerprint === fingerprint) {
      throw new Error(
        `This is already your ${otherSlot.toUpperCase()} key (connected to ${
          otherSlot === "main" ? "Instagram + Facebook" : "TikTok"
        }). Zernio accounts have per-account limits, so each key needs its own Zernio account — sign up at Zernio with your SECOND email and paste that key here.`,
      );
    }

    // Each slot only ever discovers the platforms it is FOR — a key is never
    // even shown accounts outside its role, so a mistake can't happen.
    const platforms: ZernioPlatform[] = slot === "main" ? ["instagram", "facebook"] : ["tiktok"];
    const fetched = await Promise.all(platforms.map((p) => fetchZernioAccounts(trimmed, p)));
    const accounts = fetched.flatMap((rows, i) => rows.map((a) => ({ ...a, platform: platforms[i] })));

    // ─── PLATFORM-PROOF GATE (owner's rule: only LEGIT slot keys get in) ───
    // Zernio itself must confirm this key has real, ACTIVE accounts on the
    // slot's platform(s). A valid Zernio key with no IG/FB accounts cannot
    // occupy slot 1; no TikTok account cannot occupy slot 2. Nothing gets
    // stored for a slot it doesn't truly serve.
    if (accounts.length === 0) {
      const expected = slot === "main"
        ? "Instagram or Facebook"
        : "TikTok";
      throw new Error(
        `This key has no ${expected} account connected to it in Zernio, so it can't be used as a ${slot === "main" ? "Key 1 (Instagram + Facebook)" : "Key 2 (TikTok)"} key. Connect the account in Zernio first (it's free), then paste the key here.`,
      );
    }
    // Store/refresh the slot's connection now (key validated + platform-proven).
    const existing = await ctx.runQuery(internal.zernioConnect._getMyConnection, { slot });
    let connectionId: string;
    const webhookSecret = randomSecretHex(32);
    try {
      if (existing) {
        connectionId = existing._id;
        await ctx.runMutation(internal.zernioConnect._updateConnection, {
          connectionId,
          apiKeyEncrypted: await encryptSecret(trimmed),
          webhookSecret,
          keyFingerprint: fingerprint,
        });
      } else {
        connectionId = await ctx.runMutation(internal.zernioConnect._createConnection, {
          userId: userId as any,
          apiKeyEncrypted: await encryptSecret(trimmed),
          webhookSecret,
          slot,
          keyFingerprint: fingerprint,
        });
      }
    } catch (err) {
      // The classic cause is a missing/misconfigured ENCRYPTION_KEY — without
      // it the API key cannot be stored and every connect attempt 500s with
      // an opaque "Server Error". Surface the real fix to the distributor.
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("ENCRYPTION_KEY")) {
        throw new Error(
          "Setup incomplete: the system's ENCRYPTION_KEY is missing. Ask the admin to add it in Settings → Environment, then try again.",
        );
      }
      throw err;
    }

    const known = await ctx.runQuery(internal.zernioConnect._listAccountRows, { connectionId });
    return {
      connectionId,
      accounts: accounts.map((a) => ({
        ...a,
        connected: known.some((k: { zernioAccountId: string; isActive: boolean }) => k.zernioAccountId === a.zernioAccountId && k.isActive),
      })),
    };
  },
});

// ─── Step 2: tick accounts → webhook armed + campaigns provisioned ─────────

export const connectAccounts = action({
  args: { connectionId: v.id("zernioConnections"), zernioAccountIds: v.array(v.string()) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const conn = await ctx.runQuery(internal.zernioConnect._getConnection, { connectionId: args.connectionId });
    if (!conn || conn.userId !== userId) throw new Error("Connection not found");
    const apiKey = await decryptSecret(conn.apiKeyEncrypted);
    const slot = (conn.slot ?? "main") as "main" | "extra";

    // Discover metadata for the selected Zernio account ids — ONLY on the
    // platforms this slot is for (main=IG+FB, extra=TikTok). A key can never
    // connect an account outside its role, so over-connecting is impossible.
    const slotPlatforms: ZernioPlatform[] = slot === "main" ? ["instagram", "facebook"] : ["tiktok"];
    const fetched = await Promise.all(slotPlatforms.map((p) => fetchZernioAccounts(apiKey, p)));
    const wanted = new Map<
      string,
      { zernioAccountId: string; platformUserId: string; username: string; displayName: string | null; platform: ZernioPlatform }
    >();
    for (const [i, platform] of slotPlatforms.entries()) {
      for (const a of fetched[i]) {
        if (args.zernioAccountIds.includes(a.zernioAccountId)) {
          wanted.set(a.zernioAccountId, { ...a, platform });
        }
      }
    }

    // ─── MANDATORY TIKTOK RULE (owner's new model) ───
    // The paywall is the QUOTA, not the connection: basic plans get 1 TikTok
    // post/day, premium plans and Inner Circle members get 3/day. Anyone can
    // CONNECT TikTok on their extra key; the webhook + publish lanes enforce
    // the daily limit live, so the upgrade pressure is always visible.
    // (Legacy "KES 1,000 third-platform add-on" rule retired.)
    if (slot === "extra") {
      const isMember = await ctx.runQuery(internal.innerCircle._isInnerCircleMember, { userId });
      const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId });
      if (isMember) {
        // Nothing to check at connect time — the daily quota is enforced per post.
      } else if (!access?.unlocked) {
        // Basic plan: allowed, with the 1-post/day quota live from day one.
        console.log("[zernio-connect] basic plan connected TikTok — quota 1 post/day");
      } else {
        console.log("[zernio-connect] premium connected TikTok — quota 3 posts/day");
      }
    }

    // Register/refresh our webhook with Zernio once per connection.
    const webhookUrl = `${process.env.CONVEX_SITE_URL ?? ""}/zernio/webhook/${conn._id}`;
    if (!webhookUrl.startsWith("https://")) throw new Error("CONVEX_SITE_URL must be set (https) to receive Zernio callbacks.");
    type Webhooks = { webhooks: { _id: string; url: string }[] };
    const webhooks = (await zernioRequest<Webhooks>({ apiKey, path: "/webhooks/settings" })).webhooks;
    const whBody = {
      name: "Sumasales",
      url: webhookUrl,
      secret: conn.webhookSecret,
      events: ["comment.received", "message.received", "message.read"],
      isActive: true,
    };
    const existingWh = webhooks.find((w) => w._id === conn.webhookId) ?? webhooks.find((w) => w.url === webhookUrl);
    let webhookId: string;
    if (existingWh) {
      await zernioRequest({ apiKey, path: "/webhooks/settings", method: "PUT", body: { ...whBody, _id: existingWh._id } });
      webhookId = existingWh._id;
    } else {
      const created = await zernioRequest<{ webhook: { _id: string } }>({ apiKey, path: "/webhooks/settings", method: "POST", body: whBody });
      webhookId = created.webhook._id;
    }
    await ctx.runMutation(internal.zernioConnect._setWebhookId, { connectionId: conn._id, webhookId });

    // Persist account rows for the ticked accounts.
    for (const account of wanted.values()) {
      // ANY-platform account upsert (instagram | facebook | tiktok) — the
      // original _upsertAccount validator rejected "tiktok", breaking connects.
      await ctx.runMutation(internal.zernioAccounts._upsertAccountAny, {
        userId: userId as any,
        connectionId: conn._id,
        zernioAccountId: account.zernioAccountId,
        platformUserId: account.platformUserId,
        platform: account.platform,
        username: account.username,
        displayName: account.displayName ?? undefined,
        isActive: true,
      });
    }
    // Deactivate any previously-connected accounts the user unticked.
    const rows = await ctx.runQuery(internal.zernioConnect._listAccountRows, { connectionId: conn._id });
    for (const row of rows) {
      if (row.isActive && !args.zernioAccountIds.includes(row.zernioAccountId)) {
        await ctx.runMutation(internal.zernioConnect._deactivateAccount, { accountId: row._id });
      }
    }

    // Arm every active account (plan gating is applied live per comment).
    const active = rows.filter((r: { isActive: boolean }) => r.isActive);
    for (const row of active) {
      await ctx.runMutation(internal.zernioConnect._armAccount, {
        connectionId: conn._id,
        zernioAccountId: row.zernioAccountId,
      });
    }

    // INSTANT SCHEDULE: these platforms just came online for this distributor.
    // The planner skips platforms that aren't connected, so run their
    // scheduling NOW — their first auto-post lands at TODAY's next scheduled
    // slot (or tomorrow morning if today's are gone), not at the next sweep.
    // Guarded like every other trigger: scheduling must never fail a
    // connection that already succeeded.
    try {
      await ctx.scheduler.runAfter(0, internal.postPlanner.planPage, {
        onlyUserId: userId as any,
      });
    } catch (schedError) {
      console.error("instant post scheduling failed:", schedError);
    }

    // THE WELCOME RULE (owner's, forever): a platform just came online for a
    // distributor with products picked — their immediate welcome post is
    // scheduled here if it's still outstanding (the ledger makes it
    // once-per-platform forever). Guarded like the trigger above.
    try {
      await ctx.scheduler.runAfter(0, internal.welcomePosts.ensureUserSweep, {
        userId,
      });
    } catch (welcomeError) {
      console.error("welcome post scheduling failed:", welcomeError);
    }

    // TRIAL AUTO-START (owner's rule, server-side): if products are already
    // chosen, connecting this account finishes onboarding. The client hook
    // starts it immediately with real signals when the page is open; this
    // delayed call is the closed-tab safety net, and the core is idempotent
    // so the two can never double-start.
    try {
      await ctx.scheduler.runAfter(45_000, internal.subscriptions._autoStartTrial, {
        userId,
      });
    } catch (trialError) {
      console.error("trial auto-start scheduling failed:", trialError);
    }

    return { connected: active.length, armed: active.length };
  },
});

export const disconnectZernio = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const conn = await ctx.db
      .query("zernioConnections")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .first();
    if (!conn) return { ok: true };
    const accounts = await ctx.db
      .query("zernioAccounts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const a of accounts) await ctx.db.delete(a._id);
    await ctx.db.delete(conn._id);
    return { ok: true };
  },
});

// ─── Webhook: Zernio → Sumasales (comments + DMs) ──────────────────────────

type ZernioEnvelope = {
  id: string;
  event: string;
  account: { id: string; platform: string };
  comment?: { id: string; platformPostId: string; text: string; author: { id: string; username?: string } };
  message?: { platformMessageId: string; direction: string; text: string | null; sender: { id: string } };
  // LIKE EVENT (premium Like-to-Customer engine): a like on a post the
  // system published. Facebook delivers this today (Page reactions);
  // Instagram and TikTok bridges deliver it whenever their lane supports
  // it — the route below accepts the platform the account says it is.
  like?: { platformPostId: string; liker: { id: string; username?: string } };
};

export const zernioWebhook = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const connectionId = url.pathname.split("/").pop() ?? "";
  const conn = await ctx.runQuery(internal.zernioConnect._getConnection, { connectionId });
  if (!conn) {
    console.error(`[zernio-webhook] DROP unknown-connection id=${connectionId}`);
    return new Response(JSON.stringify({ error: "Unknown connection" }), { status: 404 });
  }

  const raw = await request.text();
  const signature = request.headers.get("x-zernio-signature") ?? "";
  const valid = await verifyZernioHmac(raw, signature, conn.webhookSecret);
  if (!valid) {
    console.error(`[zernio-webhook] DROP invalid-signature conn=${connectionId} (re-connect the account to refresh the secret)`);
    return new Response(JSON.stringify({ error: "Invalid signature" }), { status: 401 });
  }

  let payload: ZernioEnvelope;
  try {
    payload = JSON.parse(raw);
  } catch {
    console.error(`[zernio-webhook] DROP bad-json conn=${connectionId}`);
    return new Response(JSON.stringify({ error: "Bad JSON" }), { status: 400 });
  }
  console.log(`[zernio-webhook] IN event=${payload.event} account=${payload.account?.id ?? "?"} platform=${payload.account?.platform ?? "?"}`);
  // Acknowledge fast; process heavy work async (Zernio retries on 5xx).
  const eventId = await ctx.runMutation(internal.zernioConnect._queueEvent, {
    connectionId,
    payload: JSON.stringify(payload),
  });
  await ctx.scheduler.runAfter(0, internal.zernioConnect._processQueuedEvent, { eventId });
  return new Response(JSON.stringify({ ok: true }), { headers: { "Content-Type": "application/json" } });
});

export const _queueEvent = internalMutation({
  args: { connectionId: v.id("zernioConnections"), payload: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db.insert("zernioEvents", { connectionId: args.connectionId, payload: args.payload, createdAt: Date.now() });
  },
});

export const _deleteEvent = internalMutation({
  args: { eventId: v.id("zernioEvents") },
  handler: async (ctx, args) => {
    await ctx.db.delete(args.eventId);
  },
});

export const _getEvent = internalQuery({
  args: { eventId: v.id("zernioEvents") },
  handler: async (ctx, args) => await ctx.db.get(args.eventId),
});

export const _resolveAccount = internalQuery({
  args: { connectionId: v.id("zernioConnections"), zernioAccountId: v.string() },
  handler: async (ctx, args) => {
    return (
      (await ctx.db
        .query("zernioAccounts")
        .withIndex("by_account", (q) => q.eq("connectionId", args.connectionId).eq("zernioAccountId", args.zernioAccountId))
        .first()) ?? null
    );
  },
});

/**
 * The comment pipeline — runs in action context so it can call the AI engine
 * and the Zernio senders while persisting through mutations.
 */
export const _processQueuedEvent = internalAction({
  args: { eventId: v.id("zernioEvents") },
  handler: async (ctx, args) => {
    const row = await ctx.runQuery(internal.zernioConnect._getEvent, { eventId: args.eventId });
    if (!row) return { ok: false };
    await ctx.runMutation(internal.zernioConnect._deleteEvent, { eventId: args.eventId });

    let payload: ZernioEnvelope;
    try {
      payload = JSON.parse(row.payload) as ZernioEnvelope;
    } catch {
      return { ok: false };
    }
    const account = await ctx.runQuery(internal.zernioConnect._resolveAccount, {
      connectionId: row.connectionId,
      zernioAccountId: payload.account?.id ?? "",
    });
    if (!account || !account.isActive) {
      console.log(`[zernio-pipeline] SKIP event=${payload.event} reason=account_not_active zernioAccountId=${payload.account?.id ?? "?"}`);
      return { ok: true, ignored: "account_not_active" };
    }

    // TIKTOK via Zernio — the PREMIUM-ONLY lane (owner's rule). The gate is
    // re-checked LIVE on every event, so downgrading after connecting closes
    // the lane immediately: expiry, plan change, or a stale client can never
    // keep it running. Trial and basic never pass this gate.
    // ─── LIVE GATES (every event, every platform) ───
    // 1) MASTER-KEY approval: master-profile accounts only engage once the
    //    owner approved the member's claim (claim_not_approved otherwise).
    // 2) 2-PLATFORM RULE: a capped account (3rd platform without the KES
    //    1,000/30-day add-on) never engages — inner-circle members only.
    // 3) TIKTOK = premium-only (inner-circle members exempt — master-key lane).
    if (account.claimStatus === "pending" || account.claimStatus === "rejected") {
      console.log(`[zernio-pipeline] SKIP event=${payload.event} reason=claim_${account.claimStatus ?? "unset"} zernioAccountId=${account.zernioAccountId}`);
      return { ok: true, ignored: "claim_not_approved" };
    }
    // TIKTOK: no premium gate at all — the QUOTA is the paywall. Replies to
    // comments on TikTok posts are free (they cost nothing and make money);
    // only scheduled PUBLISHING consumes the daily quota (basic 1/day,
    // premium or Inner Circle 3/day) — checked in _publishTikTokPost.

    // LIKE EVENT (owner's Like-to-Customer rule): every like on a post the
    // SYSTEM published becomes a like-lead row — the per-day DM cadence and
    // the one follow-up live in likeLeads. Facebook is the platform whose
    // official lane delivers these; Instagram and TikTok run the SAME route
    // the moment a connected bridge emits the event. Premium-only: the like
    // DM engine gates live at send time, but the lead rows for a plan whose
    // tier does not include the benefit never exist in the first place.
    if (payload.event === "like.received" && payload.like && account.userId) {
      const tier = await tierFor(ctx, account.userId);
      if (tier === "premium") {
        const owned = await ctx.runQuery(internal.posts.systemPostByPlatformId, {
          userId: account.userId,
          platformPostId: payload.like.platformPostId,
        });
        if (owned) {
          // TikTok platform rule: the account's lane feeds it; enum widened.
          await ctx.runMutation(internal.likeLeadsStore._recordLiker, {
            userId: account.userId,
            likerId: payload.like.liker.id,
            likerName: payload.like.liker.username ?? null,
            postId: owned.postId,
            productName: owned.productName,
            platform: validPlatform(account.platform),
          });
        } else {
          console.log(`[zernio-pipeline] SKIP like reason=not_a_system_post platformPostId=${payload.like.platformPostId}`);
        }
      }
      return { ok: true };
    }

    if (account.platform === "tiktok") {
      // MANDATORY RULE: the AI only watches its own work — comments on any
      // post the SYSTEM did not publish are ignored, forever.
      if (payload.event === "comment.received" && payload.comment) {
        const owned = await ctx.runQuery(internal.posts.isSystemPost, {
          userId: account.userId,
          platformPostId: payload.comment.platformPostId,
        });
        if (!owned) {
          console.log(
            `[zernio-pipeline] SKIP comment reason=not_a_system_post platformPostId=${payload.comment.platformPostId} — only posts Sumasales published are watched.`,
          );
          return { ok: true, ignored: "not_a_system_post" };
        }

        await ctx.runAction(internal.zernioConnect._processTiktokComment, {
          userId: account.userId,
          connectionId: row.connectionId,
          // REAL TikTok account id — the fbFollowUps DM transport resolves
          // the Zernio connection by matching this id (a synthetic id could
          // never match, silently killing TikTok follow-ups).
          pageId: account.platformUserId,
          commentId: payload.comment.id,
          postId: payload.comment.platformPostId,
          text: payload.comment.text,
          commenterId: payload.comment.author.id,
          commenterName: payload.comment.author.username ?? payload.comment.author.id,
        });
      }
      return { ok: true };
    }

    // CUSTOMER DM REPLY HANDLER (message.received) — all three platforms.
    // A customer DM is a LIVE human conversation: a shared phone flips the
    // thread to converted (Case A) and every pending follow-up (IG + FB)
    // cancels so the AI never talks over the customer. Outgoing echoes of the
    // bot's own messages are ignored entirely.
    if (
      payload.event === "message.received" &&
      payload.message &&
      payload.message.direction === "incoming"
    ) {
      // LIKE-LEAD REPLY BRAIN first: if the sender is a known liker lead
      // (they answered the premium Like-to-Customer DM), its own rules own
      // the conversation — refusal respected, no-guess flagging, smart flip.
      // account.userId is OPTIONAL (inner-circle master-key rows have no
      // owning member) — skip the brain for those rather than failing the
      // validator and killing the whole DM pipeline.
      if (account.userId) {
        const likerHandled = await ctx.runAction(internal.likeLeads.processLikerReply, {
          userId: account.userId,
          senderId: payload.message.sender.id,
          text: payload.message.text ?? "",
          senderName: (payload.message.sender as any)?.username ?? undefined,
        });
        if (likerHandled?.handled) {
          return { ok: true, ignored: "liker_lead_conversation" };
        }
      }
      await ctx.runAction(internal.zernioAccounts._processIncomingDm, {
        userId: account.userId,
        senderId: payload.message.sender.id,
        text: payload.message.text ?? "",
      });
    }

    // FACEBOOK via Zernio — the review-free scale lane. Route to the same
    // AI brain as the native Facebook pipeline, delivered through Zernio.
    // If the page is ALSO connected natively, the native webhook owns it —
    // skip here so the customer never gets double replies.
    if (account.platform === "facebook") {
      const native = await ctx.runQuery(api.socialConnections.getAccountByPageId, {
        pageId: account.platformUserId,
      });
      if (native) {
        console.log(`[zernio-pipeline] SKIP event=${payload.event} reason=native_pipeline_owns_page page=${account.platformUserId}`);
        return { ok: true, ignored: "handled_by_native_pipeline" };
      }

      if (payload.event === "comment.received" && payload.comment) {
        // MANDATORY RULE: the AI only watches its own work. Comments on any
        // post the SYSTEM did not publish are ignored — forever.
        const owned = await ctx.runQuery(internal.posts.isSystemPost, {
          userId: account.userId,
          platformPostId: payload.comment.platformPostId,
        });
        if (!owned) {
          console.log(`[zernio-pipeline] SKIP comment reason=not_a_system_post platformPostId=${payload.comment.platformPostId} — only posts Sumasales published are watched.`);
          return { ok: true, ignored: "not_a_system_post" };
        }

        await ctx.runAction(internal.zernioConnect._processFbComment, {
          userId: account.userId,
          connectionId: row.connectionId,
          accountId: account.zernioAccountId,
          pageId: account.platformUserId,
          commentId: payload.comment.id,
          postId: payload.comment.platformPostId,
          text: payload.comment.text,
          commenterId: payload.comment.author.id,
          commenterName: payload.comment.author.username ?? payload.comment.author.id,
        });
      }
      return { ok: true };
    }

    if (payload.event === "comment.received" && payload.comment) {
      // MANDATORY RULE (Instagram): reply only on posts the system published.
      const owned = await ctx.runQuery(internal.posts.isSystemPost, {
        userId: account.userId,
        platformPostId: payload.comment.platformPostId,
      });
      if (!owned) {
        console.log(`[zernio-pipeline] SKIP comment reason=not_a_system_post platformPostId=${payload.comment.platformPostId} — only posts Sumasales published are watched.`);
        return { ok: true, ignored: "not_a_system_post" };
      }

      await ctx.runAction(internal.zernioConnect._processComment, {
        userId: account.userId,
        connectionId: row.connectionId,
        accountId: account.zernioAccountId,
        commentId: payload.comment.id,
        postId: payload.comment.platformPostId,
        text: payload.comment.text,
        commenterId: payload.comment.author.id,
        commenterName: payload.comment.author.username ?? payload.comment.author.id,
      });
    }
    return { ok: true };
  },
});

export const _processComment = internalAction({
  args: {
    userId: v.id("users"),
    connectionId: v.id("zernioConnections"),
    // Zernio account id — REQUIRED on every outbound inbox write.
    accountId: v.string(),
    commentId: v.string(),
    postId: v.string(),
    text: v.string(),
    commenterId: v.string(),
    commenterName: v.string(),
  },
  handler: async (ctx, args) => {
    const campaigns = await ctx.runQuery(internal.storeAI._getKeywordCampaigns, { userId: args.userId });
    if (!campaigns) {
      console.log(`[zernio-pipeline] SKIP comment reason=no_campaigns — engagement needs a plan (basic/premium or trial) AND a store with selected products + WhatsApp number. Set both up, then new comments reply automatically.`);
      return { ok: true, ignored: "no_campaigns" as const };
    }

    // ─── CONVERSATION ENGINE GATE ───────────────────────────────────────────
    // A real seller ignores trolls, spam, competitors and "this is AI" bait.
    // Ignored comments get NO reply and NEVER increment the reply counter.
    const convThread0 = await ctx.runQuery(internal.igEngagement._getThread, {
      userId: args.userId,
      commenterId: args.commenterId,
    });
    const aiRepliesSoFar = convThread0?.aiReplyCount ?? 0;
    if (isIgnorableComment(args.text)) {
      // The 6th reply is the DM handoff — it ALWAYS goes out, because the
      // commenter may still be waiting after the 5th AI reply.
      if (aiRepliesSoFar >= MAX_COMMENT_REPLIES && !convThread0?.lastDmAt) {
        const best = campaigns.items[0];
        if (best) {
          const waLink0 = (campaigns as any).whatsappLink ?? "";
          await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
            connectionId: args.connectionId,
            accountId: args.accountId,
            postId: args.postId,
            commentId: args.commentId,
            message: buildHandoffReply(args.commenterName.split(" ")[0], best.productName),
          });
          await ctx.runAction(internal.zernioConnect._sendZernioPrivateReply, {
            connectionId: args.connectionId,
            accountId: args.accountId,
            postId: args.postId,
            commentId: args.commentId,
            message: buildDmHandoffMessage({
              first: args.commenterName.split(" ")[0],
              product: best.productName,
              waLink: waLink0,
              storeUrl: null,
              alreadyAskedPhone: !!(convThread0?.phoneAskedAt || convThread0?.phone),
            }),
          });
          if (convThread0) {
            await ctx.runMutation(internal.commentThreadOps._markDmHandoff, {
              threadId: convThread0._id,
              phoneAsked: !convThread0.phoneAskedAt && !convThread0.phone,
            });
          }
          return { ok: true, handoff: true };
        }
      }
      console.log(`[comment-engine] IGNORED comment (case D) from ${args.commenterId}: "${args.text.slice(0, 60)}"`);
      // P1-8 — silence is logged with its reason code, per platform and
      // language, so a Case-D false positive is visible instead of silent.
      // COMPULSORY REPLY (owner's rule): a case-D comment is answered with the
      // deterministic acknowledgement instead of silence. Audit records it as
      // answered, keeping the reason code.
      try {
        await ctx.runMutation(internal.silenceAudit.recordVerdict, {
          userId: args.userId,
          platform: "instagram",
          text: args.text,
          silenced: false,
          source: "compulsory_ack",
          reason: ignorableReason(args.text) ?? "unknown",
          commenterId: args.commenterId,
          commenterName: args.commenterName,
        });
      } catch {
        // audit must never break the reply lane
      }
      await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        message: buildCommentAcknowledgement({
          message: args.text,
          kind: "off_topic",
          productName: convThread0?.productName,
          // REAL chat link from the distributor's own numbers — every ack is
          // a chance for a genuine WhatsApp conversation, not a dead end.
          whatsappLink: (campaigns as any).whatsappLink,
        }),
      });
      return { ok: true, acked: "case_d" as const };
    }

    const norm = normalizeKeyword(args.text);

    // 1) Keyword match (product names, price-ask words, catalog words).
    let match: (typeof campaigns.items)[number] | null = null;
    for (const item of campaigns.items) {
      for (const kw of item.keywords) {
        const k = normalizeKeyword(kw);
        if (k.length >= 3 && (norm.includes(k) || k.split(" ").every((w) => norm.includes(w)))) {
          match = item;
          break;
        }
      }
      if (match) break;
    }

    const thread = await ctx.runQuery(internal.igEngagement._getThread, {
      userId: args.userId,
      commenterId: args.commenterId,
    });
    const now = Date.now();

    if (match) {
      // ANTI-SPAM BRAIN: at most one keyword DM per commenter per 24h across
      // ALL campaigns (per-product weekly cap handled by the cooldown). A
      // person who comments on 20 posts gets at most one DM — never 20.
      const lastDmAt = thread?.lastDmAt ?? 0;
      const withinCooldown = now - lastDmAt < 24 * 60 * 60 * 1000;
      if (thread && withinCooldown) {
        // Already DMed recently — keep the conversation warm publicly instead.
        await ctx.runAction(internal.zernioConnect._aiPublicReply, { ...args });
        return { ok: true, deduped: true };
      }

      // Public "check your DM" + private keyword DM via Zernio.
      await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        message: match.publicReply,
      });
      await ctx.runAction(internal.zernioConnect._sendZernioPrivateReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        message: match.dmMessage,
      });

      // Track the thread + lead so the AI pipeline and reports see it.
      if (thread) {
        await ctx.runMutation(internal.zernioConnect._updateThreadDmTracking, {
          threadId: thread._id,
          campaignKey: match.key,
          dmSentCount: (thread.dmSentCount ?? 0) + 1,
          lastDmAt: now,
        });
      } else {
        await ctx.runMutation(internal.igEngagement._createThread, {
          userId: args.userId,
          commenterId: args.commenterId,
          commenterName: args.commenterName,
          productName: match.productName,
          stage: "asked_price",
          interestScore: 55,
          lastAiReply: match.dmMessage.slice(0, 200),
          messages: [{ role: "customer" as const, message: args.text, timestamp: now }],
          campaignKey: match.key,
          status: "active" as const,
        });
      }
      await ctx.runMutation(internal.igEngagement._upsertLead, {
        userId: args.userId,
        commenterId: args.commenterId,
        commenterName: args.commenterName,
        productName: match.productName,
        message: args.text,
        interestScore: 55,
        stage: "asked_price",
      });

      // Schedule the follow-up sequence (day+1/+3/+7) — cancelled automatically
      // if they convert (share a number) before then.
      await ctx.scheduler.runAfter(0, internal.followUps.scheduleForCommenter, {
        userId: args.userId,
        commenterId: args.commenterId,
        commenterName: args.commenterName,
      });
      try {
        await ctx.runMutation(internal.silenceAudit.recordVerdict, {
          userId: args.userId,
          platform: "instagram",
          text: args.text,
          silenced: false,
          source: "relevance",
          commenterId: args.commenterId,
          commenterName: args.commenterName,
        });
      } catch {
        // audit must never break the reply lane
      }
      return { ok: true, keywordDm: true };
    }

    // 2) No keyword hit, but the comment CLEARLY wants the product ("nataka",
    // "i want it", "how do I get it"…) → intent DM: the featured campaign's
    // full DM (plan links included), then the AI takes over the conversation.
    // Same 24h anti-spam gate as keyword DMs — one DM per commenter per day,
    // no matter how many posts they comment on.
    if (hasPurchaseIntent(args.text)) {
      const best = campaigns.items[0];
      if (best) {
        const lastDmAt = thread?.lastDmAt ?? 0;
        const withinCooldown = now - lastDmAt < 24 * 60 * 60 * 1000;
        if (thread && withinCooldown) {
          await ctx.runAction(internal.zernioConnect._aiPublicReply, { ...args });
          return { ok: true, deduped: true };
        }
        await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
          connectionId: args.connectionId,
          accountId: args.accountId,
          postId: args.postId,
          commentId: args.commentId,
          message: best.publicReply,
        });
        await ctx.runAction(internal.zernioConnect._sendZernioPrivateReply, {
          connectionId: args.connectionId,
          accountId: args.accountId,
          postId: args.postId,
          commentId: args.commentId,
          message: best.dmMessage,
        });
        if (thread) {
          await ctx.runMutation(internal.zernioConnect._updateThreadDmTracking, {
            threadId: thread._id,
            campaignKey: best.key,
            dmSentCount: (thread.dmSentCount ?? 0) + 1,
            lastDmAt: now,
          });
        } else {
          await ctx.runMutation(internal.igEngagement._createThread, {
            userId: args.userId,
            commenterId: args.commenterId,
            commenterName: args.commenterName,
            productName: best.productName,
            stage: "asked_price",
            interestScore: 65,
            lastAiReply: best.dmMessage.slice(0, 200),
            messages: [{ role: "customer" as const, message: args.text, timestamp: now }],
            campaignKey: best.key,
            status: "active" as const,
          });
        }
        await ctx.runMutation(internal.igEngagement._upsertLead, {
          userId: args.userId,
          commenterId: args.commenterId,
          commenterName: args.commenterName,
          productName: best.productName,
          message: args.text,
          interestScore: 65,
          stage: "asked_price",
        });
        await ctx.scheduler.runAfter(0, internal.followUps.scheduleForCommenter, {
          userId: args.userId,
          commenterId: args.commenterId,
          commenterName: args.commenterName,
        });
        try {
          await ctx.runMutation(internal.silenceAudit.recordVerdict, {
            userId: args.userId,
            platform: "instagram",
            text: args.text,
            silenced: false,
            source: "relevance",
            commenterId: args.commenterId,
            commenterName: args.commenterName,
          });
        } catch {
          // audit must never break the reply lane
        }
        return { ok: true, intentDm: true };
      }
    }

    // 3) No keyword, no clear purchase intent → the EQ engine sweet-talks
    // (public reply) and quietly scores the thread for the next round.
    await ctx.runAction(internal.zernioConnect._aiPublicReply, { ...args });
    return { ok: true, ai: true };
  },
});

/** EQ-engine public reply for any comment that didn't hit a keyword. */
export const _aiPublicReply = internalAction({
  args: {
    userId: v.id("users"),
    connectionId: v.id("zernioConnections"),
    // Zernio account id — REQUIRED on every outbound inbox write.
    accountId: v.string(),
    commentId: v.string(),
    postId: v.string(),
    text: v.string(),
    commenterId: v.string(),
    commenterName: v.string(),
  },
  handler: async (ctx, args) => {
    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: args.userId });
    const thread = await ctx.runQuery(internal.igEngagement._getThread, {
      userId: args.userId,
      commenterId: args.commenterId,
    });
    // The distributor's REAL chat link, resolved once per reply. Off-topic
    // acks carry it so a curious commenter has a live door into WhatsApp —
    // and a local "0722…" number is normalised, never shipped as a dead link.
    let realWaLink: string | null = null;
    try {
      const ackStore = await ctx.runQuery(internal.igEngagement._getStoreByUser, {
        userId: args.userId,
      });
      const ackOwner = await ctx.runQuery(internal.users.getById, { userId: args.userId });
      realWaLink = whatsappLinkFrom(
        ackStore?.whatsappNumber,
        (ackOwner as { whatsappNumber?: string } | null)?.whatsappNumber,
      );
    } catch {
      // optional — an ack without a link still answers the comment
    }
    const history = [
      ...((thread?.messages ?? []) as { role: "customer" | "ai"; message: string; timestamp: number }[]),
      { role: "customer" as const, message: args.text, timestamp: Date.now() },
    ];
    const replyNumber = (thread?.aiReplyCount ?? 0) + 1;

    // ═══ OWNER'S RELEVANCE RULE — deterministic field silence ═══
    // Unrelated comments ("I love you", "it's AI made", "it's fake", spam,
    // small talk) get NO AI reply and NO send. The comment is still stored in
    // the thread history so a relevant follow-up keeps its context.
    try {
      let catalogNames: string[] = [];
      try {
        const catalog = await ctx.runQuery(api.products.list);
        catalogNames = (catalog ?? []).map((p: any) => p.name as string);
      } catch {
        // best-effort
      }
      const verdict = classifyInboundDetailed(args.text, {
        catalogProductNames: catalogNames,
        hasProductContext: !!thread?.productName,
        hasAnyPriorCustomerMessage: ((thread?.messages ?? []) as { role: string }[]).some(
          (m) => m.role === "customer",
        ),
        extraSlangPhrases: await harvestApprovedPhrases(ctx),
      });
      // Only a clearly relevant message is answered: greetings and off-topic
      // noise alike stay silent on the field lane.
      if (verdict.verdict !== "relevant") {
        if (thread) {
          await ctx.runMutation(internal.commentThreadOps._recordCustomerMessage, {
            threadId: thread._id,
            message: args.text,
          });
        }
        // COMPULSORY REPLY (owner's rule): off-topic skips the AI, not the
        // customer — the deterministic ack goes out and is audited as answered.
        await ctx.runMutation(internal.silenceAudit.recordVerdict, {
          userId: args.userId,
          platform: "instagram",
          text: args.text,
          silenced: false,
          source: "compulsory_ack",
          reason: verdict.reason,
          commenterId: args.commenterId,
          commenterName: args.commenterName,
        });
        await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
          connectionId: args.connectionId,
          accountId: args.accountId,
          postId: args.postId,
          commentId: args.commentId,
          message: buildCommentAcknowledgement({
            message: args.text,
            kind: "off_topic",
            productName: thread?.productName,
            whatsappLink: realWaLink,
          }),
        });
        return { ok: true, acked: "off_topic" as const };
      }
      await ctx.runMutation(internal.silenceAudit.recordVerdict, {
        userId: args.userId,
        platform: "instagram",
        text: args.text,
        silenced: false,
        source: "relevance",
        commenterId: args.commenterId,
        commenterName: args.commenterName,
      });
    } catch {
      // Gate failure must never break the lane — the AI prompt layer still applies.
    }

    // REPLY BUDGET (owner's rule): at most 5 public AI replies. Reply #6 is
    // the DM handoff — public conversation moves to DM with an immediate DM
    // carrying the plan-tier links. After the handoff: silence (the ball is
    // in their court — a 7th+ public reply would read as bot spam).
    if (replyNumber > HANDOFF_REPLY_NUMBER && thread?.lastDmAt) {
      // COMPULSORY REPLY (owner's rule): after the DM handoff the public
      // conversation is closed, but the comment still gets a short pointer to
      // the inbox — never silence.
      await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        message: buildCommentAcknowledgement({
          message: args.text,
          kind: "post_handoff",
          productName: thread?.productName,
        }),
      });
      return { ok: true, acked: "post_handoff" as const };
    }
    if (replyNumber === HANDOFF_REPLY_NUMBER && !thread?.lastDmAt) {
      const tier: "premium" | "basic" = access?.unlocked ? "premium" : "basic";
      const store = await ctx.runQuery(internal.igEngagement._getStoreByUser, { userId: args.userId });
      const waLink = whatsappLinkFrom(store?.whatsappNumber) ?? "";
      const storeUrl = tier === "premium" && store?.storeSlug ? `${publicAppUrl()}/store/${store.storeSlug}` : null;
      const product = thread?.productName ?? "the product";
      const first = args.commenterName.split(" ")[0];
      await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        message: buildHandoffReply(first, product),
      });
      await ctx.runAction(internal.zernioConnect._sendZernioPrivateReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        // ASK-ONCE: the phone ask rides the handoff DM only when the number
        // was never asked (and never shared) on this thread.
        message: buildDmHandoffMessage({
          first,
          product,
          waLink,
          storeUrl,
          alreadyAskedPhone: !!(thread?.phoneAskedAt || thread?.phone),
        }),
      });
      if (thread) {
        await ctx.runMutation(internal.commentThreadOps._markDmHandoff, {
          threadId: thread._id,
          phoneAsked: !thread.phoneAskedAt && !thread.phone,
        });
      }
      await ctx.scheduler.runAfter(0, internal.followUps.scheduleForCommenter, {
        userId: args.userId,
        commenterId: args.commenterId,
        commenterName: args.commenterName,
      });
      return { ok: true, handoff: true };
    }

    // Conversation case (A hot buyer / B curious / C vague) + voluntary phone
    // capture. The case biases the score: hot buyers are never under-scored,
    // vague reactors never rise into the follow-up range.
    const convCase = classifyCommentCase(args.text);
    const baseScore = thread?.interestScore ?? 0;
    const currentScore =
      convCase === "a_hot_buyer" ? Math.max(baseScore, 60)
      : convCase === "c_vague" ? Math.min(baseScore, 35)
      : baseScore;

    // Case 4 (screening recommendation) + MANDATORY IDENTITY: fetch the
    // distributor's own screening price AND their signup name — the AI
    // answers to that name on the field and never says it's an AI.
    let screeningFeeIg: string | undefined;
    let ownerNameIg: string | undefined;
    try {
      const ownerIg = await ctx.runQuery(internal.users.getById, { userId: args.userId });
      screeningFeeIg = ownerIg?.screeningFee ?? undefined;
      ownerNameIg = ownerIg?.name ?? undefined;
    } catch {
      // optional
    }

    const ai = await ctx.runAction(internal.igEngagement._generateReply, {
      userId: args.userId,
      ownerName: ownerNameIg,
      commenterName: args.commenterName,
      productName: thread?.productName ?? null,
      stage: thread?.stage ?? null,
      currentScore,
      history,
      storeUnlocked: !!access?.unlocked,
      // ASK-ONCE RULE: the location ask is injected exactly once per thread.
      // After the first ask (stamped at record time), every later reply gets
      // the NEVER-ASK-AGAIN instruction instead.
      conductRules: COMMENT_CONDUCT_RULES +
        "\n" + FIELD_RELEVANCE_CONDUCT + "\n" +
        locationAskInstruction(replyNumber, !!(thread?.locationAskedAt || thread?.location)),
      // Case 4: the distributor's OWN screening price, stated verbatim.
      screeningFee: screeningFeeIg,
    });
    // Defense in depth: public replies never carry links for non-premium.
    // OWNER'S SILENCE RULE: a [NO_REPLY] answer is NEVER sent as text —
    // the customer gets nothing (sentinel can't leak to Instagram).
    const scrubbedReply = access?.unlocked ? ai.reply : ai.reply.replace(/https?:\/\/\S+/gi, "");
    const finalReply = scrubbedReply === FIELD_SILENCE_TOKEN ? "" : scrubbedReply;
    if (finalReply === "") {
      // COMPULSORY REPLY (owner's rule): the sentinel never ships, but the
      // customer is still owed an answer — the deterministic ack goes out.
      await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        message: buildCommentAcknowledgement({
          message: args.text,
          kind: "ai_refused",
          productName: thread?.productName,
        }),
      });
      return { ok: true, acked: "ai_refused" as const };
    }

    const fullHistory = [
      ...history,
      { role: "ai" as const, message: finalReply, timestamp: Date.now() },
    ];
    // CROSS-PRODUCT detection: match the commenter's own words against the
    // distributor's catalog (thread product stays when nothing matches).
    let catalogNames: { name: string }[] = [];
    try {
      const catalog = await ctx.runQuery(api.products.list);
      catalogNames = (catalog ?? []).map((p: any) => ({ name: p.name }));
    } catch {
      // Catalog read is best-effort; cross-product just stays off.
    }
    const crossProduct = findMatchingCatalogProduct(
      args.text,
      catalogNames,
    ) ?? thread?.productName ?? null;
    if (thread) {
      await ctx.runMutation(internal.igEngagement._updateThread, {
        threadId: thread._id,
        stage: ai.stage,
        interestScore: ai.interestScore,
        lastAiReply: finalReply,
        messages: fullHistory,
        status: "active",
      });
      // CROSS-PRODUCT RULE: the commenter arrived on product X's post but the
      // catalog matched their own words to product Y — the thread now carries
      // Y, so later DMs, follow-ups and digest rows name the RIGHT product.
      if (thread.productName !== crossProduct && crossProduct) {
        await ctx.runMutation(internal.commentThreadOps._patchProduct, {
          threadId: thread._id,
          productName: crossProduct,
        });
      }
    } else {
      await ctx.runMutation(internal.igEngagement._createThread, {
        userId: args.userId,
        commenterId: args.commenterId,
        commenterName: args.commenterName,
        stage: ai.stage,
        interestScore: ai.interestScore,
        lastAiReply: finalReply,
        messages: fullHistory,
        status: "active",
      });
    }
    await ctx.runMutation(internal.igEngagement._upsertLead, {
      userId: args.userId,
      commenterId: args.commenterId,
      commenterName: args.commenterName,
      productName: crossProduct,
      message: args.text,
      interestScore: ai.interestScore,
      stage: ai.stage,
      // Contact info captured so far lands on the lead → the 3-hour digest
      // shows name + product + location + phone, never "not provided".
      ...(thread?.location ? { location: thread.location } : {}),
      ...(thread?.phone ? { phone: thread.phone } : {}),
    });
    await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
      connectionId: args.connectionId,
      accountId: args.accountId,
      postId: args.postId,
      commentId: args.commentId,
      message: finalReply,
    });

    // Conversation bookkeeping: reply count, ask-once stamp, location capture.
    if (thread) {
      // The location ask SHIPS with reply LOCATION_ASK_FROM_REPLY (3): stamp
      // it here so no later reply ever asks again (owner's ask-once rule).
      await ctx.runMutation(internal.commentThreadOps._recordAiReply, {
        threadId: thread._id,
        locationAsked: replyNumber >= LOCATION_ASK_FROM_REPLY,
      });
      const loc = extractKenyanLocation(args.text);
      if (loc) await ctx.runMutation(internal.commentThreadOps._setThreadLocation, { threadId: thread._id, location: loc });
    }
    // A phone number posted voluntarily in the comments still counts: capture
    // it, flip the thread to converted (Case A) and cancel pending follow-ups
    // — the distributor is now closing personally.
    const publicPhone = extractKenyanPhoneLoose(args.text);
    if (publicPhone) {
      await ctx.runMutation(internal.zernioAccounts._updateThreadByCommenter, {
        userId: args.userId,
        commenterId: args.commenterId,
        phone: publicPhone,
        status: "converted",
      });
      await ctx.runMutation(internal.followUps.cancelForCommenter, { userId: args.userId, commenterId: args.commenterId });
    }
    return { ok: true };
  },
});

/**
 * TikTok comment brain (Zernio lane) — ONE AI brain for every platform: it
 * reuses the exact Facebook pipeline (detectIntent + generateAutoReply: full
 * product recommender, dosage, cautions, screening fee, Swahili/Sheng),
 * delivered through Zernio's transport. Only ever reached AFTER the live
 * premium gate has passed, so premium-only is structurally guaranteed.
 */
export const _processTiktokComment = internalAction({
  args: {
    userId: v.id("users"),
    connectionId: v.id("zernioConnections"),
    // Zernio account id — REQUIRED on every outbound inbox write.
    accountId: v.string(),
    // The REAL TikTok account id — fbFollowUps._sendOne matches this to the
    // tiktok zernioAccounts row to find the DM transport for follow-ups.
    pageId: v.string(),
    commentId: v.string(),
    postId: v.string(),
    text: v.string(),
    commenterId: v.string(),
    commenterName: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.runAction(internal.zernioConnect._processFbComment, {
      ...args,
      // The follow-up sender routes through the Zernio DM transport using
      // this id (no native page token exists on this lane — same pattern as
      // the Zernio Facebook lane).
      // REAL TikTok account id — fbFollowUps._sendOne resolves the Zernio DM
      // transport by matching this id; a synthetic id could never match,
      // which silently killed every TikTok follow-up DM.
      pageId: args.pageId,
      platform: "tiktok" as const,
    });
    return { ok: true };
  },
});

/**
 * FACEBOOK comment brain (Zernio lane) — the same AI the native Facebook
 * pipeline uses (detectIntent + generateAutoReply: full product recommender,
 * dosage, cautions, screening fee, Swahili/Sheng) delivered through Zernio's
 * transport. Public comment reply always; hot leads (interested+) also get a
 * private reply-to-comment DM where the distributor closes the sale.
 */
export const _processFbComment = internalAction({
  args: {
    userId: v.id("users"),
    connectionId: v.id("zernioConnections"),
    accountId: v.string(),
    pageId: v.string(),
    commentId: v.string(),
    postId: v.string(),
    text: v.string(),
    commenterId: v.string(),
    commenterName: v.string(),
    // TikTok reuses this brain — the originating platform rides along so
    // leads and follow-ups are labeled correctly (default facebook).
    platform: v.optional(v.union(v.literal("facebook"), v.literal("tiktok"))),
  },
  handler: async (ctx, args) => {
    // PLAN GATE — the engagement policy hangs entirely off the distributor's
    // tier (user's spec):
    //   free    → page stays SILENT. Scheduled posts still publish, but zero
    //             auto-replies and zero DMs ever leave the account.
    //   basic   → AI comment replies + WhatsApp-link DMs. No store link.
    //   premium → everything, PLUS the online store link sent alongside the
    //             WhatsApp link so the customer picks either.
    // An active 7-day trial counts as basic ("trial_basic_only").
    const access = await ctx.runQuery(internal.storeAI.getStoreAccess, { userId: args.userId });
    const tier: "free" | "basic" | "premium" = access?.unlocked
      ? "premium"
      : access?.reason === "trial_basic_only" || access?.plan === "basic"
        ? "basic"
        : "free";
    if (tier === "free") {
      console.log(`[zernio-pipeline] SKIP comment reason=free_plan_silent (posting only — upgrade to basic/premium for auto-replies)`);
      return { ok: true, ignored: "free_plan_silent" as const };
    }

    // ─── CONVERSATION ENGINE GATE (same rules as Instagram — parity) ────────
    // Trolls, spam, competitors and "this is AI" bait get total silence.
    const fbThread = await ctx.runQuery(internal.igEngagement._getThread, {
      userId: args.userId,
      commenterId: args.commenterId,
    });
    if (isIgnorableComment(args.text)) {
      // Reply #6 is the DM handoff — it always goes out even on an otherwise
      // ignorable comment, because the commenter may still be waiting.
      if ((fbThread?.aiReplyCount ?? 0) >= MAX_COMMENT_REPLIES && !fbThread?.lastDmAt) {
        const firstH = args.commenterName.split(" ")[0];
        const productH = fbThread?.productName ?? "the product";
        const storeH0 = await ctx.runQuery(internal.igEngagement._getStoreByUser, { userId: args.userId });
        const waH0 = whatsappLinkFrom(storeH0?.whatsappNumber) ?? "";
        await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
          connectionId: args.connectionId,
          accountId: args.accountId,
          postId: args.postId,
          commentId: args.commentId,
          message: buildHandoffReply(firstH, productH),
        });
        await ctx.runAction(internal.zernioConnect._sendZernioPrivateReply, {
          connectionId: args.connectionId,
          accountId: args.accountId,
          postId: args.postId,
          commentId: args.commentId,
          message: buildDmHandoffMessage({
            first: firstH,
            product: productH,
            waLink: waH0,
            storeUrl: null,
            alreadyAskedPhone: !!(fbThread?.phoneAskedAt || fbThread?.phone),
          }),
        });
        if (fbThread) {
          await ctx.runMutation(internal.commentThreadOps._markDmHandoff, {
            threadId: fbThread._id,
            phoneAsked: !fbThread.phoneAskedAt && !fbThread.phone,
          });
        }
        return { ok: true, handoff: true };
      }
      // COMPULSORY REPLY (owner's rule): case-D comments are answered with the
      // deterministic acknowledgement — the audit records it as answered.
      try {
        await ctx.runMutation(internal.silenceAudit.recordVerdict, {
          userId: args.userId,
          platform: args.platform ?? "facebook",
          text: args.text,
          silenced: false,
          source: "compulsory_ack",
          reason: ignorableReason(args.text) ?? "unknown",
          commenterId: args.commenterId,
          commenterName: args.commenterName,
        });
      } catch {
        // audit must never break the reply lane
      }
      await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        message: buildCommentAcknowledgement({ message: args.text, kind: "off_topic" }),
      });
      return { ok: true, acked: "case_d" as const };
    }

    // ═══ OWNER'S RELEVANCE RULE (parity — P1-13) ══════════════════════════
    // The native Facebook pipeline (facebookActions) runs this gate before
    // generating a reply; this Zernio lane used to skip it, so the same
    // comment could get an answer from one bridge and silence from the other.
    // Deterministic, no AI spend, and logged like every other silence (P1-8).
    try {
      const fbPriorCustomer = ((fbThread?.messages ?? []) as { role: string }[]).some(
        (m) => m.role === "customer",
      );
      let fbCatalogNames: string[] = [];
      try {
        const fbCatalog = await ctx.runQuery(api.products.list);
        fbCatalogNames = (fbCatalog ?? []).map((p: any) => p.name as string);
      } catch {
        // catalog read is best-effort — the intent words still carry the gate
      }
      const rel = classifyInboundDetailed(args.text, {
        catalogProductNames: fbCatalogNames,
        hasProductContext: true, // the comment sits ON one of our product posts
        hasAnyPriorCustomerMessage: fbPriorCustomer,
        extraSlangPhrases: await harvestApprovedPhrases(ctx),
      });
      if (rel.verdict !== "relevant") {
        // COMPULSORY REPLY (owner's rule): off-topic skips the AI, not the
        // customer — ack goes out, audit records it as answered.
        await ctx.runMutation(internal.silenceAudit.recordVerdict, {
          userId: args.userId,
          platform: args.platform ?? "facebook",
          text: args.text,
          silenced: false,
          source: "compulsory_ack",
          reason: rel.reason,
          commenterId: args.commenterId,
          commenterName: args.commenterName,
        });
        await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
          connectionId: args.connectionId,
          accountId: args.accountId,
          postId: args.postId,
          commentId: args.commentId,
          message: buildCommentAcknowledgement({
            message: args.text,
            kind: "off_topic",
            productName: fbThread?.productName,
          }),
        });
        return { ok: true, acked: "off_topic" as const };
      }
      await ctx.runMutation(internal.silenceAudit.recordVerdict, {
        userId: args.userId,
        platform: args.platform ?? "facebook",
        text: args.text,
        silenced: false,
        source: "relevance",
        commenterId: args.commenterId,
        commenterName: args.commenterName,
      });
    } catch {
      // Gate failure must never break the lane — the AI prompt layer still applies.
    }

    // REPLY BUDGET: at most 5 public AI replies — reply #6 is the DM handoff
    // (public invite + immediate DM with plan links), then silence. Never a
    // 7th public reply: that is exactly what a bot does and this is a human.
    if ((fbThread?.aiReplyCount ?? 0) >= HANDOFF_REPLY_NUMBER && fbThread?.lastDmAt) {
      // COMPULSORY REPLY (owner's rule): the public budget is spent, but the
      // comment is still answered — a short pointer to the DM.
      await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        message: buildCommentAcknowledgement({
          message: args.text,
          kind: "post_handoff",
          productName: fbThread?.productName,
        }),
      });
      return { ok: true, acked: "post_handoff" as const };
    }
    // Auto-replies are ALWAYS ON by design — engagement is gated purely by
    // the plan (free = silent; trial/basic/premium = engaged). There is no
    // user-facing toggle anywhere. The WhatsApp link comes from the store
    // (the distributor's registered number), not from a settings row.
    //
    // Screening fee (distributor-set, shown when the situation is severe).
    let screeningFee: string | undefined;
    try {
      const owner = await ctx.runQuery(internal.users.getById, { userId: args.userId });
      screeningFee = owner?.screeningFee ?? undefined;
    } catch {
      // optional
    }
    const storeForLinks = await ctx.runQuery(internal.igEngagement._getStoreByUser, { userId: args.userId });
    const whatsappLink = whatsappLinkFrom(storeForLinks?.whatsappNumber) ?? "";

    // Reply #6 = DM handoff (placed here: needs whatsappLink + store link).
    if ((fbThread?.aiReplyCount ?? 0) === MAX_COMMENT_REPLIES && !fbThread?.lastDmAt) {
      const firstH = args.commenterName.split(" ")[0];
      const productH = fbThread?.productName ?? "the product";
      const storeH = tier === "premium" && storeForLinks?.storeSlug ? `${publicAppUrl()}/store/${storeForLinks.storeSlug}` : null;
      await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        message: buildHandoffReply(firstH, productH),
      });
      await ctx.runAction(internal.zernioConnect._sendZernioPrivateReply, {
        connectionId: args.connectionId,
        accountId: args.accountId,
        postId: args.postId,
        commentId: args.commentId,
        message: buildDmHandoffMessage({
          first: firstH,
          product: productH,
          waLink: whatsappLink,
          storeUrl: storeH,
          alreadyAskedPhone: !!(fbThread?.phoneAskedAt || fbThread?.phone),
        }),
      });
      if (fbThread) {
        await ctx.runMutation(internal.commentThreadOps._markDmHandoff, {
          threadId: fbThread._id,
          phoneAsked: !fbThread.phoneAskedAt && !fbThread.phone,
        });
      }
      try {
        await ctx.runMutation(internal.fbFollowUps.scheduleForCommenter, {
          userId: args.userId,
          commenterId: args.commenterId,
          commenterName: args.commenterName,
          pageId: args.pageId,
          stage: "asked_price",
          productName: fbThread?.productName,
          interestScore: 70,
        });
      } catch {
        // non-fatal
      }
      return { ok: true, handoff: true };
    }

    // Catalog + intent detection (the product recommender's brain).
    let allProducts: any[] = [];
    let intentResult: any = null;
    try {
      allProducts = await ctx.runQuery(api.products.list);
      // Owner-attributed internal variant — this session-less webhook
      // would otherwise bill the detection to SYSTEM instead of the
      // distributor whose connection received the comment.
      intentResult = await ctx.runAction(internal.ai._detectIntentForOwner, {
        userId: args.userId,
        customerMessage: args.text,
        platform: "facebook",
        products: allProducts.map((p: any) => ({
          name: p.name,
          category: p.category,
          description: p.description,
          benefits: p.benefits,
        })),
      });
    } catch {
      // Intent failure is non-fatal — the auto-reply still fires.
    }

    // Generate the reply (catalog knowledge, dosage, cautions, language-matched).
    // INTERNAL owner-attributed variant: this webhook runs WITHOUT a user
    // session, so the public action would bill the AI spend to SYSTEM. The
    // connection owner's budget (args.userId) must pay — like every other
    // server reply pipeline (facebookActions does the same).
    const autoReply = await ctx.runAction(internal.ai._generateAutoReplyForOwner, {
      userId: args.userId,
      customerMessage: args.text,
      platform: "facebook",
      whatsappLink,
      screeningFee,
      // PRODUCT ANCHOR (P0-4): WHICH product this thread is about — the intent
      // brain's recommendation first, the thread's own product as fallback.
      productName: intentResult?.recommendedProduct || fbThread?.productName || undefined,
      // THE THREAD'S LANGUAGE (P2-1): the whole conversation decides the
      // reply language, not just the message being answered.
      conversationHistory: (fbThread?.messages ?? []).map((m: { role: "customer" | "ai"; message: string }) => ({
        role: m.role,
        message: m.message,
      })),
      products: allProducts.map((p: any) => ({
        name: p.name,
        category: p.category,
        description: p.description,
        benefits: p.benefits,
        usage: p.usage || "",
        faqs: p.frequentlyAskedQuestions || [],
      })),
    });

    // ESCALATION DETECTION (P0-2 → P3 contract): the Zernio Facebook brain is
    // a reply lane like any other — a price/dose question the catalog cannot
    // answer is flagged to the distributor (digest + Monday report), never
    // answered with a guess and never lost.
    await maybeEscalateReply({
      ctx,
      userId: args.userId,
      platform: "facebook",
      customerMessage: args.text,
      reply: autoReply,
      productName: intentResult?.recommendedProduct || fbThread?.productName || null,
      commenterId: args.commenterId,
      commenterName: args.commenterName,
    });

    // Public reply under the comment (via Zernio).
    await ctx.runAction(internal.zernioConnect._sendZernioCommentReply, {
      connectionId: args.connectionId,
      accountId: args.accountId,
      postId: args.postId,
      commentId: args.commentId,
      message: autoReply,
    });

    // Conversation bookkeeping (same engine as Instagram): reply count for
    // the 5-reply budget + location capture for the WhatsApp digest.
    const locFb = extractKenyanLocation(args.text);
    if (fbThread) {
      await ctx.runMutation(internal.commentThreadOps._recordAiReply, { threadId: fbThread._id });
      if (locFb) await ctx.runMutation(internal.commentThreadOps._setThreadLocation, { threadId: fbThread._id, location: locFb });
      // CROSS-PRODUCT RULE (owner's rule): if the AI recommended a different
      // product than the thread was about (commenter on product X's post,
      // wants product Y), the thread now follows product Y — every later DM,
      // follow-up and digest row carries the RIGHT product.
      if (intentResult?.recommendedProduct && intentResult.recommendedProduct !== fbThread.productName) {
        await ctx.runMutation(internal.commentThreadOps._patchProduct, {
          threadId: fbThread._id,
          productName: intentResult.recommendedProduct,
        });
      }
    } else {
      await ctx.runMutation(internal.igEngagement._createThread, {
        userId: args.userId,
        commenterId: args.commenterId,
        commenterName: args.commenterName,
        productName: intentResult?.recommendedProduct || undefined,
        stage: "asked_price",
        interestScore: 55,
        lastAiReply: autoReply.slice(0, 200),
        messages: [
          { role: "customer" as const, message: args.text, timestamp: Date.now() },
          { role: "ai" as const, message: autoReply.slice(0, 300), timestamp: Date.now() },
        ],
        status: "active" as const,
      });
    }

    // ─── THE 300-EQ DM ENGINE ───────────────────────────────────────────────
    // A DM is earned, not automatic. Three gates, in order:
    //
    // GATE 1 — BUYING SIGNAL. Only commenters showing purchase intent get a
    // DM (price ask, "how do I get it", ready-to-buy words, EN/Swahili/Sheng).
    // A curious "does it work?" gets the public reply only — chasing them
    // privately reads as spam.
    //
    // GATE 2 — ANTI-SPAM LEDGER. One purchase-DM per commenter per product
    // EVER, plus at most 2 DMs per commenter per 24h across all posts. A
    // person commenting on 20 posts gets at most 2 DMs, not 20.
    //
    // GATE 3 — STAGE-AWARE COPY. The DM answers where they stand (their LAST
    // question), never a generic blast:
    //   asked price   → "here's where to get it" + links
    //   asked how     → "explained above — want one reserved?" + links
    //   side effects  → reassurance + links, zero pressure
    //   used before   → "good to see you back" + links
    //
    // LINKS BY PLAN: basic → WhatsApp link only. Premium → WhatsApp AND the
    // online store link so the customer picks either. (The public comment
    // reply already carried the full product recommendation.)
    const intentRank = ["none", "curious", "interested", "ready", "converted"].indexOf(
      intentResult?.intent || "none",
    );
    const textLower = args.text.toLowerCase();
    const askedPrice =
      intentRank >= 3 ||
      /\b(price|bei|how much|ngapi|pesa|cost|buy|order|purchase|nununue|nitakupatie|ghali|get it|nitaipata|nitanunua|delivery|inauzwa)\b/.test(textLower) ||
      /\b(bei gani|ni ngapi|nimekata|doza|till|payload|damn)\b/.test(textLower);
    // Super-smart intent floor: ANY phrase (Swahili/Sheng/English) that shows
    // they want the product fires the DM path even when the AI classifies
    // low — the AI remains the ceiling, this is the never-miss floor.
    const wantsIt = askedPrice || intentRank >= 2 || hasPurchaseIntent(args.text);

    // Gate 2 — consult the ledger BEFORE any DM.
    let dmAllowed = false;
    if (wantsIt) {
      const gate = await ctx.runMutation(internal.zernioConnect._checkDmLedger, {
        userId: args.userId,
        commenterId: args.commenterId,
        productName: intentResult?.recommendedProduct || null,
      });
      dmAllowed = gate.allowed;
    }

    if (dmAllowed) {
      // Gate 3 — stage-aware copy answering their LAST question.
      const stage =
        /\b(side.?effect|madhara|athari|safe|pregnan|mimba|mtoto|child)\b/.test(textLower)
          ? "side_effects"
          : /\b(how|work|kazi|use|tumia|dosage|doza|take)\b/.test(textLower)
            ? "how_it_works"
            : askedPrice
              ? "price"
              : "general";
      const first = args.commenterName.split(" ")[0];
      const product = intentResult?.recommendedProduct || "the product";
      // No usable number → ask them to reply with one; never a dead wa.me tap.
      const waLink = whatsappLink || "reply here with your number and I'll call you";
      const storeUrl = tier === "premium" && storeForLinks?.storeSlug ? `${publicAppUrl()}/store/${storeForLinks.storeSlug}` : null;

      const dmByStage: Record<string, string> = {
        price:
          `${first}, saw your comment 🙌 ${product} iko — unalipa delivery ikifika (pay on delivery). ` +
          `Order kwa WhatsApp: ${waLink}` +
          (storeUrl ? `\n🛒 Ama online, delivered to your door: ${storeUrl}` : ""),
        how_it_works:
          `${first}, I explained how ${product} works up here ☝️ — short version: consistent use, real results. ` +
          `Nikupatie moja? WhatsApp: ${waLink}` +
          (storeUrl ? `\n🛒 Or order online: ${storeUrl}` : ""),
        side_effects:
          `${first}, great question — ${product} ni natural, and the full cautions are up here ☝️. ` +
          `If that sounds good, let's continue on WhatsApp: ${waLink}` +
          (storeUrl ? `\n🛒 Or browse the store: ${storeUrl}` : ""),
        general:
          `${first}, saw your comment 🙌 I replied above with the details. When you're ready — WhatsApp: ${waLink}` +
          (storeUrl ? `\n🛒 Ama online store: ${storeUrl}` : ""),
      };
      const dm = (dmByStage[stage] ?? dmByStage.general).slice(0, 640);
      try {
        await ctx.runAction(internal.zernioConnect._sendZernioPrivateReply, {
          connectionId: args.connectionId,
          accountId: args.accountId,
          postId: args.postId,
          commentId: args.commentId,
          message: dm,
        });
        await ctx.runMutation(internal.zernioConnect._recordDmLedger, {
          userId: args.userId,
          commenterId: args.commenterId,
          productName: intentResult?.recommendedProduct || null,
        });
      } catch {
        // DM failure is non-fatal (commenter may have DMs off).
      }
    }

    // Case A/B/C classification → schedule Case-C follow-ups. For Zernio
    // pages we pass the Zernio account's platform id as pageId so the
    // follow-up sender routes through Zernio's DM transport (see
    // fbFollowUps._sendOne — no native token exists on this lane).
    try {
      const fbFu = await import("./fbFollowUps");
      const leadCase = fbFu.classifyLeadCase(args.text);
      // THE LAST MESSAGE MATTERS: a repelling comment ("leave me alone",
      // "stop texting me") collapses the ladder to one week-later check-in.
      const fbRepelled = fbFu.isRepelled(args.text) || undefined;
      await ctx.runMutation(internal.fbFollowUps.scheduleForCommenter, {
        userId: args.userId,
        commenterId: args.commenterId,
        commenterName: args.commenterName,
        pageId: args.pageId,
        stage: leadCase.stage,
        productName: intentResult?.recommendedProduct || undefined,
        interestScore: Math.max(leadCase.interestScore, intentRank >= 3 ? 85 : 60),
        repelled: fbRepelled,
      });
    } catch {
      // Scheduling failure must never block the reply pipeline.
    }

    // Lead record with intent + detected needs (WhatsApp digest sees it).
    try {
      await ctx.runMutation(internal.facebookWebhookStore.upsertLeadFromComment, {
        userId: args.userId,
        name: args.commenterName,
        platform: args.platform ?? "facebook",
        message: args.text,
        aiReply: autoReply,
        intentLevel: intentResult?.intent || "none",
        detectedNeeds: intentResult?.detectedNeeds || [],
        // The RIGHT product (cross-product aware) + captured location ride
        // into the digest row — the distributor never re-asks.
        ...(intentResult?.recommendedProduct ? { interestedProducts: [intentResult.recommendedProduct] } : {}),
        ...(locFb ? { location: locFb } : {}),
      });
    } catch {
      // Lead failure shouldn't block the reply.
    }

    return { ok: true, replied: true, hotLead: intentRank >= 2 };
  },
});

/**
 * Anti-spam ledger — Gate 2 of the DM engine. Allowed when: this product was
 * never DMed to this commenter AND the commenter has had < 2 DMs in 24h.
 */
export const _checkDmLedger = internalMutation({
  args: {
    userId: v.id("users"),
    commenterId: v.string(),
    productName: v.optional(v.union(v.string(), v.null())),
    // KIND — the owner's one-DM-per-account-per-day rule lives in the
    // like-engine kinds; the legacy comment-DM flow keeps its old cap.
    kind: v.optional(
      v.union(
        v.literal("likeIntro"),
        v.literal("likeFollowup"),
      ),
    ),
  },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("dmLedger")
      .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
      .first();
    if (!row) return { allowed: true };

    const lastDmAgo = Date.now() - row.lastDmAt;
    if (args.kind === "likeIntro" || args.kind === "likeFollowup") {
      // ONE DM PER ACCOUNT PER DAY, across EVERY engine: the ledger's
      // lastDmAt covers comment-keyword DMs too. Any DM sent inside the
      // last 24h blocks the next like-engine DM.
      if (lastDmAgo < 24 * 60 * 60 * 1000) return { allowed: false };
      if (args.kind === "likeFollowup") {
        // The follow-up is the SECOND and FINAL message for the product:
        // allowed once, only for a product that already had its intro.
        const followUps = row.followUpsDmedIn ?? [];
        const introduced = args.productName
          ? row.productsDmedIn.includes(args.productName)
          : false;
        return { allowed: introduced && (!args.productName || !followUps.includes(args.productName)) };
      }
      const perProduct = args.productName ? row.productsDmedIn.includes(args.productName) : false;
      return { allowed: !perProduct };
    }

    // Legacy comment-DM cap (unchanged): once per product, count-window.
    const perProduct = args.productName ? row.productsDmedIn.includes(args.productName) : false;
    const within24h = lastDmAgo < 24 * 60 * 60 * 1000;
    const dailyOk = !within24h || row.dmCount24h < 2;
    return { allowed: !perProduct && dailyOk };
  },
});

/** Record a DM in the ledger (called only after a successful send). */
export const _recordDmLedger = internalMutation({
  args: {
    userId: v.id("users"),
    commenterId: v.string(),
    productName: v.optional(v.union(v.string(), v.null())),
    kind: v.optional(
      v.union(
        v.literal("likeIntro"),
        v.literal("likeFollowup"),
      ),
    ),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await ctx.db
      .query("dmLedger")
      .withIndex("by_commenter", (q) => q.eq("userId", args.userId).eq("commenterId", args.commenterId))
      .first();
    const within24h = row ? now - row.lastDmAt < 24 * 60 * 60 * 1000 : false;
    if (row) {
      await ctx.db.patch(row._id, {
        productsDmedIn:
          args.productName && !row.productsDmedIn.includes(args.productName)
            ? [...row.productsDmedIn, args.productName]
            : row.productsDmedIn,
        // A follow-up marks its product in followUpsDmedIn — the one-per-
        // product-forever rule for the second message.
        ...(args.kind === "likeFollowup" && args.productName
          ? {
              followUpsDmedIn: (row.followUpsDmedIn ?? []).includes(args.productName)
                ? row.followUpsDmedIn
                : [...(row.followUpsDmedIn ?? []), args.productName],
            }
          : {}),
        dmCount24h: within24h ? row.dmCount24h + 1 : 1,
        lastDmAt: now,
      });
    } else {
      await ctx.db.insert("dmLedger", {
        userId: args.userId,
        commenterId: args.commenterId,
        productsDmedIn: args.productName ? [args.productName] : [],
        followUpsDmedIn:
          args.kind === "likeFollowup" && args.productName ? [args.productName] : [],
        dmCount24h: 1,
        lastDmAt: now,
      });
    }
  },
});

/** Unicode/case/diacritic-tolerant keyword normalization (fork parity). */
export function normalizeKeyword(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// ─── Zernio senders (keyword DMs, AI replies, follow-ups) ──────────────────

/**
 * Publish a post through Zernio on the distributor's active Facebook page.
 * The review-free auto-posting lane: `publishNow: true` on POST /v1/posts.
 * mediaUrl must be a public HTTPS URL returning the raw file (Zernio's own
 * requirement — our product images/videos already are).
 */
export const _publishFbPost = internalAction({
  args: {
    userId: v.id("users"),
    content: v.string(),
    mediaUrl: v.optional(v.string()),
    mediaType: v.optional(v.union(v.literal("image"), v.literal("video"))),
  },
  handler: async (ctx, args) => {
    const accounts = await ctx.runQuery(internal.zernioConnect._listAccountsByUser, { userId: args.userId });
    const fbAccount = (accounts as any[]).find((a) => a.isActive && a.platform === "facebook");
    if (!fbAccount) throw new Error("No active Zernio Facebook page");
    // TWO-KEY ARCHITECTURE: the key comes from THIS account's connection —
    // IG/FB always ride the main key, TikTok rides the extra key.
    const conn = await ctx.runQuery(internal.zernioConnect._getConnection, { connectionId: (fbAccount as any).connectionId });
    if (!conn) throw new Error("No Zernio connection for the Facebook account");
    const apiKey = await decryptSecret(conn.apiKeyEncrypted);
    if (!fbAccount) throw new Error("No active Zernio Facebook page");

    type CreatedPost = { post: { _id: string; status: string } };
    const created = await zernioRequest<CreatedPost>({
      apiKey,
      path: "/posts",
      method: "POST",
      body: {
        content: args.content,
        ...(args.mediaUrl
          ? {
              mediaItems: [
                { url: args.mediaUrl, type: args.mediaType === "video" ? "video" : "image" },
              ],
            }
          : {}),
        publishNow: true,
        platforms: [{ platform: "facebook", accountId: fbAccount.zernioAccountId }],
      },
      idempotencyKey: await sha256Hex(`fbpost:${args.userId}:${args.content.slice(0, 120)}:${args.mediaUrl ?? ""}`),
    });
    if (created.post?.status === "failed") {
      const why = (created.post as any)?.platforms?.[0]?.error;
      throw new Error(
        why ? `Zernio reported publish failure: ${why}` : "Zernio reported publish failure",
      );
    }
    return {
      ok: true,
      zernioPostId: created.post?._id ?? null,
      platformPostUrl: (created.post as any)?.platforms?.[0]?.platformPostUrl ?? null,
    };
  },
});

/**
 * Publish an Instagram post through Zernio — the same review-free lane as
 * Facebook. Real posting (no more placeholder): a system IG post that "goes
 * live" actually exists on the account, so the watch-rule can engage on its
 * comments. Throws on any failure — callers mark the post failed rather than
 * pretending it published.
 */
export const _publishIgPost = internalAction({
  args: {
    userId: v.id("users"),
    content: v.string(),
    mediaUrl: v.optional(v.string()),
    mediaType: v.optional(v.union(v.literal("image"), v.literal("video"))),
  },
  handler: async (ctx, args) => {
    const accounts = await ctx.runQuery(internal.zernioConnect._listAccountsByUser, { userId: args.userId });
    const igAccount = (accounts as any[]).find((a) => a.isActive && a.platform === "instagram");
    if (!igAccount) throw new Error("No active Zernio Instagram account");
    // TWO-KEY ARCHITECTURE: the Instagram account always rides the main key.
    const conn = await ctx.runQuery(internal.zernioConnect._getConnection, { connectionId: (igAccount as any).connectionId });
    if (!conn) throw new Error("No Zernio connection for the Instagram account");
    const apiKey = await decryptSecret(conn.apiKeyEncrypted);

    type CreatedPost = { post: { _id: string; status: string } };
    const created = await zernioRequest<CreatedPost>({
      apiKey,
      path: "/posts",
      method: "POST",
      body: {
        content: args.content,
        ...(args.mediaUrl
          ? {
              mediaItems: [
                { url: args.mediaUrl, type: args.mediaType === "video" ? "video" : "image" },
              ],
            }
          : {}),
        publishNow: true,
        platforms: [{ platform: "instagram", accountId: igAccount.zernioAccountId }],
      },
      idempotencyKey: await sha256Hex(`igpost:${args.userId}:${args.content.slice(0, 120)}:${args.mediaUrl ?? ""}`),
    });
    if (created.post?.status === "failed") {
      // Carry Zernio's OWN reason into the error: "publish failed" with no
      // cause is undebuggable, and this is the lane a newcomer's welcome reel
      // rides — the distributor/owner needs to know whether the account needs
      // re-auth or the media was rejected.
      const why = (created.post as any)?.platforms?.[0]?.error;
      throw new Error(
        why ? `Zernio reported IG publish failure: ${why}` : "Zernio reported IG publish failure",
      );
    }
    return {
      ok: true,
      zernioPostId: created.post?._id ?? null,
      platformPostUrl: (created.post as any)?.platforms?.[0]?.platformPostUrl ?? null,
    };
  },
});

/**
 * Publish a TikTok video/photo post through Zernio — PREMIUM-ONLY (owner's
 * rule). The gate is checked live before every publish: if the subscription
 * has lapsed or been downgraded, scheduled TikTok posts fail honestly
 * ("TikTok is a Premium feature") instead of silently posting.
 */
export const _publishTikTokPost = internalAction({
  args: {
    userId: v.id("users"),
    content: v.string(),
    mediaUrl: v.optional(v.string()),
    mediaType: v.optional(v.union(v.literal("image"), v.literal("video"))),
  },
  handler: async (ctx, args) => {
    // NOTE: quota is consumed by the CALLER (facebookActions.publishDuePosts)
    // exactly once per post, before choosing a publish path — so the native
    // fallback can never bypass it and a failed Zernio attempt can't burn a
    // post that the native path then publishes.

    const accounts = await ctx.runQuery(internal.zernioConnect._listAccountsByUser, { userId: args.userId });
    // NEWEST active TikTok wins. After a replacement both rows can briefly
    // exist (old + new, until the daily resync); "find first" could keep
    // sending to the account the distributor just stopped using.
    const ttAccount = (accounts as any[])
      .filter((a) => a.isActive && a.platform === "tiktok")
      .sort((a: any, b: any) => (b._creationTime ?? 0) - (a._creationTime ?? 0))[0];
    if (!ttAccount) throw new Error("No active Zernio TikTok account");
    // TWO-KEY ARCHITECTURE: TikTok always rides the EXTRA key.
    const conn = await ctx.runQuery(internal.zernioConnect._getConnection, { connectionId: (ttAccount as any).connectionId });
    if (!conn) throw new Error("No Zernio connection for the TikTok account");
    const apiKey = await decryptSecret(conn.apiKeyEncrypted);

    type CreatedPost = { post: { _id: string; status: string } };
    const created = await zernioRequest<CreatedPost>({
      apiKey,
      path: "/posts",
      method: "POST",
      body: {
        content: args.content,
        ...(args.mediaUrl
          ? {
              mediaItems: [
                { url: args.mediaUrl, type: args.mediaType === "video" ? "video" : "image" },
              ],
            }
          : {}),
        publishNow: true,
        platforms: [{ platform: "tiktok", accountId: ttAccount.zernioAccountId }],
      },
      idempotencyKey: await sha256Hex(`ttpost:${args.userId}:${args.content.slice(0, 120)}:${args.mediaUrl ?? ""}`),
    });
    if (created.post?.status === "failed") {
      const why = (created.post as any)?.platforms?.[0]?.error;
      throw new Error(
        why ? `Zernio reported TikTok publish failure: ${why}` : "Zernio reported TikTok publish failure",
      );
    }
    return {
      ok: true,
      zernioPostId: created.post?._id ?? null,
      platformPostUrl: (created.post as any)?.platforms?.[0]?.platformPostUrl ?? null,
    };
  },
});

/**
 * One-time migration: normalize legacy published posts into the
 * platformPostIds watch-list so comments on system posts published before
 * this rule shipped still engage. Safe to run repeatedly.
 */
export const runPostWatchBackfill = action({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    return await ctx.runMutation(internal.posts.backfillSystemPostIds, {});
  },
});

/**
 * SUPPORT DIAGNOSTIC — what Zernio says actually happened to this
 * distributor's posts.
 *
 * Our rows flip to `published` the moment Zernio ACCEPTS a post. Zernio can
 * still fail the post afterwards on the platform side (a personal Instagram
 * account, media Instagram rejects, an expired token), and then the dashboard
 * says "published" while the distributor sees nothing in their feed. This
 * action reads the real post list per connected account — status, the
 * platform's own error and the live post URL — so support can answer "why is
 * my Instagram empty?" with facts instead of guesses. Read-only.
 */
export const _diagnoseUserPosts = internalAction({
  args: {
    userId: v.id("users"),
    limit: v.optional(v.number()),
    platform: v.optional(
      v.union(v.literal("facebook"), v.literal("instagram"), v.literal("tiktok")),
    ),
  },
  handler: async (ctx, args) => {
    const accounts = (await ctx.runQuery(internal.zernioConnect._listAccountsByUser, {
      userId: args.userId,
    })) as any[];
    const active = accounts.filter(
      (a) => a.isActive && (!args.platform || a.platform === args.platform),
    );
    const out: any[] = [];
    for (const account of active) {
      const conn = await ctx.runQuery(internal.zernioConnect._getConnection, {
        connectionId: account.connectionId,
      });
      if (!conn) {
        out.push({ platform: account.platform, error: "no Zernio connection row" });
        continue;
      }
      const apiKey = await decryptSecret(conn.apiKeyEncrypted);
      const res = await fetch(
        `${ZERNIO_BASE}/posts?accountId=${encodeURIComponent(account.zernioAccountId)}&limit=${Math.min(args.limit ?? 10, 50)}`,
        { headers: { Authorization: `Bearer ${apiKey}` } },
      );
      const body = (await res.json().catch(() => null)) as any;
      out.push({
        platform: account.platform,
        zernioAccountId: account.zernioAccountId,
        httpStatus: res.status,
        error: res.ok ? null : (body?.error ?? body?.message ?? "request failed"),
        posts: (body?.posts ?? []).map((p: any) => ({
          id: p._id,
          status: p.status,
          scheduledFor: p.scheduledFor ?? null,
          platforms: (p.platforms ?? []).map((pp: any) => ({
            platform: pp.platform,
            account: pp.accountId?.username ?? pp.accountId?._id ?? null,
            status: pp.status ?? null,
            error: pp.error ?? null,
            url: pp.platformPostUrl ?? null,
          })),
        })),
      });
    }
    return out;
  },
});

/**
 * Publish a STORY through Zernio on the distributor's Facebook, Instagram or
 * TikTok account — premium-only (the plan matrix schedules stories
 * exclusively for premium, and the publisher's live gate re-checks before
 * calling this). Stories are photos; a video story is never sent. Throws on
 * failure — the caller marks the post failed rather than pretending it
 * published. The platform binding here is generic: the account record found
 * by `platform` carries the RIGHT connection, so FB/IG stories ride the main
 * key and a TikTok story automatically rides the extra key.
 */
export const _publishStoryPost = internalAction({
  args: {
    userId: v.id("users"),
    content: v.string(),
    mediaUrl: v.optional(v.string()),
    platform: v.union(
      v.literal("facebook"),
      v.literal("instagram"),
      v.literal("tiktok"),
    ),
  },
  handler: async (ctx, args) => {
    if (!args.mediaUrl) throw new Error("A story requires a photo URL");
    const accounts = await ctx.runQuery(internal.zernioConnect._listAccountsByUser, { userId: args.userId });
    const account = (accounts as any[]).find(
      (a) => a.isActive && a.platform === args.platform,
    );
    if (!account) throw new Error(`No active Zernio ${args.platform} account`);
    // FB/IG stories always ride the main (connection) key.
    const conn = await ctx.runQuery(
      internal.zernioConnect._getConnection,
      { connectionId: (account as any).connectionId },
    );
    if (!conn) throw new Error(`No Zernio connection for the ${args.platform} account`);
    const apiKey = await decryptSecret(conn.apiKeyEncrypted);

    type CreatedPost = { post: { _id: string; status: string } };
    const created = await zernioRequest<CreatedPost>({
      apiKey,
      path: "/posts",
      method: "POST",
      body: {
        content: args.content,
        mediaItems: [{ url: args.mediaUrl, type: "image" }],
        publishNow: true,
        story: true,
        platforms: [{
          platform: args.platform,
          accountId: (account as any).zernioAccountId,
        }],
      },
      idempotencyKey: await sha256Hex(
        `story:${args.userId}:${args.platform}:${args.mediaUrl}:${Math.floor(Date.now() / 86_400_000)}`,
      ),
    });
    if (created.post?.status === "failed") {
      // Carry Zernio's OWN reason, exactly like the FB/IG/TikTok lanes: a
      // story rejection (media size, aspect ratio, a story-unsupported
      // account) is unfixable for the distributor if all we say is "failed".
      const why = (created.post as any)?.platforms?.[0]?.error;
      throw new Error(
        why
          ? `Zernio reported story publish failure: ${why}`
          : "Zernio reported story publish failure",
      );
    }
    return {
      ok: true,
      zernioPostId: created.post?._id ?? null,
      platformPostUrl: (created.post as any)?.platforms?.[0]?.platformPostUrl ?? null,
    };
  },
});

// ─── Master-key lane internals (used by innerCircle.ts) ─────────────────────

/**
 * Register/refresh the webhook for any Zernio connection (member connection
 * or the inner-circle MASTER connection). One implementation so member and
 * master lanes are guaranteed identical.
 */
export const _registerWebhookForConnection = internalAction({
  args: {
    connectionId: v.id("zernioConnections"),
    webhookUrl: v.string(),
    name: v.string(),
  },
  handler: async (ctx, args) => {
    if (!args.webhookUrl.startsWith("https://")) throw new Error("Webhook URL must be https.");
    const conn = await ctx.runQuery(internal.zernioConnect._getConnection, { connectionId: args.connectionId });
    if (!conn) throw new Error("Connection not found");
    const apiKey = await decryptSecret(conn.apiKeyEncrypted);
    type Webhooks = { webhooks: { _id: string; url: string }[] };
    const webhooks = (await zernioRequest<Webhooks>({ apiKey, path: "/webhooks/settings" })).webhooks;
    const whBody = {
      name: args.name,
      url: args.webhookUrl,
      secret: conn.webhookSecret,
      events: ["comment.received", "message.received", "message.read"],
      isActive: true,
    };
    const existing = webhooks.find((w) => w._id === conn.webhookId) ?? webhooks.find((w) => w.url === args.webhookUrl);
    let webhookId: string;
    if (existing) {
      await zernioRequest({ apiKey, path: "/webhooks/settings", method: "PUT", body: { ...whBody, _id: existing._id } });
      webhookId = existing._id;
    } else {
      const created = await zernioRequest<{ webhook: { _id: string } }>({ apiKey, path: "/webhooks/settings", method: "POST", body: whBody });
      webhookId = created.webhook._id;
    }
    await ctx.runMutation(internal.zernioConnect._setWebhookId, { connectionId: args.connectionId, webhookId });
    return { webhookId };
  },
});


export const _sendZernioPrivateReply = internalAction({
  args: { connectionId: v.id("zernioConnections"), accountId: v.string(), postId: v.string(), commentId: v.string(), message: v.string() },
  handler: async (ctx, args) => {
    const conn = await ctx.runQuery(internal.zernioConnect._getConnection, { connectionId: args.connectionId });
    if (!conn) throw new Error("Connection missing");
    const apiKey = await decryptSecret(conn.apiKeyEncrypted);
    try {
      await zernioRequest({
        apiKey,
        path: `/inbox/comments/${encodeURIComponent(args.postId)}/${encodeURIComponent(args.commentId)}/private-reply`,
        method: "POST",
        // accountId is REQUIRED by Zernio on every inbox write. Omitting it
        // returns 400 missing_required_field and the reply silently vanishes.
        body: { accountId: args.accountId, message: args.message.slice(0, 640) },
        idempotencyKey: await sha256Hex(`${args.commentId}:${args.message.slice(0, 64)}`),
      });
    } catch (err) {
      console.warn("[zernioConnect] private reply failed:", err instanceof Error ? err.message : err);
    }
    return { ok: true };
  },
});

export const _sendZernioCommentReply = internalAction({
  args: { connectionId: v.id("zernioConnections"), accountId: v.string(), postId: v.string(), commentId: v.string(), message: v.string() },
  handler: async (ctx, args) => {
    const conn = await ctx.runQuery(internal.zernioConnect._getConnection, { connectionId: args.connectionId });
    if (!conn) throw new Error("Connection missing");
    const apiKey = await decryptSecret(conn.apiKeyEncrypted);
    try {
      await zernioRequest({
        apiKey,
        path: `/inbox/comments/${encodeURIComponent(args.postId)}`,
        method: "POST",
        // accountId is REQUIRED by Zernio on every inbox write. Omitting it
        // returns 400 missing_required_field and the reply silently vanishes.
        body: { accountId: args.accountId, commentId: args.commentId, message: args.message.slice(0, 2200) },
      });
    } catch (err) {
      console.warn("[zernioConnect] comment reply failed:", err instanceof Error ? err.message : err);
    }
    return { ok: true };
  },
});

export const _sendZernioDm = internalAction({
  args: { connectionId: v.id("zernioConnections"), accountId: v.string(), recipientId: v.string(), message: v.string() },
  handler: async (ctx, args) => {
    const conn = await ctx.runQuery(internal.zernioConnect._getConnection, { connectionId: args.connectionId });
    if (!conn) throw new Error("Connection missing");
    const apiKey = await decryptSecret(conn.apiKeyEncrypted);
    await zernioRequest({
      apiKey,
      path: `/inbox/conversations/${encodeURIComponent(args.recipientId)}/messages`,
      method: "POST",
      body: { accountId: args.accountId, message: args.message.slice(0, 640) },
      idempotencyKey: await sha256Hex(`${args.recipientId}:${args.message.slice(0, 64)}`),
    });
    return { ok: true };
  },
});

// ─── Persistence helpers ────────────────────────────────────────────────────

export const _getMyConnection = internalQuery({
  args: { slot: v.optional(v.union(v.literal("main"), v.literal("extra"))) },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const slot = args.slot ?? "main";
    const rows = await ctx.db.query("zernioConnections").withIndex("by_user", (q) => q.eq("userId", userId)).collect();
    return rows.find((r) => (r.slot ?? "main") === slot) ?? null;
  },
});

export const _getConnection = internalQuery({
  // v.string() + normalizeId instead of v.id: a junk webhook path
  // ("/zernio/webhook/not-an-id") must reach the handler's intended 404
  // ("Unknown connection"), not throw ArgumentValidationError out of the
  // query and surface as HTTP 500. Invalid format → null, exactly like a
  // deleted row; real ids behave identically to before.
  args: { connectionId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("zernioConnections", args.connectionId);
    return id ? await ctx.db.get(id) : null;
  },
});

export const _createConnection = internalMutation({
  args: {
    userId: v.id("users"),
    apiKeyEncrypted: v.string(),
    webhookSecret: v.string(),
    slot: v.union(v.literal("main"), v.literal("extra")),
    keyFingerprint: v.string(),
  },
  handler: async (ctx, args) => await ctx.db.insert("zernioConnections", args),
});

export const _updateConnection = internalMutation({
  args: {
    connectionId: v.id("zernioConnections"),
    apiKeyEncrypted: v.string(),
    webhookSecret: v.string(),
    keyFingerprint: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.connectionId, {
      apiKeyEncrypted: args.apiKeyEncrypted,
      webhookSecret: args.webhookSecret,
      keyFingerprint: args.keyFingerprint,
    });
  },
});

export const _setWebhookId = internalMutation({
  args: { connectionId: v.id("zernioConnections"), webhookId: v.string() },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.connectionId, { webhookId: args.webhookId });
  },
});

export const _listAccountRows = internalQuery({
  args: { connectionId: v.id("zernioConnections") },
  handler: async (ctx, args) =>
    await ctx.db.query("zernioAccounts").withIndex("by_account", (q) => q.eq("connectionId", args.connectionId)).collect(),
});

export const _armAccount = internalMutation({
  args: { connectionId: v.id("zernioConnections"), zernioAccountId: v.string() },
  handler: async (ctx, args) => {
    // Campaign "arming" for the direct path is stateless: campaigns are read
    // live from _getKeywordCampaigns on every comment. This marker records
    // that the account is active — surfaced in the UI as "Auto-replies ready".
    const row = await ctx.db
      .query("zernioAccounts")
      .withIndex("by_account", (q) => q.eq("connectionId", args.connectionId).eq("zernioAccountId", args.zernioAccountId))
      .first();
    if (row) await ctx.db.patch(row._id, { isActive: true });
    return { ok: true };
  },
});

export const _upsertAccount = internalMutation({
  args: {
    userId: v.id("users"),
    connectionId: v.id("zernioConnections"),
    zernioAccountId: v.string(),
    platformUserId: v.string(), // platform user/page id (instagram | facebook)
    platform: v.union(v.literal("instagram"), v.literal("facebook")),
    username: v.string(),
    displayName: v.optional(v.string()),
    isActive: v.boolean(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("zernioAccounts")
      .withIndex("by_account", (q) => q.eq("connectionId", args.connectionId).eq("zernioAccountId", args.zernioAccountId))
      .first();
    if (existing) {
      await ctx.db.patch(existing._id, { ...args });
      return existing._id;
    }
    return await ctx.db.insert("zernioAccounts", args);
  },
});

/** Distinct users who own at least one Zernio connection (bounded read). */
export const _usersWithConnections = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("zernioConnections").take(200);
    return [...new Set(rows.map((r) => r.userId))];
  },
});

/**
 * DAILY SWEEP — reconcile every distributor's Zernio accounts with live
 * Zernio data, so replacing a TikTok/IG account inside Zernio is picked up
 * within a day instead of silently breaking that platform's posting forever.
 */
export const resyncAllConnectedAccounts = internalAction({
  args: {},
  handler: async (ctx) => {
    const users = (await ctx.runQuery(internal.zernioConnect._usersWithConnections, {})) as any[];
    let changed = 0;
    for (const userId of users) {
      try {
        const s = await ctx.runAction(internal.zernioConnect.resyncConnectedAccounts, { userId });
        changed += s.added.length + s.deactivated.length;
      } catch {
        // One distributor's broken key must never stop the sweep.
      }
    }
    return { users: users.length, changed };
  },
});

export const _deactivateAccount = internalMutation({
  args: { accountId: v.id("zernioAccounts") },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.accountId, { isActive: false });
  },
});

export const _updateThreadDmTracking = internalMutation({
  args: {
    threadId: v.id("igInterestThreads"),
    campaignKey: v.string(),
    dmSentCount: v.number(),
    lastDmAt: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.threadId, {
      campaignKey: args.campaignKey,
      dmSentCount: args.dmSentCount,
      lastDmAt: args.lastDmAt,
      lastContactAt: Date.now(),
    });
  },
});

/**
 * Re-arm every active account for a user — called from
 * storeAI.syncOpenReplyCampaigns whenever products or plan change so the
 * direct-Zernio path instantly reflects new knowledge (campaigns are matched
 * live per comment, so this mainly signals freshness to the UI).
 */
export const _resyncAllAccounts = internalAction({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const rows = await ctx.runQuery(internal.zernioConnect._listAccountsByUser, { userId: args.userId });
    let armed = 0;
    for (const row of rows.filter((r: any) => r.isActive)) {
      // TWO-KEY: each account arms on ITS OWN connection (main or extra).
      await ctx.runMutation(internal.zernioConnect._armAccount, {
        connectionId: (row as any).connectionId,
        zernioAccountId: (row as any).zernioAccountId,
      });
      armed++;
    }
    return armed;
  },
});

export const _getConnectionByUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    // TWO-KEY: legacy callers get the MAIN slot (IG+FB). TikTok senders
    // resolve the extra key via the account row's own connectionId.
    const rows = await ctx.db.query("zernioConnections").withIndex("by_user", (q) => q.eq("userId", args.userId)).collect();
    const own = rows.find((r) => (r.slot ?? "main") === "main") ?? rows[0] ?? null;
    if (own) return own;
    // NOBODY PAYS ZERNIO: there is no master-key lane — every member (inner
    // circle or not) connects their own two keys. No connection = null.
    return null;
  },
});

export const _listAccountsByUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) =>
    await ctx.db.query("zernioAccounts").withIndex("by_user", (q) => q.eq("userId", args.userId)).collect(),
});

/** Every Zernio connection a distributor owns (main + extra slots). */
export const _listConnectionsByUser = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) =>
    await ctx.db
      .query("zernioConnections")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect(),
});

/**
 * RESYNC ZERNIO ACCOUNTS — "she replaced her TikTok; why is nothing posting?"
 *
 * Our rows are a SNAPSHOT of what Zernio had when the connector was last run.
 * When a distributor replaces a TikTok/IG account inside Zernio's own
 * dashboard (the natural thing to do), nothing tells us: the old account id
 * stays `isActive`, the publisher keeps sending there, and every post fails —
 * with the customer convinced the system is broken.
 *
 * This re-reads the live account list from Zernio for every connection the
 * user owns and reconciles:
 *   - an account that exists there and not here → INSERTED (active),
 *   - an account whose details changed → UPDATED,
 *   - a row the key no longer returns → DEACTIVATED (so the publisher stops
 *     choosing it).
 * A platform whose listing FAILED is skipped entirely — a Zernio blip must
 * never deactivate a working account.
 *
 * Runs on a daily cron, and can be pointed at one user from the CLI:
 *   bunx convex run zernioConnect:resyncConnectedAccounts '{"userId":"..."}'
 */
export const resyncConnectedAccounts = internalAction({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const conns = (await ctx.runQuery(internal.zernioConnect._listConnectionsByUser, {
      userId: args.userId,
    })) as any[];
    const summary = {
      connections: conns.length,
      added: [] as string[],
      updated: [] as string[],
      deactivated: [] as string[],
      skipped: [] as string[],
    };

    for (const conn of conns) {
      let apiKey: string;
      try {
        apiKey = await decryptSecret(conn.apiKeyEncrypted);
      } catch {
        summary.skipped.push("connection-decrypt-failed");
        continue;
      }

      for (const platform of ["instagram", "facebook", "tiktok"] as ZernioPlatform[]) {
        let live: Awaited<ReturnType<typeof fetchZernioAccounts>>;
        try {
          live = await fetchZernioAccounts(apiKey, platform);
        } catch {
          // Listing failed (bad key, Zernio outage) — never deactivate on that.
          summary.skipped.push(`${platform}:list-failed`);
          continue;
        }
        const liveIds = new Set(live.map((a) => a.zernioAccountId));
        const rows = (await ctx.runQuery(internal.zernioConnect._listAccountRows, {
          connectionId: conn._id,
        })) as any[];

        for (const account of live) {
          const known = rows.find((r) => r.zernioAccountId === account.zernioAccountId);
          await ctx.runMutation(internal.zernioAccounts._upsertAccountAny, {
            userId: args.userId,
            connectionId: conn._id,
            zernioAccountId: account.zernioAccountId,
            platformUserId: account.platformUserId,
            platform,
            username: account.username,
            displayName: account.displayName ?? undefined,
            isActive: true,
          });
          const label = `${platform}:${account.username}`;
          if (known) summary.updated.push(label);
          else summary.added.push(label);
        }

        // Only rows of THIS platform on THIS connection, and only when the
        // live list came back cleanly: anything absent is gone from Zernio.
        for (const row of rows) {
          if (!row.isActive) continue;
          if (row.platform !== platform) continue;
          if (liveIds.has(row.zernioAccountId)) continue;
          await ctx.runMutation(internal.zernioConnect._deactivateAccount, {
            accountId: row._id,
          });
          summary.deactivated.push(`${platform}:${row.username ?? row.zernioAccountId}`);
        }
      }
    }

    // A platform that just appeared (e.g. the TikTok she replaced) has no
    // posts queued for it yet. Re-plan this user NOW so the next slot uses the
    // new account instead of waiting for the daily top-up.
    if (summary.added.length > 0) {
      try {
        await ctx.scheduler.runAfter(0, internal.postPlanner.planPage, {
          onlyUserId: args.userId,
        });
      } catch {
        // Scheduling must never fail the resync itself.
      }
    }

    return summary;
  },
});

/**
 * Fire a real, signed test event through the EXACT Zernio → Sumasales path
 * (Zernio's own webhook.test delivery), so webhook connectivity can be proven
 * end-to-end without waiting for a real comment. The handler logs every step;
 * watch `convex logs` while firing.
 */
export const _fireTestWebhook = internalAction({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
    const conn = await ctx.runQuery(internal.zernioConnect._getConnectionByUser, {
      userId,
    });
    if (!conn || !conn.webhookId) {
      throw new Error("No Zernio connection/webhook yet — connect and tick accounts first.");
    }
    const apiKey = await decryptSecret(conn.apiKeyEncrypted);
    await zernioRequest({
      apiKey,
      path: "/webhooks/test",
      method: "POST",
      body: { webhookId: conn.webhookId },
    });
    console.log("[zernio-test] Zernio accepted the test request — a webhook.test event should hit our endpoint within seconds. Watch logs for `[zernio-webhook] IN event=webhook.test`.");
    return { ok: true };
  },
});
