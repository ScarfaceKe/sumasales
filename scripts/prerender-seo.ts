/**
 * BUILD-TIME SEO SNAPSHOTS.
 *
 * Vite emits one index.html. Every public store, product and approved offer
 * therefore used to arrive with the same generic title, description and
 * Open Graph card. This script reads the public Convex data AFTER Vite has
 * built dist/ and writes a small static html snapshot for each public URL.
 * The React app still boots normally; only the crawler-visible head (and a
 * no-JS fallback) is page-specific.
 *
 * It is intentionally best-effort: a Convex/network hiccup must not block a
 * deploy. The current static sitemap remains in place if the fetch fails.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  buildCampaignSeo,
  buildCatalogSeo,
  buildInfoPageSeo,
  buildProductSeo,
  buildShopDirectorySeo,
  buildStoreSeo,
  INFO_PAGE_SEO,
  injectSeoIntoHtml,
  SEO_ORIGIN,
  type InfoPagePath,
  type PageSeo,
  type SeoProduct,
} from "../src/lib/seo";

const CONVEX_URL = "https://calculating-caiman-257.convex.cloud";
const DIST = join(process.cwd(), "dist");

type PublicStoreRow = {
  storeSlug: string;
  storeName: string;
  businessName?: string;
  description?: string;
  location?: string;
};

type PublicStore = PublicStoreRow & {
  storeDescription?: string;
  orderWhatsappDigits?: string | null;
  orderWhatsappUrl?: string | null;
  googleBusinessUrl?: string | null;
  googlePlaceId?: string | null;
  products?: SeoProduct[];
  locked?: boolean;
};

type PublicCampaign = {
  code: string;
  preview?: boolean;
  headline: string;
  subheadline: string;
  storeName: string;
  storeBusinessName?: string | null;
  storeLocation?: string | null;
  storeSlug: string;
  ownerName?: string;
  product: {
    name: string;
    category?: string;
    description?: string;
    price?: string | null;
    imageUrl?: string | null;
  };
  whatsappUrl?: string | null;
  landingBenefits?: string[];
  faq?: Array<{ question: string; answer: string }>;
};

async function convexQuery<T>(path: string, args: Record<string, unknown> = {}): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(`${CONVEX_URL}/api/query`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path, args, format: "json" }),
      });
      if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}`);
      const body = (await response.json()) as { status?: string; value?: T; errorMessage?: string };
      if (body.status !== "success") {
        throw new Error(body.errorMessage || `${path} did not return success`);
      }
      return body.value as T;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  throw lastError;
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeSlug(value: string): boolean {
  return /^[a-z0-9][a-z0-9_-]*$/i.test(value);
}

async function writePage(
  template: string,
  route: string,
  seo: PageSeo,
  fallback: string,
): Promise<void> {
  const html = injectSeoIntoHtml(template, seo).replace(
    "</body>",
    `<noscript>${fallback}</noscript>\n</body>`,
  );
  const file = join(DIST, route.replace(/^\/+/, ""), "index.html");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, html, "utf8");
}

function storeFallback(store: PublicStore): string {
  const name = escapeHtml(store.businessName || store.storeName);
  const location = store.location ? escapeHtml(store.location) : "Kenya";
  const products = (store.products ?? [])
    .slice(0, 8)
    .map((product) => `<li>${escapeHtml(product.name)}</li>`)
    .join("");
  const whatsapp = store.orderWhatsappUrl
    ? `<p><a href="${escapeHtml(store.orderWhatsappUrl)}">Order on WhatsApp</a></p>`
    : "";
  return [
    `<main><h1>${name} — genuine BF Suma in ${location}</h1>`,
    `<p>${escapeHtml(store.storeDescription || `Genuine BF Suma supplements from ${store.businessName || store.storeName}.`)}</p>`,
    products ? `<ul>${products}</ul>` : "",
    whatsapp,
    `</main>`,
  ].join("");
}

function campaignFallback(campaign: PublicCampaign): string {
  const benefits = (campaign.landingBenefits ?? [])
    .slice(0, 4)
    .map((benefit) => `<li>${escapeHtml(benefit)}</li>`)
    .join("");
  return [
    `<main><h1>${escapeHtml(campaign.headline)}</h1>`,
    `<p>${escapeHtml(campaign.subheadline)}</p>`,
    `<p>${escapeHtml(campaign.product.name)} from ${escapeHtml(campaign.storeName)}.</p>`,
    benefits ? `<ul>${benefits}</ul>` : "",
    campaign.whatsappUrl
      ? `<p><a href="${escapeHtml(campaign.whatsappUrl)}">Chat on WhatsApp</a></p>`
      : "",
    `</main>`,
  ].join("");
}

function productFallback(product: SeoProduct): string {
  return [
    `<main><h1>${escapeHtml(product.name)}</h1>`,
    `<p>${escapeHtml(product.description || `${product.name} from BF Suma.`)}</p>`,
    `<p><a href="${SEO_ORIGIN}/shop">Browse genuine BF Suma products</a></p>`,
    `</main>`,
  ].join("");
}

function catalogFallback(products: SeoProduct[]): string {
  const items = products
    .slice(0, 12)
    .map(
      (product) =>
        `<li>${product._id ? `<a href="${SEO_ORIGIN}/product/${encodeURIComponent(product._id)}">${escapeHtml(product.name)}</a>` : escapeHtml(product.name)}</li>`,
    )
    .join("");
  return [
    `<main><h1>BF Suma products in Kenya</h1>`,
    `<p>Browse genuine BF Suma supplements and ask a distributor for the current price, delivery and payment details.</p>`,
    items ? `<ul>${items}</ul>` : "",
    `<p><a href="${SEO_ORIGIN}/shops">Browse distributor shops</a></p>`,
    `</main>`,
  ].join("");
}

function directoryFallback(stores: PublicStoreRow[]): string {
  const items = stores
    .slice(0, 12)
    .map(
      (store) =>
        `<li><a href="${SEO_ORIGIN}/store/${encodeURIComponent(store.storeSlug)}">${escapeHtml(store.businessName || store.storeName)}</a>${store.location ? ` — ${escapeHtml(store.location)}` : ""}</li>`,
    )
    .join("");
  return [
    `<main><h1>Find a BF Suma shop</h1>`,
    `<p>Browse real BF Suma distributor storefronts in Kenya and East Africa, then chat directly on WhatsApp.</p>`,
    items ? `<ul>${items}</ul>` : "",
    `</main>`,
  ].join("");
}

function infoFallback(title: string, description: string): string {
  return [
    `<main><h1>${escapeHtml(title)}</h1>`,
    `<p>${escapeHtml(description)}</p>`,
    `<p><a href="${SEO_ORIGIN}/">Return to Sumasales</a></p>`,
    `</main>`,
  ].join("");
}

function sitemap(pages: Array<{ path: string; priority: string; changefreq: string }>): string {
  const urls = pages
    .map(
      (page) =>
        `  <url><loc>${escapeHtml(`${SEO_ORIGIN}${page.path}`)}</loc><changefreq>${page.changefreq}</changefreq><priority>${page.priority}</priority></url>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

async function main(): Promise<void> {
  const template = await readFile(join(DIST, "index.html"), "utf8");
  let directory: PublicStoreRow[] = [];
  try {
    directory = await convexQuery<PublicStoreRow[]>("storeAI:listPublicStores");
  } catch (error) {
    console.warn("[seo] could not read public stores; keeping the existing static sitemap.", error);
    return;
  }

  const stores: PublicStore[] = [];
  for (const row of directory) {
    if (!safeSlug(row.storeSlug)) continue;
    try {
      const store = await convexQuery<PublicStore | null>("storeAI:getPublicStoreBySlug", {
        slug: row.storeSlug,
      });
      if (!store || store.locked) continue;
      // The directory row remains a useful fallback while an older backend is
      // still live; after deploy the store row carries the same profile data.
      stores.push({
        ...store,
        businessName: store.businessName || row.businessName,
        storeDescription: store.storeDescription || row.description,
        location: store.location || row.location,
        products: store.products ?? [],
      });
    } catch (error) {
      console.warn(`[seo] store ${row.storeSlug} skipped:`, error);
    }
  }

  for (const store of stores) {
    const seo = buildStoreSeo(store);
    const route = `/store/${encodeURIComponent(store.storeSlug)}`;
    await writePage(template, route, seo, storeFallback(store));
    // The /:username route is a real entry point too. Its canonical stays the
    // /store/ URL, so search engines consolidate the duplicate.
    if (safeSlug(store.storeSlug)) {
      await writePage(template, `/${store.storeSlug}`, seo, storeFallback(store));
    }
  }

  const directorySeo = buildShopDirectorySeo(directory);
  await writePage(template, directorySeo.canonicalPath, directorySeo, directoryFallback(directory));

  let products: SeoProduct[] = [];
  try {
    products = await convexQuery<SeoProduct[]>("products:list");
  } catch (error) {
    console.warn("[seo] product snapshots skipped:", error);
  }
  for (const product of products) {
    if (!product._id) continue;
    const seo = buildProductSeo(product);
    await writePage(template, seo.canonicalPath, seo, productFallback(product));
  }

  const catalogSeo = buildCatalogSeo(products);
  await writePage(template, catalogSeo.canonicalPath, catalogSeo, catalogFallback(products));

  let campaigns: PublicCampaign[] = [];
  try {
    const codes = await convexQuery<string[]>("sumaGrowth:listApprovedCampaignCodes");
    for (const code of codes) {
      if (!safeSlug(code)) continue;
      const campaign = await convexQuery<PublicCampaign | null>("sumaGrowth:getPublicCampaign", {
        code,
      });
      if (!campaign || campaign.preview) continue;
      campaigns.push(campaign);
      const seo = buildCampaignSeo(campaign as any);
      await writePage(template, seo.canonicalPath, seo, campaignFallback(campaign));
    }
  } catch (error) {
    console.warn("[seo] campaign snapshots skipped:", error);
  }

  for (const path of Object.keys(INFO_PAGE_SEO) as InfoPagePath[]) {
    const meta = INFO_PAGE_SEO[path];
    await writePage(
      template,
      path,
      buildInfoPageSeo(path),
      infoFallback(meta.title, meta.description),
    );
  }

  const pages = [
    { path: "/", priority: "1.0", changefreq: "weekly" },
    { path: "/shop", priority: "0.9", changefreq: "daily" },
    { path: "/shops", priority: "0.9", changefreq: "daily" },
    ...stores.map((store) => ({
      path: `/store/${encodeURIComponent(store.storeSlug)}`,
      priority: "0.9",
      changefreq: "daily",
    })),
    ...products
      .filter((product) => product._id)
      .map((product) => ({
        path: `/product/${encodeURIComponent(product._id as string)}`,
        priority: "0.7",
        changefreq: "weekly",
      })),
    ...campaigns.map((campaign) => ({
      path: `/g/${encodeURIComponent(campaign.code)}`,
      priority: "0.6",
      changefreq: "weekly",
    })),
    { path: "/privacy", priority: "0.3", changefreq: "yearly" },
    { path: "/terms", priority: "0.3", changefreq: "yearly" },
    { path: "/accessibility", priority: "0.3", changefreq: "yearly" },
    { path: "/data-deletion", priority: "0.2", changefreq: "yearly" },
  ];
  await writeFile(join(DIST, "sitemap.xml"), sitemap(pages), "utf8");

  console.log(
    `[seo] wrote ${stores.length} store, ${products.length} product and ${campaigns.length} campaign snapshots + sitemap`,
  );
}

main().catch((error) => {
  console.warn("[seo] snapshot generation failed; deploy continues with the static shell.", error);
});
