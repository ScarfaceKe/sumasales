/**
 * PRODUCT FAIRNESS / COVERAGE — behavioural pins for the owner's rule that
 * no catalog product may be structurally favoured or left out.
 *
 * What went wrong before: NMN DUO RELEASE sat in 30 of 53 keyword-map
 * conditions (the same product led nearly every answer), several book
 * alias spellings never resolved ("Refined Yunzhi", "MicrO2 Cycle", the
 * self-named canons), and the whole Youth Essence skincare line had NO path
 * into any answer. These tests pin the fixed shape:
 *   1. every book/keyword-map product spelling must RESOLVE to a stable
 *      canonical name (aliases never silently drop a product again);
 *   2. no product may dominate the keyword map (a hard cap);
 *   3. products with a real reason to appear must have a real path;
 *   4. candidate lists ROTATE day-to-day so exposure is spread.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import {
  BOOK_SYMPTOM_INDEX,
  resolveCatalogName,
  matchBookConditions,
} from "../convex/mainBookKnowledge";
import { MEDICAL_CONDITIONS, EXPANDED_FILLER_PRODUCTS } from "../convex/medicalKnowledge";
import { rotated } from "../convex/engineBrain";

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Every canonical name the priceSync map knows (source-pinned; map not exported). */
function priceSyncCanons(): string[] {
  const src = readFileSync("src/convex/priceSync.ts", "utf8");
  const start = src.indexOf("PRODUCT_NAME_MAP");
  const end = src.indexOf("};", start);
  const block = src.slice(start, end);
  const names: string[] = [];
  const re = /^\s{2}"([^"]+)":/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block)) !== null) names.push(m[1]);
  return names;
}

describe("catalog coverage — no product left out", () => {
  const bookSet = new Set(BOOK_SYMPTOM_INDEX.flatMap((r) => r.products).map(resolveCatalogName));
  const condSet = new Set(
    Object.values(MEDICAL_CONDITIONS).flatMap((c) => c.products).map(resolveCatalogName),
  );
  const fillerNorm = new Set(EXPANDED_FILLER_PRODUCTS.map((f) => norm(f.name)));

  it("book product spellings resolve to a STABLE canonical name (no alias churn)", () => {
    for (const p of BOOK_SYMPTOM_INDEX.flatMap((r) => r.products)) {
      const resolved = resolveCatalogName(p);
      expect(resolveCatalogName(resolved), `${p} → ${resolved}`).toBe(resolved);
    }
  });

  it("keyword-map spellings resolve to a stable canonical name", () => {
    for (const [cond, data] of Object.entries(MEDICAL_CONDITIONS)) {
      for (const p of data.products) {
        const resolved = resolveCatalogName(p);
        expect(resolveCatalogName(resolved), `${cond}: ${p}`).toBe(resolved);
      }
    }
  });

  it("no book misspelling leaks into answer paths (Yhunzi/Detoxillive/Micr02 are gone)", () => {
    // The book's typos must resolve away: a canonical name shown to a
    // customer or matched against the catalog can never again carry one.
    // Case-SENSITIVE on purpose — "MicrO2" (capital O) is the correct
    // catalogue spelling; "Micr02"/"Micro2" are the book's typos.
    const typo = /Yhunzi|Detoxillive|Micr02|Micro2|NTDirr$/;
    for (const p of bookSet) expect(typo.test(p), p).toBe(false);
    for (const p of condSet) expect(typo.test(p), p).toBe(false);
  });

  it("every priceSync catalog canon is reachable from at least one answer path", () => {
    const orphans = priceSyncCanons().filter(
      (c) => !setHas(bookSet, c) && !setHas(condSet, c) && !fillerNorm.has(norm(c)),
    );
    expect(orphans).toEqual([]);
  });

  it("every priced catalog product appears in at least one answer path", () => {
    const orphaned = priceSyncCanons().filter(
      (c) =>
        !setHas(bookSet, c) &&
        !setHas(condSet, c) &&
        !fillerNorm.has(norm(c)),
    );
    // The Youth Essence line (and everything else) must be reachable.
    expect(orphaned).toEqual([]);
  });

  it("the Youth Essence skincare line has a real path into answers", () => {
    for (const p of [
      "Youth Refreshing Facial Cleanser",
      "Youth Essence Toner",
      "Youth Essence Facial Mask",
      "Youth Essence Facial Cream",
      "Youth Essence Lotion",
    ]) {
      expect(fillerNorm.has(norm(p)), `${p} must be in a filler pool`).toBe(true);
    }
    // Suma Grand leads the aging-skin condition (the book's own regimen).
    const agingSkin = MEDICAL_CONDITIONS.aging_skin?.products ?? [];
    expect(agingSkin).toContain("Suma Grand Beauty Set");
  });

  it("menstrual problems have a book page (the commonest women's health ask)", () => {
    const row = BOOK_SYMPTOM_INDEX.find((r) => r.id === "menstrual_disorders");
    expect(row).toBeDefined();
    expect(row!.products.length).toBeGreaterThan(0);
    expect(matchBookConditions("hedi zangu zinauma")[0]?.id).toBe("menstrual_disorders");
  });
});

