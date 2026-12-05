import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * SERVER-INITIATED CALLS MUST NOT DEPEND ON A BROWSER SESSION.
 *
 * This file exists because of a regression this review caught in its own
 * changes. Gating AI spend on an authenticated user is correct for a browser
 * call and catastrophic for a cron: 12 server-side call sites (messenger bot,
 * follow-ups, seasonal content, testimonials, competitor reports) hop through
 * the public `ai.generateContent`, and a scheduled caller has no session. They
 * would all have thrown "Sign in to use the AI assistant." — silently, from a
 * cron, at 2am.
 *
 * The same trap caught `tiktokActions.publishToTiktok` (called by the 15-min
 * publish cron) and `stockSync.updateStockFromBFSuma` (called by the 06:00
 * stock sync). Both looked like user actions and were not.
 *
 * THE RULE: if a function is reachable from a cron, a scheduler, or another
 * Convex function, it must be `internal*` and take the owner's identity as an
 * argument. It must never read an identity from the session.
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

/** `internal.foo.bar` — a call only server code can make. */
const INTERNAL_CALL = /\binternal\.(\w+)\.(\w+)\b/g;

/** Collects every (module, function) pair invoked through `internal.*`. */
function internalCalls(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(INTERNAL_CALL)) {
      const [, mod, fn] = m;
      if (!out.has(mod)) out.set(mod, new Set());
      out.get(mod)!.add(fn);
    }
  }
  return out;
}

/** Declares every exported function and whether it is internal. */
function declarations(): Map<string, { kind: string; internal: boolean; body: string }> {
  const out = new Map<string, { kind: string; internal: boolean; body: string }>();
  for (const file of files) {
    const src = readFileSync(file, "utf8");
    const re =
      /export const (\w+) = (internalQuery|internalMutation|internalAction|query|mutation|action)\(\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const end = src.indexOf("\n});", m.index);
      out.set(m[1], {
        kind: m[2],
        internal: m[2].startsWith("internal"),
        body: src.slice(m.index, end === -1 ? m.index + 4000 : end),
      });
    }
  }
  return out;
}

const decls = declarations();
const called = internalCalls();

describe("server-initiated calls", () => {
  it("finds declarations and internal call sites, or the scan is vacuous", () => {
    expect(decls.size).toBeGreaterThan(200);
    expect(called.size).toBeGreaterThan(20);
  });

  it("a function the server calls directly is never browser-callable", () => {
    const publicCalled = [...called.entries()]
      .map(([mod, fns]) => [mod, [...fns]] as const)
      .flatMap(([mod, fns]) =>
        fns
          .filter((fn) => {
            const d = decls.get(fn);
            // Same name in another module is fine; we only judge the ones this
            // module actually owns.
            return d && !d.internal && d.kind !== "internalQuery";
          })
          .map((fn) => `${mod}.${fn} (${decls.get(fn)!.kind})`),
      );

    expect(
      publicCalled,
      `These are called by server code (cron / scheduler / another function) but are PUBLIC:\n  ${publicCalled.join("\n  ")}\n\n` +
        `A public function in Convex is callable by anyone holding the ` +
        `deployment URL. When the caller is a cron there is no session, so an ` +
        `auth check inside it fails on every legitimate run. Make it ` +
        `internal* and pass the owner's id as an argument.`,
    ).toEqual([]);
  });

  it("the AI entry point the server uses is internal and takes an owner", () => {
    const ai = readFileSync(join(convexDir, "ai.ts"), "utf8");
    expect(ai).toContain("export const _generateContentForOwner = internalAction({");
    // Attribution matters as much as reachability: without a userId the spend
    // lands on the owner's global budget instead of the distributor's.
    const body = ai.slice(ai.indexOf("_generateContentForOwner = internalAction("));
    expect(body.slice(0, 600)).toContain("userId: v.optional(v.id(\"users\"))");
  });

  it("no module calls the session-gated public AI action from server code", () => {
    // The exact regression: `ctx.runAction(api.ai.generateContent, …)` from a
    // cron has no session and would throw.
    const offenders = files
      .filter((f) => /\bapi\.ai\.generateContent\b/.test(readFileSync(f, "utf8")))
      .map((f) => f.replace(root + "/", ""));

    expect(
      offenders,
      `These call the public (session-gated) AI action from server code:\n  ${offenders.join("\n  ")}\n\n` +
        `Use internal.ai._generateContentForOwner and pass the owner's userId.`,
    ).toEqual([]);
  });

  it("the stock sync is a system job, not a user action", () => {
    const stock = readFileSync(join(convexDir, "stockSync.ts"), "utf8");
    expect(stock).toContain("export const updateStockFromBFSuma = internalMutation({");
    expect(stock).not.toMatch(/updateStockFromBFSuma[\s\S]{0,400}requireUser/);
  });
});
