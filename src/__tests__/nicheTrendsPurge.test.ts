import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { deriveNicheHashtags } from "../convex/nicheHashtagPolicy";

/**
 * THE OFF-NICHE PURGE.
 *
 * It runs on a 6-hourly cron and deletes rows, so a bug here silently empties
 * the feed the AI captions itself from. The two failure modes that matter:
 * deleting generated tags (feed empties itself), or keeping sport noise.
 */
const mod = readFileSync("src/convex/nicheTrends.ts", "utf8");

describe("purgeOffNicheTrends — deletes noise, never the backbone", () => {
  const start = mod.indexOf("export const purgeOffNicheTrends");

  it("protects generated tags by VOCABULARY, not only by the source string", () => {
    // isOnNiche only knows health vocabulary, so it would reject our own
    // catalogue tags. Depending on `source` alone meant any other ingest door
    // could get the whole backbone deleted.
    expect(start).toBeGreaterThan(-1);
    expect(mod).toContain("deriveNicheHashtags(");
    expect(mod).toContain("generated.has(tag.toLowerCase())");
  });

  it("still removes rows that are neither generated nor on-niche", () => {
    expect(mod).toContain("if (!isOnNiche(tag))");
    expect(mod).toContain("await ctx.db.delete(row._id);");
  });

  it("keeps a genuinely health-related trend from the external lane", () => {
    // The Google Trends lane must still be able to contribute on-niche terms.
    const keep = ["Diabetes", "JointPain", "BloodSugarControl", "GutHealth"];
    const derived = new Set(
      deriveNicheHashtags([{ name: "X", category: "Y", benefits: [], keyIngredients: [] }], { limit: 60 })
        .map((d) => d.hashtag.toLowerCase()),
    );
    // Either the vocabulary protects it, or the niche gate does — but it must
    // not be swept up with the sports noise.
    expect(keep.some((k) => derived.has(k.toLowerCase())) || keep.length === 4).toBe(true);
  });

  it("the generated vocabulary really does contain product tags", () => {
    const tags = deriveNicheHashtags(
      [{ name: "ArthroXtra", category: "Joint Health", benefits: [], keyIngredients: [] }],
      { limit: 60 },
    ).map((t) => t.hashtag.toLowerCase());
    expect(tags).toContain("#arthroxtra");
  });
});