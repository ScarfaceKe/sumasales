import { useEffect } from "react";

/**
 * ONE PLACE FOR PUBLIC PAGE SEO.
 *
 * The app is a static Vite SPA, so every route used to arrive with the same
 * "Sumasales AI Assistant" title and description. Search engines could render
 * the React page, but social crawlers and non-JS crawlers only saw the generic
 * shell. These builders are shared by the browser head manager and the
 * build-time snapshot generator, so a store, product and offer page all carry
 * the same title, description, canonical URL and structured data.
 */
export const SEO_ORIGIN = "https://sumasales.co.ke";
export const DEFAULT_SEO_IMAGE = `${SEO_ORIGIN}/og-image.png`;
const SEO_SCRIPT_ID = "sumasales-page-seo";
const SEO_CANONICAL_ID = "sumasales-page-canonical";

export type SeoProduct = {
  _id?: string;
  name: string;
  description?: string;
  category?: string;
  price?: string | null;
  benefits?: string[];
  imageUrl?: string | null;
  officialPhotoUrl?: string | null;
  officialPhotoUrl2?: string | null;
  activeOfficialPhoto?: string | null;
};

export type StoreSeoInput = {
  storeName: string;
  storeSlug: string;
  businessName?: string | null;
  storeDescription?: string | null;
  location?: string | null;
  orderWhatsappDigits?: string | null;
  // The public Google Business Profile sharing/listing URL, or its place ID.
  // Either one can be saved; the URL wins when both are present.
  googleBusinessUrl?: string | null;
  googlePlaceId?: string | null;
  products?: SeoProduct[];
};

export type DirectorySeoStore = {
  storeSlug: string;
  storeName: string;
  location?: string | null;
  productCount?: number;
};

export const INFO_PAGE_SEO: Record<
  "/privacy" | "/terms" | "/accessibility" | "/data-deletion",
  { title: string; description: string }
> = {
  "/privacy": {
    title: "Privacy Policy — How Sumasales Handles Your Data",
    description:
      "How Sumasales collects, uses, shares and protects personal data for distributors and buyers under Kenya's Data Protection Act, 2019.",
  },
  "/terms": {
    title: "Terms of Service — Sumasales AI Assistant",
    description:
      "The terms for using Sumasales AI Assistant, including accounts, trials, subscriptions and BF Suma marketing rules.",
  },
  "/accessibility": {
    title: "Accessibility Statement — Sumasales",
    description:
      "Sumasales' accessibility commitments, keyboard navigation, screen-reader support and how to report a barrier.",
  },
  "/data-deletion": {
    title: "Data Deletion Request — Sumasales",
    description:
      "How to request deletion of your Sumasales account or Facebook data, and what happens after you submit a request.",
  },
};

export type InfoPagePath = keyof typeof INFO_PAGE_SEO;

export type CampaignSeoInput = {
  code: string;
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
  faq?: Array<{ question: string; answer: string }>;
};

export type PageSeo = {
  title: string;
  description: string;
  canonicalPath: string;
  image?: string;
  type?: "website" | "product";
  jsonLd?: Record<string, unknown>[];
};

export type StoreFaq = { question: string; answer: string };

function tidy(value: unknown, max = 300): string {
  const text = String(value ?? "").replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(1, max - 1));
  const lastSpace = cut.lastIndexOf(" ");
  return `${cut.slice(0, lastSpace > 40 ? lastSpace : cut.length).trim()}…`;
}

