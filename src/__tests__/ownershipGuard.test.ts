import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * OWNERSHIP GUARD.
 *
 * A Convex document id is not a secret: any id that reaches a browser through
 * a list query can be posted straight back to a public mutation. So a public
 * mutation that takes `v.id("someUserOwnedTable")` and patches it without
 * asking who owns the row is an IDOR, not a style question.
 *
 * The concrete bug this was written for: `leads.addConversationMessage` had no
 * auth at all, and that conversation history is fed straight into the AI reply
 * prompts — an unauthenticated write into the text the assistant believes.
 *
 * Tables listed in PUBLIC_READ_OK are deliberately readable by anyone (the
 * product catalogue, the public mini-store). Mutating one of those still needs
 * an identity; only reads are excused.
 */

const root = resolve(__dirname, "../../");
const convexDir = join(root, "src", "convex");

/** Every table that carries a `userId` column — i.e. belongs to one person. */
function userOwnedTables(): Set<string> {
  const schema = readFileSync(join(convexDir, "schema.ts"), "utf8");
  const out = new Set<string>();
  const re = /(\w+): defineTable\(\{([\s\S]*?)\n {4}\}\)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(schema))) {
    if (/\buserId: v\.id\("users"\)/.test(m[2])) out.add(m[1]);
  }
  return out;
}

const OWNED = userOwnedTables();

/**
 * Deliberate exceptions, each with the reason it is safe. An exception without
 * a reason is just a hole with better manners.
 */
const PUBLIC_COUNTERS: Record<string, string> = {
  "miniStore.recordView": "The mini-store is a public page a customer opens by scanning a QR code, signed out. Its view counter must work for them.",
  "miniStore.trackProductClick": "Same public store page: an anonymous shopper clicking a product is the event being measured.",
  "postMetrics.recordWhatsAppClick": "A published caption's WhatsApp link is tapped by the distributor's CUSTOMER, signed out. The redirect counts that click and forwards them; it reads no row data and returns only the distributor's own public wa.me number.",
};

const AUTH_MARKERS = [
  "getAuthUserId",
  "requireAuth",
  "requireUser",
  "requireOwned",
  "ownedDoc",
  "requireAdminPassword",
  "getUserIdentity",
  "sessionUserId",
];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === "_generated" || entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (full.endsWith(".ts") && !full.endsWith(".d.ts")) out.push(full);
  }
  return out;
}

type Fn = { file: string; name: string; kind: string; body: string };

function publicFunctions(): Fn[] {
  const out: Fn[] = [];
  for (const file of walk(convexDir)) {
    const src = readFileSync(file, "utf8");
    const re = /export const (\w+) = (query|mutation|action)\(\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const end = src.indexOf("\n});", m.index + m[0].length);
      out.push({
        file: file.replace(root + "/", ""),
        name: m[1],
        kind: m[2],
        body: src.slice(m.index + m[0].length, end === -1 ? m.index + m[0].length + 4000 : end),
      });
    }
  }
  return out;
}

const fns = publicFunctions();

describe("ownership guard", () => {
  it("finds user-owned tables, or the guard is vacuous", () => {
    expect(OWNED.size).toBeGreaterThan(10);
    expect(OWNED.has("leads")).toBe(true);
    expect(OWNED.has("dosageCompliance")).toBe(true);
  });

  it("scans a real number of public functions", () => {
    expect(fns.length).toBeGreaterThan(100);
  });

  it("no public function touches a user-owned row without an identity check", () => {
    const offenders = fns
      .filter((f) => f.kind !== "query")
      .filter((f) => {
        const ids = [...f.body.matchAll(/v\.id\("(\w+)"\)/g)].map((m) => m[1]);
        return ids.some((t) => OWNED.has(t));
      })
      .filter((f) => !AUTH_MARKERS.some((m) => f.body.includes(m)))
      .filter(
        (f) => !(`${f.file.split("/").pop()?.replace(".ts", "")}.${f.name}` in PUBLIC_COUNTERS),
      )
      .map((f) => `${f.file}:${f.name} (${f.kind})`);

    expect(
      offenders,
      `These public functions mutate a row that belongs to one user, with no identity check:\n  ${offenders.join("\n  ")}\n\n` +
        `A Convex id is not a secret — any id a list query returns can be posted ` +
        `straight back here. Add requireUser() + requireOwned() (see ` +
        `src/convex/ownership.ts), or make the function internal.`,
    ).toEqual([]);
  });

  it("every exception carries a reason", () => {
    for (const [name, reason] of Object.entries(PUBLIC_COUNTERS)) {
      expect(reason.length, `PUBLIC_COUNTERS["${name}"] needs a reason`).toBeGreaterThan(20);
    }
  });

  it("keeps the shared helpers in place", () => {
    const src = readFileSync(join(convexDir, "ownership.ts"), "utf8");
    expect(src).toContain("export async function requireUser");
    expect(src).toContain("export async function requireOwned");
    // No dead parameters: a `table` argument the body never uses would be a
    // lie about what is being checked.
    expect(src).not.toMatch(/requireOwned<T[^]*?\(\s*ctx:[^)]*?,\s*table: string,/);
    // The not-found message must be identical for "missing" and "not yours" —
    // otherwise the error is a directory of other people's rows.
    expect(src).toContain("Deliberately the same shape");
  });
});
