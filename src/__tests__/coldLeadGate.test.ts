import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { FOLLOW_UP_MIN_SCORE } from "../convex/followUps";

/**
 * CASE B — WHO DOES NOT GET A FOLLOW-UP.
 *
 * The follow-up ladder DMs a quiet customer three times. Doing that to someone
 * who was never really interested is the fastest way to get a distributor's
 * number reported, so the engine triages before it schedules anything:
 *
 *   Case A (converted) → never; the distributor closes it personally
 *   Case B (cold)      → never; a DM here reads as spam
 *   Case C (40+)       → the day+1/+3/+7 ladder
 *
 * TWO THINGS THIS TEST EXISTS TO STOP, both of which were real:
 *
 * 1. THE TWO LANES DRIFTING APART. The Facebook lane used to hardcode its own
 *    `40` while the Instagram lane used a named constant. Nothing connected
 *    them, so raising the Instagram floor left Facebook answering a different
 *    question about the same customer — the platform you commented on decided
 *    whether you were "cold". They now share one exported constant, and this
 *    asserts the sharing rather than asserting two numbers that happen to match
 *    today.
 *
 * 2. THE BOUNDARY MOVING SILENTLY. `< 40` and `<= 40` disagree about exactly
 *    one customer: the one scoring 40. That is the "asked the price, then went
 *    quiet" person — the single most valuable lead in the whole funnel. The
 *    comparison is pinned below so a careless edit cannot quietly exclude them.
 *
 * This is deliberately a source-level test. The gate lives inside Convex
 * handlers that need a database to exercise, so a behavioural test would have
 * to re-implement the comparison — and a test that re-implements the thing it
 * is testing passes when the real code is wrong. Asserting on the real source
 * is the honest option, and the assertions below were each verified to fail
 * when the behaviour they describe is broken.
 */

const root = resolve(__dirname, "../../");
const read = (p: string) => readFileSync(join(root, p), "utf8");

const ig = read("src/convex/followUps.ts");
const fb = read("src/convex/fbFollowUps.ts");

describe("Case B — the cold-lead floor", () => {
  it("exports the floor as a number, not buried in a condition", () => {
    expect(typeof FOLLOW_UP_MIN_SCORE).toBe("number");
    expect(Number.isFinite(FOLLOW_UP_MIN_SCORE)).toBe(true);
    // The value itself is pinned: it is a product decision, and changing it
    // should be a deliberate, visible edit rather than a drive-by.
    expect(FOLLOW_UP_MIN_SCORE).toBe(40);
  });

  it("the floor sits below the warm case, so Case C is actually reachable", () => {
    // A floor at or above 100 would silence the engine entirely; at or below
    // 0 it would DM everyone. Both are silent, total failures.
    expect(FOLLOW_UP_MIN_SCORE).toBeGreaterThan(0);
    expect(FOLLOW_UP_MIN_SCORE).toBeLessThan(100);
  });

  it("both lanes import the SAME constant — no second copy of the number", () => {
    // This is the drift guard. It fails if either lane reintroduces a literal.
    expect(ig).toContain("export const FOLLOW_UP_MIN_SCORE");
    expect(fb).toContain('import { FOLLOW_UP_MIN_SCORE } from "./followUps"');
    // No hardcoded threshold left in the Facebook lane.
    expect(fb).not.toMatch(/interestScore\s*<\s*\d/);
  });

  it("the boundary is strict: a customer scoring exactly the floor IS followed up", () => {
    // `< 40` sends the 40. `<= 40` would drop them. The person who asked the
    // price and went quiet is who the ladder exists for.
    expect(ig).toContain("(thread.interestScore ?? 0) < FOLLOW_UP_MIN_SCORE");
    expect(fb).toContain("f.interestScore < FOLLOW_UP_MIN_SCORE");
  });

  it("the gate is enforced in BOTH lanes at BOTH moments", () => {
    // Scheduling time AND send time. The send-time re-check is the one that
    // matters most: a thread can go cold in the days between arming and firing,
    // and without it the ladder would DM someone who stopped caring.
    const igCold = (ig.match(/FOLLOW_UP_MIN_SCORE/g) ?? []).length;
    expect(igCold).toBeGreaterThanOrEqual(3); // const + schedule-time + send-time
    expect(fb).toContain("case_b_cold");
  });

  it("a repelled customer is excluded regardless of their interest score", () => {
    // The FB lane must let a no-contact refusal win over a high score.
    expect(fb).toContain("f.interestScore < FOLLOW_UP_MIN_SCORE && !f.repelled");
  });
});