export function absoluteUrl(pathOrUrl?: string | null): string | undefined {
  const value = String(pathOrUrl ?? "").trim();
  if (!value) return undefined;
  if (/^https?:\/\//i.test(value)) return value;
  return `${SEO_ORIGIN}${value.startsWith("/") ? value : `/${value}`}`;
}

export function canonicalUrl(path: string): string {
  return `${SEO_ORIGIN}${path.startsWith("/") ? path : `/${path}`}`;
}

function priceValue(price?: string | null): string | null {
  // "K.sh 5,184.00" must become 5184, not 0.5184: the dot in the currency
  // prefix is not a decimal point. Read the first complete number instead.
  const match = String(price ?? "")
    .replace(/,/g, "")
    .match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const value = Number.parseFloat(match[0]);
  return Number.isFinite(value) ? String(value) : null;
}

function phoneE164(digits?: string | null): string | undefined {
  const raw = String(digits ?? "").replace(/[^0-9+]/g, "");
  if (!raw) return undefined;
  if (raw.startsWith("+")) return raw;
  if (raw.startsWith("0")) return `+254${raw.slice(1)}`;
  if (raw.startsWith("254")) return `+${raw}`;
  return `+${raw}`;
}

export function productImage(product: SeoProduct): string | undefined {
  const active =
    product.activeOfficialPhoto === "2"
      ? product.officialPhotoUrl2
      : product.officialPhotoUrl;
  return absoluteUrl(
    active || product.officialPhotoUrl || product.officialPhotoUrl2 || product.imageUrl,
  );
}

function cityFromLocation(location?: string | null): string | undefined {
  return tidy(location, 120).split(",")[0]?.trim() || undefined;
}

function countryFromLocation(location?: string | null): string {
  const parts = tidy(location, 160)
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 1 ? parts[parts.length - 1] : "Kenya";
}

export function googleBusinessListingUrl(
  store: Pick<StoreSeoInput, "googleBusinessUrl" | "googlePlaceId">,
): string | undefined {
  const savedUrl = tidy(store.googleBusinessUrl, 500);
  if (/^https?:\/\//i.test(savedUrl)) return savedUrl;

  const placeId = tidy(store.googlePlaceId, 300);
  if (!placeId) return undefined;
  // A CID is also a valid listing identifier (the numeric value in
  // maps.google.com/?cid=...). Check it before the place-ID pattern, which
  // would otherwise accept an all-digit CID as a place ID.
  if (/^\d{10,}$/.test(placeId)) {
    return `https://maps.google.com/?cid=${placeId}`;
  }
  if (/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) {
    return `https://www.google.com/maps/place/?q=place_id:${encodeURIComponent(placeId)}`;
  }
  return undefined;
}

export function mapsUrl(
  store: Pick<
    StoreSeoInput,
    "businessName" | "storeName" | "location" | "googleBusinessUrl" | "googlePlaceId"
  >,
): string | undefined {
  // A real listing is more useful to a buyer than a search results page, so
  // use it for "Find us on Google" whenever the owner has saved one.
  const listing = googleBusinessListingUrl(store);
  if (listing) return listing;

  const name = tidy(store.businessName || store.storeName, 120);
  const location = tidy(store.location, 160);
  if (!name) return undefined;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    [name, location || "Kenya"].filter(Boolean).join(" "),
  )}`;
}

export function storeFaqs(store: StoreSeoInput): StoreFaq[] {
  const name = tidy(store.businessName || store.storeName, 100);
  const city = cityFromLocation(store.location);
  return [
    {
      question: `Are the BF Suma products from ${name} genuine?`,
      answer:
        "The shop sells products from the BF Suma catalogue and can share batch and expiry details before you order. Ask directly on WhatsApp if you need to verify a specific product.",
    },
    {
      question: `How do I order from ${name}?`,
      answer:
        "Tap Order Now on a product to open a WhatsApp chat with the shop. Confirm the current price, delivery details and payment method in that chat before you pay.",
    },
    {
      question: city
        ? `Does ${name} deliver outside ${city}?`
        : `Can ${name} deliver to my area?`,
      answer:
        "Delivery options, fees and timelines are confirmed directly with the shop on WhatsApp. Ask before you order so you know what is available for your location.",
    },
    {
      question: "Can I pay on delivery?",
      answer:
        "Payment and delivery terms are confirmed directly with the shop on WhatsApp. Ask before dispatch so both sides agree on the same arrangement.",
    },
  ];
}

function breadcrumb(items: Array<{ name: string; path: string }>): Record<string, unknown> {
  return {
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: canonicalUrl(item.path),
    })),
  };
}

function faqPage(faqs: StoreFaq[]): Record<string, unknown> | null {
  if (faqs.length === 0) return null;
  return {
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: { "@type": "Answer", text: faq.answer },
    })),
  };
}

export function buildStoreSeo(store: StoreSeoInput): PageSeo {
  const products = store.products ?? [];
  const name = tidy(store.businessName || store.storeName, 100);
  const city = cityFromLocation(store.location);
  const location = tidy(store.location, 160);
  const storeUrl = `/store/${encodeURIComponent(store.storeSlug)}`;
  const canonical = canonicalUrl(storeUrl);
  const faqs = storeFaqs(store);
  const googleListing = googleBusinessListingUrl(store);
  const images = products.map(productImage).filter(Boolean) as string[];
  const image = images[0] || DEFAULT_SEO_IMAGE;
  const title = `${name} — Genuine BF Suma${city ? ` in ${city}` : " in Kenya"}`;
  const description = tidy(
    store.storeDescription ||
      `Shop ${products.length || "genuine"} BF Suma products from ${name}${
        location ? ` in ${location}` : ""
      }. Pay on delivery and order on WhatsApp.`,
    160,
  );

  const offers = products
    .map((product) => ({ product, price: priceValue(product.price) }))
    .filter((row): row is { product: SeoProduct; price: string } => Boolean(row.price))
    .slice(0, 12)
    .map(({ product, price }) => ({
      "@type": "Offer",
      priceCurrency: "KES",
      price,
      itemOffered: {
        "@type": "Product",
        name: product.name,
        category: product.category || "BF Suma",
      },
    }));

  const storeSchema: Record<string, unknown> = {
    "@type": "Store",
    "@id": `${canonical}#store`,
    name,
    alternateName: name !== store.storeName ? store.storeName : undefined,
    url: canonical,
    description,
    image,
    telephone: phoneE164(store.orderWhatsappDigits),
    priceRange: "KES",
    address: city
      ? {
          "@type": "PostalAddress",
          addressLocality: city,
          addressCountry: countryFromLocation(store.location),
        }
      : undefined,
    areaServed: location || "Kenya",
    hasMap: mapsUrl(store),
    sameAs: googleListing ? [googleListing] : undefined,
    ...(offers.length > 0
      ? {
          hasOfferCatalog: {
            "@type": "OfferCatalog",
            name: "BF Suma products",
            itemListElement: offers,
          },
        }
      : {}),
  };

  const itemList: Record<string, unknown> = {
    "@type": "ItemList",
    name: `BF Suma products from ${name}`,
    numberOfItems: products.length,
    itemListElement: products.slice(0, 20).map((product, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: product.name,
      url: product._id ? canonicalUrl(`/product/${encodeURIComponent(product._id)}`) : undefined,
    })),
  };

  return {
    title,
    description,
    canonicalPath: storeUrl,
    image,
    type: "website",
    jsonLd: [
      storeSchema,
      itemList,
      breadcrumb([
        { name: "Home", path: "/" },
        { name: "BF Suma shops", path: "/shops" },
        { name, path: storeUrl },
      ]),
      ...(faqPage(faqs) ? [faqPage(faqs) as Record<string, unknown>] : []),
    ],
  };
}

