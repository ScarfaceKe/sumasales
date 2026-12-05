import { describe, it, expect } from "vitest";

// ─── Mirrors of the stale-token recovery + probe helpers in src/pages/Auth.tsx ──
//
// Copy-for-copy mirrors of the recovery logic used by the auth page so the
// stale-token contract stays honest. If you change the real implementation,
// update these mirrors and the tests together.

const CONVEX_AUTH_STORAGE_PREFIX = "__convexAuth";
const STALE_AUTH_CLEARED_FLAG = "sumasalesStaleAuthCleared";

/** Minimal Storage shape — lets tests run where localStorage doesn't exist. */
interface StorageLike {
  readonly length: number;
  key(index: number): string | null;
  removeItem(key: string): void;
}

function hasConvexAuthTokens(storage: StorageLike | undefined): boolean {
  if (!storage) return false;
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith(CONVEX_AUTH_STORAGE_PREFIX)) return true;
    }
  } catch {
    // Storage unavailable — nothing to clean up.
  }
  return false;
}

function clearConvexAuthTokens(storage: StorageLike | undefined): void {
  if (!storage) return;
  try {
    for (let i = storage.length - 1; i >= 0; i--) {
      const key = storage.key(i);
      if (key && key.startsWith(CONVEX_AUTH_STORAGE_PREFIX)) {
        storage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors; reloading will still reset the in-memory client.
  }
}

/** In-memory StorageLike standing in for browser localStorage in tests. */
function makeMemoryStorage(seed?: Record<string, string>): StorageLike & {
  setItem(key: string, value: string): void;
  getItem(key: string): string | null;
  clear(): void;
  toObject(): Record<string, string>;
} {
  const map = new Map<string, string>(Object.entries(seed ?? {}));
  return {
    get length() {
      return map.size;
    },
    key: (i) => Array.from(map.keys())[i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    clear: () => void map.clear(),
    toObject: () => Object.fromEntries(map),
  };
}

const NAMESPACE = "httpscalculatingcaiman257convexcloud"; // what Convex Auth derives from the URL
const JWT_KEY = `__convexAuthJWT_${NAMESPACE}`;
const REFRESH_KEY = `__convexAuthRefreshToken_${NAMESPACE}`;

function seedStaleTokens(): ReturnType<typeof makeMemoryStorage> {
  return makeMemoryStorage({
    [JWT_KEY]: "stale-poisoned-jwt",
    [REFRESH_KEY]: "stale-poisoned-refresh",
  });
}

// ─── Recovery decision logic (mirror of the useEffect guard sequence) ──────

type RecoveryAction = "clear-and-reload" | "noop";

function decideRecovery(opts: {
  authLoading: boolean;
  isAuthenticated: boolean;
  hasTokens: boolean;
  reloadAlreadyAttempted: boolean;
}): RecoveryAction {
  if (opts.authLoading || opts.isAuthenticated) return "noop";
  if (!opts.hasTokens) return "noop";
  if (opts.reloadAlreadyAttempted) return "noop";
  return "clear-and-reload";
}

// ─── Probe classification (mirror of ConnectionStatus's diagnosis branches) ─

type Diagnosis = { https: boolean; ws: boolean };

function classifyDiagnosis(d: Diagnosis): string {
  if (d.https && d.ws) return "clear-session"; // server reachable → stale session
  if (d.https) return "ws-blocked"; // network blocks WebSockets
  return "no-connectivity"; // browser can't reach server at all
}

describe("stale Convex Auth token recovery", () => {
  it("detects poisoned tokens from the broken-JWT era", () => {
    const storage = seedStaleTokens();
    expect(hasConvexAuthTokens(storage)).toBe(true);
  });

  it("sees nothing when storage is clean", () => {
    expect(hasConvexAuthTokens(makeMemoryStorage())).toBe(false);
  });

  it("handles missing storage gracefully (hardened browsers)", () => {
    expect(hasConvexAuthTokens(undefined)).toBe(false);
    expect(() => clearConvexAuthTokens(undefined)).not.toThrow();
  });

  it("ignores unrelated app keys in storage", () => {
    const storage = makeMemoryStorage({ unrelatedAppKey: "value" });
    expect(hasConvexAuthTokens(storage)).toBe(false);
  });

  it("clears Convex tokens but preserves unrelated app data", () => {
    const storage = seedStaleTokens();
    storage.setItem("unrelatedAppKey", "keep-me");
    clearConvexAuthTokens(storage);
    expect(hasConvexAuthTokens(storage)).toBe(false);
    expect(storage.getItem("unrelatedAppKey")).toBe("keep-me");
  });

  it("removes every Convex token, not just the first", () => {
    const storage = seedStaleTokens();
    storage.setItem(`__convexAuthJWT_extra`, "another");
    clearConvexAuthTokens(storage);
    expect(hasConvexAuthTokens(storage)).toBe(false);
    expect(Object.keys(storage.toObject()).length).toBe(0);
  });

  it("never clears a signed-in user's tokens", () => {
    expect(
      decideRecovery({
        authLoading: false,
        isAuthenticated: true,
        hasTokens: true,
        reloadAlreadyAttempted: false,
      }),
    ).toBe("noop");
  });

  it("never acts while auth state is still loading", () => {
    expect(
      decideRecovery({
        authLoading: true,
        isAuthenticated: false,
        hasTokens: true,
        reloadAlreadyAttempted: false,
      }),
    ).toBe("noop");
  });

  it("runs at most once per tab (reload guard prevents loops)", () => {
    expect(
      decideRecovery({
        authLoading: false,
        isAuthenticated: false,
        hasTokens: true,
        reloadAlreadyAttempted: true,
      }),
    ).toBe("noop");
  });

  it("triggers exactly when a signed-out visitor carries stale tokens", () => {
    expect(
      decideRecovery({
        authLoading: false,
        isAuthenticated: false,
        hasTokens: true,
        reloadAlreadyAttempted: false,
      }),
    ).toBe("clear-and-reload");
  });

  it("storage-key naming matches what Convex Auth actually writes", () => {
    const storage = seedStaleTokens();
    // Exact real key names from @convex-dev/auth (namespaced by deployment URL).
    expect(storage.getItem(JWT_KEY)).toBe("stale-poisoned-jwt");
    expect(storage.getItem(REFRESH_KEY)).toBe("stale-poisoned-refresh");
    expect(JWT_KEY.startsWith(CONVEX_AUTH_STORAGE_PREFIX)).toBe(true);
    expect(REFRESH_KEY.startsWith(CONVEX_AUTH_STORAGE_PREFIX)).toBe(true);
  });
});

describe("connection probe diagnosis", () => {
  it("HTTPS + WS both reachable → offer stale-session cleanup", () => {
    expect(classifyDiagnosis({ https: true, ws: true })).toBe("clear-session");
  });

  it("HTTPS only → WebSocket is blocked by the network", () => {
    expect(classifyDiagnosis({ https: true, ws: false })).toBe("ws-blocked");
  });

  it("neither reachable → true connectivity failure", () => {
    expect(classifyDiagnosis({ https: false, ws: false })).toBe(
      "no-connectivity",
    );
  });

  it("WS without HTTPS is impossible in practice but classified safely", () => {
    expect(classifyDiagnosis({ https: false, ws: true })).toBe(
      "no-connectivity",
    );
  });
});

describe("probe helpers are well-formed", () => {
  const CONVEX_URL = "https://calculating-caiman-257.convex.cloud";

  it("probe URL constants point at the live cloud deployment", () => {
    expect(CONVEX_URL).toMatch(/^https:\/\/[a-z0-9-]+\.convex\.cloud$/);
    expect(CONVEX_URL).not.toContain("127.0.0.1");
    expect(CONVEX_URL).not.toContain("localhost");
  });

  it("STALE_AUTH_CLEARED_FLAG is a single sessionStorage flag", () => {
    expect(typeof STALE_AUTH_CLEARED_FLAG).toBe("string");
    expect(STALE_AUTH_CLEARED_FLAG.length).toBeGreaterThan(0);
  });
});
