/**
 * TRACKED WHATSAPP LINKS — the redirect that makes "WhatsApp clicks" a real
 * measurement instead of a number nobody was writing.
 *
 * WHY A REDIRECT EXISTS
 * A `wa.me/<number>` URL in a caption goes straight to WhatsApp, so the app
 * never learns that anyone tapped it. The weekly report used to print a click
 * count that no writer ever filled (every post stayed at 0), and the rotation
 * engagement sync weighted those zeros as if they were real. A post now
 * carries `${SITE}/r/<postId>` instead: the visitor lands on a tiny page that
 * records the click on the post, then forwards them to the distributor's real
 * wa.me link. Same destination, one honest hop.
 *
 * RULES
 *   · The path is deterministic (`/r/<postId>`) — no tokens to expire, no
 *     table to keep in sync, and the post id is exactly what the counter needs.
 *   · A trailing slash on the configured site never produces `//r/`.
 *   · Kept pure so the URL shape is unit-tested without a deployment.
 */

/** The in-app path a tracked WhatsApp link uses. */
export function trackedWhatsAppPath(postId: string): string {
  return `/r/${postId}`;
}

/**
 * Absolute tracked link for one post. `baseUrl` is the public site (SITE_URL →
 * sumasales.co.ke); the redirect route lives in the SPA, not on the Convex
 * deployment, so the link stays on the domain the distributor's customers
 * already trust.
 */
export function buildTrackedWhatsAppLink(baseUrl: string, postId: string): string {
  const base = baseUrl.trim().replace(/\/+$/, "");
  return `${base}${trackedWhatsAppPath(postId)}`;
}
