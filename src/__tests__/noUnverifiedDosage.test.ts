import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * NO UNVERIFIED DOSAGE MAY REACH A CUSTOMER — repo-wide.
 *
 * ── WHY THIS TEST IS A SWEEP AND NOT A FEW ASSERTIONS ────────────────────
 * The leak was fixed once, in `catalogContext.renderCatalog`, and the suite
 * went green. Four more paths were still live: the Instagram comment context,
 * two TikTok paths (one a CANNED auto-reply with no model in the loop to
 * decline), the public storefront DM, the store-chat knowledge block, and a
 * video script brief. Green tests, five live leaks.
 *
 * A per-file assertion only protects the file it names. The next person adds a
 * sixth path and the guard says nothing. So this test scans EVERY Convex
 * source file for the shape of the bug instead:
 *
 *     `${something.dosage}`   ← a dosing field read off a row into a string
 *
 * and requires that the receiver be the verified table. It is a ratchet: it
 * does not know which files are dangerous, only that unverified product-row
 * dosing must not be interpolated anywhere.
 *
 * The excluded fields are the ones an AI-written column can turn into a health
 * instruction. `price` and `benefits` are deliberately NOT here: they are
 * marketing copy, and blocking them would make the test cry wolf.
 */

const root = resolve(__dirname, "../../");
const convexDir = join(root, "src/convex");

function convexFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.name.startsWith("_generated")) return [];
    const full = join(dir, e.name);
    if (e.isDirectory()) return convexFiles(full);
    return e.name.endsWith(".ts") ? [full] : [];
  });
}

/** Fields that must never be quoted from an unverified row. */
const DOSING_FIELDS = [
  "dosage",
  "childDosage",
  "whenToUse",
  "howToTake",
  "isChildSafe",
  "childAgeRange",
  "contraindications",
];

// `${x.dosage}` and friends, capturing the receiver.
//
// The field alternation has to be injected, so the pattern is BUILT rather
// than written as a literal. An earlier version of this line read
// /...\.(" + DOSING_FIELDS.join("|") + r").../ — the stray `r"` was swallowed
// into a character class, the pattern silently stopped matching, and the whole
// sweep passed while a real leak sat in the tree. Hence: assert the pattern
// actually fires in the test below, not just that the file list is non-empty.
const INTERPOLATION = new RegExp(
  `\\$\\{([^}]*?)\\.(${DOSING_FIELDS.join("|")})\\b[^}]*\\}`,
  "g",
);

/** Receivers that are legitimately the verified table. */
const VERIFIED_RECEIVER = /^(verified|v|kb|verifiedRule|verifiedStudio)\b/;

describe("no unverified dosage reaches a customer", () => {
  const files = convexFiles(convexDir);

  it("finds the source files, or the sweep is vacuous", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("the detector actually matches an unverified dose (or it guards nothing)", () => {
    // This is the self-check that would have caught the broken regex. A sweep
    // that cannot detect the thing it sweeps for is worse than no sweep,
    // because it reports safety.
    const canary = "return products.map((p) => `Take ${p.dosage} now`);";
    const m = [...canary.matchAll(INTERPOLATION)];
    expect(m.length, "the interpolation pattern matches nothing").toBe(1);
    expect(m[0][1].trim()).toBe("p");
    // The pattern is deliberately broad — it matches ANY receiver, and the
    // VERIFIED_RECEIVER gate is what exempts the safe reads. So a verified
    // read still matches, but must be excused.
    const safe = [...`return \`Take ${"${verified.dosage}"} now\`;`.matchAll(INTERPOLATION)];
    expect(safe.length).toBe(1);
    expect(VERIFIED_RECEIVER.test(safe[0][1].trim())).toBe(true);
  });

  it("scans a file that was not there when this test was written", () => {
    // Reading the directory at module load meant a newly added file was
    // invisible to the sweep. Re-reading inside the test closes that hole.
    const fresh = convexFiles(convexDir);
    const canary = join(convexDir, "zzSweepCanary.ts");
    writeFileSync(
      canary,
      'import { internalQuery } from "./_generated/server";\n' +
        "export const _c = internalQuery({\n  args: {},\n  handler: async (ctx) => {\n" +
        '    const ps = await ctx.db.query("products").collect();\n' +
        "    return ps.map((p) => `Take ${p.dosage}`);\n  },\n});\n",
      "utf8",
    );
    try {
      const rescanned = convexFiles(convexDir);
      expect(rescanned.some((f) => f.includes("zzSweepCanary"))).toBe(true);
      const leaks: string[] = [];
      for (const f of rescanned) {
        if (f.endsWith("verifiedKnowledge.ts")) continue;
        for (const [i, line] of readFileSync(f, "utf8").split("\n").entries()) {
          for (const m of line.matchAll(INTERPOLATION)) {
            if (!VERIFIED_RECEIVER.test(m[1].trim())) leaks.push(`${f}:${i + 1}`);
          }
        }
      }
      expect(
        leaks.some((l) => l.includes("zzSweepCanary")),
        "a newly added file with an unverified dose was NOT flagged",
      ).toBe(true);
    } finally {
      rmSync(canary, { force: true });
    }
    expect(fresh.length).toBeGreaterThan(50);
  });

  it("no file interpolates a dosing or child-safety field off a product row", () => {
    const leaks: string[] = [];
    for (const f of files) {
      if (f.endsWith("verifiedKnowledge.ts")) continue;
      const src = readFileSync(f, "utf8");
      src.split("\n").forEach((line, i) => {
        for (const m of line.matchAll(INTERPOLATION)) {
          const receiver = m[1].trim();
          if (VERIFIED_RECEIVER.test(receiver)) continue;
          leaks.push(`${f.replace(root + "/", "")}:${i + 1}  ${line.trim().slice(0, 110)}`);
        }
      });
    }

    expect(
      leaks,
      `These interpolate a DOSING or CHILD-SAFETY field straight off a product row.\n` +
        `  ${leaks.join("\n  ")}\n\n` +
        `AI Sync writes those columns by asking Gemini to recall a label it cannot\n` +
        `read, so the value is a guess. Resolve it through verifiedKnowledge.ts\n` +
        `(getVerifiedKnowledge) instead, or omit the line when unverified.\n` +
        `Price and benefits are fine — they are marketing copy, not dosing.`,
    ).toEqual([]);
  });

  it("every customer-facing path that mentions a product imports the verified lookup", () => {
    // A path that builds product context for customers must be able to ask
    // whether a fact is verified at all. Without the import it cannot gate.
    const customerFacing = [
      "catalogContext.ts",
      "igEngagement.ts",
      "tiktokEngagement.ts",
      "storeAI.ts",
      "socialStudio.ts",
    ];
    const missing = customerFacing.filter((f) => {
      const src = readFileSync(join(convexDir, f), "utf8");
      return !/from "\.\/verifiedKnowledge"/.test(src);
    });
    expect(
      missing,
      `These build customer-facing product text but cannot resolve verified facts:\n  ${missing.join("\n  ")}`,
    ).toEqual([]);
  });

  it("the AI prompts no longer invite the model to fill the gap", () => {
    const catalogSync = readFileSync(join(convexDir, "catalogSync.ts"), "utf8");
      expect(catalogSync).not.toMatch(/best-effort generic/i);
  });
});
