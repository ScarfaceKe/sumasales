import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * THE accountId RULE.
 *
 * Zernio's inbox API requires `accountId` on EVERY write
 * (POST /inbox/comments/{postId}, .../private-reply, and
 * /inbox/conversations/{id}/messages). Omitting it returns
 * 400 missing_required_field — and because our senders swallow the failure
 * into a console.warn, every auto-reply vanished with no visible symptom.
 * That is exactly the "I commented and got no reply" report.
 *
 * Zernio also rejects a mismatched accountId ("Post ... was not published to
 * account ..."), so the id must come from the account that owns the post.
 */
const CONVEX_DIR = join(__dirname, "..", "convex");

function read(file: string): string {
  return readFileSync(join(CONVEX_DIR, file), "utf8");
}

describe("Zernio outbound writes carry accountId", () => {
  const files = [
    "zernioConnect.ts",
    "zernioAccounts.ts",
    "fbFollowUps.ts",
    "followUps.ts",
    "likeLeads.ts",
  ];

  it("every _sendZernio* action declares accountId as an argument", () => {
    const src = read("zernioConnect.ts");
    for (const name of [
      "_sendZernioCommentReply",
      "_sendZernioPrivateReply",
      "_sendZernioDm",
    ]) {
      const idx = src.indexOf(`export const ${name} = internalAction({`);
      expect(idx, `${name} must exist`).toBeGreaterThan(-1);
      const block = src.slice(idx, idx + 1400);
      expect(block, `${name} must accept accountId`).toContain("accountId: v.string()");
      // ...and must actually put it in the request body.
      const bodyIdx = block.indexOf("body: {");
      expect(bodyIdx, `${name} must send a body`).toBeGreaterThan(-1);
      const body = block.slice(bodyIdx, bodyIdx + 200);
      expect(body, `${name} body must include accountId`).toMatch(/accountId:\s*args\.accountId/);
    }
  });

  it("every call site of a _sendZernio* action passes accountId", () => {
    // The compiled-check escape hatch: `internal` is cast to `any` in several
    // modules, so TypeScript CANNOT catch a missing arg here. This is the
    // only thing standing between a regression and silent dead replies.
    const offenders: string[] = [];
    for (const file of files) {
      const src = read(file);
      const callSite =
        /runAction\((?:_?internal)\.zernioConnect\.(_sendZernio\w+),\s*\{([\s\S]*?)\}\)/g;
      for (const m of src.matchAll(callSite)) {
        const line = src.slice(0, m.index).split("\n").length;
        if (!m[2].includes("accountId")) {
          offenders.push(`${file}:${line} ${m[1]}`);
        }
      }
    }
    expect(offenders, `these call sites omit accountId:\n${offenders.join("\n")}`).toEqual([]);
  });

  it("routes the account that owns the post, so accountId is never mismatched", () => {
    const src = read("zernioConnect.ts");
    // The three inbound dispatchers must forward the resolved account's own
    // zernioAccountId — never a connection-wide guess.
    for (const fn of ["_processFbComment", "_processComment", "_processTiktokComment"]) {
      const idx = src.indexOf(`export const ${fn} = internalAction({`);
      expect(idx, `${fn} must exist`).toBeGreaterThan(-1);
      expect(src.slice(idx, idx + 500), `${fn} must accept accountId`).toContain(
        "accountId: v.string()",
      );
    }
    expect(src).toContain("accountId: account.zernioAccountId");
  });
});