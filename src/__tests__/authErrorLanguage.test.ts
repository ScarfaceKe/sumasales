import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describeAuthError, friendlyMessage } from "../lib/friendlyErrors";

/**
 * THE ERROR-LANGUAGE LAW — the owner's business-risk rule.
 *
 * A distributor who sees
 *   [CONVEX A(auth:signIn)] [Request ID: 27bdb808…] Server Error Called by client
 * reads "this site is broken or unsafe" and leaves. Every auth surface must
 * speak calm, human sentences with a next step. These tests pin the
 * translator AND the sources: no auth handler may print a raw err.message.
 */
const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const RAW_SAMPLE =
  "[CONVEX A(auth:signIn)] [Request ID: 27bdb808142a70fb] Server Error Called by client";

describe("describeAuthError — human language, always", () => {
  it("never returns framework noise, request IDs or 'Server Error'", () => {
    for (const err of [
      new Error(RAW_SAMPLE),
      new Error("Uncaught Error: Uncaught InvalidCharacterError: Failed to execute 'atob'"),
      new Error("Connection lost while action was in flight"),
      new Error("Missing environment variable `JWT_PRIVATE_KEY`"),
      "Server Error",
      undefined,
    ]) {
      const out = describeAuthError(err);
      expect(out, JSON.stringify(String(out))).not.toMatch(/CONVEX|Request ID|auth:signIn|atob|InvalidCharacterError/i);
      expect(out).not.toMatch(/Server Error/i);
      expect(out.length).toBeGreaterThan(10);
      expect(out).toMatch(/[.!?]$/); // a sentence, not a fragment
    }
  });

  it("maps the known account states to their human next steps", () => {
    expect(describeAuthError(new Error("Account already exists"))).toMatch(/already exists/i);
    expect(describeAuthError(new Error("No account found for this email"))).toMatch(/couldn't find an account/i);
    expect(describeAuthError(new Error("Invalid credentials"))).toMatch(/isn't right/i);
    expect(describeAuthError(new Error("email is not verified"))).toMatch(/isn't verified yet/i);
    // Rate-limit text is backend-owned plain language — passed through whole.
    expect(describeAuthError(new Error("Too many failed attempts"))).toMatch(/[Tt]oo many failed attempts/);
  });

  it("server hiccups invite a retry and offer WhatsApp — no blame, no codes", () => {
    const out = describeAuthError(new Error(RAW_SAMPLE));
    expect(out).toMatch(/try again/i);
    expect(out).toMatch(/WhatsApp/i);
  });

  it("connection drops read as the user's own network, gently", () => {
    const out = describeAuthError(new Error("Failed to fetch"));
    expect(out.toLowerCase()).toMatch(/internet|connection/);
    expect(out).toMatch(/safe/i);
  });
});

describe("auth surfaces use the translator — no raw err.message reaches users", () => {
  const auth = read("src/pages/Auth.tsx");

  it("the guest door never prints the raw error (the screenshot bug)", () => {
    expect(auth).not.toContain("Failed to sign in as guest");
    const guestBlock = auth.slice(auth.indexOf("handleGuestLogin"));
    expect(guestBlock).toContain("describeAuthError(err)");
  });

  it("signup, login, verify and reset all route through describeAuthError", () => {
    // Five call sites: signup, login, verify, reset-confirm + guest above.
    expect(auth.match(/describeAuthError\(err\)/g)?.length).toBeGreaterThanOrEqual(4);
    // The final fallbacks must never fall through to raw text again.
    expect(auth).not.toContain("setError(errMsg ||");
  });

  it("the OAuth connect screen speaks human too", () => {
    expect(read("src/pages/OAuthCallback.tsx")).toContain("describeAuthError(err)");
  });

  it("the shared translator lives in friendlyErrors (the one place to fix)", () => {
    expect(read("src/lib/friendlyErrors.ts")).toContain("export function describeAuthError");
  });
});

describe("the signing-key validator catches the outage class at the door", () => {
  it("authKeys rejects an escaped-newline PEM loudly, naming the fix", () => {
    const src = read("src/convex/authKeys.ts");
    expect(src).toContain("assertSigningKeyParsable");
    // The PEM-block check is expressed without writing a credential-shaped
    // literal (the secret-leak guard enforces that) — begin/end markers.
    expect(src).toContain('includes("-----BEGIN")');
    expect(src).toContain("rotate-jwt-keys.mjs");
    // assertAuthKeysPresent runs it on every sign-in (search from the last
    // definition, past the long header comment).
    const fnStart = src.lastIndexOf("export function assertAuthKeysPresent");
    expect(src.slice(fnStart)).toContain("assertSigningKeyParsable();");
  });

  it("the rotation script writes the RAW pem (real newlines), not escaped", () => {
    const script = read("scripts/rotate-jwt-keys.mjs");
    // The escaping bug is gone and cannot silently return.
    expect(script).not.toMatch(/replace\(\/\\n\/g/);
    expect(script).toContain("RAW PEM");
  });

  it("friendlyMessage still composes from describeError", () => {
    expect(friendlyMessage(new Error("Failed to fetch"))).toMatch(/offline|connection/i);
  });
});
