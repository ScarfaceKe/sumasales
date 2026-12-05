import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Contract tests for the global UI widgets: floating WhatsApp support,
 * theme toggle, scroll progress bar, back-to-top, cookie banner, password
 * visibility toggle, FAQ accordion, branded route loader, and the 404 page.
 *
 * These read the source files directly rather than rendering React — the
 * integration surfaces here are wiring contracts (correct WhatsApp number,
 * correct storage keys, correct mount points), which are exactly what a
 * careless edit is most likely to break.
 */

const root = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

const globalWidgets = read("src/components/GlobalWidgets.tsx");
const mainTsx = read("src/main.tsx");
const dashboard = read("src/pages/Dashboard.tsx");
const chamber = read("src/pages/Chamber.tsx");
const landing = read("src/pages/Landing.tsx");
const auth = read("src/pages/Auth.tsx");
const notFound = read("src/pages/NotFound.tsx");
const indexHtml = read("index.html");
const useTheme = read("src/hooks/use-theme.ts");
const indexCss = read("src/index.css");
const passwordInput = read("src/components/PasswordInput.tsx");

describe("WhatsApp support wiring", () => {
  it("uses the real support number in international format", () => {
    expect(globalWidgets).toContain('"254740413458"');
  });

  it("builds wa.me links with a pre-filled message", () => {
    expect(globalWidgets).toContain("https://wa.me/${SUPPORT_WHATSAPP}?text=");
  });

  it("no stale placeholder numbers remain anywhere", () => {
    for (const [name, src] of [
      ["Landing", landing],
      ["NotFound", notFound],
      ["GlobalWidgets", globalWidgets],
    ] as const) {
      // The only hardcoded wa.me number allowed is the real support number.
      const waMeNumbers = src.match(/wa\.me\/(\d+)/g) ?? [];
      for (const n of waMeNumbers) {
        expect(n, name).toBe("wa.me/254740413458");
      }
    }
    expect(landing).not.toContain("254700000000");
    expect(notFound).not.toContain("254700000000");
  });

  it("floating button opens in a new tab with noopener", () => {
    expect(globalWidgets).toContain('target="_blank"');
    expect(globalWidgets).toContain('rel="noopener noreferrer"');
  });

  it("FAQ and 404 support links reuse the shared helper", () => {
    expect(landing).toContain("whatsappSupportLink(");
    expect(notFound).toContain("whatsappSupportLink(");
  });
});

describe("theme system", () => {
  it("persisted under the same key the pre-paint script reads", () => {
    expect(useTheme).toContain('"sumasales-theme"');
    expect(indexHtml).toContain('"sumasales-theme"');
  });

  it("pre-paint script applies dark class before first paint", () => {
    expect(indexHtml).toContain('classList.add("dark")');
    // Script must live in <head>, i.e. before the root div.
    const head = indexHtml.slice(0, indexHtml.indexOf("<body>"));
    expect(head).toContain("sumasales-theme");
  });

  it("hook toggles the html.dark class", () => {
    expect(useTheme).toContain('classList.toggle("dark"');
  });
});

