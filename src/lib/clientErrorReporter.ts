import type { ConvexReactClient } from "convex/react";

/**
 * CLIENT ERROR REPORTER (the "the user said it just stopped working — add
 * session replay" reel): the browser now phones home on every crash and
 * unhandled rejection. First-party by design — reports land in the owner's
 * own adminAlerts feed via convex/clientErrorReports.ts, not a third-party
 * SaaS. The reporter must NEVER break the app it watches: every call is
 * wrapped, nothing throws, no hooks, no rendering.
 */

const SESSION_KEY = "sumasales:errSession";
const MIN_MS_BETWEEN_SENDS = 3_000; // throttle bursts (error storms)

let activeClient: ConvexReactClient | null = null;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let apiRef: any = null;
let installed = false;
let lastSentAt = 0;

function getSessionId(): string {
  try {
    let id = sessionStorage.getItem(SESSION_KEY);
    if (!id) {
      id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      sessionStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return "anon";
  }
}

type ErrorPayload = {
  message: string;
  stack?: string;
  componentStack?: string;
  filename?: string;
  lineno?: number;
  colno?: number;
};

/** Error-boundary shape: hand the raw Error over, the reporter extracts. */
type ErrorObjectPayload = { error: Error; componentStack?: string };

function send(payload: ErrorPayload | ErrorObjectPayload) {
  const client = activeClient;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const api = apiRef as any;
  if (!client || !api) return;
  const now = Date.now();
  if (now - lastSentAt < MIN_MS_BETWEEN_SENDS) return;
  lastSentAt = now;
  const normalized: ErrorPayload =
    "error" in payload
      ? {
          message: payload.error.message || "Render crash",
          stack: payload.error.stack,
          componentStack: payload.componentStack,
        }
      : payload;
  try {
    void client.mutation(api.clientErrorReports.reportClientError, {
      ...normalized,
      userAgent: typeof navigator !== "undefined" ? navigator.userAgent : undefined,
      path: typeof window !== "undefined" ? window.location.pathname : undefined,
      sessionId: getSessionId(),
    });
  } catch {
    // Never let the reporter break the app.
  }
}

/**
 * Manual escape hatch for render errors (the root error boundary calls
 * this from componentDidCatch — a class component can't use hooks).
 * Accepts either explicit fields or a raw Error object.
 */
export function reportErrorNow(payload: ErrorPayload | ErrorObjectPayload) {
  send(payload);
}

/** Wire the reporter to the app's Convex client + install window listeners. */
export function installClientErrorReporter(
  client: ConvexReactClient,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  api: any,
) {
  if (installed || typeof window === "undefined") return;
  installed = true;
  activeClient = client;
  apiRef = api;

  window.addEventListener("error", (event) => {
    // Resource load errors (img/script) are handled by SafeImage; skip those.
    if (event.target && event.target !== event.currentTarget) return;
    send({
      message:
        event.error instanceof Error
          ? event.error.message
          : String(event.message ?? "Script error"),
      stack: event.error instanceof Error ? event.error.stack : undefined,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
    });
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason: unknown = event.reason;
    send({
      message:
        reason instanceof Error
          ? reason.message
          : typeof reason === "string" && reason
            ? reason
            : "Unhandled promise rejection",
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });
}
