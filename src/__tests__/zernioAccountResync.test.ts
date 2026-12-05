import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * ZERNIO ACCOUNT RESYNC — the "I changed my TikTok and nothing posts" fix.
 *
 * Our `zernioAccounts` rows are a SNAPSHOT of what Zernio had when the
 * connector last ran. A distributor who replaces their TikTok inside Zernio's
 * own dashboard leaves the old account id active here, so the publisher keeps
 * sending to an account they no longer use and every TikTok post fails — while
 * the customer insists they already fixed their side and the owner has no way
 * to see why (failed posts carried no reason at all).
 *
 * These pins hold both halves of the repair: reconciliation against live
 * Zernio data (safely — a failed listing never deactivates anything), and a
 * recorded reason on every failed publish.
 */

const read = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
const zc = read("convex/zernioConnect.ts");
const fb = read("convex/facebookActions.ts");
const posts = read("convex/posts.ts");
const schema = read("convex/schema.ts");
const crons = read("convex/crons.ts");

function sliceExport(src: string, marker: string): string {
  const start = src.indexOf(marker);
  expect(start, marker).toBeGreaterThan(-1);
  const next = src.indexOf("export const", start + marker.length);
  return src.slice(start, next === -1 ? undefined : next);
}

describe("reconciliation with live Zernio accounts", () => {
  const resync = sliceExport(zc, "export const resyncConnectedAccounts");

  it("reads the live list and reconciles — never assumes", () => {
    expect(resync).toContain("fetchZernioAccounts(apiKey, platform)");
    expect(resync).toContain("internal.zernioAccounts._upsertAccountAny");
    expect(resync).toContain("internal.zernioConnect._deactivateAccount");
    expect(resync).toContain("zernioAccountId: account.zernioAccountId");
  });

  it("adds the replacement account and retires the old one", () => {
    // A live account missing locally is inserted (upsert, isActive: true)…
    expect(resync).toContain("isActive: true");
    // …and a local row the key no longer returns is deactivated, scoped to
    // THIS platform on THIS connection only.
    expect(resync).toContain("if (!row.isActive) continue;");
    expect(resync).toContain("if (row.platform !== platform) continue;");
    expect(resync).toContain("if (liveIds.has(row.zernioAccountId)) continue;");
  });

  it("never deactivates on a failed listing", () => {
    // The catch must mark the platform skipped and skip the deactivation loop.
    const catchIdx = resync.indexOf("} catch {\n          // Listing failed");
    const deactivateIdx = resync.indexOf("if (liveIds.has(row.zernioAccountId)) continue;");
    expect(catchIdx).toBeGreaterThan(-1);
    expect(resync.slice(catchIdx, catchIdx + 200)).toContain("continue;");
    expect(deactivateIdx).toBeGreaterThan(catchIdx);
  });

  it("re-plans a user whose platform just appeared (new TikTok gets posts)", () => {
    expect(resync).toContain("internal.postPlanner.planPage");
    expect(resync).toContain("summary.added.length > 0");
  });

  it("runs daily across every connected distributor", () => {
    expect(zc).toContain("export const resyncAllConnectedAccounts");
    expect(zc).toContain("_usersWithConnections");
    expect(crons).toContain('"zernio-account-resync"');
    expect(crons).toContain("resyncAllConnectedAccounts");
  });

  it("publishes to the NEWEST active TikTok, not whichever row came first", () => {
    const publish = sliceExport(zc, "export const _publishTikTokPost");
    expect(publish).toContain('a.isActive && a.platform === "tiktok"');
    expect(publish).toContain("(b._creationTime ?? 0) - (a._creationTime ?? 0)");
    expect(publish).toContain("ttAccount.zernioAccountId");
  });
});

describe("a failed publish now says WHY", () => {
  it("markFailedInternal records the reason (and still retries welcome posts)", () => {
    const fn = sliceExport(posts, "export const markFailedInternal");
    expect(fn).toContain("reason: v.optional(v.string())");
    expect(fn).toContain("publishError: why");
    expect(fn).toContain("WELCOME_PUBLISH_ATTEMPTS");
    expect(schema).toContain("publishError: v.optional(v.string())");
  });

  it("the TikTok lane forwards BOTH transports' errors", () => {
    const publish = sliceExport(fb, "export const publishDuePosts");
    expect(publish).toContain("zernioErrMsg");
    expect(publish).toContain("`Zernio: ${zernioErrMsg}`");
    expect(publish).toContain("native: ${tiktokErr");
  });

  it("a plan-gate block records the gate's own words", () => {
    const publish = sliceExport(fb, "export const publishDuePosts");
    expect(publish).toContain("`Plan gate (${tier}): ${gate.reason}`");
  });
});
