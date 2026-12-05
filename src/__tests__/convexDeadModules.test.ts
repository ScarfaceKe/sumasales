import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, basename, extname } from "node:path";

/**
 * DEAD CONVEX MODULE GUARD.
 *
 * The bug this exists to catch: `catalogContext.ts` shipped a complete,
 * carefully-tested fingerprinted cache — 26 passing tests, a schema table, a
 * comment explaining exactly why it existed — and NOTHING EVER CALLED IT. Every
 * comment reply rebuilt the catalogue from scratch, so the cost saving it was
 * written for never happened, and nothing failed. Code that is unused cannot
 * fail loudly; it just quietly costs money.
 *
 * The trap in catching that: the module WAS referenced, by its own test file.
 * A check that counts test references as reachability would have passed
 * straight through the original bug. So the rule is deliberately stricter —
 *
 *   A Convex module is DEAD unless PRODUCTION code reaches it.
 *
 * Test files never count. A module that only its own tests know about is
 * exactly the shape of the failure we are hunting.
 *
 * REACHABILITY IS BY IMPORT, NOT BY WORD. The first version of this guard
 * matched the module's bare name anywhere in a file, which let seven more dead
 * modules through — `gemini.ts` looked alive because the word "gemini" appears
 * in a comment in ai.ts, and it was a public, unauthenticated endpoint that
 * could spend the owner's AI quota. The three ways production code actually
 * reaches a Convex module are:
 *
 *   1. `import … from "./module"`
 *   2. `api.module.fn` / `internal.module.fn`
 *   3. a CLI entry point named in package.json / convex.json
 *
 * Everything else — comments, prose, a table that happens to share the name —
 * is not a caller.
 */

const root = resolve(__dirname, "../../");
const convexDir = join(root, "src", "convex");
const srcDir = join(root, "src");

/** Convex loads these by filename convention; they are never imported. */
const ALWAYS_IGNORED = new Set(["schema", "auth.config"]);

/**
 * Modules that are entry points by construction rather than by import.
 * Each one is a real caller that no import statement can express, which is
 * exactly what a baseline is for.
 */
const BASELINE: Record<string, string> = {
  "authDiag": "CLI diagnostic. Run on demand: bun convex run authDiag:sendTestEmail. Intentionally has no in-app caller.",
  "crons": "Convex's scheduler entry point. It holds no functions other modules call — it CALLS them, by name, in crons.cron(...).",
  "http": "HTTP router entry point. Registers its routes by side effect at module load (http.route), so nothing imports it.",
};

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "_generated" || entry === "node_modules" || entry === "dist") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if ([".ts", ".tsx"].includes(extname(entry))) out.push(full);
  }
  return out;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every module basename that any other PRODUCTION file genuinely reaches. */
function productionReferences(ownPath: string): string[] {
  const own = basename(ownPath, ".ts");
  // Config and scripts are production too: `bun convex run foo:bar` in a
  // package.json script is a real caller that no import statement would show.
  const configPaths = [join(root, "convex.json"), join(root, "package.json")].filter((p) => {
    try {
      statSync(p);
      return true;
    } catch {
      return false;
    }
  });

  const sources = [...walk(srcDir), ...configPaths].filter(
    // Test files are NOT production callers. Including them is precisely the
    // mistake that let the original dead-cache bug through: catalogContext.ts
    // had a test file that named it, and nothing in the app called it.
    (p) =>
      p !== ownPath &&
      !p.includes("__tests__") &&
      !p.endsWith(".test.ts") &&
      !p.endsWith(".test.tsx") &&
      !p.includes(`${join("convex", "_generated")}`),
  );

  // The three real ways to reach a module — and nothing else.
  const patterns = [
    new RegExp(`from\\s+"[^"]*/${escapeRe(own)}"`), // static import
    new RegExp(`\\b(?:api|internal)\\.${escapeRe(own)}\\b`), // api.x / internal.x
    new RegExp(`convex\\s+(?:run|dev)\\s+${escapeRe(own)}[:/]`), // CLI entry point
  ];
  return sources.filter((p) => {
    const src = readFileSync(p, "utf8");
    return patterns.some((re) => re.test(src));
  });
}

