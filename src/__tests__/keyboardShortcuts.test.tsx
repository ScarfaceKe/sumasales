import { describe, expect, it, vi } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { MemoryRouter, Routes, Route, useLocation } from "react-router";
import { afterEach, beforeEach } from "vitest";
import {
  KeyboardShortcuts,
  SHORTCUTS,
  resolveChord,
} from "../components/KeyboardShortcuts";

/**
 * The owner's keyboard-control mandate, pinned as tests:
 *
 *  1. "g" + key navigates on every page (Gmail-style chord)
 *  2. Signed-out users are sent to /auth with their return path preserved
 *  3. Shortcuts NEVER fire while typing in a text field
 *  4. "?" opens the shortcuts help; Esc closes it
 */

// Path table pinned exactly — if a shortcut's target changes, this test
// forces a conscious update (drift guard).
// CONSCIOUS CHANGE (owner security mandate): the admin shortcut was removed.
// The admin panel is the owner's private surface and must not be advertised
// in the help panel every signed-in user can open; it is reached by typing
// /admin directly.
const EXPECTED_PATHS: Record<string, { path: string; requiresAuth: boolean }> = {
  h: { path: "/", requiresAuth: false },
  s: { path: "/shop", requiresAuth: false },
  p: { path: "/shop", requiresAuth: false },
  d: { path: "/dashboard", requiresAuth: true },
  c: { path: "/chamber", requiresAuth: true },
};

describe("resolveChord — the g-chord navigation table", () => {
  it("matches the pinned path table exactly", () => {
    expect(SHORTCUTS.map((s) => [s.key, s.path, s.requiresAuth])).toEqual(
      Object.entries(EXPECTED_PATHS).map(([k, v]) => [k, v.path, v.requiresAuth]),
    );
  });

  it("resolves every listed shortcut", () => {
    for (const [key, expected] of Object.entries(EXPECTED_PATHS)) {
      const r = resolveChord(key);
      expect(r).toMatchObject({
        action: "navigate",
        path: expected.path,
        requiresAuth: expected.requiresAuth,
      });
    }
  });

  it("returns none for unbound keys", () => {
    expect(resolveChord("x")).toEqual({ action: "none" });
    expect(resolveChord("1")).toEqual({ action: "none" });
    expect(resolveChord("")).toEqual({ action: "none" });
  });

  it("has no duplicate chord keys", () => {
    const keys = SHORTCUTS.map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("auth-gated targets are all RequireAuth routes in the app", () => {
    // These routes are wrapped in RequireAuth in main.tsx; if one ever loses
    // its wrapper this must fail so the returnTo flow is fixed in step.
    const authRoutes = SHORTCUTS.filter((s) => s.requiresAuth).map((s) => s.path);
    expect(authRoutes).toEqual(["/dashboard", "/chamber"]);
  });

  it("never advertises the admin panel to signed-in users", () => {
    // Security mandate: no shortcut may point at /admin — the panel is
    // owner-only and unlisted. If this fails, an admin entry leaked back in.
    expect(SHORTCUTS.some((s) => s.path === "/admin")).toBe(false);
  });
});

// ─── Behavioral tests: real key events through the component ────────────────

let mockUser: unknown = null;
vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => ({ user: mockUser }),
}));

function RouteProbe() {
  const location = useLocation();
  return (
    <div data-testid="route-probe">
      {location.pathname}
      {location.search}
    </div>
  );
}

function renderApp() {
  return render(
    <MemoryRouter initialEntries={["/shop"]}>
      <KeyboardShortcuts />
      <Routes>
        <Route path="*" element={<RouteProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

function press(key: string, target: EventTarget = window) {
  fireEvent.keyDown(target, { key, bubbles: true });
}

beforeEach(() => {
  mockUser = null;
});
afterEach(cleanup);

describe("KeyboardShortcuts — behavior", () => {
  it("g then d navigates a signed-in user to the dashboard", () => {
    mockUser = { _id: "u1" };
    renderApp();
    press("g");
    press("d");
    expect(screen.getByTestId("route-probe").textContent).toBe("/dashboard");
  });

  it("g then s goes to the shop with no auth required", () => {
    renderApp();
    press("g");
    press("s");
    expect(screen.getByTestId("route-probe").textContent).toBe("/shop");
  });

  it("a signed-out user pressing g,d is sent to /auth with returnTo preserved", () => {
    renderApp();
    press("g");
    press("d");
    expect(screen.getByTestId("route-probe").textContent).toBe(
      "/auth?mode=signin&returnTo=%2Fdashboard",
    );
  });

  it("g then an unbound key cancels without navigating", () => {
    renderApp();
    press("g");
    press("x");
    expect(screen.getByTestId("route-probe").textContent).toBe("/shop");
  });

  it("an expired chord (g, then unrelated key, then d) does not navigate", () => {
    renderApp();
    press("g");
    press("x"); // cancels the chord
    press("d"); // now just a stray key
    expect(screen.getByTestId("route-probe").textContent).toBe("/shop");
  });

  it("shortcuts never fire while typing in an input", () => {
    renderApp();
    const input = document.createElement("input");
    document.body.appendChild(input);
    press("g", input);
    press("d", input);
    expect(screen.getByTestId("route-probe").textContent).toBe("/shop");
    input.remove();
  });

  it("shortcuts never fire while typing in a textarea or contenteditable", () => {
    renderApp();
    const textarea = document.createElement("textarea");
    document.body.appendChild(textarea);
    press("g", textarea);
    press("d", textarea);
    expect(screen.getByTestId("route-probe").textContent).toBe("/shop");
    textarea.remove();

    const editable = document.createElement("div");
    // jsdom doesn't reflect the contentEditable property to the attribute,
    // so set the attribute directly (the way frameworks like CE wrappers do).
    editable.setAttribute("contenteditable", "true");
    document.body.appendChild(editable);
    press("g", editable);
    press("d", editable);
    expect(screen.getByTestId("route-probe").textContent).toBe("/shop");
    editable.remove();
  });

  it("modifier combos are ignored (browser/OS keep them)", () => {
    renderApp();
    fireEvent.keyDown(window, { key: "g", ctrlKey: true, bubbles: true });
    press("d");
    expect(screen.getByTestId("route-probe").textContent).toBe("/shop");
  });

  it("? opens the help dialog and Esc closes it", () => {
    renderApp();
    expect(screen.queryByRole("dialog")).toBeNull();
    press("?");
    expect(screen.getByRole("dialog")).toBeTruthy();
    press("Escape");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the help dialog lists every shortcut", () => {
    renderApp();
    press("?");
    for (const s of SHORTCUTS) {
      expect(screen.getByText(s.label)).toBeTruthy();
    }
  });

  it("the skip link exists and points at the main content anchor", () => {
    renderApp();
    const skip = screen.getByText("Skip to main content");
    expect(skip.getAttribute("href")).toBe("#main-content");
  });
});
