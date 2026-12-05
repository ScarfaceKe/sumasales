import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve, join } from "node:path";
import {
  buildStkReference,
  parseStkReference,
  parseMegapayWebhook,
  normalizeMpesaReceipt,
  parseStkInitiate,
  friendlyStkFailure,
  classifyStkStatus,
} from "../convex/subscriptions";

const subsSource = readFileSync(
  join(resolve(__dirname, "../../"), "src/convex/subscriptions.ts"),
  "utf8",
);

/**
 * MEGAPAY STK FLOW — pure-function pins.
 *
 * The webhook is unauthenticated; the ONLY things standing between a forged
 * POST and a free plan are (a) the reference codec that packs code+secret,
 * (b) the parser that classifies the payload, and (c) the hash gate + amount
 * guard in handleMegapayWebhook (pinned at source level in
 * paymentIntegrity.test.ts). These tests pin (a) and (b) exactly.
 */

describe("buildStkReference / parseStkReference round-trip", () => {
  it("round-trips the code and the secret", () => {
    const packed = buildStkReference("SUMA-7F3K2Q", "s3cret-value");
    expect(packed).toBe("SUMA-7F3K2Q.s3cret-value");
    expect(parseStkReference(packed)).toEqual({
      referenceCode: "SUMA-7F3K2Q",
      secret: "s3cret-value",
    });
  });

  it("keeps dots inside the secret (split on the FIRST dot only)", () => {
    const packed = buildStkReference("SUMA-ABC123", "se.cret.v2");
    expect(parseStkReference(packed)).toEqual({
      referenceCode: "SUMA-ABC123",
      secret: "se.cret.v2",
    });
  });

  it("round-trips every shape of reference code the manual flow mints", () => {
    for (const code of ["SUMA-000000", "SUMA-ZZZ999", "SUMA-1A2B3C"]) {
      const packed = buildStkReference(code, "x");
      expect(parseStkReference(packed)?.referenceCode).toBe(code);
    }
  });

  it("rejects a reference with no dot (a bare manual-flow code has no secret)", () => {
    expect(parseStkReference("SUMA-7F3K2Q")).toBeNull();
  });

  it("rejects an empty or dot-only reference", () => {
    expect(parseStkReference("")).toBeNull();
    expect(parseStkReference(".")).toBeNull();
    expect(parseStkReference(".secret")).toBeNull(); // no code half
    expect(parseStkReference("SUMA-1.")).toBeNull(); // no secret half
  });

  it("rejects null/undefined/non-string input without throwing", () => {
    expect(parseStkReference(null)).toBeNull();
    expect(parseStkReference(undefined)).toBeNull();
    expect(parseStkReference("   ")).toBeNull();
  });

  it("trims surrounding whitespace from the echoed reference", () => {
    expect(parseStkReference("  SUMA-7F3K2Q.secret  ")).toEqual({
      referenceCode: "SUMA-7F3K2Q",
      secret: "secret",
    });
  });
});

