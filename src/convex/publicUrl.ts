/**
 * Public web-app URL resolver (SERVER SIDE).
 *
 * OAuth providers (TikTok/Facebook) require redirect_uri values that point at
 * the real website AND match the developer-portal registration exactly. The
 * deployment historically had SITE_URL set to the *.convex.cloud backend URL,
 * which produced redirect_uris TikTok rejects ("Something went wrong —
 * redirect_uri") and that don't even serve the app.
 *
 * RULE: a *.convex.cloud / *.convex.site value for SITE_URL is never a valid
 * public app URL, so it is ignored in favour of the production domain. Set
 * SITE_URL to https://sumasales.co.ke (or any custom domain) to override.
 *
 * v3 (domain cutover): the canonical domain is now https://sumasales.co.ke.
 * The old sum.freebuff.app host remains a working mirror until DNS is fully
 * switched, but every server-generated URL must present the .co.ke origin.
 */
export function publicAppUrl(): string {
  const raw = process.env.SITE_URL;
  if (raw && raw.length > 0 && !/\.convex\.(cloud|site)/.test(raw)) {
    return raw.replace(/\/+$/, "");
  }
  return "https://sumasales.co.ke";
}
