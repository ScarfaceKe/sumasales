import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Contract tests for the glassy input wave (the "glassmorphism OTP" reel):
 * 1. The OTP input is a controlled drop-in (parent keeps submit logic) with
 *    paste, backspace-walk, and autofill support.
 * 2. The promo-code input is GONE — premium access is granted by the owner
 *    in the admin panel by email, and nothing generates codes any more.
 * 3. The WhatsApp number check degrades honestly: green means VERIFIED via
 *    the bridge, never regex-shaped; unavailability never blocks saving.
 * 4. The bridge /check endpoint is authenticated and read-only.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("GlassOtpInput (email verification + reset codes)", () => {
  it("is a controlled drop-in that never owns submit state", () => {
    const component = read("src/components/GlassOtpInput.tsx");
    expect(component).toContain("value: string");
    expect(component).toContain("onChange: (value: string) => void");
    // No internal source of truth for the code itself.
    expect(component).not.toContain("useState<string>");
  });

  it("supports paste distribution, backspace walk, and SMS autofill", () => {
    const component = read("src/components/GlassOtpInput.tsx");
    expect(component).toContain("onPaste");
    expect(component).toContain("Backspace");
    expect(component).toContain("one-time-code");
  });

  it("both code steps in Auth.tsx use it and the old single-field is gone", () => {
    const auth = read("src/pages/Auth.tsx");
    expect(auth).toContain("<GlassOtpInput");
    expect(auth).not.toContain("tracking-[0.5em]");
  });
});

describe("promo codes are fully retired", () => {
  it("the segmented promo input no longer exists", () => {
    expect(existsSync(resolve(__dirname, "../components/GlassPromoCodeInput.tsx"))).toBe(false);
  });

  it("no member surface offers a code to type", () => {
    for (const file of ["src/pages/Auth.tsx", "src/pages/ProfileSetup.tsx", "src/pages/Chamber.tsx"]) {
      const src = read(file);
      expect(src, file).not.toContain("GlassPromoCodeInput");
      expect(src, file).not.toContain("redeemCode");
      expect(src, file).not.toContain("SUMA-");
    }
  });
});

describe("live WhatsApp number check (profile setup)", () => {
  it("the bridge endpoint is authenticated and read-only (no message send)", () => {
    const bridge = read("worker/whatsapp-bridge.mjs");
    expect(bridge).toContain('app.post("/check", authGuard');
    expect(bridge).toContain("sock.onWhatsApp");
    // No queue push — a check must never send anything.
    const checkBlock = bridge.slice(bridge.indexOf('app.post("/check"'));
    expect(checkBlock).not.toContain("queue.push");
  });

  it("the Convex action degrades honestly — every failure names itself", () => {
    const action = read("src/convex/waRouter.ts");
    expect(action).toContain('"unavailable" as const');
    expect(action).toContain('"invalid" as const');
    expect(action).toContain('"valid" as const');
    // Auth-gated: anonymous callers must never reach the bridge.
    expect(action).toContain("getAuthUserId");
  });

  it("the UI never blocks saving on an unavailable check", () => {
    const setup = read("src/pages/ProfileSetup.tsx");
    expect(setup).toContain("you can still save");
    // Stale-response guard: a newer keystroke supersedes an older check.
    expect(setup).toContain("cancelled");
    // Debounce before hitting the bridge.
    expect(setup).toContain("600");
    // The live-check effect declares its real deps (no lint suppression on it).
    expect(setup).toContain("[whatsappNumber, waShaped, validateNumber]");
  });

  it("green check is VERIFIED, not regex-shaped — form validity stays on the regex", () => {
    const setup = read("src/pages/ProfileSetup.tsx");
    expect(setup).toContain("/^(?:\\+?254|0)[17]\\d{8}$/");
    expect(setup).toContain('"valid"');
  });

  it("My Profile re-displays SAVED values (the read-only city/country bug)", () => {
    const setup = read("src/pages/ProfileSetup.tsx");
    // Every field still derives from the server row behind a local edit
    // override (now with the RESUME draft between them: edit ?? draft ??
    // server), so reopening the page shows what was saved — or the exact
    // work in progress when a task-switch killed the browser — instead of
    // an empty form.
    expect(setup).toContain("usernameEdit ?? (profileDraft?.username || user?.username)");
    expect(setup).toContain("whatsappEdit ?? (profileDraft?.whatsappNumber || user?.whatsappNumber)");
    expect(setup).toContain("displayNameEdit ??");
    expect(setup).toContain("(profileDraft?.displayName || myProfile?.displayName)");
    expect(setup).toContain("(profileDraft?.businessName || myProfile?.businessName)");
    expect(setup).toContain("(profileDraft?.city || myProfile?.city)");
    expect(setup).toContain("(profileDraft?.country || myProfile?.country)");
    // The two location inputs must be genuinely writable (both branches of
    // their old ternary returned the same stored value → read-only inputs).
    expect(setup).toContain("onChange={(e) => setCityEdit(e.target.value)}");
    expect(setup).toContain("onChange={(e) => setCountryEdit(e.target.value)}");
    // After a save the overrides drop so the form shows the server truth.
    expect(setup).toContain("setCityEdit(null)");
    expect(setup).toContain("setCountryEdit(null)");
  });
});