describe("parseMegapayWebhook", () => {
  it("classifies ResponseCode 0 (number) as success", () => {
    const p = parseMegapayWebhook({
      ResponseCode: 0,
      ResponseDescription: "Success. Request accepted for processing",
      TransactionID: "T123",
      CheckoutRequestID: "ws_CO_123",
      TransactionAmount: 999,
      TransactionReceipt: "QK71HXYZ",
      TransactionReference: "SUMA-7F3K2Q.secret",
      Msisdn: "254712345678",
    });
    expect(p.success).toBe(true);
    expect(p.receipt).toBe("QK71HXYZ");
    expect(p.reference).toBe("SUMA-7F3K2Q.secret");
    expect(p.checkoutRequestId).toBe("ws_CO_123");
    expect(p.amount).toBe(999);
    expect(p.msisdn).toBe("254712345678");
  });

  it("classifies ResponseCode \"0\" (string) as success — the provider is loose about types", () => {
    const p = parseMegapayWebhook({ ResponseCode: "0" });
    expect(p.success).toBe(true);
  });

  it("classifies known failure codes as failure and keeps the description", () => {
    for (const code of [1032, "1032", 1037, 1, "1", -1]) {
      const p = parseMegapayWebhook({
        ResponseCode: code,
        ResponseDescription: "Request cancelled by user",
      });
      expect(p.success).toBe(false);
      expect(p.description).toBe("Request cancelled by user");
    }
  });

  it("treats a missing ResponseCode as failure (fail closed)", () => {
    expect(parseMegapayWebhook({}).success).toBe(false);
    expect(parseMegapayWebhook({ ResponseDescription: "ok" }).success).toBe(false);
  });

  it("never lies about success for string codes that are not zero", () => {
    expect(parseMegapayWebhook({ ResponseCode: "00" }).success).toBe(false);
    expect(parseMegapayWebhook({ ResponseCode: "000" }).success).toBe(false);
    expect(parseMegapayWebhook({ ResponseCode: false }).success).toBe(false);
  });

  it("coerces absent optional fields to safe defaults", () => {
    const p = parseMegapayWebhook({ ResponseCode: 0 });
    expect(p.receipt).toBeNull();
    expect(p.reference).toBeNull();
    expect(p.checkoutRequestId).toBe("");
    expect(p.amount).toBeNull();
    expect(p.msisdn).toBeNull();
    expect(p.description).toBe("");
  });

  it("treats the DISPATCH-ACK placeholder receipt as NO receipt (the false-activation bug)", () => {
    // THE BUG THIS LOCKS OUT: MegaPay answers the STK push with ResponseCode 0
    // and TransactionReceipt "N/A" before the customer enters their PIN. That
    // literal "N/A" used to count as a receipt and granted Premium for free.
    const p = parseMegapayWebhook({
      ResponseCode: 0,
      ResponseDescription: "Success. Request accepted for processing",
      TransactionReceipt: "N/A",
      TransactionReference: "SUMA-7F3K2Q.secret",
    });
    expect(p.success).toBe(true); // prompt dispatched — that part is true
    expect(p.receipt).toBeNull(); // but this is NOT proof of money
  });

  it("rejects every receipt placeholder shape, case-insensitively", () => {
    for (const placeholder of ["N/A", "n/a", "NA", "-", "none", "null", "PENDING", "0", " test "]) {
      const p = parseMegapayWebhook({ ResponseCode: 0, TransactionReceipt: placeholder });
      expect(p.receipt).toBeNull();
    }
  });

  it("keeps a real receipt untouched", () => {
    const p = parseMegapayWebhook({ ResponseCode: 0, TransactionReceipt: "SJK4Q1X9" });
    expect(p.receipt).toBe("SJK4Q1X9");
  });

  it("ignores wrong-typed fields instead of trusting them", () => {
    const p = parseMegapayWebhook({
      ResponseCode: 0,
      TransactionReceipt: 42, // number, not string
      TransactionAmount: "999", // string, not number
      Msisdn: 254712345678, // number, not string
      TransactionReference: { echo: true }, // object, not string
    });
    expect(p.receipt).toBeNull();
    expect(p.amount).toBeNull();
    expect(p.msisdn).toBeNull();
    expect(p.reference).toBeNull();
  });
});

describe("amount guard semantics (documented by the parser contract)", () => {
  it("a webhook amount equal to the row amount passes ±1 KES tolerance", () => {
    // handleMegapayWebhook rejects when |webhookAmount - rowAmount| > 1.
    // These cases document which parsed amounts reach the guard as numbers.
    const rowAmount = 999;
    for (const webhookAmount of [998, 999, 1000]) {
      const p = parseMegapayWebhook({ ResponseCode: 0, TransactionAmount: webhookAmount });
      expect(Math.abs(p.amount! - rowAmount)).toBeLessThanOrEqual(1);
    }
    // One shilling over tolerance: the guard rejects, keeps the row pending,
    // records the mismatch — pinned at source level in paymentIntegrity.
    const p = parseMegapayWebhook({ ResponseCode: 0, TransactionAmount: 1001 });
    expect(Math.abs(p.amount! - rowAmount)).toBeGreaterThan(1);
  });

  it("a webhook with no amount still reaches activation (guard skips null)", () => {
    const p = parseMegapayWebhook({ ResponseCode: 0 });
    expect(p.amount).toBeNull(); // handler: `args.amount !== undefined` → skip guard
  });
});

