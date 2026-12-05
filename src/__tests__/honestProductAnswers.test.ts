import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderCatalog, fingerprintProducts } from "../convex/catalogContext";
import { VERIFIED_KNOWLEDGE, getVerifiedKnowledge } from "../convex/verifiedKnowledge";

/**
 * THE BOT MUST NOT INVENT DOSAGE.
 *
 * ── WHAT WENT WRONG ──────────────────────────────────────────────────────
 * AI Sync asks Gemini to recall each product's label. Gemini cannot browse,
 * so it fills the `dosage` column with plausible-sounding text. The comment
 * and DM path built its knowledge base from that column, and the system
 * prompt says "the catalog WINS over anything you already know" — so the
 * invention was authoritative.
 *
 * Verified against the manufacturer, COOLROLL was stored as "safe for
 * children, apply under supervision from age 3" with an invented ingredient
 * list. The actual product says "not recommended for pregnant women and
 * children". A distributor asking "can my 4-year-old use this?" would have
 * been told yes.
 *
 * Meanwhile `VERIFIED_KNOWLEDGE` — 30 hand-checked products that never
 * reached the comment path — sat unread in the same repository.
 *
 * ── THE RULE ENFORCED HERE ───────────────────────────────────────────────
 * Dosage, timing, ingredients and safety reach the model ONLY through the
 * verified table. A product absent from it is rendered as explicitly NOT
 * VERIFIED, so the model has nothing to quote and the prompt's "I will
 * confirm" rule is something it can actually follow.
 *
 * These assertions were each verified to fail when the behaviour they
 * describe is broken.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const ai = read("src/convex/ai.ts");
const catalogSync = read("src/convex/catalogSync.ts");

/** A row shaped like a real enriched product, with AI-invented fields. */
function row(name: string, over: Record<string, unknown> = {}) {
  return {
    name,
    category: "Immune Booster",
    description: "A supplement.",
    // The invented values this whole change exists to stop trusting.
    dosage: "2 capsules daily (INVENTED)",
    usage: "Take with water (INVENTED)",
    keyIngredients: ["Fabricated Ingredient (INVENTED)"],
    benefits: ["Some benefit"],
    frequentlyAskedQuestions: [],
    ...over,
  } as any;
}

describe("dosage reaches the model only when verified", () => {
  it("a product in the verified table gets its REAL dosage", () => {
    const out = renderCatalog([row("ArthroXtra")]);
    const k = VERIFIED_KNOWLEDGE["ArthroXtra"];
    expect(out).toContain(`Dosage: ${k.dosage}`);
    expect(out).toContain(`How to take: ${k.howToTake}`);
    expect(out).toContain(`When to use: ${k.whenToUse}`);
    expect(out).toContain("Safety:");
  });

  it("an UNVERIFIED product never gets the invented dosage, usage or ingredients", () => {
    // COOLROLL is deliberately not in the verified table — that is what makes
    // it the right canary: it is a real product with real (AI-written) data.
    expect(getVerifiedKnowledge("COOLROLL")).toBeUndefined();
    const out = renderCatalog([row("COOLROLL")]);
    expect(out).not.toContain("INVENTED");
    expect(out).toContain("NOT VERIFIED");
  });

  it("the refusal line names the exact things the model must not state", () => {
    const out = renderCatalog([row("Some Unlisted Product")]);
    expect(out).toMatch(/NOT VERIFIED/);
    // Vague refusals are weak; it must name dose, timing, ingredients, safety.
    expect(out).toMatch(/do not state a dose/i);
    expect(out).toMatch(/ingredients/i);
    expect(out).toMatch(/safety/i);
  });

  it("marking a product verified is what unlocks its data — one table decides", () => {
    const withEntry = renderCatalog([row("Probio 3+")]);
    expect(withEntry).not.toContain("NOT VERIFIED");
    expect(withEntry).not.toContain("INVENTED");

    // Same row, unlisted name -> nothing factual leaks.
    const withoutEntry = renderCatalog([row("Totally Unknown Item")]);
    expect(withoutEntry).toContain("NOT VERIFIED");
    expect(withoutEntry).not.toContain("INVENTED");
  });

  it("marketing copy still renders — only factual claims are gated", () => {
    const out = renderCatalog([row("COOLROLL", { description: "Cooling roll-on." })]);
    expect(out).toContain("Cooling roll-on.");
    expect(out).toContain("Some benefit");
  });

  it("ingredients are withheld for EVERY product, verified or not", () => {
    // A real trap, and one this test suite caught during development: the
    // verified table has no ingredient field, so the only available source
    // was the AI-written column. Rendering it for "verified" products would
    // have left a fabricated ingredient list quoted as fact.
    expect(renderCatalog([row("COOLROLL")])).not.toContain("Ingredients:");
    expect(renderCatalog([row("ArthroXtra")])).not.toContain("Ingredients:");
    expect(renderCatalog([row("Probio 3+")])).not.toContain("Ingredients:");
  });
});

