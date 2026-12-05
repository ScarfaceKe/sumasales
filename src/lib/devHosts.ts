/**
 * Dev-sandbox host detection — the single source of truth for "is this
 * browser running in a development/sandbox environment rather than the real
 * product?".
 *
 * Used by:
 *  - Sentry init: dev hosts must NEVER report to the production Sentry
 *    project (proxy 502s, dev-server restarts, tooling errors are noise).
 *
 * The real product runs on the owned domains (sumasales.co.ke etc.) and the
 * Convex deploy — everything else is development and stays silent there.
 */
export function isDevSandboxHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    /(^|\.)daytonaproxy\d*\.net$/.test(host) ||
    /(^|\.)vly\.sh$/.test(host) ||
    /(^|\.)daytona\.io$/.test(host) ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "127.0.0.1" ||
    host === "[::1]" ||
    host === "::1" ||
    /^192\.168\./.test(host) ||
    /^10\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}
