import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * BOOK RESEED — the owner's rule, pinned: pressing Reseed must rebuild the
 * catalog FROM THE MAIN BOOK, not resurrect a hardcoded array of invented
 * marketing copy. "After I click reseed it should have brought the real
 * info as per the BOOK."
 *
 * The failure mode this guards against: the old reseed re-inserted
 * BF_SUMA_PRODUCTS — generic copy ("Boosts sex drive", "Contact for
 * pricing") the owner had deleted, drowning the book's real teachings.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const products = read("src/convex/products.ts");
const book = read("src/convex/mainBookKnowledge.ts");
const admin = read("src/pages/Admin.tsx");

describe("reseed rebuilds the catalog from the Book", () => {
  it("the hardcoded BF_SUMA_PRODUCTS array is gone", () => {
    // The fabricated fallback list is the bug — it must not exist anywhere.
    expect(products).not.toContain("BF_SUMA_PRODUCTS");
  });

  it("reseed sources product names from the book module", () => {
    const start = products.indexOf("export const reseed");
    const end = products.indexOf("export const", start + 1);
    const body = products.slice(start, end);
    expect(body).toContain("BOOK_SYMPTOM_INDEX");
    expect(body).toContain("BOOK_PRODUCT_NOTES");
    // The book's own product set drives the insert loop — no other source.
    expect(body).toContain("bookProductNames");
    expect(body).toContain("knowledgeSource");
  });

  it("reseed preserves the owner's real prices and uploaded photos", () => {
    const start = products.indexOf("export const reseed");
    const body = products.slice(start);
    for (const field of [
      "officialPhotoUrl",
      "officialPhotoUrl2",
      "adImageUrls",
      "videoAdUrls",
      "activeOfficialPhoto",
    ]) {
      expect(body).toContain(field);
    }
    // Price placeholders are never resurrected as if they were real data.
    expect(body).toContain("contact for pricing");
  });

  it("reseed also preserves the price lock and shop-adopted photos", () => {
    // A reseed right after the daily scrape must not wipe the scraped
    // official photos (imageUrl) or downgrade a hand-set price's lock.
    const start = products.indexOf("export const reseed");
    const body = products.slice(start);
    expect(body).toContain("priceSource");
    expect(body).toContain("imageUrl");
  });

  it("usage comes only from the book's own instructions", () => {
    const start = products.indexOf("export const reseed");
    const body = products.slice(start);
    // The only usage lines written are book-instruction lines (Take N / day,
    // Calcium's after-dinner slide) — the honesty rule in code form.
    expect(body).toContain("Take \\d|after dinner");
  });

  it("the book's benefit slides are the verbatim description source", () => {
    // The seed joins BOOK_PRODUCT_NOTES lines — the exact book text.
    expect(products).toContain("notes.join(\" \")");
    // Spot-check: a real book slide line exists in the book module itself.
    expect(book).toContain("Gene repair in 24 hours");
    expect(book).toContain("take it after dinner");
  });

  it("first-run seeding uses the same book source", () => {
    const start = products.indexOf("export const seed");
    const end = products.indexOf("export const", start + 1);
    const body = products.slice(start, end);
    expect(body).toContain("BOOK_SYMPTOM_INDEX");
    expect(body).toContain("BOOK_PRODUCT_NOTES");
  });

  it("the admin panel no longer offers the reseed button", () => {
    // Reseeding is a one-time migration the owner ran; the button tempted
    // accidental catalog wipes and is gone from the panel.
    expect(admin).not.toContain("ReseedButton");
    expect(admin).not.toContain("Reseed from Book");
  });

  it("the admin panel shows the product count and price coverage", () => {
    expect(admin).toContain("products in the catalog");
    expect(admin).toContain("priced");
  });

  it("the owner can edit each product's price (admin-gated)", () => {
    // The per-card price editor is wired through the adminPassword-gated
    // updatePrice mutation.
    expect(admin).toContain("products.updatePrice");
    expect(admin).toContain("adminPassword");
    const subs = read("src/convex/products.ts");
    const start = subs.indexOf("export const updatePrice");
    const body = subs.slice(start, subs.indexOf("export const", start + 1));
    expect(body).toContain("requireAdminPassword");
    // Prices follow the shop format so scraped and hand-set prices agree.
    expect(body).toContain("K.sh");
  });

  it("a hand-set price is LOCKED against the daily shop scrape", () => {
    // "forever and ever until I change it" — the owner's price must carry a
    // source marker the scraper respects, and the scraper must skip it.
    const schema = read("src/convex/schema.ts");
    expect(schema).toContain('priceSource');
    expect(schema).toContain('literal("owner")');
    expect(schema).toContain('literal("shop")');

    const products = read("src/convex/products.ts");
    expect(products).toContain('priceSource: trimmed.length > 0 ? "owner" : undefined');

    const sync = read("src/convex/priceSync.ts");
    expect(sync).toContain('priceSource === "owner"');
  });

  it("the Suma Grand set is book knowledge and resolves via the acne page", () => {
    const book = read("src/convex/mainBookKnowledge.ts");
    expect(book).toContain('"Suma Grand Beauty Set"');
    expect(book).toContain("5-step regimen");
    // The book's own acne page names Suma Grand — the alias must bind it.
    expect(book).toContain('"Suma Grand Beauty Set": ["Suma Grand"');
  });
});
