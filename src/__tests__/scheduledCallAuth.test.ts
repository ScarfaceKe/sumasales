import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * A SCHEDULED CALL MUST NOT TARGET A SESSION-GATED FUNCTION.
 *
 * This is the third time in one session that the same mistake shipped, in
 * three different shapes:
 *
 *   1. `publishToTiktok`  — publish cron, ownership check read a session that
 *      does not exist there. Every native TikTok post would have failed.
 *   2. `generateStoreContent` — run by `ctx.scheduler.runAfter`, gated on
 *      `getAuthUserId`. Store content generation would have thrown every time.
 *   3. `aiSyncProduct` — gated on `getAuthUserId`, but the admin panel is
 *      PASSWORD-ONLY and has no session at all. The button was dead.
 *
 * All three compile, all three pass the test suite, and all three fail only
 * at runtime, silently, on a schedule nobody is watching. `tsc` cannot help:
 * `ctx.runAction`/`runAfter` are typed against the generated API, not against
 * "does this function need a logged-in human".
 *
 * So this test does it statically: find every scheduled dispatch, and fail if
 * the target reads an identity from the session.
 */

const root = resolve(__dirname, "../../");
const convexDir = join(root, "src", "convex");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "_generated" || entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith(".ts") && !full.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

const files = walk(convexDir);

/** Body of an exported Convex function, or null. */
function functionBody(mod: string, fn: string): string | null {
  const src = readFileSync(join(convexDir, `${mod}.ts`), "utf8");
  const m = new RegExp(`export const ${fn} = (\\w+)\\(\\{`).exec(src);
  if (!m) return null;
  const from = m.index + m[0].length;
  const end = src.indexOf("\n});", from);
  return src.slice(from, end === -1 ? from + 3000 : end);
}

/** Ways a function demands a signed-in human. */
const SESSION_GATES = ["getAuthUserId", "requireAuth", "requireUser", "sessionUserId"];

type Dispatch = { file: string; target: string; internal: boolean };

function scheduledDispatches(): Dispatch[] {
  const out: Dispatch[] = [];
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    // ctx.scheduler.runAfter(delay, fn, args) / runLater(...)
    const re = /scheduler\.run(?:After|Later)\([^,]+,\s*((?:api|internal)\.[A-Za-z0-9_]+\.[A-Za-z0-9_]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      out.push({
        file: file.replace(root + "/", ""),
        target: m[1],
        internal: m[1].startsWith("internal."),
      });
    }
  }
  return out;
}

describe("scheduled calls", () => {
  const dispatches = scheduledDispatches();

  it("finds scheduled dispatches, or the scan is vacuous", () => {
    expect(dispatches.length).toBeGreaterThan(3);
  });

  it("nothing scheduled reads an identity from a session", () => {
    const offenders: string[] = [];
    for (const d of dispatches) {
      if (d.internal) continue; // internal functions are server-only by definition
      const [, mod, fn] = d.target.split(".");
      const body = functionBody(mod, fn);
      if (!body) continue;
      const gate = SESSION_GATES.find((g) => body.includes(g));
      if (gate) offenders.push(`${d.file} -> ${d.target} (gated by ${gate})`);
    }

    expect(
      offenders,
      `These scheduled jobs call a function that requires a signed-in user:\n  ${offenders.join("\n  ")}\n\n` +
        `A scheduled call runs with NO session, so the gate throws on every ` +
        `run — silently, on a timer. Either make the target internal and have ` +
        `the scheduler pass the owner's id as an argument, or (for a tool that ` +
        `lives in the password-only admin panel) gate it with requireAdminPassword.`,
    ).toEqual([]);
  });

});
