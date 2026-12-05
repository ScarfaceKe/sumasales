import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  RECOVERY_GRACE_MS,
  RECOVERY_MAX_ROWS,
  RECOVERY_RECHECK_MS,
  RECOVERY_WINDOW_MS,
  planLabelFor,
  shouldRecoverExpiredPayment,
  type RecoverablePayment,
} from "../convex/paymentRecoveryPolicy";

/**
 * THE LATE-PAYMENT NET.
 *
 * The owner's forever-rule is that money paid for Basic OR Premium always
 * becomes that plan — for every new member, with no manual step. Three
 * verified routes already grant it (webhook, 2-minute sweep, card check), and
 * all of them require a real M-Pesa receipt, so nobody can self-upgrade.
 *
 * The hole these pins close is the one that survives all three: the customer
 * pays, but no receipt reaches us inside the 2-hour window (provider outage,
 * dropped webhook, late PIN). The row was closed as `expired` and the paying
 * customer stayed on Free with the money already in the Till. Recovery
 * re-asks the provider on a slow, bounded cadence, and can only ever activate
 * through the receipt-gated completer — never by writing a plan itself.
 */

const subs = readFileSync(resolve(__dirname, "../convex/subscriptions.ts"), "utf8");
const crons = readFileSync(resolve(__dirname, "../convex/crons.ts"), "utf8");

function sliceExport(src: string, marker: string): string {
  const start = src.indexOf(marker);
  expect(start, marker).toBeGreaterThan(-1);
  const next = src.indexOf("export const", start + marker.length);
  return src.slice(start, next === -1 ? undefined : next);
}

const NOW = 1_800_000_000_000;

const expiredRow = (over: Partial<RecoverablePayment> = {}): RecoverablePayment => ({
  paymentStatus: "expired",
  paymentChannel: "stk",
  requestId: "PFXID2010202615121041417",
  pushedAt: NOW - 3 * 60 * 60 * 1000,
  failedAt: NOW - 2 * 60 * 60 * 1000,
  createdAt: NOW - 3 * 60 * 60 * 1000,
  checkedAt: null,
  ...over,
});

describe("recovery policy — which closed payments are re-asked", () => {
  it("re-asks a closed STK row that still carries a transaction id", () => {
    expect(shouldRecoverExpiredPayment(expiredRow(), NOW)).toBe(true);
  });

  it("never re-asks a payment that already granted its plan", () => {
    expect(shouldRecoverExpiredPayment(expiredRow({ paymentStatus: "completed" }), NOW)).toBe(false);
  });

  it("leaves live rows to the 2-minute sweep", () => {
    expect(shouldRecoverExpiredPayment(expiredRow({ paymentStatus: "pending" }), NOW)).toBe(false);
  });

  it("never asks the provider about a Till/manual row — there is nothing to ask", () => {
    expect(shouldRecoverExpiredPayment(expiredRow({ paymentChannel: "manual_mpesa" }), NOW)).toBe(false);
  });

  it("skips a row with no provider transaction id (unanswerable)", () => {
    expect(shouldRecoverExpiredPayment(expiredRow({ requestId: null }), NOW)).toBe(false);
    expect(shouldRecoverExpiredPayment(expiredRow({ requestId: "" }), NOW)).toBe(false);
  });

  it("waits out the grace period so it never races the main sweep", () => {
    const justClosed = expiredRow({ failedAt: NOW - RECOVERY_GRACE_MS + 1000, checkedAt: null });
    expect(shouldRecoverExpiredPayment(justClosed, NOW)).toBe(false);
    const pastGrace = expiredRow({ failedAt: NOW - RECOVERY_GRACE_MS - 1000, checkedAt: null });
    expect(shouldRecoverExpiredPayment(pastGrace, NOW)).toBe(true);
  });

  it("gives up after the 7-day window", () => {
    const old = expiredRow({
      failedAt: NOW - RECOVERY_WINDOW_MS - 1000,
      pushedAt: NOW - RECOVERY_WINDOW_MS - 2000,
      createdAt: NOW - RECOVERY_WINDOW_MS - 2000,
      checkedAt: null,
    });
    expect(shouldRecoverExpiredPayment(old, NOW)).toBe(false);
  });

  it("honours the 6-hour gap between two checks of the SAME row", () => {
    expect(
      shouldRecoverExpiredPayment(expiredRow({ checkedAt: NOW - RECOVERY_RECHECK_MS + 60_000 }), NOW),
    ).toBe(false);
    expect(
      shouldRecoverExpiredPayment(expiredRow({ checkedAt: NOW - RECOVERY_RECHECK_MS - 60_000 }), NOW),
    ).toBe(true);
  });

  it("is bounded per run — a bad day cannot become a provider storm", () => {
    expect(RECOVERY_MAX_ROWS).toBeGreaterThan(0);
    expect(RECOVERY_MAX_ROWS).toBeLessThanOrEqual(25);
    expect(RECOVERY_RECHECK_MS).toBeGreaterThanOrEqual(60 * 60 * 1000);
    expect(RECOVERY_WINDOW_MS).toBeGreaterThan(RECOVERY_RECHECK_MS);
  });

  it("names both paid plans the way the product does (basic included)", () => {
    expect(planLabelFor("basic")).toBe("Basic");
    expect(planLabelFor("premium")).toBe("Premium + AI");
    expect(planLabelFor("free")).toBe("Free");
  });
});

