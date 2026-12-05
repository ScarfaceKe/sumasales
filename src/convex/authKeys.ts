/**
 * Session-signing key checks for Convex Auth (SERVER ONLY — never imported by
 * client code; it lives under src/convex/ and is only bundled into server
 * functions).
 *
 * WHY THIS EXISTS
 * ---------------
 * @convex-dev/auth signs every session JWT with the `JWT_PRIVATE_KEY`
 * environment variable and serves the matching public half from `JWKS`.
 * Convex auto-generates both on dev deployments but NOT on prod ones — on prod
 * they must be set by hand. Ours were never set, which made every sign-in path
 * (signup, password login, guest) throw "Server Error" after creating the user
 * row, and made the JWKS endpoint fail.
 *
 * WHAT USED TO BE HERE, AND WHY IT IS GONE
 * ----------------------------------------
 * This module used to carry a PRIVATE KEY IN THE REPOSITORY and install it
 * into the environment whenever the real variables were missing. It was a
 * documented stopgap, and it was a serious one: that key signs production
 * sessions, so it sat in git history where anyone with repository access could
 * mint a valid session token for any distributor. That is account takeover, not
 * a nuisance.
 *
 * A fresh 2048-bit keypair has since been generated and set on the deployment
 * as `JWT_PRIVATE_KEY` / `JWKS`. Rotating the key is what retires the old one,
 * so the committed copy can no longer sign anything — but it still has to leave
 * the working tree.
 *
 * So: no fallback. If these variables are ever missing again, sign-in fails
 * loudly, with a message naming the exact variables and the command to set
 * them. That is the correct trade. A broken login is a bug someone fixes in a
 * minute; a forgeable session is a breach nobody notices.
 *
 * TO ROTATE: generate a new pair and set both variables on the deployment.
 *   node scripts/rotate-jwt-keys.mjs
 *   npx convex env set JWT_PRIVATE_KEY --from-file <generated>/jwt_private.txt
 *   npx convex env set JWKS --from-file <generated>/jwks.json
 * Then delete the generated private key from disk. Rotating signs everyone
 * out; that is the point.
 */

/**
 * Throws when the signing keys are absent, naming what to do about it.
 *
 * Read PER REQUEST, not cached at module load: Convex keeps isolates warm, and
 * a value set in the dashboard can land on a warm isolate at any time. A cached
 * read would keep reporting "missing" for a deployment that is now configured.
 */
export function assertAuthKeysPresent(): void {
  const missing: string[] = [];
  if (!process.env.JWT_PRIVATE_KEY) missing.push("JWT_PRIVATE_KEY");
  if (!process.env.JWKS) missing.push("JWKS");
  if (missing.length > 0) {
    throw new Error(
      `Session signing is not configured: ${missing.join(" and ")} missing on ` +
        `this deployment. Generate a pair with \`node scripts/rotate-jwt-keys.mjs\` ` +
        `and set both variables (\`npx convex env set <NAME> <value>\`). ` +
        `This module used to fall back to a key committed to the repository, ` +
        `which meant anyone with repo access could forge a session; that ` +
        `fallback was removed deliberately, so this error is now loud on purpose.`,
    );
  }
  assertSigningKeyParsable();
}

/**
 * Catches the September 2026 outage class at the door: JWT_PRIVATE_KEY
 * stored with ESCAPED newlines (literal "\\n" text instead of real line
 * breaks). The library signs via jose's importPKCS8, which needs a raw PEM
 * — with the escaped form it died inside atob ("Invalid byte 92", the
 * backslash) and EVERY sign-in (guest + password) surfaced to users as a
 * bare "Server Error". This check fails LOUDLY and names the fix, before
 * any user can see a cryptic error.
 */
export function assertSigningKeyParsable(): void {
  const key = process.env.JWT_PRIVATE_KEY ?? "";
  if (!key) return; // absence is handled by assertAuthKeysPresent
  const escapedNewlinesOnly = key.includes("\\n") && !key.includes("\n");
  const looksLikePem = key.includes("-----BEGIN") && key.includes("PRIVATE KEY");
  if (escapedNewlinesOnly || !looksLikePem) {
    throw new Error(
      `JWT_PRIVATE_KEY is malformed on this deployment: it must be the RAW ` +
        `PEM document with real newlines (a BEGIN/END PRIVATE KEY block), not ` +
        `a single line with escaped \\n sequences — jose cannot parse that, ` +
        `so every sign-in fails. Fix: regenerate with ` +
        `\`node scripts/rotate-jwt-keys.mjs\` (it writes the raw PEM) and set ` +
        `it with \`npx convex env set JWT_PRIVATE_KEY --from-file <file>\`.`,
    );
  }
}
