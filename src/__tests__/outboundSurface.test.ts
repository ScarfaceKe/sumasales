import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * OUTBOUND SURFACE — nothing speaks as the business without an identity.
 *
 * Every function here does one of three things: sends something to a customer,
 * publishes something on the owner's accounts, or spends the owner's money.
 *
 * A Convex deployment URL is public, so a public function in this class is a
 * button a stranger can press. The ones that were:
 *
 *   likeLeads.cronDmLikers            every 5 min, mass-DMs people who liked
 *                                     a post — unsolicited messaging from a
 *                                     business page is how Meta restricts an
 *                                     account
 *   facebookActions.publishDuePosts  publishes to the customer's pages
 *   facebookActions.sendPrivateReply sends a Facebook PM as the page
 *   messengerBot.sendMessengerMessage sends a Messenger message as the page
 *   tiktokActions.publishToTiktok    publishes to the customer's TikTok
 *   stockSync.syncBFSumaStock        the daily catalogue scraper
 *   …and 12 more scheduled jobs.
 *
 * All of them are now `internal*`. This test keeps them that way: a public
 * function that sends, publishes or spends must resolve an identity, and a
 * scheduled one must be internal.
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

const GATED = [
  "getAuthUserId",
  "requireUser",
  "requireOwned",
  "requireAuth",
  "requireAdminPassword",
  "getUserIdentity",
  "sessionUserId",
];

/** Names that mean "this does something outward-facing or spends money". */
const OUTBOUND = /(send|publish|dm|reply|cron|approve|activate|generate|createAd|complete)/i;

/**
 * Exceptions, each with why it is safe. An entry without a reason is a hole
 * with better manners.
 */
const ALLOWED: Record<string, string> = {
  "adminAuth.verifyAdminLogin":
    "The admin gate ITSELF. It must be callable without a session — that is how a session is established. It is throttled (adminThrottleGate) and reveals nothing beyond pass/fail.",
  "trialAbuse.getAdminAlerts":
    "Admin feed reader. Password-gated inside the handler via a shared helper, so the gate is one level down rather than in the function body.",
};

function publicFunctions(): { file: string; name: string; kind: string; body: string }[] {
  const out: { file: string; name: string; kind: string; body: string }[] = [];
  for (const file of walk(convexDir)) {
    const src = readFileSync(file, "utf8");
    const re = /export const (\w+) = (query|mutation|action)\(\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const from = m.index + m[0].length;
      const end = src.indexOf("\n});", from);
      out.push({
        file: file.replace(root + "/", ""),
        name: m[1],
        kind: m[2],
        body: src.slice(from, end === -1 ? from + 3000 : end),
      });
    }
  }
  return out;
}

const fns = publicFunctions();

describe("outbound surface", () => {
  it("scans a real number of public functions", () => {
    expect(fns.length).toBeGreaterThan(100);
  });

  it("no public function sends, publishes or spends without an identity check", () => {
    const offenders = fns
      .filter((f) => OUTBOUND.test(f.name))
      .filter((f) => !GATED.some((g) => f.body.includes(g)))
      .filter((f) => !(`${f.file.split("/").pop()?.replace(".ts", "")}.${f.name}` in ALLOWED))
      .map((f) => `${f.file}:${f.name} (${f.kind})`);

    expect(
      offenders,
      `These public functions act on the owner's behalf with no identity check:\n  ${offenders.join("\n  ")}\n\n` +
        `Anyone holding the deployment URL can call them. Make the function ` +
        `internal* (if only the server calls it) or resolve an identity first.`,
    ).toEqual([]);
  });

  it("the dangerous senders and sweeps are internal, by name", () => {
    // Pinned individually: these are the ones with real-world consequences,
    // and a rename should not be able to quietly reopen them.
    const mustBeInternal: [string, string][] = [
      ["likeLeads", "cronDmLikers"],
      ["likeLeads", "cronPollLikes"],
      ["likeLeads", "cronEscalateFlagged"],
      ["facebookActions", "publishDuePosts"],
      ["facebookActions", "processPendingReplies"],
      ["facebookActions", "sendPrivateReply"],
      ["messengerBot", "sendMessengerMessage"],
      ["messengerBot", "cronQualifyLeads"],
      ["tiktokActions", "publishToTiktok"],
      ["stockSync", "syncBFSumaStock"],
      ["stockSync", "updateStockFromBFSuma"],
      ["postPlanner", "cronScheduleWeeklyPosts"],
      // The MegaPay webhook consumer — the ONLY automated payment grant path.
      // (handlePaymentCallback was removed with the manual flow.)
      ["subscriptions", "handleMegapayWebhook"],
    ];

    const wrong = mustBeInternal.filter(([mod, fn]) => {
      const src = readFileSync(join(convexDir, `${mod}.ts`), "utf8");
      const m = new RegExp(`export const ${fn} = (\\w+)\\(`, "m").exec(src);
      return m ? !m[1].startsWith("internal") : true;
    });

    expect(
      wrong.map(([mod, fn]) => `${mod}.${fn}`),
      `These must be internal* — they speak as the business or spend money:\n  ${wrong
        .map(([m, f]) => `  ${m}.${f}`)
        .join("\n")}`,
    ).toEqual([]);
  });

  it("every exception carries a reason", () => {
    for (const [name, reason] of Object.entries(ALLOWED)) {
      expect(reason.length, `ALLOWED["${name}"] needs a reason`).toBeGreaterThan(20);
    }
  });
});
