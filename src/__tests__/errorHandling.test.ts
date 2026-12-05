import { describe, expect, it } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Contract tests for the system-wide error-handling layer:
 * - friendlyErrors mapping (human messages, transient classification)
 * - useStableQuery last-good-data hook
 * - global widgets (offline banner, safe image, error states)
 * - page wiring (Shop, Landing, ProductDetail, MiniStore, admin uploads)
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("friendlyErrors mapping", () => {
  it("exists and exposes the public API", () => {
    const content = read("src/lib/friendlyErrors.ts");
    expect(content).toContain("export function describeError");
    expect(content).toContain("export function friendlyMessage");
    expect(content).toContain("transient");
  });

  it("maps network failures to a friendly offline message", async () => {
    const { describeError } = await import("../lib/friendlyErrors");
    const result = describeError(new Error("Failed to fetch"));
    expect(result.title).not.toMatch(/failed to fetch/i);
    expect(result.title.toLowerCase()).toContain("offline");
    expect(result.transient).toBe(true);
  });

  it("maps Convex 'Server Error' to a transient server hiccup", async () => {
    const { describeError } = await import("../lib/friendlyErrors");
    const result = describeError(new Error("Server Error"));
    expect(result.title).not.toContain("Server Error");
    expect(result.transient).toBe(true);
    expect(result.message).toMatch(/try again|our side/i);
  });

  it("maps file-too-large errors to non-transient guidance", async () => {
    const { describeError } = await import("../lib/friendlyErrors");
    const result = describeError(new Error("File is too large (max 50MB)"));
    expect(result.title.toLowerCase()).toContain("too large");
    expect(result.transient).toBe(false);
  });

  it("never leaks raw error text into the user-facing title", async () => {
    const { describeError } = await import("../lib/friendlyErrors");
    const result = describeError(new Error("UNAUTHENTICATED token expired xyz123"));
    expect(result.title).not.toContain("xyz123");
  });
});

describe("useStableQuery hook", () => {
  const hook = read("src/hooks/useStableQuery.ts");

  it("exists and preserves last-good data", () => {
    expect(hook).toContain("lastGood");
    expect(hook).toContain("useQuery");
    expect(hook).toContain("stale");
  });

  it("accepts the 'skip' sentinel like useQuery", () => {
    expect(hook).toContain('"skip"');
  });

  it("auto-clears error state when data recovers", () => {
    expect(hook).toContain("setError(null)");
  });
});

describe("resilient UI components", () => {
  it("ErrorState renders friendly cards with optional retry", () => {
    const content = read("src/components/ErrorState.tsx");
    expect(content).toContain("export function ErrorState");
    expect(content).toContain("export function StaleDataNote");
    expect(content).toContain("onRetry");
    // Rendered output shows friendly.title/message, never raw error text.
    expect(content).toContain("friendly.title");
    expect(content).toContain("friendly.message");
  });

  it("SafeImage swaps broken media for a placeholder", () => {
    const content = read("src/components/SafeImage.tsx");
    expect(content).toContain("onError");
    expect(content).toContain("setFailed");
  });

  it("OfflineBanner listens to browser connectivity events", () => {
    const content = read("src/components/OfflineBanner.tsx");
    expect(content).toContain('"offline"');
    expect(content).toContain('"online"');
  });

  it("global handlers convert unhandled rejections into one calm toast", () => {
    const content = read("src/lib/globalErrorHandlers.ts");
    expect(content).toContain("unhandledrejection");
    expect(content).toContain("toast.error");
    expect(content).toContain("COOLDOWN_MS"); // no toast spam
  });

  it("root boundary is friendly (no raw stack traces on screen)", () => {
    const boundary = read("src/components/AppErrorBoundary.tsx");
    expect(boundary).not.toMatch(/error\.stack/);
    expect(boundary).toContain("whatsappSupportLink");
    const main = read("src/main.tsx");
    expect(main).toContain("<AppErrorBoundary>");
    expect(main).not.toContain("RootErrorBoundary");
  });
});

describe("page wiring", () => {
  it("public product pages use the resilient query hook", () => {
    for (const page of ["Landing.tsx", "Shop.tsx", "ProductDetail.tsx", "ProductSelection.tsx", "MiniStore.tsx"]) {
      expect(read(`src/pages/${page}`)).toContain("useStableQuery");
    }
  });

  it("Shop shows cached-data note and friendly error state", () => {
    const content = read("src/pages/Shop.tsx");
    expect(content).toContain("StaleDataNote");
    expect(content).toContain("ErrorState");
  });

  it("MiniStore never loses an order to a tracking failure — and never opens a chat with nobody in it", () => {
    const content = read("src/pages/MiniStore.tsx");
    // The order URL is THIS store's own WhatsApp chat (built server-side), not
    // `wa.me/?text=`, which lands the customer in an empty contact picker.
    expect(content).toContain("orderWhatsappUrl");
    // The click opens the chat itself; tracking is analytics only, so a
    // tracking failure can never swallow the order.
    expect(content).toContain("Click tracking failed (order still went through)");
    expect(content).not.toContain('wa.me/?text=');
    // A shop with no number says so up front and cannot be tapped into a
    // dead end (the old code rendered an enabled button that only toasted).
    expect(content).toContain("has not added a WhatsApp number yet");
    expect(content).toContain("const canOrder = !!storeOrderDigits");
    expect(content).toContain("disabled={!canOrder}");
  });

  it("admin upload/delete failures use friendly messages", () => {
    const content = read("src/pages/Admin.tsx");
    expect(content).toContain("describeError");
    expect(content).not.toContain("toast.error(`${label} failed: ${err instanceof Error");
  });

  it("main.tsx mounts the offline banner and installs global handlers", () => {
    const main = read("src/main.tsx");
    expect(main).toContain("<OfflineBanner />");
    expect(main).toContain("installGlobalErrorHandlers()");
  });
});

describe("index.html resilience affordances", () => {
  it("still boots the app with the correct root element", () => {
    const html = read("index.html");
    expect(html).toContain('id="root"');
    expect(existsSync(resolve(root, "src/main.tsx"))).toBe(true);
  });
});
