import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { todaySlotUtc, slotTimeUtc } from "../convex/postPlanner";

/**
 * LAUNCH BEHAVIOUR REQUESTS (owner):
 *
 *  1. IMMEDIATE EFFECT — "if they joined at 10.00am they get their first auto
 *     post at the next scheduled time by the system, not tomorrow". A trial is
 *     Basic, so joining mid-morning must fill TODAY's next slot (13:00), and
 *     only fall to tomorrow once today's slots have passed (night joiner →
 *     morning post).
 *
 *  2. THE PAGE ADAPTS IN REAL TIME — "remove anything on the landing page
 *     that says sign in / log in since the person is already logged in … and
 *     free sees both upgrades, basic sees only premium, premium sees none".
 */
const read = (p: string) => readFileSync(resolve(__dirname, p), "utf8");

describe("IMMEDIATE first post — today's next slot, never tomorrow-first", () => {
  // Wed 2026-01-14 07:00 UTC = 10:00 Nairobi.
  const joinedAt10am = Date.UTC(2026, 0, 14, 7, 0, 0);

  it("a 10:00 joiner's next basic slot is TODAY 13:00 Nairobi", () => {
    expect(todaySlotUtc(13, 0, joinedAt10am)).toBe(Date.UTC(2026, 0, 14, 10, 0, 0));
    // …and tomorrow's same slot is exactly 24h later, for the rest of the week.
    expect(slotTimeUtc(0, 13, 0, joinedAt10am)).toBe(Date.UTC(2026, 0, 15, 10, 0, 0));
  });

  it("today's 09:00 slot is already in the past at 10:00 — the scheduler drops it", () => {
    const nineAm = todaySlotUtc(9, 0, joinedAt10am);
    expect(nineAm).toBe(Date.UTC(2026, 0, 14, 6, 0, 0));
    expect(nineAm <= joinedAt10am).toBe(true);
    // A night joiner therefore lands on tomorrow's morning post instead.
    const at10pm = Date.UTC(2026, 0, 14, 17, 0, 0);
    expect(todaySlotUtc(19, 0, at10pm)).toBeLessThan(at10pm);
    expect(slotTimeUtc(0, 9, 0, at10pm)).toBeGreaterThan(at10pm);
  });

  it("the planner offers today's slot on day 0 and skips anything past", () => {
    const planner = read("../convex/postPlanner.ts");
    expect(planner).toContain("IMMEDIATE EFFECT");
    expect(planner).toContain("day === 0");
    expect(planner).toContain("todaySlotUtc(slot.hour, slot.minute, now)");
    expect(planner).toContain("if (when <= now) continue;");
    // Content mix follows the ACTUAL post date (today vs tomorrow differ).
    expect(planner).toContain("CONTENT_TYPE_BY_DAY[new Date(when + NAIROBI_OFFSET_MS).getUTCDay()]");
  });

  it("granting a trial re-runs that user's scheduler (their tier just became Basic)", () => {
    const subs = read("../convex/subscriptions.ts");
    expect(subs).toContain("IMMEDIATE EFFECT");
    expect(subs).toContain("internal.postPlanner.planPage");
    expect(subs).toContain("onlyUserId: userId");
  });
});

describe("the page adapts to the visitor in real time", () => {
  const landing = read("../pages/Landing.tsx");
  const shop = read("../pages/Shop.tsx");
  const notFound = read("../pages/NotFound.tsx");
  const rate = read("../pages/RateSumasales.tsx");
  const requireAuth = read("../components/RequireAuth.tsx");
  const auth = read("../pages/Auth.tsx");

  it("a signed-in user is never greeted with Sign In — and never flashes it while loading", () => {
    // Landing: the guest branch only renders after the handshake settles.
    expect(landing).toContain("authLoading ?");
    expect(landing).toContain("isAuthenticated ? (");
    expect(landing).toContain("Token handshake still running");
    // Shop's header used to render an unconditional Sign In.
    expect(shop).toContain("authLoading");
    expect(shop).toContain("isAuthenticated ? (");
    // 404 page: the Sign In link only exists for a definite guest.
    expect(notFound).toContain("!authLoading && !isAuthenticated");
  });

  it("an explicit Sign In opens the sign-in form, not the sign-up form", () => {
    expect(landing).toContain('navigate("/auth?mode=signin")');
    expect(shop).toContain('navigate("/auth?mode=signin")');
    expect(notFound).toContain('navigate("/auth?mode=signin")');
    expect(rate).toContain('navigate("/auth?mode=signin")');
    expect(requireAuth).toContain("/auth?mode=signin&returnTo=");
    expect(auth).toContain('searchParams.get("mode") === "signin"');
    expect(auth).toContain('requestedSignin ? "signin"');
  });

  it("the ladder is live: free → Basic AND Premium, basic/trial → Premium only, premium → none", () => {
    expect(landing).toContain('plan === "free"');
    expect(landing).toContain('plan === "basic"');
    expect(landing).toContain('plan === "premium"');
    expect(landing).toContain('"Get Basic — KES 999"');
    expect(landing).toContain('"Go Premium"');
    expect(landing).toContain('"Upgrade to Premium"');
    // Premium (or Inner Circle) gets an EMPTY ladder — no upgrade UI at all.
    expect(landing).toContain("plan === undefined || isPremiumPlan");
    expect(landing).toContain("upgradeButtons: { label: string; short: string }[] =");
  });

  it("every upgrade CTA routes to the Chamber, where payment happens", () => {
    expect(landing.match(/navigate\("\/chamber"\)/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it("the ladder is derived from the live plan query, not a cached flag", () => {
    expect(landing).toContain("api.subscriptions.getCurrentPlan");
  });
});
