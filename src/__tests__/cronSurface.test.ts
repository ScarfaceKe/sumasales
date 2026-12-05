import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * SCHEDULED WORK MUST NOT BE CALLABLE FROM THE INTERNET.
 *
 * A Convex deployment URL is public, so a scheduled job declared as a public
 * `action`/`mutation` is a button anyone can press. Sixteen of them were,
 * including `likeLeads.cronDmLikers` — which runs every five minutes and
 * mass-DMs people who liked a post. A stranger triggering that is unsolicited
 * messaging from a customer's business page, which is the behaviour Meta
 * restricts accounts for.
 *
 * Convex schedules a function by reference, and that reference works for
 * internal functions too, so there is no reason for a cron to be public. This
 * test reads crons.ts and fails if any scheduled target is not internal.
 */

const root = resolve(__dirname, "../../");
const crons = readFileSync(join(root, "src/convex/crons.ts"), "utf8");

/** Every `crons.cron(name, schedule, target)` target. */
function scheduledTargets(): { name: string; expr: string }[] {
  const out: { name: string; expr: string; target: string }[] = [];
  // Comments may sit between the schedule and the target — and there can be
  // MORE THAN ONE (an entry that takes no args is often explained in a second
  // line). Skipping only a single comment line made the target below swallow
  // the comment text, which then failed the internal-prefix check for a cron
  // that was in fact correctly internal. Skipping any number.
  const re =
    /crons\.cron\(\s*"([^"]+)",\s*"([^"]+)",\s*(?:\/\/[^\n]*\n\s*)*([^,]+),/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(crons))) {
    out.push({ name: m[1], expr: m[2], target: m[3].trim() });
  }
  return out;
}

describe("scheduled work is server-only", () => {
  const targets = scheduledTargets();

  it("finds the crons, or the scan is vacuous", () => {
    expect(targets.length).toBeGreaterThan(30);
  });

  it("every scheduled function is reached through `internal.`", () => {
    const publicOnes = targets
      .filter((t) => !/^internal\./.test(t.target))
      .map((t) => `${t.name} -> ${t.target}`);

    expect(
      publicOnes,
      `These scheduled functions are PUBLIC — anyone with the deployment URL can fire them:\n  ${publicOnes.join("\n  ")}\n\n` +
        `A cron has no user, so it must not be a browser-callable function. ` +
        `Declare it internalAction/internalMutation/internalQuery and schedule ` +
        `it through internal.<module>.<fn>.`,
    ).toEqual([]);
  });

  it("the mass-DM sweep in particular is not browser-callable", () => {
    // The one with real-world consequences: unsolicited DMs from a business
    // page are how Meta restricts an account.
    expect(crons).toContain("internal.likeLeads.cronDmLikers");
    expect(crons).not.toContain("api.likeLeads.cronDmLikers");
  });

  it("no module schedules work through the public `api.` namespace", () => {
    // A cron that fires a public function is the same hole wearing a hat.
    const offenders = crons.match(/\bapi\.[A-Za-z0-9_]+\.[A-Za-z0-9_]+/g) ?? [];
    expect(
      offenders,
      `crons.ts still schedules public functions:\n  ${offenders.join("\n  ")}`,
    ).toEqual([]);
  });
});
