import { useEffect, useRef } from "react";
import { useQuery } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "@/convex/_generated/api";

/**
 * SESSION POLICY — client-side enforcement of instant revocation.
 *
 * Server facts this leans on (sessionManager.ts):
 *  - Deleting the authSessions row kills the refresh path instantly.
 *  - The remaining JWT is only valid for ≤15 minutes (jwt.durationMs), so
 *    a revoked attacker cannot mint new tokens — but that residual window
 *    is what this hook closes for the UI.
 *
 * useSessionGuard subscribes REACTIVELY to isSessionAlive. The moment the
 * session row disappears (password changed, admin revoke, other-device
 * revoke, expiry), the subscription flips to alive:false and we sign the
 * client out on the spot — no waiting for the next token refresh, no
 * "still works until tomorrow".
 *
 * Mounted once inside RequireAuth so every protected route is covered.
 * Fail-safe by design: while the query is loading (undefined) we do NOT
 * sign out — a Convex hiccup must never log a legitimate user off.
 */
export function useSessionGuard(onRevoked?: (reason: string) => void): void {
  const { signOut } = useAuthActions();
  const liveness = useQuery(api.sessionManager.isSessionAlive);
  const signingOut = useRef(false);

  useEffect(() => {
    if (liveness === undefined) return; // still loading — do nothing
    if (liveness.alive) return;

    // Only sign out when we actually HAD a session that is now gone.
    // "not-signed-in" is the normal anonymous state, not a revocation.
    if (liveness.reason === "not-signed-in") return;

    if (signingOut.current) return;
    signingOut.current = true;

    // Notify (routes can show "you were signed out" copy) and kill tokens.
    try {
      onRevoked?.(liveness.reason);
    } finally {
      void signOut();
    }
  }, [liveness, signOut, onRevoked]);
}
