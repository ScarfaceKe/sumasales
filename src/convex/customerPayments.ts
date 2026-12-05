/**
 * CUSTOMER PAYMENTS (P2-2) — "the existing STK-push flow could take customer
 * payments, not just subscriptions."
 *
 * The MegaPay rails in subscriptions.ts already do everything a product sale
 * needs: ring the buyer's phone with an M-Pesa prompt, carry a per-push
 * secret in the reference, and confirm the money on an unauthenticated
 * webhook whose only trust anchor is that secret's hash. What was missing is
 * a row shape for product money and a reference that cannot collide with a
 * plan — hence `CUST-` (subscriptions are always `SUMA-`), checked by
 * `isCustomerReference` on the webhook BEFORE the subscription lookup runs.
 *
 * NOTHING HERE SENDS A PROMPT ON ITS OWN. `initiateCustomerStk` is called
 * with a buyer, an amount and a phone the distributor has confirmed — the DM
 * handoff can offer "Lipa na M-Pesa" and the prompt rings; there is no cron
 * and no automatic charge. A customer-payment prompt is customer-initiated.
 *
 * One-direction imports: this module reads the shared MegaPay helpers from
 * subscriptions.ts; subscriptions never imports this file (it owns only the
 * reference prefix + the webhook confirmation), so there is no cycle.
 */

import { v } from "convex/values";
import { action, internalMutation, internalQuery } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal as _internal } from "./_generated/api";
// Casting breaks the generated-api self-reference inference cycle (TS7022),
// same convention as subscriptions.ts / zernioConnect.ts.
const internal = _internal as any;
import {
  CUSTOMER_REFERENCE_PREFIX,
  MEGAPAY_INITIATE_URL,
  buildStkReference,
  megapayConfig,
  normalizeKenyanPhone,
  parseStkInitiate,
} from "./subscriptions";
import { generatePaymentCallbackSecret, sha256Hex } from "./securityPolicy";

/** One buyer-side STK prompt may be re-rung this often (same as plans). */
export const CUSTOMER_STK_COOLDOWN_MS = 2 * 60 * 1000;
/** M-Pesa's ceiling for a single prompt — never ask for more. */
export const MAX_CUSTOMER_AMOUNT_KSH = 250_000;

/**
 * Reference code for a product payment: `CUST-XXXXXX`. Same no-I/O/0/1
 * alphabet as the plan reference — it gets read off a screen and retyped.
 */
export function newCustomerReference(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const body = Array.from(bytes, (b) => alphabet[b % alphabet.length]).join("");
  return `${CUSTOMER_REFERENCE_PREFIX}${body}`;
}

/**
 * Validate the three things a prompt needs before any money can move.
 * Returns the normalised phone so the caller never stores a differently
 * spelled number than MegaPay will ring.
 */
export function validateCustomerPayment(input: {
  phone: string;
  amount: number;
  buyerName?: string;
}): { ok: true; phone: string; amount: number } | { ok: false; error: string } {
  const phone = normalizeKenyanPhone(input.phone ?? "");
  if (!phone) {
    return { ok: false, error: "Enter a valid Kenyan number (07… / 01… / 2547…)." };
  }
  const amount = Math.round(Number(input.amount));
  if (!Number.isFinite(amount) || amount < 1) {
    return { ok: false, error: "Enter the amount to charge, in KSh." };
  }
  if (amount > MAX_CUSTOMER_AMOUNT_KSH) {
    return {
      ok: false,
      error: `M-Pesa caps one prompt at KSh ${MAX_CUSTOMER_AMOUNT_KSH.toLocaleString()} — split the order.`,
    };
  }
  return { ok: true, phone, amount };
}

// ─── Row helpers (mutations — actions cannot touch ctx.db) ────────────────

/** The buyer's still-open prompt, if one exists (cooldown + reuse anchor). */
export const _findPending = internalQuery({
  args: { userId: v.id("users"), phone: v.string() },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("customerPayments")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(50);
    return rows.find((r) => r.phone === args.phone && r.status === "pending") ?? null;
  },
});

/**
 * Create (or refresh) the buyer's pending row. Any OTHER open prompt for the
 * same buyer is expired — one live M-Pesa prompt per person, so a resend can
 * never race a previous one.
 */
