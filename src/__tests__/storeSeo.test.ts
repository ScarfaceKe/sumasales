/**
 * PUBLIC PAGE SEO — the storefront, product and approved offer pages must
 * describe the actual page to a crawler that never runs React. These tests
 * pin the local NAP data, canonical URL, product price parsing and the
 * head-replacement used by the build-time snapshots.
 */
import { describe, expect, it } from "vitest";
import { renderHook } from "@testing-library/react";
import {
  buildCampaignSeo,
  buildCatalogSeo,
  buildInfoPageSeo,
  buildProductSeo,
  buildShopDirectorySeo,
  buildStoreSeo,
  injectSeoIntoHtml,
  storeFaqs,
  usePageSeo,
} from "../lib/seo";

const product = {
  _id: "ms70fmcv45cazj6197sf3k4yrh8f9dpe",
  name: "GymEffect Tablets",
  category: "BF Suma",
  description:
    "Designed for management and control of blood sugar with Gymnema Sylvestris and Chromium.",
  price: "K.sh 1,500.00",
  benefits: ["Blood sugar management"],
  imageUrl: "https://cdn.example.com/gymeffect.jpg",
};

const store = {
  storeName: "tomdaktari",
  storeSlug: "tomdaktari",
  businessName: "Tom Daktari Shop",
  storeDescription:
    "Genuine BF Suma supplements from Tom Daktari Shop in Kitengela, Kenya. Order on WhatsApp and confirm delivery and payment with the shop.",
  location: "Kitengela, Kenya",
  orderWhatsappDigits: "254701946682",
  products: [
    product,
    {
      _id: "ms744nev37ck6sz05mzahj4fjh8f857n",
      name: "Calcium & Vitamin D3 Milk Tablet",
      category: "BF Suma",
      description: "Bone and immunity support.",
      price: "K.sh 5,184.00",
      benefits: [],
    },
  ],
};

describe("store SEO", () => {
  it("uses the profile business name, town, phone and catalogue as local-business data", () => {
    const seo = buildStoreSeo(store);
    expect(seo.title).toContain("Tom Daktari Shop");
    expect(seo.title).toContain("Kitengela");
    expect(seo.canonicalPath).toBe("/store/tomdaktari");

    const graph = seo.jsonLd ?? [];
    const local = graph.find((node) => node["@type"] === "Store") as Record<string, any>;
    expect(local).toBeTruthy();
    expect(local.name).toBe("Tom Daktari Shop");
    expect(local.telephone).toBe("+254701946682");
    expect(local.address.addressLocality).toBe("Kitengela");
    expect(local.address.addressCountry).toBe("Kenya");
    expect(local.hasMap).toContain("Tom%20Daktari%20Shop");
    // A currency prefix must never turn K.sh 5,184.00 into 0.5184.
    expect(JSON.stringify(graph)).toContain('"price":"5184"');
    expect(JSON.stringify(graph)).not.toContain('"price":"0.5184"');
  });

  it("uses a saved Google Business listing for sameAs and hasMap", () => {
    const listing = "https://g.page/tom-daktari-shop?share";
    const seo = buildStoreSeo({ ...store, googleBusinessUrl: listing });
    const local = (seo.jsonLd ?? []).find(
      (node) => node["@type"] === "Store",
    ) as Record<string, any>;

    expect(local.sameAs).toEqual([listing]);
    expect(local.hasMap).toBe(listing);
  });

  it("builds a Maps listing URL from a saved Google place ID", () => {
    const placeId = "ChIJ1234567890abcdef";
    const expected = `https://www.google.com/maps/place/?q=place_id:${placeId}`;
    const seo = buildStoreSeo({ ...store, googlePlaceId: placeId });
    const local = (seo.jsonLd ?? []).find(
      (node) => node["@type"] === "Store",
    ) as Record<string, any>;

    expect(local.sameAs).toEqual([expected]);
    expect(local.hasMap).toBe(expected);
  });

  it("builds a Maps URL from a saved Google CID", () => {
    const cid = "12345678901234567890";
    const expected = `https://maps.google.com/?cid=${cid}`;
    const seo = buildStoreSeo({ ...store, googlePlaceId: cid });
    const local = (seo.jsonLd ?? []).find(
      (node) => node["@type"] === "Store",
    ) as Record<string, any>;

    expect(local.sameAs).toEqual([expected]);
    expect(local.hasMap).toBe(expected);
  });

  it("has visible, truthful buyer FAQs for the local shop", () => {
    const faqs = storeFaqs(store);
    expect(faqs).toHaveLength(4);
    expect(faqs.some((faq) => faq.question.includes("deliver outside Kitengela"))).toBe(true);
    expect(faqs.every((faq) => faq.answer.length > 20)).toBe(true);
  });
});

