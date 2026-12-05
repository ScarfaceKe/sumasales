import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  parseShopPrices,
  parseShopImages,
  shopCardName,
} from "../convex/priceSync";
import {
  matchBookProductMentions,
  matchBookConditions,
} from "../convex/mainBookKnowledge";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

/** Realistic fixtures copied from the live shop.bfsuma.com card markup. */
const CARD = (name: string, hash: string, ext: string, price: string, fir = false) => `
            <dl class="pro_item${fir ? " fir" : ""}">
            <dt>
                <a class="pic_box" href="/ke/x-p0099.html" title="${name}"><img src="//ueeshop.ly200-cdn.com/u_file/UPAM/UPAM677/2111/products/04/${hash}.${ext}.240x240.${ext}" alt="${name}" /><span></span></a>
                <div class="view trans"><a href="javascript:;" class="add_cart" data="99" title="${name}">Quick View</a></div>
            </dt>
            <dd class="desc_box">
                <div class="pro_name"><a class="themes_products_title" href="/ke/x-p0099.html" title="${name}">${name}</a></div>
                <div class="pro_price themes_products_price">
                    <em class="currency_data">K.sh</em><span class="price_data" data="24" data-mall-price="24.00" keyid="99">${price}</span>
                </div>
            </dd>
        </dl>`;

const PAGE = (cards: string) => `<html><body>${cards}</body></html>`;

describe("shop card parsers (behavioral)", () => {
  it("extracts price + image from a standard card", () => {
    const html = PAGE(
      CARD("NMN-Duo Release", "584434563a", "png", "24165.00"),
    );
    expect(parseShopPrices(html).get("NMN-Duo Release")).toBe("K.sh 24,165.00");
    expect(parseShopImages(html).get("NMN-Duo Release")).toBe(
      "https://ueeshop.ly200-cdn.com/u_file/UPAM/UPAM677/2111/products/04/584434563a.png",
    );
  });

  it("parses cards with the extra 'fir' class (every 5th card)", () => {
    const html = PAGE(CARD("Cool Roll", "abc123", "jpg", "650.00", true));
    expect(parseShopPrices(html).get("Cool Roll")).toBe("K.sh 650.00");
    expect(parseShopImages(html).has("Cool Roll")).toBe(true);
  });

  it("skips junk rows priced at or below 1.00", () => {
    const html = PAGE(CARD("test only", "dead01", "png", "1.00"));
    expect(parseShopPrices(html).size).toBe(0);
  });

  it("formats thousands separators exactly like the shop (K.sh X,XXX.00)", () => {
    const html = PAGE(CARD("Femicalcium D3", "f83", "png", "5184"));
    expect(parseShopPrices(html).get("Femicalcium D3")).toBe("K.sh 5,184.00");
  });

  it("decodes HTML entities in product names", () => {
    const card = CARD(
      "BF Suma Pure &amp; Broken Ganoderma Spores",
      "0278d3a2d4",
      "jpg",
      "9396.00",
    );
    expect(shopCardName(card)).toBe(
      "BF Suma Pure & Broken Ganoderma Spores",
    );
  });

  it("never mis-attributes nav-menu titles to product cards", () => {
    // A nav menu OUTSIDE any card must produce nothing at all.
    const html = PAGE(
      `<a class="nav_sec_a" href="/ke/immune-booster-c0394" title="Immune Booster">Immune Booster</a>` +
        `<a class="nav_sec_a" title="Heart &amp; Blood Fit">Heart &amp; Blood Fit</a>`,
    );
    expect(parseShopPrices(html).size).toBe(0);
    expect(parseShopImages(html).size).toBe(0);
  });

  it("USD data attributes are never mistaken for the KES price", () => {
    // The span's `data`/`data-mall-price` hold USD (rate ≈135); inner text
    // is KES. A card must read the inner text (135× the USD figure).
    const html = PAGE(CARD("NMN Coffee", "1a6e520291", "jpg", "4050.00"));
    expect(parseShopPrices(html).get("NMN Coffee")).toBe("K.sh 4,050.00");
    expect(parseShopPrices(html).get("NMN Coffee")).not.toBe("K.sh 30.00");
  });
});

describe("product-mention matcher (instant answer contracts)", () => {
  it("resolves direct product questions to the exact catalog product", () => {
    expect(matchBookProductMentions("what is suma grand")).toEqual([
      "Suma Grand Beauty Set",
    ]);
    expect(matchBookProductMentions("price of gymeffect")).toEqual([
      "GymEffect Tablets",
    ]);
    expect(matchBookProductMentions("how much is x power coffee")).toEqual([
      "Xpower Man Coffee",
    ]);
    expect(matchBookProductMentions("tell me about cerebrain")).toEqual([
      "Cerebrain",
    ]);
  });

  it("symptom-only messages name NO product (no hijack of the condition path)", () => {
    expect(matchBookProductMentions("nina pimples usoni")).toEqual([]);
    expect(matchBookProductMentions("i have constipation")).toEqual([]);
    expect(matchBookProductMentions("good for arthritis?")).toEqual([]);
    expect(matchBookProductMentions("kiharusi ni dawa gani")).toEqual([]);
  });

  it("mixed messages: the named product wins but the condition still matches", () => {
    expect(matchBookProductMentions("ntdiarr for diarrhoea")).toEqual([
      "NTDiarr Pills 50's",
    ]);
    const conds = matchBookConditions("ntdiarr for diarrhoea").filter(
      (c) => c.confidence === "high",
    );
    expect(conds.map((c) => c.en)).toContain("Diarrhoea");
  });
});

describe("instant answer safety parity (source-level)", () => {
  const brain = read("src/convex/engineBrain.ts");

  it("all answer shapes share one signal-driven warning helper", () => {
    expect(brain).toContain("function signalSuffix(signals: EngineSignals)");
    // The mention path and the condition path both call it.
    expect(brain).toContain("mOut += signalSuffix(signals);");
    expect(brain).toContain("out += signalSuffix(signals);");
    // The old divergent duplication is gone.
    expect(brain).not.toContain('if (mentionsPregnancy) out += "');
  });

  it("the SAFETY QUESTION shape is answered FIRST and never leads with I recommend", () => {
    const start = brain.indexOf("── A. SAFETY QUESTION FIRST");
    const block = brain.slice(start, brain.indexOf("── B. DIRECT PRODUCT QUESTION", start));
    expect(block).toContain("Safety first");
    expect(block).toContain("confirm with a doctor or clinic");
    expect(block).not.toContain('"I recommend:\\n"');
  });

  it("product answers print the price or an honest deferral — never a placeholder", () => {
    const start = brain.indexOf("── B. DIRECT PRODUCT QUESTION");
    const end = brain.indexOf("── C. BOOK CONDITION", start);
    const block = brain.slice(start, end);
    expect(block).toContain("${priceLine(p)}");
    // The deferral wording lives in the shared priceLine helper.
    expect(brain).toContain("I'll confirm the current price for you right away");
    expect(block).not.toContain("Contact for pricing");
  });
});
