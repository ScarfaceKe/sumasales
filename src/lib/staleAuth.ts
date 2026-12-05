import { useEffect } from "react";

/**
 * Stale-token recovery for Convex Auth.
 *
 * Tokens minted before the server's JWT key was rotated poison the
 * session-resume handshake (endless reconnect loop / spinner). The cure is to
 * shed any `__convexAuth*` localStorage keys once and reload.
 *
 * The shed MUST be delayed while auth is still resolving: during every fresh
 * sign-in (guest included) there is a brief window where the new token is in
 * localStorage but isAuthenticated is still false. An immediate shed would
 * destroy that brand-new session and bounce the user back to the login form —
 * this exact bug broke the "Continue as Guest" button.
 */

export const CONVEX_AUTH_STORAGE_PREFIX = "__convexAuth";
export const STALE_AUTH_CLEARED_FLAG = "sumasalesStaleAuthCleared";

/** How long auth may sit unresolved before we treat stored tokens as stale. */
export const STALL_SHED_MS = 5_000;

export function hasConvexAuthTokens(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(CONVEX_AUTH_STORAGE_PREFIX)) return true;
    }
  } catch {
    // localStorage unavailable — nothing to clean up.
  }
  return false;
}

export function clearConvexAuthTokens(): void {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && key.startsWith(CONVEX_AUTH_STORAGE_PREFIX)) {
        localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors.
  }
}

/**
 * One-shot per tab (sessionStorage guard): clear stale tokens and reload.
 * Returns true if a shed actually happened. Safe to call repeatedly — after
 * the first shed in a tab it becomes a no-op so it can never reload-loop.
 */
export function shedStaleAuthTokens(reason: string): boolean {
  if (!hasConvexAuthTokens()) return false;
  try {
    if (sessionStorage.getItem(STALE_AUTH_CLEARED_FLAG)) return false;
    sessionStorage.setItem(STALE_AUTH_CLEARED_FLAG, "1");
  } catch {
    // sessionStorage unavailable — clear anyway, skip the loop guard.
  }
  clearConvexAuthTokens();
  console.warn(`[auth] ${reason} — cleared stale Convex Auth tokens and reloading.`);
  window.location.reload();
  return true;
}

/**
 * Shed stale tokens only when `active` (e.g. auth stalled) persists for a
 * full STALL_SHED_MS. Transient windows — like a fresh sign-in mid-flight —
 * resolve long before the timer fires, so they are never mistaken for stale
 * state. The timer resets whenever `active` flips back to false.
 */
export function useStaleAuthShed(active: boolean, reason: string): void {
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      if (!cancelled) shedStaleAuthTokens(reason);
    }, STALL_SHED_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, reason]);
}