describe("the cache cannot serve a stale verified dosage", () => {
  const base = () => [row("ArthroXtra")];

  it("a change to the product's own dosage no longer churns the cache", () => {
    // AI Sync writes this column constantly. It no longer affects the render,
    // so it must not invalidate a cache whose content did not change.
    const before = fingerprintProducts(base());
    const after = fingerprintProducts([row("ArthroXtra", { dosage: "totally different" })]);
    expect(after).toBe(before);
  });

  it("a change to the VERIFIED dosage does invalidate it", () => {
    // The safety-critical one: if a verified figure is corrected, the bot must
    // stop quoting the old one immediately.
    const before = fingerprintProducts(base());
    const original = VERIFIED_KNOWLEDGE["ArthroXtra"].dosage;
    try {
      VERIFIED_KNOWLEDGE["ArthroXtra"] = { ...VERIFIED_KNOWLEDGE["ArthroXtra"], dosage: "CORRECTED" };
      expect(fingerprintProducts(base())).not.toBe(before);
    } finally {
      VERIFIED_KNOWLEDGE["ArthroXtra"] = { ...VERIFIED_KNOWLEDGE["ArthroXtra"], dosage: original };
    }
  });

  it("adding or removing a product still invalidates it", () => {
    const one = fingerprintProducts(base());
    const two = fingerprintProducts([...base(), row("Probio 3+")]);
    expect(two).not.toBe(one);
  });
});

describe("the AI is told, in the prompt, not to fill the gap", () => {
  it("the bot's system prompt has a dosage & safety honesty rule", () => {
    expect(ai).toContain("DOSAGE & SAFETY HONESTY RULE");
    expect(ai).toMatch(/NOT VERIFIED/);
    // It must forbid estimates, not merely prefer the catalogue.
    expect(ai).toMatch(/not an estimate|not "usually"|never from your own memory/i);
    // And must stop cross-product inference.
    expect(ai).toMatch(/similar-looking product|another BF Suma product/i);
  });

  it("neither AI prompt instructs the model to invent product facts", () => {
    // The original line read: 'fill fields with best-effort generic info'.
    expect(catalogSync).not.toMatch(/best-effort generic/i);
  });
});

describe("a flavour suffix does not hide a verified product", () => {
  // The catalogue stores "Sharp Vision Chewable Tablet Blueberry Flavour";
  // the hand-checked table keys "Sharp Vision Chewable Tablet". Before the
  // flavour-stripping fallback the names normalized differently, so a verified
  // product sat in the NOT VERIFIED bucket — the honest-but-wrong failure:
  // refusing to answer about a product whose facts were already checked.
  it("the blueberry Sharp Vision row resolves to its verified entry", () => {
    const db = getVerifiedKnowledge("Sharp Vision Chewable Tablet Blueberry Flavour");
    expect(db).toBeDefined();
    expect(db!.dosage).toBe(VERIFIED_KNOWLEDGE["Sharp Vision Chewable Tablet"].dosage);
    // The plain name still matches the direct path, unchanged.
    expect(getVerifiedKnowledge("Sharp Vision Chewable Tablet")).toBeDefined();
  });

  it("the catalogue's exact DB name renders its verified dosage", () => {
    // Through the same render path the bot actually uses.
    const out = renderCatalog([row("Sharp Vision Chewable Tablet Blueberry Flavour")]);
    expect(out).toContain("Dosage: 1 tablet daily");
    expect(out).not.toContain("NOT VERIFIED");
  });

  it("stripping a flavour cannot make an unknown product known", () => {
    // The rescue must be one-directional: a decorated UNKNOWN product stays
    // unknown, or the fallback becomes a new way to fabricate a match.
    expect(getVerifiedKnowledge("Totally Unknown Blueberry Flavour")).toBeUndefined();
    expect(getVerifiedKnowledge("Blueberry Flavour")).toBeUndefined();
    expect(getVerifiedKnowledge("Something Else Strawberry")).toBeUndefined();
    // And the rendered catalogue still refuses for it.
    expect(renderCatalog([row("Totally Unknown Blueberry Flavour")])).toContain("NOT VERIFIED");
  });
});
