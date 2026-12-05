import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * PASSWORD RESET BY EMAIL CODE — the flow members use when they forget.
 *
 * Two failure modes this pins shut:
 *  1. the confirmation was submitted through `withConnectionRetry`, which
 *     re-sends the submission after a timeout. A reset code is SINGLE USE, so
 *     the retry carried a dead code and the member saw "Invalid code" even
 *     though the password had already been changed;
 *  2. only ONE code exists per account (a new request replaces the old), yet
 *     the screen let people keep submitting a code from an older email with no
 *     explanation. The copy now says which email the live code is in.
 */
const auth = readFileSync(resolve(__dirname, "../pages/Auth.tsx"), "utf8");

function block(start: string, end: string): string {
  const from = auth.indexOf(start);
  const to = auth.indexOf(end, from + start.length);
  expect(from, `missing ${start}`).toBeGreaterThan(-1);
  expect(to, `missing ${end}`).toBeGreaterThan(from);
  return auth.slice(from, to);
}

const confirm = block("const handleResetSubmit", "// ── Guest Login ──");

describe("password reset confirmation", () => {
  it("never re-sends a single-use code after a timeout", () => {
    expect(confirm).toContain("withSingleAttempt");
    expect(confirm).not.toContain("withConnectionRetry");
    expect(auth).toContain("A reset code is SINGLE USE");
  });

  it("clears the spent digits so the next tap is not the same doomed submission", () => {
    expect(confirm).toContain('setResetCode("")');
  });

  it("tells the member the connection may have saved the password anyway", () => {
    expect(confirm).toMatch(/lost the connection just as we saved/i);
    expect(confirm).toMatch(/try signing in with the new password/i);
  });

  it("names the newest-email rule instead of a generic failure", () => {
    expect(confirm).toMatch(/newest email/i);
    expect(confirm).toMatch(/Send a fresh code/i);
    // The way out when the code path keeps failing: the owner resets it.
    expect(confirm).toMatch(/admin panel/i);
  });

  it("explains the per-account attempt limit instead of hiding it", () => {
    expect(confirm).toMatch(/Too many tries/i);
  });
});

describe("requesting a reset code", () => {
  it("has one shared request path used by both the email step and the code step", () => {
    expect(auth).toContain("const requestResetCode = async (email: string)");
    expect(auth).toContain("onClick={() => void requestResetCode(resetEmail)}");
    expect(auth).toContain("await requestResetCode(resetEmail);");
  });

  it("says that only the newest email works (older codes are cancelled)", () => {
    expect(auth).toMatch(/Only the code from this NEWEST email works/i);
    expect(auth).toMatch(/requesting another code cancels the old one/i);
  });

  it("refuses a request without an email instead of failing at the provider", () => {
    expect(auth).toContain("Enter the email you signed up with");
  });
});
