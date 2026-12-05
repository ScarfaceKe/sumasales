import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("cron-safe price sync (no auth trap)", () => {
  it("updatePriceInternal exists as an internalMutation writing priceSource shop", () => {
    const src = read("src/convex/products.ts");
    expect(src).toMatch(/export const updatePriceInternal = internalMutation\(/);
    const block = src.slice(src.indexOf("updatePriceInternal"));
    expect(block).toContain('priceSource: "shop"');
  });

  it("cronSyncPrices writes through the internal path, never the auth-gated updatePrice", () => {
    const src = read("src/convex/priceSync.ts");
    expect(src).toContain("internal.products.updatePriceInternal");
    expect(src).not.toContain('"products:updatePrice"');
  });

  it("price-format refusals reach the user instead of becoming a server hiccup", () => {
    const src = read("src/convex/products.ts");
    expect(src).toContain("new ConvexError('Use the shop format");
    const admin = read("src/pages/Admin.tsx");
    expect(admin).toContain("description: friendly.message");
  });

  it("updatePrice keeps the owner lock: hand-set price is priceSource owner", () => {
    const src = read("src/convex/products.ts");
    const block = src.slice(src.indexOf("export const updatePrice = mutation"));
    expect(block).toContain('priceSource: trimmed.length > 0 ? "owner" : undefined');
  });

  it("cron still skips owner-locked prices", () => {
    const src = read("src/convex/priceSync.ts");
    expect(src).toMatch(/priceSource === "owner"\) continue/);
  });
});

describe("official photo scrape", () => {
  it("priceSync parses ueeshop CDN images paired by title attr", () => {
    const src = read("src/convex/priceSync.ts");
    expect(src).toContain("parseShopImages");
    expect(src).toContain("ueeshop\\.ly200-cdn\\.com");
    expect(src).toContain("https://");
  });

  it("adopted photos go to imageUrl and never clobber owner uploads", () => {
    const src = read("src/convex/priceSync.ts");
    expect(src).toMatch(/shopImage && !product\.officialPhotoUrl/);
    const products = read("src/convex/products.ts");
    expect(products).toMatch(/export const setShopImageInternal = internalMutation\(/);
    const block = products.slice(products.indexOf("setShopImageInternal"));
    expect(block).toContain("imageUrl: args.imageUrl");
    // Only imageUrl is written — officialPhotoUrl is owner territory.
    expect(block).not.toContain("officialPhotoUrl");
  });

  it("schema has the imageUrl fallback field on products", () => {
    const src = read("src/convex/schema.ts");
    expect(src).toMatch(/imageUrl: v\.optional\(v\.string\(\)\)/);
  });
});

describe("instant answers answer product questions directly, with prices", () => {
  const brain = read("src/convex/engineBrain.ts");

  it("the engine answer brain is wired into the recommender", () => {
    expect(read("src/convex/ai.ts")).toContain("buildEngineAnswer({");
  });

  it("bare product questions short-circuit to that product with its price", () => {
    const start = brain.indexOf("── B. DIRECT PRODUCT QUESTION");
    const block = brain.slice(start, brain.indexOf("── C. BOOK CONDITION", start));
    expect(block).toContain("the product you asked about");
    expect(block).toContain("${priceLine(p)}");
    // The deferral wording lives in the shared priceLine helper.
    expect(brain).toContain("I'll confirm the current price for you right away");
    // unpriced products never resurrect placeholders
    expect(block).not.toContain("Contact for pricing");
  });

  it("condition lists carry the price on every line that has one", () => {
    expect(brain).toContain("· Price: ${p.price}");
    expect(brain).toContain("p.price ? `Price: ${p.price}` : \"Price: I'll confirm the current price for you right away\"");
  });
});

describe("admin book card tells the truth about coverage", () => {
  it("no more misleading 'sections indexed' — shows chunks + extracted chars", () => {
    const src = read("src/components/admin/KnowledgeBookCard.tsx");
    expect(src).not.toContain("sections indexed");
    expect(src).toContain("text chunks");
    expect(src).toContain("rawTextLength");
  });

  it("warns when extraction is too small to be the whole book", () => {
    const src = read("src/components/admin/KnowledgeBookCard.tsx");
    expect(src).toMatch(/rawTextLength < 50_000/);
    expect(src).toContain("mostly scanned images");
  });
});
