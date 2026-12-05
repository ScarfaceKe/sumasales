/**
 * Tests for useSessionGuard — the client-side instant-revocation detector.
 *
 * Contract under test:
 *  - loading (undefined liveness) → NEVER signs out (fail-safe)
 *  - alive / not-signed-in → no action
 *  - revoked/expired/no-session → signOut exactly once, with reason surfaced
 *  - one-shot: repeated dead subscriptions don't double-sign-out
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

type Liveness =
  | { alive: true; reason: string; expiresAt: number }
  | { alive: false; reason: string; expiresAt: number };

let livenessState: Liveness | undefined = undefined;
const signOut = vi.fn();

vi.mock("convex/react", () => ({
  useQuery: (_fn: unknown) => livenessState,
}));

vi.mock("@convex-dev/auth/react", () => ({
  useAuthActions: () => ({ signOut }),
}));

import { useSessionGuard } from "../hooks/use-session-guard";

function wrapper({ children }: { children: ReactNode }) {
  return children;
}

describe("useSessionGuard", () => {
  beforeEach(() => {
    livenessState = undefined;
    signOut.mockReset();
  });

  it("does nothing while liveness is still loading", async () => {
    livenessState = undefined;
    renderHook(() => useSessionGuard(), { wrapper });
    await waitFor(() => {
      expect(signOut).not.toHaveBeenCalled();
    });
  });

  it("does nothing while the session is alive", async () => {
    livenessState = { alive: true, reason: "ok", expiresAt: Date.now() + 3_600_000 };
    renderHook(() => useSessionGuard(), { wrapper });
    await waitFor(() => {
      expect(signOut).not.toHaveBeenCalled();
    });
  });

  it("ignores the normal anonymous state (not-signed-in)", async () => {
    livenessState = { alive: false, reason: "not-signed-in", expiresAt: 0 };
    renderHook(() => useSessionGuard(), { wrapper });
    await waitFor(() => {
      expect(signOut).not.toHaveBeenCalled();
    });
  });

  it.each(["revoked", "expired", "no-session"] as const)(
    "signs out when the session is dead (%s) and surfaces the reason",
    async (reason) => {
      const onRevoked = vi.fn();
      livenessState = { alive: false, reason, expiresAt: 0 };
      renderHook(() => useSessionGuard(onRevoked), { wrapper });
      await waitFor(() => {
        expect(signOut).toHaveBeenCalledTimes(1);
      });
      expect(onRevoked).toHaveBeenCalledWith(reason);
    },
  );

  it("signs out exactly once even if the effect re-fires", async () => {
    livenessState = { alive: false, reason: "revoked", expiresAt: 0 };
    const { rerender } = renderHook(() => useSessionGuard(), { wrapper });
    await waitFor(() => {
      expect(signOut).toHaveBeenCalledTimes(1);
    });
    rerender();
    rerender();
    expect(signOut).toHaveBeenCalledTimes(1); // one-shot guard holds
  });
});
