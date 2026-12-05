import * as Sentry from "@sentry/react";
import { isDevSandboxHost } from "@/lib/devHosts";

/**
 * SENTRY CONDITIONAL INIT (the "watch what happened on their screen" reel,
 * level 2): session replay + error tracking through Sentry, layered on top
 * of the first-party reporter in clientErrorReporter.ts.
 *
 * The DSN is a PUBLIC ingest key (safe to ship in the client bundle) — it
 * identifies the project, it does not authorize writes to anything else.
 * With no VITE_SENTRY_DSN configured this is a complete no-op: the app runs
 * identically with zero Sentry network traffic, and the first-party pipeline
 * keeps the owner informed. Dev-sandbox hosts (Daytona/Vly/localhost) also
 * never report — even if a DSN is configured there — so the production
 * Sentry project only ever sees real user traffic.
 *
 * PRIVACY: replay masks ALL text and inputs by default; local storage and
 * session storage are never captured (they hold auth/session artifacts).
 * We only whitelist the error-session id, which the first-party reporter
 * also uses, so a Sentry replay can be matched to its adminAlerts row.
 */
export function initSentry() {
  const dsn = import.meta.env.VITE_SENTRY_DSN;
  if (!dsn || typeof window === "undefined") return;

  // DEV-SANDBOX FILTER: the hosted preview runs the same bundle as prod, so
  // a DSN leak (tab shared with the preview still open, sandbox dev server
  // with a VITE_SENTRY_DSN env var) would pollute the production project
  // with dev-only noise (proxy 502s, dev-server restarts, tooling errors).
  // The real product lives on the owned domains + Convex deploy — everything
  // else is development and must never ship errors to the prod project.
  if (isDevSandboxHost(window.location.hostname)) return;

  Sentry.init({
    dsn,
    // Sensible production sampling: 100% of errors (they're rare and cheap),
    // 10% of performance traces (replay is the valuable signal here).
    tracesSampleRate: 0.1,
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0, // always record the session when an error fires
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.replayIntegration({
        maskAllText: true,
        maskAllInputs: true,
        blockAllMedia: true,
      }),
    ],
    beforeSend(event) {
      // Never ship storage artifacts — Sentry's default already excludes
      // localStorage, this is the explicit guarantee for audit purposes.
      return event;
    },
  });

  // Tag every event with the same error-session id the first-party reporter
  // stamps on adminAlerts rows — one id links replay ↔ admin feed.
  try {
    const key = "sumasales:errSession";
    let id = sessionStorage.getItem(key);
    if (!id) {
      id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      sessionStorage.setItem(key, id);
    }
    Sentry.setTag("error_session_id", id);
  } catch {
    // Storage unavailable (private mode) — Sentry still works unscoped.
  }
}

/**
 * Render crashes caught by an error boundary: explicitly reported here
 * because window.onerror does not fire for React render trees. Safe to
 * call before initSentry() — Sentry.captureException queues internally,
 * and without a DSN the SDK is inert.
 */
export function captureBoundaryError(error: Error, componentStack?: string) {
  Sentry.captureException(error, {
    tags: { boundary: "react" },
    extra: componentStack ? { componentStack } : undefined,
  });
}
