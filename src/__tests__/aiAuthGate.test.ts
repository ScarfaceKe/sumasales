import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * AI SPEND AUTH GATE.
 *
 * The hole: a Convex deployment URL is public (`https://…convex.cloud` is
 * hardcoded in main.tsx), and public actions are callable by anyone who has
 * it. Nine of them could reach Gemini. Worse, the budget policy treats a call
 * with no userId as a SYSTEM call — and a system call SKIPS the per-user
 * ceiling (aiBudgetPolicy.decideBudget only checks userSpentUsdToday when it
 * is not null). So an anonymous script could spend the owner's quota until the
 * global cap, and on the free tier the thing that actually dies first is the
 * per-model daily request count — which every paying member shares.
 *
 * Two layers are enforced, and this test keeps both:
 *   1. callGemini itself fails closed when there is no authenticated user.
 *   2. Any PUBLIC function that talks to a model DIRECTLY (bypassing
 *      callGemini) must resolve an identity of its own.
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

const AI_MARKERS = [
  ".generateContent({",
  "chainedModel(",
  "getGenerativeModel(",
  "runAction(api.ai.",
  "runAction(internal.ai.",
];
const AUTH_MARKERS = [
  "getAuthUserId",
  "requireAdminPassword",
  "getUserIdentity",
  "sessionUserId",
  "requireUser",
];

type Fn = { file: string; name: string; kind: string; body: string };

function publicFunctions(): Fn[] {
  const out: Fn[] = [];
  for (const file of walk(convexDir)) {
    const src = readFileSync(file, "utf8");
    const re = /export const (\w+) = (query|mutation|action)\(\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
      const end = src.indexOf("\n});", m.index);
      out.push({
        file: file.replace(root + "/", ""),
        name: m[1],
        kind: m[2],
        body: src.slice(m.index, end === -1 ? m.index + 4000 : end),
      });
    }
  }
  return out;
}

const fns = publicFunctions();

describe("AI spend auth gate", () => {
  it("finds public functions, or the scan is silently broken", () => {
    expect(fns.length).toBeGreaterThan(100);
  });

  it("no public function reaches a model without an identity check", () => {
    const offenders = fns
      .filter((f) => AI_MARKERS.some((m) => f.body.includes(m)))
      .filter((f) => !AUTH_MARKERS.some((m) => f.body.includes(m)))
      .map((f) => `${f.file}:${f.name} (${f.kind})`);

    expect(
      offenders,
      `These public functions can spend the owner's Gemini quota with no authentication:\n  ${offenders.join("\n  ")}\n\n` +
        `A Convex deployment URL is public. "The app would never call it ` +
        `directly" is not a defence — authentication is. Add an identity check, ` +
        `or make the function internal.`,
    ).toEqual([]);
  });

  it("callGemini fails closed when nobody is signed in", () => {
    const ai = readFileSync(join(convexDir, "ai.ts"), "utf8");
    const start = ai.indexOf("async function callGemini(");
    expect(start).toBeGreaterThan(-1);
    const gate = ai.slice(start, start + 4000);
    expect(gate).toContain("if (!userId)");
    expect(gate).toMatch(/if \(!userId\) \{[\s\S]{0,200}throw new Error\(/);
  });

  it("the budget policy still documents why anonymous is not 'free'", () => {
    // Guards against someone 'simplifying' the null-userId branch later.
    const policy = readFileSync(join(convexDir, "aiBudgetPolicy.ts"), "utf8");
    expect(policy).toContain("skip for system calls with no user context");
  });
});