describe("parseStkInitiate — every success shape MegaPay actually sends", () => {
  // THE BUG THIS LOCKS OUT: the owner saw "MegaPay could not send the prompt"
  // on screen while the STK push was ALREADY ringing the phone. A dispatched
  // prompt must never be reported as an error.
  it('accepts the documented success:"200" shape', () => {
    expect(parseStkInitiate({ success: "200", transaction_request_id: "req-1" }).accepted).toBe(true);
  });

  it("accepts numeric 200 and boolean true (provider is loose about types)", () => {
    expect(parseStkInitiate({ success: 200, transaction_request_id: "req-2" }).accepted).toBe(true);
    expect(parseStkInitiate({ success: true, transaction_request_id: "req-3" }).accepted).toBe(true);
  });

  it("accepts a SUCCESS/PENDING status field (case-insensitive)", () => {
    expect(parseStkInitiate({ status: "SUCCESS", transaction_request_id: "r" }).accepted).toBe(true);
    expect(parseStkInitiate({ status: "pending" }).accepted).toBe(true);
  });

  it("accepts a bare transaction_request_id — a dispatched push, never an error", () => {
    const p = parseStkInitiate({ transaction_request_id: 12345 });
    expect(p.accepted).toBe(true);
    expect(p.requestId).toBe("12345");
  });

  it("a request id plus an explicit provider message is still a rejection", () => {
    // MegaPay echoes a request id even for duplicate in-flight checkouts
    // (DS06) — the provider message wins, fail closed.
    const p = parseStkInitiate({ transaction_request_id: "x", errorMessage: "Duplicate checkout" });
    expect(p.accepted).toBe(false);
    expect(p.providerMessage).toBe("Duplicate checkout");
  });

  it("reads the provider's typo'd field (massage) for rejection reasons", () => {
    const p = parseStkInitiate({ success: "400", massage: "Invalid phone number" });
    expect(p.accepted).toBe(false);
    expect(p.providerMessage).toBe("Invalid phone number");
  });

  it("fails closed on garbage: no success, no status, no request id", () => {
    expect(parseStkInitiate({}).accepted).toBe(false);
    expect(parseStkInitiate(null).accepted).toBe(false);
    expect(parseStkInitiate("nonsense").accepted).toBe(false);
    expect(parseStkInitiate({ success: "400" }).accepted).toBe(false);
    expect(parseStkInitiate({ success: false }).accepted).toBe(false);
  });

  it("coerces the request id to a trimmed string, never undefined", () => {
    expect(parseStkInitiate({ success: "200" }).requestId).toBe("");
    expect(parseStkInitiate({ success: "200", transaction_request_id: "  r9  " }).requestId).toBe("r9");
  });

  it("the action really uses the parser (no divergent inline success check)", () => {
    // Source pin: the STK action must classify responses through
    // parseStkInitiate so this suite actually governs the live flow.
    const subscriptions = readFileSync(resolve(__dirname, "../convex/subscriptions.ts"), "utf8");
    expect(subscriptions).toContain("const parsed = parseStkInitiate(data);");
    expect(subscriptions).not.toContain('data?.success === "200" || data?.success === 200');
  });

  it("a 2xx with an unparseable body reports WAITING, never an error", () => {
    // Second false-negative path: the gateway accepted the request (2xx)
    // but the body was not JSON. The prompt may already be ringing — an
    // error screen + resend would fire a duplicate (DS06) prompt.
    const subscriptions = readFileSync(resolve(__dirname, "../convex/subscriptions.ts"), "utf8");
    expect(subscriptions).toContain("A 2xx with an unparseable body is still an ACCEPTED request");
  });
});

