/**
 * Live end-to-end LOGIN flow verification — tests the real backend.
 *
 * Rules under test (user's requirements):
 *  1. Fresh email sign-up succeeds.
 *  2. Re-sign-up with the SAME email is REJECTED (no duplicate accounts).
 *  3. Sign-in with the registered email + correct password SUCCEEDS.
 *  4. Sign-in with a WRONG password is REJECTED.
 *  5. Sign-in with an email that never registered is REJECTED.
 *
 * Creates one throwaway labeled test account (e2e-login-check+<ts>@example.com).
 *
 * Usage: node scripts/verify-login-live.mjs
 */
import { randomBytes } from "node:crypto";

const CLOUD = "https://calculating-caiman-257.convex.cloud";
const EMAIL = `e2e-login-check+${Date.now()}@example.com`;
const PASSWORD = `E2eTest!${randomBytes(6).toString("hex")}`;
const NAME = "E2E Login Check";

async function authAction(provider, params) {
  const res = await fetch(`${CLOUD}/api/action`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path: "auth:signIn",
      args: { provider, params },
      format: "json",
    }),
  });
  const body = await res.json().catch(() => ({}));
  return {
    http: res.status,
    ok: res.status === 200 && body.status === "success",
    error: body.errorMessage ? String(body.errorMessage).slice(0, 140) : null,
    token: body.value?.tokens?.token ?? null,
  };
}

// An authed query proves a minted session token actually works.
async function authedQuery(token, path) {
  const res = await fetch(`${CLOUD}/api/query`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ path, args: {}, format: "json" }),
  });
  const body = await res.json().catch(() => ({}));
  return {
    ok: res.status === 200 && body.status === "success",
    detail: `http ${res.status}, status=${body.status ?? "?"}${
      body.errorMessage ? `, error=${String(body.errorMessage).slice(0, 100)}` : ""
    }`,
  };
}

let failures = 0;
function report(label, pass, detail = "") {
  console.log(`${pass ? "PASS" : "FAIL"}  ${label}${detail ? ` (${detail})` : ""}`);
  if (!pass) failures++;
}

async function main() {
  console.log(`Test account: ${EMAIL}\n`);

  // ── 1. Fresh sign-up succeeds ──
  const signUp = await authAction("password", {
    email: EMAIL, password: PASSWORD, name: NAME, flow: "signUp",
  });
  report("1. fresh sign-up succeeds", signUp.ok, signUp.ok ? "account created" : signUp.error ?? `http ${signUp.http}`);

  // ── 2. Duplicate sign-up with SAME email is rejected ──
  const dup = await authAction("password", {
    email: EMAIL, password: `${PASSWORD}x`, name: NAME, flow: "signUp",
  });
  report("2. duplicate sign-up with same email REJECTED", !dup.ok, dup.error ?? `http ${dup.http}`);

  // ── 3. Sign-in with correct password succeeds + token works ──
  const signIn = await authAction("password", {
    email: EMAIL, password: PASSWORD, flow: "signIn",
  });
  report("3. sign-in with correct password SUCCEEDS", signIn.ok, signIn.error ?? `http ${signIn.http}`);

  if (signIn.ok) {
    const q = await authedQuery(signIn.token, "users:currentUser");
    report("3b. minted session token authenticates a query", q.ok, q.detail);
  }

  // ── 4. Wrong password is rejected ──
  const wrongPw = await authAction("password", {
    email: EMAIL, password: "definitely-wrong-pw", flow: "signIn",
  });
  report("4. sign-in with WRONG password REJECTED", !wrongPw.ok, wrongPw.error ?? `http ${wrongPw.http}`);

  // ── 5. Never-registered email is rejected ──
  const unknown = await authAction("password", {
    email: `never-registered-${Date.now()}@example.com`,
    password: "whatever-password",
    flow: "signIn",
  });
  report("5. sign-in with UNREGISTERED email REJECTED", !unknown.ok, unknown.error ?? `http ${unknown.http}`);

  console.log(
    failures === 0
      ? "\nALL LOGIN-FLOW CHECKS PASSED — login works exactly as specified"
      : `\n${failures} CHECK(S) FAILED`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error("script error:", e);
  process.exit(1);
});
