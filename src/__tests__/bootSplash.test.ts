import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * The boot splash is inline HTML/CSS (zero-JS instant paint), so its
 * contract is pinned by asserting on index.html itself:
 *  - it is the ONE loading animation (no route-level loader exists)
 *  - REAL 3D: one shared camera (#boot-stage) owns the perspective; the
 *    glass slab layers sit at true translateZ depths; chrome glyphs are
 *    extruded with stacked text-shadow steps; contact shadows flare on
 *    impact (badge landing + each S touchdown)
 *  - choreography on a TRUE 5-SECOND CLOCK: S₁ shivers (0.75s) → drops
 *    into SUMA (lands ~2.3s); S₂ does one full 360° spin (2.45s→3.50s) →
 *    drops into SALES (lands ~4.1s); the rows condense into the chrome
 *    SUMASALES finale (4.40s→4.74s); then the splash fades
 */
const html = readFileSync(resolve(__dirname, "../../index.html"), "utf8");
const mainTsx = readFileSync(resolve(__dirname, "../../src/main.tsx"), "utf8");

describe("boot splash (SS → SUMASALES)", () => {
  it("serves the SS mark as favicon + apple-touch-icon", () => {
    expect(html).toContain('rel="icon"');
    expect(html).toContain('href="/favicon.svg"');
    expect(html).toContain('href="/apple-touch-icon.png"');
  });

  it("has exactly two S glyphs in the badge: one shiver, one spin", () => {
    expect(html).toContain('class="s s-shiver"');
    expect(html).toContain('class="s s2-bulge"');
    expect((html.match(/class="s /g) ?? []).length).toBe(2);
  });

  it("ONE shared camera owns the scene — no private perspectives", () => {
    // The stage is the single perspective: 1000px, camera looking slightly
    // down (origin 30%), children preserved in 3D. A second perspective
    // anywhere else would disagree with the camera and break the illusion.
    const stage = html.match(/#boot-stage\s*{[^}]*}/)![0];
    expect(stage).toContain("perspective: 1000px");
    expect(stage).toContain("perspective-origin: 50% 30%");
    expect(stage).toContain("transform-style: preserve-3d");
    const badge = html.match(/#boot-logo\s*{[^}]*}/)![0];
    expect(badge).toContain("transform-style: preserve-3d");
    // The word rows are ON the ground plane — they must NOT bring their
    // own camera (the old 420px one flattened every fall).
    const spx = html.match(/\.spx\s*{[^}]*}/)![0];
    expect(spx).not.toContain("perspective");
  });

  it("the glass slab is a real Z-LAYERED object, not a flat card", () => {
    // Glass body at 0, glyphs extruded above it, sheen + window streak
    // floating higher still — every material plane has its own depth.
    const glass = html.match(/#boot-logo \.glass\s*{[^}]*}/)![0];
    expect(glass).toContain("transform: translateZ(0px)");
    expect(glass).toContain("overflow: hidden"); // clip lives on the glass, NOT the 3D parent
    const wrap = html.match(/\.s-wrap\s*{[^}]*}/)![0];
    expect(wrap).toContain("transform: translateZ(14px)");
    expect(html).toMatch(/#boot-logo::before\s*{[\s\S]*?translateZ\(34px\)/);
    expect(html).toMatch(/#boot-logo::after\s*{[\s\S]*?translateZ\(36px\)/);
  });

  it("chrome glyphs are EXTRUDED — stacked text-shadow steps build edge depth", () => {
    const extrusion = html.match(/#boot-logo \.s\s*{[\s\S]*?text-shadow:[\s\S]*?;[\s\S]*?\n {4}}/)?.[0] ?? "";
    expect(extrusion).toContain("0 1px 0 #0a3d2c");
    expect(extrusion).toContain("0 2px 0 #082f21");
    expect(extrusion).toContain("0 3px 0 #062318");
    // the dropped-in word S carries the same extrusion
    const dropped = html.match(/\.spx-letter\.dropped\s*{[\s\S]*?\n {4}}/)?.[0] ?? "";
    expect(dropped).toContain("#0a3d2c");
  });

  it("shadows take the IMPACT: floor flares on badge landing, ground flashes on each S touchdown", () => {
    // badge lands (0.3s) → floor squashes wide + darkens
    expect(html).toContain("floor-impact");
    const impact = html.match(/@keyframes floor-impact\s*{[\s\S]*?\n {4}}/)?.[0] ?? "";
    expect(impact).toContain("scaleX(1.5)");
    // each falling S lands → its own ground shadow flashes under the words
    // (two SEPARATE elements: stacking both on one element lets the later
    // one's backwards fill suppress the first flash)
    expect(html).toContain("#boot-ground1 { animation: ground-hit 0.7s ease-out 2.25s 1 both; }");
    expect(html).toContain("#boot-ground2 { animation: ground-hit 0.7s ease-out 4.1s 1 both; }");
    // the floor sits BEHIND the badge in Z — it's the ground, not a sticker
    expect(html).toMatch(/#boot-floor\s*{[\s\S]*?translateZ\(-40px\)/);
  });

  it("S1 shivers VISIBLY: huge decay, torsion, then clearly STOPS", () => {
    const kf = html.match(/@keyframes s-shiver\s*{[\s\S]*?\n {4}}/)?.[0] ?? "";
    expect(kf).toBeTruthy();
    const amps = [...kf.matchAll(/translate\((-?[\d.]+)px/g)].map((m) => Math.abs(parseFloat(m[1])));
    expect(amps.length).toBeGreaterThanOrEqual(5);
    expect(amps[0]).toBeGreaterThanOrEqual(8); // starts unmistakable
    expect(amps[amps.length - 1]).toBeLessThanOrEqual(1); // settles like a struck fork
    const rule = html.match(/\.s-shiver\s*{[\s\S]*?\n {4}}/)![0];
    expect(rule).toContain("s-shiver 0.9s");
    expect(rule).toContain("0.75s 1 both"); // runs ONCE — clearly stops before the launch
    expect(rule).not.toContain("infinite");
    // the shake happens IN the 3D scene — the wrap owns the glyph's Z
    const wrap = html.match(/\.s-wrap\s*{[^}]*}/)![0];
    expect(wrap).toContain("translateZ(14px)");
  });

  it("S2 turns exactly 360° in ONE uninterrupted segment, after S1 has landed", () => {
    // ONE turn on ONE element with ONE easing — a single 0%→100% rotation
    // segment so velocity never dips mid-spin (the old 90°-per-keyframe
    // track re-applied the easing at every quarter — a visible hitch).
    const rule = html.match(/\.s2-rotor\s*{[^}]*}/)![0];
    expect(rule).toContain("s2-rotor 1.05s");
    expect(rule).toContain("2.45s 1 both"); // starts after S1 lands (~2.3s), finite
    expect(rule).not.toContain("infinite");
    const kf = html.match(/@keyframes s2-rotor\s*{[\s\S]*?\n {4}}/)?.[0] ?? "";
    expect(kf).toContain("rotateY(360deg)"); // one FULL turn, one segment
    expect(kf).not.toContain("50%"); // no mid-spin keyframes → no velocity dip
    // the gyro tilt/bulge/light-catch live on a SEPARATE layer and never
    // touch the rotor's turn; background-position is never animated
    // (repainting clipped text every frame is the classic shimmer source).
    const bulge = html.match(/\.s2-bulge\s*{[\s\S]*?\n {4}}/)![0];
    expect(bulge).toContain("s2-bulge 1.05s");
    expect(bulge).not.toContain("rotateY");
    expect(bulge).not.toContain("background-position");
    // ordering: spin completes (2.45 + 1.05 = 3.50s) BEFORE S2 leaves (3.55s)
    expect(2.45 + 1.05).toBeLessThanOrEqual(3.55);
  });

  it("S1 physically LEAVES the badge and lands in the word SUMA", () => {
    expect(html).toContain(".s1-slot");
    const rule = html.match(/\.s1-slot\s*{[^}]*}/)![0];
    expect(rule).toContain("s-leave 0.68s");
    expect(rule).toContain("1.7s 1 both");
    // the fall is 3D: it drops OUT of the badge plane (Z 14 → −16)
    const kf = html.match(/@keyframes s-leave\s*{[\s\S]*?\n {4}}/)?.[0] ?? "";
    expect(kf).toContain("translateZ(14px)");
    expect(kf).toContain("translateZ(-16px)");
    expect(kf).toMatch(/translateY\(7[0-9]px\)/);
    const droppedS = html.match(/<span class="spx-letter dropped"[^>]*>S<\/span>/g) ?? [];
    expect(droppedS.length).toBe(2); // one per word
  });

  it("S2 leaves the same way after its spin", () => {
    expect(html).toContain(".s2-slot");
    expect(html).toMatch(/s-leave 0\.65s[^"]*3\.55s 1 both/);
  });

  it("emits only U M A + A L E S — the badge S's ARE the words' first letters", () => {
    const letters = [...html.matchAll(/class="spx-letter pop" style="--d: ([\d.]+)s">([A-Z])</g)]
      .map(([, , ch]) => ch);
    expect(letters).toEqual(["U", "M", "A", "A", "L", "E", "S"]);
    // each word's ghost-S lands before the rows condense
    const dropped = [...html.matchAll(/class="spx-letter dropped" style="--d: ([\d.]+)s">S</g)].map((m) => parseFloat(m[1]));
    expect(dropped).toEqual([2.25, 4.1]);
  });

  it("runs on a TRUE 5-SECOND CLOCK — the chrome finale completes at 4.74s", () => {
    // rows condense at 4.40s; the assembled wordmark forms 4.42s → 4.74s
    expect(html).toMatch(/row-out 0\.45s ease-in 4\.4s 1 both/);
    const finalBlock = html.match(/<div class="spx-final">[\s\S]*?<\/div>/)![0];
    const letters = [...finalBlock.matchAll(/--d: ([\d.]+)s">([A-Z])</g)].map(([, , ch]) => ch);
    expect(letters.join("")).toBe("SUMASALES");
    const delays = [...finalBlock.matchAll(/--d: ([\d.]+)s/g)].map((m) => parseFloat(m[1]));
    expect(delays[0]).toBeCloseTo(4.42, 5);
    expect(delays[delays.length - 1]).toBeCloseTo(4.74, 5);
    // stage ordering: S2 lands (~4.1s) → rows condense (4.4s) → finale forms
    expect(4.1).toBeLessThanOrEqual(4.4);
  });

  it("main.tsx holds the splash for the full arc (6.1s floor), gated on BOTH clocks", () => {
    expect(mainTsx).toContain("BOOT_MIN_SHOW_MS = 6100"); // arc (~4.74s) + hold
    expect(mainTsx).toContain("BOOT_MIN_SHOW_MS - (Date.now() - bootStart)");
    // removal requires BOTH the arc AND React's first paint — neither clock
    // alone may dissolve the splash
    expect(mainTsx).toContain("arcElapsed");
    expect(mainTsx).toContain("reactPainted");
    expect(mainTsx).toContain("maybeRemoveBootShell");
    // no stray un-gated removal call (the old trailing double-rAF bug that
    // killed the arc after ~1s): def + gated rAF + ceiling only
    expect(mainTsx.match(/removeBootShell/g)?.length).toBe(3);
  });

  it("splash is an OPAQUE CURTAIN above everything — no landing-page collision", () => {
    // The user-visible bug: the splash had no background and no z-index, so
    // the landing page rendered THROUGH the choreography and floating app
    // chrome painted on top of it. The shell must own the whole screen.
    const shell = html.match(/#boot-shell\s*{[\s\S]*?\n {4}}/)![0];
    expect(shell).toContain("z-index: 2147482000"); // above sonner (999999999), toolbar (9998/99999), every widget
    // Opaque page-matched background — same palette as body, light and dark,
    // so the reveal is a seamless crossfade rather than a flash.
    expect(shell).toContain("#f8fafc");
    expect(html).toContain("html.dark #boot-shell");
    expect(html.match(/html\.dark #boot-shell\s*{[\s\S]*?\n {4}}/)![0]).toContain("#020617");
  });

  it("SYSTEMATIC HANDOFF: the page waits for the choreography, then crossfades in", () => {
    // The landing page starts hidden and is revealed ONLY when main.tsx
    // adds body.boot-done — the same instant the curtain starts lifting.
    // The reveal targets #root, NOT #main-content alone: the floating
    // chrome (WhatsApp support, theme toggle, back-to-top, cookie banner,
    // scroll bar) and the toast layer are SIBLINGS of #main-content under
    // #root, so a #main-content-only reveal would let them pop in fully
    // visible while the page is still fading.
    expect(html).toContain("#root { opacity: 0; }");
    expect(html).toContain("body.boot-done #root");
    // opacity-only reveal (a transform here would break fixed/sticky layout
    // by changing the containing block)
    const reveal = html.match(/@keyframes main-reveal\s*{[\s\S]*?\n {4}}/)![0];
    expect(reveal).toContain("opacity");
    expect(reveal).not.toContain("transform");
    // main.tsx adds .boot-done exactly when the curtain starts fading
    expect(mainTsx).toContain('document.body.classList.add("boot-done")');
    // #main-content must keep its id — it is the keyboard skip-link target
    expect(mainTsx).toContain('<div id="main-content">');
    // pure-CSS catastrophe fallback: if JS never runs, BOTH the page reveal
    // AND the curtain lift must fire — a page reveal alone would still sit
    // behind the opaque shell. (The shell rule must animate opacity to 0.)
    expect(html).toContain("body:not(.boot-done) #root");
    const fallback = html.match(/body:not\(\.boot-done\) #boot-shell\s*{[\s\S]*?\n {4}}/)![0];
    expect(fallback).toContain("boot-shell-fallback");
    const fallbackKf = html.match(/@keyframes boot-shell-fallback\s*{[\s\S]*?\n {4}}/)![0];
    expect(fallbackKf).toContain("opacity: 0");
  });

  it("splash FADES OUT via .done — no hard cut, straight into the site", () => {
    expect(html).toContain("#boot-shell.done");
    expect(html).toContain("transition: opacity 0.45s ease, visibility 0.45s ease");
    expect(mainTsx).toContain('shell.classList.add("done")');
    expect(mainTsx).toContain("BOOT_MAX_SHOW_MS = 9500"); // hard ceiling — never trap the user
  });

  it("there is NO second loading animation anywhere", () => {
    expect(mainTsx).not.toContain("RouteLoading");
    expect(mainTsx).toContain("<Suspense fallback={null}>");
    expect(() => readFileSync(resolve(__dirname, "../../src/components/RouteLoading.tsx"))).toThrow();
  });

  it("every emitted letter settles into place (finite 'both' animation)", () => {
    const kf = html.match(/@keyframes spx-pop\s*{[\s\S]*?\n\s*}/)?.[0] ?? "";
    expect(kf).toContain("opacity: 1");
    expect(html).toContain("animation: spx-pop 0.5s cubic-bezier(0.2, 0.9, 0.3, 1.2) both");
    expect(kf).not.toContain("infinite");
  });

  it("logo.svg is valid XML with the two chrome S glyphs", () => {
    const svg = readFileSync(resolve(__dirname, "../../public/logo.svg"), "utf8");
    expect(svg).toContain("<svg");
    expect((svg.match(/<use href="#s"/g) ?? []).length).toBeGreaterThanOrEqual(10);
  });

  it("boot badge matches the SVG's glass + chrome language", () => {
    expect(html).toContain("#0f766e 52%");
    expect(html).toContain("#134e4a 58%");
    expect(html).toContain("115deg");
    expect(html).toContain("background-size: 100% 220%");
    expect(html).toContain("radial-gradient(120% 90% at 28% 8%");
    expect(html).toContain("boot-logo::before"); // sheen
    expect(html).toContain("boot-logo::after"); // window streak
  });

  it("splash is touch-safe: no text selection/callout on mobile", () => {
    const shellBlock = html.match(/#boot-shell\s*{[^}]*}/g) ?? [];
    const touchBlock = shellBlock.find((b) => b.includes("user-select"));
    expect(touchBlock).toBeTruthy();
    expect(touchBlock).toContain("-webkit-user-select: none");
    expect(touchBlock).toContain("-webkit-touch-callout: none");
  });

  it("honors prefers-reduced-motion while keeping the identical timeline", () => {
    const media = html.match(/@media \(prefers-reduced-motion: reduce\)\s*{[\s\S]*?\n {4}}\n/);
    expect(media).toBeTruthy();
    expect(media![0]).toContain("animation-duration: 0.01s");
    // ambient loops stop; the one-shot impact shadows stop with them
    expect(media![0]).toContain("#boot-ground");
    expect(media![0]).toContain("animation: none");
  });
});
