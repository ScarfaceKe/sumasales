import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * PAID PLAN GATE — the owner's rule, audited: BEFORE the M-Pesa PIN is typed
 * and the transaction is confirmed, nobody ever enjoys Basic or Premium.
 *
 * The audit holds because access is derived ONLY from user-level plan state
 * (subscriptionPlan + subscriptionExpiresAt), and that state has exactly one
 * writer — activateSubscription — reachable only through three verified
 * routes:
 *   1. the MegaPay webhook (HMAC secret + success flag + amount guard),
 *   2. the status completers (sweep + card check), which require MegaPay's
 *      own confirmation AND a transaction receipt,
 *   3. the owner's manual admin approval (admin password).
 * Everything else — a created payment row, an STK push, a failed/expired
 * prompt, the outcome queries — can only ever read or downgrade.
 *
 * These pins enforce the census so a future edit cannot quietly grant a
 * plan from a pending payment.
 */

const subs = readFileSync(resolve(__dirname, "../convex/subscriptions.ts"), "utf8");
const guardian = readFileSync(resolve(__dirname, "../convex/subscriptionGuardian.ts"), "utf8");
const miniAi = readFileSync(resolve(__dirname, "../convex/miniAi.ts"), "utf8");
const chamber = readFileSync(resolve(__dirname, "../pages/Chamber.tsx"), "utf8");

/** Body of one export: from its marker to the next `export const`. */
function sliceExport(src: string, marker: string): string {
  const start = src.indexOf(marker);
  expect(start, marker).toBeGreaterThan(-1);
  const next = src.indexOf("export const", start + marker.length);
  return src.slice(start, next === -1 ? undefined : next);
}

