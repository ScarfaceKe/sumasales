/**
 * Live-server auth verification — no secrets printed, and none read.
 *
 * WHAT THIS CHECKS
 * ----------------
 * 1. The deployment SERVES a JWKS. Convex auto-generates JWT_PRIVATE_KEY and
 *    JWKS on dev deployments but not on prod ones, and ours were never set on
 *    prod — which is why every sign-in path threw "Server Error" after creating
 *    the user row. A 404, or a JWKS with no RSA signing key, means that is
 *    broken again.
 * 2. The REAL end-to-end guest path: anonymous sign-in mints a genuine session
 *    on the live backend, and the minted access token must then authenticate a
 *    query. This is exactly what the "Continue as Guest" button executes, and
 *    it is what actually proves signing and validation work.
 *
 * A hand-crafted token is NOT used, and that is deliberate. Convex Auth resolves
 * a token's `sub` against the auth tables, so a probe subject that exists in no
 * table reports failure even when validation is perfectly healthy — a check that
 * cannot tell you anything.
 *
 * WHAT THIS SCRIPT USED TO DO
 * ---------------------------
 * Earlier versions extracted the session-signing private key out of
 * src/convex/authKeys.ts, minted tokens with it, and compared it against the
 * deployed JWKS. That key has been removed from the repository and rotated out
 * (rotating a key is what retires the previous one), so the check is no longer
 * possible from a checkout — deliberately. A verification script that needs the
 * signing key in order to run is a script that keeps the signing key reachable.
 *
 * The guest-flow check below needs no key and still covers the real question, so
 * it survives the removal intact.
 *
 * Usage: node scripts/verify-auth-live.mjs
 */

const CLOUD = "https://calculating-caiman-257.convex.cloud";
const SITE = "https://calculating-caiman-257.convex.site";

async function main() {
  let failures = 0;

  // ── 1. The deployment serves a usable JWKS ──────────────────────────────
  let jwksOk = false;
  let jwksDetail = "";
  try {
    const res = await fetch(`${SITE}/.well-known/jwks.json`);
    const jwks = await res.json().catch(() => null);
    const keys = Array.isArray(jwks?.keys) ? jwks.keys : [];
    const signing = keys.find(
      (k) => k?.kty === "RSA" && (k?.use === "sig" || k?.use === undefined),
    );
    jwksOk =
      res.status === 200 &&
      !!signing &&
      typeof signing.n === "string" &&
      signing.n.length > 0;
    jwksDetail = `http ${res.status}, ${keys.length} key(s)`;
  } catch (e) {
    jwksDetail = `network error: ${e.message}`;
  }
  console.log(
    `1. deployment serves a JWKS signing key: ${jwksOk ? "PASS" : "FAIL"} (${jwksDetail})`,
  );
  if (!jwksOk) failures++;

  // ── 2. REAL guest sign-in flow (what Continue-as-Guest does) ───────────
  // Anonymous sign-in mints a genuine session on the live backend, then the
  // minted access token must successfully authenticate a query. Both halves
  // passing means signing AND validation work on this deployment.
  let guestOk = false;
  let guestDetail = "";
  try {
    const signInRes = await fetch(`${CLOUD}/api/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        path: "auth:signIn",
        args: { provider: "anonymous", params: {} },
        format: "json",
      }),
    });
    const signInBody = await signInRes.json().catch(() => ({}));
    const minted =
      signInRes.status === 200 &&
      signInBody.status === "success" &&
      typeof signInBody.value?.tokens?.token === "string";
    if (!minted) {
      guestDetail = `sign-in http ${signInRes.status}, status=${signInBody.status ?? "?"}${
        signInBody.errorMessage
          ? `, error=${String(signInBody.errorMessage).slice(0, 160)}`
          : ""
      }`;
    } else {
      const guestToken = signInBody.value.tokens.token;
      const authedRes = await fetch(`${CLOUD}/api/query`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${guestToken}`,
        },
        body: JSON.stringify({
          path: "users:currentUser",
          args: {},
          format: "json",
        }),
      });
      const authedBody = await authedRes.json().catch(() => ({}));
      guestOk = authedRes.status === 200 && authedBody.status === "success";
      guestDetail = `authed query http ${authedRes.status}, status=${authedBody.status ?? "?"}${
        authedBody.errorMessage
          ? `, error=${String(authedBody.errorMessage).slice(0, 160)}`
          : ""
      }`;
    }
  } catch (e) {
    guestDetail = `network error: ${e.message}`;
  }
  console.log(
    `2. real anonymous sign-in + authed query (guest flow): ${guestOk ? "PASS" : "FAIL"} (${guestDetail})`,
  );
  if (!guestOk) failures++;

  console.log(
    failures === 0
      ? "\nALL LIVE-AUTH CHECKS PASSED"
      : `\n${failures} CHECK(S) FAILED`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("script error:", e);
  process.exit(1);
});
