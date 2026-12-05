import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { renderCatalog, fingerprintProducts } from "../convex/catalogContext";
import { getQuotableKnowledge, VERIFIED_KNOWLEDGE } from "../convex/verifiedKnowledge";

/**
 * A PRODUCT THE OWNER ADDS MUST BE ANSWERABLE — IMMEDIATELY, WITHOUT CODE.
 *
 * ── THE REGRESSION THIS EXISTS TO STOP ────────────────────────────────────
 * The honesty fix made the bot quote only a hand-checked table of 30 products.
 * That fixed the fabrication, but introduced a quieter failure: a product the
 * owner types into the admin panel — reading the label, filling in the real
 * dosage — was ALSO treated as unverified, because nothing recorded where the
 * text came from. The bot would refuse to answer about a product whose facts
 * the owner had personally confirmed.
 *
 * That is the wrong default in the other direction. The fix is PROVENANCE:
 * a `knowledgeSource` marker on the product row. "owner" is quotable, "ai" is
 * not, and absent is treated as unverified so a fresh product starts silent
 * rather than loud.
 *
 * The point of the whole design: this works for every product the owner will
 * ever upload, and for every product that already exists. No new table, no
 * code edit, no redeploy.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const productsTs = read("src/convex/products.ts");
const catalogSync = read("src/convex/catalogSync.ts");

/** A product the owner typed in the admin panel, from a real label. */
function ownerProduct(name: string, over: Record<string, unknown> = {}) {
  return {
    name,
    category: "Immune Booster",
    description: "A product the owner added by hand.",
    dosage: "1 capsule daily",
    whenToUse: "with meals",
    howToTake: "swallow with water",
    keyIngredients: ["Real Ingredient"],
    benefits: ["Supports wellbeing"],
    frequentlyAskedQuestions: [],
    knowledgeSource: "owner",
    ...over,
  } as any;
}

describe("a product the owner uploads is answerable straight away", () => {
  it("an owner-entered product is quotable even with no table entry", () => {
    const row = ownerProduct("Brand New Owner Product");
    // The whole point: a name the table has never heard of.
    expect(VERIFIED_KNOWLEDGE["Brand New Owner Product"]).toBeUndefined();
    const q = getQuotableKnowledge("Brand New Owner Product", row);
    expect(q).toBeDefined();
    expect(q!.dosage).toBe("1 capsule daily");
  });

  it("it renders its real dosage into the bot's knowledge base", () => {
    const out = renderCatalog([ownerProduct("Brand New Owner Product")]);
    expect(out).toContain("Dosage: 1 capsule daily");
    expect(out).not.toContain("NOT VERIFIED");
  });

  it("owner-entered child and pregnancy data is carried through", () => {
    const row = ownerProduct("Owner Product With Safety", {
      isChildSafe: false,
      isPregnancySafe: false,
      contraindications: ["Not for people allergic to shellfish"],
    });
    const q = getQuotableKnowledge("Owner Product With Safety", row);
    expect(q!.safety.join(" ")).toMatch(/not for children/i);
    expect(q!.safety.join(" ")).toMatch(/pregnan/i);
    expect(q!.safety.join(" ")).toMatch(/shellfish/i);
  });
});

describe("AI-written and unprovenanced data are never quotable", () => {
  it("an AI-sourced product stays silent", () => {
    const row = ownerProduct("Ai Written Product", { knowledgeSource: "ai" });
    expect(getQuotableKnowledge("Ai Written Product", row)).toBeUndefined();
    expect(renderCatalog([row])).toContain("NOT VERIFIED");
  });

  it("a product with NO provenance marker stays silent (safe default)", () => {
    // Every product that existed before this field was added is in this state.
    // Silent is correct: we do not know where the text came from.
    const row = ownerProduct("Legacy Product", { knowledgeSource: undefined });
    expect(getQuotableKnowledge("Legacy Product", row)).toBeUndefined();
  });

  it("an owner-marked row with a placeholder dose is still silent", () => {
    // A row can be flagged 'owner' while the dosage is still an unfilled
    // 'AI: research failed' marker. Quoting that would be worse than silence.
    const row = ownerProduct("Owner Marked But Empty", {
      dosage: "AI: research failed — enter manually",
      usage: "AI: not found — enter manually",
    });
    expect(getQuotableKnowledge("Owner Marked But Empty", row)).toBeUndefined();
  });

  it("the table still wins over the row when both exist", () => {
    const row = ownerProduct("ArthroXtra", { knowledgeSource: "ai", dosage: "WRONG" });
    const q = getQuotableKnowledge("ArthroXtra", row);
    expect(q!.dosage).toBe(VERIFIED_KNOWLEDGE["ArthroXtra"].dosage);
    expect(q!.dosage).not.toBe("WRONG");
  });
});

describe("provenance is recorded at the only two write points", () => {
  it("addProduct marks the row as owner-entered", () => {
    expect(productsTs).toContain('knowledgeSource: "owner"');
  });

  it("AI Sync is retired — the importer can never write provenance or doses", () => {
    // The importer writes names/categories/prices only. With AI Sync gone
    // there is no code path that writes "ai"-sourced dosing at all.
    expect(catalogSync).not.toContain('knowledgeSource: "ai"');
    // No dosage/childDosage FIELD is ever written by the importer
    // (prose comments mentioning the word are fine).
    expect(catalogSync).not.toMatch(/\bdosage\s*:/);
  });
});

describe("the cache follows provenance", () => {
  it("promoting a product to owner-entered invalidates the cache", () => {
    const unverified = ownerProduct("Promotion Test", { knowledgeSource: "ai" });
    const promoted = ownerProduct("Promotion Test", { knowledgeSource: "owner" });
    // The rendered text differs, so the fingerprint must differ.
    expect(fingerprintProducts([promoted])).not.toBe(fingerprintProducts([unverified]));
  });

  it("and two identical owner products fingerprint identically", () => {
    expect(fingerprintProducts([ownerProduct("Stable")])).toBe(
      fingerprintProducts([ownerProduct("Stable")]),
    );
  });
});
