import { describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";

/**
 * DOMAIN CONTRACT — sumasales.co.ke is the canonical public origin. This file
 * pins the cutover so a future edit can't quietly reintroduce the old hosts
 * (sum.freebuff.app / sumasales.vly.sh) as a fallback, a URL constant, or a
 * user-facing string.
 *
 * Allowed mentions of the old domain:
 *  - comments / docblocks (stripped before checking)
 *  - this test file itself
 */
const root = resolve(__dirname, "../..");
const FORBIDDEN = ["sum.freebuff.app", "sumasales.vly.sh"];

/** Recursive walk over src/ (skipping generated + test files). */
function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "_generated" || entry.name === "__tests__") continue;
      out.push(...walk(full));
    } else if (/\.(ts|tsx|html|svg|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/** Strip comments so allowed historical notes don't fail the scan. */
function stripComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, "") // block comments
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1"); // line comments (not :// in URLs)
}

describe("Domain contract (sumasales.co.ke cutover)", () => {
  // index.html lives outside src/ but ships in every build (share metadata,
  // preconnects, inline bootstrap), so it is held to the same contract.
  const files = [...walk(resolve(root, "src")), resolve(root, "index.html")];

  it("no old-domain references in any src file (code only, comments exempt)", () => {
    const offenders = files
      .map((f) => ({
        file: f,
        code: stripComments(readFileSync(f, "utf8")),
      }))
      .filter((f) => FORBIDDEN.some((host) => f.code.includes(host)));
    expect(
      offenders.map((o) => o.file.replace(root + "/", "")),
      `Old domains found in: ${offenders.map((o) => o.file).join(", ")}`,
    ).toEqual([]);
  });

  it("the www host bounces to the canonical apex before the app boots", () => {
    const html = readFileSync(resolve(root, "index.html"), "utf8");
    const block = html.match(
      /<script>\s*\/\/ CANONICAL HOST([\s\S]*?)<\/script>/,
    );
    expect(block, "canonical-host script missing from index.html").not.toBeNull();
    const code = block![0].replace(/<\/?script>/g, "");

    const redirectTo = (loc: Record<string, string>) => {
      const replace = vi.fn();
      new Function("location", code)({ ...loc, replace });
      return replace.mock.calls[0]?.[0];
    };

    // www → apex, preserving path, query and hash.
    expect(
      redirectTo({
        hostname: "www.sumasales.co.ke",
        pathname: "/store/amina",
        search: "?x=1",
        hash: "#top",
      }),
    ).toBe("https://sumasales.co.ke/store/amina?x=1#top");
    expect(
      redirectTo({ hostname: "www.sumasales.co.ke", pathname: "/", search: "", hash: "" }),
    ).toBe("https://sumasales.co.ke/");

    // Nobody else is redirected — apex, the Freebuff host, preview, localhost.
    for (const hostname of [
      "sumasales.co.ke",
      "sum.freebuff.app",
      "localhost",
      "127.0.0.1",
    ]) {
      expect(redirectTo({ hostname, pathname: "/", search: "", hash: "" }), hostname).toBeUndefined();
    }
  });

  it("publicUrl.ts fallback resolves to the canonical domain", () => {
    const raw = readFileSync(resolve(root, "src/convex/publicUrl.ts"), "utf8");
    expect(raw).toMatch(/return "https:\/\/sumasales\.co\.ke";/);
    expect(raw).not.toMatch(/return "https:\/\/sum\./);
  });

  it("DataDeletion page advertises sumasales.co.ke only", () => {
    const raw = readFileSync(resolve(root, "src/pages/DataDeletion.tsx"), "utf8");
    expect(raw).toContain('CURRENT_DOMAIN = "sumasales.co.ke"');
    expect(raw).not.toContain("FUTURE_DOMAIN");
  });

  it("ProfileSetup store-link preview shows /store/ path on the canonical domain", () => {
    const raw = readFileSync(resolve(root, "src/pages/ProfileSetup.tsx"), "utf8");
    expect(raw).toContain("sumasales.co.ke/store/");
    expect(raw).not.toContain("sum.freebuff.app/");
  });

  it("server-side store URLs use SITE_URL-driven derivation (preview and server stay in sync)", () => {
    const raw = readFileSync(resolve(root, "src/convex/likeLeads.ts"), "utf8");
    // The shared resolver is the one place that reads SITE_URL; hard-coding
    // the domain here would drift from the preview/public URL again.
    expect(raw).toContain('import { publicAppUrl } from "./publicUrl";');
    expect(raw).toContain("publicAppUrl()}/store/${store.storeSlug}");
    expect(raw).not.toContain('https://sumasales.co.ke/store/');
  });

  it("robots.txt + sitemap.xml exist and advertise the canonical domain (the /:username SPA route would otherwise serve HTML for them)", () => {
    const robots = readFileSync(resolve(root, "public/robots.txt"), "utf8");
    expect(robots).toContain("Sitemap: https://sumasales.co.ke/sitemap.xml");
    const sitemap = readFileSync(resolve(root, "public/sitemap.xml"), "utf8");
    expect(sitemap).toContain("https://sumasales.co.ke/");
    expect(sitemap).not.toContain("sum.freebuff.app");
  });

  it("publicAppUrl ignores *.convex.* values and strips trailing slashes", () => {
    // Inline reimplementation of publicUrl.ts's logic (pure function, same
    // regex) so the contract is asserted without needing a Convex runtime.
    const publicAppUrl = (raw: string | undefined): string => {
      if (raw && raw.length > 0 && !/\.convex\.(cloud|site)/.test(raw)) {
        return raw.replace(/\/+$/, "");
      }
      return "https://sumasales.co.ke";
    };
    expect(publicAppUrl("https://sumasales.co.ke/")).toBe("https://sumasales.co.ke");
    expect(publicAppUrl("https://calculating-caiman-257.convex.site")).toBe(
      "https://sumasales.co.ke",
    );
    expect(publicAppUrl("https://calculating-caiman-257.convex.cloud")).toBe(
      "https://sumasales.co.ke",
    );
    expect(publicAppUrl(undefined)).toBe("https://sumasales.co.ke");
    expect(publicAppUrl("")).toBe("https://sumasales.co.ke");
  });
});
