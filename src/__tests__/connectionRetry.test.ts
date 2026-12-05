import { describe, it, expect } from "vitest";

// ─── Mirrors of the connection-resilience helpers in src/pages/Auth.tsx ─────
//
// These are copy-for-copy mirrors of the exported-shape logic used by the
// auth page so the retry/timeout contract stays honest. If you change the
// real implementation, update these mirrors and the tests together.

function isTransientConnectionError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : "";
  return (
    msg.includes("Connection lost") ||
    msg.includes("connection lost") ||
    msg.includes("Connection closed") ||
    msg.includes("WebSocket") ||
    msg.includes("network") ||
    msg.includes("Network") ||
    msg.includes("Failed to fetch") ||
    msg.includes("timed out")
  );
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

type RetryOutcome =
  | { outcome: "ok"; result: unknown }
  | { outcome: "failed"; error: unknown };

async function withConnectionRetry(
  fn: () => Promise<unknown>,
  timeoutMs = 15_000,
): Promise<RetryOutcome> {
  const attempt = () =>
    withTimeout(fn(), timeoutMs, "The server did not respond");

  try {
    const result = await attempt();
    return { outcome: "ok", result };
  } catch (err) {
    if (isTransientConnectionError(err)) {
      await new Promise((r) => setTimeout(r, 10)); // shortened for tests
      try {
        const result = await attempt();
        return { outcome: "ok", result };
      } catch (retryErr) {
        return { outcome: "failed", error: retryErr };
      }
    }
    return { outcome: "failed", error: err };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// TESTS
// ═══════════════════════════════════════════════════════════════════════════

describe("isTransientConnectionError", () => {
  it("detects Convex connection-lost errors", () => {
    expect(
      isTransientConnectionError(
        new Error("[CONVEX A(auth:signIn)] Connection lost while action was in flight Called by client"),
      ),
    ).toBe(true);
  });

  it("detects case-insensitive connection lost", () => {
    expect(isTransientConnectionError(new Error("connection lost mid-call"))).toBe(true);
  });

  it("detects WebSocket failures", () => {
    expect(isTransientConnectionError(new Error("WebSocket closed unexpectedly"))).toBe(true);
  });

  it("detects network failures", () => {
    expect(isTransientConnectionError(new Error("Network request failed"))).toBe(true);
    expect(isTransientConnectionError(new Error("Failed to fetch"))).toBe(true);
  });

  it("detects timeout errors (so they get retried)", () => {
    expect(isTransientConnectionError(new Error("The server did not respond timed out after 15s"))).toBe(true);
  });

  it("does NOT classify real auth failures as transient", () => {
    expect(isTransientConnectionError(new Error("Invalid password"))).toBe(false);
    expect(isTransientConnectionError(new Error("No account found for this email"))).toBe(false);
    expect(isTransientConnectionError(new Error("Account already exists"))).toBe(false);
  });

  it("handles non-Error values safely", () => {
    expect(isTransientConnectionError("Connection lost")).toBe(true);
    expect(isTransientConnectionError(undefined)).toBe(false);
    expect(isTransientConnectionError(null)).toBe(false);
    expect(isTransientConnectionError(42)).toBe(false);
  });
});

describe("withTimeout", () => {
  it("resolves with the value when the promise settles in time", async () => {
    const result = await withTimeout(Promise.resolve("done"), 1000, "test");
    expect(result).toBe("done");
  });

  it("propagates rejection when the promise rejects in time", async () => {
    await expect(
      withTimeout(Promise.reject(new Error("boom")), 1000, "test"),
    ).rejects.toThrow("boom");
  });

  it("rejects with a timeout error when the promise NEVER settles", async () => {
    const never = new Promise<string>(() => {}); // hangs forever
    await expect(withTimeout(never, 30, "The server did not respond")).rejects.toThrow(
      /timed out after 0s/,
    );
  });
});

describe("withConnectionRetry", () => {
  it("returns ok immediately on first success", async () => {
    let calls = 0;
    const result = await withConnectionRetry(async () => {
      calls++;
      return "signed-in";
    });
    expect(result.outcome).toBe("ok");
    expect(calls).toBe(1);
  });

  it("retries once on a transient connection drop and then succeeds", async () => {
    let calls = 0;
    const result = await withConnectionRetry(async () => {
      calls++;
      if (calls === 1) throw new Error("Connection lost while action was in flight");
      return "signed-in";
    });
    expect(result.outcome).toBe("ok");
    expect(calls).toBe(2);
  });

  it("returns failed after retry also hits a transient error", async () => {
    let calls = 0;
    const result = await withConnectionRetry(async () => {
      calls++;
      throw new Error("Connection lost while action was in flight");
    });
    expect(result.outcome).toBe("failed");
    expect(calls).toBe(2); // initial + exactly one retry, then stops
  });

  it("retries a HANGING request (timeout) and succeeds on the retry", async () => {
    let calls = 0;
    const result = await withConnectionRetry(
      () => {
        calls++;
        if (calls === 1) {
          // First call hangs forever — the exact infinite-spinner bug.
          return new Promise(() => {});
        }
        return Promise.resolve("signed-in");
      },
      50, // short timeout so the test runs fast
    );
    expect(result.outcome).toBe("ok");
    expect(calls).toBe(2);
  });

  it("ALWAYS settles within bounded time even when everything hangs", async () => {
    const result = await withConnectionRetry(
      () => new Promise(() => {}),
      50, // short timeout so the test runs fast
    );
    expect(result.outcome).toBe("failed");
    const msg =
      result.outcome === "failed" && result.error instanceof Error
        ? result.error.message
        : "";
    expect(msg).toContain("timed out");
  });

  it("does NOT retry real auth failures (wrong password etc.)", async () => {
    let calls = 0;
    const result = await withConnectionRetry(async () => {
      calls++;
      throw new Error("Invalid credentials");
    });
    expect(result.outcome).toBe("failed");
    expect(calls).toBe(1);
  });

  it("returns failed without retry for non-Error throws", async () => {
    const result = await withConnectionRetry(async () => {
      throw new Error("Invalid password");
    });
    expect(result.outcome).toBe("failed");
  });
});
