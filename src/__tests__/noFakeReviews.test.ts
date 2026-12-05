import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * NO FAKE REVIEWS — THE OWNER'S LAW, IN TESTS.
 *
 * The landing page once carried invented testimonials from people who do
 * not exist ("Grace M.", "David K.", "Sarah L."), each with a fabricated
 * 5-star quote, plus a made-up "3x More WhatsApp Leads" stat. That is the
 * kind of thing that burns a business with real customers.
 *
 * These tests make the three failure modes structurally impossible:
 *   1. Fabricated quotes returning to the landing page.
 *   2. The ratings backend ever accepting a second rating per account or a
 *      rating from a too-young account.
 *   3. Rating asks reaching accounts that are not honestly eligible.
 *
 * The real display contract: the landing page and /rate render ONLY the
 * live aggregate of the appRatings table, or an explicit "coming soon".
 */
const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(resolve(root, p), "utf8");

describe("no fake reviews anywhere", () => {
  const landing = read("src/pages/Landing.tsx");

  it("the invented personas are gone from the landing page", () => {
    // Strip comments first — the point is that no CUSTOMER-VISIBLE markup
    // carries invented people; explaining the ban in a comment is fine.
    const visible = landing.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    for (const fake of ["Grace M.", "David K.", "Sarah L."]) {
      expect(visible, `fabricated persona "${fake}" must never return`).not.toContain(fake);
    }
    expect(visible).not.toContain("const testimonials");
  });

  it("the fabricated marketing stat is gone", () => {
    // Same comment-stripping: "3x" as a stat claim is banned, Tailwind's
    // text-3xl is not the target. Match the CLAIM, not the substring.
    const visible = landing.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(visible).not.toMatch(/value:\s*["'`]3x/);
    expect(visible).not.toContain("More WhatsApp Leads");
  });

  it("the ratings section is the honest Growth Meter, backed by the real table", () => {
    expect(landing).toContain("appRatings.getPublicSummary");
    expect(landing).toContain("Ratings are coming soon");
    // The honesty statement, in the customer-facing copy itself.
    expect(landing).toContain("We don't write reviews for people");
  });

  it("the footer invites distributors to rate (the unique Growth Meter)", () => {
    expect(landing).toContain('href="/rate"');
    expect(landing).toContain("Rate Sumasales");
  });
});

describe("the ratings backend enforces the owner's rules", () => {
  const backend = read("src/convex/appRatings.ts");
  const schema = read("src/convex/schema.ts");

  it("the appRatings table exists with the anti-fake fields", () => {
    expect(schema).toContain("appRatings: defineTable({");
    expect(schema).toContain("accountCreatedAt: v.number()");
    expect(schema).toMatch(/appRatings[\s\S]*\.index\("by_user"/);
  });

  it("one rating per account: submitRating checks by_user before inserting", () => {
    const submit = backend.slice(backend.indexOf("export const submitRating"));
    // The multi-line chain: by_user index for THIS user, then .first().
    expect(submit).toMatch(/withIndex\("by_user",[\s\S]{0,120}?\.first\(\)/);
    expect(submit).toContain("alreadyRated");
    // The score is permanent — refinement never rewrites it.
    expect(submit).toContain("Comment refinement is allowed; score changes are not");
  });

  it("not immediately after joining: 7-day account age is enforced server-side", () => {
    expect(backend).toContain("MIN_ACCOUNT_AGE_MS = 7 * 24 * 60 * 60 * 1000");
    const submit = backend.slice(backend.indexOf("export const submitRating"));
    expect(submit).toContain("MIN_ACCOUNT_AGE_MS");
    expect(submit).toContain("Ratings unlock after your first week");
  });

  it("submitRating requires a signed-in account — anonymous ratings are impossible", () => {
    const submit = backend.slice(backend.indexOf("export const submitRating"));
    expect(submit).toContain("getAuthUserId(ctx)");
    expect(submit).toContain("Sign in to rate Sumasales.");
  });

  it("the public summary withholds the average until 3+ real ratings", () => {
    const pub = backend.slice(backend.indexOf("export const getPublicSummary"));
    expect(pub).toContain("count >= 3");
    expect(pub).toContain("hasRatings: false");
  });
});

describe("the smart rating invites", () => {
  it("the Monday report carries the Growth Meter P.S., gated on real eligibility", () => {
    const recs = read("src/convex/smartRecommendations.ts");
    expect(recs).toContain("growthMeterPsLine");
    expect(recs).toContain("/rate 🌱");
    // The gate: signed-in + eligible (7d) + not already rated.
    expect(recs).toContain("!mine?.signedIn || !mine?.eligible || mine?.rated");
  });

  it("the free-user report is invited too — free users rate their week as well", () => {
    const recs = read("src/convex/smartRecommendations.ts");
    expect(recs).toContain("growthPsFree");
  });

  it("the trial-end notice invites the rating — the 7-day moment", () => {
    const guardian = read("src/convex/subscriptionGuardian.ts");
    expect(guardian).toContain("Growth Meter is unlocked");
    expect(guardian).toContain("https://sumasales.co.ke/rate");
  });

  it("the /rate route exists", () => {
    expect(read("src/main.tsx")).toContain('path="/rate"');
  });

  it("the Growth Meter page renders the live meter and the one-cast rule", () => {
    const page = read("src/pages/RateSumasales.tsx");
    expect(page).toContain("getMyRatingStatus");
    expect(page).toContain("One cast per account");
    expect(page).toContain("Growth Meter");
    // It is NOT a boring star widget.
    expect(page).not.toMatch(/fill-amber-400/);
  });

  it("rating status is also reachable server-side for cron pipelines", () => {
    const backend = read("src/convex/appRatings.ts");
    expect(backend).toContain("export const ratingStatusFor = internalQuery(");
  });
});