describe("recovery wiring — it can never mint a plan", () => {
  it("is scheduled hourly, on its own cron name", () => {
    expect(crons).toContain('"megapay-stk-late-payment-recovery"');
    expect(crons).toContain("internal.subscriptions.recheckExpiredStkPayments");
  });

  it("activates ONLY through the receipt-gated completer", () => {
    const body = sliceExport(subs, "export const recheckExpiredStkPayments");
    expect(body).toContain("_completeStkRow");
    expect(body).toContain("classifyStkStatus(data)");
    // The plan write lives solely inside activateSubscription; a second
    // caller here would be a second door into a paid tier.
    expect(body).not.toContain("activateSubscription");
    expect(body).not.toContain("subscriptionPlan");
    expect(body).not.toContain("subscriptionExpiresAt");
  });

  it("still requires a real receipt at the completer it calls", () => {
    const body = sliceExport(subs, "export const _completeStkRow");
    expect(body).toContain("normalizeMpesaReceipt(args.receipt)");
    expect(body).toContain("if (!receipt) return;");
    expect(body).toContain("receiptNumber: receipt");
  });

  it("asks only rows the policy says are due, and stamps before asking", () => {
    const query = sliceExport(subs, "export const _expiredStkRows");
    expect(query).toContain("shouldRecoverExpiredPayment(");
    expect(query).toContain("RECOVERY_MAX_ROWS");
    expect(query).not.toMatch(/\.collect\(\)/);

    const action = sliceExport(subs, "export const recheckExpiredStkPayments");
    const stamp = action.indexOf("_stampStkChecked");
    const providerCall = action.indexOf("fetch(MEGAPAY_STATUS_URL");
    expect(stamp).toBeGreaterThan(-1);
    expect(providerCall).toBeGreaterThan(stamp);
  });

  it("closes a push MegaPay gave no transaction id for, and tells the owner", () => {
    const block = sliceExport(subs, "export const _expireUnverifiableStkRow");
    expect(block).toContain('paymentStatus: "expired"');
    expect(block).toContain('insert("adminAlerts"');
    expect(block).toContain("reference");
    // Still not a route to a paid plan.
    expect(block).not.toContain("subscriptionPlan");
    expect(block).not.toContain("activateSubscription");

    const poll = sliceExport(subs, "export const stkStatusPoll");
    expect(poll).toContain("_expireUnverifiableStkRow");
  });

  it("settles historical placeholder receipts against the provider, without guessing", () => {
    const action = sliceExport(subs, "export const auditPlaceholderReceipts");
    expect(action).toContain("_placeholderReceiptRows");
    expect(action).toContain("_settlePlaceholderRow");
    expect(action).toContain("classifyStkStatus(data)");
    // It settles history; it is not a route into a paid plan.
    expect(action).not.toContain("activateSubscription");
    expect(action).not.toMatch(/subscriptionPlan:\s*"(basic|premium)"/);

    const settle = sliceExport(subs, "export const _settlePlaceholderRow");
    // A real receipt is written back; the plan is untouched.
    expect(settle).toContain("normalizeMpesaReceipt(args.receipt)");
    expect(settle).toContain('reviewedBy: "megapay_receipt_audit"');
    // Only an explicit provider failure can remove a plan, and only when no
    // other receipt-backed payment covers the account.
    expect(settle).toContain("const covered = siblings.some(");
    expect(settle).toContain("if (covered) return \"revoked\" as const;");
    // Revocation only ever downgrades to free.
    expect(settle).toContain('subscriptionPlan: "free"');
    expect(settle).not.toMatch(/subscriptionPlan:\s*"(basic|premium)"/);
    // Inconclusive answers alert the owner and change NOTHING.
    expect(settle).toContain('insert("adminAlerts"');
    expect(crons).toContain('"megapay-placeholder-receipt-audit"');
  });

  it("id-less pushed rows are no longer invisible to the sweep", () => {
    const query = sliceExport(subs, "export const _pendingStkRows");
    // Channel stk is the only requirement — the transaction id is optional.
    expect(query).toContain('r.paymentChannel === "stk"');
    expect(query).not.toContain("&& !!r.stkCheckoutRequestID");
    const poll = sliceExport(subs, "export const stkStatusPoll");
    expect(poll).toContain("if (!row.stkCheckoutRequestID) continue;");
  });
});