describe("paid plan gate: who may write a paid plan", () => {
  it("exactly ONE code path writes a paid subscriptionPlan — activateSubscription", () => {
    // Census every subscriptionPlan write in the subscription module: the
    // paid write must exist exactly once, every other write is "free".
    const writes = [...subs.matchAll(/subscriptionPlan:\s*([^,\n]+)/g)].map((m) => m[1].trim());
    expect(writes).toContain("subscription.plan");
    expect(writes.filter((w) => w === "subscription.plan")).toHaveLength(1);
    for (const w of writes) {
      expect(w === "subscription.plan" || w === '"free"', `unexpected plan write: ${w}`).toBe(true);
    }
    // And that single paid write lives inside activateSubscription.
    const body = subs.slice(
      subs.indexOf("async function activateSubscription"),
      subs.indexOf("async function activateSubscription") + 2500,
    );
    expect(body).toContain("subscriptionPlan: subscription.plan");
  });

  it("the matching subscriptionExpiresAt write is also inside activateSubscription only", () => {
    // The expiry stamp is the other half of the grant — resolveTier requires
    // it to be in the future, so writing the plan alone grants nothing.
    expect(subs.match(/subscriptionExpiresAt: expiresAt/g)).toHaveLength(1);
  });

  it("the guardian only ever DOWNGRADES to free (suspension / expiry sweep)", () => {
    const plans = [...guardian.matchAll(/subscriptionPlan:\s*([^,\n]+)/g)].map((m) => m[1].trim());
    expect(plans.length).toBeGreaterThan(0);
    for (const p of plans) expect(p).toBe('"free"');
    if (guardian.includes("subscriptionExpiresAt:")) {
      expect(guardian).toContain("subscriptionExpiresAt: undefined");
    }
  });

  it("activateSubscription is reachable from exactly THREE verified callers", () => {
    const calls = [...subs.matchAll(/activateSubscription\(/g)].map((m) => m.index!);
    // definition + 3 call sites
    expect(calls).toHaveLength(4);
  });

  it("the plan-granting function ITSELF refuses a proof-less activation", () => {
    // Owner's compulsory rule, enforced at the single choke point: even a
    // future caller with the right shape cannot grant a tier without the
    // M-Pesa receipt (the one exception is the owner's own admin approval,
    // which IS the statement check). The guard runs before any patch.
    const fnStart = subs.indexOf("async function activateSubscription(");
    const fnEnd = subs.indexOf("return { plan: subscription.plan, expiresAt };", fnStart);
    const body = subs.slice(fnStart, fnEnd);
    const guardIdx = body.indexOf("assertPaymentConfirmed(opts)");
    expect(guardIdx).toBeGreaterThan(-1);
    expect(guardIdx).toBeLessThan(body.indexOf("ctx.db.patch"));

    const helper = subs.slice(subs.indexOf("function assertPaymentConfirmed("));
    expect(helper).toContain('opts.reviewedBy !== "admin"');
    expect(helper).toContain("Activation refused: no confirmed M-Pesa receipt");
    // The helper must never become a fourth path to the granting function.
    expect(subs.match(/activateSubscription\(/g)).toHaveLength(4);
  });
});

describe("route 1: the MegaPay webhook", () => {
  const body = sliceExport(subs, "export const handleMegapayWebhook");

  it("verifies the HMAC secret before anything else", () => {
    expect(body).toContain("Unauthorized: webhook verification failed.");
  });

  it("a failed webhook result NEVER activates (row stays retryable)", () => {
    expect(body).toContain("if (!args.success)");
    const guardIdx = body.indexOf("if (!args.success)");
    const activateIdx = body.indexOf("activateSubscription");
    expect(guardIdx).toBeLessThan(activateIdx);
    expect(body.slice(guardIdx, activateIdx)).toContain('rejectionReason: `STK failed:');
  });

  it("an amount mismatch throws instead of activating", () => {
    expect(body).toContain("Amount mismatch");
    const mismatchIdx = body.indexOf("Amount mismatch");
    const activateIdx = body.indexOf("activateSubscription");
    expect(mismatchIdx).toBeLessThan(activateIdx);
  });

  it("a webhook WITHOUT an M-Pesa receipt never activates (pay-first rule)", () => {
    // THE LIVE BUG: a distributor saw "Payment confirmed — plan is live"
    // right after pressing OK, before the PIN. ResponseCode 0 alone can
    // only acknowledge the PUSH — money is proven by the receipt, and a
    // completed STK always carries one (the status sweep demands it too).
    // No receipt → the row stays pending for the card check / 2-min sweep.
    const receiptGateIdx = body.indexOf("waiting for the M-Pesa receipt");
    const activateIdx = body.indexOf("activateSubscription");
    expect(receiptGateIdx).toBeGreaterThan(-1);
    expect(receiptGateIdx).toBeLessThan(activateIdx);
    // The gate normalizes the receipt, not merely trims it: MegaPay's
    // dispatch-ack sends the literal placeholder "N/A" with ResponseCode 0,
    // and that non-empty string is what let a plan activate before the PIN.
    // A placeholder normalizes to "" and is treated as no receipt at all.
    expect(body).toContain("const receipt = normalizeMpesaReceipt(args.receipt)");
    // Activation carries the TRIMMED receipt — never the raw optional arg.
    expect(body).toContain("receiptNumber: receipt,");
    expect(body).not.toContain("receiptNumber: args.receipt ?? undefined");
    // And the no-receipt branch returns BEFORE any state change.
    expect(body.slice(body.indexOf("if (!receipt)"), activateIdx)).not.toContain("ctx.db.patch");
  });

  it("is idempotent — a completed row can never activate twice", () => {
    expect(body).toContain('paymentStatus === "completed"');
    expect(body).toContain("alreadyProcessed");
  });
});

describe("route 2: the status completers (sweep + card check)", () => {
  it("_completeStkRow requires a receipt — no receipt, no activation", () => {
    const body = sliceExport(subs, "export const _completeStkRow");
    expect(body).toContain("receipt: v.string()");
    // The receipt is NORMALIZED at this boundary, not passed straight
    // through: MegaPay's dispatch-ack sends the literal placeholder "N/A",
    // and forwarding it verbatim is exactly what granted a plan before the
    // PIN. A placeholder now returns early and the row stays pending.
    expect(body).toContain("normalizeMpesaReceipt(args.receipt)");
    expect(body).toContain("if (!receipt) return;");
    expect(body).toContain("receiptNumber: receipt,");
    expect(body).not.toContain("receiptNumber: args.receipt");
  });

  it("every completer only passes a receipt MegaPay's classifier produced", () => {
    // FOUR consumers, one rule: the 2-minute sweep, the payment card's own
    // status check, the late-payment recovery pass, and the historical
    // placeholder-receipt audit all forward exactly the receipt
    // classifyStkStatus produced — none of them builds one.
    // classifyStkStatus refuses to say "completed" without a real receipt,
    // so each of these is money-proven by construction. Note the audit only
    // SETTLES existing rows (backfill/flag); it never grants a plan.
    expect(subs.match(/receipt: outcome\.receipt/g)).toHaveLength(4);
    for (const marker of [
      "export const stkStatusPoll",
      "export const checkStkStatus",
      "export const recheckExpiredStkPayments",
      "export const auditPlaceholderReceipts",
    ]) {
      expect(sliceExport(subs, marker), marker).toContain("receipt: outcome.receipt");
    }
  });

  it("checkStkStatus is ownership-gated and pending-only", () => {
    const body = sliceExport(subs, "export const checkStkStatus");
    expect(body).toContain("row.userId !== userId");
    expect(body).toContain('row.paymentStatus !== "pending"');
  });

  it("the 2-hour sweep expiry never grants anything", () => {
    const body = sliceExport(subs, "export const _expireStkRow");
    expect(body).toContain('paymentStatus: "expired"');
    expect(body).not.toContain("subscriptionPlan");
    expect(body).not.toContain("activateSubscription");
  });
});

describe("route 3: the owner's manual approval", () => {
  it("adminApprovePayment requires the admin password before activating", () => {
    const body = sliceExport(subs, "export const adminApprovePayment");
    expect(body).toContain("requireAdminPassword(args.adminPassword)");
    const guardIdx = body.indexOf("requireAdminPassword");
    const activateIdx = body.indexOf("activateSubscription");
    expect(guardIdx).toBeLessThan(activateIdx);
  });
});

describe("no payment step can self-grant", () => {
  it("creating a pending payment row never touches the user's plan", () => {
    const body = sliceExport(subs, "export const initiatePayment");
    expect(body).toContain('paymentStatus: "pending"');
    expect(body).not.toContain("subscriptionPlan");
    expect(body).not.toContain("ctx.db.patch(user");
  });

  it("firing an STK push never activates anything", () => {
    const body = sliceExport(subs, "export const startStkPush");
    expect(body).not.toContain("activateSubscription");
    expect(body).not.toContain("subscriptionPlan");
  });

  it("the outcome query is read-only (never patches anything)", () => {
    const body = sliceExport(subs, "export const getStkOutcome");
    expect(body).not.toContain("ctx.db.patch");
    expect(body).not.toContain("activateSubscription");
  });

  it("the browser has no self-serve plan mutation in the Chamber", () => {
    expect(chamber).not.toContain("activateSubscription");
    expect(chamber).not.toContain("subscriptionPlan:");
    expect(chamber).not.toContain("adminApprovePayment");
  });
});

describe("the tier machine reads verified state only", () => {
  it("resolveTier is pure: user fields in, no database, no payment rows", () => {
    const start = miniAi.indexOf("export function resolveTier");
    const next = miniAi.indexOf("export const", start);
    const body = miniAi.slice(start, next);
    expect(body).not.toContain("ctx.db");
    expect(body).not.toContain(".query(");
    expect(body).not.toContain("pending");
  });

  it("premium requires the plan AND an unexpired expiry stamp", () => {
    const start = miniAi.indexOf("export function resolveTier");
    const next = miniAi.indexOf("export const", start);
    const body = miniAi.slice(start, next);
    expect(body).toContain('user.subscriptionPlan === "premium" && user.subscriptionExpiresAt');
    expect(body).toContain('user.subscriptionPlan === "basic" && user.subscriptionExpiresAt');
  });

  it("the dashboard plan read derives from user fields, never payment rows", () => {
    const body = sliceExport(subs, "export const getCurrentPlan");
    expect(body).toContain('user.subscriptionPlan || "free"');
    expect(body).not.toContain('.query("subscriptions")');
  });
});
