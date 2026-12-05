import { useEffect } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "@/convex/_generated/api";
import { toast } from "sonner";
import { shouldAutoStartTrial } from "@/lib/trialAutoStart";

/**
 * Auto-start the 7-day free trial — but ONLY once onboarding is finished.
 *
 * The owner's rule (updated): a person who has just joined has NOT started
 * their trial. The trial begins after they choose their products AND connect
 * a social account. Until then this hook does nothing at all: the free plan
 * keeps running and no trial days are spent while they are still setting up.
 *
 * The two onboarding signals are read reactively, so the moment the second
 * condition lands (products chosen on /select-products, or a page connected on
 * /connect-social) the effect re-runs and starts the trial — no refresh, no
 * extra click.
 *
 * Eligibility is centralized in lib/trialAutoStart.ts (pure, unit-tested):
 * registered (non-guest) accounts created after the signup-flow cutover, never
 * trialed, never subscribed, not Inner Circle, products chosen AND a social
 * connected. Fraud protection is untouched — the trial mutation still runs the
 * server-side ban lists, device/phone/IP scoring and admin alerts.
 */
export function useAutoStartTrial() {
  const currentPlan = useQuery(api.subscriptions.getCurrentPlan);
  const user = useQuery(api.users.currentUser);
  // ONBOARDING STATE — the two conditions that unlock the trial.
  const selectedProducts = useQuery(api.distributorProducts.selectedCount);
  const connectionStatus = useQuery(api.socialConnections.getConnectionStatus);
  const startTrial = useMutation(api.subscriptions.startTrial);

  // A platform is live when any lane says so (getConnectionStatus is the
  // union of the Zernio and legacy OAuth lanes).
  const hasConnectedSocial =
    !!connectionStatus &&
    (connectionStatus.facebook === true ||
      connectionStatus.instagram === true ||
      connectionStatus.tiktok === true);

  useEffect(() => {
    if (currentPlan === undefined) return; // plan state still resolving
    if (user === undefined) return; // identity still resolving
    if (currentPlan === null || user === null) return; // signed out
    if (selectedProducts === undefined) return; // selections still resolving
    if (connectionStatus === undefined) return; // connections still resolving

    // Single source of truth for eligibility (pure + unit-tested).
    const eligible = shouldAutoStartTrial({
      isAnonymous: !!user.isAnonymous,
      // Convex stamps _creationTime on every document — the account's real
      // signup instant. Use the profile row when present, else the auth user.
      accountCreatedAt: user._creationTime,
      hasChosenProducts: (selectedProducts ?? 0) > 0,
      hasConnectedSocial,
      isTrialActive: !!currentPlan.isTrialActive,
      isSubscriptionActive: !!currentPlan.isSubscriptionActive,
      trialStartedAt: currentPlan.trialStartedAt,
      innerCircleActive: currentPlan.innerCircleActive,
    });
    if (!eligible) return;

    // Fire once per tab per plan-state; failures surface as a toast.
    const controller = new AbortController();
    (async () => {
      let ipAddress = "unknown";
      try {
        const res = await fetch("https://api.ipify.org?format=json", {
          signal: controller.signal,
        });
        const data = (await res.json()) as { ip?: string };
        if (data.ip) ipAddress = data.ip;
      } catch {
        // IP lookup failed — "unknown" is the server-side sentinel that
        // matches nothing; device fingerprint still travels with the call.
      }
      try {
        const result = await startTrial({
          ipAddress,
          userAgent: navigator.userAgent,
          deviceFingerprint:
            navigator.userAgent + "|" + screen.width + "x" + screen.height,
        });
        if (result?.warning) {
          toast.warning(result.warning);
        } else if (result?.message) {
          toast.success(result.message);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "";
        // CROSS-PAGE RACE (not an error): this hook is mounted on the pages
        // that complete onboarding, so finishing the last step and navigating
        // can fire it twice before the plan query catches up. The server's
        // one-trial rule wins the second call — that means the trial DID
        // start, so stay silent instead of telling the person they already
        // used something they just qualified for.
        if (/already used your free trial|already have an active subscription/i.test(msg)) {
          return;
        }
        // Denied by fraud scoring / banned list: inform honestly, never retry
        // in a loop.
        toast.error(msg || "Couldn't start your free trial.");
      }
    })();

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    currentPlan?.isTrialActive,
    currentPlan?.isSubscriptionActive,
    currentPlan?.trialStartedAt,
    currentPlan?.innerCircleActive,
    user?.isAnonymous,
    user?._creationTime,
    // Onboarding completion is what STARTS the trial — both signals are deps
    // so the second one to land is the trigger.
    selectedProducts,
    connectionStatus?.facebook,
    connectionStatus?.instagram,
    connectionStatus?.tiktok,
  ]);

  return currentPlan;
}