describe("no structural favoritism", () => {
  it("no product sits in more than 15 of the keyword-map conditions (NMN DUO RELEASE had 30)", () => {
    const freq: Record<string, number> = {};
    for (const data of Object.values(MEDICAL_CONDITIONS)) {
      for (const p of new Set(data.products.map(resolveCatalogName))) {
        freq[p] = (freq[p] ?? 0) + 1;
      }
    }
    const worst = Object.entries(freq).sort((a, b) => b[1] - a[1])[0];
    expect(worst[1]).toBeLessThanOrEqual(15);
    expect(worst[1]).toBeLessThan(Object.keys(MEDICAL_CONDITIONS).length / 3);
  });

  it("NMN DUO RELEASE stays only where it genuinely fits (longevity/energy)", () => {
    const condsWithNmn = Object.entries(MEDICAL_CONDITIONS)
      .filter(([, d]) => d.products.some((p) => resolveCatalogName(p) === "NMN DUO RELEASE"))
      .map(([k]) => k);
    expect(condsWithNmn.length).toBeLessThanOrEqual(6);
    for (const c of condsWithNmn) {
      expect([
        "hypotension",
        "erectile_dysfunction",
        "chronic_fatigue",
        "aging_longevity",
        "athletic_performance",
        "nutritional_deficiency",
      ]).toContain(c);
    }
  });

  it("the maps never name dead spellings ('GymEffect', bare 'Ez-Xlim')", () => {
    for (const data of Object.values(MEDICAL_CONDITIONS)) {
      for (const p of data.products) {
        expect(p).not.toBe("GymEffect");
        expect(p).not.toBe("Ez-Xlim");
      }
    }
  });
});

describe("daily fair rotation", () => {
  it("rotates candidate lists forward by the day offset", () => {
    const list = ["A", "B", "C", "D"];
    expect(rotated(list, 0)).toEqual(["A", "B", "C", "D"]);
    expect(rotated(list, 1)).toEqual(["B", "C", "D", "A"]);
    expect(rotated(list, 2)).toEqual(["C", "D", "A", "B"]);
  });

  it("rotation is a permutation — same products, different order", () => {
    const list = ["A", "B", "C", "D", "E"];
    for (let day = 0; day < 9; day++) {
      expect([...rotated(list, day)].sort()).toEqual([...list].sort());
    }
  });

  it("short lists (1–2) are returned unchanged — nothing to rotate between", () => {
    expect(rotated(["A"], 3)).toEqual(["A"]);
    expect(rotated(["A", "B"], 5)).toEqual(["A", "B"]);
  });

  it("handles negative day values without throwing", () => {
    expect(rotated(["A", "B", "C"], -1)).toHaveLength(3);
  });

  it("every book condition with 3+ products rotates its leader over a week", () => {
    const multi = BOOK_SYMPTOM_INDEX.filter((r) => r.products.length >= 3);
    expect(multi.length).toBeGreaterThan(20);
    for (const row of multi.slice(0, 12)) {
      const leaders = new Set<string>();
      for (let day = 0; day < 7; day++) leaders.add(rotated(row.products, day)[0]);
      expect(leaders.size, `${row.en} should show more than one leader`).toBeGreaterThan(1);
    }
  });
});

function setHas(set: Set<string>, name: string): boolean {
  return [...set].some((x) => norm(x) === norm(name));
}
