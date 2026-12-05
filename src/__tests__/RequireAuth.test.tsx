import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, cleanup } from "@testing-library/react";
import { STALL_SHED_MS } from "../lib/staleAuth";

const authState = {
  isLoading: false,
  // RAW token-handshake loading state — the stale-token shed keys on this
  // alone (NOT isLoading, which also covers the profile query and would
  // wipe VALID sessions on a slow network).
  isAuthLoading: false,
  isAuthenticated: false,
};

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => authState,
}));

// Session guard needs Convex query + auth-action providers this harness
// doesn't render; its own behavior is covered in useSessionGuard.test.tsx.
vi.mock("@/hooks/use-session-guard", () => ({
  useSessionGuard: () => undefined,
}));

vi.mock("react-router", async () => {
  const actual =
    await vi.importActual<typeof import("react-router")>("react-router");
  return {
    ...actual,
    Navigate: ({ to }: { to: string }) => (
      <div data-testid="navigate-redirect" data-to={to} />
    ),
    useNavigate: () => vi.fn(),
    useLocation: () => ({ pathname: "/dashboard", search: "" }),
  };
});

import { RequireAuth } from "../components/RequireAuth";

const FLAG = "sumasalesStaleAuthCleared";
const TOKEN_KEY = "__convexAuthAccessToken";

/**
 * jsdom's window.location is [LegacyUnforgeable]: location.reload is a
 * non-configurable accessor, so vi.spyOn cannot mock it ("Cannot redefine
 * property: reload"). jsdom also does not navigate, so a shed's reload()
 * surfaces only as a virtual-console "Not implemented: navigation" log —
 * it never throws. The shed's observable contract is therefore asserted
 * through storage state, which is written synchronously right before the
 * reload call: token removed from localStorage, one-shot guard set in
 * sessionStorage. Fake timers let every test cross the full STALL_SHED_MS
 * stall window instantly instead of waiting 5 real seconds.
 */
describe("RequireAuth", () => {
  beforeEach(() => {
    authState.isLoading = false;
    authState.isAuthLoading = false;
    authState.isAuthenticated = false;
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows a spinner while auth is resolving", () => {
    authState.isLoading = true;
    render(
      <RequireAuth>
        <div data-testid="protected-content" />
      </RequireAuth>,
    );
    expect(screen.queryByTestId("protected-content")).not.toBeInTheDocument();
    expect(document.querySelector(".animate-spin")).toBeInTheDocument();
  });

  it("blocks signed-out users with a sign-in screen", () => {
    render(
      <RequireAuth>
        <div data-testid="protected-content" />
      </RequireAuth>,
    );
    expect(screen.queryByTestId("protected-content")).not.toBeInTheDocument();
    expect(screen.getByText("Sign in to continue")).toBeInTheDocument();
  });

  it("renders protected content for signed-in users", () => {
    authState.isAuthenticated = true;
    render(
      <RequireAuth>
        <div data-testid="protected-content" />
      </RequireAuth>,
    );
    expect(screen.getByTestId("protected-content")).toBeInTheDocument();
  });

  it("sheds stale Convex Auth tokens once when auth stalls (infinite-loading fix)", () => {
    vi.useFakeTimers();
    // The shed keys on the RAW handshake stall, not the profile query.
    authState.isAuthLoading = true;
    localStorage.setItem(TOKEN_KEY, "poisoned-token");

    render(
      <RequireAuth>
        <div data-testid="protected-content" />
      </RequireAuth>,
    );

    // Cross the full stall window — before this fix the page spun forever.
    act(() => {
      vi.advanceTimersByTime(STALL_SHED_MS + 1_000);
    });

    // Shed contract: poisoned token removed, one-shot per-tab guard set.
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(sessionStorage.getItem(FLAG)).toBe("1");
  });

  it("never sheds a VALID session just because the profile query is slow (token-lifecycle fix)", () => {
    vi.useFakeTimers();
    // Handshake resolved fine, but the profile query hangs >5s (slow
    // network). The OLD code keyed the shed on combined isLoading and
    // wiped the user's tokens here — dumping them to login. It must not.
    authState.isLoading = true;
    authState.isAuthLoading = false;
    authState.isAuthenticated = true;
    localStorage.setItem(TOKEN_KEY, "valid-session-token");

    render(
      <RequireAuth>
        <div data-testid="protected-content" />
      </RequireAuth>,
    );

    act(() => {
      vi.advanceTimersByTime(STALL_SHED_MS + 5_000);
    });

    expect(localStorage.getItem(TOKEN_KEY)).toBe("valid-session-token");
    expect(sessionStorage.getItem(FLAG)).toBeNull();
    // UI stays on the loading spinner (never a forced sign-out / login dump).
    expect(document.querySelector(".animate-spin")).toBeInTheDocument();
  });

  it("does NOT shed when no Convex Auth tokens exist (plain slow network)", () => {
    vi.useFakeTimers();
    authState.isAuthLoading = true;

    render(
      <RequireAuth>
        <div data-testid="protected-content" />
      </RequireAuth>,
    );

    act(() => {
      vi.advanceTimersByTime(STALL_SHED_MS + 1_000);
    });

    // A merely slow connection never triggers the shed: no guard flag is
    // written, so the user keeps their (absent) session state untouched.
    expect(sessionStorage.getItem(FLAG)).toBeNull();
    expect(localStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("never sheds twice — one-shot guard survives a full stall window", () => {
    vi.useFakeTimers();
    authState.isAuthLoading = true;
    sessionStorage.setItem(FLAG, "1"); // previous shed in this tab
    localStorage.setItem(TOKEN_KEY, "poisoned-token");

    render(
      <RequireAuth>
        <div data-testid="protected-content" />
      </RequireAuth>,
    );

    act(() => {
      vi.advanceTimersByTime(STALL_SHED_MS + 1_000);
    });

    // The guard blocks any second shed: the poisoned token stays in place
    // (no storage mutation) and no further reload can be scheduled.
    expect(localStorage.getItem(TOKEN_KEY)).not.toBeNull();
  });
});
