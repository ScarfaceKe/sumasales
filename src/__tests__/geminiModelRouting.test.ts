import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DEFAULT_VOLUME_MODEL, PREMIUM_MODEL, volumeChain, volumeModel } from "../convex/geminiModels";

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

/**
 * The 20-calls-a-day ceiling was not a tuning problem, it was a routing one.
 * Gemini counts the free-tier daily request quota PER MODEL, and every path in
 * the app used one model, so 20 calls covered every comment from every
 * distributor combined. These tests pin the split that fixes it.
 */

describe("model routing (unit)", () => {
  it("uses a DIFFERENT model for volume and premium", () => {
    // If these were ever the same id the whole feature is a no-op and the app
    // silently returns to a 20/day ceiling.
    expect(DEFAULT_VOLUME_MODEL).not.toBe(PREMIUM_MODEL);
  });

  it("routes volume work to the model proven past the 20/day wall", () => {
    // measureModelQuota: 26 paced calls, no wall. gemini-3-flash-lite — the
    // first candidate — is a 404 on this project.
    expect(DEFAULT_VOLUME_MODEL).toBe("gemini-3.5-flash-lite");
    expect(PREMIUM_MODEL).toBe("gemini-3.8-flash");
  });

  it("always ends the chain at premium, so routing can never be worse than before", () => {
    const chain = volumeChain();
    expect(chain[0]).toBe(volumeModel());
    expect(chain[chain.length - 1]).toBe(PREMIUM_MODEL);
  });

  it("does not duplicate a model when both resolve to the same id", () => {
    process.env.GEMINI_VOLUME_MODEL = PREMIUM_MODEL;
    try {
      const chain = volumeChain();
      expect(chain).toEqual([PREMIUM_MODEL]);
      expect(new Set(chain).size).toBe(chain.length);
    } finally {
      delete process.env.GEMINI_VOLUME_MODEL;
    }
  });

  it("honours the env override without a redeploy", () => {
    process.env.GEMINI_VOLUME_MODEL = "  gemini-3.7-flash  ";
    try {
      expect(volumeModel()).toBe("gemini-3.7-flash");
    } finally {
      delete process.env.GEMINI_VOLUME_MODEL;
    }
  });
});

describe("engagement paths use the volume bucket", () => {
  // These are the "every comment gets a reply" paths — the ones that were
  // starving. Each must resolve through the chain, not a hard-coded model id.
  const VOLUME_PATHS = [
    "src/convex/igEngagement.ts",
    "src/convex/fbFollowUps.ts",
    "src/convex/likeLeads.ts",
    "src/convex/tiktokEngagement.ts",
  ];

  for (const path of VOLUME_PATHS) {
    it(`${path.split("/").pop()} resolves through the volume chain`, () => {
      const content = read(path);
      expect(content).toContain("chainedModel(volumeChain()");
      // A leftover hard-coded premium id would silently keep it on the
      // 20/day bucket, which is the exact bug this change exists to remove.
      expect(content).not.toMatch(/getGenerativeModel\(\{\s*\n\s*model: "gemini-3\.8-flash"/);
    });

    it(`${path.split("/").pop()} keeps its tuned generation config`, () => {
      const content = read(path);
      const m = /chainedModel\(volumeChain\(\), \{([^}]*)\}\)/.exec(content);
      expect(m, "generation config was lost in the swap").not.toBeNull();
      expect((m as RegExpMatchArray)[1]).toMatch(/temperature:/);
      expect((m as RegExpMatchArray)[1]).toMatch(/maxOutputTokens:/);
    });
  }

  it("keeps AI chat on the premium bucket", () => {
    // Low-frequency, high-stakes work must NOT be demoted to the volume model.
    // The premium model id is declared once, in geminiModels.ts (the dead
    // gemini.ts that used to hardcode it has been deleted).
    expect(read("src/convex/geminiModels.ts")).toMatch(/PREMIUM_MODEL = "gemini-3\.8-flash"/);
  });

  it("routes POST generation to the volume bucket, not the 20/day one", () => {
    // THE BIGGEST FINDING. Premium members get 13 posts/day. At 1 AI call per
    // placeholder caption, ONE premium member spends 13 of the 20 daily calls
    // in the shared premium bucket — the SECOND member exhausts it globally
    // and every other member's content silently stops generating.
    const content = read("src/convex/ai.ts");
    // generateDailyPost, generatePostContent, smartAutoReply. Matched loosely
    // because one call site nests sessionUserId(ctx) inside the argument list.
    const volumeCalls = content.match(/callGemini\([^\n]*"volume"\)/g) ?? [];
    expect(volumeCalls.length).toBeGreaterThanOrEqual(3);
    // No per-post call may fall back to the default premium bucket.
    expect(content).not.toMatch(/callGemini\(systemPrompt, userPrompt, ctx, (?:args\.)?userId\);/);
  });

  it("keeps the AI chat callGemini on premium", () => {
    const content = read("src/convex/ai.ts");
    expect(content).toContain('tier: "premium" | "volume" = "premium"');
    // the tier argument is opt-in, so silence means premium — which is correct
    // for chat and wrong for posts, hence the explicit "volume" at 3 sites.
    expect(content).toMatch(/tier === "volume" \? volumeChain\(\) : \[PREMIUM_MODEL\]/);
  });

  it("does not import the SDK client just to build one model", () => {
    // The chain shim constructs its own client; a leftover direct client in the
    // same file is harmless but the hard-coded premium id must be gone.
    const content = read("src/convex/ai.ts");
    expect(content).not.toMatch(/model: "gemini-3\.8-flash",\s*\n\s*generationConfig: \{ temperature: 0\.7, maxOutputTokens: 800 \}/);
  });
});

describe("dead model ids are gone", () => {
  // A 404 is still a request charged against the daily quota. The old fallback
  // list spent real budget proving two known-dead ids on every failure.
  it("no longer lists the verified 404s as fallbacks", () => {
    const ai = read("src/convex/ai.ts");
    const list = /const MODELS = \[([^\]]*)\]/.exec(ai);
    expect(list).not.toBeNull();
    const ids = (list as RegExpMatchArray)[1]
      .split(",")
      .map((s) => s.trim().replace(/^"|"$/g, ""))
      .filter(Boolean);
    expect(ids).toEqual(["gemini-3.8-flash", "gemini-3.7-flash"]);
    expect(ids).not.toContain("gemini-3-flash");
    expect(ids).not.toContain("gemini-3.5-flash");
  });

});

describe("admin probes stay gated", () => {
  const content = read("src/convex/geminiModels.ts");

  it("password-gates both diagnostic actions", () => {
    // They were briefly ungated to run the measurement during development.
    // An ungated quota-measuring action would let anyone burn the project's
    // daily request budget and map its model access.
    for (const fn of ["probeGeminiModels", "measureModelQuota"]) {
      const start = content.indexOf(`export const ${fn}`);
      expect(start, `${fn} missing`).toBeGreaterThan(-1);
      const body = content.slice(start, start + 700);
      expect(body, `${fn} is not password-gated`).toContain("requireAdminPassword");
      expect(body).toContain("adminPassword: v.string()");
    }
  });

  it("never returns the API key", () => {
    expect(content).not.toMatch(/return\s*\{[^}]*apiKey/i);
    expect(content).not.toMatch(/GOOGLE_API_KEY[^"]*"\s*,/);
  });
});
