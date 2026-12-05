import { describe, expect, it } from "vitest";
import {
  TREND_NICHES,
  TREND_COUNTRIES,
  TREND_TTL_MS,
  MAX_TRENDS_PER_BUCKET,
  canonicalHashtag,
  mapNiche,
  mapCountry,
  profileToTrendCountry,
} from "../convex/trendIngestPolicy";

/**
 * The scraping repo's trend feed flows into AI post prompts as exact-index
 * lookups, so every stored tag must be canonical and every niche/country
 * label consistent. These tests pin the normalization contract — if it
 * drifts, trends stop matching their buckets and the AI engine silently
 * loses localization.
 */
describe("trendIngestPolicy (scraper feed normalization)", () => {
  describe("canonicalHashtag", () => {
    it("normalizes to a single leading # and keeps valid chars", () => {
      expect(canonicalHashtag("DetoxTok")).toBe("#DetoxTok");
      expect(canonicalHashtag("##detox")).toBe("#detox");
      expect(canonicalHashtag("#Healthy_Living")).toBe("#Healthy_Living");
      expect(canonicalHashtag("  Wellness  ")).toBe("#Wellness");
    });

    it("strips characters outside [A-Za-z0-9_]", () => {
      expect(canonicalHashtag("hea-lth!")).toBe("#health");
      expect(canonicalHashtag("sumä")).toBe("#sum");
    });

    it("rejects empty, too-short and over-long tags", () => {
      expect(canonicalHashtag("")).toBeNull();
      expect(canonicalHashtag("ab")).toBeNull(); // < 3 chars after strip
      expect(canonicalHashtag("x".repeat(41))).toBeNull();
      expect(canonicalHashtag("!!!")).toBeNull(); // strips to empty
    });

    it("rejects non-string input", () => {
      expect(canonicalHashtag(undefined as unknown as string)).toBeNull();
      expect(canonicalHashtag(42 as unknown as string)).toBeNull();
    });
  });

  describe("mapNiche", () => {
    it("maps keyword clusters onto the known niche", () => {
      expect(mapNiche("immune support")).toBe("immunity");
      expect(mapNiche("skin glow")).toBe("beauty");
      expect(mapNiche("weight loss")).toBe("weight");
      expect(mapNiche("gym workout")).toBe("fitness");
      expect(mapNiche("gut health")).toBe("digestion");
      expect(mapNiche("stress relief")).toBe("sleep");
      expect(mapNiche("bone joints")).toBe("joint");
    });

    it("is case-insensitive and trims", () => {
      expect(mapNiche("  IMMUNE ")).toBe("immunity");
    });

    it("falls back to general for unknown/empty labels", () => {
      expect(mapNiche("quantum")).toBe("general");
      expect(mapNiche("")).toBe("general");
      expect(mapNiche(undefined as unknown as string)).toBe("general");
    });

    it("passes through exact niche names", () => {
      for (const n of TREND_NICHES) {
        expect(mapNiche(n)).toBe(n);
      }
    });
  });

  describe("mapCountry", () => {
    it("matches supported countries case-insensitively", () => {
      expect(mapCountry("kenya")).toBe("Kenya");
      expect(mapCountry("SOUTH AFRICA")).toBe("South Africa");
      for (const c of TREND_COUNTRIES) {
        expect(mapCountry(c.toLowerCase())).toBe(c);
      }
    });

    it("returns undefined for unknown or empty labels (global bucket)", () => {
      expect(mapCountry("Atlantis")).toBeUndefined();
      expect(mapCountry("")).toBeUndefined();
      expect(mapCountry(undefined)).toBeUndefined();
      expect(mapCountry("  ")).toBeUndefined();
    });
  });

  describe("profileToTrendCountry", () => {
    it("resolves the profile country", () => {
      expect(profileToTrendCountry({ country: "Kenya", city: "Nairobi" })).toBe("Kenya");
      expect(profileToTrendCountry({ city: "Nairobi" })).toBeUndefined();
      expect(profileToTrendCountry(null)).toBeUndefined();
      expect(profileToTrendCountry(undefined)).toBeUndefined();
    });
  });

  describe("constants", () => {
    it("TTL is 7 days and bucket cap is sane", () => {
      expect(TREND_TTL_MS).toBe(7 * 24 * 60 * 60 * 1000);
      expect(MAX_TRENDS_PER_BUCKET).toBeGreaterThan(0);
      expect(MAX_TRENDS_PER_BUCKET).toBeLessThanOrEqual(200);
    });
  });
});
