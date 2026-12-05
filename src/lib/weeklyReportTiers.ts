/**
 * WEEKLY REPORT TIER HELPERS — the parts of the four-tier report that must be
 * provably correct without a database.
 *
 * Every distributor gets a Monday report in their own voice:
 *   free, trial, basic, premium.
 *
 * Two facts decide whether that report makes sense:
 *   1. WHY a free user is free (never subscribed / trial ended / paid plan
 *      lapsed). The old report called every ex-trial user "a previous paid
 *      subscriber", which is false, and it had no way to tell a churned
 *      Premium customer from someone who never paid at all.
 *   2. WHAT actually happened (posts, days posted, measured views and
 *      engagement). The daily Meta sync writes those numbers; a counter with
 *      no metricsUpdatedAt stamp is unmeasured and must never be printed as
 *      a factual zero. WhatsApp clicks are measured by the tracked redirect
 *      (`/r/<postId>`): a post's counter only moves when somebody actually
 *      tapped through to the distributor's chat.
 *
 * These helpers are pure so the reports AND the tests use one definition.
 */

export const TRIAL_DURATION_MS = 7 * 24 * 60 * 60 * 1000;
const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;

export type PaidPlan = "basic" | "premium";

export type FreeHistory =
  | { kind: "lapsed_paid"; plan: PaidPlan | null; endedAt: number }
  | { kind: "trial_ended"; endedAt: number }
  | { kind: "never_subscribed" };

function asPaidPlan(value: string | null | undefined): PaidPlan | null {
  return value === "basic" || value === "premium" ? value : null;
}

/**
 * Classify a user the tier resolver has already placed on FREE.
 *
 * Paid evidence outranks trial evidence: a customer who paid and then lapsed
 * must be spoken to as a former customer, not as an expired trial.
 *
 * `lastCompletedPlan` comes from the subscriptions table (the user row's plan
 * label is reset to "free" by the expiry cron, so it cannot carry history).
 */
export function classifyFreeHistory(
  input: {
    trialStartedAt?: number;
    trialEndedAt?: number;
    subscriptionPlan?: string;
    subscriptionStartedAt?: number;
    subscriptionExpiresAt?: number;
    lastCompletedPlan?: string | null;
    lastCompletedEnd?: number | null;
  },
  now = Date.now(),
): FreeHistory {
  const plan =
    asPaidPlan(input.subscriptionPlan) ??
    asPaidPlan(input.lastCompletedPlan);

  const hasPaidEvidence =
    plan !== null ||
    !!input.subscriptionStartedAt ||
    !!input.subscriptionExpiresAt ||
    asPaidPlan(input.lastCompletedPlan) !== null;

  if (hasPaidEvidence) {
    const endedAt =
      input.lastCompletedEnd ??
      input.subscriptionExpiresAt ??
      input.subscriptionStartedAt ??
      (input.trialStartedAt ? input.trialStartedAt + TRIAL_DURATION_MS : now);
    return { kind: "lapsed_paid", plan, endedAt };
  }

  if (input.trialStartedAt) {
    return {
      kind: "trial_ended",
      endedAt: input.trialEndedAt ?? input.trialStartedAt + TRIAL_DURATION_MS,
    };
  }

  return { kind: "never_subscribed" };
}

/**
 * Distinct Nairobi calendar days with at least one published post.
 * A 00:30 EAT post belongs to the Kenyan day, not the previous UTC day.
 */
export function countPostingDays(
  publishedAt: ReadonlyArray<number | undefined>,
  since: number,
): number {
  const days = new Set<string>();
  for (const ts of publishedAt) {
    if (!ts || ts < since) continue;
    days.add(new Date(ts + NAIROBI_OFFSET_MS).toISOString().slice(0, 10));
  }
  return days.size;
}

/** "19 Oct" — the short date the WhatsApp reports use. */
export function formatReportDay(ts: number): string {
  return new Date(ts).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}
