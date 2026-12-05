/**
 * PAYMENT RECOVERY POLICY — "the money ALWAYS becomes the plan."
 *
 * The owner's forever-rule: every new member who pays for Basic or Premium
 * gets that plan, with no manual step and no way to fall through the cracks.
 * Three verified routes already grant a plan (MegaPay webhook, the 2-minute
 * status sweep, the payment card's own check), and all of them require a
 * REAL M-Pesa receipt — so nobody can pay themselves a plan for free.
 *
 * What this policy covers is the OTHER failure: the customer paid, the money
 * is in the Till, and no receipt ever reached us in time. The sweep gives up
 * on a prompt 2 hours after the push (correctly — most abandoned prompts are
 * abandoned) and marks the row `expired`. Before this recovery pass, that was
 * the end of the story: a late confirmation, a provider outage during the
 * window, or a lost webhook left a paying customer on Free while the money
 * sat in the Till. The customer sees "didn't go through" and pays nothing
 * more — the worst possible outcome for both sides.
 *
 * So an expired row that still carries the provider's transaction id is
 * re-asked, on a slow cadence inside a bounded window, until it either
 * confirms (→ activation through the SAME single granting function) or ages
 * out. Recovery never invents a plan: it only forwards a receipt MegaPay
 * itself returns, which is why it reuses `_completeStkRow` — the one path
 * that has the receipt gate.
 *
 * PURE + BOUNDED byte-for-byte on purpose: cron cost must stay predictable
 * no matter how many abandoned prompts accumulate.
 */

/** How long a closed payment stays eligible for a late-confirmation recheck. */
export const RECOVERY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Minimum gap between two rechecks of the SAME row. A payment that lands
 * late is late by minutes, not by seconds — 6 hours still catches it within
 * the same day while keeping the provider call count tiny.
 */
export const RECOVERY_RECHECK_MS = 6 * 60 * 60 * 1000;

/**
 * Grace after the row closed before the first recheck. The main 2-minute
 * sweep is authoritative while it is still working; recovery must not race
 * it with a second, differently-timed provider call.
 */
export const RECOVERY_GRACE_MS = 10 * 60 * 1000;

/** Hard cap per run — one bad day cannot turn this into a provider storm. */
export const RECOVERY_MAX_ROWS = 10;

export type RecoverablePayment = {
  paymentStatus: string;
  paymentChannel?: string | null;
  /** MegaPay's own transaction id — the ONLY key its status API accepts. */
  requestId?: string | null;
  pushedAt?: number | null;
  failedAt?: number | null;
  createdAt: number;
  checkedAt?: number | null;
};

/**
 * Should this closed payment be re-asked right now?
 *
 * Exactly the rows where a real charge could still be hiding:
 *  - `expired` only (a completed row already granted its plan; a pending one
 *    is the main sweep's job),
 *  - STK channel only (a Till/manual row has no provider transaction to ask
 *    about — there is nothing to query),
 *  - a transaction id on the row (without it the provider cannot answer),
 *  - inside the 7-day window, past the grace period, and not checked in the
 *    last 6 hours.
 */
export function shouldRecoverExpiredPayment(row: RecoverablePayment, now: number): boolean {
  if (row.paymentStatus !== "expired") return false;
  if (row.paymentChannel !== "stk") return false;
  if (!row.requestId) return false;

  const anchor = row.failedAt ?? row.pushedAt ?? row.createdAt;
  const age = now - anchor;
  if (age < RECOVERY_GRACE_MS) return false;
  if (age > RECOVERY_WINDOW_MS) return false;
  if (row.checkedAt && now - row.checkedAt < RECOVERY_RECHECK_MS) return false;
  return true;
}

/**
 * The two plan names as the customer sees them. Shared so a recovery message
 * (and the admin alert) never says "premium" where the product says
 * "Premium + AI".
 */
export function planLabelFor(plan: "free" | "basic" | "premium"): string {
  if (plan === "premium") return "Premium + AI";
  return plan === "basic" ? "Basic" : "Free";
}