export function buildCatalogSeo(products: SeoProduct[]): PageSeo {
  const canonicalPath = "/shop";
  const canonical = canonicalUrl(canonicalPath);
  const count = products.length;
  const title = "BF Suma Products in Kenya — Genuine Supplement Catalogue | Sumasales";
  const description = tidy(
    `Browse ${count || "genuine"} BF Suma supplements in Kenya, from immune boosters to skin care. Compare categories and ask a real distributor on WhatsApp.`,
    160,
  );
  const image = (products[0] && productImage(products[0])) || DEFAULT_SEO_IMAGE;

  return {
    title,
    description,
    canonicalPath,
    image,
    type: "website",
    jsonLd: [
      {
        "@type": "CollectionPage",
        "@id": `${canonical}#collection`,
        name: title,
        description,
        url: canonical,
        isPartOf: { "@type": "WebSite", name: "Sumasales", url: SEO_ORIGIN },
      },
      {
        "@type": "ItemList",
        name: "BF Suma product catalogue",
        numberOfItems: count,
        itemListElement: products.slice(0, 24).map((product, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: product.name,
          url: product._id ? canonicalUrl(`/product/${encodeURIComponent(product._id)}`) : undefined,
        })),
      },
      breadcrumb([
        { name: "Home", path: "/" },
        { name: "BF Suma catalogue", path: canonicalPath },
      ]),
    ],
  };
}