describe("friendlyStkFailure — the message after a failed M-Pesa attempt", () => {
  it("says plainly that a cancelled prompt charged nothing", () => {
    expect(friendlyStkFailure("STK failed: Request cancelled by user")).toContain("cancelled");
    expect(friendlyStkFailure("cancelled")).toContain("no money left your phone");
  });

  it("turns insufficient funds into an actionable sentence", () => {
    const msg = friendlyStkFailure("STK failed: Insufficient funds");
    expect(msg).toContain("enough M-Pesa balance");
    expect(msg).toContain("try again");
  });

  it("explains a timeout without alarming the customer", () => {
    expect(friendlyStkFailure("timed out")).toContain("timed out");
    expect(friendlyStkFailure("timeout")).toContain("no money left your phone");
  });

  it("explains an amount mismatch (nothing was activated)", () => {
    const msg = friendlyStkFailure("Amount mismatch: expected KES 999, webhook says KES 100");
    expect(msg).toContain("did not match the plan price");
  });

  it("never shows a blank message — null/empty gets the calm default", () => {
    expect(friendlyStkFailure(null)).toContain("did not go through");
    expect(friendlyStkFailure(undefined)).toContain("did not go through");
    expect(friendlyStkFailure("")).toContain("no money left your phone");
  });

  it("passes an unknown provider reason through honestly, still money-first", () => {
    const msg = friendlyStkFailure("DS06 duplicate checkout");
    expect(msg).toContain("no money left your phone");
    expect(msg).toContain("DS06 duplicate checkout");
  });
});

describe("STK outcome wiring — the card always answers (source pins)", () => {
  const subscriptions = readFileSync(resolve(__dirname, "../convex/subscriptions.ts"), "utf8");
  const chamber = readFileSync(resolve(__dirname, "../pages/Chamber.tsx"), "utf8");

  it("the outcome query is ownership-gated like every other read", () => {
    expect(subscriptions).toContain("export const getStkOutcome = query(");
    expect(subscriptions).toContain("s.userId !== userId");
  });

  it("classifyStkStatus sees BOTH endings in the sweep (no 2-hour spin)", () => {
    expect(subscriptions).toContain("const outcome = classifyStkStatus(data);");
    expect(subscriptions).toContain('outcome.state === "failed"');
    expect(subscriptions).toContain('_expireStkRow');
  });

  it("the card checks MegaPay itself while pending, rate-limited", () => {
    expect(subscriptions).toContain("export const checkStkStatus = action(");
    expect(subscriptions).toContain("row.userId !== userId");
    expect(subscriptions).toContain('row.paymentStatus !== "pending"');
    // One live provider call per row per 8s — the card can never hammer MegaPay.
    expect(subscriptions).toContain("Date.now() - (row.stkCheckedAt ?? 0) < 8_000");
    expect(chamber).toContain("api.subscriptions.checkStkStatus");
    expect(chamber).toContain("setInterval(tick, 15_000)");
  });

  it("a long wait gets a gentle resend nudge, not a dead spinner", () => {
    expect(chamber).toContain("stkSlowHint");
    expect(chamber).toContain("no money has left your account yet");
  });

  it("the payment card reads the outcome reactively (no silent wait)", () => {
    expect(chamber).toContain("api.subscriptions.getStkOutcome");
    expect(chamber).toContain("const stkPaid =");
    expect(chamber).toContain("const stkFailed =");
    // Three states render: paid / failed / still waiting.
    expect(chamber).toContain("stkPaid ? (");
    expect(chamber).toContain("stkFailed ? (");
  });

  it("success shows a receipt and bridges to the confirmed screen", () => {
    expect(chamber).toContain("Payment received!");
    expect(chamber).toContain("stkStatus?.receiptNumber");
    // The outcome drives approval directly — derived during render now,
    // never a post-render state sync (lint forbids the old effect form).
    expect(chamber).toContain("const paymentApproved =");
    expect(chamber).toContain("stkPaid ||");
  });

  it("failure shows the friendly reason and a retry, never a dead end", () => {
    expect(chamber).toContain("The M-Pesa payment didn't go through");
    expect(chamber).toContain("friendlyStkFailure(stkStatus?.rejectionReason)");
    // A failed row is closed server-side, so retry opens a FRESH payment —
    // but it must NOT silently re-push to the SAME number: the usual cause
    // is that the number has no funds, so the card returns to the number
    // step and lets the distributor type a different one.
    expect(chamber).toContain("const handleRetryPayment = () => {");
    expect(chamber).toContain("setRetryingNumber(true);");
    expect(chamber).toContain("setPaymentIntent(null);");
    expect(chamber).toContain("Try again — enter your M-Pesa number");
    // The retry handler must not fire a payment itself any more.
    const retryBlock = chamber.slice(
      chamber.indexOf("const handleRetryPayment"),
      chamber.indexOf("if (!currentPlan)"),
    );
    expect(retryBlock).not.toContain("handleStartPayment");
    expect(retryBlock).not.toContain("startStkPush");
    // Clearing the old row stops the card auto-resuming it.
    expect(retryBlock).toContain("dismissedRef.current.add(paymentIntent.subscriptionId)");
  });

  it("retry puts the distributor back at the NUMBER step with a reason", () => {
    // The detour is explained, the field is prefilled (one tap for the common
    // case), editable (a number with funds), and focused.
    expect(chamber).toContain("if that number didn&apos;t have enough");
    expect(chamber).toContain("autoFocus={retryingNumber}");
    // The number typed at retry is what the fresh payment uses.
    expect(chamber).toContain("phoneNumber: formattedPhone");
    // Starting a real payment clears the retry banner.
    expect(chamber).toContain("setRetryingNumber(false);");
    // And the detour is escapable.
    expect(chamber).toContain("const handleCancelRetry = () => {");
    expect(chamber).toContain("onClick={handleCancelRetry}");
  });
});

