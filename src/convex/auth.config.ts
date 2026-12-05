import type { AuthConfig } from "convex/server";

// Freebuff-signed federated tokens (see freebuff web's
// src/lib/vly-convex-jwt.ts) let a signed-in freebuff.com user carry their
// identity into this project without going through local sign-in. customJwt
// is correct for this provider: freebuff's tokens and JWKS both carry a
// `kid` header, which the customJwt validation path requires.
const freebuffIssuer = "https://freebuff.com";

// The self-issued provider's `domain` MUST be the deployment's *.convex.site
// URL: that is where auth.addHttpRoutes() serves OIDC discovery
// (/.well-known/openid-configuration). The *.convex.cloud host returns 404
// for discovery, and a 404 makes EVERY token validation fail — which broke
// guest sign-in, password sign-in, and every authenticated call.
// Verification (scripts/verify-auth-live.mjs):
//   .site  /.well-known/openid-configuration -> 200
//   .cloud /.well-known/openid-configuration -> 404
function selfIssuedDomain(): string {
  if (process.env.CONVEX_SITE_URL) return process.env.CONVEX_SITE_URL;
  if (process.env.SITE_URL) return process.env.SITE_URL;
  // Standard Convex deployments expose CONVEX_CLOUD_URL; the site host is the
  // same name with the .convex.cloud suffix swapped for .convex.site.
  const cloudUrl = process.env.CONVEX_CLOUD_URL;
  if (cloudUrl && cloudUrl.endsWith(".convex.cloud")) {
    return cloudUrl.replace(/\.convex\.cloud$/, ".convex.site");
  }
  return "https://calculating-caiman-257.convex.site";
}

export default {
  providers: [
    // Standard Convex Auth provider for this project's own sign-in ("Get
    // Started" email/guest, see src/convex/auth.ts). The deployment
    // self-issues JWTs (iss = CONVEX_SITE_URL, no `kid` header) validated
    // via OIDC discovery at `${domain}/.well-known/openid-configuration`,
    // served by auth.addHttpRoutes() in convex/http.ts. Do NOT convert this
    // entry to `type: "customJwt"` — that path rejects tokens without a
    // `kid` header, so sign-in would silently never confirm and RequireAuth
    // would loop back to /auth forever.
    {
      domain: selfIssuedDomain(),
      applicationID: "convex",
    },
    {
      type: "customJwt",
      issuer: freebuffIssuer,
      jwks: `${freebuffIssuer}/api/web/.well-known/jwks.json`,
      applicationID: "vly-convex",
      algorithm: "RS256",
    },
  ],
} satisfies AuthConfig;