describe("global chrome mounting", () => {
  it("every global widget is mounted once in main.tsx", () => {
    for (const widget of [
      "ScrollProgressBar",
      "FloatingWhatsAppSupport",
      "BackToTop",
      "CookieBanner",
      "ThemeToggle",
    ]) {
      expect(mainTsx, widget).toContain(`<${widget}`);
    }
  });

  it("no route-level loader exists — the boot splash is the only one", () => {
    // RouteLoading was removed completely: lazy routes keep the current
    // screen (or splash on first load) until ready. bootSplash.test.ts
    // pins the single-animation contract in depth.
    expect(mainTsx).toContain("<Suspense fallback={null}>");
    expect(mainTsx).not.toContain("RouteLoading");
  });

  it("back-to-top and WhatsApp button do not overlap", () => {
    // back-to-top is fixed bottom-left, WhatsApp bottom-right.
    expect(globalWidgets).toContain("bottom-5 left-5");
    expect(globalWidgets).toContain("bottom-5 right-5");
  });

  it("theme toggle is stacked above the WhatsApp button", () => {
    expect(mainTsx).toContain("bottom-[88px] right-5");
  });

  it("floating WhatsApp + theme toggle are ROUTE-AWARE — never over in-app controls", () => {
    // The Product Recommender's SEND button sits at the bottom-right of the
    // dashboard; the pulsing WhatsApp circle used to cover it exactly, so on
    // mobile a thumb aiming at "send" opened WhatsApp instead. The floating
    // pair must be gated to public pages only.
    expect(mainTsx).toContain('location.pathname.startsWith("/dashboard")');
    expect(mainTsx).toContain('location.pathname.startsWith("/chamber")');
    // The pair renders only when NOT in an app surface AND not on a
    // storefront. Storefronts render their own seller-specific floating chat
    // from the premium member's resolved WhatsApp number instead.
    const chrome = mainTsx.slice(mainTsx.indexOf("function AppChrome"));
    expect(chrome).toContain("const onStorefront = isStorefrontPath(location.pathname);");
    expect(chrome).toContain("const showFloatingChrome = !inAppSurface && !onStorefront;");
    expect(chrome).toContain("{showFloatingChrome && <FloatingWhatsAppSupport />}");
    expect(chrome).toContain("{showFloatingChrome && (");
    expect(chrome).toContain("{!onStorefront && <ScrollProgressBar />}");
    // AppChrome must read the router location (it renders inside BrowserRouter).
    expect(mainTsx).toContain("const location = useLocation();");
  });

  it("in-app surfaces keep a theme toggle in their own chrome", () => {
    // Dashboard: mobile header + sidebar footer. Chamber: page header.
    expect(dashboard).toContain("<ThemeToggle />");
    expect(chamber).toContain("<ThemeToggle />");
  });
});

describe("cookie banner", () => {
  it("stores consent and never re-prompts after a choice", () => {
    expect(globalWidgets).toContain('localStorage.setItem(COOKIE_CONSENT_KEY');
    expect(globalWidgets).toContain('localStorage.getItem(COOKIE_CONSENT_KEY)');
  });

  it("offers accept-all and essential-only choices", () => {
    expect(globalWidgets).toContain("Accept all");
    expect(globalWidgets).toContain("Essential only");
  });

  it("lets taps pass through except on its two choices", () => {
    expect(globalWidgets).toContain("z-50 pointer-events-none");
    expect(globalWidgets).toContain("pointer-events-auto rounded-xl");
  });

  it("never covers the auth conversion flow", () => {
    expect(mainTsx).toContain("const onAuth =");
    expect(mainTsx).toContain("{!onAuth && <CookieBanner />}");
  });
});

describe("scroll widgets", () => {
  it("progress bar is fixed at top and spring-smoothed", () => {
    expect(globalWidgets).toContain("fixed top-0 left-0 right-0");
    expect(globalWidgets).toContain("useSpring(scrollYProgress");
  });

  it("back-to-top only appears after scrolling", () => {
    expect(globalWidgets).toContain("window.scrollY > 400");
    expect(globalWidgets).toContain('behavior: "smooth"');
  });
});

describe("password visibility toggle", () => {
  it("auth page uses the toggle component for all password fields", () => {
    expect(auth).toContain("<PasswordInput");
    expect(auth).not.toContain('type="password"');
  });

  it("toggle switches input type and is keyboard-safe", () => {
    expect(passwordInput).toContain('type={visible ? "text" : "password"}');
    expect(passwordInput).toContain('tabIndex={-1}');
    expect(passwordInput).toContain('type="button"');
  });
});

describe("FAQ accordion", () => {
  it("section is expandable with accessible state", () => {
    expect(landing).toContain('id="faq"');
    expect(landing).toContain("aria-expanded={isOpen}");
  });

  it("nav links scroll to the FAQ on desktop and mobile", () => {
    expect(landing).toContain('document.getElementById("faq")');
  });
});

describe("polished 404", () => {
  it("keeps working navigation and support links", () => {
    expect(notFound).toContain('navigate("/shop")');
    expect(notFound).toContain('navigate("/auth?mode=signin")');
    expect(notFound).toContain("whatsappSupportLink(");
  });
});

describe("dark-mode styling coverage", () => {
  it("glass utilities and gradient mesh have dark twins", () => {
    for (const cls of [
      ".dark .glass {",
      ".dark .glass-strong {",
      ".dark .glass-card {",
      ".dark .glass-input {",
      ".dark .gradient-mesh {",
      ".dark .text-gradient {",
    ]) {
      expect(indexCss, cls).toContain(cls);
    }
  });

  it("global hover affordance covers buttons and links", () => {
    expect(indexCss).toContain("button:not([disabled]):hover");
    expect(indexCss).toContain("a[href]:not([disabled]):hover");
  });
});


