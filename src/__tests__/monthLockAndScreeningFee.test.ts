import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describeError } from "../lib/friendlyErrors";

/**
 * OWNER'S RULES pinned here:
 *
 *  1. PRODUCTS ARE SAVED AND FROZEN. Once 7+ products are chosen the SERVER
 *     refuses any change until the month ends, and no client argument can
 *     skip that refusal. The saved rotation survives reloads — "we don't
 *     change, we just continue" with the main cycle. The lock is a real
 *     deadline: it lifts by itself at month end (and a fresh save starts the
 *     next window).
 *
 *  2. THE SCREENING FEE IS SAVED SERVER-SIDE, and the AI's pricing quote reads
 *     that stored row. An edited fee is therefore used from the very next
 *     reply — never a previous price.
 */
const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const selection = read("src/convex/distributorProducts.ts");
const page = read("src/pages/ProductSelection.tsx");
const ai = read("src/convex/ai.ts");
const dashboard = read("src/pages/Dashboard.tsx");

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

describe("product rotation month lock", () => {
  it("has exactly one definition of each selection mutation", () => {
    expect(count(selection, "export const selectProducts = mutation(")).toBe(1);
    expect(count(selection, "export const addProduct = mutation(")).toBe(1);
    expect(count(selection, "export const removeProduct = mutation(")).toBe(1);
  });

  it("checks the lock BEFORE touching the saved rows (reload keeps the rotation)", () => {
    const guard = selection.indexOf("isInMonthLock(existing)");
    const wipe = selection.indexOf("await ctx.db.delete(item._id)");
    expect(guard).toBeGreaterThan(-1);
    expect(wipe).toBeGreaterThan(-1);
    // The guard must run first: a wipe before the check would silently drop
    // the saved rotation and make the "locked" state meaningless.
    expect(guard).toBeLessThan(wipe);
  });

  it("cannot be bypassed by any client argument", () => {
    // A public boolean flag would let a browser change the rotation mid-month
    // from the console — the month lock must stay entirely server-owned.
    expect(selection).not.toContain("allowChange");
    expect(page).not.toContain("allowChange");
  });

  it("stamps the window on save and lifts it at month end", () => {
    expect(selection).toContain("MONTH_LOCK_MS");
    expect(selection).toContain("lockedUntil");
    // Rows written by both save paths carry the next window.
    expect(selection).toContain("const lockedUntil = Date.now() + MONTH_LOCK_MS");
    expect(selection).toContain("lockedUntil: now + MONTH_LOCK_MS");
    // Rows from before the field existed age out from their own selection date.
    expect(selection).toContain("row.lockedUntil ?? row.selectedAt + MONTH_LOCK_MS");
  });

  it("shows the SOURCE-OF-TRUTH selection read-only while locked", () => {
    expect(page).toContain("api.distributorProducts.listSelected");
    expect(page).toContain("monthLocked");
    expect(page).toContain("Changes locked — wait for month end");
    // The grid is genuinely disabled, not just relabelled.
    expect(page).toContain("disabled={monthLocked}");
  });
});

describe("refusals survive production (Convex redacts plain Errors)", () => {
  it("throws ConvexError for the user-facing refusals, not plain Error", () => {
    expect(selection).toContain("const LOCK_REFUSAL =");
    expect(count(selection, "throw new ConvexError(LOCK_REFUSAL)")).toBe(3);
    expect(selection).toContain('throw new ConvexError("You must select at least 7 products.")');
  });

  it("describeError reads the payload even when the message is masked", () => {
    const masked = new Error(
      "[CONVEX M(distributorProducts:selectProducts)] [Request ID: abc123] Server Error Called by client",
    ) as Error & { data?: unknown };
    masked.data =
      "Changes locked - wait for month end. Your rotation cannot be edited until the month ends.";
    const friendly = describeError(masked);
    expect(friendly.title).toBe("Changes locked — wait for month end");
    expect(friendly.transient).toBe(false);
  });

  it("describeError still maps the plain dev-mode message", () => {
    expect(describeError(new Error("Changes locked - wait for month end.")).title).toBe(
      "Changes locked — wait for month end",
    );
  });
});

describe("screening fee (settings → AI pricing quote)", () => {
  it("the AI reads the stored fee server-side so an edit is used next reply", () => {
    expect(ai).toContain("internal.users.getById");
    expect(ai).toContain("let screeningFee = args.screeningFee");
    // The stored row wins over whatever the caller passed.
    expect(ai).toContain("if (stored) screeningFee = stored;");
    // …and it rides the prompt that the response cache keys on.
    expect(ai).toContain("${screeningFeeLine}");
  });

  // The "fee stays out of the cached system prompt" rule is already pinned by
  // src/__tests__/geminiExplicitCache.test.ts ("keeps the stable half free of
  // per-comment variables").

  it("the settings dialog re-displays the saved fee with an Edit button", () => {
    expect(dashboard).toContain("api.users.setScreeningFee");
    expect(dashboard).toContain("currentUser?.screeningFee");
    expect(dashboard).toContain("Edit fee");
    // Never a blank box that pretends nothing was saved.
    expect(dashboard).not.toContain('fee !== "" ? fee : ""');
  });
});
