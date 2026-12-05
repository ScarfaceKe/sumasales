import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * BRAND MARK consistency contract — the boot splash (index.html) and the
 * in-app BrandMark component speak the 3D glass language of /logo.svg:
 * emerald glass body, chrome glyphs with a hard sky/ground horizon,
 * diagonal window reflection. Tabs use the simplified /favicon.svg (glass
 * language kept, bold glyphs for legibility at 16–32px) — pinned further
 * down. This file keeps the three from drifting apart silently.
 */
const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const svg = read("public/logo.svg");
const html = read("index.html");
const brandMark = read("src/components/BrandMark.tsx");

describe("BrandMark (SS glass badge) consistency", () => {
  it("BrandMark exists and is used by the app shell surfaces", () => {
    expect(brandMark).toContain("export function BrandMark");
    expect(read("src/pages/Auth.tsx")).toContain("BrandMark");
    expect(read("src/pages/Dashboard.tsx")).toContain("BrandMark");
    expect(read("src/pages/Landing.tsx")).toContain("BrandMark");
    // RouteLoading was deleted — the boot splash is the only loader, and
    // bootSplash.test.ts asserts that directly.
  });

  it("chrome gradient with the hard sky/ground horizon on ALL three surfaces", () => {
    // The horizon pair — bright teal above, dark teal below — is what makes
    // chrome read as metal instead of flat color. Must appear in the SVG,
    // the boot splash, and the component.
    for (const [name, src] of [
      ["logo.svg", svg],
      ["index.html boot badge", html],
      ["BrandMark.tsx", brandMark],
    ] as const) {
      expect(src, name).toContain("#5eead4");
      expect(src, name).toContain("#0f766e");
      expect(src, name).toContain("#134e4a");
    }
  });

  it("glass body: radial top-left light + diagonal window reflection everywhere", () => {
    // Radial light source at the top-left (the glass slab's light).
    expect(svg).toContain("radialGradient");
    expect(html).toContain("radial-gradient(120% 90% at 28% 8%");
    expect(brandMark).toContain("radial-gradient(120%_90%_at_28%_8%");
    // The 115° window-reflection streak.
    expect(svg).toContain('x1="0" y1="0" x2="0" y2="1"'); // gradient def exists
    expect(html).toContain("115deg");
    expect(brandMark).toContain("115deg");
  });

  it("boot splash badge mirrors the component's layer stack", () => {
    // Both must carry: glass body, top sheen, diagonal streak, chrome glyphs.
    expect(html).toContain('id="boot-logo"');
    expect(html).toContain("boot-logo::before"); // sheen
    expect(html).toContain("boot-logo::after"); // diagonal streak
    expect(brandMark).toContain("from-white/30 via-white/6"); // sheen
    expect(brandMark).toContain("bg-[linear-gradient(115deg");
  });

  it("BrandMark renders exactly two glyph spans with the chrome treatment", () => {
    const glyphSpans = brandMark.match(/CHROME_TEXT, CHROME_SHADOW/g) ?? [];
    expect(glyphSpans).toHaveLength(2);
  });

  it("favicon is the SAME mark: glass body + the identical chrome SS bands", () => {
    // ONE logo everywhere: the favicon must carry the same chrome gradient
    // bands (46/52/58% horizon) as BrandMark's CHROME_TEXT and the boot
    // splash glyphs — not a different style.
    const favicon = read("public/favicon.svg");
    expect(favicon).toContain("<svg");
    expect(favicon).toContain("radialGradient"); // glass body light
    expect(favicon).toContain('id="sheen"'); // top-glass sheen
    // Exactly two glyph faces (bloom/specular layers sit beneath/above them).
    expect((favicon.match(/stroke="url\(#glyph\)"/g) ?? []).length).toBe(2);
    for (const band of ["#5eead4", "#0f766e", "#134e4a", "#99f6e4"]) {
      expect(favicon, `chrome band ${band}`).toContain(band);
    }
    expect(html).toContain('rel="icon" type="image/svg+xml" href="/favicon.svg"');
    expect(html).toContain('sizes="32x32" href="/favicon-32.png"');
    expect(html).toContain('href="/apple-touch-icon.png"');
    const manifest = read("public/manifest.webmanifest");
    expect(manifest).toContain("/favicon.svg");
    expect(manifest).toContain("/icon-192.png");
    expect(manifest).toContain("/icon-512.png");
  });

  it("the old black-square logo asset is gone — no second logo may exist", () => {
    // The legacy src/assets/logo.svg (black square with a white S) competed
    // with the glass badge. It was deleted; guard against reintroduction.
    expect(() => read("src/assets/logo.svg")).toThrow();
  });

  it("apple-touch-icon.png exists as a real PNG (iOS ignores SVG icons)", () => {
    const png = readFileSync(resolve(root, "public/apple-touch-icon.png"));
    // PNG magic bytes.
    expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  });
});