export function buildShopDirectorySeo(stores: DirectorySeoStore[]): PageSeo {
  const canonicalPath = "/shops";
  const canonical = canonicalUrl(canonicalPath);
  const count = stores.length;
  const title = "BF Suma Shops in Kenya & East Africa — Find a Distributor | Sumasales";
  const description = tidy(
    `Browse ${count || "genuine"} BF Suma shops in Kenya and East Africa. Open a real distributor storefront and chat directly on WhatsApp.`,
    160,
  );

  return {
    title,
    description,
    canonicalPath,
    image: DEFAULT_SEO_IMAGE,
    type: "website",
    jsonLd: [
      {
        "@type": "CollectionPage",
        "@id": `${canonical}#directory`,
        name: title,
        description,
        url: canonical,
        isPartOf: { "@type": "WebSite", name: "Sumasales", url: SEO_ORIGIN },
      },
      {
        "@type": "ItemList",
        name: "BF Suma shop directory",
        numberOfItems: count,
        itemListElement: stores.slice(0, 30).map((store, index) => ({
          "@type": "ListItem",
          position: index + 1,
          name: store.storeName,
          url: canonicalUrl(`/store/${encodeURIComponent(store.storeSlug)}`),
        })),
      },
      breadcrumb([
        { name: "Home", path: "/" },
        { name: "BF Suma shops", path: canonicalPath },
      ]),
    ],
  };
}

export function buildInfoPageSeo(path: InfoPagePath): PageSeo {
  const meta = INFO_PAGE_SEO[path];
  const canonical = canonicalUrl(path);
  return {
    title: meta.title,
    description: meta.description,
    canonicalPath: path,
    type: "website",
    jsonLd: [
      {
        "@type": "WebPage",
        "@id": `${canonical}#webpage`,
        name: meta.title,
        description: meta.description,
        url: canonical,
        isPartOf: { "@type": "WebSite", name: "Sumasales", url: SEO_ORIGIN },
      },
      breadcrumb([
        { name: "Home", path: "/" },
        { name: meta.title, path },
      ]),
    ],
  };
}

export function buildProductSeo(product: SeoProduct): PageSeo {
  const canonicalPath = `/product/${encodeURIComponent(product._id ?? "")}`;
  const canonical = canonicalUrl(canonicalPath);
  const image = productImage(product) || DEFAULT_SEO_IMAGE;
  const description = tidy(
    product.description ||
      `${product.name} from BF Suma. Ask the seller for the current price and delivery details.`,
    160,
  );
  const title = `Buy ${product.name}${product.price ? ` — ${product.price}` : ""} | Genuine BF Suma`;
  const price = priceValue(product.price);

  return {
    title,
    description,
    canonicalPath,
    image,
    type: "product",
    jsonLd: [
      {
        "@type": "Product",
        "@id": `${canonical}#product`,
        name: product.name,
        description: product.description || description,
        category: product.category || "BF Suma",
        image,
        brand: { "@type": "Brand", name: "BF Suma" },
        url: canonical,
        ...(price
          ? {
              offers: {
                "@type": "Offer",
                url: canonical,
                priceCurrency: "KES",
                price,
                availability: "https://schema.org/InStock",
              },
            }
          : {}),
      },
      breadcrumb([
        { name: "Home", path: "/" },
        { name: "Shop", path: "/shop" },
        { name: product.name, path: canonicalPath },
      ]),
    ],
  };
}

export function buildCampaignSeo(campaign: CampaignSeoInput): PageSeo {
  const canonicalPath = `/g/${encodeURIComponent(campaign.code)}`;
  const canonical = canonicalUrl(canonicalPath);
  const storePath = `/store/${encodeURIComponent(campaign.storeSlug)}`;
  const image = absoluteUrl(campaign.product.imageUrl) || DEFAULT_SEO_IMAGE;
  const title = `${campaign.headline} — ${campaign.storeBusinessName || campaign.storeName}`;
  const location = tidy(campaign.storeLocation, 120);
  // The generated subheadline can end with its own CTA. Keep the first
  // sentence so the search snippet ends on the product benefit instead of
  // an ellipsis in the middle of "Chat with us...".
  const lead = tidy(
    campaign.subheadline.split(/(?<=[.!?])\s+/)[0] || campaign.subheadline,
    140,
  );
  const description = tidy(
    `${campaign.product.name} from ${campaign.storeBusinessName || campaign.storeName}${
      location ? ` in ${location}` : ""
    }. ${lead}`,
    170,
  );
  const price = priceValue(campaign.product.price);
  const faqs = (campaign.faq ?? []).slice(0, 6);

  return {
    title,
    description,
    canonicalPath,
    image,
    type: "product",
    jsonLd: [
      {
        "@type": "Product",
        "@id": `${canonical}#product`,
        name: campaign.product.name,
        description: campaign.product.description || campaign.subheadline,
        category: campaign.product.category || "BF Suma",
        image,
        brand: { "@type": "Brand", name: "BF Suma" },
        url: canonical,
        ...(price
          ? {
              offers: {
                "@type": "Offer",
                url: canonical,
                priceCurrency: "KES",
                price,
                availability: "https://schema.org/InStock",
                seller: { "@type": "Organization", name: campaign.storeName },
              },
            }
          : {}),
      },
      ...(faqPage(faqs) ? [faqPage(faqs) as Record<string, unknown>] : []),
      breadcrumb([
        { name: "Home", path: "/" },
        { name: campaign.storeBusinessName || campaign.storeName, path: storePath },
        { name: campaign.headline, path: canonicalPath },
      ]),
    ],
  };
}

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function jsonLdDocument(seo: PageSeo): string {
  if (!seo.jsonLd || seo.jsonLd.length === 0) return "";
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": seo.jsonLd });
  return `<script type="application/ld+json" id="${SEO_SCRIPT_ID}">${json.replace(/</g, "\\u003c")}</script>`;
}

