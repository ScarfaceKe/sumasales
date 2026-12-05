/**
 * Unit tests for the EDGE SHIELD auth throttles (authShield.ts).
 *
 * These run the actual throttle functions against a mock Convex ctx, so the
 * strike/lock/fail-open logic is covered without a signed-in session.
 */
import { describe, expect, it, vi } from "vitest";
import { accountThrottleGate, adminThrottleGate } from "../convex/authShield";

const FUTURE = Date.now() + 10 * 60_000;

function mockCtx(bucket: { hits: number[]; lockedUntil?: number } | null = null) {
  const queries: unknown[] = [];
  const mutations: unknown[] = [];
  const ctx = {
    runQuery: vi.fn(async (_fn: unknown, args: unknown) => {
      queries.push(args);
      return bucket;
    }),
    runMutation: vi.fn(async (_fn: unknown, args: unknown) => {
      mutations.push(args);
      return { ok: true };
    }),
  };
  return { ctx, queries, mutations };
}

describe("adminThrottleGate", () => {
  it("verifies and clears the strike bucket on success", async () => {
    const { ctx, mutations } = mockCtx({ hits: [Date.now() - 1000] });
    const baseVerify = vi.fn(async () => true);
    const ok = await adminThrottleGate(ctx, baseVerify);
    expect(ok).toBe(true);
    expect(baseVerify).toHaveBeenCalledTimes(1);
    // Success writes an EMPTY hits array (bucket cleared).
    const bump = mutations.find((m: any) => m.hits !== undefined);
    expect((bump as any)?.hits).toEqual([]);
  });

  it("records a strike on a wrong password", async () => {
    const { ctx, mutations } = mockCtx({ hits: [] });
    const baseVerify = vi.fn(async () => false);
    const ok = await adminThrottleGate(ctx, baseVerify);
    expect(ok).toBe(false);
    const bump = mutations.find((m: any) => Array.isArray(m.hits) && m.hits.length === 1);
    expect(bump).toBeDefined();
  });

  it("locks BEFORE verifying once the strike cap is reached", async () => {
    const now = Date.now();
    const { ctx } = mockCtx({ hits: [now, now, now, now, now, now] }); // 6 strikes
    const baseVerify = vi.fn(async () => true);
    await expect(adminThrottleGate(ctx, baseVerify)).rejects.toThrow(/Too many admin attempts/);
    expect(baseVerify).not.toHaveBeenCalled(); // cheap refusal — no hash work
  });

  it("refuses while a lock is active", async () => {
    const { ctx } = mockCtx({ hits: [], lockedUntil: FUTURE });
    const baseVerify = vi.fn(async () => true);
    await expect(adminThrottleGate(ctx, baseVerify)).rejects.toThrow(/Too many admin attempts/);
    expect(baseVerify).not.toHaveBeenCalled();
  });

  it("fails open on internal errors (shield bug never locks the owner out)", async () => {
    const ctx = {
      runQuery: vi.fn(async () => {
        throw new Error("convex hiccup");
      }),
      runMutation: vi.fn(async () => ({})),
    };
    const baseVerify = vi.fn(async () => true);
    const ok = await adminThrottleGate(ctx, baseVerify);
    expect(ok).toBe(true); // fell through to plain verification
  });

  it("re-throws the deliberate lock message instead of swallowing it", async () => {
    const { ctx } = mockCtx({ hits: [], lockedUntil: FUTURE });
    const baseVerify = vi.fn(async () => true);
    await expect(adminThrottleGate(ctx, baseVerify)).rejects.toThrow("Too many admin attempts");
  });
});

describe("accountThrottleGate", () => {
  it("allows attempts inside the window", async () => {
    const { ctx } = mockCtx({ hits: [Date.now() - 1000, Date.now() - 500] });
    await expect(accountThrottleGate(ctx, "user@example.com", "auth")).resolves.toBeUndefined();
  });

  it("locks the account once the window cap is exceeded", async () => {
    const now = Date.now();
    const { ctx, mutations } = mockCtx({ hits: Array(8).fill(now) });
    await expect(accountThrottleGate(ctx, "user@example.com", "auth")).rejects.toThrow(
      /Too many attempts/,
    );
    const lock = mutations.find((m: any) => m.lockMs !== undefined);
    expect(lock).toBeDefined();
  });

  it("refuses while locked", async () => {
    const { ctx } = mockCtx({ hits: [], lockedUntil: FUTURE });
    await expect(accountThrottleGate(ctx, "user@example.com", "auth")).rejects.toThrow(
      /Too many attempts/,
    );
  });

  it("fails open on internal errors", async () => {
    const ctx = {
      runQuery: vi.fn(async () => {
        throw new Error("convex hiccup");
      }),
      runMutation: vi.fn(async () => ({})),
    };
    await expect(accountThrottleGate(ctx, "user@example.com", "auth")).resolves.toBeUndefined();
  });
});