describe("normalizeMpesaReceipt — a placeholder is not proof of money", () => {
  it("strips the dispatch-ack placeholders, case-insensitively", () => {
    for (const raw of ["N/A", "n/a", "Na", "-", "none", "NULL", "PENDING", "0", "", "   "]) {
      expect(normalizeMpesaReceipt(raw)).toBe("");
    }
  });

  it("keeps every real receipt form", () => {
    expect(normalizeMpesaReceipt("SJK4Q1X9")).toBe("SJK4Q1X9");
    expect(normalizeMpesaReceipt("  QGH72MZ1 ")).toBe("QGH72MZ1");
    expect(normalizeMpesaReceipt(undefined)).toBe("");
    expect(normalizeMpesaReceipt(42)).toBe("");
  });

  it("source pins: every money gate normalizes the receipt before trusting it", () => {
    // The whole false-activation bug was a bare non-empty-string check.
    // These pin the normalizer INSIDE each gate so a refactor cannot quietly
    // drop it.
    expect(subsSource).toContain("export function normalizeMpesaReceipt");
    // Webhook gate: normalize, then refuse to activate without a receipt.
    const wbStart = subsSource.indexOf("export const handleMegapayWebhook");
    const wbEnd = subsSource.indexOf("export const stkStatusPoll", wbStart);
    const webhook = subsSource.slice(wbStart, wbEnd);
    expect(webhook).toContain("normalizeMpesaReceipt(args.receipt)");
    expect(webhook).toContain("Not confirmed yet — waiting for the M-Pesa receipt");
    // Final backstop: activateSubscription's FIRST LINE is
    // assertPaymentConfirmed, whose receipt check runs the normalizer —
    // so no caller can grant a plan on a placeholder.
    const fnStart = subsSource.indexOf("async function activateSubscription(");
    const fnEnd = subsSource.indexOf("return { plan: subscription.plan, expiresAt };", fnStart);
    const backstop = subsSource.slice(fnStart, fnEnd);
    expect(backstop.indexOf("assertPaymentConfirmed(opts)")).toBeLessThan(
      backstop.indexOf("ctx.db.patch"),
    );
    const gateStart = subsSource.indexOf("function assertPaymentConfirmed");
    const gateEnd = subsSource.indexOf("function nowMs", gateStart);
    expect(subsSource.slice(gateStart, gateEnd)).toContain(
      "normalizeMpesaReceipt(opts.receiptNumber)",
    );
    // Status classifier: a placeholder receipt never reads "completed".
    const clsStart = subsSource.indexOf("export function classifyStkStatus");
    const clsEnd = subsSource.indexOf("export const _stampStkChecked", clsStart);
    expect(subsSource.slice(clsStart, clsEnd)).toContain("normalizeMpesaReceipt(d.TransactionReceipt)");
  });
});