describe("catalogue and directory SEO", () => {
  it("gives /shop its own canonical and product ItemList", () => {
    const seo = buildCatalogSeo([product]);
    expect(seo.canonicalPath).toBe("/shop");
    expect(seo.title).toContain("BF Suma");
    expect(JSON.stringify(seo.jsonLd)).toContain('"@type":"ItemList"');
    expect(JSON.stringify(seo.jsonLd)).toContain("/product/ms70fmcv45cazj6197sf3k4yrh8f9dpe");
  });

  it("gives /shops its own canonical and store links", () => {
    const seo = buildShopDirectorySeo([
      { storeSlug: "tomdaktari", storeName: "tomdaktari", location: "Kitengela, Kenya" },
    ]);
    expect(seo.canonicalPath).toBe("/shops");
    expect(JSON.stringify(seo.jsonLd)).toContain('/store/tomdaktari');
  });

  it("gives legal pages unique titles and canonicals", () => {
    const privacy = buildInfoPageSeo("/privacy");
    expect(privacy.canonicalPath).toBe("/privacy");
    expect(privacy.title).toContain("Privacy Policy");
    expect(privacy.description).toContain("Data Protection Act");
  });
});

describe("campaign SEO", () => {
  it("uses the shop's business name and canonical offer URL", () => {
    const seo = buildCampaignSeo({
      code: "sg_mw08xck7_8f9dpe_k3gh",
      headline: "Take Control of Your Blood Sugar with GymEffect Tablets",
      subheadline: "Designed for management and control of blood sugar.",
      storeName: "tomdaktari",
      storeBusinessName: "Tom Daktari Shop",
      storeLocation: "Kitengela, Kenya",
      storeSlug: "tomdaktari",
      ownerName: "Bria",
      product,
      faq: [
        { question: "How do I order?", answer: "Message the shop on WhatsApp." },
      ],
    });

    expect(seo.title).toContain("Tom Daktari Shop");
    expect(seo.canonicalPath).toBe("/g/sg_mw08xck7_8f9dpe_k3gh");
    expect(seo.description).toContain("GymEffect Tablets");
    expect(seo.description).toContain("Kitengela");
    expect(JSON.stringify(seo.jsonLd)).toContain('"price":"1500"');
  });
});

describe("product SEO", () => {
  it("names the actual product, price and canonical product URL", () => {
    const seo = buildProductSeo(product);
    expect(seo.title).toContain("GymEffect Tablets");
    expect(seo.title).toContain("K.sh 1,500.00");
    expect(seo.canonicalPath).toBe(`/product/${product._id}`);
    expect(JSON.stringify(seo.jsonLd)).toContain('"price":"1500"');
  });
});

describe("client head manager", () => {
  it("reuses the shell canonical instead of adding a duplicate", () => {
    document.head.innerHTML =
      '<link rel="canonical" href="https://sumasales.co.ke/" />';

    const { unmount } = renderHook(() => usePageSeo(buildStoreSeo(store)));
    const canonicals = document.head.querySelectorAll('link[rel="canonical"]');
    expect(canonicals).toHaveLength(1);
    expect(canonicals[0].getAttribute("href")).toBe(
      "https://sumasales.co.ke/store/tomdaktari",
    );

    unmount();
    expect(
      document.head.querySelector('link[rel="canonical"]')?.getAttribute("href"),
    ).toBe("https://sumasales.co.ke/");
  });
});

describe("build-time head injection", () => {
  it("replaces the generic SPA title, description and canonical with one page's tags", () => {
    const shell = `<!doctype html><html lang="en"><head><meta charset="UTF-8" /><title>Sumasales AI Assistant</title><meta name="description" content="generic" /><link rel="canonical" href="https://sumasales.co.ke/" /><meta property="og:title" content="generic" /><meta property="og:image" content="https://sumasales.co.ke/og-image.png" /></head><body><div id="root"></div></body></html>`;
    const html = injectSeoIntoHtml(shell, buildStoreSeo(store));

    expect(html).toContain("<title>Tom Daktari Shop — Genuine BF Suma in Kitengela</title>");
    expect(html).not.toContain("Sumasales AI Assistant");
    expect(html).not.toContain('content="generic"');
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html).toContain('href="https://sumasales.co.ke/store/tomdaktari"');
    expect(html).toContain('property="og:url" content="https://sumasales.co.ke/store/tomdaktari"');
    expect(html).toContain('id="sumasales-page-seo"');
    expect(html).toContain('"@type":"FAQPage"');
  });
});
