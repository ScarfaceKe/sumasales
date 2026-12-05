import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");

/**
 * THE RESUME RULE (owner's, mandatory, forever):
 *
 *   "After a registration starts, if someone takes a call or leaves the
 *    browser to do another thing, they ALWAYS come back to continue the
 *    registration where they left — never start afresh."
 *
 * The lib (registrationResume.test.ts) pins the storage layer. These pins
 * hold the three pages to the SAME rule, so a refactor can never quietly
 * reintroduce "fresh start" behavior:
 *   1. Auth.tsx       — step + typed details restore at mount, one resume
 *                       record mirrored at every transition, cleared the
 *                       moment a session becomes real. Passwords never.
 *   2. ProductSelection — draft picks restore against the live catalogue,
 *                       the first tap CONTINUES from them (seed-once), and
 *                       a confirm/redirect clears the draft.
 *   3. ProfileSetup   — unsaved form edits restore per user and clear on a
 *                       successful save.
 */

describe("the resume rule — auth page wiring", () => {
  const auth = read("../pages/Auth.tsx");

  it("restores the resume record exactly once at mount, in the state initializers", () => {
    // Lazy initializer: one read per page load, never mutated mid-render.
    expect(auth).toContain("const [resume] = useState(() => loadAuthResume())");
    // Every resumable field seeds its state from the snapshot.
    expect(auth).toMatch(
      /useState<AuthStep>\(\s*requestedSignin \? "signin" : \(resume\?\.step \?\? "signup"\)/,
    );
    expect(auth).toContain("useState(resume?.signupName ?? \"\")");
    expect(auth).toContain("useState(resume?.signupEmail ?? \"\")");
    expect(auth).toContain("useState(resume?.verifyingEmail ?? \"\")");
    expect(auth).toContain("useState(resume?.loginEmail ?? \"\")");
    // Promo codes are gone — premium access is granted in the admin panel by
    // email, so the auth form has nothing code-shaped to restore.
    expect(auth).not.toContain("promoCode");
    expect(auth).not.toContain("showPromoField");
  });

  it("mirrors progress at every transition and never stores a password", () => {
    // The mirror writes the snapshot as the steps change…
    expect(auth).toContain("saveAuthResume({\n      step,\n      signupName,");
    // …skips itself while a session is active…
    expect(auth).toContain("if (authLoading || isAuthenticated) return;");
    // …and passwords are not among the persisted fields.
    const mirror = auth.slice(
      auth.indexOf("saveAuthResume({"),
      auth.indexOf("loginEmail,\n    });") + 20,
    );
    expect(mirror).not.toContain("assword");
  });

  it("clears the resume record the moment the session becomes real", () => {
    expect(auth).toContain("clearAuthResume();");
    expect(
      auth.match(/clearAuthResume\(\);/g)?.length === 3 &&
        auth.slice(auth.indexOf("// The registration is done"), auth.indexOf("navigate(redirect);")).includes("clearAuthResume();"),
    ).toBe(true);
  });
});

describe("the resume rule — product picker wiring", () => {
  const page = read("../pages/ProductSelection.tsx");

  it("loads the draft per user and restores it against the live catalogue", () => {
    expect(page).toContain("loadProductDraft(userId)");
    // Deleted-product picks are dropped instead of becoming phantom selections.
    expect(page).toContain("known.has(id as Id<\"products\">)");
  });

  it("shows the restored draft before any touch, via the shownIds derivation", () => {
    expect(page).toContain("if (!isEditing && productDraftIds) {");
    expect(page).toContain("return new Set(productDraftIds as Id<\"products\">[]);");
  });

  it("CONTINUES from the draft on the first tap — seeded exactly once per page-load", () => {
    expect(page).toContain("draftSeedConsumedRef");
    expect(page).toContain("const seedDraft = productDraftIds && !draftSeedConsumedRef.current;");
    expect(page).toContain("? new Set((productDraftIds ?? []) as Id<\"products\">[])");
  });

  it("persists the picks as the grid shows them — and never in edit mode", () => {
    expect(page).toContain("saveProductDraft(userId, Array.from(shownIds));");
    expect(page).toContain("if (!userId || isEditing) return;");
  });

  it("clears the draft on confirm and on the already-selected redirect", () => {
    expect(page).toContain("clearProductDraft();\n      setSelected(new Set());");
    expect(
      page.slice(page.indexOf("if (isEditing) return;\n    if (selectedCount"), page.indexOf("navigate(\"/connect-social\", { replace: true });")),
    ).toContain("clearProductDraft();");
  });
});

describe("the resume rule — profile setup wiring", () => {
  const page = read("../pages/ProfileSetup.tsx");

  it("remounts per user (draft keyed with the user id)", () => {
    expect(page).toContain("key={user?._id ?? \"pending\"}");
    expect(page).toContain("userId={user?._id}");
  });

  it("overlays the restored draft between the edits and the server values", () => {
    expect(page).toContain("(profileDraft?.username || user?.username)");
    expect(page).toContain("(profileDraft?.whatsappNumber || user?.whatsappNumber)");
    expect(page).toContain("(profileDraft?.city || myProfile?.city)");
    expect(page).toContain("(profileDraft?.country || myProfile?.country)");
  });

  it("mirrors unsaved typing into the draft while it is still unsaved", () => {
    expect(page).toContain("saveProfileDraft(userId, {");
    expect(page).toContain("if (!userId || !typedThisVisit) return;");
  });

  it("clears the draft when the profile is actually saved", () => {
    expect(page).toContain("clearProfileDraft();\n      setDraftVersion((v) => v + 1);");
  });
});

describe("the resume rule — welcome ledger cleanup parity (guarantees no purge leakage)", () => {
  it("the test-data purge covers the welcomePostLedger table", () => {
    const purge = read("../convex/purgeTestData.ts");
    expect(purge).toContain('welcomePostLedger: "userId"');
  });
});
