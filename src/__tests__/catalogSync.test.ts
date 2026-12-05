import { describe, expect, it } from "vitest";
import { parseCatalogText } from "../convex/catalogSync";

/**
 * Unit tests for the bulk catalog import parser. AI Sync is retired —
 * product knowledge now comes from the Main Book and owner-entered rows.
 *
 * The parsing logic is a pure function and is unit-tested directly; the
 * Convex wiring follows this repo's contract-test convention (structural
 * assertions on the source, as in storeLock.test.ts).
 */

describe("catalog text parsing (unit)", () => {
  it("parses plain text: one product per line with optional | category | price", () => {
    const input = [
      "NMN Duo Release | Immune Booster | KES 3,500",
      "4 in 1 Ginseng Coffee | Sport Fit | KES 1,200",
    ].join("\n");

    const parsed = parseCatalogText(input);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      name: "NMN Duo Release",
      category: "Immune Booster",
      price: "KES 3,500",
    });
    expect(parsed[1]).toMatchObject({
      name: "4 in 1 Ginseng Coffee",
      category: "Sport Fit",
      price: "KES 1,200",
    });
  });

  it("parses bare product names with no category or price", () => {
    const parsed = parseCatalogText("Cistanch\nDetoxilive\n");
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({ name: "Cistanch", category: "BF Suma" });
    expect(parsed[1].price).toBeUndefined();
  });

  it("strips bullets, numbering, and dashes from plain-text lines", () => {
    const input = "- NMN Duo Release\n• ZaminoCal Plus\n1. Quad-Reishi\n> Spirulina";
    const parsed = parseCatalogText(input);
    expect(parsed.map((p) => p.name)).toEqual([
      "NMN Duo Release",
      "ZaminoCal Plus",
      "Quad-Reishi",
      "Spirulina",
    ]);
  });

  it("parses CSV with a header row (name,category,description,price) including quoted commas", () => {
    const input = [
      "name,category,description,price",
      'NMN Duo Release,Immune Booster,"Anti-aging, cellular repair",KES 3500',
      "Detoxilive,Digestive Health,Liver detox tea,KES 1500",
    ].join("\n");

    const parsed = parseCatalogText(input);
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      name: "NMN Duo Release",
      category: "Immune Booster",
      description: "Anti-aging, cellular repair",
      price: "KES 3500",
    });
    expect(parsed[1].name).toBe("Detoxilive");
  });

  it("deduplicates products by normalized name (case/punctuation-insensitive)", () => {
    const input = "NMN Duo Release\nnmn duo release\nNMN  Duo  Release!";
    const parsed = parseCatalogText(input);
    expect(parsed).toHaveLength(1);
  });

  it("ignores empty input and header-only CSVs", () => {
    expect(parseCatalogText("")).toEqual([]);
    expect(parseCatalogText("   \n  ")).toEqual([]);
    expect(parseCatalogText("name,category,price")).toEqual([]);
  });
});
