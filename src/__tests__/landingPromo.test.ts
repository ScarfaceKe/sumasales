import { describe, expect, it } from "vitest";
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The promo is the first thing a prospective distributor can watch, and it
 * only works if all three self-hosted assets survive the build. These are
 * wiring contracts: a renamed file, a dropped caption track, or a placeholder
 * binary would otherwise ship silently.
 */
const root = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(root, p));
const readText = (p: string) => readFileSync(resolve(root, p), "utf8");

const landing = readText("src/pages/Landing.tsx");
const video = read("public/promo/sumasales-ai-promo.mp4");
const webm = read("public/promo/sumasales-ai-promo.webm");
const poster = read("public/promo/sumasales-ai-promo-hook.jpg");
const captions = readText("public/promo/sumasales-ai-promo.vtt");

describe("landing page promo", () => {
  it("self-hosts the video, poster, and English captions", () => {
    expect(landing).toContain('id="demo"');
    expect(landing).toContain('poster="/promo/sumasales-ai-promo-hook.jpg"');
    expect(landing).toContain('src="/promo/sumasales-ai-promo.webm"');
    expect(landing).toContain('src="/promo/sumasales-ai-promo.mp4"');
    expect(landing).toContain('src="/promo/sumasales-ai-promo.vtt"');
    expect(landing).toContain('srcLang="en"');
    expect(landing).toMatch(/<track[\s\S]*?default[\s\S]*?\/>/);
    expect(landing).toContain("Illustrative demo");
  });

  it("the hero CTA takes visitors to the demo", () => {
    expect(landing).toContain('document.getElementById("demo")?.scrollIntoView');
  });

  it("ships real media files, not placeholder bytes", () => {
    expect(video.subarray(4, 8).toString("ascii")).toBe("ftyp");
    expect(video.length).toBeGreaterThan(1_000_000);
    // EBML magic: a real WebM fallback for browsers without H.264.
    expect(webm.subarray(0, 4)).toEqual(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
    expect(webm.length).toBeGreaterThan(300_000);
    expect(poster.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(poster.length).toBeGreaterThan(20_000);
    expect(captions.startsWith("WEBVTT")).toBe(true);
    expect(captions).toContain("00:00:15.210 --> 00:00:18.200");
    expect(statSync(resolve(root, "public/promo/sumasales-ai-promo.mp4")).isFile()).toBe(true);
  });
});
