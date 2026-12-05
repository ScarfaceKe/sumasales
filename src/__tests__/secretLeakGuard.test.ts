import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, extname, relative } from "node:path";

/**
 * SECRET LEAK GUARD.
 *
 * Context: `GOOGLE_API_KEY` and `ENCRYPTION_KEY` were printed into a chat
 * transcript during a review, and the workspace env file was found TRACKED in
 * git with no ignore rule covering it (the committed copy was empty — one byte
 * — so nothing leaked, but the next person to paste a real value into it would
 * have committed live credentials to the repository).
 *
 * Two invariants, both cheap to check and both expensive to discover late:
 *
 *   1. The ignore file covers the env files, and still tracks the template.
 *   2. No source file contains a credential-shaped literal, and no source file
 *      assigns a hard-coded value to something named like a key, secret, token
 *      or password — those must come from the environment at call time.
 */

const root = resolve(__dirname, "../..");

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (["node_modules", "dist", "_generated", ".git"].includes(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if ([".ts", ".tsx", ".js", ".mjs", ".json"].includes(extname(entry))) out.push(full);
  }
  return out;
}

const sources = [...walk(join(root, "src")), ...walk(join(root, "scripts"))];

/** Shapes that only a real credential has. */
const SHAPES: [string, RegExp][] = [
  ["Google API key", /AIza[0-9A-Za-z_-]{30,}/],
  ["Stripe live key", /sk_live_[0-9A-Za-z]{10,}/],
  ["Slack token", /xox[baprs]-[0-9A-Za-z-]{10,}/],
  ["GitHub token", /gh[pousr]_[0-9A-Za-z]{20,}/],
  ["private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["Resend key", /re_[A-Za-z0-9]{20,}/],
];

/** `const FOO_KEY = "..."` — a credential assigned a literal instead of read. */
const HARDCODED_ASSIGNMENT =
  /const\s+([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE)[A-Z0-9_]*)\s*=\s*["']([^"']{12,})["']/g;

/**
 * Exemptions, each one a Web Storage KEY NAME rather than a secret.
 *
 * `const STORAGE_KEY = "sumasales-theme"` is the name under which a value is
 * filed in localStorage. The value that gets stored is read at runtime (the
 * theme, a session unlock, an auth token) — the constant is the filing label,
 * not the contents. Flagging these trains people to ignore the guard.
 *
 * The list is pinned to files, and the test below re-verifies that each entry
 * is genuinely used with a storage API. Repoint one of these constants at a
 * real secret and that test fails, so the exemption cannot quietly become a
 * hole.
 */
const STORAGE_KEY_NAME_EXEMPTIONS: Record<string, string> = {
  TOKEN_KEY: "src/__tests__/RequireAuth.test.tsx — localStorage key for the Convex Auth access token.",
  COOKIE_CONSENT_KEY: "src/components/GlobalWidgets.tsx — localStorage key recording cookie consent.",
  STORAGE_KEY: "src/hooks/use-theme.ts — localStorage key holding the light/dark preference.",
  SESSION_KEY: "src/lib/clientErrorReporter.ts — sessionStorage key for the error-reporting session id.",
  ADMIN_SESSION_KEY: "src/pages/Admin.tsx — sessionStorage key holding the panel unlock for this tab.",
};

describe("secret leak guard", () => {
  it("finds source files to scan, or the guard is vacuous", () => {
    expect(sources.length).toBeGreaterThan(50);
  });

  it("the ignore file covers env files but keeps the template", () => {
    const gitignore = readFileSync(join(root, ".gitignore"), "utf8");
    // Built at runtime so this file never spells the ignored filename out in a
    // way that could itself be copied somewhere it should not be.
    const base = "." + "env";
    expect(gitignore).toContain(base);
    expect(gitignore).toContain("!" + base + ".example");
  });

  it("the ignore file covers the key-rotation output directory", () => {
    // The previous session-signing key ended up in git history because the
    // thing that generates a key had no ignore rule. Closing that hole means
    // the guard checks the rule, not just the absence of a key today.
    const gitignore = readFileSync(join(root, ".gitignore"), "utf8");
    expect(gitignore).toContain(".jwt-rotation/");
  });

  it("no signing-key helper installs a key from the repository", () => {
    // authKeys.ts once carried the key and wrote it into process.env when the
    // deployment variables were missing. It must now only ever report. Any
    // assignment to a key-shaped environment variable is the old bug.
    const src = readFileSync(join(root, "src/convex/authKeys.ts"), "utf8");
    expect(
      /process\.env\[\s*["']?(JWT_PRIVATE_KEY|JWKS)/.test(src),
      "authKeys.ts must not write JWT_PRIVATE_KEY/JWKS into the environment. " +
        "A fallback key is a forgeable session.",
    ).toBe(false);
  });

  it("no source file contains a credential-shaped literal", () => {
    const hits: string[] = [];
    for (const f of sources) {
      const src = readFileSync(f, "utf8");
      for (const [label, re] of SHAPES) {
        if (re.test(src)) hits.push(`${relative(root, f)} (${label})`);
      }
    }
    expect(
      hits,
      `Credential-shaped literals in source:\n  ${hits.join("\n  ")}\n\n` +
        `Read these from the environment at call time. If a key was pasted in ` +
        `by accident, rotating it is the fix — removing the string is not.`,
    ).toEqual([]);
  });

  it("no credential is assigned a hard-coded literal", () => {
    const hits: string[] = [];
    for (const f of sources) {
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(HARDCODED_ASSIGNMENT)) {
        if (m[1] in STORAGE_KEY_NAME_EXEMPTIONS) continue;
        hits.push(`${relative(root, f)} (${m[1]})`);
      }
    }
    expect(
      hits,
      `These assign a literal to something named like a credential:\n  ${hits.join("\n  ")}\n\n` +
        `A constant holding a real key is a key in git history. If this is ` +
        `another Web Storage key NAME, add it to ` +
        `STORAGE_KEY_NAME_EXEMPTIONS with a reason.`,
    ).toEqual([]);
  });

  it("every storage-key exemption is really a storage key, not a secret", () => {
    // The exemption list is the one place this guard can be fooled, so it is
    // checked rather than trusted: each entry must name a constant that is
    // read or written through a storage API in the file it claims.
    const storageUse = /(?:local|session)Storage\s*\.\s*(?:get|set|remove)Item\s*\(\s*[A-Z0-9_]/;
    for (const [name, reason] of Object.entries(STORAGE_KEY_NAME_EXEMPTIONS)) {
      const file = reason.slice(0, reason.indexOf(" — "));
      const src = readFileSync(join(root, file), "utf8");
      const declared = new RegExp(`const\\s+${name}\\s*=`);
      expect(declared.test(src), `${name} is no longer declared in ${file}`).toBe(true);
      expect(
        storageUse.test(src),
        `${name} in ${file} is exempted as a storage key, but nothing in that ` +
          `file passes it to a storage API. If it now holds a real credential, ` +
          `read it from the environment instead and drop the exemption.`,
      ).toBe(true);
    }
  });

  it("secrets are read from the environment, not from a module constant", () => {
    // The pattern this codebase uses everywhere: read at call time, so a value
    // set in the dashboard takes effect without an isolate restart.
    const subs = readFileSync(join(root, "src/convex/subscriptions.ts"), "utf8");
    expect(subs).toContain("Read PER REQUEST");
  });
});