export const _upsertPending = internalMutation({
  args: {
    userId: v.id("users"),
    phone: v.string(),
    amount: v.number(),
    buyerName: v.optional(v.string()),
    product: v.optional(v.string()),
    referenceCode: v.string(),
    hash: v.string(),
    at: v.number(),
  },
  handler: async (ctx, args) => {
    const rows = await ctx.db
      .query("customerPayments")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(50);
    for (const row of rows) {
      if (row.status === "pending" && row.referenceCode !== args.referenceCode) {
        await ctx.db.patch(row._id, { status: "expired", updatedAt: args.at });
      }
    }
    const existing = rows.find((r) => r.referenceCode === args.referenceCode);
    if (existing) {
      await ctx.db.patch(existing._id, {
        phone: args.phone,
        amount: args.amount,
        buyerName: args.buyerName ?? existing.buyerName,
        product: args.product ?? existing.product,
        megapaySecretHash: args.hash,
        stkPushedAt: args.at,
        updatedAt: args.at,
      });
      return existing._id;
    }
    return await ctx.db.insert("customerPayments", {
      userId: args.userId,
      buyerName: args.buyerName,
      phone: args.phone,
      amount: args.amount,
      product: args.product,
      referenceCode: args.referenceCode,
      megapaySecretHash: args.hash,
      status: "pending",
      stkPushedAt: args.at,
      createdAt: args.at,
      updatedAt: args.at,
    });
  },
});

/** MegaPay's transaction id for the pending prompt (status polling later). */
export const _stampRequestId = internalMutation({
  args: { referenceCode: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("customerPayments")
      .withIndex("by_reference", (q) => q.eq("referenceCode", args.referenceCode))
      .first();
    if (row) await ctx.db.patch(row._id, { checkoutRequestId: args.requestId, updatedAt: Date.now() });
  },
});

// ─── The prompt ────────────────────────────────────────────────────────────

/**
 * Ring the buyer's phone with an M-Pesa prompt for a product order.
 *
 * Returns a customer-safe `{ ok, message }` like every other action here:
 * actions mask thrown errors, so failures are RETURNED, never thrown. ONE
 * attempt with a 20s timeout — a timeout is not a failure (the prompt may
 * already be on the phone), exactly the rule the subscription flow learned.
 */
export const initiateCustomerStk = action({
  args: {
    phone: v.string(),
    amount: v.number(),
    buyerName: v.optional(v.string()),
    product: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ ok: boolean; message: string; reference?: string }> => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { ok: false, message: "Please sign in first." };

    const cfg = megapayConfig();
    if (!cfg) {
      return { ok: false, message: "Automated payments are not available right now — please contact support." };
    }

    const check = validateCustomerPayment(args);
    if (!check.ok) return { ok: false, message: check.error };
    const { phone, amount } = check;

    const existing = await ctx.runQuery(internal.customerPayments._findPending, { userId, phone });
    const now = Date.now();
    if (existing?.stkPushedAt && now - existing.stkPushedAt < CUSTOMER_STK_COOLDOWN_MS) {
      const wait = Math.ceil((CUSTOMER_STK_COOLDOWN_MS - (now - existing.stkPushedAt)) / 1000);
      return {
        ok: false,
        message: `A prompt was already sent ${wait}s ago — check the buyer's phone, or wait for it to appear.`,
      };
    }

    const secret = generatePaymentCallbackSecret();
    const referenceCode = existing?.referenceCode ?? newCustomerReference();
    await ctx.runMutation(internal.customerPayments._upsertPending, {
      userId,
      phone,
      amount,
      buyerName: args.buyerName,
      product: args.product,
      referenceCode,
      hash: await sha256Hex(secret),
      at: now,
    });

    const reference = buildStkReference(referenceCode, secret);

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20_000);
      let res: Response;
      try {
        res = await fetch(MEGAPAY_INITIATE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            api_key: cfg.apiKey,
            email: cfg.email,
            amount,
            msisdn: phone,
            reference,
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      // A 2xx with an unparseable body still means the prompt may be live —
      // never report a dispatched prompt as an error.
      const data = res.ok ? await res.json().catch(() => null) : null;
      const parsed = parseStkInitiate(data);
      if (res.ok && !parsed.accepted && !parsed.requestId) {
        return {
          ok: false,
          message: parsed.providerMessage || "MegaPay could not send the prompt.",
        };
      }
      if (parsed.requestId) {
        await ctx.runMutation(internal.customerPayments._stampRequestId, {
          referenceCode,
          requestId: parsed.requestId,
        });
      }
      return {
        ok: true,
        reference: referenceCode,
        message: `The M-Pesa prompt is on its way — KSh ${amount.toLocaleString()}. Lipa na M-Pesa when it appears; if nothing arrives in a minute, tap resend.`,
      };
    } catch {
      // Network error AFTER the request was sent: the prompt may already be
      // live. Report waiting, not failure — a retry risks a duplicate prompt.
      return {
        ok: true,
        reference: referenceCode,
        message: `The M-Pesa prompt should be on the phone (KSh ${amount.toLocaleString()}). If it has not appeared in a minute, tap resend.`,
      };
    }
  },
});
