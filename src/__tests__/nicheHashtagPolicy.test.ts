import { describe, it, expect } from "vitest";
import { deriveNicheHashtags } from "../convex/nicheHashtagPolicy";

/**
 * THE NICHE BACKBONE.
 *
 * Google Trends carries no supplement content in East Africa (a live run
 * fetched 57 and rejected 57), so the feed cannot depend on it. These tags are
 * derived from what the business actually sells, which makes the feed
 * permanently populated and always sellable.
 */
describe("deriveNicheHashtags — option A backbone", () => {
  const catalogue = [
    { name: "ArthroXtra", category: "Joint Health", benefits: ["Joint pain relief"], keyIngredients: ["Glucosamine"] },
    { name: "NMN Coffee", category: "Energy", benefits: ["Blood sugar support"], keyIngredients: ["NMN"] },
  ];

  it("derives tags from the catalogue itself", () => {
    const tags = deriveNicheHashtags(catalogue, { limit: 40 }).map((t) => t.hashtag);
    expect(tags).toContain("#Arthroxtra");
    expect(tags).toContain("#NmnCoffee");
  });

  it("derives condition tags from real product benefits", () => {
    const tags = deriveNicheHashtags(catalogue, { limit: 40 }).map((t) => t.hashtag);
    expect(tags).toContain("#JointPainRelief");
    expect(tags).toContain("#BloodSugarSupport");
  });

  it("always includes evergreen topic tags, not only brand names", () => {
    // THE REGRESSION THIS PINS: a pure score sort handed all 20 slots to
    // product names (score 100) and starved the curated vocabulary, so the
    // feed was 20 brand tags and nothing else.
    const tags = deriveNicheHashtags(catalogue, { limit: 20 }).map((t) => t.hashtag);
    const productish = tags.filter((t) => ["#Arthroxtra", "#NmnCoffee"].includes(t)).length;
    expect(tags.length).toBe(20);
    expect(productish).toBeLessThanOrEqual(8);
    // The broad-reach topic vocabulary is present.
    expect(tags).toContain("#StrongImmunity");
  });

  it("deduplicates case-insensitively — hashtags are case-insensitive", () => {
    const tags = deriveNicheHashtags(catalogue, { limit: 60 }).map((t) => t.hashtag.toLowerCase());
    expect(new Set(tags).size).toBe(tags.length);
  });

  it("never emits a bare generic word", () => {
    const tags = deriveNicheHashtags(catalogue, { limit: 60 }).map((t) => t.hashtag.toLowerCase());
    expect(tags).not.toContain("#supplements");
    expect(tags).not.toContain("#health");
    expect(tags).not.toContain("#bfsuma");
  });

  it("survives an empty catalogue without throwing", () => {
    expect(() => deriveNicheHashtags([], { limit: 20 })).not.toThrow();
    expect(deriveNicheHashtags([], { limit: 20 }).length).toBeGreaterThan(0);
  });

  it("caps long benefit sentences instead of making a 200-char hashtag", () => {
    const long = deriveNicheHashtags(
      [{ name: "X", category: "Y", benefits: ["chronic joint stiffness and morning ache relief"], keyIngredients: [] }],
      { limit: 60 },
    ).find((t) => t.niche === "benefit");
    expect(long?.hashtag.replace(/^#/, "").length).toBeLessThanOrEqual(40);
  });
});