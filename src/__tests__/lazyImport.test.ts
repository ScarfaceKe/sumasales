// @vitest-environment jsdom
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { lazyImport, _resetChunkReloadFlagForTests } from "@/lib/lazyImport";

/**
 * Contract for the resilient route-import wrapper:
 *  - transient import failures retry before surfacing
 *  - persistent failures surface the ORIGINAL error (boundary card shows)
 *  - the reload path is one-shot per session: a stale bundle OR a chunk
 *    fetch failure gets one fresh document load; other errors do not
 *    reload when the stale probe cannot prove the tab is stale
 */

const FAIL = () => new TypeError("Failed to fetch dynamically imported module");
// Zero-delay timing so the retry/stale-timeout sleeps don't run on real
// timers — behavior under test is the ladder, not the wall clock.
const FAST = { timing: { retryDelayMs: 0, staleTimeoutMs: 0, reloadGraceMs: 0 } };

describe("lazyImport", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    _resetChunkReloadFlagForTests();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns the module on first success (zero-overhead happy path)", async () => {
    const load = vi.fn(async () => ({ default: "landing" }));

    await expect(lazyImport(load)()).resolves.toEqual({ default: "landing" });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("retries transient failures and succeeds on a later attempt", async () => {
    let calls = 0;
    const load = vi.fn(async () => {
      calls += 1;
      if (calls < 3) throw FAIL();
      return { default: "shop" };
    });

    await expect(lazyImport(load)()).resolves.toEqual({ default: "shop" });
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("surfaces the ORIGINAL error after retries are exhausted (no reload for a non-chunk error when stale-check says fresh)", async () => {
    const original = new Error("render failed");
    const load = vi.fn(async () => {
      throw original;
    });
    const reload = vi.fn();
    const checkStale = vi.fn(async () => false); // same deploy — nothing to fix

    await expect(lazyImport(load, { reload, checkStale, ...FAST })()).rejects.toBe(original);
    expect(load).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
    expect(reload).not.toHaveBeenCalled();
  });

  it("reloads once for a chunk fetch failure even when the tab looks current", async () => {
    const original = FAIL();
    const load = vi.fn(async () => {
      throw original;
    });
    const reload = vi.fn();
    const checkStale = vi.fn(async () => false);

    await expect(lazyImport(load, { reload, checkStale, ...FAST })()).rejects.toBe(original);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reloads ONCE when the tab is stale, then surfaces the original error if navigation is blocked", async () => {
    const original = FAIL();
    const load = vi.fn(async () => {
      throw original;
    });
    const reload = vi.fn(); // mocked no-op → navigation "blocked"
    const checkStale = vi.fn(async () => true); // tab predates the live deploy

    await expect(lazyImport(load, { reload, checkStale, ...FAST })()).rejects.toBe(original);
    expect(reload).toHaveBeenCalledTimes(1);
    // The flag is set BEFORE the reload attempt — a blocked navigation can
    // never spin into a reload loop.
    expect(sessionStorage.getItem("sumasales:chunk-reloaded")).toBe("1");
  });

  it("second failure after a reload goes straight to the error (no loop)", async () => {
    const original = FAIL();
    const load = vi.fn(async () => {
      throw original;
    });
    const reload = vi.fn();
    const checkStale = vi.fn(async () => true);

    const wrapped = lazyImport(load, { reload, checkStale, ...FAST });
    await expect(wrapped()).rejects.toBe(original);
    await expect(wrapped()).rejects.toBe(original);

    expect(reload).toHaveBeenCalledTimes(1); // once per session, not per failure
    expect(load).toHaveBeenCalledTimes(6); // (1 + 2 retries) × 2 calls
  });

  it("works when sessionStorage is unavailable (private mode fail-open)", async () => {
    const original = FAIL();
    const load = vi.fn(async () => {
      throw original;
    });
    const reload = vi.fn();
    const checkStale = vi.fn(async () => true);

    const getter = vi.spyOn(sessionStorage, "getItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });
    const setter = vi.spyOn(sessionStorage, "setItem").mockImplementation(() => {
      throw new Error("storage blocked");
    });

    await expect(lazyImport(load, { reload, checkStale, ...FAST })()).rejects.toBe(original);
    expect(reload).toHaveBeenCalledTimes(1);

    getter.mockRestore();
    setter.mockRestore();
  });

  it("survives a hanging stale-check (never resolves → still throws the original error)", async () => {
    const original = new Error("render failed");
    const load = vi.fn(async () => {
      throw original;
    });
    const reload = vi.fn();
    const checkStale = vi.fn(() => new Promise<boolean>(() => {})); // hangs forever

    // The import must not hang behind the stale check — the injected
    // zero staleTimeout wins the race instantly.
    await expect(lazyImport(load, { reload, checkStale, ...FAST })()).rejects.toBe(original);
    expect(reload).not.toHaveBeenCalled();
  });

  it("real pageIsStale fail-open: no entry script in DOM → no fetch, no reload", async () => {
    // Explicitly empty DOM: this test's validity must not depend on running
    // before the other real-probe tests that inject a script tag.
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    // jsdom without a module script tag → the probe bails before the network.
    const fetchSpy = vi.spyOn(window, "fetch");
    const reloadSpy = vi.fn();
    const original = new Error("render failed");
    const load = vi.fn(async () => {
      throw original;
    });

    await expect(lazyImport(load, { reload: reloadSpy })()).rejects.toBe(original);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(reloadSpy).not.toHaveBeenCalled();
  });

  it("real pageIsStale: SAME entry served → no reload (running tab is current)", async () => {
    const entryUrl = new URL("/assets/index-abc123.js", window.location.href).href;
    document.head.innerHTML = `<script type="module" src="${entryUrl}"></script>`;
    vi.spyOn(window, "fetch").mockResolvedValue(
      new Response(`<html><script type="module" src="/assets/index-abc123.js"></script></html>`, {
        status: 200,
      }),
    );

    const reloadSpy = vi.fn();
    const original = new Error("render failed");
    const load = vi.fn(async () => {
      throw original;
    });

    await expect(lazyImport(load, { reload: reloadSpy })()).rejects.toBe(original);
    expect(reloadSpy).not.toHaveBeenCalled();
  });

  it("real pageIsStale: NEW hashed entry served → reload fires exactly once", async () => {
    // Tab booted on the OLD entry; the server now serves a NEW hash.
    const oldEntry = new URL("/assets/index-oldhash.js", window.location.href).href;
    document.head.innerHTML = `<script type="module" src="${oldEntry}"></script>`;
    vi.spyOn(window, "fetch").mockResolvedValue(
      new Response(`<html><script type="module" src="/assets/index-newhash.js"></script></html>`, {
        status: 200,
      }),
    );

    const reloadSpy = vi.fn();
    const original = FAIL();
    const load = vi.fn(async () => {
      throw original;
    });

    await expect(lazyImport(load, { reload: reloadSpy })()).rejects.toBe(original);
    expect(reloadSpy).toHaveBeenCalledTimes(1);
  });

  it("real pageIsStale: fetch fails → fail open (no reload)", async () => {
    const entryUrl = new URL("/assets/index-abc123.js", window.location.href).href;
    document.head.innerHTML = `<script type="module" src="${entryUrl}"></script>`;
    vi.spyOn(window, "fetch").mockRejectedValue(new Error("network down"));

    const reloadSpy = vi.fn();
    const original = new Error("render failed");
    const load = vi.fn(async () => {
      throw original;
    });

    await expect(lazyImport(load, { reload: reloadSpy })()).rejects.toBe(original);
    expect(reloadSpy).not.toHaveBeenCalled();
  });
});
