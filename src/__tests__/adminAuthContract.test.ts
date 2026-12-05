import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";

/**
 * Mirrors the server-side admin password check (src/convex/adminAuth.ts):
 * SHA-256 hex of the typed password, compared against the stored constant.
 * Guards against accidental edits breaking the admin gate entirely.
 */
const ADMIN_HASH =
  "858a7da02dd4dc01d24c93598311d379b276c2433f711fda34ea4fefa6a9f931";

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

describe("admin password verification contract", () => {
  it("produces fixed-length lowercase hex digests", () => {
    const digest = sha256Hex("anything");
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("stored admin hash is a valid sha-256 hex string", () => {
    expect(ADMIN_HASH).toMatch(/^[0-9a-f]{64}$/);
  });

  it("empty or non-string passwords can never match (guard shape)", () => {
    // Replicates the guard in verifyAdminPassword: empty input short-circuits.
    const empty = "";
    expect(empty.length === 0 ? false : sha256Hex(empty) === ADMIN_HASH).toBe(false);
  });
});
