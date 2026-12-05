/**
 * Resilient dynamic imports for lazily-loaded routes.
 *
 * WHY: route components are `lazy(() => import("./pages/X.tsx"))`. If that
 * one network request blinks (sandbox proxy hiccup, dev server restarting
 * mid-session, deploy swapping the bundle out from under an open tab), the
 * promise rejects, React throws during render, and the user lands on the
 * full-screen error boundary for what is a transient failure.
 *
 * RECOVERY LADDER (each step only if the previous one also failed):
 *   1. Retry the import up to IMPORT_RETRIES times (600ms apart) — the
 *      sandbox/dev-server hiccups this app actually sees clear in <1s.
 *   2. If the tab is running a STALE BUNDLE (a new deploy changed the
 *      hashed entry script after this tab booted — detected by comparing
 *      the running entry with the served index.html), OR the failure is a
 *      chunk/network fetch failure, reload once this session — a fresh boot
 *      fetches the new index and every chunk hash matches again, and a
 *      transient CDN/edge miss gets a second chance.
 *   3. Only then surface the error; the error boundary shows its card.
 *
 * The reload is one-shot (sessionStorage flag) so a genuinely broken deploy
 * can never trap the user in a reload loop — one reload, then real errors
 * propagate.
 */

const IMPORT_RETRIES = 2;
const RETRY_DELAY_MS = 600;
// After calling reload() we wait this long for the navigation to actually
// happen; if the page is somehow still alive (blocked reload, embedded
// webview, test DOM) we fall through and throw the original error instead
// of leaving the user on a promise that never resolves.
const RELOAD_GRACE_MS = 2_000;
const RELOAD_FLAG = "sumasales:chunk-reloaded";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A module/chunk fetch failure is recoverable by one fresh document load. */
function isChunkLoadFailure(err: unknown): boolean {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err ?? "");
  return /failed to fetch dynamically imported module|importing a module script failed|load failed.*module|module.*load failed/i.test(text);
}

async function fetchWithTimeout(url: string, ms = 10_000): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { signal: ctrl.signal, cache: "no-cache" });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Detect "this tab booted before the current deploy" WITHOUT any build
 * config: compare the module entry script THIS tab is running against the
 * one the server is serving NOW in index.html. Production entries are
 * content-hashed (`/assets/index-[hash].js`), so a new deploy changes the
 * src and the mismatch flags staleness. Dev serves the stable
 * `/src/main.tsx` entry, so dev never looks stale — the retry ladder alone
 * handles dev hiccups, which is exactly right.
 *
 * Fails OPEN on every unknown (no entry in DOM, bad response, network
 * error): a stale reload that isn't certain would be worse than surfacing
 * the boundary card.
 */
async function pageIsStale(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (!/^https?:$/.test(window.location.protocol)) return false;

  const runningEntry = document
    .querySelector<HTMLScriptElement>('script[type="module"][src]')
    ?.src;
  if (!runningEntry) return false; // no entry marker — fail open

  try {
    const res = await fetchWithTimeout(window.location.href);
    if (!res.ok) return false;
    const html = await res.text();
    const tag = html.match(/<script[^>]*type="module"[^>]*>/)?.[0];
    const servedSrc = tag?.match(/src="([^"]+)"/)?.[1];
    if (!servedSrc) return false; // can't tell — fail open
    const servedEntry = new URL(servedSrc, window.location.href).href;
    return servedEntry !== runningEntry;
  } catch {
    return false; // network is down anyway — a reload wouldn't help
  }
}

/**
 * Wrap a `() => import(...)` for React.lazy. Throws the original error when
 * every recovery step is exhausted so the boundary card still shows for
 * real breakage.
 *
 * `deps` is injection for tests; production uses the real browser defaults.
 */
export function lazyImport<T>(
  load: () => Promise<T>,
  deps: {
    reload?: () => void;
    checkStale?: () => Promise<boolean>;
    /** Injection for tests only — production uses the real constants. */
    timing?: {
      retryDelayMs?: number;
      staleTimeoutMs?: number;
      reloadGraceMs?: number;
    };
  } = {},
): () => Promise<T> {
  const doReload = deps.reload ?? (() => window.location.reload());
  const rawCheckStale = deps.checkStale ?? pageIsStale;
  // Timeout-guard the staleness probe: a slow/hung network must never block
  // the import error path (the user waits on THIS, not on diagnostics).
  const checkStale = async () =>
    await Promise.race([
      rawCheckStale(),
      sleep(deps.timing?.staleTimeoutMs ?? 3_000).then(() => false),
    ]);

  return async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= IMPORT_RETRIES; attempt++) {
      try {
        return await load();
      } catch (err) {
        lastError = err;
        if (attempt < IMPORT_RETRIES)
          await sleep(deps.timing?.retryDelayMs ?? RETRY_DELAY_MS);
      }
    }

    // All retries failed. If the tab predates the live deployment, one
    // reload re-syncs it with the fresh bundle — but only once.
    let alreadyReloaded = false;
    try {
      alreadyReloaded = sessionStorage.getItem(RELOAD_FLAG) === "1";
    } catch {
      // storage unavailable — treat as "never reloaded", still fail-open below
    }

    const stale = await checkStale();
    if (typeof window !== "undefined" && !alreadyReloaded && (stale || isChunkLoadFailure(lastError))) {
      try {
        sessionStorage.setItem(RELOAD_FLAG, "1");
      } catch {
        // private mode — still reload; the flag only guards against loops
      }
      doReload();
      // Grace period: if the navigation happened, the page is gone and this
      // never runs. If it didn't (blocked reload), surface the real error
      // rather than hanging on a promise that will never resolve.
      await sleep(deps.timing?.reloadGraceMs ?? RELOAD_GRACE_MS);
    }

    throw lastError;
  };
}

/** Test hook: reset the one-shot reload flag. */
export function _resetChunkReloadFlagForTests() {
  try {
    sessionStorage.removeItem(RELOAD_FLAG);
  } catch {
    // ignore
  }
}