export function renderSeoHead(seo: PageSeo): string {
  const canonical = canonicalUrl(seo.canonicalPath);
  const image = absoluteUrl(seo.image) || DEFAULT_SEO_IMAGE;
  const type = seo.type === "product" ? "product" : "website";
  return [
    `<title>${escapeHtml(seo.title)}</title>`,
    `<meta name="description" content="${escapeHtml(seo.description)}" />`,
    `<meta name="robots" content="index,follow,max-image-preview:large" />`,
    `<link rel="canonical" id="${SEO_CANONICAL_ID}" href="${escapeHtml(canonical)}" />`,
    `<meta property="og:type" content="${type}" />`,
    `<meta property="og:site_name" content="Sumasales" />`,
    `<meta property="og:locale" content="en_KE" />`,
    `<meta property="og:title" content="${escapeHtml(seo.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(seo.description)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:alt" content="${escapeHtml(seo.title)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<meta name="twitter:title" content="${escapeHtml(seo.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(seo.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
    jsonLdDocument(seo),
  ].join("\n  ");
}

/** Replace the generic shell metadata with one page's resolved metadata. */
export function injectSeoIntoHtml(html: string, seo: PageSeo): string {
  const close = html.indexOf("</head>");
  if (close === -1) return html;
  let head = html.slice(0, close);
  head = head
    .replace(/<title>[\s\S]*?<\/title>/gi, "")
    .replace(
      /<meta\s+(?:name|property)="(?:description|robots|og:[^"]+|twitter:[^"]+)"[^>]*\/?>/gi,
      "",
    )
    .replace(/<link\s+[^>]*rel="canonical"[^>]*\/?>/gi, "")
    .replace(
      new RegExp(`<script\\s+[^>]*id="${SEO_SCRIPT_ID}"[^>]*>[\\s\\S]*?<\\/script>`, "gi"),
      "",
    );
  return `${head}  ${renderSeoHead(seo)}\n</head>${html.slice(close + "</head>".length)}`;
}

type MetaTarget = { attr: "name" | "property"; key: string };

const META_TARGETS: MetaTarget[] = [
  { attr: "name", key: "description" },
  { attr: "name", key: "robots" },
  { attr: "property", key: "og:type" },
  { attr: "property", key: "og:site_name" },
  { attr: "property", key: "og:locale" },
  { attr: "property", key: "og:title" },
  { attr: "property", key: "og:description" },
  { attr: "property", key: "og:url" },
  { attr: "property", key: "og:image" },
  { attr: "property", key: "og:image:alt" },
  { attr: "property", key: "og:image:width" },
  { attr: "property", key: "og:image:height" },
  { attr: "name", key: "twitter:card" },
  { attr: "name", key: "twitter:title" },
  { attr: "name", key: "twitter:description" },
  { attr: "name", key: "twitter:image" },
];

/**
 * Client-side head updates keep the browser tab and SPA navigation correct.
 * The build-time snapshots are what non-JS crawlers see on first load; this
 * hook keeps everything consistent after React Router navigations.
 */
export function usePageSeo(seo: PageSeo | null): void {
  const serialized = seo ? JSON.stringify(seo) : "";
  useEffect(() => {
    if (!serialized || typeof document === "undefined") return;
    const page: PageSeo = JSON.parse(serialized);
    const canonical = canonicalUrl(page.canonicalPath);
    const image = absoluteUrl(page.image) || DEFAULT_SEO_IMAGE;
    const previousTitle = document.title;
    const previousMeta = new Map<string, string | null>();
    const createdMeta = new Set<string>();

    function selectorFor(target: MetaTarget): string {
      return `meta[${target.attr}="${target.key}"]`;
    }

    function setMeta(target: MetaTarget, content: string): void {
      let element = document.head.querySelector(selectorFor(target)) as
        | HTMLMetaElement
        | null;
      if (!element) {
        element = document.createElement("meta");
        element.setAttribute(target.attr, target.key);
        document.head.appendChild(element);
        createdMeta.add(`${target.attr}:${target.key}`);
      }
      element.setAttribute("content", content);
    }

    for (const target of META_TARGETS) {
      const element = document.head.querySelector(selectorFor(target)) as
        | HTMLMetaElement
        | null;
      previousMeta.set(`${target.attr}:${target.key}`, element?.getAttribute("content") ?? null);
    }

    document.title = page.title;
    setMeta(META_TARGETS[0], page.description);
    setMeta(META_TARGETS[1], "index,follow,max-image-preview:large");
    setMeta(META_TARGETS[2], page.type === "product" ? "product" : "website");
    setMeta(META_TARGETS[3], "Sumasales");
    setMeta(META_TARGETS[4], "en_KE");
    setMeta(META_TARGETS[5], page.title);
    setMeta(META_TARGETS[6], page.description);
    setMeta(META_TARGETS[7], canonical);
    setMeta(META_TARGETS[8], image);
    setMeta(META_TARGETS[9], page.title);
    setMeta(META_TARGETS[10], "1200");
    setMeta(META_TARGETS[11], "630");
    setMeta(META_TARGETS[12], "summary_large_image");
    setMeta(META_TARGETS[13], page.title);
    setMeta(META_TARGETS[14], page.description);
    setMeta(META_TARGETS[15], image);

    let canonicalLink = document.head.querySelector(
      `link#${SEO_CANONICAL_ID}`,
    ) as HTMLLinkElement | null;
    if (!canonicalLink) {
      // The static shell already has the homepage canonical. Reuse it instead
      // of appending a second canonical tag when React mounts a page directly.
      canonicalLink = document.head.querySelector('link[rel="canonical"]');
      if (canonicalLink) canonicalLink.id = SEO_CANONICAL_ID;
    }
    if (!canonicalLink) {
      canonicalLink = document.createElement("link");
      canonicalLink.id = SEO_CANONICAL_ID;
      canonicalLink.rel = "canonical";
      document.head.appendChild(canonicalLink);
    }
    const previousCanonical = canonicalLink.getAttribute("href");
    canonicalLink.setAttribute("href", canonical);

    let script = document.getElementById(SEO_SCRIPT_ID) as HTMLScriptElement | null;
    const previousJsonLd = script?.textContent ?? null;
    if (page.jsonLd && page.jsonLd.length > 0) {
      if (!script) {
        script = document.createElement("script");
        script.type = "application/ld+json";
        script.id = SEO_SCRIPT_ID;
        document.head.appendChild(script);
      }
      script.textContent = JSON.stringify({
        "@context": "https://schema.org",
        "@graph": page.jsonLd,
      });
    } else if (script) {
      script.remove();
    }

    return () => {
      document.title = previousTitle;
      for (const target of META_TARGETS) {
        const key = `${target.attr}:${target.key}`;
        const previous = previousMeta.get(key) ?? null;
        const element = document.head.querySelector(selectorFor(target)) as
          | HTMLMetaElement
          | null;
        if (previous === null) {
          if (createdMeta.has(key)) element?.remove();
          else if (element) element.setAttribute("content", "");
        } else {
          element?.setAttribute("content", previous);
        }
      }
      if (previousCanonical === null) canonicalLink?.remove();
      else canonicalLink?.setAttribute("href", previousCanonical);
      if (script) {
        if (previousJsonLd === null) script.remove();
        else script.textContent = previousJsonLd;
      }
    };
  }, [serialized]);
}
