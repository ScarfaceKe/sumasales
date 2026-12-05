import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * PAYMENT INTEGRITY.
 *
 * The hole this exists to keep closed: `initiatePayment` used to return the
 * per-payment callback secret to the browser, and `handlePaymentCallback` was
 * a public mutation. Together those were a self-service free upgrade —
 *
 *   initiatePayment({plan:"premium"}) -> read callbackSecret off the response
 *   -> handlePaymentCallback({success:true, callbackSecret}) -> Premium, KES 0
 *
 * — and the UI compounded it by showing "Payment Successful!" three seconds
 * after a call that had moved no money at all.
 *
 * These are source-level contract tests on purpose: the failure mode is a
 * wiring mistake that compiles fine and only shows up as revenue loss.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const subs = read("src/convex/subscriptions.ts");
const http = read("src/convex/http.ts");
const chamber = read("src/pages/Chamber.tsx");
const admin = read("src/pages/Admin.tsx");
const schema = read("src/convex/schema.ts");
const crons = read("src/convex/crons.ts");

describe("payment integrity", () => {
  it("never hands the callback secret to the browser", () => {
    // The secret is generated server-side and belongs to the payment provider.
    const initiate = subs.slice(
      subs.indexOf("export const initiatePayment"),
      subs.indexOf("export const getMyPayments"),
    );
    expect(initiate).toContain("generatePaymentCallbackSecret()");
    // The trap: `return { ..., callbackSecret }` hands the bearer token to
    // whoever called the mutation. Any occurrence in the return block is a
    // regression, even if the code "looks" different.
    expect(initiate).not.toMatch(/callbackSecret[,:]/);
  });

  it("the manual proof path is GONE — no second door to a plan", () => {
    // With STK live, the old "submit a confirmation code, owner approves"
    // flow was the weak link: a code typed into the form proves nothing.
    // Nobody can claim a plan by pasting a number anymore.
    expect(subs).not.toContain("export const submitPaymentProof");
    expect(subs).not.toContain("export const handlePaymentCallback");
    // The legacy header-secret HTTP branch is gone too — one door only.
    expect(http).not.toContain("x-payment-secret");
    expect(http).toContain('reason: "unrecognized payload"');
  });

  it("routes MegaPay webhook payloads through the hash-gated handler", () => {
    // The provider's shape (ResponseCode/TransactionReference/CheckoutRequestID)
    // is detected, and anything else is ack-rejected with 200 so MegaPay
    // does not retry-storm an unfixable webhook.
    const megapayIdx = http.indexOf("isMegapayShape");
    expect(megapayIdx).toBeGreaterThan(-1);
    expect(http).toContain("internal.subscriptions.handleMegapayWebhook");
    expect(http).toContain('reason: "no reference"');
    expect(http).toContain('"rejected"');
  });

  it("has exactly one function that turns a payment into an active plan", () => {
    // adminApprovePayment (owner backstop), the MegaPay webhook (hash-gated)
    // and the status poll (own-credential authenticated) ALL go through
    // activateSubscription. Any extra path would be a new way to mint a
    // paid plan.
    const callers = subs.match(/activateSubscription\(/g) ?? [];
    // 1 definition + 3 call sites
    expect(callers.length).toBe(4);
    expect(subs).toContain("async function activateSubscription(");
  });

  it("the MegaPay webhook grants a plan ONLY behind the hash gate", () => {
    // The provider posts with NO auth header, so the per-payment secret
    // echoed in `reference` is the only trust anchor. The verification call
    // must exist in handleMegapayWebhook and must precede the activate call.
    const start = subs.indexOf("export const handleMegapayWebhook");
    const end = subs.indexOf("export const stkStatusPoll", start);
    const block = subs.slice(start, end);
    expect(block).toContain("verifyPaymentCallbackSecret({");
    expect(block).toContain("Unauthorized: webhook verification failed.");
    // Amount guard: a webhook claiming a different price must not activate.
    const gate = block.indexOf("verifyPaymentCallbackSecret({");
    const amountGuard = block.indexOf("Amount mismatch");
    const activate = block.indexOf("activateSubscription(");
    expect(gate).toBeGreaterThan(-1);
    expect(amountGuard).toBeGreaterThan(gate);
    expect(activate).toBeGreaterThan(amountGuard);
  });

  it("a failed STK attempt stays retryable, a completed one stays idempotent", () => {
    const start = subs.indexOf("export const handleMegapayWebhook");
    const end = subs.indexOf("export const stkStatusPoll", start);
    const block = subs.slice(start, end);
    // Failed push: row stays pending (customer can retry the same push).
    expect(block).toContain("STK failed:");
    expect(block).not.toContain('paymentStatus: "failed"');
    // Completed row short-circuits BEFORE any patch (webhook retries).
    const completedShortCircuit = block.indexOf('paymentStatus === "completed"');
    const firstPatch = block.indexOf("ctx.db.patch");
    expect(completedShortCircuit).toBeGreaterThan(-1);
    expect(completedShortCircuit).toBeLessThan(firstPatch);
  });

  it("STK push actions read the payment row through internal queries only", () => {
    // Actions cannot use ctx.db; reaching for it would fail at runtime and
    // pinning the internalQuery route keeps the ownership check explicit.
    expect(subs).toContain("internal.subscriptions._getSubscriptionRow");
    expect(subs).toContain("This payment belongs to another account.");
    expect(subs).toContain("This payment is already completed and active.");
  });

  it("the never-miss poll exists and expires abandoned STK pushes", () => {
    expect(crons).toContain("megapay-stk-status-poll");
    expect(crons).toContain("stkStatusPoll");
    const start = subs.indexOf("export const stkStatusPoll");
    const end = subs.indexOf("export const _pendingStkRows", start);
    const block = subs.slice(start, end);
    expect(block).toContain("GIVE_UP_MS");
    expect(block).toContain("_completeStkRow");
    expect(block).toContain("_expireStkRow");
  });

  it("gates every way of granting a plan", () => {
    expect(subs).toContain("export const adminApprovePayment = mutation({");
    expect(subs).toContain("await requireAdminPassword(args.adminPassword);");
    // Ownership: a customer may only act on their OWN payment.
    expect(subs).toContain("This payment belongs to another account.");
  });

  it("has NO other door to a paid plan, on basic OR premium", () => {
    // THE OWNER'S HARD RULE: no customer may ever hold basic/premium without
    // real M-Pesa money behind it. Two writes grant a paid tier:
    //   paymentStatus: "completed"  and  subscriptionPlan: <paid plan>
    // Both must exist exactly ONCE in the whole backend, and both must sit
    // inside activateSubscription behind assertPaymentConfirmed. A second
    // writer in any convex module is a second way to mint a paid plan.
    const convexDir = join(root, "src/convex");
    const grantWriters: string[] = [];
    for (const file of readdirSync(convexDir)) {
      if (!file.endsWith(".ts") || file === "schema.ts") continue;
      const src = read(`src/convex/${file}`);
      const paid = /subscriptionPlan:\s*"(basic|premium)"/.test(src);
      const completed = src.includes('paymentStatus: "completed"');
      if (paid || completed) grantWriters.push(file);
    }
    expect(grantWriters).toEqual(["subscriptions.ts"]);

    // In that file, both writes live inside activateSubscription, gated.
    const fnStart = subs.indexOf("async function activateSubscription(");
    const fnEnd = subs.indexOf("return { plan: subscription.plan, expiresAt };", fnStart);
    const grant = subs.slice(fnStart, fnEnd);
    expect(grant).toContain('paymentStatus: "completed"');
    expect(grant).toContain("subscriptionPlan: subscription.plan");
    expect(grant.indexOf("assertPaymentConfirmed(opts)")).toBeLessThan(
      grant.indexOf("ctx.db.patch"),
    );
    // Exactly one occurrence of the paid-plan writer in the entire file.
    expect(subs.split("subscriptionPlan: subscription.plan").length - 1).toBe(1);
    expect(subs.split('paymentStatus: "completed"').length - 1).toBe(1);
  });

  it("a placeholder receipt can never activate from ANY entry point", () => {
    // Belt and braces: the poll-side mutation normalizes at its own boundary,
    // so a mis-wired sweep cannot pass "N/A" through to the plan grant.
    const start = subs.indexOf("export const _completeStkRow");
    const block = subs.slice(start, subs.indexOf("export const _expireStkRow", start));
    expect(block).toContain("normalizeMpesaReceipt(args.receipt)");
    expect(block).toContain("if (!receipt) return;");
    // The webhook gate keeps refusing rather than activating on no receipt,
    // and returns BEFORE it can reach the grant.
    const wbStart = subs.indexOf("export const handleMegapayWebhook");
    const wbEnd = subs.indexOf("export const stkStatusPoll", wbStart);
    const webhook = subs.slice(wbStart, wbEnd);
    expect(webhook).toContain("if (!receipt)");
    const noReceipt = webhook.indexOf("if (!receipt)");
    const activateCall = webhook.indexOf("const result = await activateSubscription(");
    expect(noReceipt).toBeGreaterThan(-1);
    expect(activateCall).toBeGreaterThan(-1);
    expect(noReceipt).toBeLessThan(activateCall);
    // The status classifier cannot report a placeholder as a completion:
    // the receipt is normalized BEFORE the completion decision reads it.
    const clsStart = subs.indexOf("export function classifyStkStatus");
    const clsEnd = subs.indexOf("export const _stampStkChecked", clsStart);
    const cls = subs.slice(clsStart, clsEnd);
    const normIdx = cls.indexOf("normalizeMpesaReceipt(d.TransactionReceipt)");
    // The return that actually declares a completion (not the type union).
    const doneIdx = cls.indexOf('return { state: "completed"');
    expect(normIdx).toBeGreaterThan(-1);
    expect(doneIdx).toBeGreaterThan(-1);
    expect(normIdx).toBeLessThan(doneIdx);
    // And that decision is still gated on the receipt being non-empty, with
    // the outcome read from TransactionCode/TransactionStatus — NEVER from
    // ResultCode, which MegaPay returns as "200" even for a CANCELLED payment.
    expect(cls).toContain('if (receipt && (status === "completed" || outcomeCode === "0"))');
    expect(cls).toContain('d.TransactionCode');
    expect(cls).not.toContain('code === "200"');
  });

  it("trial and expiry paths can only ever DOWNGRADE to free", () => {
    // A trial is free-tier with AI access — it must never write a paid plan.
    const trialStart = subs.indexOf("export const startTrial");
    const trialEnd = subs.indexOf("export const checkTrialEnd", trialStart);
    const trial = subs.slice(trialStart, trialEnd);
    expect(trial).toContain('subscriptionPlan: "free"');
    expect(trial).not.toMatch(/subscriptionPlan:\s*"(basic|premium)"/);
    // The expiry sweeps only take plans AWAY — never grant one.
    for (const file of ["src/convex/subscriptionGuardian.ts", "src/convex/users.ts", "src/convex/profiles.ts"]) {
      const src = read(file);
      expect(
        /subscriptionPlan:\s*"(basic|premium)"/.test(src),
        `${file} must never grant a paid plan`,
      ).toBe(false);
    }
  });

  it("refuses to start a payment without a way to collect it", () => {
    // No Till configured and no STK provider => say so, do not pretend.
    expect(subs).toContain("Payments are not available yet");
  });

  it("never tells a customer their payment succeeded before it is verified", () => {
    // The single most damaging string in the old build.
    expect(chamber).not.toContain("Payment Successful!");
    expect(chamber).not.toContain("setPaymentSuccess");
    expect(chamber).not.toContain("showSTKPush");
    // Success is only ever shown AFTER the provider confirmed, via the
    // payment-status poll flipping the row to completed.
    expect(chamber).toContain("paymentApproved");
    expect(chamber).toContain("status === \"completed\"");
  });

  it("gives the owner a queue to see payments in", () => {
    expect(admin).toContain("PaymentQueueTab");
    expect(admin).toContain('"payments"');
  });

  it("the owner's phone hears about every auto-activated payment", () => {
    // With no manual step, the webhook/poll path must still notify the
    // owner — revenue visibility without opening the admin panel.
    const fnStart = subs.indexOf("async function activateSubscription(");
    const fnEnd = subs.indexOf("return { plan: subscription.plan, expiresAt };", fnStart);
    const block = subs.slice(fnStart, fnEnd);
    expect(block).toContain('opts.reviewedBy?.startsWith("megapay")');
    expect(block).toContain("OWNER_WHATSAPP");
    expect(block).toContain("internal.waRouter.sendWhatsApp");
  });

  it("the customer hears the moment their plan activates", () => {
    // activateSubscription is the ONLY plan-granting function; both callers
    // are post-verification (admin approval, secret-checked callback), so a
    // confirmation sent there is honest by construction.
    const fnStart = subs.indexOf("async function activateSubscription(");
    const fnEnd = subs.indexOf("return { plan: subscription.plan, expiresAt };", fnStart);
    const block = subs.slice(fnStart, fnEnd);
    expect(block).toContain("internal.waRouter.sendWhatsApp");
    expect(block).toContain("Payment confirmed");
    // It goes to the CUSTOMER's number, and states the expiry date.
    expect(block).toContain("user.whatsappNumber");
    expect(block).toContain("Plan valid until");
  });

  it("no payment WhatsApp bypasses the quiet-hours router", () => {
    // Every send routes through waRouter (which defers 21:00–06:00 Nairobi
    // for non-digest sends) — never a raw bridge fetch in this file.
    expect(subs).not.toContain("wa.me");
  });

  it("checks the Till is configured BEFORE creating a payment row", () => {
    // The order is the whole bug: a row written first, then the "payments are
    // not available" throw, left the customer holding a pending payment they
    // could not clear — and the dedupe check then refused every future
    // attempt. One failed attempt, permanently unable to pay.
    const start = subs.indexOf("export const initiatePayment");
    const end = subs.indexOf("export const getMyPayments");
    const body = subs.slice(start, end);
    const tillCheck = body.indexOf("if (!till)");
    const insert = body.indexOf('ctx.db.insert("subscriptions"');
    expect(tillCheck).toBeGreaterThan(-1);
    expect(insert).toBeGreaterThan(-1);
    expect(tillCheck, "the Till check must come before the insert").toBeLessThan(insert);
  });

  it("reads the Till per request, not once at module load", () => {
    // Convex keeps warm isolates. A constant captured at module load keeps
    // whatever value existed when the isolate started, so setting the Till in
    // the dashboard could leave the payment page saying "not available yet"
    // for as long as that isolate lived. Reading per call makes it immediate.
    expect(subs).toContain("function mpesaTill()");
    expect(subs).not.toMatch(/const MPESA_TILL =/);
    expect(subs).toContain("MPESA_TILL_NUMBER");
    expect(subs).toContain("Read PER REQUEST");
  });

  it("a started payment goes stale instead of blocking the customer forever", () => {
    // Old pending rows must NEVER block a new payment: the dedupe that matched
    // ANY row with the plan (even completed/expired ones) made the Chamber
    // feel dead — every tap threw "already pending". Only a payment started
    // within the last 2 minutes (one prompt in flight) is refused.
    expect(subs).toContain("PENDING_PAYMENT_TTL_MS");
    const start = subs.indexOf("export const initiatePayment");
    const end = subs.indexOf("export const getMyPayments");
    const body = subs.slice(start, end);
    expect(body).toContain('paymentStatus: "expired"');
    expect(body).toContain("DOUBLE_TAP_WINDOW_MS");
    expect(body).toContain("justStarted");
    // The old all-statuses blocker must be gone.
    expect(body).not.toContain("alreadyPending");
  });

  it("the admin payment queue is bounded", () => {
    // The queue grows with every paying customer, and the owner works the top
    // of it. An unbounded read here is a read that eventually fails.
    const start = subs.indexOf("export const adminListPendingPayments");
    const body = subs.slice(start, start + 1200);
    expect(body).toContain(".take(200)");
    expect(body).not.toMatch(/\.collect\(\)/);
  });

  it("records what is needed to match a payment to a statement", () => {
    for (const field of [
      "referenceCode",
      "proofCode",
      "paymentChannel",
      "reviewedBy",
    ]) {
      expect(schema).toContain(field);
    }
    expect(schema).toContain('v.literal("payment_pending")');
  });

  // ═══ ANTI-BYPASS: nobody pays themselves, nobody lies about paying ═══

  it("the amount is decided by the server, never the client", () => {
    // initiatePayment reads PLAN_PRICES[args.plan] server-side. A tampered
    // client can only name a plan that exists at a price we set.
    const start = subs.indexOf("export const initiatePayment");
    const end = subs.indexOf("export const getMyPayments");
    const body = subs.slice(start, end);
    expect(body).toContain("PLAN_PRICES[args.plan]");
    expect(body).not.toContain("args.amount");
  });

  it("the webhook amount guard pins activation to the exact plan price", () => {
    // Even MegaPay sending a wrong amount (or a forged webhook guessing a
    // secret) cannot activate a plan at a price nobody pays.
    const start = subs.indexOf("export const handleMegapayWebhook");
    const end = subs.indexOf("export const stkStatusPoll", start);
    const block = subs.slice(start, end);
    expect(block).toContain("Amount mismatch");
    expect(block).toContain("Math.abs(args.amount - subscription.amount) > 1");
  });

  it("STK prompts are rate-limited per payment row", () => {
    // One live prompt per row per 2 minutes: spammers cannot ring a phone
    // off its hinges, and attackers cannot burn unlimited push attempts.
    expect(subs).toContain("STK_PUSH_COOLDOWN_MS");
    expect(subs).toContain("stkPushedAt");
    expect(schema).toContain("stkPushedAt");
  });

  it("the cooldown gates the secret rotation (never the other way round)", () => {
    // If the hash rotated while a prompt from the previous push was still
    // live on the customer's phone, that prompt's webhook would fail the
    // hash gate. Cooldown refusal must precede _storeStkSecretHash.
    const start = subs.indexOf("export const startStkPush");
    const end = subs.indexOf("export const _getSubscriptionRow", start);
    const body = subs.slice(start, end);
    const cooldown = body.indexOf("STK_PUSH_COOLDOWN_MS");
    const secretStore = body.indexOf("_storeStkSecretHash");
    expect(cooldown).toBeGreaterThan(-1);
    expect(secretStore).toBeGreaterThan(cooldown);
  });

  it("startStkPush RETURNS ok/error — actions mask thrown errors", () => {
    // Convex actions surface only "Server Error called by client" to the
    // browser. Every customer-facing outcome must be a return value.
    const start = subs.indexOf("export const startStkPush");
    const end = subs.indexOf("export const _getSubscriptionRow", start);
    const body = subs.slice(start, end);
    expect(body).toContain("ok: false as const");
    expect(body).toContain("ok: true as const");
    // No bare customer-facing throws inside the action.
    expect(body).not.toContain('throw new Error("');
  });

  it("the status poll uses the real push time, not the row creation time", () => {
    // Polling rows from createdAt made resent prompts pollable too early.
    const poll = subs.slice(
      subs.indexOf("export const _pendingStkRows"),
      subs.indexOf("export const _completeStkRow"),
    );
    expect(poll).toContain("stkPushedAt ?? r.createdAt");
  });

  // ═══ THE TIER JOURNEY: free → trial → basic → premium → expiry ═══

  it("Premium customers see their plan — no redirect steals the view", () => {
    // The old redirect effect fired before the Premium view rendered, so
    // paying customers never saw the Chamber and it looked broken. Dashboard
    // BUTTONS are fine — an automatic navigate() in an effect is not.
    expect(chamber).not.toContain("If user is on Premium, redirect");
    expect(chamber).not.toMatch(/useEffect\(\(\) => \{\s*\n\s*if \(currentPlan[^}]*navigate/);
    expect(chamber).toContain("on the top plan");
  });

  it("Inner Circle members are treated as the top tier (no buy flow)", () => {
    // effectivePlan is premium for Inner Circle, but isSubscriptionActive is
    // false — without this, top-tier members would be shown the buy flow.
    expect(chamber).toContain("currentPlan.innerCircleActive");
  });

  it("the expiry cron is paged — a failed downgrade is free Premium forever", () => {
    // One unbounded collect() over all subscribers fails once the base grows,
    // and expired users would keep paid features. The walk MUST be by_id
    // across all users (plan filtered in memory): a per-plan cursor inside
    // the by_plan index does not resume correctly and can SKIP expired users.
    const start = subs.indexOf("export const cronCheckSubscriptionExpiry");
    const body = subs.slice(start, start + 3200);
    expect(body).not.toMatch(/\.collect\(\)/);
    expect(body).toContain('.withIndex("by_id"');
    expect(body).toContain(".take(PAGE)");
    expect(body).toContain("allUsers.length === PAGE");
    expect(body).toContain("cronCheckSubscriptionExpiry, {");
  });

  it("expiry clears the paid state so the user returns to a clean free tier", () => {
    const start = subs.indexOf("export const cronCheckSubscriptionExpiry");
    const body = subs.slice(start, start + 3000);
    expect(body).toContain('subscriptionPlan: "free"');
    // Patching undefined DELETES the field in Convex — the intended cleanup.
    expect(body).toContain("subscriptionExpiresAt: undefined");
  });

  it("upgrades carry over remaining days (renewals stack, never truncate)", () => {
    // A Basic user upgrading to Premium must not lose the days they paid for.
    const fnStart = subs.indexOf("async function activateSubscription(");
    const block = subs.slice(fnStart, fnStart + 1200);
    expect(block).toContain("user?.subscriptionExpiresAt && user.subscriptionExpiresAt > now");
    expect(block).toContain("start + SUBSCRIPTION_DURATION_MS");
  });

  it("paying ends the trial clock (trial cannot outlive a paid plan)", () => {
    const fnStart = subs.indexOf("async function activateSubscription(");
    const block = subs.slice(fnStart, fnStart + 1400);
    expect(block).toContain("trialEndedAt");
  });

  it("a paid-after-expiry payment still activates (hash-first lookup)", () => {
    // The customer entered their PIN while the row was already expired —
    // the money is REAL and must activate. The webhook matches the row by
    // the unguessable per-push secret hash, not by pending status.
    const start = subs.indexOf("export const handleMegapayWebhook");
    const end = subs.indexOf("export const stkStatusPoll", start);
    const block = subs.slice(start, end);
    expect(block).toContain("megapaySecretHash === presentedHash0");
  });

  it("M-Pesa money can only land on the registered Till", () => {
    // MegaPay initiates every push against the Till bound to the MegaPay
    // ACCOUNT (server-side credentials) — the msisdn in the request is only
    // who gets prompted. There is no client-controlled destination field:
    // the request body is built entirely from env + the server-side row.
    const start = subs.indexOf("export const startStkPush");
    const end = subs.indexOf("export const _getSubscriptionRow", start);
    const body = subs.slice(start, end);
    // The initiate body contains ONLY provider creds + row data — no
    // destination/account field a client could influence.
    expect(body).toContain("api_key: cfg.apiKey");
    expect(body).toContain("msisdn: subscription.mpesaPhoneNumber");
    expect(body).not.toMatch(/\b(account|till|paybill|destination)\s*:/i);
  });

  it("Chamber shows exactly what is being paid for before the PIN", () => {
    // Both the start card and the waiting card name the plan and the price.
    expect(chamber).toContain('Premium + AI" : "Basic"} Plan');
    expect(chamber).toContain("KES {paymentIntent.amount?.toLocaleString()}");
    // The start button itself carries the price.
    expect(chamber).toContain('Pay KES {selectedPlan === "premium" ? "2,999" : "999"}');
  });
});

describe("operator revocation (source pins)", () => {
  // The function that exists because the placeholder-receipt bug granted a
  // plan with no money taken, and adminRejectPayment refuses completed rows.
  const start = subs.indexOf("export const _revokeSubscription");
  const end = subs.indexOf("MEGAPAY WEBHOOK CONSUMER", start);
  const body = subs.slice(start, end);

  it("exists, is INTERNAL, and downgrades the account properly", () => {
    expect(start).toBeGreaterThan(-1);
    expect(body).toContain("internalMutation({");
    // Not a public mutation: Convex internal functions are unreachable from
    // the client API, so this cannot be self-served by a signed-in user.
    expect(body).not.toMatch(/=\s*mutation\(/);
    // Clean free state — the same shape the expiry cron writes.
    expect(body).toContain('subscriptionPlan: "free"');
    expect(body).toContain("subscriptionStartedAt: undefined");
    expect(body).toContain("subscriptionExpiresAt: undefined");
    // And it does the side effects a hand-edited DB would skip.
    expect(body).toContain('query("agentStatus")');
    expect(body).toContain("internal.storeAI.syncOpenReplyCampaigns");
  });

  it("can never become a second door into activation", () => {
    // The whole paid-plan invariant rests on one writer each. Revocation must
    // not add a second.
    expect(body).not.toContain('paymentStatus: "completed"');
    expect(body).not.toMatch(/subscriptionPlan:\s*"(basic|premium)"/);
    // It only ever downgrades rows it finds already completed.
    expect(body).toContain('row.paymentStatus === "completed"');
    expect(body).toContain('paymentStatus: "failed"');
  });

  it("is honestly named — it does NOT check the receipt", () => {
    // It closes EVERY completed row regardless of receipt, so an "unpaid"
    // name would imply a self-protection it does not have: an operator could
    // strip a real paying customer believing the function would stop itself.
    expect(subs).not.toContain("_revokeUnpaidSubscription");
    expect(body).not.toContain("mpesaReceiptNumber");
    // The reason is recorded either way, so the audit trail says why.
    expect(body).toContain("rejectionReason: args.reason.slice(0, 300)");
    expect(body).toContain('reviewedBy: "admin_revoke"');
  });
});

describe("failed-payment retry returns to the NUMBER step (source pins)", () => {
  // The failure mode: the number typed had no funds, and retry silently
  // re-pushed the SAME number, so it failed again with no way to correct it.
  it("leaving or re-choosing clears the retry reason — no stale banner", () => {
    // "Cancel and start over" and picking a plan again both abandon the
    // detour. Without these the "your last payment didn't go through" banner
    // greets them on an unrelated, brand-new upgrade attempt.
    const cancel = chamber.slice(
      chamber.indexOf("const handleCancelPayment"),
      chamber.indexOf("const handleCancelRetry"),
    );
    expect(cancel).toContain("setRetryingNumber(false);");
    const select = chamber.slice(
      chamber.indexOf("const handleSelectPlan"),
      chamber.indexOf("const handleStartPayment"),
    );
    expect(select).toContain("setRetryingNumber(false);");
  });
});
