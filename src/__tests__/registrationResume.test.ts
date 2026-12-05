import { describe, it, expect, beforeEach } from "vitest";
import {
  clearProductDraft,
  clearProfileDraft,
  loadProductDraft,
  loadProfileDraft,
  loadAuthResume,
  saveAuthResume,
  saveProductDraft,
  saveProfileDraft,
  clearAuthResume,
} from "../lib/registrationResume";

/**
 * THE RESUME RULE (owner's, mandatory, forever):
 *
 *   "After a registration starts, if someone takes a call or leaves the
 *    browser to do another thing, they ALWAYS come back to continue the
 *    registration where they left — never start afresh."
 *
 * A phone task-switch can get the backgrounded tab killed by the OS. When
 * the person returns, the page reloads from scratch: every in-memory state
 * is gone. These helpers persist that work in localStorage so the restore
 * puts the person exactly back where they stopped:
 *   1. mid sign-up / mid email-verification on the auth page,
 *   2. mid product picking (before Confirm),
 *   3. mid profile setup (username + WhatsApp typed, not yet saved).
 *
 * Passwords and connection keys are NEVER stored — verified by tests too.
 */

beforeEach(() => {
  window.localStorage.clear();
});

describe("the resume rule — auth page progress", () => {
  it("restores an interrupted email-verification step with the pending email", () => {
    saveAuthResume({
      step: "verify",
      signupName: "Jane",
      signupEmail: "jane@example.com",
      verifyingEmail: "jane@example.com",
      loginEmail: "",
    });

    const restored = loadAuthResume();
    expect(restored?.step).toBe("verify");
    // She continues entering her code — not a fresh signup form.
    expect(restored?.verifyingEmail).toBe("jane@example.com");
    expect(restored?.signupName).toBe("Jane");
    // Promo codes no longer exist — premium is granted by email in the admin
    // panel, so nothing code-shaped can survive a task-switch.
    expect(restored && "promoCode" in restored).toBe(false);
    expect(restored && "showPromoField" in restored).toBe(false);
  });

  it("restores a mid-signup form with the typed name and email (never the password)", () => {
    saveAuthResume({
      step: "signup",
      signupName: "Jane Wanjiku",
      signupEmail: "jane@example.com",
      verifyingEmail: "",
      loginEmail: "",
    });

    const restored = loadAuthResume();
    expect(restored?.step).toBe("signup");
    expect(restored?.signupEmail).toBe("jane@example.com");
    // Passwords are never part of the resume payload — the raw blob proves it.
    const raw = window.localStorage.getItem("sumas:resume:auth") ?? "";
    expect(raw).not.toContain("password");
  });

  it("keeps the 'already registered → sign in' hand-off resumable", () => {
    saveAuthResume({
      step: "signin",
      signupName: "",
      signupEmail: "",
      verifyingEmail: "",
      loginEmail: "jane@example.com",
    });

    expect(loadAuthResume()?.step).toBe("signin");
    expect(loadAuthResume()?.loginEmail).toBe("jane@example.com");
  });

  it("clears the moment the session is real — no residue after a completed registration", () => {
    saveAuthResume({
      step: "verify",
      signupName: "Jane",
      signupEmail: "jane@example.com",
      verifyingEmail: "jane@example.com",
      loginEmail: "",
    });
    clearAuthResume();
    expect(loadAuthResume()).toBeNull();
  });

  it("forgets residue older than 7 days — a real registration never takes that long", () => {
    const raw = {
      step: "verify",
      signupName: "Jane",
      signupEmail: "jane@example.com",
      verifyingEmail: "jane@example.com",
      loginEmail: "",
      savedAt: Date.now() - 8 * 24 * 60 * 60 * 1000,
    };
    window.localStorage.setItem("sumas:resume:auth", JSON.stringify(raw));
    expect(loadAuthResume()).toBeNull();
    // And the stale blob is gone from storage, not just ignored.
    expect(window.localStorage.getItem("sumas:resume:auth")).toBeNull();
  });

  it("treats a corrupt blob as no resume at all (a fresh form, never a crash)", () => {
    window.localStorage.setItem("sumas:resume:auth", "{not json");
    expect(loadAuthResume()).toBeNull();
  });
});

describe("the resume rule — product picks", () => {
  it("restores the in-progress picks of the SAME user only", () => {
    saveProductDraft("user_123", ["p1", "p2", "p3"]);
    expect(loadProductDraft("user_123")).toEqual(["p1", "p2", "p3"]);
    // Another person's device session sees nothing — drafts are per-user.
    expect(loadProductDraft("user_999")).toBeNull();
    expect(loadProductDraft(undefined)).toBeNull();
  });

  it("an intentional 'unchecked everything' survives too (stays a fresh start)", () => {
    saveProductDraft("user_123", ["p1"]);
    // They cleared the grid and left the browser; coming back must not
    // resurrect the picks they deliberately removed.
    saveProductDraft("user_123", [] as string[]);
    expect(loadProductDraft("user_123")).toBeNull();
  });

  it("clears once the rotation is confirmed — the server row is the truth then", () => {
    saveProductDraft("user_123", ["p1", "p2"]);
    clearProductDraft();
    expect(loadProductDraft("user_123")).toBeNull();
  });
});

describe("the resume rule — profile setup", () => {
  it("restores typed username and WhatsApp before they were saved", () => {
    saveProfileDraft("user_123", {
      username: "jane-wanjiku",
      whatsappNumber: "+254712345678",
      displayName: "Jane",
      businessName: "",
      city: "Nairobi",
      country: "Kenya",
    });

    const restored = loadProfileDraft("user_123");
    expect(restored?.username).toBe("jane-wanjiku");
    expect(restored?.whatsappNumber).toBe("+254712345678");
    expect(restored?.city).toBe("Nairobi");
  });

  it("belongs to one user only and clears after a successful save", () => {
    saveProfileDraft("user_123", {
      username: "jane",
      whatsappNumber: "0712345678",
      displayName: "",
      businessName: "",
      city: "",
      country: "",
    });
    expect(loadProfileDraft("user_456")).toBeNull();

    clearProfileDraft();
    expect(loadProfileDraft("user_123")).toBeNull();
  });

  it("never writes an all-empty draft (a pristine form is not work to resume)", () => {
    saveProfileDraft("user_123", {
      username: "",
      whatsappNumber: "",
      displayName: "",
      businessName: "",
      city: "",
      country: "",
    });
    expect(loadProfileDraft("user_123")).toBeNull();
    expect(loadProfileDraft(undefined)).toBeNull();
  });
});
