/**
 * TRIAL AUTO-START ELIGIBILITY (owner's rule — updated)
 *
 * The 7-day free trial does NOT start at signup or login. It starts only once
 * the newcomer has FINISHED onboarding:
 *
 *   · they chose their products (at least one selection exists), AND
 *   · they connected at least one social account (Facebook / Instagram /
 *     TikTok — any connection lane).
 *
 * Until BOTH are true the account stays on the free plan with no trial clock
 * running. Starting it earlier would burn days of a seven-day trial while the
 * person is still picking products or connecting their page — and then the
 * first auto-post lands after the clock has already moved.
 *
 * Accounts that existed BEFORE the signup-flow cutover are still not
 * auto-trialed; they keep the explicit plans-page entry point.
 */

/** Accounts created on/after this instant are auto-start eligible. */
export const TRIAL_AUTO_START_CUTOVER_MS = Date.UTC(2026, 8, 22); // 2026-09-22 00:00 UTC

export interface TrialAutoStartInput {
  isAnonymous: boolean;
  accountCreatedAt: number | null | undefined;
  /** At least one product chosen (an active distributor selection). */
  hasChosenProducts?: boolean;
  /** At least one social account connected, any lane. */
  hasConnectedSocial?: boolean;
  isTrialActive?: boolean;
  isSubscriptionActive?: boolean;
  trialStartedAt?: number | null;
  innerCircleActive?: boolean;
}

/**
 * True only for a real (non-guest) account that has never trialed, never
 * subscribed, is not an Inner Circle member, was created after the cutover,
 * AND has completed onboarding (products chosen + a social connected).
 * Fail-closed everywhere: an unknown account age OR an unknown onboarding
 * state is never auto-granted.
 */
export function shouldAutoStartTrial(input: TrialAutoStartInput): boolean {
  if (input.isAnonymous) return false; // guests never get trials
  if (input.isTrialActive) return false; // already trialing
  if (input.isSubscriptionActive) return false; // paying customers don't need one
  if (input.trialStartedAt) return false; // one trial per account, ever
  if (input.innerCircleActive) return false; // Inner Circle members are premium by default
  if (typeof input.accountCreatedAt !== "number") return false; // unknown age → don't auto-grant

  // THE NEW RULE: no trial until onboarding is actually done.
  if (input.hasChosenProducts !== true) return false;
  if (input.hasConnectedSocial !== true) return false;

  return input.accountCreatedAt >= TRIAL_AUTO_START_CUTOVER_MS;
}