/** A test file counts as a caller only for the softer, informational signal. */
function testReferences(ownPath: string): string[] {
  const own = basename(ownPath, ".ts");
  const patterns = [
    new RegExp(`from\\s+"[^"]*/${escapeRe(own)}"`),
    new RegExp(`\\b(?:api|internal)\\.${escapeRe(own)}\\b`),
  ];
  return walk(srcDir)
    .filter((p) => p !== ownPath && (p.includes("__tests__") || p.endsWith(".test.ts")))
    .filter((p) => {
      const src = readFileSync(p, "utf8");
      return patterns.some((re) => re.test(src));
    });
}

const modules = walk(convexDir).filter((p) => {
  const name = basename(p, ".ts");
  return !name.endsWith(".d.ts") && !ALWAYS_IGNORED.has(name);
});

const dead = modules.filter((p) => productionReferences(p).length === 0);

describe("dead Convex module guard", () => {
  it("finds modules to check, or the scan is silently broken", () => {
    // A guard that matches nothing passes forever. This pins that the scan is
    // actually looking at the codebase.
    expect(modules.length).toBeGreaterThan(50);
  });

  it("no Convex module is unreachable from production code", () => {
    const unexpected = dead.filter((p) => !(basename(p, ".ts") in BASELINE));
    const tolerated = dead
      .filter((p) => basename(p, ".ts") in BASELINE)
      .map(
        (p) =>
          `  ${basename(p, ".ts")} \u2014 ${BASELINE[basename(p, ".ts")]}${testReferences(p).length ? " (has tests, but nothing in the app calls it)" : ""}`,
      );

    expect(
      unexpected.map((p) => basename(p, ".ts")),
      `Newly dead Convex module(s):\n${unexpected.map((p) => `  ${basename(p, ".ts")}`).join("\n")}\n\n` +
        `A Convex module nothing in production reaches is either wired up ` +
        `wrongly or is dead weight — and dead weight in Convex is still a ` +
        `PUBLIC ENDPOINT, because a public mutation or action in an unused ` +
        `module is callable by anyone with the deployment URL. Wire it up, ` +
        `delete it, or (for a deliberate entry point) add it to BASELINE ` +
        `with a reason.\n\nCurrently tolerated:\n${tolerated.join("\n")}`,
    ).toEqual([]);
  });

  it("every baseline entry carries a reason", () => {
    // A blank reason turns the allowlist into a mute button.
    for (const [name, reason] of Object.entries(BASELINE)) {
      expect((reason ?? "").trim().length, `BASELINE["${name}"] needs a reason`).toBeGreaterThan(20);
    }
  });

  it("no baseline entry is dead any more", () => {
    // Keeps the list minimal. Wire a module up and this fails asking you to
    // delete its exemption, so the allowlist can only ever shrink.
    const stillDead = dead.map((p) => basename(p, ".ts")).filter((n) => n in BASELINE);
    const stale = Object.keys(BASELINE).filter((n) => !stillDead.includes(n));
    expect(
      stale,
      stale.length
        ? `${stale.join(", ")} now have production callers \u2014 remove them from BASELINE.\n` +
          "An exemption that no longer describes reality is how an allowlist rots."
        : "",
    ).toEqual([]);
  });

  it("a module referenced only in prose is still dead", () => {
    // The exact false negative that hid seven modules: the word "gemini"
    // appears all over ai.ts, in comments, and that is not a caller.
    const gemini = join(convexDir, "gemini.ts");
    expect(() => statSync(gemini)).toThrow();
    const ai = readFileSync(join(convexDir, "ai.ts"), "utf8");
    expect(ai).toMatch(/gemini/i); // the word really is there…
    // …and it is not an import or an api reference.
    expect(ai).not.toMatch(/from\s+"[^"]*\/gemini"/);
  });
});
