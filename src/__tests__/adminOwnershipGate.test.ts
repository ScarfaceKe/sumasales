import { describe, it, expect } from "vitest";
import { gateNeedsRecovery } from "../components/AdminOwnershipGate";

/**
 * The admin ownership gate is a pure decision over the server-reported
 * ownership status plus whether the current account just recovered the panel.
 * These tests pin the exact contract:
 *   - ONLY "bound_other" (with no fresh recovery) shows the recovery screen.
 *   - Every other state — owner, unbound, unauthenticated, and the loading
 *     state (undefined) — passes through to the panel untouched.
 */

describe("gateNeedsRecovery — states that pass through", () => {
  it("owner: panel already belongs to this account → pass through", () => {
    expect(gateNeedsRecovery("owner", false)).toBe(false);
  });

  it("unbound: no owner yet, first correct password claims it → pass through", () => {
    expect(gateNeedsRecovery("unbound", false)).toBe(false);
  });

  it("unauthenticated: RequireAuth guarantees a session; never gate on it", () => {
    expect(gateNeedsRecovery("unauthenticated", false)).toBe(false);
  });

  it("undefined (query still loading): never flash the recovery screen", () => {
    expect(gateNeedsRecovery(undefined, false)).toBe(false);
  });
});

describe("gateNeedsRecovery — states that require recovery", () => {
  it("bound_other: panel locked to a different account → show recovery", () => {
    expect(gateNeedsRecovery("bound_other", false)).toBe(true);
  });

  it("bound_other after a successful recovery in this session → pass through", () => {
    expect(gateNeedsRecovery("bound_other", true)).toBe(false);
  });
});

describe("gateNeedsRecovery — regression guards", () => {
  it("loading state must not show recovery before the query resolves", () => {
    // This is the exact regression the undefined case protects against: the
    // owner opens /admin, the query has not resolved, and the gate must not
    // blink a recovery screen.
    expect(gateNeedsRecovery(undefined, false)).toBe(false);
  });

  it("recovery flag only matters in the bound_other state", () => {
    // recovered=true in an owner state is a no-op, not a pass-through bug.
    expect(gateNeedsRecovery("owner", true)).toBe(false);
    expect(gateNeedsRecovery("unbound", true)).toBe(false);
  });
});