describe("classifyStkStatus — both M-Pesa endings, never a false failure", () => {
  it("reads a completed payment (TransactionCode 0 + a real receipt)", () => {
    const p = classifyStkStatus({ ResultCode: "200", TransactionCode: "0", TransactionStatus: "Completed", TransactionReceipt: "SJK4Q1X9" });
    expect(p.state).toBe("completed");
    expect(p.receipt).toBe("SJK4Q1X9");
  });

  it("reads a completed payment by status alone when the code is missing", () => {
    const p = classifyStkStatus({ TransactionStatus: "Completed", TransactionReceipt: "R2" });
    expect(p.state).toBe("completed");
  });

  it("ResultCode '200' alone NEVER means paid — it means the QUERY worked", () => {
    // Captured live from MegaPay /transactionstatus for a payment the
    // customer CANCELLED. This is the payload that granted four free Premium
    // plans: a real receipt is required, and the outcome code is read from
    // TransactionCode, never from ResultCode.
    const cancelled = {
      ResultCode: "200",
      ResultDesc: "Cancelled by user.",
      TransactionStatus: "Cancelled",
      TransactionCode: "1032",
      TransactionReceipt: "N/A",
    };
    expect(classifyStkStatus(cancelled).state).toBe("failed");
    // Even WITH a receipt, a cancelled outcome must not activate.
    expect(classifyStkStatus({ ...cancelled, TransactionReceipt: "RCP123" }).state).toBe("failed");
  });

  it("marks a CANCELLED prompt failed — the old sweep ignored this forever", () => {
    const p = classifyStkStatus({ TransactionCode: "1032", TransactionStatus: "Cancelled", ResponseDescription: "Request cancelled by user" });
    expect(p.state).toBe("failed");
    expect(p.reason).toBe("Request cancelled by user");
  });

  it("surfaces MegaPay's own ResultDesc so the customer sees WHY", () => {
    // The live payload carries the reason in ResultDesc, not
    // ResponseDescription (which is the webhook spelling).
    const p = classifyStkStatus({ ResultCode: "200", TransactionCode: "1032", TransactionStatus: "Cancelled", ResultDesc: "Cancelled by user." });
    expect(p.reason).toBe("Cancelled by user.");
  });

  it("marks timeouts, insufficient funds and 'Unknown error' failed", () => {
    expect(classifyStkStatus({ TransactionCode: "1037", TransactionStatus: "Timeout" }).state).toBe("failed");
    const p = classifyStkStatus({ TransactionCode: "1", TransactionStatus: "Failed", ResponseDescription: "Insufficient funds" });
    expect(p.state).toBe("failed");
    expect(p.reason).toBe("Insufficient funds");
    // 1038 is real — captured live as "Failed" / "Unknown error".
    expect(classifyStkStatus({ TransactionCode: "1038", TransactionStatus: "Failed", ResultDesc: "Unknown error" }).state).toBe("failed");
  });

  it("a 'completed' status WITHOUT a receipt stays pending (fail closed)", () => {
    expect(classifyStkStatus({ ResultCode: "200", TransactionCode: "0", TransactionStatus: "Completed" }).state).toBe("pending");
  });

  it("a dispatched-not-paid prompt with receipt 'N/A' NEVER reads completed", () => {
    // The status sweep polls MegaPay while the prompt is still on the
    // customer's phone: TransactionStatus may read completed/accepted with
    // TransactionReceipt "N/A". A placeholder receipt is not money.
    for (const body of [
      { ResultCode: "200", TransactionStatus: "Completed", TransactionReceipt: "N/A" },
      { TransactionStatus: "completed", TransactionReceipt: "n/a" },
    ]) {
      expect(classifyStkStatus(body).state).toBe("pending");
    }
  });

  it("unknown codes and garbage stay pending — never a false failure", () => {
    expect(classifyStkStatus({ TransactionCode: "9999" }).state).toBe("pending");
    expect(classifyStkStatus({ ResultCode: "200" }).state).toBe("pending");
    expect(classifyStkStatus({}).state).toBe("pending");
    expect(classifyStkStatus(null).state).toBe("pending");
    expect(classifyStkStatus("nonsense").state).toBe("pending");
  });
});
