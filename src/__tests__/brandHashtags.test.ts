import { describe, expect, it } from "vitest";
import {
  BRAND_HASHTAGS,
  isBrandHashtag,
  withBrandHashtagsLast,
} from "../convex/brand";

/**
 * Owner's rule: EVERY post must carry #bfsuma and #bfsumakenya, lowercase,
 * always LAST in the hashtag block. withBrandHashtagsLast is the single
 * enforcement point shared by every post-creation path (posts.create,
 * posts.autoPublish, postPlanner scheduling, videoGallery publishing,
 * adManager campaigns, socialStudio briefs, and the ai.ts generators) —
 * if its contract drifts, brand posts go out unsigned.
 */
describe("brand hashtags (compulsory signature)", () => {
  it("always appends exactly the two brand tags LAST", () => {
    const out = withBrandHashtagsLast(["#wellness", "#Nairobi"]);
    expect(out[out.length - 2]).toBe("#bfsuma");
    expect(out[out.length - 1]).toBe("#bfsumakenya");
    expect(out.slice(0, -2)).toEqual(["#wellness", "#Nairobi"]);
  });

  it("enforces the tags even when input is empty/undefined/null", () => {
    expect(withBrandHashtagsLast([])).toEqual(["#bfsuma", "#bfsumakenya"]);
    expect(withBrandHashtagsLast(undefined)).toEqual(["#bfsuma", "#bfsumakenya"]);
    expect(withBrandHashtagsLast(null)).toEqual(["#bfsuma", "#bfsumakenya"]);
  });

  it("strips pre-existing brand tags in any casing/format, no duplicates", () => {
    const out = withBrandHashtagsLast([
      "#BFSuma",
      "#Wellness",
      "bfsumakenya",
      "#BFsumaKenya",
    ]);
    expect(out).toEqual(["#Wellness", "#bfsuma", "#bfsumakenya"]);
  });

  it("de-duplicates case-insensitively while keeping first spelling", () => {
    const out = withBrandHashtagsLast(["#Health", "#health", "#HEALTH"]);
    expect(out.filter((t) => t.toLowerCase() === "#health")).toHaveLength(1);
  });

  it("caps non-brand tags so total never exceeds the limit", () => {
    const many = Array.from({ length: 30 }, (_, i) => `#tag${i}`);
    const out = withBrandHashtagsLast(many, 12);
    expect(out).toHaveLength(12);
    expect(out.slice(-2)).toEqual(["#bfsuma", "#bfsumakenya"]);
  });

  it("drops empty/non-string entries", () => {
    const out = withBrandHashtagsLast(["", "   ", undefined, null, "#ok"]);
    expect(out).toEqual(["#ok", "#bfsuma", "#bfsumakenya"]);
  });

  it("normalizes tags missing the # prefix", () => {
    const out = withBrandHashtagsLast(["wellness", "Nairobi"]);
    expect(out.slice(0, 2)).toEqual(["#wellness", "#Nairobi"]);
  });

  it("BRAND_HASHTAGS are lowercase exactly as the owner specified", () => {
    expect(BRAND_HASHTAGS).toEqual(["#bfsuma", "#bfsumakenya"]);
  });

  it("isBrandHashtag matches any casing with or without #", () => {
    expect(isBrandHashtag("#bfsuma")).toBe(true);
    expect(isBrandHashtag("BFSumaKenya")).toBe(true);
    expect(isBrandHashtag("#wellness")).toBe(false);
  });
});
