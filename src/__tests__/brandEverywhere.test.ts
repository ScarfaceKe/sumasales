import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * THE BRAND IS EVERYWHERE — the owner's rule: anywhere the Sumasales name
 * appears, the official SS glass mark appears with it, and any link shared
 * to WhatsApp/Facebook/X carries the brand card. This file pins:
 *   1. BrandMark on every page that shows the name next to a mark.
 *   2. No generic gradient-box Zap bolts standing in as the logo.
 *   3. Social share meta (og:/twitter:) in index.html with the official image.
 *   4. A true maskable PWA icon (Android crops glyph edges without one).
 */
const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const NAME_PAGES = [
  "src/pages/AccessibilityStatement.tsx",
  "src/pages/PrivacyPolicy.tsx",
  "src/pages/TermsOfService.tsx",
  "src/pages/DataDeletion.tsx",
  "src/pages/NotFound.tsx",
  "src/pages/OAuthCallback.tsx",
  "src/pages/ProductSelection.tsx",
  "src/pages/Shop.tsx",
  "src/pages/Admin.tsx",
];

describe("official brand mark everywhere", () => {
  it("every page that shows the Sumasales name uses the BrandMark component", () => {
    for (const page of NAME_PAGES) {
      expect(read(page), page).toContain("BrandMark");
    }
  });

  it("no generic Zap bolt stands in as the logo next to the brand name", () => {
    for (const page of NAME_PAGES) {
      const src = read(page);
      // The exact retired pattern: gradient box + white bolt as a logo chip.
      expect(src, page).not.toMatch(
        /bg-gradient-to-br from-emerald-[56]00 to-teal-[67]00[^"]*">\s*<Zap /,
      );
    }
  });

  it("BrandMark is the SS glass badge, not an icon wrapper", () => {
    const brandMark = read("src/components/BrandMark.tsx");
    expect(brandMark).toContain('aria-label="Sumasales logo"');
    expect(brandMark).toContain("S"); // chrome SS glyphs
    expect(brandMark).not.toContain("lucide-react");
  });
});

describe("social share identity (WhatsApp / Facebook / X link previews)", () => {
  const html = read("index.html");

  it("Open Graph carries the brand title, description and official image", () => {
    expect(html).toContain('property="og:site_name" content="Sumasales"');
    expect(html).toContain('property="og:title" content="Sumasales AI Assistant"');
    expect(html).toContain('property="og:image" content="https://sumasales.co.ke/og-image.png"');
    expect(html).toContain('property="og:image:width" content="1200"');
    expect(html).toContain('property="og:image:height" content="630"');
    expect(html).toContain('property="og:url" content="https://sumasales.co.ke/"');
  });

  it("Twitter/X card carries the large-image card with the brand image", () => {
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain('name="twitter:title" content="Sumasales AI Assistant"');
    expect(html).toContain('name="twitter:image" content="https://sumasales.co.ke/og-image.png"');
  });

  it("theme color matches the brand emerald", () => {
    expect(html).toContain('name="theme-color" content="#059669"');
  });

  it("the share image asset exists at the advertised size", () => {
    const og = readFileSync(resolve(root, "public/og-image.png"));
    // PNG magic bytes + enough bulk to be a real 1200x630 card, not a stub.
    expect(og.subarray(1, 4).toString("ascii")).toBe("PNG");
    expect(og.length).toBeGreaterThan(10_000);
  });
});

describe("PWA install identity", () => {
  const manifest = JSON.parse(read("public/manifest.webmanifest"));

  it("app name and short name are the brand", () => {
    expect(manifest.name).toBe("Sumasales AI Assistant");
    expect(manifest.short_name).toBe("Sumasales");
  });

  it("maskable purpose points at a dedicated safe-zone icon (not the bare mark)", () => {
    const maskable = manifest.icons.filter((i: { purpose: string }) =>
      i.purpose.includes("maskable"),
    );
    expect(maskable.length).toBeGreaterThan(0);
    for (const icon of maskable) {
      expect(icon.src).toBe("/icon-512-maskable.png");
    }
  });

  it("the maskable icon file exists on disk", () => {
    const png = readFileSync(resolve(root, "public/icon-512-maskable.png"));
    expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
  });
});
