import { toast } from "sonner";
import { describeError } from "@/lib/friendlyErrors";

/**
 * Global safety net: any error React can't render (event handlers, timers,
 * un-awaited promises, third-party scripts) surfaces here. We show ONE
 * calm toast per unique error within a short window instead of spamming
 * the user with repeats, and keep the raw details in the console for
 * debugging.
 */

const SHOWN = new Set<string>();
const COOLDOWN_MS = 15_000;

let installed = false;

export function installGlobalErrorHandlers() {
  if (installed || typeof window === "undefined") return;
  installed = true;

  const report = (err: unknown, source: string) => {
    // Silence noise from browser extensions and cancelled requests.
    const text = err instanceof Error ? err.message : String(err ?? "");
    if (/ResizeObserver|ResizeObserver loop|Non-Error promise rejection|extension|chrome-extension/i.test(text)) {
      return;
    }
    console.warn(`[unhandled ${source}]`, err);
    const friendly = describeError(err);
    const key = `${friendly.title}|${source}`;
    if (SHOWN.has(key)) return; // already toasted recently
    SHOWN.add(key);
    window.setTimeout(() => SHOWN.delete(key), COOLDOWN_MS);
    toast.error(friendly.title, { description: friendly.message });
  };

  window.addEventListener("unhandledrejection", (event) => {
    report(event.reason, "promise");
  });

  window.addEventListener("error", (event) => {
    // Resource load errors (img/script) are handled by SafeImage; skip those.
    if (event.target && event.target !== event.currentTarget) return;
    report(event.error ?? event.message, "window");
  });
}
